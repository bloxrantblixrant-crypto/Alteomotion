import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type {
  Composition,
  ExportBitrate,
  ExportEngineMode,
  ExportFormat,
  FPSOption,
  Layer,
  MediaItem,
  TopazEnhancementOptions,
} from '../types/editor';
import { createMediaCache, prewarmExportMedia, renderCompositionFrame } from './renderer';
import {
  buildVideoEncoderConfigs,
  computeAdaptiveQueueLimits,
  createProgressThrottler,
  type VideoEncoderConfigCandidate,
} from './exportHelpers';
import {
  buildDirectCloudCpuManifest,
  canRunDirectCloudCpuPipeline,
  computeIntermediateCaptureDimensions,
  computeTopazTargetDimensions,
  DEFAULT_TOPAZ_OPTIONS,
} from './cloudExportPlan';
import {
  canUseAudioContext,
  canUseCodecState,
  canUseMediaRecorder,
  clampAudioSchedule,
  createAbortError,
  isAbortError,
  normalizeError,
} from './stateGuards';

export interface ExportOptions {
  width: number;
  height: number;
  fps: FPSOption;
  format: ExportFormat;
  bitrate: ExportBitrate;
  engineMode?: ExportEngineMode;
  topaz?: TopazEnhancementOptions;
  onProgress: (progress: number, statusText: string) => void;
  signal?: AbortSignal;
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  usedFallbackFormat: boolean;
  elapsedMs?: number;
  processedBy?: ExportEngineMode;
  targetWidth?: number;
  targetHeight?: number;
}

const BITRATE_BPS: Record<ExportBitrate, number> = {
  low: 2_500_000,
  medium: 6_000_000,
  high: 12_000_000,
  master: 24_000_000,
};

export type ExportPlatform = 'ios' | 'android' | 'desktop';

export function detectExportPlatform(
  userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints: number = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0
): ExportPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(userAgent)) {
    return 'android';
  }
  return 'desktop';
}

export function buildShareableVideoFile(
  blob: Blob,
  projectName: string,
  extension: string,
  mimeType: string
): File {
  const safeBase =
    projectName.replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || 'alteo_ae_export';
  const normalizedExt = extension === 'mov' || extension === 'webm' ? extension : 'mp4';
  const safeFileName = `${safeBase}.${normalizedExt}`;
  const rawBaseMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const cleanMime =
    rawBaseMime === 'video/mp4' ||
    rawBaseMime === 'video/quicktime' ||
    rawBaseMime === 'video/webm'
      ? rawBaseMime
      : normalizedExt === 'mov'
        ? 'video/quicktime'
        : normalizedExt === 'webm'
          ? 'video/webm'
          : 'video/mp4';
  return new File([blob], safeFileName, { type: cleanMime });
}

export function detectSupportedExportMime(
  preferred: ExportFormat,
  hasAudio = true
): {
  mimeType: string;
  extension: string;
  usedFallbackFormat: boolean;
} {
  if (
    (preferred === 'mp4' || preferred === 'mov') &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined'
  ) {
    return {
      mimeType: 'video/mp4;codecs=avc1.42001f',
      extension: preferred === 'mov' ? 'mov' : 'mp4',
      usedFallbackFormat: false,
    };
  }

  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/webm', extension: 'webm', usedFallbackFormat: true };
  }

  const mp4Candidates = hasAudio
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1.4D401E,mp4a.40.2',
        'video/mp4;codecs=h264,aac',
        'video/mp4;codecs=avc1.42E01E',
        'video/mp4;codecs=h264',
        'video/mp4',
      ]
    : [
        'video/mp4;codecs=avc1.42E01E',
        'video/mp4;codecs=avc1.4D401E',
        'video/mp4;codecs=h264',
        'video/mp4',
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      ];
  const webmCandidates = hasAudio
    ? [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm',
      ]
    : [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/webm;codecs=vp9,opus',
      ];

  if (preferred === 'mp4' || preferred === 'mov') {
    for (const m of mp4Candidates) {
      if (MediaRecorder.isTypeSupported(m)) {
        return {
          mimeType: m,
          extension: preferred === 'mov' ? 'mov' : 'mp4',
          usedFallbackFormat: false,
        };
      }
    }
  }

  for (const w of webmCandidates) {
    if (MediaRecorder.isTypeSupported(w)) {
      return {
        mimeType: w,
        extension: 'webm',
        usedFallbackFormat: preferred !== 'webm',
      };
    }
  }

  return {
    mimeType: '',
    extension: 'webm',
    usedFallbackFormat: preferred !== 'webm',
  };
}

export interface CloudCpuCapabilities {
  cloudCpu: boolean;
  ffmpeg: boolean;
  cores: number;
}

