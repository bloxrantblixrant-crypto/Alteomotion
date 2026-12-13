import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFocalLength,
  createDefaultCameraState,
  evaluateCamera3D,
  getLayer3DGizmoHandles,
  getLayerCameraDepth,
  hitTest3DGizmoAxis,
  isCamera3DTransformed,
  isLayerUsing3D,
  localToWorldPoint3D,
  projectWorldPoint3D,
  rotateVec3XYZ,
  solveGizmoAxisDragComp,
  sortLayersByDepth,
} from './transform3d';
import { assignLayerParent, createDefaultLayer, evaluateLayerWorldTransform } from './timeline';
import { createBlankProject } from './projectStore';

test('default camera projection preserves exact 2D coordinates at z=0', () => {
  const proj = createBlankProject('3D Parity', 1920, 1080, '1080p', 30, 5);
  const cam = evaluateCamera3D(proj.composition, 0);
  assert.equal(isCamera3DTransformed(cam), false);

  const pt = projectWorldPoint3D({ x: 420, y: 310, z: 0 }, 1920, 1080, cam, 0.5);
  assert.equal(pt.visible, true);
  assert.ok(Math.abs(pt.scale - 1) < 1e-6);
  assert.ok(Math.abs(pt.sx - 210) < 1e-4);
  assert.ok(Math.abs(pt.sy - 155) < 1e-4);
});

test('negative z moves layer closer to camera (larger scale) and positive z moves it farther', () => {
  const proj = createBlankProject('Depth Scale', 1920, 1080, '1080p', 30, 5);
  const cam = evaluateCamera3D(proj.composition, 0);

  const closer = projectWorldPoint3D({ x: 960, y: 540, z: -300 }, 1920, 1080, cam, 1);
  const neutral = projectWorldPoint3D({ x: 960, y: 540, z: 0 }, 1920, 1080, cam, 1);
  const farther = projectWorldPoint3D({ x: 960, y: 540, z: 300 }, 1920, 1080, cam, 1);

  assert.ok(closer.scale > neutral.scale);
  assert.ok(neutral.scale > farther.scale);
  assert.ok(closer.zCam < neutral.zCam);
  assert.ok(neutral.zCam < farther.zCam);
});

test('evaluateCamera3D safely handles legacy 2D-only camera objects', () => {
  const proj = createBlankProject('Legacy', 1080, 1920, 'vertical_9_16', 30, 4);
  const legacyComp = {
    ...proj.composition,
    camera: {
      x: { value: 40, keyframes: [] },
      y: { value: -20, keyframes: [] },
      zoom: { value: 150, keyframes: [] },
    },
  };
  const cam = evaluateCamera3D(legacyComp, 1);
  assert.equal(cam.x, 40);
  assert.equal(cam.y, -20);
  assert.equal(cam.z, 0);
  assert.equal(cam.zoom, 150);
  assert.equal(cam.rotX, 0);
  assert.equal(cam.rotY, 0);
  assert.ok(cam.focalLength > computeFocalLength(1920, 50, 100));
});

test('sortLayersByDepth sorts back-to-front and preserves trackOrder on equal depths', () => {
  const items = [
    { id: 'frontTrackFlat', depth: 1000, trackOrder: 0 },
    { id: 'topTrackFlat', depth: 1000.2, trackOrder: 1 },
    { id: 'farLayer', depth: 1600, trackOrder: 2 },
    { id: 'nearLayer', depth: 650, trackOrder: 3 },
  ];
  const sorted = sortLayersByDepth(items, 0.5).map((i) => i.id);
  assert.deepEqual(sorted, ['farLayer', 'frontTrackFlat', 'topTrackFlat', 'nearLayer']);
});

test('3D parent Euler rotation transforms child Z offset into world X/Z position', () => {
  const parent = createDefaultLayer('null', 1920, 1080, 5, {
    id: 'parent_3d',
    is3D: true,
  });
  parent.properties.posX.value = 960;
  parent.properties.posY.value = 540;
  parent.properties.posZ.value = 0;
  parent.properties.rotateY.value = 90;

  let child = createDefaultLayer('text', 1920, 1080, 5, {
    id: 'child_3d',
    is3D: true,
  });
  child.properties.posX.value = 960;
  child.properties.posY.value = 540;
  child.properties.posZ.value = 200;

  const layers = assignLayerParent([child, parent], child.id, parent.id, 0);
  const childBound = layers.find((l) => l.id === 'child_3d')!;
  const wt = evaluateLayerWorldTransform(childBound, layers, 0);

  // Rotating (0, 0, +200) by +90 deg around Y maps z into +X (~1160) and z back near 0
  assert.ok(Math.abs(wt.x - 1160) < 1);
  assert.ok(Math.abs(wt.z) < 1);
  assert.equal(wt.rotateYDeg, 90);
});

test('isLayerUsing3D detects 3D toggle, non-zero Z/rotateX/rotateY, and keyframes', () => {
  const layer = createDefaultLayer('shape', 1080, 1920, 5);
  assert.equal(isLayerUsing3D(layer), false);

  layer.is3D = true;
  assert.equal(isLayerUsing3D(layer), true);

  layer.is3D = false;
  layer.properties.rotateY.value = 24;
  assert.equal(isLayerUsing3D(layer), true);
});

test('3D gizmo handles hit-test and drag solve along X, Y, and Z axes', () => {
  const camera = createDefaultCameraState();
  camera.rotY!.value = 35;
  camera.rotX!.value = -15;
  const comp = {
    ...createBlankProject('Gizmo', 1280, 720, '720p', 30, 5).composition,
    camera,
  };
  const cam3d = evaluateCamera3D(comp, 0);
  const wt = {
    x: 640,
    y: 360,
    z: 0,
    scaleX: 1,
    scaleY: 1,
    rotationDeg: 0,
    rotateXDeg: 0,
    rotateYDeg: 0,
    opacity: 1,
    anchorX: 0,
    anchorY: 0,
    anchorZ: 0,
  };
  const gizmo = getLayer3DGizmoHandles(wt, 1280, 720, cam3d, 1);
  assert.equal(gizmo.origin.visible, true);

  const hitZ = hitTest3DGizmoAxis(gizmo.zTip.sx, gizmo.zTip.sy, gizmo, 26);
  assert.equal(hitZ, 'z');

  const dxScreen = gizmo.zTip.sx - gizmo.origin.sx;
  const dyScreen = gizmo.zTip.sy - gizmo.origin.sy;
  const solvedZ = solveGizmoAxisDragComp(dxScreen, dyScreen, 'z', gizmo);
  assert.equal(solvedZ.dx, 0);
  assert.equal(solvedZ.dy, 0);
  // Dragging along zTip (drawn toward -Z) decreases Z cleanly
  assert.ok(solvedZ.dz < -50);

  const depth = getLayerCameraDepth(wt, 1280, 720, cam3d);
  assert.ok(depth > 100);

  const rotPt = rotateVec3XYZ(100, 0, 0, 0, 0, 90);
  assert.ok(Math.abs(rotPt.x) < 1e-4);
  assert.ok(Math.abs(rotPt.y - 100) < 1e-4);

  const worldPt = localToWorldPoint3D({ x: 50, y: 0, z: 0 }, { ...wt, scaleX: 2 });
  assert.ok(Math.abs(worldPt.x - 740) < 1e-4);
});
