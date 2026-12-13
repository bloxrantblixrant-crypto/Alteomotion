import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createThreeFingerTapState,
  handleThreeFingerTouchStart,
} from './touchGestures';

test('handleThreeFingerTouchStart detects 3-finger double tap within time and distance limits', () => {
  const state = createThreeFingerTapState();

  const touches1 = [
    { clientX: 100, clientY: 200 },
    { clientX: 120, clientY: 200 },
    { clientX: 140, clientY: 200 },
  ];

  // First 3-finger tap
  const isDoubleTap1 = handleThreeFingerTouchStart(state, touches1, 1000);
  assert.equal(isDoubleTap1, false);

  // Second 3-finger tap 200ms later at nearby position
  const touches2 = [
    { clientX: 105, clientY: 205 },
    { clientX: 125, clientY: 205 },
    { clientX: 145, clientY: 205 },
  ];
  const isDoubleTap2 = handleThreeFingerTouchStart(state, touches2, 1200);
  assert.equal(isDoubleTap2, true);

  // Third tap after double-tap should be treated as a fresh first tap
  const isDoubleTap3 = handleThreeFingerTouchStart(state, touches2, 1300);
  assert.equal(isDoubleTap3, false);
});

test('handleThreeFingerTouchStart rejects taps with wrong finger counts or too slow or too far', () => {
  const state = createThreeFingerTapState();

  // 2 fingers
  assert.equal(
    handleThreeFingerTouchStart(
      state,
      [
        { clientX: 100, clientY: 100 },
        { clientX: 120, clientY: 100 },
      ],
      1000
    ),
    false
  );

  // 3 fingers first tap
  const t3 = [
    { clientX: 100, clientY: 100 },
    { clientX: 120, clientY: 100 },
    { clientX: 140, clientY: 100 },
  ];
  assert.equal(handleThreeFingerTouchStart(state, t3, 2000), false);

  // Second tap too late (800ms later)
  assert.equal(handleThreeFingerTouchStart(state, t3, 2800), false);

  // Next tap too far away (dist > 90px)
  const farTouches = [
    { clientX: 400, clientY: 400 },
    { clientX: 420, clientY: 400 },
    { clientX: 440, clientY: 400 },
  ];
  assert.equal(handleThreeFingerTouchStart(state, farTouches, 3000), false);
});
