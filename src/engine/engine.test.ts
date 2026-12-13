import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  frameToSeconds,
  secondsToFrame,
  applySnapToPlayhead,
  applySnapToTargets,
  generateRulerTicks,
} from './timecode';
import {
  applyEasing,
  buildVelocityPresetKeyframes,
  doesLayerHaveMisalignedKeyframes,
  evaluateAnimatedProperty,
  evaluateCubicBezier,
  evaluatePropertySpeed,
  evaluateSourceTime,
  fitLayerKeyframesToClip,
  keyframeRefId,
  moveMultiLayerKeyframesFromSnapshots,
  moveSelectedKeyframesFromSnapshots,
  parseKeyframeRefId,
  removeMultiLayerKeyframes,
  rescaleTimeRemapTemplates,
  selectIdsInMarqueeBox,
  upsertKeyframe,
} from './keyframes';
import {
  assignLayerParent,
  createAnimatedProp,
  createDefaultLayer,
  cutLayerEndAndFitEdit,
  duplicateLayer,
  evaluateLayerWorldTransform,
  fitCompositionDurationToLayers,
  groupLayersIntoPrecomp,
  moveLayerClip,
  moveLayerToIndex,
  splitLayerAtTime,
  trimLayerClip,
  worldDeltaToLocalDelta,
  wouldCreateParentCycle,
} from './timeline';
import { EFFECT_CATALOG, createEffectInstance } from './colorAndEffects';
import { detectBeatsFromPcm, detectMediaKind } from './mediaLoader';
import {
  mergeProjectsWithRecovery,
  safeWriteFfxPresetsFallback,
  safeWriteProjectsFallback,
} from './storage';
import { CompositionAudioEngine } from './audioPlayback';
import { createBlankProject } from './projectStore';
import { buildShareableVideoFile, detectExportPlatform, detectSupportedExportMime } from './exporter';
import {
  type AlteoFfxPreset,
  BUILTIN_FFX_PRESETS,
  applyFfxPresetToLayer,
  exportPresetAsBinaryFfx,
  extractPresetFromLayer,
  parseBinaryFfxBuffer,
} from './ffxPreset';

test('timecode conversions and formatting work across FPS rates', () => {
  assert.equal(secondsToFrame(1, 30), 30);
  assert.equal(frameToSeconds(30, 60), 0.5);
  assert.equal(formatTimecode(1.5, 30), '00:01:15');
  assert.equal(formatTimecode(65, 24), '01:05:00');
  assert.equal(applySnapToPlayhead(1.04, 1.0, true, 100, 10), 1.0);
  assert.equal(applySnapToPlayhead(1.3, 1.0, true, 100, 10), 1.3);
  const ticks = generateRulerTicks(8, 30, 80);
  assert.ok(ticks.length > 5);
});

test('keyframe interpolation, Bezier solver, overshoot, and speed graph work', () => {
  // Linear midpoint
  assert.equal(evaluateCubicBezier(0.5, [0, 0, 1, 1]), 0.5);
  // Easy ease endpoints
  assert.equal(applyEasing(0, 'easyEase', [0.42, 0, 0.58, 1]), 0);
  assert.equal(applyEasing(1, 'easyEase', [0.42, 0, 0.58, 1]), 1);
  // Overshoot exceeds 1 mid-curve
  const over = evaluateCubicBezier(0.65, [0.34, 1.56, 0.64, 1]);
  assert.ok(over > 1.0, `Expected overshoot > 1, got ${over}`);

  let prop = createAnimatedProp(0);
  prop = upsertKeyframe(prop, 0, 0, 'linear');
  prop = upsertKeyframe(prop, 2, 200, 'linear');
  assert.equal(evaluateAnimatedProperty(prop, 1), 100);
  const speed = evaluatePropertySpeed(prop, 1);
  assert.ok(Math.abs(speed - 100) < 1, `Expected speed ~100, got ${speed}`);
});

test('time remapping evaluates speed, reverse, and freeze frame', () => {
  const normal = evaluateSourceTime(2.0, 0, 0, 6, {
    enabled: true,
    speed: 2,
    reverse: false,
    freezeFrameTime: null,
    frameBlending: false,
    rampPreset: 'constant',
  });
  assert.equal(normal, 4.0);

  const frozen = evaluateSourceTime(3.5, 0, 0, 6, {
    enabled: true,
    speed: 1,
    reverse: false,
    freezeFrameTime: 1.25,
    frameBlending: false,
    rampPreset: 'constant',
  });
  assert.equal(frozen, 1.25);

  const reversed = evaluateSourceTime(1.0, 0, 0, 6, {
    enabled: true,
    speed: 1,
    reverse: true,
    freezeFrameTime: null,
    frameBlending: false,
    rampPreset: 'constant',
  });
  assert.equal(reversed, 5.0);

  // Direct keyframed AE Time Remap velocity preset
  const velKfs = buildVelocityPresetKeyframes('velocity', 0, 4, 4);
  assert.equal(velKfs.length, 4);
  const trProp = { value: 0, keyframes: velKfs };
  const tStart = evaluateSourceTime(0, 0, 0, 4, {
    enabled: true,
    speed: 1,
    reverse: false,
    freezeFrameTime: null,
    frameBlending: true,
    rampPreset: 'constant',
  }, undefined, trProp);
  const tMidSlow = evaluateSourceTime(2.0, 0, 0, 4, {
    enabled: true,
    speed: 1,
    reverse: false,
    freezeFrameTime: null,
    frameBlending: true,
    rampPreset: 'constant',
  }, undefined, trProp);
  const tEnd = evaluateSourceTime(4.0, 0, 0, 4, {
    enabled: true,
    speed: 1,
    reverse: false,
    freezeFrameTime: null,
    frameBlending: true,
    rampPreset: 'constant',
  }, undefined, trProp);
  assert.equal(tStart, 0);
  assert.ok(tMidSlow > 1.5 && tMidSlow < 2.5, `Expected slow mid ~2.0, got ${tMidSlow}`);
  assert.equal(tEnd, 4);
});

test('timeline split, trim, duplicate, parenting, and precomp group work', () => {
  const parent = createDefaultLayer('null', 1080, 1920, 8, {
    name: 'Master Null',
    properties: {
      posX: createAnimatedProp(600),
      posY: createAnimatedProp(1000),
      scaleX: createAnimatedProp(200),
      scaleY: createAnimatedProp(200),
      rotation: createAnimatedProp(90),
      rotateX: createAnimatedProp(0),
      rotateY: createAnimatedProp(0),
      opacity: createAnimatedProp(50),
      anchorX: createAnimatedProp(0),
      anchorY: createAnimatedProp(0),
    },
  });

  const child = createDefaultLayer('text', 1080, 1920, 8, {
    name: 'Child Text',
    parentId: parent.id,
    properties: {
      posX: createAnimatedProp(650), // +50 X relative to parent
      posY: createAnimatedProp(1000),
      scaleX: createAnimatedProp(100),
      scaleY: createAnimatedProp(100),
      rotation: createAnimatedProp(0),
      rotateX: createAnimatedProp(0),
      rotateY: createAnimatedProp(0),
      opacity: createAnimatedProp(100),
      anchorX: createAnimatedProp(0),
      anchorY: createAnimatedProp(0),
    },
  });

  const world = evaluateLayerWorldTransform(child, [child, parent], 0);
  // With parent rotated 90 deg and scaled 200%, +50 X becomes +100 Y
  assert.ok(Math.abs(world.x - 600) < 0.01);
  assert.ok(Math.abs(world.y - 1100) < 0.01);
  assert.equal(world.opacity, 0.5);

  const split = splitLayerAtTime([child], child.id, 3);
  assert.equal(split.length, 2);
  assert.equal(split[1].outPoint, 3);
  assert.equal(split[0].inPoint, 3);

  const trimmed = trimLayerClip(split[0], 'out', 6, 8);
  assert.equal(trimmed.outPoint, 6);

  const movedEnd = moveLayerClip(trimmed, 10, 8);
  assert.equal(movedEnd.outPoint, 8);
  assert.equal(Number((movedEnd.outPoint - movedEnd.inPoint).toFixed(4)), 3);

  const dup = duplicateLayer(split, split[0].id);
  assert.equal(dup.layers.length, 3);
  assert.ok(dup.newLayerId);

  const grouped = groupLayersIntoPrecomp(
    {
      id: 'c1',
      name: 'C1',
      width: 1080,
      height: 1920,
      resolutionPreset: 'vertical_9_16',
      fps: 30,
      duration: 8,
      backgroundColor: '#000',
      camera: { x: createAnimatedProp(0), y: createAnimatedProp(0), zoom: createAnimatedProp(100) },
      layers: [child, parent],
    },
    [child.id]
  );
  assert.equal(grouped.layers[0].type, 'precomp');
});

test('effects catalog contains all categories and instantiates parameters', () => {
  assert.ok(EFFECT_CATALOG.length >= 35);
  const fx = createEffectInstance('chromaticAberration');
  assert.equal(fx.type, 'chromaticAberration');
  assert.equal(typeof fx.params.shift, 'number');
});

