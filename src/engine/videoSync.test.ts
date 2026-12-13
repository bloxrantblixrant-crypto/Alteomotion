import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampVideoSourceTime,
  computeVideoSyncPlan,
  selectVideoFrameSource,
  shouldReapplySeekOnSeeked,
} from './videoSync';

test('clampVideoSourceTime prefers valid element duration and avoids EOF blank tail', () => {
  assert.equal(clampVideoSourceTime(-0.4, 8, 8), 0);
  assert.equal(clampVideoSourceTime(2.35, 8, 8), 2.35);
  assert.equal(clampVideoSourceTime(8.0, 8, 8), 7.995);
  assert.equal(clampVideoSourceTime(12.0, 5, 6), 5.995);
});

test('paused mode freezes on exact stick timestamp without fastSeek and catches 1-frame steps', () => {
  // Moving 1 frame at 30fps (0.0333s) must trigger an exact seek
  const stepPlan = computeVideoSyncPlan({
    isPlaying: false,
    syncVideoForExport: false,
    instantSpeed: 1,
    effectiveSpeed: 1,
    reverse: false,
    freezeFrameTime: null,
    hasVariableRemap: false,
    evalMatchesCompTime: true,
    clampedSrcTime: 2.0333,
    vidCurrentTime: 2.0,
    vidReadyState: 4,
    vidSeeking: false,
    vidPaused: true,
    vidPlaybackRate: 1,
    fps: 30,
  });

  assert.equal(stepPlan.mode, 'pausedSeek');
  assert.equal(stepPlan.shouldSeek, true);
  assert.equal(stepPlan.useExactSeek, true);
  assert.equal(stepPlan.seekTarget, 2.0333);
  assert.equal(stepPlan.canRecordLastGoodFrame, true);
});

test('paused mode refuses to poison lastGoodFrames while browser is still seeking an old frame', () => {
  const whileSeekingPlan = computeVideoSyncPlan({
    isPlaying: false,
    syncVideoForExport: false,
    instantSpeed: 1,
    effectiveSpeed: 1,
    reverse: false,
    freezeFrameTime: null,
    hasVariableRemap: false,
    evalMatchesCompTime: true,
    clampedSrcTime: 4.5,
    vidCurrentTime: 0.0,
    vidReadyState: 4,
    vidSeeking: true,
    vidPaused: true,
    vidPlaybackRate: 1,
    fps: 30,
  });

  assert.equal(whileSeekingPlan.canRecordLastGoodFrame, false);
  assert.equal(whileSeekingPlan.shouldSeek, false);
});

test('pressing play with paused video seeks tightly to stick position even on sub-0.35s offset', () => {
  const startPlayPlan = computeVideoSyncPlan({
    isPlaying: true,
    syncVideoForExport: false,
    instantSpeed: 1,
    effectiveSpeed: 1,
    reverse: false,
    freezeFrameTime: null,
    hasVariableRemap: false,
    evalMatchesCompTime: true,
    clampedSrcTime: 3.25,
    vidCurrentTime: 3.0, // 0.25s offset would previously be skipped by driftLimit=0.35
    vidReadyState: 4,
    vidSeeking: false,
    vidPaused: true,
    vidPlaybackRate: 1,
    fps: 30,
  });

  assert.equal(startPlayPlan.mode, 'nativePlay');
  assert.equal(startPlayPlan.shouldSeek, true);
  assert.equal(startPlayPlan.seekTarget, 3.25);
  assert.equal(startPlayPlan.shouldCallPlay, true);
});

test('steady active playback avoids needless seeking inside normal drift window', () => {
  const steadyPlan = computeVideoSyncPlan({
    isPlaying: true,
    syncVideoForExport: false,
    instantSpeed: 1,
    effectiveSpeed: 1,
    reverse: false,
    freezeFrameTime: null,
    hasVariableRemap: false,
    evalMatchesCompTime: true,
    clampedSrcTime: 3.25,
    vidCurrentTime: 3.21,
    vidReadyState: 4,
    vidSeeking: false,
    vidPaused: false,
    vidPlaybackRate: 1,
    fps: 30,
  });

  assert.equal(steadyPlan.mode, 'nativePlay');
  assert.equal(steadyPlan.shouldSeek, false);
  assert.equal(steadyPlan.shouldCallPlay, false);
});

