import type { EffectType } from '../types/editor';

export interface VideoEncoderConfigCandidate {
  codec: string;
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
  avc: { format: 'avc' };
  hardwareAcceleration?: 'prefer-hardware' | 'prefer-software' | 'no-preference';
  latencyMode?: 'quality' | 'realtime';
}

export function buildVideoEncoderConfigs(
  codec: string,
  width: number,
  height: number,
  fps: number,
  bitrateBps: number
): VideoEncoderConfigCandidate[] {
  return [
    {
      codec,
      width,
      height,
      bitrate: bitrateBps,
      framerate: fps,
      avc: { format: 'avc' },
      hardwareAcceleration: 'prefer-hardware',
      latencyMode: 'realtime',
    },
    {
      codec,
      width,
      height,
      bitrate: bitrateBps,
      framerate: fps,
      avc: { format: 'avc' },
      hardwareAcceleration: 'prefer-hardware',
    },
    {
      codec,
      width,
      height,
      bitrate: bitrateBps,
      framerate: fps,
      avc: { format: 'avc' },
      latencyMode: 'realtime',
    },
    {
      codec,
      width,
      height,
      bitrate: bitrateBps,
      framerate: fps,
      avc: { format: 'avc' },
    },
  ];
}

export function createProgressThrottler(
  onProgress: (progress: number, statusText: string) => void,
  minIntervalMs = 80,
  minDelta = 0.015,
  nowFn: () => number = () =>
    typeof performance !== 'undefined' ? performance.now() : Date.now()
): (progress: number, statusText: string, force?: boolean) => void {
  let lastEmitAt = -Infinity;
  let lastProgress = -1;
  let lastText = '';

  return (progress: number, statusText: string, force = false) => {
    const clamped = Math.max(0, Math.min(1, progress));
    const safeProgress = Math.max(lastProgress, clamped);
    const now = nowFn();
    const shouldEmit =
      force ||
      lastProgress < 0 ||
      safeProgress >= 0.94 ||
      safeProgress - lastProgress >= minDelta ||
      now - lastEmitAt >= minIntervalMs ||
      (statusText !== lastText && !statusText.startsWith('Encoding MP4 frame') && !statusText.startsWith('Rendering frame'));

    if (!shouldEmit) return;
    lastEmitAt = now;
    lastProgress = safeProgress;
    lastText = statusText;
    onProgress(safeProgress, statusText);
  };
}

export function computeAdaptiveQueueLimits(width: number, height: number): {
  highWaterMark: number;
  lowWaterMark: number;
} {
  const pixels = width * height;
  if (pixels >= 1920 * 1080) {
    return { highWaterMark: 12, lowWaterMark: 5 };
  }
  return { highWaterMark: 16, lowWaterMark: 6 };
}

export function formatExportDuration(elapsedMs: number, durationSec: number): string {
  const secs = Math.max(0.1, elapsedMs / 1000);
  const speed = durationSec > 0 ? durationSec / secs : 0;
  if (speed >= 1) {
    return `Render complete in ${secs.toFixed(1)}s (${speed.toFixed(1)}× realtime)`;
  }
  return `Render complete in ${secs.toFixed(1)}s`;
}

// Zero-allocation packed RGB helper matching hslToRgb rounding: (r << 16) | (g << 8) | b
export function hslToRgbPacked(hDeg: number, s: number, l: number): number {
  if (s === 0) {
    const v = Math.round(l * 255) & 255;
    return (v << 16) | (v << 8) | v;
  }
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const span = (q - p) * 6;

  let tr = h + 1 / 3;
  if (tr > 1) tr -= 1;
  let rNorm = p;
  if (tr < 1 / 6) rNorm = p + span * tr;
  else if (tr < 0.5) rNorm = q;
  else if (tr < 2 / 3) rNorm = p + span * (2 / 3 - tr);

  let gNorm = p;
  if (h < 1 / 6) gNorm = p + span * h;
  else if (h < 0.5) gNorm = q;
  else if (h < 2 / 3) gNorm = p + span * (2 / 3 - h);

  let tb = h - 1 / 3;
  if (tb < 0) tb += 1;
  let bNorm = p;
  if (tb < 1 / 6) bNorm = p + span * tb;
  else if (tb < 0.5) bNorm = q;
  else if (tb < 2 / 3) bNorm = p + span * (2 / 3 - tb);

  const r = Math.round(rNorm * 255) & 255;
  const g = Math.round(gNorm * 255) & 255;
  const b = Math.round(bNorm * 255) & 255;
  return (r << 16) | (g << 8) | b;
}

const PURE_POINT_PIXEL_EFFECTS = new Set<EffectType>([
  'exposure',
  'vibrance',
  'invert',
  'threshold',
  'solarize',
  'tritone',
  'temperature',
  'tint',
  'colorBalance',
  'curves',
  'levels',
  'filmGrain',
  'noise',
  'posterize',
  'retroFilm',
  'sInvert',
  'sFlicker',
  'sMathOps',
  'sHotspots',
  'colorKey',
  'ccToner',
  'colorLut',
  'basicColorCorrection',
  'colorGrading',
  'advancedColor',
  'colorAdjust',
]);

const POINT_WITH_POST_CANVAS_EFFECTS = new Set<EffectType>([
  'magicBulletLooks',
  'memory',
]);

export function isPointPixelEffect(type: EffectType): boolean {
  return PURE_POINT_PIXEL_EFFECTS.has(type) || POINT_WITH_POST_CANVAS_EFFECTS.has(type);
}

export function effectRequiresFlushAfterPointPass(type: EffectType): boolean {
  return POINT_WITH_POST_CANVAS_EFFECTS.has(type);
}