test('AE .ffx binary export/import round-trip, wiggle conversion, and layer application work', () => {
  const layer = createDefaultLayer('video', 1080, 1920, 6, { name: 'Main Clip' });
  const shakePreset = BUILTIN_FFX_PRESETS.find((p) => p.id === 'builtin_ffx_impact_shake');
  assert.ok(shakePreset, 'Built-in impact shake preset should exist');

  // Apply at playhead t=1.5s
  const applied = applyFfxPresetToLayer(layer, shakePreset!, {
    anchorTime: 1.5,
    replaceEffects: false,
  });

  assert.equal(applied.effects.length, 2);
  assert.ok(applied.properties.posX.keyframes.length >= 5);
  // Delta mode adds offset relative to layer center (540)
  assert.equal(applied.properties.posX.keyframes[0].time, 1.5);
  assert.equal(applied.properties.posX.keyframes[0].value, 540 - 34);

  // Extract preset from layer and export as RIFX...FFXP binary .ffx
  const extracted = extractPresetFromLayer(applied, 'RoundTrip Test Shake', 1.5);
  const binary = exportPresetAsBinaryFfx(extracted);
  const magic = String.fromCharCode(...binary.slice(0, 4));
  const form = String.fromCharCode(...binary.slice(8, 12));
  assert.equal(magic, 'RIFX');
  assert.equal(form, 'FFXP');

  // Parse the binary .ffx back
  const reparsed = parseBinaryFfxBuffer(binary.buffer as ArrayBuffer, 'RoundTrip_Test.ffx');
  assert.equal(reparsed.sourceFormat, 'ae-binary-ffx');
  assert.ok(reparsed.effects.length >= 2);
  assert.ok((reparsed.propertyKeyframes.posX?.length || 0) >= 5);
  assert.ok((reparsed.propertyKeyframes.scaleX?.length || 0) >= 2);

  // Simulated external AE .ffx with S_Shake + ADBE Glo2 + wiggle(8, 30) expression
  const enc = new TextEncoder();
  const makeChunk = (id: string, payload: Uint8Array) => {
    const pad = payload.byteLength % 2;
    const out = new Uint8Array(8 + payload.byteLength + pad);
    out.set(enc.encode(id), 0);
    new DataView(out.buffer).setUint32(4, payload.byteLength, false);
    out.set(payload, 8);
    return out;
  };
  const propListPayload = (() => {
    const tdmn = makeChunk('tdmn', enc.encode('ADBE Position\0'));
    const expr = makeChunk('utf8', enc.encode('wiggle(8, 30);\0'));
    const fx = makeChunk('tdmn', enc.encode('ADBE Glo2\0'));
    const body = new Uint8Array(4 + tdmn.byteLength + expr.byteLength + fx.byteLength);
    body.set(enc.encode('Prop'), 0);
    let o = 4;
    for (const c of [tdmn, expr, fx]) {
      body.set(c, o);
      o += c.byteLength;
    }
    return makeChunk('LIST', body);
  })();
  const rifx = new Uint8Array(12 + propListPayload.byteLength);
  rifx.set(enc.encode('RIFX'), 0);
  new DataView(rifx.buffer).setUint32(4, 4 + propListPayload.byteLength, false);
  rifx.set(enc.encode('FFXP'), 8);
  rifx.set(propListPayload, 12);

  const parsedExternal = parseBinaryFfxBuffer(rifx.buffer, 'External_Glow_Wiggle.ffx');
  assert.ok(parsedExternal.effects.some((e) => e.type === 'advancedGlow'));
  assert.ok((parsedExternal.propertyKeyframes.posX?.length || 0) >= 4);

  // Real AE paired-sibling layout: LIST 'tdgp' -> [tdmn('ADBE Geometry2-0002'), LIST 'tdbs' -> [cdat, Kfrm]] inside RIFX...ADBE
  const makeListChunk = (listType: string, children: Uint8Array[]) => {
    const body = new Uint8Array(4 + children.reduce((a, b) => a + b.byteLength, 0));
    body.set(enc.encode(listType), 0);
    let o = 4;
    for (const c of children) {
      body.set(c, o);
      o += c.byteLength;
    }
    return makeChunk('LIST', body);
  };
  const cdat2D = new Uint8Array(16);
  new DataView(cdat2D.buffer).setFloat64(0, 960, false);
  new DataView(cdat2D.buffer).setFloat64(8, 540, false);
  const lhd3 = new Uint8Array(8);
  new DataView(lhd3.buffer).setUint32(0, 2, false);
  new DataView(lhd3.buffer).setUint32(4, 24, false);
  const ldat = new Uint8Array(48);
  const ldv = new DataView(ldat.buffer);
  ldv.setFloat64(0, 0, false);
  ldv.setFloat64(8, 960, false);
  ldv.setFloat64(24, 0.5, false);
  ldv.setFloat64(32, 1040, false);

  const tdbs = makeListChunk('tdbs', [
    makeChunk('cdat', cdat2D),
    makeListChunk('Kfrm', [makeChunk('lhd3', lhd3), makeChunk('ldat', ldat)]),
  ]);
  const tdgp = makeListChunk('tdgp', [
    makeChunk('tdmn', enc.encode('ADBE Geometry2-0002\0')),
    tdbs,
  ]);
  const adbeRifx = new Uint8Array(12 + tdgp.byteLength);
  adbeRifx.set(enc.encode('RIFX'), 0);
  new DataView(adbeRifx.buffer).setUint32(4, 4 + tdgp.byteLength, false);
  adbeRifx.set(enc.encode('ADBE'), 8);
  adbeRifx.set(tdgp, 12);

  const parsedSibling = parseBinaryFfxBuffer(adbeRifx.buffer, 'Sibling_Transform_Shake.ffx');
  assert.equal(parsedSibling.propertyKeyframes.posX?.length, 2);
  assert.equal(parsedSibling.propertyKeyframes.posX?.[1].value, 80);

  // Nested AE effect child param stream: ADBE Glo2 + ADBE Glo2-0001 + ADBE Motion Tile
  const fxLhd = new Uint8Array(8);
  new DataView(fxLhd.buffer).setUint32(0, 2, false);
  new DataView(fxLhd.buffer).setUint32(4, 24, false);
  const fxLdat = new Uint8Array(48);
  const flv = new DataView(fxLdat.buffer);
  flv.setFloat64(0, 0, false);
  flv.setFloat64(8, 22, false);
  flv.setFloat64(24, 0.4, false);
  flv.setFloat64(32, 78, false);
  const gloChild = makeListChunk('tdgp', [
    makeChunk('tdmn', enc.encode('ADBE Glo2-0001\0')),
    makeListChunk('tdbs', [
      makeListChunk('Kfrm', [makeChunk('lhd3', fxLhd), makeChunk('ldat', fxLdat)]),
    ]),
  ]);
  const gloGroup = makeListChunk('tdgp', [
    makeChunk('tdmn', enc.encode('ADBE Glo2\0')),
    gloChild,
  ]);
  const tileGroup = makeListChunk('tdgp', [
    makeChunk('tdmn', enc.encode('ADBE Motion Tile\0')),
  ]);
  const nestedBody = [gloGroup, tileGroup];
  const nestedRoot = new Uint8Array(12 + nestedBody.reduce((a, b) => a + b.byteLength, 0));
  nestedRoot.set(enc.encode('RIFX'), 0);
  new DataView(nestedRoot.buffer).setUint32(4, nestedRoot.byteLength - 8, false);
  nestedRoot.set(enc.encode('ADBE'), 8);
  let noff = 12;
  for (const c of nestedBody) {
    nestedRoot.set(c, noff);
    noff += c.byteLength;
  }
  const parsedNested = parseBinaryFfxBuffer(nestedRoot.buffer, 'Glow_MotionTile.ffx');
  const glowFx = parsedNested.effects.find((e) => e.type === 'advancedGlow');
  assert.ok(glowFx, 'Should extract ADBE Glo2');
  assert.equal(glowFx?.paramKeyframes?.threshold?.length, 2);
  assert.equal(glowFx?.paramKeyframes?.threshold?.[1].value, 78);
  assert.ok(parsedNested.effects.some((e) => e.type === 'motionTile'), 'Should map ADBE Motion Tile');

  // Non-uniform scale preset flips layer uniformScale to false
  const nonUniformLayer = applyFfxPresetToLayer(
    layer,
    {
      id: 'ffx_nu',
      name: 'Stretch',
      category: 'Imported',
      sourceFormat: 'alteo-ffx-json',
      description: 'Non uniform scale',
      createdAt: 1,
      duration: 0.5,
      effects: [],
      propertyKeyframes: {
        scaleX: [{ timeOffset: 0, value: 140, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] }],
        scaleY: [{ timeOffset: 0, value: 85, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] }],
      },
    },
    { anchorTime: 0.5, replaceEffects: false }
  );
  assert.equal(nonUniformLayer.uniformScale, false);
});

