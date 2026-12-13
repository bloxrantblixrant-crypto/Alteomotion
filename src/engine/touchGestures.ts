/**
 * Detects 3-finger double-tap gestures across touchscreens and trackpads.
 */

export interface ThreeFingerTapState {
  lastTapTime: number;
  lastX: number;
  lastY: number;
}

export function createThreeFingerTapState(): ThreeFingerTapState {
  return {
    lastTapTime: 0,
    lastX: 0,
    lastY: 0,
  };
}

export interface TouchCoord {
  clientX: number;
  clientY: number;
}

export function handleThreeFingerTouchStart(
  state: ThreeFingerTapState,
  touches: TouchCoord[],
  now = Date.now(),
  maxIntervalMs = 450,
  maxDistancePx = 90
): boolean {
  if (touches.length !== 3) {
    return false;
  }

  const cx = (touches[0].clientX + touches[1].clientX + touches[2].clientX) / 3;
  const cy = (touches[0].clientY + touches[1].clientY + touches[2].clientY) / 3;

  const dt = now - state.lastTapTime;
  const dx = cx - state.lastX;
  const dy = cy - state.lastY;
  const dist = Math.sqrt(dx * dx + dy * dy);

  if (dt > 40 && dt <= maxIntervalMs && dist <= maxDistancePx) {
    // Valid 3-finger double tap!
    state.lastTapTime = 0;
    return true;
  }

  state.lastTapTime = now;
  state.lastX = cx;
  state.lastY = cy;
  return false;
}

export function handleFourFingerTouchStart(
  state: ThreeFingerTapState,
  touches: TouchCoord[],
  now = Date.now(),
  maxIntervalMs = 480,
  maxDistancePx = 100
): boolean {
  if (touches.length !== 4) {
    return false;
  }

  const cx = (touches[0].clientX + touches[1].clientX + touches[2].clientX + touches[3].clientX) / 4;
  const cy = (touches[0].clientY + touches[1].clientY + touches[2].clientY + touches[3].clientY) / 4;

  const dt = now - state.lastTapTime;
  const dx = cx - state.lastX;
  const dy = cy - state.lastY;
  const dist = Math.sqrt(dx * dx + dy * dy);

  if (dt > 40 && dt <= maxIntervalMs && dist <= maxDistancePx) {
    state.lastTapTime = 0;
    return true;
  }

  state.lastTapTime = now;
  state.lastX = cx;
  state.lastY = cy;
  return false;
}

