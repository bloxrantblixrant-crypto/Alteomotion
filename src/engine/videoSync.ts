export interface VideoSyncInput {
  isPlaying: boolean;
  syncVideoForExport: boolean;
  instantSpeed: number;
  effectiveSpeed: number;
  reverse: boolean;
  freezeFrameTime: number | null;
  hasVariableRemap: boolean;
  evalMatchesCompTime: boolean;
  clampedSrcTime: number;
  vidCurrentTime: number;
  vidReadyState: number;
  vidSeeking: boolean;
  vidPaused: boolean;
  vidPlaybackRate: number;
  fps: number;
}

export interface VideoSyncPlan {
  mode: 'nativePlay' | 'pausedSeek';
  shouldSeek: boolean;
  seekTarget: number;
  useExactSeek: boolean;
  targetPlaybackRate: number;
  shouldCallPlay: boolean;
  shouldCallPause: boolean;
  canRecordLastGoodFrame: boolean;
}

/**
 * Clamps requested source video timestamp into a valid seekable range,
 * leaving a tiny EOF safety margin so the browser does not decode a blank tail frame.
 */
export function clampVideoSourceTime(
  sourceTime: number,
  mediaDuration?: number,
  elementDuration?: number
): number {
  const safeElDur =
    elementDuration !== undefined && Number.isFinite(elementDuration) && elementDuration > 0
      ? elementDuration
      : undefined;
  const safeMediaDur =
    mediaDuration !== undefined && Number.isFinite(mediaDuration) && mediaDuration > 0
      ? mediaDuration
      : undefined;
  const dur = safeElDur ?? safeMediaDur ?? 10;
  const maxSeek = dur > 0.05 ? Math.max(0, dur - 0.005) : Math.max(0, dur);
  const raw = Number.isFinite(sourceTime) ? sourceTime : 0;
  return Math.max(0, Math.min(maxSeek, raw));
}

/**
 * Computes exact video element synchronization actions for both paused stick scrubbing
 * (frame-accurate frozen preview frame at CTI) and active playback starting from the CTI.
 */
export function computeVideoSyncPlan(input: VideoSyncInput): VideoSyncPlan {
  const fps = Math.max(24, Number.isFinite(input.fps) ? input.fps : 30);

  const canNativePlay =
    Boolean(input.isPlaying) &&
    !input.syncVideoForExport &&
    !input.reverse &&
    input.freezeFrameTime === null &&
    input.evalMatchesCompTime &&
    input.instantSpeed >= 0.1 &&
    (!input.hasVariableRemap || (input.instantSpeed >= 0.25 && input.instantSpeed <= 4.0));

  if (canNativePlay) {
    const rawRate = input.hasVariableRemap ? input.instantSpeed : input.effectiveSpeed;
    const targetPlaybackRate = Math.max(
      0.25,
      Math.min(4, Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 1)
    );
    // When starting playback from paused state, demand tight alignment to the timeline stick
    const driftLimit = input.vidPaused ? 0.025 : input.hasVariableRemap ? 0.08 : 0.18;
    const diff = Math.abs(input.vidCurrentTime - input.clampedSrcTime);
    const shouldSeek = input.vidReadyState >= 1 && !input.vidSeeking && diff > driftLimit;
    const canRecordLastGoodFrame =
      !input.vidSeeking && input.vidReadyState >= 2 && diff <= 0.25;

    return {
      mode: 'nativePlay',
      shouldSeek,
      seekTarget: input.clampedSrcTime,
      useExactSeek: true,
      targetPlaybackRate,
      shouldCallPlay: input.vidPaused,
      shouldCallPause: false,
      canRecordLastGoodFrame,
    };
  }

  // Paused / Export / Reverse / Sub-0.25x scrubbing mode -> exact frame freeze at stick
  const seekThreshold = input.isPlaying
    ? Math.max(0.015, 1 / Math.max(30, fps * 1.5))
    : Math.min(0.012, 0.35 / fps);
  const diff = Math.abs(input.vidCurrentTime - input.clampedSrcTime);
  const shouldSeek =
    input.vidReadyState >= 1 &&
    (input.syncVideoForExport ? diff > seekThreshold : !input.vidSeeking && diff > seekThreshold);
  const canRecordLastGoodFrame =
    !input.vidSeeking &&
    input.vidReadyState >= 2 &&
    diff <= Math.max(0.08, 1.5 / fps);

  return {
    mode: 'pausedSeek',
    shouldSeek,
    seekTarget: input.clampedSrcTime,
    useExactSeek: true,
    targetPlaybackRate: 1,
    shouldCallPlay: false,
    shouldCallPause: !input.vidPaused,
    canRecordLastGoodFrame,
  };
}

export interface VideoFrameSourceInput {
  clampedSrcTime: number;
  vidCurrentTime: number;
  vidReady: boolean;
  vidSeeking: boolean;
  hasReverseBankHit: boolean;
  hasRingFrame: boolean;
  nearestRingDist: number;
  lastGoodSrcTime: number | null;
}

export type VideoFrameSourceKind = 'bank' | 'ring' | 'video' | 'lastGood' | 'none';

/**
 * Picks the visual frame source for a video layer so dragging backward across
 * keyframes/GOP boundaries prefers nearby decoded ring frames instead of
 * painting stale lastGood frames cached where playback was previously paused.
 */
export function selectVideoFrameSource(input: VideoFrameSourceInput): VideoFrameSourceKind {
  if (input.hasReverseBankHit) {
    return 'bank';
  }

  if (input.hasRingFrame) {
    if (!input.vidReady && input.nearestRingDist <= 1.2) {
      return 'ring';
    }
    if (input.vidSeeking && input.vidReady && input.nearestRingDist <= 0.25) {
      return 'ring';
    }
    const vidDist = input.vidReady
      ? Math.abs(input.vidCurrentTime - input.clampedSrcTime)
      : Infinity;
    if (
      input.vidReady &&
      vidDist > 0.12 &&
      input.nearestRingDist <= 0.2 &&
      input.nearestRingDist < vidDist * 0.6
    ) {
      return 'ring';
    }
  }

  if (input.vidReady) {
    return 'video';
  }

  if (
    input.lastGoodSrcTime !== null &&
    Number.isFinite(input.lastGoodSrcTime) &&
    Math.abs(input.lastGoodSrcTime - input.clampedSrcTime) <= 0.5
  ) {
    return 'lastGood';
  }

  return 'none';
}

export interface SeekedCheckInput {
  vidPaused: boolean;
  vidReadyState: number;
  pendingTarget: number | undefined;
  vidCurrentTime: number;
  mediaDuration?: number;
  elementDuration?: number;
}

/**
 * Determines on `vid.onseeked` whether the browser's seek finished behind the
 * latest stick target — including when the user pressed Play right after dragging
 * the stick backward while an intermediate seek was still in flight.
 */
export function shouldReapplySeekOnSeeked(input: SeekedCheckInput): {
  shouldSeek: boolean;
  targetTime: number;
} {
  if (input.pendingTarget === undefined || input.vidReadyState < 1) {
    return { shouldSeek: false, targetTime: 0 };
  }
  const capped = clampVideoSourceTime(
    input.pendingTarget,
    input.mediaDuration,
    input.elementDuration
  );
  const diff = Math.abs(input.vidCurrentTime - capped);
  const threshold = input.vidPaused ? 0.01 : 0.12;
  return {
    shouldSeek: diff > threshold,
    targetTime: capped,
  };
}