test('new AE effects, beat detection, snap-to-beat, cut-end fit, and platform export helpers work', () => {
  // Verify all 49 effects instantiate cleanly
  assert.ok(EFFECT_CATALOG.length >= 49);
  for (const def of EFFECT_CATALOG) {
    const inst = createEffectInstance(def.type);
    assert.equal(inst.type, def.type);
  }

  // Beat snap
  assert.equal(applySnapToTargets(1.98, [0.5, 2.0], true, 100, 10), 2.0);
  assert.equal(applySnapToTargets(1.5, [0.5, 2.0], true, 100, 10), 1.5);

  // Synthetic PCM beat detection at 0.5s, 1.0s, 1.5s
  const sr = 8000;
  const pcm = new Float32Array(sr * 2);
  for (const sec of [0.5, 1.0, 1.5]) {
    const startIdx = Math.floor(sec * sr);
    for (let k = 0; k < 240; k++) {
      pcm[startIdx + k] = Math.sin(k * 0.4) * (1 - k / 240);
    }
  }
  const beats = detectBeatsFromPcm(pcm, sr, 16, 0.25);
  assert.ok(beats.length >= 3, `Expected >= 3 beats, got ${beats.length}`);
  assert.ok(Math.abs(beats[0] - 0.5) < 0.08);

  // Cut layer end trims clip & ends edit duration cleanly, shrinking full-span solid backdrop
  const bgSolid = createDefaultLayer('solid', 1080, 1920, 8, {
    name: 'BG Solid',
    inPoint: 0,
    outPoint: 8,
  });
  const clip = createDefaultLayer('video', 1080, 1920, 8, {
    name: 'Main Video',
    inPoint: 0,
    outPoint: 8,
  });
  const comp = {
    id: 'c_cut',
    name: 'Cut Test',
    width: 1080,
    height: 1920,
    resolutionPreset: 'vertical_9_16' as const,
    fps: 30 as const,
    duration: 8,
    backgroundColor: '#000',
    camera: { x: createAnimatedProp(0), y: createAnimatedProp(0), zoom: createAnimatedProp(100) },
    layers: [clip, bgSolid],
  };

  const cutComp = cutLayerEndAndFitEdit(comp, clip.id, 3.5);
  assert.equal(cutComp.duration, 3.5);
  assert.equal(cutComp.layers.find((l) => l.id === clip.id)?.outPoint, 3.5);
  assert.equal(cutComp.layers.find((l) => l.id === bgSolid.id)?.outPoint, 3.5);

  const shrunkComp = fitCompositionDurationToLayers(
    { ...comp, layers: [{ ...clip, outPoint: 4.25 }, bgSolid] },
    { trimFullSpanSolids: true }
  );
  assert.equal(shrunkComp.duration, 4.25);

  // Platform export detection & iOS clean MIME file building
  assert.equal(
    detectExportPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', 5),
    'ios'
  );
  assert.equal(
    detectExportPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5),
    'android'
  );
  assert.equal(
    detectExportPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0),
    'desktop'
  );

  const shareFile = buildShareableVideoFile(
    new Blob(['test'], { type: 'video/mp4;codecs=avc1.42E01E' }),
    'My Cool Edit!',
    'mp4',
    'video/mp4;codecs=avc1.42E01E'
  );
  assert.equal(shareFile.name, 'My_Cool_Edit.mp4');
  assert.equal(shareFile.type, 'video/mp4');
});

test('reversePeak time remap, vertical layer drag reordering, 56+ AE effects, and new FFX mappings work', () => {
  // 1. reversePeak 3-keyframe snap (0 -> Peak -> 0 with inward bezier snap)
  const revKfs = buildVelocityPresetKeyframes('reversePeak', 0, 4, 4);
  assert.equal(revKfs.length, 3);
  assert.equal(revKfs[0].value, 0);
  assert.ok(revKfs[1].value > 3.0);
  assert.equal(revKfs[2].value, 0);
  const trProp = { value: 0, keyframes: revKfs };
  const tForward = evaluateSourceTime(1.0, 0, 0, 4, {
    enabled: true,
    speed: 1,
    reverse: false,
    freezeFrameTime: null,
    frameBlending: true,
    rampPreset: 'reversePeak',
  }, undefined, trProp);
  const tPeak = evaluateSourceTime(2.0, 0, 0, 4, {
    enabled: true,
    speed: 1,
    reverse: false,
    freezeFrameTime: null,
    frameBlending: true,
    rampPreset: 'reversePeak',
  }, undefined, trProp);
  const tRewind = evaluateSourceTime(3.99, 0, 0, 4, {
    enabled: true,
    speed: 1,
    reverse: false,
    freezeFrameTime: null,
    frameBlending: true,
    rampPreset: 'reversePeak',
  }, undefined, trProp);
  assert.ok(tPeak > tForward);
  assert.ok(tRewind < tPeak);

  // 2. moveLayerToIndex vertical track drag-reorder
  const lA = createDefaultLayer('text', 1080, 1920, 4, { name: 'A' });
  const lB = createDefaultLayer('shape', 1080, 1920, 4, { name: 'B' });
  const lC = createDefaultLayer('solid', 1080, 1920, 4, { name: 'C' });
  const movedDown = moveLayerToIndex([lA, lB, lC], lA.id, 2);
  assert.deepEqual(
    movedDown.map((l) => l.name),
    ['B', 'C', 'A']
  );
  const movedUp = moveLayerToIndex(movedDown, lA.id, 0);
  assert.deepEqual(
    movedUp.map((l) => l.name),
    ['A', 'B', 'C']
  );

  // 3. All 56+ AE effects exist and instantiate properly
  assert.ok(EFFECT_CATALOG.length >= 56, `Expected >= 56 effects, got ${EFFECT_CATALOG.length}`);
  const requiredTypes = [
    'opticsCompensation',
    'forceMotionBlur',
    'channelBlur',
    'shiftChannels',
    'timewarp',
    'posterizeTime',
    'tvDamage',
  ] as const;
  for (const t of requiredTypes) {
    const inst = createEffectInstance(t);
    assert.equal(inst.type, t);
  }
  const waveDef = EFFECT_CATALOG.find((d) => d.type === 'waveWarp');
  assert.ok(waveDef?.params.some((p) => p.key === 'waveType'));
  assert.ok(waveDef?.params.some((p) => p.key === 'speed'));
  const dirDef = EFFECT_CATALOG.find((d) => d.type === 'directionalBlur');
  const dirLen = dirDef?.params.find((p) => p.key === 'length');
  assert.ok((dirLen?.max || 0) >= 150);

  // 4. Binary .ffx match names for new rewind/VHS/velocity AE effects
  const enc = new TextEncoder();
  const makeChunk = (id: string, payload: Uint8Array) => {
    const pad = payload.byteLength % 2;
    const out = new Uint8Array(8 + payload.byteLength + pad);
    out.set(enc.encode(id), 0);
    new DataView(out.buffer).setUint32(4, payload.byteLength, false);
    out.set(payload, 8);
    return out;
  };
  const names = [
    'ADBE Optics Compensation\0',
    'CC Force Motion Blur\0',
    'ADBE Channel Blur\0',
    'ADBE Shift Channels\0',
    'S_TVDamage\0',
    'ADBE Posterize Time\0',
    'ADBE Timewarp\0',
  ];
  const children = names.map((n) => makeChunk('tdmn', enc.encode(n)));
  const body = new Uint8Array(4 + children.reduce((a, b) => a + b.byteLength, 0));
  body.set(enc.encode('tdgp'), 0);
  let off = 4;
  for (const c of children) {
    body.set(c, off);
    off += c.byteLength;
  }
  const listChunk = makeChunk('LIST', body);
  const rifx = new Uint8Array(12 + listChunk.byteLength);
  rifx.set(enc.encode('RIFX'), 0);
  new DataView(rifx.buffer).setUint32(4, 4 + listChunk.byteLength, false);
  rifx.set(enc.encode('ADBE'), 8);
  rifx.set(listChunk, 12);

  const parsed = parseBinaryFfxBuffer(rifx.buffer, 'VHS_Rewind_Velocity.ffx');
  for (const expectedType of requiredTypes) {
    assert.ok(
      parsed.effects.some((e) => e.type === expectedType),
      `Expected .ffx parser to map ${expectedType}`
    );
  }
});