export async function fetchCloudCpuCapabilities(): Promise<CloudCpuCapabilities> {
  if (typeof fetch === 'undefined') {
    return { cloudCpu: false, ffmpeg: false, cores: 0 };
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const resp = await fetch('/api/export/capabilities', { signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) return { cloudCpu: false, ffmpeg: false, cores: 0 };
    const data = await resp.json();
    return {
      cloudCpu: Boolean(data?.cloudCpu),
      ffmpeg: Boolean(data?.ffmpeg),
      cores: Number(data?.cores) || 0,
    };
  } catch {
    return { cloudCpu: false, ffmpeg: false, cores: 0 };
  }
}

/**
 * Prevents browsers from throttling timers or suspending active exports when
 * the user switches apps, opens another tab, or locks their screen:
 * 1. Dedicated Web Worker ticker (exempt from 1000ms main-thread background clamp)
 * 2. Silent WebAudio oscillator keep-alive
 * 3. Screen Wake Lock (when permitted)
 */
interface BackgroundKeepAlive {
  sleep: (ms: number) => Promise<void>;
  dispose: () => void;
}

function acquireBackgroundKeepAlive(): BackgroundKeepAlive {
  let worker: Worker | null = null;
  let workerUrl: string | null = null;
  let msgSeq = 0;
  const waiters = new Map<number, () => void>();

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
    try {
      const code =
        'self.onmessage=function(e){var id=e.data.id,ms=e.data.ms;setTimeout(function(){self.postMessage(id);},ms);};';
      workerUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
      worker = new Worker(workerUrl);
      worker.onmessage = (e: MessageEvent<number>) => {
        const resolve = waiters.get(e.data);
        if (resolve) {
          waiters.delete(e.data);
          resolve();
        }
      };
    } catch {
      worker = null;
    }
  }

  let audioCtx: AudioContext | null = null;
  if (typeof AudioContext !== 'undefined') {
    try {
      audioCtx = new AudioContext();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      gain.gain.value = 0.00001; // inaudible keepalive signal
      osc.frequency.value = 30;
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }
    } catch {
      audioCtx = null;
    }
  }

  let wakeLockSentinel: { release: () => Promise<void> } | null = null;
  const nav = typeof navigator !== 'undefined'
    ? (navigator as unknown as { wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> } })
    : undefined;
  if (nav?.wakeLock?.request) {
    void nav.wakeLock
      .request('screen')
      .then((s) => {
        wakeLockSentinel = s;
      })
      .catch(() => {});
  }

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const safeMs = Math.max(1, ms);
      if (worker) {
        const id = ++msgSeq;
        waiters.set(id, resolve);
        worker.postMessage({ id, ms: safeMs });
        return;
      }
      setTimeout(resolve, safeMs);
    });

  const dispose = () => {
    for (const resolve of waiters.values()) {
      resolve();
    }
    waiters.clear();
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // ignore
      }
    }
    if (workerUrl) {
      try {
        URL.revokeObjectURL(workerUrl);
      } catch {
        // ignore
      }
    }
    if (audioCtx && canUseAudioContext(audioCtx.state, 'close')) {
      try {
        void audioCtx.close().catch(() => {});
      } catch {
        // ignore synchronous WebKit AudioContext close error
      }
    }
    if (wakeLockSentinel) {
      try {
        void wakeLockSentinel.release().catch(() => {});
      } catch {
        // ignore synchronous WakeLock release error
      }
    }
  };

  return { sleep, dispose };
}

async function selectSupportedAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrateBps: number
): Promise<{ codec: string; config: VideoEncoderConfigCandidate } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return null;
  }
  const highResOrHighFps = width * height > 1280 * 720 || fps > 30;
  const candidates = highResOrHighFps
    ? [
        'avc1.42002a',
        'avc1.420028',
        'avc1.4d002a',
        'avc1.4d4028',
        'avc1.64002a',
        'avc1.640028',
        'avc1.42001f',
        'avc1.42E01E',
      ]
    : [
        'avc1.42001f',
        'avc1.42001E',
        'avc1.42E01E',
        'avc1.420028',
        'avc1.4D001f',
        'avc1.4d401f',
        'avc1.640028',
      ];
  for (const codec of candidates) {
    const configs = buildVideoEncoderConfigs(codec, width, height, fps, bitrateBps);
    for (const cfg of configs) {
      try {
        const support = await VideoEncoder.isConfigSupported(cfg);
        if (support.supported) {
          return { codec, config: cfg };
        }
      } catch {
        // Try next priority config or profile
      }
    }
  }
  return null;
}

