import type { MediaItem, MediaKind } from '../types/editor';
import { canSeekMediaElement, canUseAudioContext, hasDrawableSourceDimensions } from './stateGuards';

export function detectMediaKind(file: File): MediaKind {
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  if (
    mime.startsWith('video/') ||
    /\.(mp4|mov|m4v|webm|mkv|avi|3gp|3g2|mts|m2ts|ts|mpg|mpeg|ogv)$/i.test(name)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|aac|m4a|ogg|opus|flac|caf|aiff|aif|wma)$/i.test(name)
  ) {
    return 'audio';
  }
  return 'image';
}

const MAX_WAVEFORM_DECODE_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_DECODE_BYTES = 40 * 1024 * 1024;

function computeWaveformPeaks(channelData: Float32Array, bars: number): number[] {
  const blockSize = Math.max(1, Math.floor(channelData.length / bars));
  const peaks: number[] = [];
  for (let i = 0; i < bars; i++) {
    const start = i * blockSize;
    let max = 0;
    const step = Math.max(1, Math.floor(blockSize / 64));
    for (let j = 0; j < blockSize && start + j < channelData.length; j += step) {
      const v = Math.abs(channelData[start + j]);
      if (v > max) max = v;
    }
    peaks.push(Math.min(1, Math.max(0.08, max)));
  }
  return peaks;
}

async function decodeWaveformAndDuration(
  file: Blob,
  bars: number,
  maxBytes: number
): Promise<{ waveform: number[]; duration?: number }> {
  if (file.size > maxBytes) {
    return { waveform: fallbackWaveform(bars) };
  }
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx) return { waveform: fallbackWaveform(bars) };

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const buf = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(buf.slice(0));
    const channelData = audioBuffer.getChannelData(0);
    return {
      waveform: computeWaveformPeaks(channelData, bars),
      duration:
        Number.isFinite(audioBuffer.duration) && audioBuffer.duration > 0
          ? audioBuffer.duration
          : undefined,
    };
  } catch {
    return { waveform: fallbackWaveform(bars) };
  } finally {
    if (ctx && canUseAudioContext(ctx.state, 'close')) {
      try {
        await ctx.close().catch(() => {});
      } catch {
        // ignore
      }
    }
  }
}

export async function extractAudioWaveform(file: Blob, bars = 64): Promise<number[]> {
  const res = await decodeWaveformAndDuration(file, bars, MAX_WAVEFORM_DECODE_BYTES);
  return res.waveform;
}

function fallbackWaveform(bars: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < bars; i++) {
    out.push(0.25 + 0.45 * Math.abs(Math.sin(i * 0.45) * Math.cos(i * 0.17)));
  }
  return out;
}

/**
 * Pure PCM beat/onset transient detector for audio tracks & unit testing.
 */
export function detectBeatsFromPcm(
  channelData: Float32Array,
  sampleRate: number,
  maxBeats = 120,
  minIntervalSec = 0.28
): number[] {
  if (!channelData || channelData.length === 0 || sampleRate <= 0) return [];
  const winSize = Math.max(128, Math.floor(sampleRate * 0.02)); // 20ms energy frames
  const energies: number[] = [];
  for (let i = 0; i < channelData.length; i += winSize) {
    let sum = 0;
    const end = Math.min(channelData.length, i + winSize);
    for (let j = i; j < end; j++) {
      const s = channelData[j];
      sum += s * s;
    }
    energies.push(Math.sqrt(sum / Math.max(1, end - i)));
  }

  if (energies.length < 3) return [];
  const avgEnergy = energies.reduce((a, b) => a + b, 0) / energies.length;
  if (avgEnergy <= 1e-5) return [];

  const beats: number[] = [];
  const localRadius = 8; // +/- 160ms local average window
  let lastBeatTime = -minIntervalSec;

  for (let i = 1; i < energies.length - 1; i++) {
    const e = energies[i];
    if (e < energies[i - 1] || e < energies[i + 1]) continue; // local peak check

    const lo = Math.max(0, i - localRadius);
    const hi = Math.min(energies.length - 1, i + localRadius);
    let localSum = 0;
    for (let k = lo; k <= hi; k++) localSum += energies[k];
    const localAvg = localSum / (hi - lo + 1);

    if (e > Math.max(avgEnergy * 1.15, localAvg * 1.38)) {
      const t = Number(((i * winSize) / sampleRate).toFixed(3));
      if (t - lastBeatTime >= minIntervalSec) {
        beats.push(t);
        lastBeatTime = t;
        if (beats.length >= maxBeats) break;
      }
    }
  }
  return beats;
}

export async function detectAudioBeats(file: Blob, maxBeats = 120): Promise<number[]> {
  if (file.size > MAX_AUDIO_DECODE_BYTES) return [];
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx) return [];

  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const buf = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(buf.slice(0));
    return detectBeatsFromPcm(audioBuffer.getChannelData(0), audioBuffer.sampleRate, maxBeats);
  } catch {
    return [];
  } finally {
    if (ctx && canUseAudioContext(ctx.state, 'close')) {
      try {
        await ctx.close().catch(() => {});
      } catch {
        // ignore
      }
    }
  }
}

