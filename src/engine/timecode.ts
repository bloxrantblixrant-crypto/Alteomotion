import type { FPSOption } from '../types/editor';

export function frameToSeconds(frame: number, fps: FPSOption): number {
  if (fps <= 0) return 0;
  return frame / fps;
}

export function secondsToFrame(seconds: number, fps: FPSOption): number {
  if (fps <= 0) return 0;
  return Math.round(seconds * fps);
}

export function clampTime(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds)) return 0;
  return Math.max(0, Math.min(duration, seconds));
}

export function snapTimeToFrame(seconds: number, fps: FPSOption): number {
  const f = secondsToFrame(seconds, fps);
  return frameToSeconds(f, fps);
}

export function formatTimecode(seconds: number, fps: FPSOption): string {
  const safeSeconds = Math.max(0, seconds);
  const totalFrames = Math.round(safeSeconds * fps);
  const frames = totalFrames % fps;
  const totalWholeSeconds = Math.floor(totalFrames / fps);
  const secs = totalWholeSeconds % 60;
  const mins = Math.floor(totalWholeSeconds / 60) % 60;
  const hrs = Math.floor(totalWholeSeconds / 3600);

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
  }
  return `${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatCompactSeconds(seconds: number): string {
  const safe = Math.max(0, seconds);
  if (safe < 60) {
    return `${safe.toFixed(1)}s`;
  }
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface RulerTick {
  time: number;
  label: string;
  major: boolean;
}

export function generateRulerTicks(
  duration: number,
  fps: FPSOption,
  pixelsPerSecond: number
): RulerTick[] {
  const safeDur = Math.max(0.1, duration);
  const safePps = Math.max(1, pixelsPerSecond);
  const ticks: RulerTick[] = [];

  // Adapt major intervals dynamically to support both micro-zooms and 10+ minute long clips
  const CANDIDATE_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
  let majorStep = CANDIDATE_STEPS[CANDIDATE_STEPS.length - 1];
  for (const step of CANDIDATE_STEPS) {
    const spacingPx = step * safePps;
    const estCount = safeDur / step;
    if (spacingPx >= 65 && estCount <= 45) {
      majorStep = step;
      break;
    }
  }

  // Choose minor divisions: keep tick count under 80 for silky smooth scrubbing
  let minorDivisions = 1;
  const majorSpacing = majorStep * safePps;
  if (majorSpacing >= 180) minorDivisions = 5;
  else if (majorSpacing >= 95) minorDivisions = 2;

  const minorStep = majorStep / minorDivisions;
  const totalSteps = Math.min(85, Math.ceil(safeDur / minorStep));

  for (let i = 0; i <= totalSteps; i++) {
    const t = Number((i * minorStep).toFixed(4));
    if (t > safeDur + 0.0001) break;
    const isMajor = i % minorDivisions === 0;
    ticks.push({
      time: t,
      major: isMajor,
      label: isMajor ? formatTimecode(t, fps) : '',
    });
  }
  return ticks;
}

export function applySnapToPlayhead(
  candidateTime: number,
  playheadTime: number,
  snapEnabled: boolean,
  pixelsPerSecond: number,
  thresholdPx = 10
): number {
  if (!snapEnabled) return candidateTime;
  const thresholdSec = thresholdPx / Math.max(10, pixelsPerSecond);
  if (Math.abs(candidateTime - playheadTime) <= thresholdSec) {
    return playheadTime;
  }
  return candidateTime;
}

export function applySnapToTargets(
  candidateTime: number,
  targets: number[],
  snapEnabled: boolean,
  pixelsPerSecond: number,
  thresholdPx = 10
): number {
  if (!snapEnabled || targets.length === 0) return candidateTime;
  const thresholdSec = thresholdPx / Math.max(10, pixelsPerSecond);
  let best = candidateTime;
  let bestDist = thresholdSec;
  for (const t of targets) {
    const d = Math.abs(candidateTime - t);
    if (d <= bestDist) {
      bestDist = d;
      best = t;
    }
  }
  return best;
}

export function computeScrubTimeFromDelta(
  startPlayhead: number,
  deltaClientX: number,
  deltaScrollLeft: number,
  pixelsPerSecond: number,
  duration: number
): number {
  const safePps = Math.max(1, pixelsPerSecond);
  const safeDuration = Math.max(0, duration);
  const deltaPx = deltaClientX + deltaScrollLeft;
  const rawTime = startPlayhead + deltaPx / safePps;
  return clampTime(rawTime, safeDuration);
}
