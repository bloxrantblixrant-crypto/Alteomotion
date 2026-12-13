import test from 'node:test';
import assert from 'node:assert/strict';
import { createStarterProject } from './projectStore';
import { createAnimatedProp, createDefaultLayer } from './timeline';
import {
  findHitTextLayerAtCompPoint,
  getTextLayerScreenAnchorPct,
  isDoubleTapGesture,
  screenCompToWorldComp,
} from './textHitTest';

test('isDoubleTapGesture detects quick double taps within distance and rejects slow/far taps', () => {
  const t0 = { x: 200, y: 300, timeMs: 1000 };
  assert.equal(isDoubleTapGesture(null, t0), false);
  assert.equal(isDoubleTapGesture(t0, { x: 210, y: 308, timeMs: 1220 }), true);
  // Too slow
  assert.equal(isDoubleTapGesture(t0, { x: 202, y: 302, timeMs: 1450 }), false);
  // Too far apart
  assert.equal(isDoubleTapGesture(t0, { x: 260, y: 340, timeMs: 1180 }), false);
});

test('findHitTextLayerAtCompPoint hits visible text layers at playhead and respects stacking order', () => {
  const proj = createStarterProject();
  const comp = proj.composition;
  // At t = 1.5s, both Subtitle Tag (lower) and Hero Title (center) are visible
  const title = comp.layers.find((l) => l.name === 'Hero Title');
  const subtitle = comp.layers.find((l) => l.name === 'Subtitle Tag');
  assert.ok(title && subtitle);

  const hitHero = findHitTextLayerAtCompPoint(comp, 1.5, comp.width / 2, comp.height / 2 - 30);
  assert.equal(hitHero?.id, title.id);

  const hitSub = findHitTextLayerAtCompPoint(
    comp,
    1.5,
    comp.width / 2,
    comp.height / 2 + Math.round(Math.min(comp.width, comp.height) * 0.11)
  );
  assert.equal(hitSub?.id, subtitle.id);

  // Far corner misses all text layers
  const miss = findHitTextLayerAtCompPoint(comp, 1.5, 20, 20);
  assert.equal(miss, null);

  // At t = 0.05s, Hero Title hasn't entered yet (inPoint 0.2)
  const beforeIn = findHitTextLayerAtCompPoint(comp, 0.05, comp.width / 2, comp.height / 2);
  assert.equal(beforeIn, null);
});

test('findHitTextLayerAtCompPoint ignores locked or invisible text and accounts for camera pan/zoom', () => {
  const proj = createStarterProject('Camera Test', 1000, 1000, 'square_1_1', 30, 6);
  const comp = proj.composition;
  const textLayer = createDefaultLayer('text', 1000, 1000, 6, {
    name: 'Editable',
    properties: {
      ...createDefaultLayer('text', 1000, 1000, 6).properties,
      posX: createAnimatedProp(700),
      posY: createAnimatedProp(500),
    },
  });
  comp.layers = [textLayer];
  comp.camera.x = createAnimatedProp(200);
  comp.camera.zoom = createAnimatedProp(200); // 2x zoom

  // With camX=200 and zoom=200%, worldX=700 projects to screen center (500, 500)
  const worldAtCenter = screenCompToWorldComp(comp, 1, 500, 500);
  assert.equal(Math.round(worldAtCenter.worldX), 700);
  assert.equal(Math.round(worldAtCenter.worldY), 500);

  const hit = findHitTextLayerAtCompPoint(comp, 1, 500, 500);
  assert.equal(hit?.id, textLayer.id);

  const anchor = getTextLayerScreenAnchorPct(comp, textLayer, 1);
  assert.equal(Math.round(anchor.xPct), 50);
  assert.equal(Math.round(anchor.yPct), 50);

  // Locked layer cannot be hit for editing
  comp.layers = [{ ...textLayer, locked: true }];
  assert.equal(findHitTextLayerAtCompPoint(comp, 1, 500, 500), null);
});