test('variable speed forward section plays natively while negative reverse switches to pausedSeek', () => {
  const forwardTwixtor = computeVideoSyncPlan({
    isPlaying: true,
    syncVideoForExport: false,
    instantSpeed: 1.2,
    effectiveSpeed: 1.2,
    reverse: false,
    freezeFrameTime: null,
    hasVariableRemap: true,
    evalMatchesCompTime: true,
    clampedSrcTime: 1.5,
    vidCurrentTime: 1.5,
    vidReadyState: 4,
    vidSeeking: false,
    vidPaused: true,
    vidPlaybackRate: 1,
    fps: 30,
  });
  assert.equal(forwardTwixtor.mode, 'nativePlay');
  assert.equal(forwardTwixtor.targetPlaybackRate, 1.2);

  const reverseTwixtor = computeVideoSyncPlan({
    isPlaying: true,
    syncVideoForExport: false,
    instantSpeed: -0.9,
    effectiveSpeed: -0.9,
    reverse: false,
    freezeFrameTime: null,
    hasVariableRemap: true,
    evalMatchesCompTime: true,
    clampedSrcTime: 2.1,
    vidCurrentTime: 2.3,
    vidReadyState: 4,
    vidSeeking: false,
    vidPaused: false,
    vidPlaybackRate: 1,
    fps: 30,
  });
  assert.equal(reverseTwixtor.mode, 'pausedSeek');
  assert.equal(reverseTwixtor.shouldCallPause, true);
  assert.equal(reverseTwixtor.shouldSeek, true);
});

test('selectVideoFrameSource uses cached ring frame while seeking backward and rejects stale paused lastGood', () => {
  // User paused at 2.1s, dragged stick backward to 0.3s while video is decoding seek
  const ringWhileSeeking = selectVideoFrameSource({
    clampedSrcTime: 0.3,
    vidCurrentTime: 0.3,
    vidReady: false,
    vidSeeking: true,
    hasReverseBankHit: false,
    hasRingFrame: true,
    nearestRingDist: 0.04,
    lastGoodSrcTime: 2.1,
  });
  assert.equal(ringWhileSeeking, 'ring');

  // Even if browser reports readyState>=2 mid-seek, nearby decoded ring frame prevents flash of old frame
  const ringOverMidSeekVideo = selectVideoFrameSource({
    clampedSrcTime: 0.3,
    vidCurrentTime: 0.3,
    vidReady: true,
    vidSeeking: true,
    hasReverseBankHit: false,
    hasRingFrame: true,
    nearestRingDist: 0.08,
    lastGoodSrcTime: 2.1,
  });
  assert.equal(ringOverMidSeekVideo, 'ring');

  // Without a ring hit and while video is unready at 0.3s, reject stale 2.1s lastGood frame
  const rejectStaleLastGood = selectVideoFrameSource({
    clampedSrcTime: 0.3,
    vidCurrentTime: 0.3,
    vidReady: false,
    vidSeeking: true,
    hasReverseBankHit: false,
    hasRingFrame: false,
    nearestRingDist: Infinity,
    lastGoodSrcTime: 2.1,
  });
  assert.equal(rejectStaleLastGood, 'none');

  // Nearby lastGood (e.g., 1-frame scrub jitter) is still safe as brief bridge
  const allowNearLastGood = selectVideoFrameSource({
    clampedSrcTime: 2.05,
    vidCurrentTime: 2.05,
    vidReady: false,
    vidSeeking: true,
    hasReverseBankHit: false,
    hasRingFrame: false,
    nearestRingDist: Infinity,
    lastGoodSrcTime: 2.0,
  });
  assert.equal(allowNearLastGood, 'lastGood');
});

test('shouldReapplySeekOnSeeked catches stale in-flight seeks even after Play was pressed', () => {
  // User dragged backward to 0.3s and hit Play (vidPaused=false), then an older seek settled at 1.9s
  const catchStaleDuringPlay = shouldReapplySeekOnSeeked({
    vidPaused: false,
    vidReadyState: 4,
    pendingTarget: 0.32,
    vidCurrentTime: 1.9,
    mediaDuration: 4,
    elementDuration: 4,
  });
  assert.equal(catchStaleDuringPlay.shouldSeek, true);
  assert.equal(catchStaleDuringPlay.targetTime, 0.32);

  // During normal steady playback, small 40ms diff between vidCurrentTime and pendingTarget does NOT re-seek
  const steadyIgnore = shouldReapplySeekOnSeeked({
    vidPaused: false,
    vidReadyState: 4,
    pendingTarget: 1.04,
    vidCurrentTime: 1.0,
    mediaDuration: 4,
    elementDuration: 4,
  });
  assert.equal(steadyIgnore.shouldSeek, false);

  // While paused, tight 20ms scrub diff snaps accurately
  const pausedTightSnap = shouldReapplySeekOnSeeked({
    vidPaused: true,
    vidReadyState: 4,
    pendingTarget: 0.32,
    vidCurrentTime: 0.3,
    mediaDuration: 4,
    elementDuration: 4,
  });
  assert.equal(pausedTightSnap.shouldSeek, true);
});

