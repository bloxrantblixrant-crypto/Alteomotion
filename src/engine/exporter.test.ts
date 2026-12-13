import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVideoEncoderConfigs,
  computeAdaptiveQueueLimits,
  createProgressThrottler,
  effectRequiresFlushAfterPointPass,
  formatExportDuration,
  hslToRgbPacked,
  isPointPixelEffect,
} from './exportHelpers';

function referenceHslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

test('buildVideoEncoderConfigs prioritizes hardware-accelerated realtime config first with baseline fallback', () => {
  const configs = buildVideoEncoderConfigs('avc1.42002a', 1920, 1080, 60, 12_000_000);
  assert.equal(configs.length, 4);
  assert.equal(configs[0].hardwareAcceleration, 'prefer-hardware');
  assert.equal(configs[0].latencyMode, 'realtime');
  assert.equal(configs[1].hardwareAcceleration, 'prefer-hardware');
  assert.equal(configs[1].latencyMode, undefined);
  assert.equal(configs[2].latencyMode, 'realtime');
  assert.equal(configs[2].hardwareAcceleration, undefined);
  assert.equal(configs[3].hardwareAcceleration, undefined);
  assert.equal(configs[3].latencyMode, undefined);
  assert.deepEqual(configs[0].avc, { format: 'avc' });
});

test('createProgressThrottler reduces noisy updates while staying monotonic and emitting milestones', () => {
  let fakeTime = 0;
  const calls: Array<{ p: number; t: string }> = [];
  const emit = createProgressThrottler(
    (p, t) => calls.push({ p, t }),
    80,
    0.05,
    () => fakeTime
  );

  // First call always emits
  emit(0.02, 'Preparing MP4 encoder...');
  assert.equal(calls.length, 1);

  // Tiny deltas inside 80ms window are throttled
  fakeTime = 10;
  emit(0.03, 'Encoding MP4 frame 1 / 120');
  fakeTime = 20;
  emit(0.04, 'Encoding MP4 frame 2 / 120');
  assert.equal(calls.length, 1);

  // Elapsed >= 80ms triggers update
  fakeTime = 85;
  emit(0.05, 'Encoding MP4 frame 3 / 120');
  assert.equal(calls.length, 2);

  // Large progress delta >= 0.05 triggers immediately even within 80ms
  fakeTime = 95;
  emit(0.12, 'Encoding MP4 frame 15 / 120');
  assert.equal(calls.length, 3);

  // Non-frame milestone status change emits immediately
  fakeTime = 100;
  emit(0.11, 'Encoding AAC audio track...');
  assert.equal(calls.length, 4);
  // Clamped monotonic progress even if slightly lower number passed
  assert.equal(calls[3].p, 0.12);

  // Finalizing >= 0.94 always emits
  fakeTime = 105;
  emit(0.97, 'Finalizing fast-start MP4...');
  assert.equal(calls.length, 5);
});

test('hslToRgbPacked matches reference hslToRgb across hues, neg angles, and edge saturations', () => {
  const cases: Array<[number, number, number]> = [
    [0, 0, 0.5],
    [0, 1, 0.5],
    [120, 0.96, 0.58],
    [245, 0.85, 0.42],
    [-45, 0.98, 0.6],
    [412.7, 0.72, 0.54],
    [359.9, 0.95, 0.55],
  ];
  for (const [h, s, l] of cases) {
    const [er, eg, eb] = referenceHslToRgb(h, s, l);
    const packed = hslToRgbPacked(h, s, l);
    const ar = (packed >> 16) & 255;
    const ag = (packed >> 8) & 255;
    const ab = packed & 255;
    assert.deepEqual([ar, ag, ab], [er, eg, eb]);
  }
});

test('point-pixel effect predicates group safe color ops and isolate neighbor or post-pass effects', () => {
  assert.equal(isPointPixelEffect('exposure'), true);
  assert.equal(isPointPixelEffect('curves'), true);
  assert.equal(isPointPixelEffect('vibrance'), true);
  assert.equal(isPointPixelEffect('cartoon'), false);
  assert.equal(isPointPixelEffect('findEdges'), false);
  assert.equal(isPointPixelEffect('gaussianBlur'), false);

  assert.equal(effectRequiresFlushAfterPointPass('curves'), false);
  assert.equal(effectRequiresFlushAfterPointPass('magicBulletLooks'), true);
  assert.equal(effectRequiresFlushAfterPointPass('memory'), true);
});

test('computeAdaptiveQueueLimits scales deeper queues for high-res without stalling hardware', () => {
  const hd = computeAdaptiveQueueLimits(1920, 1080);
  const sd = computeAdaptiveQueueLimits(1280, 720);
  assert.ok(hd.highWaterMark > hd.lowWaterMark);
  assert.ok(sd.highWaterMark >= hd.highWaterMark);
});

test('formatExportDuration shows realtime multiplier clearly', () => {
  assert.equal(formatExportDuration(2500, 10), 'Render complete in 2.5s (4.0× realtime)');
  assert.equal(formatExportDuration(8000, 4), 'Render complete in 8.0s');
});
