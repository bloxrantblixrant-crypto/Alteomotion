import test from 'node:test';
import assert from 'node:assert/strict';
import {
  smoothstep,
  extractPerimeterSamples,
  applyChromaKeyDespill,
  computeMatteAlpha,
} from './bgRemoval';

test('smoothstep evaluates smooth sigmoid curve and clamps extremes', () => {
  assert.equal(smoothstep(10, 20, 5), 0);
  assert.equal(smoothstep(10, 20, 25), 1);
  assert.equal(smoothstep(10, 20, 15), 0.5);
  // Verify monotonic growth
  assert.ok(smoothstep(10, 20, 12) < smoothstep(10, 20, 15));
  assert.ok(smoothstep(10, 20, 15) < smoothstep(10, 20, 18));
});

test('extractPerimeterSamples correctly samples border pixels and generates color clusters', () => {
  const width = 16;
  const height = 16;
  // Fill 16x16 RGBA with green border and red center
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (x <= 2 || x >= width - 3 || y <= 2 || y >= height - 3) {
        // Green border
        data[idx] = 20;
        data[idx + 1] = 220;
        data[idx + 2] = 40;
        data[idx + 3] = 255;
      } else {
        // Red foreground subject
        data[idx] = 240;
        data[idx + 1] = 10;
        data[idx + 2] = 15;
        data[idx + 3] = 255;
      }
    }
  }

  const result = extractPerimeterSamples(data, width, height);
  assert.ok(result.avgG > 200, `Expected avgG to be green dominant, got ${result.avgG}`);
  assert.ok(result.avgR < 50, `Expected avgR to be low, got ${result.avgR}`);
  assert.ok(result.clusters.length >= 1, 'Should find at least 1 background cluster');
});

test('applyChromaKeyDespill suppresses green and blue spill on edge pixels', () => {
  // Green screen spill on hair: high green relative to red/blue
  const greenSpill = applyChromaKeyDespill(100, 160, 90, 'green', 100);
  assert.equal(greenSpill.r, 100);
  assert.equal(greenSpill.b, 90);
  assert.equal(greenSpill.g, 100); // g clamped down to max(r, b)

  // Blue screen spill
  const blueSpill = applyChromaKeyDespill(90, 80, 170, 'blue', 100);
  assert.equal(blueSpill.r, 90);
  assert.equal(blueSpill.g, 80);
  assert.equal(blueSpill.b, 90); // b clamped down to max(r, g)

  // Zero despill leaves pixel unchanged
  const unchanged = applyChromaKeyDespill(100, 160, 90, 'green', 0);
  assert.equal(unchanged.g, 160);
});

test('computeMatteAlpha produces transparent alpha for background and opaque alpha for foreground', () => {
  const greenKey = { r: 34, g: 210, b: 54 };
  const clusters = [greenKey];

  // Strong green background pixel -> should be transparent (alpha near 0)
  const bgAlpha = computeMatteAlpha(30, 220, 50, 'green', greenKey, clusters, 30, 3);
  assert.ok(bgAlpha < 30, `Expected low alpha for green background, got ${bgAlpha}`);

  // Red foreground subject pixel -> should be fully opaque (alpha near 255)
  const fgAlpha = computeMatteAlpha(220, 25, 30, 'green', greenKey, clusters, 30, 3);
  assert.equal(fgAlpha, 255, `Expected full alpha for foreground subject, got ${fgAlpha}`);

  // Studio blue screen
  const blueKey = { r: 20, g: 75, b: 215 };
  const blueBgAlpha = computeMatteAlpha(25, 80, 220, 'blue', blueKey, [blueKey], 30, 3);
  assert.ok(blueBgAlpha < 30, `Expected low alpha for blue background, got ${blueBgAlpha}`);

  // Picked custom color
  const customKey = { r: 180, g: 120, b: 90 };
  const customBgAlpha = computeMatteAlpha(182, 118, 92, 'picked', customKey, [customKey], 30, 3);
  assert.ok(customBgAlpha < 30, `Expected low alpha for picked background, got ${customBgAlpha}`);
});