async function renderMixedAudioBuffer(
  audioTracks: Layer[],
  mediaMap: Map<string, MediaItem>,
  durationSec: number,
  sampleRate = 48000
): Promise<AudioBuffer | null> {
  if (audioTracks.length === 0 || typeof OfflineAudioContext === 'undefined') {
    return null;
  }
  const totalSamples = Math.max(1024, Math.ceil(durationSec * sampleRate));
  const offlineCtx = new OfflineAudioContext(2, totalSamples, sampleRate);

  const decodedTracks = await Promise.all(
    audioTracks.map(async (layer) => {
      const media = layer.mediaId ? mediaMap.get(layer.mediaId) : undefined;
      if (!media || media.missing) return null;
      try {
        const resp = await fetch(media.url);
        const arr = await resp.arrayBuffer();
        const decoded = await offlineCtx.decodeAudioData(arr.slice(0));
        return { layer, decoded };
      } catch {
        return null;
      }
    })
  );

  let attachedAny = false;
  for (const entry of decodedTracks) {
    if (!entry) continue;
    const { layer, decoded } = entry;
    const startAt = Math.max(0, layer.inPoint);
    const endAt = Math.min(durationSec, Math.max(startAt + 0.05, layer.outPoint));
    const sourceOffset = Math.max(0, layer.inPoint - layer.startTime);
    const clipDur = Math.max(0.05, endAt - startAt);
    const sched = clampAudioSchedule(startAt, sourceOffset, clipDur, decoded.duration);
    if (!sched.valid) continue;

    try {
      const src = offlineCtx.createBufferSource();
      src.buffer = decoded;
      const gain = offlineCtx.createGain();
      const vol = Math.max(0, Math.min(2, layer.audio.volume / 100));

      gain.gain.setValueAtTime(layer.audio.fadeIn > 0 ? 0 : vol, sched.startAt);
      if (layer.audio.fadeIn > 0) {
        gain.gain.linearRampToValueAtTime(vol, Math.min(endAt, sched.startAt + layer.audio.fadeIn));
      }
      if (layer.audio.fadeOut > 0 && endAt - layer.audio.fadeOut > sched.startAt) {
        gain.gain.setValueAtTime(vol, endAt - layer.audio.fadeOut);
        gain.gain.linearRampToValueAtTime(0, endAt);
      }

      src.connect(gain).connect(offlineCtx.destination);
      src.start(sched.startAt, sched.offset, sched.duration);
      attachedAny = true;
    } catch {
      // skip invalid track without aborting full export
    }
  }

  if (!attachedAny) return null;
  return offlineCtx.startRendering();
}