test('expanded media kind detection and recovery merge preserve imported clips across restarts', () => {
  const makeMockFile = (name: string, type: string) =>
    ({ name, type, size: 128 } as unknown as File);

  assert.equal(detectMediaKind(makeMockFile('iphone_clip.MOV', '')), 'video');
  assert.equal(detectMediaKind(makeMockFile('android_vid.3gp', 'application/octet-stream')), 'video');
  assert.equal(detectMediaKind(makeMockFile('clip.m4v', 'video/x-m4v')), 'video');
  assert.equal(detectMediaKind(makeMockFile('beat.m4a', '')), 'audio');
  assert.equal(detectMediaKind(makeMockFile('voice.caf', 'audio/x-caf')), 'audio');
  assert.equal(detectMediaKind(makeMockFile('track.opus', '')), 'audio');
  assert.equal(detectMediaKind(makeMockFile('overlay.png', 'image/png')), 'image');
  assert.equal(detectMediaKind(makeMockFile('photo.heic', '')), 'image');

  const dbProj = createBlankProject('Edit 1', 1080, 1920, 'vertical_9_16', 30, 8);
  dbProj.id = 'proj_user_1';
  dbProj.updatedAt = 1000;
  dbProj.thumbnailDataUrl = 'data:image/jpeg;base64,thumb';

  const clipLayer = createDefaultLayer('video', 1080, 1920, 8, {
    name: 'Imported Video Clip',
    mediaId: 'med_1',
  });
  const audioLayer = createDefaultLayer('audio', 1080, 1920, 8, {
    name: 'Imported Audio',
    mediaId: 'med_2',
  });

  // Newer recovery snapshot (even stripped thumbnail) restores all clips cleanly
  const recProj = {
    ...dbProj,
    updatedAt: 2000,
    thumbnailDataUrl: undefined,
    composition: {
      ...dbProj.composition,
      layers: [audioLayer, clipLayer, ...dbProj.composition.layers],
    },
  };

  const mergedNewer = mergeProjectsWithRecovery(
    [dbProj],
    { savedAt: 2500, project: recProj },
    dbProj.id
  );
  assert.equal(mergedNewer.usedRecovery, true);
  assert.equal(mergedNewer.activeProject?.id, 'proj_user_1');
  assert.equal(mergedNewer.activeProject?.thumbnailDataUrl, 'data:image/jpeg;base64,thumb');
  assert.ok(
    mergedNewer.activeProject?.composition.layers.some((l) => l.mediaId === 'med_1'),
    'Video clip layer should be restored from recovery'
  );
  assert.ok(
    mergedNewer.activeProject?.composition.layers.some((l) => l.mediaId === 'med_2'),
    'Audio clip layer should be restored from recovery'
  );

  // Stale recovery snapshot older than DB should NOT overwrite newer DB edits
  const staleRec = { ...dbProj, name: 'Stale Name', updatedAt: 500 };
  const mergedStale = mergeProjectsWithRecovery(
    [dbProj],
    { savedAt: 500, project: staleRec },
    dbProj.id
  );
  assert.equal(mergedStale.usedRecovery, false);
  assert.equal(mergedStale.activeProject?.name, 'Edit 1');
});

