import test from 'node:test';
import assert from 'node:assert/strict';
import { computeScrubTimeFromDelta } from './timecode';
import { EFFECT_CATALOG, getEffectCategory, createEffectInstance } from './colorAndEffects';
import { createDefaultLayer } from './timeline';
import {
  collectRowKeyframes,
  computeScrubbedValue,
  computeWorkAreaBounds,
  getAeTimelineTicks,
  getExpandedLayerPropertyRows,
} from './aeTransform';

test('computeScrubTimeFromDelta computes playhead scrub relative to initial stick grab position', () => {
  assert.equal(computeScrubTimeFromDelta(1.5, 65, 0, 65, 10), 2.5);
  assert.equal(computeScrubTimeFromDelta(1.5, 0, 0, 65, 10), 1.5);
  assert.equal(computeScrubTimeFromDelta(0.5, -200, 0, 65, 10), 0);
  assert.equal(computeScrubTimeFromDelta(9.0, 200, 0, 65, 10), 10);
  assert.equal(computeScrubTimeFromDelta(2.0, 32.5, 32.5, 65, 10), 3.0);
});

test('getEffectCategory maps every effect in EFFECT_CATALOG to a valid category', () => {
  assert.ok(EFFECT_CATALOG.length > 50);
  const allowed = new Set([
    'Time & Speed',
    'Blur & Sharpen',
    'Color Correction',
    'Glow & Lighting',
    'Distortion',
    'Stylization',
    'Boris FX (S_)',
  ]);
  for (const fx of EFFECT_CATALOG) {
    const cat = getEffectCategory(fx.type);
    assert.ok(allowed.has(cat), `Unexpected category ${cat} for ${fx.type}`);
  }
});

test('computeScrubbedValue supports normal, coarse (Shift), fine (Alt), clamping, and decimal steps', () => {
  assert.equal(computeScrubbedValue(100, 20, { step: 1, sensitivity: 0.5 }), 110);
  assert.equal(computeScrubbedValue(100, 10, { step: 1, sensitivity: 1, shiftKey: true }), 200);
  assert.equal(computeScrubbedValue(10, 10, { step: 0.1, sensitivity: 1, altKey: true }), 11);
  assert.equal(computeScrubbedValue(50, -500, { min: 0, max: 100 }), 0);
  assert.equal(computeScrubbedValue(50, 500, { min: 0, max: 100 }), 100);
});

test('computeWorkAreaBounds enforces minimum span and composition boundaries', () => {
  const b1 = computeWorkAreaBounds(0, 10, 'start', 3.5, 10, 0.5);
  assert.deepEqual(b1, { start: 3.5, end: 10 });

  const b2 = computeWorkAreaBounds(0, 4, 'start', 9, 10, 0.5);
  assert.deepEqual(b2, { start: 3.5, end: 4 });

  const b3 = computeWorkAreaBounds(3, 8, 'end', 15, 10, 0.5);
  assert.deepEqual(b3, { start: 3, end: 10 });

  const b4 = computeWorkAreaBounds(3, 8, 'end', 1, 10, 0.5);
  assert.deepEqual(b4, { start: 3, end: 3.5 });
});

test('getExpandedLayerPropertyRows and collectRowKeyframes isolate keyframes per property track', () => {
  const layer = createDefaultLayer('video', 1920, 1080, 10, { name: 'Clip 1' });
  layer.properties.posX.keyframes = [
    { id: 'kf_pos', time: 1.0, value: 960, interpolation: 'easyEase', bezier: [0.33, 0, 0.67, 1] },
  ];
  layer.properties.scaleX.keyframes = [
    { id: 'kf_scale', time: 2.0, value: 120, interpolation: 'easyEase', bezier: [0.33, 0, 0.67, 1] },
  ];
  const twixtor = createEffectInstance('twixtorPro');
  layer.effects.push(twixtor);

  const rows = getExpandedLayerPropertyRows(layer);
  const posRow = rows.find((r) => r.label === 'Position');
  const scaleRow = rows.find((r) => r.label === 'Scale');
  const fxRow = rows.find((r) => r.label === twixtor.name);

  assert.ok(posRow && scaleRow && fxRow);

  const posKfs = collectRowKeyframes(layer, posRow.propKeys);
  const scaleKfs = collectRowKeyframes(layer, scaleRow.propKeys);

  assert.equal(posKfs.length, 1);
  assert.equal(posKfs[0].kf.id, 'kf_pos');
  assert.equal(scaleKfs.length, 1);
  assert.equal(scaleKfs[0].kf.id, 'kf_scale');
});

test('getAeTimelineTicks generates seconds and frame labels within composition bounds', () => {
  const ticks = getAeTimelineTicks(5, 30, 65);
  assert.ok(ticks.length >= 6);
  assert.equal(ticks[0].frame, 0);
  assert.equal(ticks[0].label, '0s');
  assert.ok(ticks.some((t) => t.label === '1s' && t.major));
});
