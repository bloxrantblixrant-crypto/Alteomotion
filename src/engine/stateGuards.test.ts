import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canSeekMediaElement,
  canUseAudioContext,
  canUseCodecState,
  canUseMediaRecorder,
  clampAudioSchedule,
  createAbortError,
  hasDrawableSourceDimensions,
  isAbortError,
  normalizeError,
} from './stateGuards';

test('createAbortError produces standard Error with AbortError name and serializable message', () => {
  const err = createAbortError('Export cancelled');
  assert.ok(err instanceof Error);
  assert.equal(err.name, 'AbortError');
  assert.equal(err.message, 'Export cancelled');
  assert.equal(isAbortError(err), true);
  assert.equal(isAbortError(new Error('Other')), false);
});

test('normalizeError wraps DOMException, event-like objects, and empty objects into readable Errors', () => {
  if (typeof DOMException !== 'undefined') {
    const domErr = new DOMException('The object is in an invalid state.', 'InvalidStateError');
    const wrapped = normalizeError(domErr, 'Fallback');
    assert.ok(wrapped instanceof Error);
    assert.equal(wrapped.name, 'InvalidStateError');
    assert.equal(wrapped.message, 'The object is in an invalid state.');
  }

  const eventErr = normalizeError({ type: 'error', error: { message: 'Codec reset' } }, 'Fallback');
  assert.equal(eventErr.message, 'Codec reset');

  const emptyErr = normalizeError({}, 'Export failed in this browser');
  assert.equal(emptyErr.message, 'Export failed in this browser');

  const typeOnly = normalizeError({ type: 'error' }, 'Fallback');
  assert.equal(typeOnly.message, 'error error');
});

test('canUseCodecState enforces valid WebCodecs transitions', () => {
  assert.equal(canUseCodecState('unconfigured', 'configure'), true);
  assert.equal(canUseCodecState('configured', 'configure'), false);
  assert.equal(canUseCodecState('configured', 'encode'), true);
  assert.equal(canUseCodecState('closed', 'encode'), false);
  assert.equal(canUseCodecState('unconfigured', 'flush'), false);
  assert.equal(canUseCodecState('configured', 'flush'), true);
  assert.equal(canUseCodecState('configured', 'close'), true);
  assert.equal(canUseCodecState('closed', 'close'), false);
});

test('canUseMediaRecorder enforces valid MediaRecorder transitions', () => {
  assert.equal(canUseMediaRecorder('inactive', 'start'), true);
  assert.equal(canUseMediaRecorder('recording', 'start'), false);
  assert.equal(canUseMediaRecorder('recording', 'stop'), true);
  assert.equal(canUseMediaRecorder('paused', 'stop'), true);
  assert.equal(canUseMediaRecorder('inactive', 'stop'), false);
  assert.equal(canUseMediaRecorder('recording', 'pause'), true);
  assert.equal(canUseMediaRecorder('paused', 'resume'), true);
});

test('canUseAudioContext prevents operations on closed AudioContext', () => {
  assert.equal(canUseAudioContext('running', 'use'), true);
  assert.equal(canUseAudioContext('suspended', 'use'), true);
  assert.equal(canUseAudioContext('closed', 'use'), false);
  assert.equal(canUseAudioContext('suspended', 'resume'), true);
  assert.equal(canUseAudioContext('closed', 'resume'), false);
  assert.equal(canUseAudioContext('running', 'close'), true);
  assert.equal(canUseAudioContext('closed', 'close'), false);
});

test('canSeekMediaElement requires metadata readyState and non-zero valid duration', () => {
  assert.equal(canSeekMediaElement(0, 5), false);
  assert.equal(canSeekMediaElement(1, 0), false);
  assert.equal(canSeekMediaElement(1, Number.NaN), false);
  assert.equal(canSeekMediaElement(1, 4.2), true);
  assert.equal(canSeekMediaElement(4, Infinity), true);
});

test('hasDrawableSourceDimensions rejects zero or non-finite canvas/video dimensions', () => {
  assert.equal(hasDrawableSourceDimensions(0, 1080), false);
  assert.equal(hasDrawableSourceDimensions(1920, 0), false);
  assert.equal(hasDrawableSourceDimensions(Number.NaN, 100), false);
  assert.equal(hasDrawableSourceDimensions(1920, 1080), true);
});

test('clampAudioSchedule prevents out-of-range AudioBufferSourceNode.start InvalidStateError', () => {
  const valid = clampAudioSchedule(-0.2, 1.0, 10.0, 5.0);
  assert.deepEqual(valid, { valid: true, startAt: 0, offset: 1.0, duration: 4.0 });

  const pastEnd = clampAudioSchedule(0, 5.0, 1.0, 5.0);
  assert.equal(pastEnd.valid, false);

  const nonFinite = clampAudioSchedule(Number.NaN, 0, 1, 5);
  assert.equal(nonFinite.valid, false);
});
