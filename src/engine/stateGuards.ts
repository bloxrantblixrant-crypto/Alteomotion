/**
 * Pure state-transition & resource lifecycle guards to prevent WebKit/Chromium
 * InvalidStateError exceptions and unserializable DOMException/{} failures across
 * WebCodecs, WebAudio, MediaRecorder, HTMLMediaElement, Canvas 2D, and IndexedDB.
 */

export type CodecOp = 'configure' | 'encode' | 'flush' | 'close';
export type MediaRecorderOp = 'start' | 'stop' | 'pause' | 'resume';
export type AudioContextOp = 'use' | 'resume' | 'close';

export function createAbortError(message = 'Operation cancelled'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const maybeName = (err as { name?: unknown }).name;
  return maybeName === 'AbortError';
}

export function normalizeError(err: unknown, fallback = 'Unexpected error'): Error {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    const out = new Error(err.message || err.name || fallback);
    out.name = err.name || 'DOMExceptionError';
    return out;
  }
  if (err instanceof Error) {
    if (!err.message) {
      const out = new Error(fallback);
      out.name = err.name || 'Error';
      return out;
    }
    return err;
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return new Error(err.trim());
  }
  if (err && typeof err === 'object') {
    const obj = err as {
      error?: unknown;
      message?: unknown;
      name?: unknown;
      reason?: unknown;
      type?: unknown;
    };
    if (obj.error && obj.error !== err) {
      return normalizeError(obj.error, fallback);
    }
    if (typeof obj.message === 'string' && obj.message.trim().length > 0) {
      const out = new Error(obj.message.trim());
      if (typeof obj.name === 'string' && obj.name.trim().length > 0) {
        out.name = obj.name.trim();
      }
      return out;
    }
    if (typeof obj.reason === 'string' && obj.reason.trim().length > 0) {
      return new Error(obj.reason.trim());
    }
    if (typeof obj.name === 'string' && obj.name.trim().length > 0) {
      const out = new Error(obj.name.trim());
      out.name = obj.name.trim();
      return out;
    }
    if (typeof obj.type === 'string' && obj.type.trim().length > 0) {
      return new Error(`${obj.type.trim()} error`);
    }
  }
  return new Error(fallback);
}

export function canUseCodecState(state: string | undefined, op: CodecOp): boolean {
  if (!state) return false;
  switch (op) {
    case 'configure':
      return state === 'unconfigured';
    case 'encode':
    case 'flush':
      return state === 'configured';
    case 'close':
      return state !== 'closed';
  }
}

export function canUseMediaRecorder(state: string | undefined, op: MediaRecorderOp): boolean {
  if (!state) return false;
  switch (op) {
    case 'start':
      return state === 'inactive';
    case 'stop':
      return state === 'recording' || state === 'paused';
    case 'pause':
      return state === 'recording';
    case 'resume':
      return state === 'paused';
  }
}

export function canUseAudioContext(state: string | undefined, op: AudioContextOp): boolean {
  if (!state) return false;
  switch (op) {
    case 'use':
      return state === 'running' || state === 'suspended';
    case 'resume':
      return state === 'suspended';
    case 'close':
      return state !== 'closed';
  }
}

export function canSeekMediaElement(readyState: number | undefined, duration?: number): boolean {
  if (typeof readyState !== 'number' || !Number.isFinite(readyState) || readyState < 1) {
    return false;
  }
  if (duration !== undefined) {
    if (Number.isNaN(duration)) return false;
    if (Number.isFinite(duration) && duration <= 0) return false;
  }
  return true;
}

export function hasDrawableSourceDimensions(
  width: number | undefined,
  height: number | undefined
): boolean {
  return (
    typeof width === 'number' &&
    typeof height === 'number' &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  );
}

export function clampAudioSchedule(
  startAt: number,
  offset: number,
  duration: number,
  bufferDuration: number
): { valid: boolean; startAt: number; offset: number; duration: number } {
  if (
    !Number.isFinite(startAt) ||
    !Number.isFinite(offset) ||
    !Number.isFinite(duration) ||
    !Number.isFinite(bufferDuration) ||
    bufferDuration <= 0
  ) {
    return { valid: false, startAt: 0, offset: 0, duration: 0 };
  }
  const safeStartAt = Math.max(0, startAt);
  const safeOffset = Math.max(0, offset);
  if (safeOffset >= bufferDuration - 0.002) {
    return { valid: false, startAt: safeStartAt, offset: safeOffset, duration: 0 };
  }
  const safeDuration = Math.min(Math.max(0, duration), bufferDuration - safeOffset);
  if (!Number.isFinite(safeDuration) || safeDuration <= 0.005) {
    return { valid: false, startAt: safeStartAt, offset: safeOffset, duration: 0 };
  }
  return {
    valid: true,
    startAt: safeStartAt,
    offset: safeOffset,
    duration: safeDuration,
  };
}