test('5 new AE effects, exact Bezier Time Remap & CC FFX reconstruction, and smooth speed integration work', () => {
  // 1. All 5 newly added AE effects exist and instantiate cleanly
  const addedTypes = ['shatter', 'polytrace', 'cardWipe', 'timeSlice', 'findEdges'] as const;
  for (const t of addedTypes) {
    const inst = createEffectInstance(t);
    assert.equal(inst.type, t, `Effect ${t} should instantiate cleanly`);
  }

  // 2. Smooth 48-step trapezoidal integration for animated speed curve
  let speedProp = createAnimatedProp(1);
  speedProp = upsertKeyframe(speedProp, 0, 1, 'easyEase');
  speedProp = upsertKeyframe(speedProp, 2, 3, 'easyEase');
  const integratedT = evaluateSourceTime(
    2,
    0,
    0,
    4,
    {
      enabled: true,
      speed: 1,
      reverse: false,
      freezeFrameTime: null,
      frameBlending: true,
      rampPreset: 'constant',
    },
    speedProp
  );
  // Trapezoidal integral of symmetric easyEase from 1 to 3 over [0,2] equals ~4.0s
  assert.ok(
    Math.abs(integratedT - 4.0) < 0.08,
    `Expected trapezoidal integrated time ~4.0, got ${integratedT}`
  );

  // 3. Exact Bezier handles + Time Remap + Composite CC FFX round-trip
  const customBezier: [number, number, number, number] = [0.85, 0.02, 0.12, 0.98];
  const clip = createDefaultLayer('video', 1080, 1920, 6, {
    name: 'Source Clip',
    inPoint: 1,
    outPoint: 5,
    timeRemap: {
      enabled: true,
      speed: 1,
      reverse: false,
      freezeFrameTime: null,
      frameBlending: true,
      rampPreset: 'velocity',
    },
    properties: {
      ...createDefaultLayer('video', 1080, 1920, 6).properties,
      timeRemap: {
        value: 0,
        keyframes: [
          { id: 'tr1', time: 1, value: 0, interpolation: 'bezier', bezier: customBezier },
          { id: 'tr2', time: 3, value: 2.8, interpolation: 'bezier', bezier: [0.22, 0.95, 0.35, 1] },
          { id: 'tr3', time: 5, value: 4.0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
    },
    effects: [
      createEffectInstance('shatter'),
      createEffectInstance('findEdges'),
    ],
  });

  const extracted = extractPresetFromLayer(clip, 'Exact TR Bezier CC', 1);
  const bin = exportPresetAsBinaryFfx(extracted);
  const parsed = parseBinaryFfxBuffer(bin.buffer as ArrayBuffer, 'Exact_TR_Bezier.ffx');

  assert.equal(parsed.timeRemap?.enabled, true);
  assert.equal(parsed.propertyKeyframes.timeRemap?.length, 3);
  assert.deepEqual(
    parsed.propertyKeyframes.timeRemap?.[0].bezier.map((n) => Number(n.toFixed(4))),
    customBezier
  );
  assert.ok(parsed.effects.some((e) => e.type === 'shatter'));
  assert.ok(parsed.effects.some((e) => e.type === 'findEdges'));

  // Apply parsed preset onto a differently sized target clip (2s -> 8s, 6s long)
  const targetClip = createDefaultLayer('video', 1080, 1920, 10, {
    name: 'Target Clip',
    inPoint: 2,
    outPoint: 8,
  });
  const applied = applyFfxPresetToLayer(targetClip, parsed, {
    anchorTime: 2,
    replaceEffects: true,
  });
  assert.equal(applied.timeRemap.enabled, true);
  assert.equal(applied.timeRemap.frameBlending, true);
  const trKfs = applied.properties.timeRemap?.keyframes || [];
  assert.equal(trKfs.length, 3);
  assert.equal(trKfs[0].time, 2);
  assert.equal(trKfs[2].time, 8);
  assert.deepEqual(
    trKfs[0].bezier.map((n) => Number(n.toFixed(4))),
    customBezier
  );

  // rescaleTimeRemapTemplates proportional fitting check
  const rescaled = rescaleTimeRemapTemplates(
    parsed.propertyKeyframes.timeRemap || [],
    parsed.duration,
    0,
    2
  );
  assert.equal(rescaled[0].time, 0);
  assert.equal(rescaled[1].time, 1);
  assert.equal(rescaled[2].time, 2);

  // 4. Composite AE CC & new effect match names in external binary .ffx
  const enc = new TextEncoder();
  const makeChunk = (id: string, payload: Uint8Array) => {
    const pad = payload.byteLength % 2;
    const out = new Uint8Array(8 + payload.byteLength + pad);
    out.set(enc.encode(id), 0);
    new DataView(out.buffer).setUint32(4, payload.byteLength, false);
    out.set(payload, 8);
    return out;
  };
  const makeListChunk = (listType: string, children: Uint8Array[]) => {
    const body = new Uint8Array(4 + children.reduce((a, b) => a + b.byteLength, 0));
    body.set(enc.encode(listType), 0);
    let o = 4;
    for (const c of children) {
      body.set(c, o);
      o += c.byteLength;
    }
    return makeChunk('LIST', body);
  };
  const makeCdat = (val: number) => {
    const buf = new Uint8Array(8);
    new DataView(buf.buffer).setFloat64(0, val, false);
    return makeChunk('cdat', buf);
  };
  const bcGroup = makeListChunk('tdgp', [
    makeChunk('tdmn', enc.encode('ADBE Brightness & Contrast 2\0')),
    makeListChunk('tdgp', [
      makeChunk('tdmn', enc.encode('ADBE Brightness & Contrast 2-0001\0')),
      makeListChunk('tdbs', [makeCdat(32)]),
    ]),
    makeListChunk('tdgp', [
      makeChunk('tdmn', enc.encode('ADBE Brightness & Contrast 2-0002\0')),
      makeListChunk('tdbs', [makeCdat(45)]),
    ]),
  ]);
  const fxNamesGroup = makeListChunk('tdgp', [
    makeChunk('tdmn', enc.encode('ADBE Shatter\0')),
    makeChunk('tdmn', enc.encode('ADBE Card Wipe\0')),
    makeChunk('tdmn', enc.encode('ADBE Find Edges\0')),
    makeChunk('tdmn', enc.encode('Polytrace\0')),
    makeChunk('tdmn', enc.encode('Time Slice\0')),
  ]);
  const ccBody = [bcGroup, fxNamesGroup];
  const ccRifx = new Uint8Array(12 + ccBody.reduce((a, b) => a + b.byteLength, 0));
  ccRifx.set(enc.encode('RIFX'), 0);
  new DataView(ccRifx.buffer).setUint32(4, ccRifx.byteLength - 8, false);
  ccRifx.set(enc.encode('ADBE'), 8);
  let ccOff = 12;
  for (const c of ccBody) {
    ccRifx.set(c, ccOff);
    ccOff += c.byteLength;
  }

  const parsedCc = parseBinaryFfxBuffer(ccRifx.buffer, 'AE_CC_Bundle.ffx');
  assert.equal(parsedCc.effects.find((e) => e.type === 'brightness')?.params.value, 32);
  assert.equal(parsedCc.effects.find((e) => e.type === 'contrast')?.params.value, 45);
  for (const t of addedTypes) {
    assert.ok(parsedCc.effects.some((e) => e.type === t), `Expected .ffx parser to map ${t}`);
  }

  // 5. detectSupportedExportMime gracefully falls back in Node (no MediaRecorder)
  const mimeCheck = detectSupportedExportMime('mp4', false);
  assert.equal(mimeCheck.extension, 'webm');
});

test('all built-in FFX presets include shake effects and addShake injects camera shake + Motion Tile on imported presets', () => {
  assert.ok(BUILTIN_FFX_PRESETS.length >= 10);
  for (const preset of BUILTIN_FFX_PRESETS) {
    const px = preset.propertyKeyframes.posX || [];
    const rot = preset.propertyKeyframes.rotation || [];
    assert.ok(
      px.length >= 3 && rot.length >= 3,
      `Expected built-in FFX preset "${preset.name}" to have posX and rotation shake keyframes`
    );
  }

  // Applying a shake-less imported .ffx preset with addShake: true adds camera shake + Motion Tile (mirror=1) + Motion Blur
  const layer = createDefaultLayer('video', 1080, 1920, 6, { name: 'Clip 1' });
  const shakeApplied = applyFfxPresetToLayer(
    layer,
    {
      id: 'imported_cc_only',
      name: 'CC Only',
      category: 'Imported',
      sourceFormat: 'ae-binary-ffx',
      description: 'Color only',
      createdAt: 1,
      duration: 0.8,
      effects: [{ type: 'contrast', name: 'Contrast', params: { value: 25 } }],
      propertyKeyframes: {},
    },
    { anchorTime: 1.0, replaceEffects: false, addShake: true }
  );

  assert.ok(shakeApplied.properties.posX.keyframes.length >= 5);
  assert.ok(shakeApplied.properties.posY.keyframes.length >= 4);
  assert.ok(shakeApplied.properties.rotation.keyframes.length >= 3);
  const tileFx = shakeApplied.effects.find((fx) => fx.type === 'motionTile');
  assert.ok(tileFx, 'Should add Motion Tile to prevent black shake borders');
  assert.equal(tileFx?.params.mirror, 1);
  assert.ok(
    shakeApplied.effects.some((fx) => fx.type === 'motionBlur'),
    'Should add Motion Blur for smooth camera shake'
  );

  // iOS Share Sheet file strips codec parameters to strict video/mp4
  const iosFile = buildShareableVideoFile(
    new Blob(['mp4data'], { type: 'video/mp4;codecs=avc1.42001f' }),
    'Shake Edit 2026',
    'mp4',
    'video/mp4;codecs=avc1.42001f'
  );
  assert.equal(iosFile.type, 'video/mp4');
  assert.equal(iosFile.name, 'Shake_Edit_2026.mp4');
});

test('layer parenting preserves bind offset, moves children with animated parents, prevents cycles, and converts drag deltas', () => {
  const nullParent = createDefaultLayer('null', 1080, 1920, 6, {
    name: 'Camera Null',
    properties: {
      ...createDefaultLayer('null', 1080, 1920, 6).properties,
      posX: {
        value: 540,
        keyframes: [
          { id: 'k1', time: 0, value: 540, interpolation: 'linear', bezier: [0, 0, 1, 1] },
          { id: 'k2', time: 2, value: 840, interpolation: 'linear', bezier: [0, 0, 1, 1] },
        ],
      },
      scaleX: createAnimatedProp(150),
      scaleY: createAnimatedProp(150),
      rotation: createAnimatedProp(90),
    },
  });
  const clipChild = createDefaultLayer('video', 1080, 1920, 6, {
    name: 'Video Clip',
    properties: {
      ...createDefaultLayer('video', 1080, 1920, 6).properties,
      posX: createAnimatedProp(540),
      posY: createAnimatedProp(960),
    },
  });

  // Bind child to parent at t=0
  const layers = assignLayerParent([clipChild, nullParent], clipChild.id, nullParent.id, 0);
  const boundChild = layers[0];
  assert.equal(boundChild.parentId, nullParent.id);
  assert.deepEqual(boundChild.parentBindPos, { x: 540, y: 960, z: 0 });

  // Cycle protection blocks parenting nullParent to its own child
  assert.equal(wouldCreateParentCycle(nullParent.id, boundChild.id, layers), true);
  const unchanged = assignLayerParent(layers, nullParent.id, boundChild.id, 0);
  assert.equal(unchanged.find((l) => l.id === nullParent.id)?.parentId, null);

  // At t=2s, parent moved +300px in X (540 -> 840) — child MUST follow to 840!
  const wtAt2 = evaluateLayerWorldTransform(boundChild, layers, 2);
  assert.ok(Math.abs(wtAt2.x - 840) < 0.01, `Expected child to follow parent to 840, got ${wtAt2.x}`);
  assert.equal(wtAt2.rotationDeg, 90);
  assert.equal(wtAt2.scaleX, 1.5);

  // Dragging child +150px to the right on screen under 90-deg rotated 1.5x scaled parent maps to local Y = -100
  const localDelta = worldDeltaToLocalDelta(boundChild, layers, 2, 150, 0);
  assert.ok(Math.abs(localDelta.dx) < 0.01);
  assert.ok(Math.abs(localDelta.dy + 100) < 0.01);
});

test('imported .ffx presets only import what is inside and accurately parse real AE forward-then-reverse Time Remapping', () => {
  const enc = new TextEncoder();
  const makeChunk = (id: string, payload: Uint8Array) => {
    const pad = payload.byteLength % 2;
    const out = new Uint8Array(8 + payload.byteLength + pad);
    out.set(enc.encode(id), 0);
    new DataView(out.buffer).setUint32(4, payload.byteLength, false);
    out.set(payload, 8);
    return out;
  };
  const makeListChunk = (listType: string, children: Uint8Array[]) => {
    const body = new Uint8Array(4 + children.reduce((a, b) => a + b.byteLength, 0));
    body.set(enc.encode(listType), 0);
    let o = 4;
    for (const c of children) {
      body.set(c, o);
      o += c.byteLength;
    }
    return makeChunk('LIST', body);
  };
  const wrapRifx = (children: Uint8Array[]) => {
    const bodyLen = 4 + children.reduce((a, b) => a + b.byteLength, 0);
    const full = new Uint8Array(8 + bodyLen);
    full.set(enc.encode('RIFX'), 0);
    new DataView(full.buffer).setUint32(4, bodyLen, false);
    full.set(enc.encode('FFXP'), 8);
    let off = 12;
    for (const c of children) {
      full.set(c, off);
      off += c.byteLength;
    }
    return full;
  };

  // 1. Brightness-only .ffx must NOT invent Contrast, Motion Tile, Motion Blur, or Shake
  const cdat25 = new Uint8Array(8);
  new DataView(cdat25.buffer).setFloat64(0, 25, false);
  const brightOnlyRifx = wrapRifx([
    makeListChunk('tdgp', [
      makeChunk('tdmn', enc.encode('ADBE Brightness & Contrast 2-0001\0')),
      makeChunk('tdsn', enc.encode('Brightness\0')),
      makeListChunk('tdbs', [makeChunk('cdat', cdat25)]),
    ]),
  ]);
  const parsedBright = parseBinaryFfxBuffer(brightOnlyRifx.buffer, 'Brightness_Only.ffx');
  assert.equal(parsedBright.effects.length, 1);
  assert.equal(parsedBright.effects[0].type, 'brightness');
  assert.equal(parsedBright.effects[0].params.value, 25);
  assert.equal(Object.keys(parsedBright.propertyKeyframes).length, 0);

  const baseLayer = createDefaultLayer('video', 1080, 1920, 4, { name: 'Clip' });
  const appliedBright = applyFfxPresetToLayer(baseLayer, parsedBright, {
    anchorTime: 0,
    replaceEffects: false,
  });
  assert.equal(appliedBright.effects.length, 1);
  assert.equal(appliedBright.effects[0].type, 'brightness');
  assert.equal(appliedBright.properties.posX.keyframes.length, 0);
  assert.equal(appliedBright.properties.posY.keyframes.length, 0);
  assert.equal(appliedBright.properties.rotation.keyframes.length, 0);

  // 2. Empty .ffx must NOT fabricate Contrast or Motion Blur
  const emptyRifx = wrapRifx([makeChunk('tdmn', enc.encode('ADBE Transform Group\0'))]);
  const parsedEmpty = parseBinaryFfxBuffer(emptyRifx.buffer, 'Empty.ffx');
  assert.equal(parsedEmpty.effects.length, 0);
  assert.equal(Object.keys(parsedEmpty.propertyKeyframes).length, 0);

  // 3. Real AE integer-tick (timeTick, timeScale=600) forward-then-reverse ADBE Time Remapping .ffx
  // 56-byte ldat records: +0 timeTick (int32), +4 scale=600 (uint32), +8 flags, +16 value (float64), +24..56 ease (inSpeed, inInf, outSpeed, outInf)
  const itemSize = 56;
  const kfsData = [
    { tick: 0, val: 0.0, inSpd: 0, inInf: 0.75, outSpd: 0, outInf: 0.75 },
    { tick: 600, val: 1.8, inSpd: 0, inInf: 0.78, outSpd: 0, outInf: 0.78 },
    { tick: 1200, val: 0.0, inSpd: 0, inInf: 0.75, outSpd: 0, outInf: 0.75 },
  ];
  const lhd3 = new Uint8Array(8);
  new DataView(lhd3.buffer).setUint32(0, kfsData.length, false);
  new DataView(lhd3.buffer).setUint32(4, itemSize, false);
  const ldat = new Uint8Array(kfsData.length * itemSize);
  const ldView = new DataView(ldat.buffer);
  kfsData.forEach((k, idx) => {
    const b = idx * itemSize;
    ldView.setInt32(b, k.tick, false);
    ldView.setUint32(b + 4, 600, false);
    ldView.setFloat64(b + 16, k.val, false);
    ldView.setFloat64(b + 24, k.inSpd, false);
    ldView.setFloat64(b + 32, k.inInf, false);
    ldView.setFloat64(b + 40, k.outSpd, false);
    ldView.setFloat64(b + 48, k.outInf, false);
  });
  const cdat0 = new Uint8Array(8);
  new DataView(cdat0.buffer).setFloat64(0, 0, false);

  const reverseTrRifx = wrapRifx([
    makeListChunk('tdgp', [
      makeChunk('tdmn', enc.encode('ADBE Time Remapping\0')),
      makeChunk('tdsn', enc.encode('Time Remap\0')),
      makeListChunk('tdbs', [
        makeChunk('cdat', cdat0),
        makeListChunk('Kfrm', [makeListChunk('list', [makeChunk('lhd3', lhd3), makeChunk('ldat', ldat)])]),
      ]),
    ]),
  ]);

  const parsedTr = parseBinaryFfxBuffer(reverseTrRifx.buffer, 'Forward_Then_Reverse_TR.ffx');
  assert.equal(parsedTr.effects.length, 0, 'Must not add effects that are not in the Time Remap .ffx');
  assert.equal(parsedTr.timeRemap?.enabled, true);
  assert.equal(parsedTr.propertyKeyframes.timeRemap?.length, 3);
  assert.equal(parsedTr.propertyKeyframes.timeRemap?.[0].value, 0);
  assert.equal(parsedTr.propertyKeyframes.timeRemap?.[1].value, 1.8);
  assert.equal(parsedTr.propertyKeyframes.timeRemap?.[2].value, 0);

  // Apply to a 4s clip and confirm clip goes forward (0 -> 1.8) then reverses (1.8 -> 0)
  const appliedTr = applyFfxPresetToLayer(baseLayer, parsedTr, {
    anchorTime: 0,
    replaceEffects: false,
  });
  assert.equal(appliedTr.effects.length, 0);
  const tStart = evaluateSourceTime(0, 0, 0, 4, appliedTr.timeRemap, undefined, appliedTr.properties.timeRemap);
  const tFwd = evaluateSourceTime(1.0, 0, 0, 4, appliedTr.timeRemap, undefined, appliedTr.properties.timeRemap);
  const tPeak = evaluateSourceTime(2.0, 0, 0, 4, appliedTr.timeRemap, undefined, appliedTr.properties.timeRemap);
  const tRev = evaluateSourceTime(3.0, 0, 0, 4, appliedTr.timeRemap, undefined, appliedTr.properties.timeRemap);
  const tEnd = evaluateSourceTime(4.0, 0, 0, 4, appliedTr.timeRemap, undefined, appliedTr.properties.timeRemap);

  assert.ok(tStart < 0.01);
  assert.ok(tFwd > tStart && tFwd < tPeak, `Expected forward progression: ${tStart} < ${tFwd} < ${tPeak}`);
  assert.ok(Math.abs(tPeak - 1.8) < 0.01, `Expected peak at 1.8s, got ${tPeak}`);
  assert.ok(tRev < tPeak && tRev > tEnd, `Expected reverse progression: ${tPeak} > ${tRev} > ${tEnd}`);
  assert.ok(tEnd < 0.01);

  // Short 1s clip scales 1.8 -> 1.0 proportionally without flat-clamping
  const shortClip = createDefaultLayer('video', 1080, 1920, 1, { name: 'Short' });
  const appliedShort = applyFfxPresetToLayer(shortClip, parsedTr, { anchorTime: 0, replaceEffects: false });
  const shortPeak = evaluateSourceTime(0.5, 0, 0, 1, appliedShort.timeRemap, undefined, appliedShort.properties.timeRemap);
  assert.ok(Math.abs(shortPeak - 1.0) < 0.02, `Expected scaled peak 1.0s on 1s clip, got ${shortPeak}`);
});

test('dragging clips left or right dynamically fits edit duration and duplicating clips extends edit end', () => {
  const bgSolid = createDefaultLayer('solid', 1080, 1920, 6, {
    name: 'Background Solid',
    inPoint: 0,
    outPoint: 6,
  });
  const clip1 = createDefaultLayer('video', 1080, 1920, 6, {
    name: 'Clip 1',
    inPoint: 0,
    outPoint: 4,
  });
  const clip2 = createDefaultLayer('video', 1080, 1920, 6, {
    name: 'Clip 2',
    inPoint: 4,
    outPoint: 6,
  });

  const comp = {
    id: 'c_dynamic_edit',
    name: 'Dynamic Edit Test',
    width: 1080,
    height: 1920,
    resolutionPreset: 'vertical_9_16' as const,
    fps: 30 as const,
    duration: 6,
    backgroundColor: '#000',
    camera: { x: createAnimatedProp(0), y: createAnimatedProp(0), zoom: createAnimatedProp(100) },
    layers: [clip2, clip1, bgSolid],
  };

  // 1. Drag clip2 to the left (4..6 -> 2..4): edit duration shrinks to 4s and backdrop trims to 4s
  const movedLeftLayers = comp.layers.map((l) =>
    l.id === clip2.id ? { ...l, inPoint: 2, outPoint: 4 } : l
  );
  const shrunkComp = fitCompositionDurationToLayers(
    { ...comp, layers: movedLeftLayers },
    { trimFullSpanSolids: true }
  );
  assert.equal(shrunkComp.duration, 4, 'Edit should end at 4s when clips are dragged left');
  assert.equal(
    shrunkComp.layers.find((l) => l.id === bgSolid.id)?.outPoint,
    4,
    'Background solid should adapt to shrunk edit end'
  );

  // 2. Duplicate clip2 and drag duplicate to the right (4..6s)
  const dup = duplicateLayer(shrunkComp.layers, clip2.id);
  assert.ok(dup.newLayerId, 'Duplicate layer should be created');
  const dupMovedRight = dup.layers.map((l) =>
    l.id === dup.newLayerId ? { ...l, inPoint: 4, outPoint: 6 } : l
  );
  const extendedComp = fitCompositionDurationToLayers(
    { ...shrunkComp, layers: dupMovedRight },
    { trimFullSpanSolids: true }
  );
  assert.equal(extendedComp.duration, 6, 'Edit should end at 6s where the duplicate ends');
  assert.equal(
    extendedComp.layers.find((l) => l.id === bgSolid.id)?.outPoint,
    6,
    'Background solid should expand to cover duplicated clip'
  );

  // 3. Drag duplicate even further to the right (6..9.5s)
  const dupFarRight = extendedComp.layers.map((l) =>
    l.id === dup.newLayerId ? { ...l, inPoint: 6, outPoint: 9.5 } : l
  );
  const farComp = fitCompositionDurationToLayers(
    { ...extendedComp, layers: dupFarRight },
    { trimFullSpanSolids: true }
  );
  assert.equal(farComp.duration, 9.5, 'Edit should end at 9.5s where the far right clip ends');
  assert.equal(
    farComp.layers.find((l) => l.id === bgSolid.id)?.outPoint,
    9.5,
    'Background solid should expand to 9.5s'
  );
});

test('motionCurves effect, negative-speed reverse edits, and FFX round-trip/delta fixes work end-to-end', () => {
  // 1. Motion Curves in catalog & instantiation
  const mcDef = EFFECT_CATALOG.find((e) => e.type === 'motionCurves');
  assert.ok(mcDef, 'motionCurves should exist in EFFECT_CATALOG');
  const mcInst = createEffectInstance('motionCurves');
  assert.equal(mcInst.type, 'motionCurves');
  assert.equal(mcInst.params.mirrorEdges, 1);

  // 2. Constant negative speed (-1x & -2x) plays source time in reverse
  const revSettings = {
    enabled: true,
    speed: -1,
    rampPreset: 'constant' as const,
    frameBlending: true,
    freezeFrameTime: null,
    reverse: false,
  };
  const r0 = evaluateSourceTime(0, 0, 0, 4, revSettings);
  const r1 = evaluateSourceTime(1, 0, 0, 4, revSettings);
  const r3 = evaluateSourceTime(3, 0, 0, 4, revSettings);
  const r4 = evaluateSourceTime(4, 0, 0, 4, revSettings);
  assert.ok(r0 > r1 && r1 > r3 && r3 > r4, `Expected decreasing sourceTime for -1x speed: ${r0}, ${r1}, ${r3}, ${r4}`);
  assert.ok(Math.abs(r0 - 4) < 0.05 && r4 < 0.05);

  const rev2x = { ...revSettings, speed: -2 };
  const s0 = evaluateSourceTime(0, 0, 0, 3, rev2x);
  const s1 = evaluateSourceTime(1, 0, 0, 3, rev2x);
  assert.ok(Math.abs(s0 - 6) < 0.05 && Math.abs(s1 - 4) < 0.05, `Expected -2x speed to advance -2s/s: ${s0}, ${s1}`);

  // 3. Keyframed forward-then-reverse speed (+2x -> -2x) rises then reverses cleanly without clamping at 0
  const speedProp = {
    value: 1,
    keyframes: [
      { id: 'sp1', time: 0, value: 2, interpolation: 'linear' as const, bezier: [0, 0, 1, 1] as [number, number, number, number] },
      { id: 'sp2', time: 2, value: 2, interpolation: 'linear' as const, bezier: [0, 0, 1, 1] as [number, number, number, number] },
      { id: 'sp3', time: 2.01, value: -2, interpolation: 'linear' as const, bezier: [0, 0, 1, 1] as [number, number, number, number] },
      { id: 'sp4', time: 4, value: -2, interpolation: 'linear' as const, bezier: [0, 0, 1, 1] as [number, number, number, number] },
    ],
  };
  const k0 = evaluateSourceTime(0, 0, 0, 4, { ...revSettings, speed: 1 }, speedProp);
  const kMid = evaluateSourceTime(2, 0, 0, 4, { ...revSettings, speed: 1 }, speedProp);
  const kEnd = evaluateSourceTime(4, 0, 0, 4, { ...revSettings, speed: 1 }, speedProp);
  assert.ok(kMid > k0 + 3.0 && kEnd < kMid - 3.0, `Expected forward rise then reverse return: ${k0} -> ${kMid} -> ${kEnd}`);

  // 4. FFX delta baseline evaluates animated property at anchorTime & binary .ffx round-trips motionCurves + negative speed
  const animLayer = createDefaultLayer('video', 1080, 1920, 4, {
    name: 'Animated Clip',
    timeRemap: {
      enabled: true,
      speed: -1.5,
      rampPreset: 'constant',
      frameBlending: true,
      freezeFrameTime: null,
      reverse: true,
    },
    effects: [mcInst, createEffectInstance('rgbSplit')],
  });
  animLayer.properties.posX = {
    value: 540,
    keyframes: [
      { id: 'px0', time: 0, value: 540, interpolation: 'linear', bezier: [0, 0, 1, 1] },
      { id: 'px4', time: 4, value: 740, interpolation: 'linear', bezier: [0, 0, 1, 1] },
    ],
  };

  // Apply Motion Curves builtin preset at anchorTime=2s (mid-animation where posX evaluates to 640, not static 540)
  const mcPreset = BUILTIN_FFX_PRESETS.find((p) => p.id === 'builtin_ffx_motion_curves');
  assert.ok(mcPreset, 'Motion Curves builtin FFX preset should exist');
  const appliedMc = applyFfxPresetToLayer(animLayer, mcPreset!, {
    anchorTime: 2,
    replaceEffects: false,
  });
  const endShakeKf = appliedMc.properties.posX.keyframes.find((k) => Math.abs(k.time - 2.65) < 0.02);
  assert.ok(endShakeKf && Math.abs(endShakeKf.value - 640) < 2, `Expected delta baseline 640 at anchor t=2s, got ${endShakeKf?.value}`);

  // Binary FFX export/import round-trip preserves motionCurves, rgbSplit, and negative timeRemap.speed
  const extracted = extractPresetFromLayer(animLayer, 'RoundTrip_MoCurves_Rev');
  const bin = exportPresetAsBinaryFfx(extracted);
  const ab = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer;
  const reimported = parseBinaryFfxBuffer(ab, 'RoundTrip_MoCurves_Rev.ffx');
  assert.ok(reimported.effects.some((e) => e.type === 'motionCurves'), 'Binary FFX round-trip should preserve motionCurves');
  assert.ok(reimported.effects.some((e) => e.type === 'rgbSplit'), 'Binary FFX round-trip should preserve rgbSplit');
  assert.equal(reimported.timeRemap?.speed, -1.5);
  assert.equal(reimported.timeRemap?.reverse, true);
});

test('Twixtor Pro and all Nova Editor / Boris FX / Color / Glow effects instantiate cleanly', () => {
  const requiredTypes = [
    'twixtorPro',
    'sTimeSlice',
    'magicBulletLooks',
    'threeColorGradient',
    'fourColorGradient',
    'advancedColor',
    'colorLut',
    'basicColorCorrection',
    'colorGrading',
    'colorAdjust',
    'ccToner',
    'colorKey',
    'deepGlow',
    'liquidGlass',
    'energyBeam',
    'lightning',
    'anamorphicStreak',
    'radialChromatic',
    'bumpmap',
    'blobTracker',
    'sBlurMoCurves',
    'sShake',
    'sGlow',
    'sGlow2',
    'sGlint',
    'sEmboss',
    'sEmbossShiny',
    'sInvert',
    'sFlicker',
    'sMathOps',
    'sSharpen',
    'sGlowAura',
    'sGlowAura2',
    'sGradient',
    'sHalfTone',
    'sHotspots',
    'sScanLines',
    'sDistortRGB',
    'sDropShadow',
    'sFilmDamage',
    'sJpegDamage',
    'sPsykoBlobs',
    'sWarpBubble',
    'sWarpChroma',
    'sWarpPuddle',
    'sDistortBlur',
    'sTextureFlux',
    'sTimeWarpRGB',
    'sEdgeColorize',
  ] as const;

  assert.ok(EFFECT_CATALOG.length >= requiredTypes.length, 'Expected all effects in flat catalog');
  for (const fxDef of EFFECT_CATALOG) {
    assert.equal('category' in fxDef, false, `Effect ${fxDef.type} should not have a category`);
  }

  for (const fxType of requiredTypes) {
    const inst = createEffectInstance(fxType);
    assert.equal(inst.type, fxType);
    assert.equal(inst.enabled, true);
    assert.equal('category' in inst, false);
    assert.ok(Object.keys(inst.params).length >= 2, `Expected params for ${fxType}`);
  }

  const tw = createEffectInstance('twixtorPro');
  assert.equal(tw.name, 'Twixtor Pro');
  assert.equal(tw.params.frameBlend, 2);
});

test('Layer.opacity fades layer world opacity alongside animated opacity property', () => {
  const layer = createDefaultLayer('solid', 1080, 1920, 5, {
    id: 'fade_layer_1',
    name: 'Fade Clip',
    startTime: 0,
    outPoint: 5,
  });

  assert.equal(layer.opacity, 100);
  const fullWorld = evaluateLayerWorldTransform(layer, [layer], 1);
  assert.equal(fullWorld.opacity, 1);

  layer.opacity = 35;
  const fadedWorld = evaluateLayerWorldTransform(layer, [layer], 1);
  assert.ok(Math.abs(fadedWorld.opacity - 0.35) < 0.0001);

  layer.properties.opacity = createAnimatedProp(50);
  const combinedWorld = evaluateLayerWorldTransform(layer, [layer], 1);
  assert.ok(Math.abs(combinedWorld.opacity - 0.175) < 0.0001);
});

test('marquee selection box hit-testing and multi-keyframe movement preserve spacing across Graph and Timeline', () => {
  // 1. Marquee box handles any drag direction + hit tolerance
  const points = [
    { id: 'k1', x: 50, y: 80 },
    { id: 'k2', x: 140, y: 45 },
    { id: 'k3', x: 260, y: 120 },
  ];
  const hitsReversed = selectIdsInMarqueeBox(points, { x1: 180, y1: 100, x2: 40, y2: 35 });
  assert.deepEqual(hitsReversed, ['k1', 'k2']);

  // 2. Graph multi-keyframe drag shifts both time and value while preserving spacing on clamp
  const kfs = [
    { id: 'k1', time: 1.0, value: 100, interpolation: 'linear' as const, bezier: [0, 0, 1, 1] as [number, number, number, number] },
    { id: 'k2', time: 2.0, value: 200, interpolation: 'linear' as const, bezier: [0, 0, 1, 1] as [number, number, number, number] },
    { id: 'k3', time: 4.5, value: 50, interpolation: 'linear' as const, bezier: [0, 0, 1, 1] as [number, number, number, number] },
  ];
  const movedGraph = moveSelectedKeyframesFromSnapshots(
    kfs,
    { k1: { time: 1.0, value: 100 }, k2: { time: 2.0, value: 200 } },
    -2.5,
    40,
    { minTime: 0, maxTime: 5, valuePrecision: 1, updateValue: true }
  );
  // Clamped at minTime=0 -> delta clamped to -1.0 so k1 stays 0 and k2 stays 1.0 (spacing preserved)
  assert.equal(movedGraph.find((k) => k.id === 'k1')?.time, 0);
  assert.equal(movedGraph.find((k) => k.id === 'k1')?.value, 140);
  assert.equal(movedGraph.find((k) => k.id === 'k2')?.time, 1.0);
  assert.equal(movedGraph.find((k) => k.id === 'k2')?.value, 240);
  assert.equal(movedGraph.find((k) => k.id === 'k3')?.time, 4.5);

  // 3. Timeline multi-layer, multi-property keyframe drag moves all selected keyframes together
  const layerA = createDefaultLayer('solid', 1080, 1920, 6, { id: 'la', name: 'Layer A' });
  layerA.properties.posX = {
    value: 540,
    keyframes: [
      { id: 'ax1', time: 0.5, value: 500, interpolation: 'linear', bezier: [0, 0, 1, 1] },
      { id: 'ax2', time: 1.5, value: 700, interpolation: 'linear', bezier: [0, 0, 1, 1] },
    ],
  };
  const layerB = createDefaultLayer('text', 1080, 1920, 6, { id: 'lb', name: 'Layer B' });
  layerB.properties.opacity = {
    value: 100,
    keyframes: [
      { id: 'bo1', time: 1.0, value: 0, interpolation: 'linear', bezier: [0, 0, 1, 1] },
      { id: 'bo2', time: 4.0, value: 100, interpolation: 'linear', bezier: [0, 0, 1, 1] },
    ],
  };

  const refs = [
    { layerId: 'la', propKey: 'posX', keyframeId: 'ax1' },
    { layerId: 'la', propKey: 'posX', keyframeId: 'ax2' },
    { layerId: 'lb', propKey: 'opacity', keyframeId: 'bo1' },
  ];
  assert.deepEqual(parseKeyframeRefId(keyframeRefId(refs[0])), refs[0]);

  const baseTimes = {
    [keyframeRefId(refs[0])]: 0.5,
    [keyframeRefId(refs[1])]: 1.5,
    [keyframeRefId(refs[2])]: 1.0,
  };
  const shiftedLayers = moveMultiLayerKeyframesFromSnapshots([layerA, layerB], refs, baseTimes, 1.25, {
    minTime: 0,
    maxTime: 8,
  });
  assert.equal(shiftedLayers[0].properties.posX.keyframes[0].time, 1.75);
  assert.equal(shiftedLayers[0].properties.posX.keyframes[1].time, 2.75);
  assert.equal(shiftedLayers[1].properties.opacity.keyframes[0].time, 2.25);
  assert.equal(shiftedLayers[1].properties.opacity.keyframes[1].time, 4.0);

  // 4. Multi-keyframe deletion removes only selected refs
  const afterDelete = removeMultiLayerKeyframes(shiftedLayers, [refs[0], refs[2]]);
  assert.equal(afterDelete[0].properties.posX.keyframes.length, 1);
  assert.equal(afterDelete[0].properties.posX.keyframes[0].id, 'ax2');
  assert.equal(afterDelete[1].properties.opacity.keyframes.length, 1);
  assert.equal(afterDelete[1].properties.opacity.keyframes[0].id, 'bo2');
});

test('fitLayerKeyframesToClip and doesLayerHaveMisalignedKeyframes proportionally rescale Time Remap and effect keyframes to clip duration', () => {
  // 1. Clip is from t=2.0s to t=5.0s (clipDur = 3.0s).
  // Layer has Time Remap keyframes spanning 0.0s to 6.0s (mismatch).
  const clip = createDefaultLayer('video', 1080, 1920, 8, {
    inPoint: 2.0,
    outPoint: 5.0,
    timeRemap: {
      enabled: true,
      speed: 1,
      reverse: false,
      freezeFrameTime: null,
      frameBlending: true,
      rampPreset: 'velocity',
    },
  });

  clip.properties.timeRemap = {
    value: 0,
    keyframes: [
      { id: 'tr_k1', time: 0.0, value: 0.0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      { id: 'tr_k2', time: 3.0, value: 4.5, interpolation: 'bezier', bezier: [0.25, 0.1, 0.25, 1] },
      { id: 'tr_k3', time: 6.0, value: 6.0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
    ],
  };

  // Add an effect with keyframes spanning 0.0s to 6.0s
  clip.properties['effect:fx1:blur'] = {
    value: 0,
    keyframes: [
      { id: 'fx_k1', time: 0.0, value: 10, interpolation: 'linear', bezier: [0, 0, 1, 1] },
      { id: 'fx_k2', time: 6.0, value: 80, interpolation: 'linear', bezier: [0, 0, 1, 1] },
    ],
  };

  const misalignedBefore = doesLayerHaveMisalignedKeyframes(clip);
  assert.equal(misalignedBefore.misaligned, true);
  assert.equal(misalignedBefore.hasTimeRemapMisaligned, true);
  assert.equal(misalignedBefore.hasEffectMisaligned, true);
  assert.equal(misalignedBefore.clipDur, 3.0);
  assert.equal(misalignedBefore.kfDur, 6.0);

  // 2. Run fitLayerKeyframesToClip(clip, 'all')
  const fitted = fitLayerKeyframesToClip(clip, 'all');

  const misalignedAfter = doesLayerHaveMisalignedKeyframes(fitted);
  assert.equal(misalignedAfter.misaligned, false, 'Keyframes should now be aligned with clip');

  // Verify Time Remap keyframes are retimed exactly to [2.0, 3.5, 5.0]
  const trKfs = fitted.properties.timeRemap.keyframes;
  assert.equal(trKfs.length, 3);
  assert.equal(trKfs[0].time, 2.0);
  assert.equal(trKfs[1].time, 3.5);
  assert.equal(trKfs[2].time, 5.0);

  // Verify Time Remap source-time values are proportionally scaled to match the 3.0s duration
  // Original span: 6.0s -> Target span: 3.0s (factor 0.5)
  assert.equal(trKfs[0].value, 0.0);
  assert.equal(trKfs[1].value, 2.25);
  assert.equal(trKfs[2].value, 3.0);

  // Bezier curve handles must be preserved
  assert.deepEqual(trKfs[0].bezier, [0.42, 0, 0.58, 1]);
  assert.deepEqual(trKfs[1].bezier, [0.25, 0.1, 0.25, 1]);

  // Verify effect keyframe times are retimed to [2.0, 5.0]
  const fxKfs = fitted.properties['effect:fx1:blur'].keyframes;
  assert.equal(fxKfs.length, 2);
  assert.equal(fxKfs[0].time, 2.0);
  assert.equal(fxKfs[1].time, 5.0);
  // Effect parameter amounts must remain identical (blur 10 and 80)
  assert.equal(fxKfs[0].value, 10);
  assert.equal(fxKfs[1].value, 80);

  // 3. Test applyFfxPresetToLayer with options.fitToClip: true
  const presetWithLongTR: AlteoFfxPreset = {
    id: 'test_long_tr_preset',
    name: 'Long TR Preset',
    category: 'Velocity & Time',
    sourceFormat: 'alteo-ffx-json',
    description: 'TR spanning 5s',
    createdAt: Date.now(),
    duration: 5.0,
    effects: [],
    propertyKeyframes: {
      timeRemap: [
        { timeOffset: 0, value: 0, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 2.5, value: 3.5, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 5.0, value: 5.0, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
    },
  };

  const shortLayer = createDefaultLayer('video', 1080, 1920, 6, {
    inPoint: 1.0,
    outPoint: 3.0, // 2s clip
  });

  const appliedFitted = applyFfxPresetToLayer(shortLayer, presetWithLongTR, {
    anchorTime: 1.0,
    replaceEffects: false,
    fitToClip: true,
  });

  const shortTrKfs = appliedFitted.properties.timeRemap.keyframes;
  assert.equal(shortTrKfs.length, 3);
  assert.equal(shortTrKfs[0].time, 1.0);
  assert.equal(shortTrKfs[2].time, 3.0);
  assert.equal(shortTrKfs[2].value, 2.0); // scaled to 2s clip duration
  assert.equal(doesLayerHaveMisalignedKeyframes(appliedFitted).misaligned, false);
});

test('storage localStorage fallbacks handle QuotaExceededError gracefully without throwing', () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const writes: Array<{ key: string; value: string }> = [];
  let failOnThumb = true;

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      setItem(key: string, value: string) {
        if (failOnThumb && value.includes('data:image/png;base64,HUGE')) {
          throw new Error('QuotaExceededError');
        }
        writes.push({ key, value });
      },
      getItem: () => null,
      removeItem: () => {},
    },
  });

  try {
    const proj = {
      ...createBlankProject('Quota Test', 1080, 1920, 'vertical_9_16', 30, 5),
      thumbnailDataUrl: 'data:image/png;base64,HUGE_PAYLOAD',
    };
    safeWriteProjectsFallback([proj]);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].key, 'alteo_ae_projects_fallback');
    assert.ok(!writes[0].value.includes('HUGE_PAYLOAD'));

    failOnThumb = true;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        setItem() {
          throw new Error('QuotaExceededError');
        },
      },
    });
    assert.doesNotThrow(() => safeWriteProjectsFallback([proj]));
    assert.doesNotThrow(() => safeWriteFfxPresetsFallback([]));
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
  }
});

test('CompositionAudioEngine safely handles invalid playhead values and idle level decay', async () => {
  const engine = new CompositionAudioEngine();
  const initial = engine.getAudioLevels();
  assert.equal(initial.left, 0);
  assert.equal(initial.right, 0);
  assert.equal(initial.peak, 0);

  const layer = createDefaultLayer('audio', 1080, 1920, 6, { mediaId: 'missing_media' });
  await assert.doesNotReject(engine.startAt([layer], new Map(), Number.NaN));
  await assert.doesNotReject(engine.startAt([layer], new Map(), 1.0));
  assert.doesNotThrow(() => engine.stopAll());
});



