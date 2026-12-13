import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Worker } from 'worker_threads';
import type {
  Composition,
  ExportBitrate,
  ExportFormat,
  MediaItem,
  TopazEnhancementOptions,
} from '../types/editor.ts';
import {
  buildTopazFilterChain,
  buildTopazFilterStages,
  computeIntermediateCaptureDimensions,
  computeTopazTargetDimensions,
  ensureEvenDim,
  selectCloudCpuEncoderArgs,
  type DirectAudioClipSpec,
  type DirectCloudCpuManifest,
} from '../engine/cloudExportPlan.ts';

export type CloudExportJobStatus =
  | 'uploading'
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface CloudExportJobRequest {
  mode: 'hybrid' | 'direct' | 'cloud-render';
  inputFormat?: 'video' | 'mjpeg';
  width: number;
  height: number;
  fps: number;
  duration: number;
  format: ExportFormat;
  bitrate: ExportBitrate;
  topaz: TopazEnhancementOptions;
  directManifest?: DirectCloudCpuManifest;
  composition?: Composition;
  mediaEntries?: MediaItem[];
  audioClips?: DirectAudioClipSpec[];
}

export interface CloudExportJobState {
  id: string;
  status: CloudExportJobStatus;
  progress: number; // 0..1
  statusText: string;
  mimeType: string;
  extension: string;
  outputPath: string | null;
  workDir: string;
  error: string | null;
  elapsedMs: number;
  createdAt: number;
  updatedAt: number;
  request: CloudExportJobRequest;
  uploadedSlots: Map<string, string>;
  childProc?: ReturnType<typeof spawn>;
  workers?: Worker[];
}

const JOBS = new Map<string, CloudExportJobState>();
const JOB_TTL_MS = 20 * 60 * 1000;

let cachedFfmpegAvailable: boolean | null = null;