async function exportWithWebCodecsMp4(
  comp: Composition,
  mediaMap: Map<string, MediaItem>,
  audioTracks: Layer[],
  options: ExportOptions,
  keepAlive: BackgroundKeepAlive
): Promise<ExportResult | null> {
  const { fps, bitrate, signal } = options;
  const emitProgress = createProgressThrottler(options.onProgress);
  const startClock = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const width = Math.max(2, Math.floor(options.width / 2) * 2);
  const height = Math.max(2, Math.floor(options.height / 2) * 2);
  const bitrateBps = BITRATE_BPS[bitrate];

  emitProgress(0.02, 'Preparing fast MP4 stream...', true);

  const mediaCache = createMediaCache();
  const sampleRate = 48000;
  const audioCheckNeeded =
    audioTracks.length > 0 && typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined';

  const [selectedAvc, , audioPrep] = await Promise.all([
    selectSupportedAvcConfig(width, height, fps, bitrateBps),
    prewarmExportMedia(comp, mediaMap, mediaCache),
    (async () => {
      if (!audioCheckNeeded) {
        return { mixedAudio: null as AudioBuffer | null, aacSupported: false, fallbackToRecorder: false };
      }
      try {
        const aacCheck = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          numberOfChannels: 2,
          sampleRate,
          bitrate: 128_000,
        });
        if (aacCheck.supported) {
          const mixed = await renderMixedAudioBuffer(audioTracks, mediaMap, comp.duration, sampleRate);
          return { mixedAudio: mixed, aacSupported: mixed !== null, fallbackToRecorder: false };
        }
        const canRecorderMp4Aac =
          typeof MediaRecorder !== 'undefined' &&
          MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,mp4a.40.2');
        return { mixedAudio: null, aacSupported: false, fallbackToRecorder: canRecorderMp4Aac };
      } catch {
        return { mixedAudio: null, aacSupported: false, fallbackToRecorder: false };
      }
    })(),
  ]);

  if (!selectedAvc || audioPrep.fallbackToRecorder) return null;

  const { mixedAudio, aacSupported } = audioPrep;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx =
    canvas.getContext('2d', { alpha: false, desynchronized: true }) || canvas.getContext('2d');
  if (!ctx) return null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
      frameRate: fps,
    },
    ...(aacSupported
      ? {
          audio: {
            codec: 'aac',
            numberOfChannels: 2,
            sampleRate,
          },
        }
      : {}),
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;
  let drainResolver: (() => void) | null = null;
  let muxerFinalized = false;
  const { highWaterMark, lowWaterMark } = computeAdaptiveQueueLimits(width, height);

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (!muxerFinalized) {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (err) {
          encodeError = normalizeError(err, 'Video mux failed');
        }
      }
    },
    error: (err) => {
      encodeError = normalizeError(err, 'VideoEncoder failed');
      drainResolver?.();
      drainResolver = null;
    },
  });

  videoEncoder.ondequeue = () => {
    if (drainResolver && videoEncoder.encodeQueueSize <= lowWaterMark) {
      const resolve = drainResolver;
      drainResolver = null;
      resolve();
    }
  };

  const waitForEncoderQueue = async () => {
    if (!canUseCodecState(videoEncoder.state, 'encode') || videoEncoder.encodeQueueSize <= highWaterMark) {
      return;
    }
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (drainResolver === done) drainResolver = null;
        resolve();
      };
      drainResolver = done;
      void keepAlive.sleep(60).then(done);
    });
  };

  let audioEncoder: AudioEncoder | null = null;

  const totalFrames = Math.max(1, Math.round(comp.duration * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const keyFrameInterval = Math.max(1, Math.round(fps));

  try {
    if (!canUseCodecState(videoEncoder.state, 'configure')) {
      throw new Error('VideoEncoder not in unconfigured state');
    }
    videoEncoder.configure(selectedAvc.config);

    if (aacSupported && mixedAudio) {
      const aacEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          if (!muxerFinalized) {
            try {
              muxer.addAudioChunk(chunk, meta);
            } catch (err) {
              encodeError = normalizeError(err, 'Audio mux failed');
            }
          }
        },
        error: (err) => {
          encodeError = normalizeError(err, 'AudioEncoder failed');
        },
      });
      if (canUseCodecState(aacEncoder.state, 'configure')) {
        aacEncoder.configure({
          codec: 'mp4a.40.2',
          numberOfChannels: 2,
          sampleRate,
          bitrate: 128_000,
        });
        audioEncoder = aacEncoder;
      } else {
        try {
          if (canUseCodecState(aacEncoder.state, 'close')) aacEncoder.close();
        } catch {
          // ignore
        }
      }
    }

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (signal?.aborted) {
        throw createAbortError('Export cancelled');
      }
      if (encodeError) {
        throw encodeError;
      }
      if (!canUseCodecState(videoEncoder.state, 'encode')) {
        throw new Error('VideoEncoder entered invalid state during export');
      }

      const t = frameIdx / fps;
      await renderCompositionFrame(ctx, comp, t, {
        targetWidth: width,
        targetHeight: height,
        selectedLayerId: null,
        showOverlays: false,
        showSafeMargins: false,
        showMotionPaths: false,
        mediaMap,
        mediaCache,
        syncVideoForExport: true,
        directTarget: true,
      });

      const timestampUs = Math.round((frameIdx * 1_000_000) / fps);
      const videoFrame = new VideoFrame(canvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });
      try {
        if (!canUseCodecState(videoEncoder.state, 'encode')) {
          throw encodeError || new Error('VideoEncoder closed before encode');
        }
        videoEncoder.encode(videoFrame, {
          keyFrame: frameIdx % keyFrameInterval === 0,
        });
      } finally {
        try {
          videoFrame.close();
        } catch {
          // ignore
        }
      }

      await waitForEncoderQueue();

      emitProgress(
        Math.min(0.92, 0.04 + ((frameIdx + 1) / totalFrames) * 0.88),
        `Encoding MP4 frame ${frameIdx + 1} / ${totalFrames}`
      );
    }

    if (audioEncoder && mixedAudio) {
      try {
        emitProgress(0.94, 'Encoding AAC audio track...', true);
        const ch0 = mixedAudio.getChannelData(0);
        const ch1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : ch0;
        const chunkFrames = 2048;
        for (let offset = 0; offset < mixedAudio.length; offset += chunkFrames) {
          if (!canUseCodecState(audioEncoder.state, 'encode')) break;
          const count = Math.min(chunkFrames, mixedAudio.length - offset);
          const planar = new Float32Array(count * 2);
          planar.set(ch0.subarray(offset, offset + count), 0);
          planar.set(ch1.subarray(offset, offset + count), count);
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate,
            numberOfFrames: count,
            numberOfChannels: 2,
            timestamp: Math.round((offset / sampleRate) * 1_000_000),
            data: planar,
          });
          try {
            if (canUseCodecState(audioEncoder.state, 'encode')) {
              audioEncoder.encode(audioData);
            }
          } finally {
            try {
              audioData.close();
            } catch {
              // ignore
            }
          }
        }
        if (canUseCodecState(audioEncoder.state, 'flush')) {
          await audioEncoder.flush();
        }
        if (canUseCodecState(audioEncoder.state, 'close')) {
          audioEncoder.close();
        }
      } catch {
        try {
          if (audioEncoder && canUseCodecState(audioEncoder.state, 'close')) {
            audioEncoder.close();
          }
        } catch {
          // ignore
        }
      }
    }

    emitProgress(0.97, 'Finalizing fast-start MP4...', true);
    if (canUseCodecState(videoEncoder.state, 'flush')) {
      await videoEncoder.flush();
    }
    if (canUseCodecState(videoEncoder.state, 'close')) {
      videoEncoder.close();
    }
    if (encodeError) throw encodeError;

    muxerFinalized = true;
    muxer.finalize();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    const endClock = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      blob,
      mimeType: 'video/mp4',
      extension: 'mp4',
      usedFallbackFormat: false,
      elapsedMs: Math.max(0, endClock - startClock),
      processedBy: 'browser',
      targetWidth: width,
      targetHeight: height,
    };
  } catch (err) {
    muxerFinalized = true;
    try {
      if (canUseCodecState(videoEncoder.state, 'close')) videoEncoder.close();
    } catch {
      // ignore
    }
    try {
      if (audioEncoder && canUseCodecState(audioEncoder.state, 'close')) {
        audioEncoder.close();
      }
    } catch {
      // ignore
    }
    if (isAbortError(err)) throw createAbortError('Export cancelled');
    return null;
  }
}

