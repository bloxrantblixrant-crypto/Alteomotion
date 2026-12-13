import test from 'node:test';
import assert from 'node:assert/strict';
import type { Composition, MediaItem } from '../types/editor';
import { createDefaultLayer } from './timeline';
import { createDefaultCameraState } from './transform3d';
import {
  buildDirectCloudCpuManifest,
  buildTopazFilterChain,
  buildTopazFilterStages,
  canRunDirectCloudCpuPipeline,
  computeIntermediateCaptureDimensions,
  computeTopazTargetDimensions,
  selectCloudCpuEncoderArgs,
} from './cloudExportPlan';

function makeComp(overrides?: Partial<Composition>): Composition {
  return {
    id: 'comp_1',
    name: 'Test Comp',
    width: 1080,
    height: 1920,
    resolutionPreset: 'vertical_9_16',
    fps: 30,
    duration: 4,
    backgroundColor: '#090b10',
    camera: createDefaultCameraState(),
    layers: [],
    ...overrides,
  };
}

test('computeTopazTargetDimensions scales landscape and portrait compositions cleanly to 4K even bounds without Turbo 720p downgrade', () => {
  assert.deepEqual(computeTopazTargetDimensions(1920, 1080, false), { width: 1920, height: 1080 });
  assert.deepEqual(computeTopazTargetDimensions(1920, 1080, true), { width: 3840, height: 2160 });
  assert.deepEqual(computeTopazTargetDimensions(1080, 1920, true), { width: 2160, height: 3840 });
  assert.deepEqual(computeTopazTargetDimensions(721, 1281, true), { width: 2162, height: 3840 });
  assert.deepEqual(computeIntermediateCaptureDimensions(3840, 2160, false), { width: 1920, height: 1080 });
  assert.deepEqual(computeIntermediateCaptureDimensions(1080, 1920, true), { width: 1080, height: 1920 });
});

test('buildTopazFilterStages & buildTopazFilterChain apply distinct Base, Cartoon, 4K, Cartoon+4K, and Turbo pipelines', () => {
  const baseOnly = buildTopazFilterChain({
    width: 1920,
    height: 1080,
    topaz: { enabled: true, cartoon: false, upscale4k: false, turbo: false },
  });
  assert.ok(baseOnly.some((f) => f.startsWith('atadenoise=')));
  assert.ok(baseOnly.some((f) => f.startsWith('deband=')));
  assert.ok(baseOnly.some((f) => f.startsWith('cas=')));
  assert.ok(baseOnly.some((f) => f.startsWith('vibrance=')));

  const cartoonOnly = buildTopazFilterChain({
    width: 1920,
    height: 1080,
    topaz: { enabled: true, cartoon: true, upscale4k: false, turbo: false },
  });
  assert.ok(cartoonOnly.some((f) => f.startsWith('atadenoise=')));
  assert.ok(cartoonOnly.some((f) => f.startsWith('yaepblur=')));
  assert.ok(cartoonOnly.some((f) => f.includes('saturation=1.24')));
  assert.ok(!cartoonOnly.some((f) => f.startsWith('scale=') || f.startsWith('zscale=')));

  // Cartoon + 4K must clean/smooth cel regions BEFORE upscaling with spline36, then sharpen after scaling
  const cartoon4kStages = buildTopazFilterStages({
    width: 2160,
    height: 3840,
    srcWidth: 1080,
    srcHeight: 1920,
    topaz: { enabled: true, cartoon: true, upscale4k: true, turbo: false },
  });
  assert.ok(cartoon4kStages.preScale.some((f) => f.startsWith('yaepblur=')));
  assert.equal(cartoon4kStages.scaleFilter, 'zscale=2160:3840:filter=spline36');
  assert.ok(cartoon4kStages.postScale.some((f) => f.startsWith('cas=')));
  assert.ok(cartoon4kStages.postScale.some((f) => f.startsWith('vibrance=')));

  const upscale4kTurbo = buildTopazFilterChain({
    width: 3840,
    height: 2160,
    srcWidth: 1920,
    srcHeight: 1080,
    topaz: { enabled: true, cartoon: false, upscale4k: true, turbo: true },
  });
  assert.ok(upscale4kTurbo.includes('scale=3840:2160:flags=spline'));
  assert.ok(upscale4kTurbo.some((f) => f.startsWith('cas=')));
  assert.ok(upscale4kTurbo.some((f) => f.startsWith('vibrance=')));

  const disabled = buildTopazFilterChain({
    width: 1920,
    height: 1080,
    srcWidth: 1920,
    srcHeight: 1080,
    topaz: { enabled: false, cartoon: true, upscale4k: true, turbo: true },
  });
  assert.deepEqual(disabled, []);
});

test('selectCloudCpuEncoderArgs enables multi-threaded Google CPU encoding, animation tuning, and faststart', () => {
  const cartoonTurbo = selectCloudCpuEncoderArgs('mp4', 'high', {
    enabled: true,
    cartoon: true,
    upscale4k: true,
    turbo: true,
  });
  assert.equal(cartoonTurbo.extension, 'mp4');
  assert.ok(cartoonTurbo.outputArgs.includes('-threads'));
  assert.ok(cartoonTurbo.outputArgs.includes('0'));
  assert.ok(cartoonTurbo.outputArgs.includes('ultrafast'));
  assert.ok(cartoonTurbo.outputArgs.includes('animation'));
  assert.ok(cartoonTurbo.outputArgs.includes('+faststart'));
  // 4K bumps bitrate floor to at least 22 Mbps
  const bvIdx = cartoonTurbo.outputArgs.indexOf('-b:v');
  assert.ok(Number(cartoonTurbo.outputArgs[bvIdx + 1]) >= 22_000_000);
});

test('canRunDirectCloudCpuPipeline detects clean video timelines vs custom Canvas2D effect timelines', () => {
  const mediaMap = new Map<string, MediaItem>([
    [
      'm1',
      {
        id: 'm1',
        name: 'clip.mp4',
        kind: 'video',
        mimeType: 'video/mp4',
        size: 1024,
        duration: 4,
        url: 'blob:test',
        createdAt: 1,
      },
    ],
  ]);

  const vidLayer = createDefaultLayer('video', 1080, 1920, 4, { mediaId: 'm1' });
  const bgSolid = createDefaultLayer('solid', 1080, 1920, 4);
  const cleanComp = makeComp({ layers: [vidLayer, bgSolid] });

  assert.equal(canRunDirectCloudCpuPipeline(cleanComp, mediaMap), true);
  const manifest = buildDirectCloudCpuManifest(cleanComp, mediaMap);
  assert.deepEqual(manifest.requiredMediaIds, ['m1']);
  assert.equal(manifest.visualClips.length, 1);

  const textLayer = createDefaultLayer('text', 1080, 1920, 4);
  const textComp = makeComp({ layers: [textLayer, vidLayer, bgSolid] });
  assert.equal(canRunDirectCloudCpuPipeline(textComp, mediaMap), false);
});