export async function checkFfmpegAvailable(): Promise<boolean> {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  cachedFfmpegAvailable = await new Promise<boolean>((resolve) => {
    try {
      const p = spawn('ffmpeg', ['-version'], { stdio: 'ignore' });
      p.on('error', () => resolve(false));
      p.on('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
  return cachedFfmpegAvailable;
}

function cleanupExpiredJobs(): void {
  const now = Date.now();
  for (const [id, job] of JOBS.entries()) {
    if (now - job.updatedAt > JOB_TTL_MS && job.status !== 'processing') {
      try {
        fs.rmSync(job.workDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
      JOBS.delete(id);
    }
  }
}

export function createCloudExportJob(req: CloudExportJobRequest): CloudExportJobState {
  cleanupExpiredJobs();
  const id = `cexp_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `${id}_`));
  const enc = selectCloudCpuEncoderArgs(req.format, req.bitrate, req.topaz);
  const now = Date.now();
  const job: CloudExportJobState = {
    id,
    status: 'uploading',
    progress: 0.02,
    statusText: 'Waiting for media upload to Google Cloud CPU...',
    mimeType: enc.mimeType,
    extension: enc.extension,
    outputPath: null,
    workDir,
    error: null,
    elapsedMs: 0,
    createdAt: now,
    updatedAt: now,
    request: req,
    uploadedSlots: new Map(),
  };
  JOBS.set(id, job);
  return job;
}

export function getCloudExportJob(jobId: string): CloudExportJobState | undefined {
  return JOBS.get(jobId);
}

export function cancelCloudExportJob(jobId: string): boolean {
  const job = JOBS.get(jobId);
  if (!job) return false;
  job.status = 'cancelled';
  job.statusText = 'Export cancelled';
  job.updatedAt = Date.now();
  if (job.workers && job.workers.length > 0) {
    for (const w of job.workers) {
      try {
        void w.terminate();
      } catch {
        // ignore
      }
    }
    job.workers = [];
  }
  if (job.childProc) {
    try {
      job.childProc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  return true;
}

async function probeHasAudioStream(filePath: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    try {
      const p = spawn(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', filePath],
        { stdio: ['ignore', 'pipe', 'ignore'] }
      );
      let out = '';
      p.stdout.on('data', (d) => {
        out += String(d);
      });
      p.on('error', () => resolve(false));
      p.on('close', () => resolve(out.trim().length > 0));
    } catch {
      resolve(false);
    }
  });
}

async function probeVideoDimensions(filePath: string): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    try {
      const p = spawn(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', filePath],
        { stdio: ['ignore', 'pipe', 'ignore'] }
      );
      let out = '';
      p.stdout.on('data', (d) => {
        out += String(d);
      });
      p.on('error', () => resolve({}));
      p.on('close', () => {
        const m = out.trim().match(/^(\d+)x(\d+)/);
        if (m) {
          resolve({ width: Number(m[1]), height: Number(m[2]) });
        } else {
          resolve({});
        }
      });
    } catch {
      resolve({});
    }
  });
}

function buildPhaseLabel(topaz: TopazEnhancementOptions): string {
  if (!topaz.enabled) return 'Processing on Google Cloud CPU...';
  const tags: string[] = [];
  if (topaz.cartoon) tags.push('Topaz Cartoon AI');
  if (topaz.upscale4k) tags.push('4K Upscale');
  if (topaz.turbo) tags.push('Turbo');
  return tags.length > 0
    ? `Google Cloud CPU (${tags.join(' + ')})...`
    : 'Google Cloud CPU Topaz AI Enhancement...';
}

export async function startCloudExportJobProcessing(jobId: string): Promise<void> {
  const job = JOBS.get(jobId);
  if (!job) throw new Error('Job not found');
  if (job.status === 'cancelled') return;

  const hasFfmpeg = await checkFfmpegAvailable();
  if (!hasFfmpeg) {
    job.status = 'failed';
    job.error = 'FFmpeg is unavailable on server runtime';
    job.updatedAt = Date.now();
    return;
  }

  job.status = 'processing';
  job.progress = Math.max(job.progress, 0.08);
  job.statusText = buildPhaseLabel(job.request.topaz);
  job.updatedAt = Date.now();

  const startedAt = Date.now();
  const { request } = job;
  const targetDims = computeTopazTargetDimensions(
    request.width,
    request.height,
    Boolean(request.topaz.enabled && request.topaz.upscale4k)
  );
  const enc = selectCloudCpuEncoderArgs(request.format, request.bitrate, request.topaz);
  const outputPath = path.join(job.workDir, `output.${enc.extension}`);

  try {
    let ffmpegArgs: string[] = [];

    if (request.mode === 'direct' && request.directManifest) {
      const manifest = request.directManifest;
      const baseW = ensureEvenDim(manifest.width);
      const baseH = ensureEvenDim(manifest.height);
      const fps = Math.max(12, Math.min(60, manifest.fps || request.fps || 30));
      const dur = Math.max(0.2, manifest.duration || request.duration || 1);

      const bgColorHex = (manifest.backgroundColor || '#090b10').replace('#', '0x');
      const filterParts: string[] = [];
      let nextInputIdx = 0;
      let currentVideoLabel = '';

      const singleClip =
        manifest.visualClips.length === 1 ? manifest.visualClips[0] : null;
      const singleFilePath = singleClip
        ? job.uploadedSlots.get(`media_${singleClip.mediaId}`)
        : undefined;
      const canUseSingleFastPath =
        Boolean(singleClip && singleFilePath && fs.existsSync(singleFilePath)) &&
        singleClip!.inPoint <= 0.05 &&
        Math.abs(singleClip!.outPoint - dur) <= 0.12;

      if (canUseSingleFastPath && singleClip && singleFilePath) {
        ffmpegArgs.push('-y', '-threads', '0', '-filter_threads', '0', '-filter_complex_threads', '0');
        const clipDur = Math.max(0.05, singleClip.outPoint - singleClip.inPoint);
        const srcOffset = Math.max(0, singleClip.inPoint - singleClip.startTime);
        if (singleClip.kind === 'image') {
          ffmpegArgs.push('-loop', '1', '-t', clipDur.toFixed(4), '-i', singleFilePath);
        } else {
          ffmpegArgs.push('-ss', srcOffset.toFixed(4), '-t', clipDur.toFixed(4), '-i', singleFilePath);
        }
        nextInputIdx = 1;

        const scaleFlag = request.topaz.enabled && request.topaz.turbo ? 'spline' : 'lanczos+accurate_rnd+full_chroma_inp';
        const stages = buildTopazFilterStages({
          width: targetDims.width,
          height: targetDims.height,
          srcWidth: targetDims.width,
          srcHeight: targetDims.height,
          topaz: request.topaz,
        });

        const chainParts = [
          `fps=${fps}`,
          `format=yuv420p`,
          ...stages.preScale,
          `scale=${targetDims.width}:${targetDims.height}:force_original_aspect_ratio=decrease:flags=${scaleFlag}`,
          `setsar=1`,
          `pad=${targetDims.width}:${targetDims.height}:(ow-iw)/2:(oh-ih)/2:color=${bgColorHex}`,
          ...stages.postScale,
          `format=yuv420p`,
        ];
        filterParts.push(`[0:v]${chainParts.join(',')}[vfinal]`);
      } else {
        ffmpegArgs.push(
          '-y',
          '-threads',
          '0',
          '-filter_threads',
          '0',
          '-filter_complex_threads',
          '0',
          '-f',
          'lavfi',
          '-i',
          `color=c=${bgColorHex}:s=${baseW}x${baseH}:r=${fps}:d=${dur.toFixed(4)}`
        );

        nextInputIdx = 1;
        const clipLabels: Array<{ label: string; inPoint: number; outPoint: number }> = [];

        for (let i = 0; i < manifest.visualClips.length; i++) {
          const clip = manifest.visualClips[i];
          const filePath = job.uploadedSlots.get(`media_${clip.mediaId}`);
          if (!filePath || !fs.existsSync(filePath)) continue;

          const clipDur = Math.max(0.05, clip.outPoint - clip.inPoint);
          const srcOffset = Math.max(0, clip.inPoint - clip.startTime);

          if (clip.kind === 'image') {
            ffmpegArgs.push('-loop', '1', '-t', clipDur.toFixed(4), '-i', filePath);
          } else {
            ffmpegArgs.push('-ss', srcOffset.toFixed(4), '-t', clipDur.toFixed(4), '-i', filePath);
          }

          const idx = nextInputIdx++;
          const lbl = `vc${i}`;
          filterParts.push(
            `[${idx}:v]fps=${fps},format=rgba,scale=${baseW}:${baseH}:force_original_aspect_ratio=decrease,setsar=1,pad=${baseW}:${baseH}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setpts=PTS-STARTPTS+(${clip.inPoint.toFixed(4)}/TB)[${lbl}]`
          );
          clipLabels.push({ label: lbl, inPoint: clip.inPoint, outPoint: clip.outPoint });
        }

        currentVideoLabel = '0:v';
        for (let i = 0; i < clipLabels.length; i++) {
          const c = clipLabels[i];
          const outLbl = `ov${i}`;
          filterParts.push(
            `[${currentVideoLabel}][${c.label}]overlay=0:0:enable='between(t,${c.inPoint.toFixed(4)},${c.outPoint.toFixed(4)})':eof_action=pass[${outLbl}]`
          );
          currentVideoLabel = outLbl;
        }

        const topazFilters = buildTopazFilterChain({
          width: targetDims.width,
          height: targetDims.height,
          srcWidth: baseW,
          srcHeight: baseH,
          topaz: request.topaz,
        });
        if (topazFilters.length > 0) {
          filterParts.push(`[${currentVideoLabel}]format=yuv420p,${topazFilters.join(',')},format=yuv420p[vfinal]`);
        } else {
          filterParts.push(`[${currentVideoLabel}]format=yuv420p[vfinal]`);
        }
      }

      // Check & wire audio clips cleanly
      const activeAudioInputs: Array<{ idx: number; clip: DirectCloudCpuManifest['audioClips'][number] }> = [];
      for (const aClip of manifest.audioClips) {
        const filePath = job.uploadedSlots.get(`media_${aClip.mediaId}`);
        if (!filePath || !fs.existsSync(filePath)) continue;
        const hasAudio = await probeHasAudioStream(filePath);
        if (!hasAudio) continue;
        const clipDur = Math.max(0.05, aClip.outPoint - aClip.inPoint);
        const srcOffset = Math.max(0, aClip.inPoint - aClip.startTime);
        ffmpegArgs.push('-ss', srcOffset.toFixed(4), '-t', clipDur.toFixed(4), '-i', filePath);
        activeAudioInputs.push({ idx: nextInputIdx++, clip: aClip });
      }

      const audioLabels: string[] = [];
      for (let i = 0; i < activeAudioInputs.length; i++) {
        const { idx, clip } = activeAudioInputs[i];
        const aLbl = `ac${i}`;
        const clipDur = Math.max(0.05, clip.outPoint - clip.inPoint);
        const vol = Math.max(0, Math.min(2, clip.volume / 100)).toFixed(3);
        const delayMs = Math.max(0, Math.round(clip.inPoint * 1000));
        const chain: string[] = [`[${idx}:a]aresample=48000`, `volume=${vol}`];
        if (clip.fadeIn > 0.02) {
          chain.push(`afade=t=in:st=0:d=${Math.min(clipDur, clip.fadeIn).toFixed(3)}`);
        }
        if (clip.fadeOut > 0.02 && clipDur > clip.fadeOut) {
          chain.push(
            `afade=t=out:st=${Math.max(0, clipDur - clip.fadeOut).toFixed(3)}:d=${clip.fadeOut.toFixed(3)}`
          );
        }
        if (delayMs > 0) {
          chain.push(`adelay=${delayMs}|${delayMs}`);
        }
        filterParts.push(`${chain.join(',')}[${aLbl}]`);
        audioLabels.push(`[${aLbl}]`);
      }

      const mapArgs: string[] = ['-map', '[vfinal]'];
      if (audioLabels.length === 1) {
        filterParts.push(`${audioLabels[0]}apad=whole_dur=${dur.toFixed(4)}[afinal]`);
        mapArgs.push('-map', '[afinal]', '-t', dur.toFixed(4));
      } else if (audioLabels.length > 1) {
        filterParts.push(
          `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0,apad=whole_dur=${dur.toFixed(4)}[afinal]`
        );
        mapArgs.push('-map', '[afinal]', '-t', dur.toFixed(4));
      } else {
        mapArgs.push('-an');
      }

      const finalOutputArgs =
        audioLabels.length === 0
          ? enc.outputArgs.filter((a, i, arr) => {
              if (a === '-c:a' || a === '-b:a') return false;
              if (i > 0 && (arr[i - 1] === '-c:a' || arr[i - 1] === '-b:a')) return false;
              return true;
            })
          : enc.outputArgs;

      ffmpegArgs.push(
        '-filter_complex',
        filterParts.join(';'),
        ...mapArgs,
        ...finalOutputArgs,
        '-progress',
        'pipe:1',
        '-nostats',
        outputPath
      );
    } else if (request.mode === 'cloud-render' && request.composition) {
      const comp = request.composition;
      const fps = Math.max(12, Math.min(60, request.fps || comp.fps || 30));
      const dur = Math.max(0.2, request.duration || comp.duration || 1);
      const totalFrames = Math.max(1, Math.round(dur * fps));
      const renderDims =
        request.topaz.enabled && request.topaz.upscale4k
          ? computeIntermediateCaptureDimensions(request.width, request.height, Boolean(request.topaz.turbo))
          : { width: ensureEvenDim(request.width), height: ensureEvenDim(request.height) };

      const mediaEntries = request.mediaEntries || [];
      const videoFrameDirs: Record<string, { dir: string; fps: number }> = {};
      const imageFilePaths: Record<string, string> = {};

      // Identify used video/image media and prepare them on Google Cloud CPU
      const usedMediaIds = new Set<string>();
      for (const layer of comp.layers) {
        if (layer.visible && layer.mediaId) usedMediaIds.add(layer.mediaId);
      }

      for (const m of mediaEntries) {
        if (!usedMediaIds.has(m.id)) continue;
        const uploadedPath = job.uploadedSlots.get(`media_${m.id}`);
        if (!uploadedPath || !fs.existsSync(uploadedPath)) continue;
        if (m.kind === 'image') {
          imageFilePaths[m.id] = uploadedPath;
        } else if (m.kind === 'video') {
          const vDir = path.join(job.workDir, `vid_${m.id}`);
          fs.mkdirSync(vDir, { recursive: true });
          job.statusText = `Decoding video clip on Google Cloud CPU...`;
          job.updatedAt = Date.now();
          await new Promise<void>((resolve, reject) => {
            const p = spawn(
              'ffmpeg',
              ['-y', '-threads', '0', '-i', uploadedPath, '-vf', `fps=${fps}`, '-q:v', '3', path.join(vDir, 'f_%06d.jpg')],
              { stdio: ['ignore', 'ignore', 'pipe'] }
            );
            let errTail = '';
            p.stderr.on('data', (d) => {
              errTail = (errTail + String(d)).slice(-800);
            });
            p.on('error', reject);
            p.on('close', (code) => {
              if (code === 0) resolve();
              else reject(new Error(`Cloud CPU video decode failed (${code}): ${errTail}`));
            });
          });
          videoFrameDirs[m.id] = { dir: vDir, fps };
        }
      }

      const framesDir = path.join(job.workDir, 'rendered_frames');
      fs.mkdirSync(framesDir, { recursive: true });

      const coreCount = Math.max(1, os.cpus().length);
      const workerCount = Math.min(totalFrames, coreCount);
      const workerScriptUrl = new URL('./cloudRenderWorker.mjs', import.meta.url);
      let completedFrames = 0;
      const spawnedWorkers: Worker[] = [];
      job.workers = spawnedWorkers;

      job.statusText = `Rendering on Google Cloud CPU (${workerCount} cores): 0 / ${totalFrames} frames`;
      job.progress = 0.12;
      job.updatedAt = Date.now();

      await Promise.all(
        Array.from({ length: workerCount }, (_, wIdx) => {
          const startFrame = Math.floor((wIdx * totalFrames) / workerCount);
          const endFrame = Math.floor(((wIdx + 1) * totalFrames) / workerCount);
          if (endFrame <= startFrame) return Promise.resolve();
          return new Promise<void>((resolve, reject) => {
            const w = new Worker(workerScriptUrl, {
              execArgv: [],
              workerData: {
                composition: comp,
                mediaEntries,
                videoFrameDirs,
                imageFilePaths,
                width: renderDims.width,
                height: renderDims.height,
                fps,
                startFrame,
                endFrame,
                framesDir,
              },
            });
            spawnedWorkers.push(w);
            let settled = false;
            w.on('message', (msg: { type: string; delta?: number }) => {
              if (msg?.type === 'progress' && msg.delta) {
                completedFrames += msg.delta;
                const frac = Math.min(1, completedFrames / totalFrames);
                job.progress = Math.max(job.progress, 0.12 + frac * 0.56);
                job.statusText = `Rendering on Google Cloud CPU (${workerCount} cores): ${Math.min(completedFrames, totalFrames)} / ${totalFrames} frames`;
                job.updatedAt = Date.now();
              } else if (msg?.type === 'done' && !settled) {
                settled = true;
                resolve();
              }
            });
            w.on('error', (err) => {
              if (!settled) {
                settled = true;
                reject(err);
              }
            });
            w.on('exit', (code) => {
              if (!settled) {
                settled = true;
                if ((job.status as string) === 'cancelled') resolve();
                else if (code === 0) resolve();
                else reject(new Error(`Google Cloud CPU worker exited with code ${code}`));
              }
            });
          });
        })
      );
      job.workers = [];

      if ((job.status as string) === 'cancelled') {
        throw new Error('Export cancelled');
      }

      job.statusText = request.topaz.enabled
        ? buildPhaseLabel(request.topaz)
        : 'Encoding final MP4 on Google Cloud CPU...';
      job.progress = Math.max(job.progress, 0.70);
      job.updatedAt = Date.now();

      // Build final FFmpeg pass: rendered frames (+ Topaz filters) + optional audio tracks
      const topazFilters = buildTopazFilterChain({
        width: targetDims.width,
        height: targetDims.height,
        srcWidth: renderDims.width,
        srcHeight: renderDims.height,
        topaz: request.topaz,
      });

      ffmpegArgs.push(
        '-y',
        '-threads',
        '0',
        '-filter_threads',
        '0',
        '-filter_complex_threads',
        '0',
        '-f',
        'image2',
        '-framerate',
        String(fps),
        '-i',
        path.join(framesDir, 'f_%05d.jpg')
      );

      const filterParts: string[] = [];
      let nextInputIdx = 1;
      if (topazFilters.length > 0) {
        filterParts.push(`[0:v]format=yuv420p,${topazFilters.join(',')},format=yuv420p[vfinal]`);
      } else {
        filterParts.push(`[0:v]format=yuv420p[vfinal]`);
      }

      const audioClips = request.audioClips || [];
      const activeAudioInputs: Array<{ idx: number; clip: DirectAudioClipSpec }> = [];
      for (const aClip of audioClips) {
        const filePath = job.uploadedSlots.get(`media_${aClip.mediaId}`);
        if (!filePath || !fs.existsSync(filePath)) continue;
        const hasAudio = await probeHasAudioStream(filePath);
        if (!hasAudio) continue;
        const clipDur = Math.max(0.05, aClip.outPoint - aClip.inPoint);
        const srcOffset = Math.max(0, aClip.inPoint - aClip.startTime);
        ffmpegArgs.push('-ss', srcOffset.toFixed(4), '-t', clipDur.toFixed(4), '-i', filePath);
        activeAudioInputs.push({ idx: nextInputIdx++, clip: aClip });
      }

      const audioLabels: string[] = [];
      for (let i = 0; i < activeAudioInputs.length; i++) {
        const { idx, clip } = activeAudioInputs[i];
        const aLbl = `ac${i}`;
        const clipDur = Math.max(0.05, clip.outPoint - clip.inPoint);
        const vol = Math.max(0, Math.min(2, clip.volume / 100)).toFixed(3);
        const delayMs = Math.max(0, Math.round(clip.inPoint * 1000));
        const chain: string[] = [`[${idx}:a]aresample=48000`, `volume=${vol}`];
        if (clip.fadeIn > 0.02) {
          chain.push(`afade=t=in:st=0:d=${Math.min(clipDur, clip.fadeIn).toFixed(3)}`);
        }
        if (clip.fadeOut > 0.02 && clipDur > clip.fadeOut) {
          chain.push(
            `afade=t=out:st=${Math.max(0, clipDur - clip.fadeOut).toFixed(3)}:d=${clip.fadeOut.toFixed(3)}`
          );
        }
        if (delayMs > 0) {
          chain.push(`adelay=${delayMs}|${delayMs}`);
        }
        filterParts.push(`${chain.join(',')}[${aLbl}]`);
        audioLabels.push(`[${aLbl}]`);
      }

      const mapArgs: string[] = ['-map', '[vfinal]'];
      if (audioLabels.length === 1) {
        filterParts.push(`${audioLabels[0]}apad=whole_dur=${dur.toFixed(4)}[afinal]`);
        mapArgs.push('-map', '[afinal]', '-t', dur.toFixed(4));
      } else if (audioLabels.length > 1) {
        filterParts.push(
          `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0,apad=whole_dur=${dur.toFixed(4)}[afinal]`
        );
        mapArgs.push('-map', '[afinal]', '-t', dur.toFixed(4));
      } else {
        mapArgs.push('-an');
      }

      const finalOutputArgs =
        audioLabels.length === 0
          ? enc.outputArgs.filter((a, i, arr) => {
              if (a === '-c:a' || a === '-b:a') return false;
              if (i > 0 && (arr[i - 1] === '-c:a' || arr[i - 1] === '-b:a')) return false;
              return true;
            })
          : enc.outputArgs;

      ffmpegArgs.push(
        '-filter_complex',
        filterParts.join(';'),
        ...mapArgs,
        ...finalOutputArgs,
        '-progress',
        'pipe:1',
        '-nostats',
        outputPath
      );
    } else {
      // Hybrid Cloud CPU Pipeline: composite video stream (+ optional separate audio)
      const videoPath = job.uploadedSlots.get('video');
      if (!videoPath || !fs.existsSync(videoPath)) {
        throw new Error('Missing uploaded video stream');
      }
      const audioPath = job.uploadedSlots.get('audio');
      const hasSeparateAudio = Boolean(audioPath && fs.existsSync(audioPath));
      const isMjpeg = request.inputFormat === 'mjpeg';
      const embeddedAudio = hasSeparateAudio || isMjpeg ? false : await probeHasAudioStream(videoPath);
      const srcDims = isMjpeg
        ? { width: ensureEvenDim(request.width), height: ensureEvenDim(request.height) }
        : await probeVideoDimensions(videoPath);

      const topazFilters = buildTopazFilterChain({
        width: targetDims.width,
        height: targetDims.height,
        srcWidth: srcDims.width,
        srcHeight: srcDims.height,
        topaz: request.topaz,
      });

      ffmpegArgs.push('-y', '-threads', '0', '-filter_threads', '0', '-filter_complex_threads', '0');
      if (isMjpeg) {
        ffmpegArgs.push('-f', 'mjpeg', '-framerate', String(Math.max(12, Math.min(60, request.fps || 30))));
      }
      ffmpegArgs.push('-i', videoPath);
      if (hasSeparateAudio && audioPath) {
        ffmpegArgs.push('-i', audioPath);
      }
      if (topazFilters.length > 0) {
        ffmpegArgs.push('-vf', `format=yuv420p,${topazFilters.join(',')},format=yuv420p`);
      }
      ffmpegArgs.push('-map', '0:v:0');
      if (hasSeparateAudio) {
        ffmpegArgs.push('-map', '1:a:0', '-shortest');
      } else if (embeddedAudio) {
        ffmpegArgs.push('-map', '0:a:0');
      } else {
        ffmpegArgs.push('-an');
      }

      const hasAnyAudio = hasSeparateAudio || embeddedAudio;
      const finalOutputArgs = hasAnyAudio
        ? enc.outputArgs
        : enc.outputArgs.filter((a, i, arr) => {
            if (a === '-c:a' || a === '-b:a') return false;
            if (i > 0 && (arr[i - 1] === '-c:a' || arr[i - 1] === '-b:a')) return false;
            return true;
          });

      ffmpegArgs.push(...finalOutputArgs, '-progress', 'pipe:1', '-nostats', outputPath);
    }

    await new Promise<void>((resolve, reject) => {
      const proc = spawn('ffmpeg', ffmpegArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
      job.childProc = proc;
      let stderrTail = '';
      const totalUs = Math.max(100_000, Math.round((request.duration || 1) * 1_000_000));

      proc.stdout.on('data', (chunk) => {
        const text = String(chunk);
        const lines = text.split(/\r?\n/);
        for (const line of lines) {
          if (line.startsWith('out_time_us=') || line.startsWith('out_time_ms=')) {
            const val = Number(line.split('=')[1]);
            if (Number.isFinite(val) && val >= 0) {
              const frac = Math.min(0.96, val / totalUs);
              const baseOffset = request.mode === 'cloud-render' ? 0.70 : 0.15;
              job.progress = Math.max(job.progress, baseOffset + frac * (0.98 - baseOffset));
              job.updatedAt = Date.now();
            }
          }
        }
      });

      proc.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + String(chunk)).slice(-2000);
      });

      proc.on('error', (err) => reject(err));
      proc.on('close', (code) => {
        job.childProc = undefined;
        if ((job.status as string) === 'cancelled') {
          reject(new Error('Export cancelled'));
          return;
        }
        if (code === 0 && fs.existsSync(outputPath)) {
          resolve();
        } else {
          reject(new Error(`Google Cloud CPU encoder exited with code ${code}: ${stderrTail.slice(-300)}`));
        }
      });
    });

    if ((job.status as CloudExportJobStatus) !== 'cancelled') {
      job.outputPath = outputPath;
      job.status = 'completed';
      job.progress = 1;
      job.elapsedMs = Math.max(100, Date.now() - startedAt);
      job.statusText = 'Render complete on Google Cloud CPU';
      job.updatedAt = Date.now();
    }
  } catch (err) {
    if ((job.status as CloudExportJobStatus) !== 'cancelled') {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : String(err);
      job.statusText = job.error;
      job.updatedAt = Date.now();
    }
  }
}