async function exportWithBrowserMediaRecorder(
  comp: Composition,
  mediaMap: Map<string, MediaItem>,
  audioTracks: Layer[],
  options: ExportOptions,
  keepAlive: BackgroundKeepAlive
): Promise<ExportResult> {
  const { width, height, fps, format, bitrate, onProgress, signal } = options;
  const fallbackClock = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const emitProgress = createProgressThrottler(onProgress);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx =
    canvas.getContext('2d', { alpha: false, desynchronized: true }) || canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize 2D export canvas');

  const hasActiveMediaAudio = audioTracks.length > 0;
  const { mimeType, extension, usedFallbackFormat } = detectSupportedExportMime(
    format,
    hasActiveMediaAudio
  );
  const videoStream = canvas.captureStream(fps);
  const mediaCache = createMediaCache();

  let audioCtx: AudioContext | null = null;
  const audioSources: AudioBufferSourceNode[] = [];
  const combinedStream = new MediaStream(videoStream.getVideoTracks());

  emitProgress(0.02, 'Initializing renderer...', true);

  await Promise.all([
    prewarmExportMedia(comp, mediaMap, mediaCache),
    (async () => {
      if (audioTracks.length === 0 || typeof AudioContext === 'undefined') return;
      try {
        audioCtx = new AudioContext();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        const localCtx = audioCtx;
        const decodedList = await Promise.all(
          audioTracks.map(async (layer) => {
            const media = mediaMap.get(layer.mediaId!);
            if (!media || media.missing) return null;
            const resp = await fetch(media.url);
            const arr = await resp.arrayBuffer();
            if (!canUseAudioContext(localCtx.state, 'use')) return null;
            const decoded = await localCtx.decodeAudioData(arr.slice(0));
            return { layer, decoded };
          })
        );
        if (!canUseAudioContext(localCtx.state, 'use')) return;
        const dest = localCtx.createMediaStreamDestination();
        const now = localCtx.currentTime;
        for (const item of decodedList) {
          if (!item) continue;
          const { layer, decoded } = item;
          const rawStart = now + layer.inPoint;
          const rawEnd = now + layer.outPoint;
          const sched = clampAudioSchedule(
            rawStart,
            Math.max(0, layer.inPoint - layer.startTime),
            Math.max(0.05, layer.outPoint - layer.inPoint),
            decoded.duration
          );
          if (!sched.valid) continue;
          try {
            const src = localCtx.createBufferSource();
            src.buffer = decoded;
            const gain = localCtx.createGain();
            const vol = Math.max(0, Math.min(2, layer.audio.volume / 100));
            gain.gain.setValueAtTime(layer.audio.fadeIn > 0 ? 0 : vol, sched.startAt);
            if (layer.audio.fadeIn > 0) {
              gain.gain.linearRampToValueAtTime(vol, Math.min(rawEnd, sched.startAt + layer.audio.fadeIn));
            }
            if (layer.audio.fadeOut > 0 && rawEnd - layer.audio.fadeOut > sched.startAt) {
              gain.gain.setValueAtTime(vol, rawEnd - layer.audio.fadeOut);
              gain.gain.linearRampToValueAtTime(0, rawEnd);
            }
            src.connect(gain).connect(dest);
            src.start(sched.startAt, sched.offset, sched.duration);
            audioSources.push(src);
          } catch {
            // ignore non-critical track schedule error
          }
        }
        dest.stream.getAudioTracks().forEach((t) => combinedStream.addTrack(t));
      } catch {
        // Proceed with video-only stream if audio decode fails
      }
    })(),
  ]);

  const closeAudioSafely = () => {
    audioSources.forEach((s) => {
      try {
        s.stop();
      } catch {
        // ignore
      }
    });
    if (audioCtx && canUseAudioContext(audioCtx.state, 'close')) {
      try {
        void audioCtx.close().catch(() => {});
      } catch {
        // ignore
      }
    }
  };

  if (typeof MediaRecorder === 'undefined') {
    closeAudioSafely();
    throw new Error('MediaRecorder is unavailable in this browser');
  }

  const recorderOpts: MediaRecorderOptions = {
    videoBitsPerSecond: BITRATE_BPS[bitrate],
  };
  if (mimeType && MediaRecorder.isTypeSupported(mimeType)) {
    recorderOpts.mimeType = mimeType;
  }

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(combinedStream, recorderOpts);
  } catch {
    try {
      recorder = new MediaRecorder(combinedStream);
    } catch (err) {
      closeAudioSafely();
      throw normalizeError(err, 'Unable to initialize MediaRecorder in this browser');
    }
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const totalFrames = Math.max(1, Math.round(comp.duration * fps));
  const frameMs = 1000 / fps;

  const finishedPromise = new Promise<ExportResult>((resolve, reject) => {
    recorder.onstop = () => {
      closeAudioSafely();
      const finalMime = recorder.mimeType || mimeType || 'video/webm';
      const baseMime =
        finalMime.split(';')[0].trim() || (extension === 'mp4' ? 'video/mp4' : 'video/webm');
      const finalExt = finalMime.includes('mp4')
        ? format === 'mov'
          ? 'mov'
          : 'mp4'
        : finalMime.includes('quicktime')
          ? 'mov'
          : extension;
      const blob = new Blob(chunks, { type: baseMime });
      const endClock = typeof performance !== 'undefined' ? performance.now() : Date.now();
      resolve({
        blob,
        mimeType: baseMime,
        extension: finalExt,
        usedFallbackFormat: finalExt === 'webm' && format !== 'webm' ? true : usedFallbackFormat,
        elapsedMs: Math.max(0, endClock - fallbackClock),
        processedBy: 'browser',
        targetWidth: width,
        targetHeight: height,
      });
    };
    recorder.onerror = (err) => {
      closeAudioSafely();
      reject(normalizeError(err, 'MediaRecorder export failed'));
    };
  });

  try {
    if (canUseMediaRecorder(recorder.state, 'start')) {
      if (extension === 'webm') {
        recorder.start(250);
      } else {
        recorder.start();
      }
    }
  } catch (err) {
    finishedPromise.catch(() => {});
    closeAudioSafely();
    throw normalizeError(err, 'Unable to start MediaRecorder in this browser');
  }

  try {
    for (let frame = 0; frame < totalFrames; frame++) {
      if (signal?.aborted) {
        finishedPromise.catch(() => {});
        if (canUseMediaRecorder(recorder.state, 'stop')) {
          try {
            recorder.stop();
          } catch {
            // ignore
          }
        }
        throw createAbortError('Export cancelled');
      }

      const t = frame / fps;
      await renderCompositionFrame(ctx, comp, t, {
        targetWidth: width,
        targetHeight: height,
        selectedLayerId: null,
        showOverlays: false,
        showSafeMargins: false,
        showMotionPaths: false,
        mediaMap,
        mediaCache,
        syncVideoForExport: true,
        directTarget: true,
      });

      emitProgress(
        Math.min(0.98, (frame + 1) / totalFrames),
        `Rendering frame ${frame + 1} / ${totalFrames}`
      );

      // Web Worker ticker stays unthrottled when tab goes into background
      await keepAlive.sleep(Math.min(20, Math.max(4, frameMs * 0.4)));
    }

    emitProgress(0.99, 'Finalizing container...', true);
    if (canUseMediaRecorder(recorder.state, 'stop')) {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    return await finishedPromise;
  } catch (err) {
    finishedPromise.catch(() => {});
    closeAudioSafely();
    if (canUseMediaRecorder(recorder.state, 'stop')) {
      try {
        recorder.stop();
      } catch {
        // ignore
      }
    }
    if (isAbortError(err)) throw createAbortError('Export cancelled');
    throw normalizeError(err, 'MediaRecorder export failed');
  }
}

async function pollAndDownloadCloudJob(
  jobId: string,
  baseProgress: number,
  targetDims: { width: number; height: number },
  startClock: number,
  options: ExportOptions,
  keepAlive: BackgroundKeepAlive
): Promise<ExportResult> {
  const { signal, onProgress } = options;

  while (true) {
    if (signal?.aborted) {
      void fetch(`/api/export/jobs/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
      throw createAbortError('Export cancelled');
    }

    const statusResp = await fetch(`/api/export/jobs/${jobId}`, { signal });
    if (!statusResp.ok) {
      throw new Error('Failed to check Google Cloud CPU export status');
    }
    const job = await statusResp.json();
    const mapped = baseProgress + (Number(job.progress) || 0) * (0.98 - baseProgress);
    onProgress(Math.min(0.99, mapped), String(job.statusText || 'Processing on Google Cloud CPU...'));

    if (job.status === 'completed') {
      onProgress(0.99, 'Downloading enhanced video from Google Cloud CPU...');
      const dlResp = await fetch(`/api/export/jobs/${jobId}/download`, { signal });
      if (!dlResp.ok) {
        throw new Error('Failed to download finished Cloud CPU video');
      }
      const blob = await dlResp.blob();
      const endClock = typeof performance !== 'undefined' ? performance.now() : Date.now();
      return {
        blob,
        mimeType: String(job.mimeType || 'video/mp4'),
        extension: String(job.extension || 'mp4'),
        usedFallbackFormat: false,
        elapsedMs: Math.max(100, endClock - startClock),
        processedBy: 'cloud-cpu',
        targetWidth: targetDims.width,
        targetHeight: targetDims.height,
      };
    }

    if (job.status === 'failed' || job.status === 'cancelled') {
      if (job.status === 'cancelled') {
        throw createAbortError('Export cancelled');
      }
      throw new Error(job.error || 'Google Cloud CPU export failed');
    }

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', finish);
        }
        resolve();
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', finish, { once: true });
      }
      void keepAlive.sleep(180).then(finish);
    });
  }
}


async function runCloudCpuExport(
  comp: Composition,
  mediaMap: Map<string, MediaItem>,
  audioTracks: Layer[],
  options: ExportOptions,
  keepAlive: BackgroundKeepAlive
): Promise<ExportResult> {
  const startClock = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const topaz = options.topaz ?? DEFAULT_TOPAZ_OPTIONS;
  const targetDims = computeTopazTargetDimensions(
    options.width,
    options.height,
    Boolean(topaz.enabled && topaz.upscale4k)
  );
  const { fps, format, bitrate, signal, onProgress } = options;

  // Path A: Direct Cloud CPU Source Pipeline (skips per-frame browser seeking completely!)
  if (canRunDirectCloudCpuPipeline(comp, mediaMap)) {
    const manifest = buildDirectCloudCpuManifest(comp, mediaMap);
    // Keep base composite within intermediate resolution so Topaz 4K upscaler works at full fidelity
    const baseDims = topaz.enabled && topaz.upscale4k
      ? computeIntermediateCaptureDimensions(options.width, options.height, Boolean(topaz.turbo))
      : { width: options.width, height: options.height };
    manifest.width = baseDims.width;
    manifest.height = baseDims.height;

    onProgress(0.04, 'Connecting to Google Cloud CPU pipeline...');
    const createResp = await fetch('/api/export/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        mode: 'direct',
        width: baseDims.width,
        height: baseDims.height,
        fps,
        duration: comp.duration,
        format,
        bitrate,
        topaz,
        directManifest: manifest,
      }),
    });
    if (!createResp.ok) {
      throw new Error('Could not initialize Google Cloud CPU export job');
    }
    const { jobId } = await createResp.json();

    const mediaIds = manifest.requiredMediaIds;
    for (let i = 0; i < mediaIds.length; i++) {
      if (signal?.aborted) {
        void fetch(`/api/export/jobs/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
        throw createAbortError('Export cancelled');
      }
      const media = mediaMap.get(mediaIds[i]);
      if (!media) continue;
      onProgress(
        0.06 + (i / Math.max(1, mediaIds.length)) * 0.16,
        `Uploading clip ${i + 1} / ${mediaIds.length} to Google Cloud CPU...`
      );
      const mediaResp = await fetch(media.url, { signal });
      const blob = await mediaResp.blob();
      const upResp = await fetch(`/api/export/jobs/${jobId}/input/media_${media.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: blob,
        signal,
      });
      if (!upResp.ok) {
        throw new Error(`Upload failed for media ${media.name}`);
      }
    }

    onProgress(
      0.24,
      topaz.enabled
        ? 'Starting Topaz AI Enhancement on Google Cloud CPU...'
        : 'Starting multi-core render on Google Cloud CPU...'
    );
    const startResp = await fetch(`/api/export/jobs/${jobId}/start`, {
      method: 'POST',
      signal,
    });
    if (!startResp.ok) {
      throw new Error('Failed to start Google Cloud CPU render');
    }

    return pollAndDownloadCloudJob(jobId, 0.25, targetDims, startClock, options, keepAlive);
  }

  // Path B: Full 8-Core Google Cloud Data Center CPU Render (0 browser frame loop -> never pauses in background!)
  const requiredMediaIds: string[] = [];
  const seenMedia = new Set<string>();
  const mediaEntries: MediaItem[] = [];
  for (const layer of comp.layers) {
    if (!layer.visible || !layer.mediaId || seenMedia.has(layer.mediaId)) continue;
    const m = mediaMap.get(layer.mediaId);
    if (!m || m.missing) continue;
    seenMedia.add(layer.mediaId);
    requiredMediaIds.push(m.id);
    mediaEntries.push({
      ...m,
      url: `cloud://${m.id}`,
    });
  }

  const audioClips = audioTracks
    .map((l) => {
      const m = l.mediaId ? mediaMap.get(l.mediaId) : undefined;
      if (!m || m.missing) return null;
      return {
        layerId: l.id,
        mediaId: m.id,
        inPoint: Math.max(0, l.inPoint),
        outPoint: Math.min(comp.duration, Math.max(l.inPoint + 0.05, l.outPoint)),
        startTime: l.startTime,
        volume: Number.isFinite(l.audio.volume) ? l.audio.volume : 100,
        fadeIn: Math.max(0, l.audio.fadeIn || 0),
        fadeOut: Math.max(0, l.audio.fadeOut || 0),
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  onProgress(0.04, 'Dispatching composition to Google Cloud CPU...');
  const createResp = await fetch('/api/export/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      mode: 'cloud-render',
      width: options.width,
      height: options.height,
      fps,
      duration: comp.duration,
      format,
      bitrate,
      topaz,
      composition: comp,
      mediaEntries,
      audioClips,
    }),
  });
  if (!createResp.ok) {
    throw new Error('Could not initialize Google Cloud CPU render job');
  }
  const { jobId } = await createResp.json();

  for (let i = 0; i < requiredMediaIds.length; i++) {
    if (signal?.aborted) {
      void fetch(`/api/export/jobs/${jobId}/cancel`, { method: 'POST' }).catch(() => {});
      throw createAbortError('Export cancelled');
    }
    const media = mediaMap.get(requiredMediaIds[i]);
    if (!media) continue;
    onProgress(
      0.05 + (i / Math.max(1, requiredMediaIds.length)) * 0.12,
      `Uploading media ${i + 1} / ${requiredMediaIds.length} to Google Cloud CPU...`
    );
    const mediaResp = await fetch(media.url, { signal });
    const blob = await mediaResp.blob();
    const upResp = await fetch(`/api/export/jobs/${jobId}/input/media_${media.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: blob,
      signal,
    });
    if (!upResp.ok) {
      throw new Error(`Upload failed for media ${media.name}`);
    }
  }

  onProgress(
    0.18,
    topaz.enabled
      ? 'Rendering + Topaz AI Enhancement on Google Cloud CPU...'
      : 'Rendering across Google Cloud CPU cores...'
  );
  const startResp = await fetch(`/api/export/jobs/${jobId}/start`, {
    method: 'POST',
    signal,
  });
  if (!startResp.ok) {
    throw new Error('Failed to start Google Cloud CPU processing');
  }

  return pollAndDownloadCloudJob(jobId, 0.18, targetDims, startClock, options, keepAlive);
}

export async function exportCompositionVideo(
  comp: Composition,
  mediaMap: Map<string, MediaItem>,
  options: ExportOptions
): Promise<ExportResult> {
  const { format, engineMode = 'cloud-cpu', topaz = DEFAULT_TOPAZ_OPTIONS, onProgress } = options;

  const audioTracks = comp.layers.filter(
    (l) => (l.type === 'audio' || l.type === 'video') && l.visible && !l.audio.muted && l.mediaId
  );
  const hasActiveMediaAudio = audioTracks.some((l) => {
    const m = l.mediaId ? mediaMap.get(l.mediaId) : undefined;
    return !!m && !m.missing;
  });
  const activeAudioTracks = hasActiveMediaAudio ? audioTracks : [];

  const keepAlive = acquireBackgroundKeepAlive();
  try {
    // 1. Primary Cloud CPU Engine (fast, multi-core FFmpeg + Topaz AI Enhancement, background-safe)
    if (engineMode === 'cloud-cpu') {
      const caps = await fetchCloudCpuCapabilities();
      if (caps.cloudCpu) {
        try {
          return await runCloudCpuExport(comp, mediaMap, activeAudioTracks, options, keepAlive);
        } catch (err) {
          if (isAbortError(err)) throw createAbortError('Export cancelled');
          // If hybrid/direct upload failed transiently, fall back cleanly to browser path
          onProgress(0.05, 'Falling back to local accelerated renderer...');
        }
      }
    }

    const finalDims = computeTopazTargetDimensions(
      options.width,
      options.height,
      Boolean(topaz.enabled && topaz.upscale4k)
    );
    const localOptions: ExportOptions = {
      ...options,
      width: finalDims.width,
      height: finalDims.height,
    };

    // 2. Local accelerated WebCodecs + mp4-muxer (with Web Worker unthrottled keepalive)
    if (format === 'mp4' || format === 'mov') {
      const mp4Res = await exportWithWebCodecsMp4(
        comp,
        mediaMap,
        activeAudioTracks,
        localOptions,
        keepAlive
      );
      if (mp4Res) {
        return mp4Res;
      }
    }

    // 3. Fallback MediaRecorder (with Web Worker unthrottled keepalive)
    return await exportWithBrowserMediaRecorder(
      comp,
      mediaMap,
      activeAudioTracks,
      localOptions,
      keepAlive
    );
  } finally {
    keepAlive.dispose();
  }
}