export async function processImportedFile(
  file: File,
  existingId?: string
): Promise<{ item: MediaItem; blob: Blob }> {
  const kind = detectMediaKind(file);
  const url = URL.createObjectURL(file);
  const id = existingId || `med_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  if (kind === 'image') {
    const imgInfo = await new Promise<{ width: number; height: number; thumb: string }>((resolve) => {
      const img = new Image();
      let settled = false;
      const finish = (info: { width: number; height: number; thumb: string }) => {
        if (settled) return;
        settled = true;
        resolve(info);
      };
      img.onload = () => {
        let thumb = '';
        try {
          const canvas = document.createElement('canvas');
          const scale = Math.min(1, 240 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          canvas.width = Math.max(1, Math.round((img.naturalWidth || 240) * scale));
          canvas.height = Math.max(1, Math.round((img.naturalHeight || 240) * scale));
          const c = canvas.getContext('2d');
          if (c) {
            c.drawImage(img, 0, 0, canvas.width, canvas.height);
            thumb = canvas.toDataURL('image/png');
          }
        } catch {
          thumb = '';
        }
        finish({
          width: img.naturalWidth || 1080,
          height: img.naturalHeight || 1080,
          thumb,
        });
      };
      img.onerror = () => finish({ width: 1080, height: 1080, thumb: '' });
      setTimeout(() => finish({ width: 1080, height: 1080, thumb: '' }), 2000);
      img.src = url;
    });

    return {
      item: {
        id,
        name: file.name,
        kind: 'image',
        mimeType: file.type || 'image/png',
        size: file.size,
        width: imgInfo.width,
        height: imgInfo.height,
        url,
        thumbnailUrl: imgInfo.thumb || url,
        missing: false,
        createdAt: Date.now(),
      },
      blob: file,
    };
  }

  if (kind === 'video') {
    const videoInfo = await new Promise<{
      width: number;
      height: number;
      duration: number;
      thumb: string;
    }>((resolve) => {
      const vid = document.createElement('video');
      vid.preload = 'auto';
      vid.muted = true;
      vid.playsInline = true;
      let resolved = false;
      let capturedWidth = 0;
      let capturedHeight = 0;
      let capturedDuration = 0;

      const captureThumb = () => {
        try {
          if (!hasDrawableSourceDimensions(vid.videoWidth, vid.videoHeight)) return '';
          const canvas = document.createElement('canvas');
          const scale = Math.min(1, 240 / Math.max(vid.videoWidth, vid.videoHeight));
          canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
          const c = canvas.getContext('2d');
          if (!c) return '';
          c.drawImage(vid, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/jpeg', 0.78);
        } catch {
          return '';
        }
      };

      const done = (thumb: string) => {
        if (resolved) return;
        resolved = true;
        const w = vid.videoWidth || capturedWidth || 1080;
        const h = vid.videoHeight || capturedHeight || 1920;
        const rawDur =
          Number.isFinite(vid.duration) && vid.duration > 0
            ? vid.duration
            : capturedDuration > 0
              ? capturedDuration
              : 5;
        resolve({
          width: w,
          height: h,
          duration: rawDur,
          thumb,
        });
      };

      vid.onloadedmetadata = () => {
        if (vid.videoWidth > 0) capturedWidth = vid.videoWidth;
        if (vid.videoHeight > 0) capturedHeight = vid.videoHeight;
        if (Number.isFinite(vid.duration) && vid.duration > 0) capturedDuration = vid.duration;
      };
      vid.onloadeddata = () => {
        if (vid.videoWidth > 0) capturedWidth = vid.videoWidth;
        if (vid.videoHeight > 0) capturedHeight = vid.videoHeight;
        if (Number.isFinite(vid.duration) && vid.duration > 0) capturedDuration = vid.duration;
        try {
          if (!canSeekMediaElement(vid.readyState, vid.duration)) {
            done(captureThumb());
            return;
          }
          const seekTarget = Math.min(0.25, Math.max(0.01, (vid.duration || 1) * 0.1));
          if (Math.abs(vid.currentTime - seekTarget) < 0.01) {
            done(captureThumb());
          } else {
            vid.currentTime = seekTarget;
          }
        } catch {
          done(captureThumb());
        }
      };
      vid.onseeked = () => {
        done(captureThumb());
      };
      vid.onerror = () => done('');
      setTimeout(() => done(captureThumb()), 2800);
      vid.src = url;
      try {
        vid.load();
      } catch {
        // ignore load call error on older browsers
      }
    });

    const waveform = await extractAudioWaveform(file, 64);

    return {
      item: {
        id,
        name: file.name,
        kind: 'video',
        mimeType: file.type || 'video/mp4',
        size: file.size,
        width: videoInfo.width,
        height: videoInfo.height,
        duration: videoInfo.duration,
        url,
        thumbnailUrl: videoInfo.thumb,
        waveform,
        missing: false,
        createdAt: Date.now(),
      },
      blob: file,
    };
  }

  // Audio: probe HTMLAudioElement duration + single-pass WebAudio decode for waveform & duration fallback
  const elementDurPromise = new Promise<number | undefined>((resolve) => {
    const aud = document.createElement('audio');
    aud.preload = 'metadata';
    let settled = false;
    const finish = (d?: number) => {
      if (settled) return;
      settled = true;
      resolve(d && Number.isFinite(d) && d > 0 ? d : undefined);
    };
    aud.onloadedmetadata = () => finish(aud.duration);
    aud.onerror = () => finish(undefined);
    setTimeout(() => finish(undefined), 2000);
    aud.src = url;
    try {
      aud.load();
    } catch {
      // ignore
    }
  });

  const decodedPromise = decodeWaveformAndDuration(file, 72, MAX_AUDIO_DECODE_BYTES);
  const [elementDur, decoded] = await Promise.all([elementDurPromise, decodedPromise]);
  const finalDuration = elementDur || decoded.duration || 8;

  return {
    item: {
      id,
      name: file.name,
      kind: 'audio',
      mimeType: file.type || 'audio/mpeg',
      size: file.size,
      duration: finalDuration,
      url,
      waveform: decoded.waveform,
      missing: false,
      createdAt: Date.now(),
    },
    blob: file,
  };
}
