import type { AnimatedProperty, Composition, Layer } from '../types/editor';
import { evaluateAnimatedProperty } from './keyframes';
import type { WorldTransform } from './timeline';

export const DEFAULT_CAMERA_FOV_DEG = 50;

export interface Camera3DState {
  x: number;
  y: number;
  z: number;
  zoom: number; // % (100 = 1.0x)
  rotX: number; // deg
  rotY: number; // deg
  rotZ: number; // deg
  fov: number; // deg
  focalLength: number; // comp px at current fov * zoom
}

export type GizmoAxis3D = 'x' | 'y' | 'z';

export interface ProjectedPoint3D {
  sx: number;
  sy: number;
  zCam: number;
  scale: number;
  visible: boolean;
}

export interface GizmoHandles3D {
  origin: ProjectedPoint3D;
  xTip: ProjectedPoint3D;
  yTip: ProjectedPoint3D;
  zTip: ProjectedPoint3D;
}

export function createDefaultCameraState(): Composition['camera'] {
  return {
    x: { value: 0, keyframes: [] },
    y: { value: 0, keyframes: [] },
    z: { value: 0, keyframes: [] },
    zoom: { value: 100, keyframes: [] },
    rotX: { value: 0, keyframes: [] },
    rotY: { value: 0, keyframes: [] },
    rotZ: { value: 0, keyframes: [] },
    fov: { value: DEFAULT_CAMERA_FOV_DEG, keyframes: [] },
  };
}

export function getCameraAnimatedProp(
  camera: Composition['camera'] | undefined,
  axis: 'x' | 'y' | 'z' | 'zoom' | 'rotX' | 'rotY' | 'rotZ' | 'fov'
): AnimatedProperty {
  const existing = camera?.[axis];
  if (existing) return existing;
  if (axis === 'zoom') return { value: 100, keyframes: [] };
  if (axis === 'fov') return { value: DEFAULT_CAMERA_FOV_DEG, keyframes: [] };
  return { value: 0, keyframes: [] };
}

export function computeFocalLength(compHeight: number, fovDeg: number, zoomPct = 100): number {
  const clampedFov = Math.max(15, Math.min(120, Number.isFinite(fovDeg) ? fovDeg : DEFAULT_CAMERA_FOV_DEG));
  const halfRad = ((clampedFov * Math.PI) / 180) * 0.5;
  const baseFocal = (Math.max(120, compHeight) * 0.5) / Math.max(0.05, Math.tan(halfRad));
  const zoomMul = Math.max(0.1, (Number.isFinite(zoomPct) ? zoomPct : 100) / 100);
  return baseFocal * zoomMul;
}

export function evaluateCamera3D(comp: Composition, time: number): Camera3DState {
  const cam = comp.camera;
  const x = cam?.x ? evaluateAnimatedProperty(cam.x, time) : 0;
  const y = cam?.y ? evaluateAnimatedProperty(cam.y, time) : 0;
  const z = cam?.z ? evaluateAnimatedProperty(cam.z, time) : 0;
  const zoom = Math.max(10, cam?.zoom ? evaluateAnimatedProperty(cam.zoom, time) : 100);
  const rotX = cam?.rotX ? evaluateAnimatedProperty(cam.rotX, time) : 0;
  const rotY = cam?.rotY ? evaluateAnimatedProperty(cam.rotY, time) : 0;
  const rotZ = cam?.rotZ ? evaluateAnimatedProperty(cam.rotZ, time) : 0;
  const fov = Math.max(15, Math.min(120, cam?.fov ? evaluateAnimatedProperty(cam.fov, time) : DEFAULT_CAMERA_FOV_DEG));
  const focalLength = computeFocalLength(comp.height, fov, zoom);
  return { x, y, z, zoom, rotX, rotY, rotZ, fov, focalLength };
}

export function isCamera3DTransformed(cam3d: Camera3DState): boolean {
  return (
    Math.abs(cam3d.z) > 0.05 ||
    Math.abs(cam3d.rotX) > 0.05 ||
    Math.abs(cam3d.rotY) > 0.05 ||
    Math.abs(cam3d.rotZ) > 0.05
  );
}

export function isLayerUsing3D(
  layer: Layer,
  wt?: WorldTransform | null,
  cam3d?: Camera3DState | null
): boolean {
  if (layer.is3D) return true;
  if (cam3d && isCamera3DTransformed(cam3d)) return true;
  const zVal = wt ? wt.z : layer.properties.posZ?.value ?? 0;
  const rxVal = wt ? wt.rotateXDeg : layer.properties.rotateX?.value ?? 0;
  const ryVal = wt ? wt.rotateYDeg : layer.properties.rotateY?.value ?? 0;
  const azVal = wt ? wt.anchorZ : layer.properties.anchorZ?.value ?? 0;
  return (
    Math.abs(zVal) > 0.05 ||
    Math.abs(rxVal) > 0.05 ||
    Math.abs(ryVal) > 0.05 ||
    Math.abs(azVal) > 0.05 ||
    (layer.properties.posZ?.keyframes.length ?? 0) > 0 ||
    (layer.properties.rotateX?.keyframes.length ?? 0) > 0 ||
    (layer.properties.rotateY?.keyframes.length ?? 0) > 0 ||
    (layer.properties.anchorZ?.keyframes.length ?? 0) > 0
  );
}

/**
 * Applies intrinsic XYZ Euler rotation (rx -> ry -> rz) in degrees to a 3D vector.
 */
export function rotateVec3XYZ(
  vx: number,
  vy: number,
  vz: number,
  rxDeg: number,
  ryDeg: number,
  rzDeg: number
): { x: number; y: number; z: number } {
  let x = vx;
  let y = vy;
  let z = vz;

  if (Math.abs(rxDeg) > 1e-5) {
    const rx = (rxDeg * Math.PI) / 180;
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const ny = y * cx - z * sx;
    const nz = y * sx + z * cx;
    y = ny;
    z = nz;
  }

  if (Math.abs(ryDeg) > 1e-5) {
    const ry = (ryDeg * Math.PI) / 180;
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const nx = x * cy + z * sy;
    const nz = -x * sy + z * cy;
    x = nx;
    z = nz;
  }

  if (Math.abs(rzDeg) > 1e-5) {
    const rz = (rzDeg * Math.PI) / 180;
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    const nx = x * cz - y * sz;
    const ny = x * sz + y * cz;
    x = nx;
    y = ny;
  }

  return { x, y, z };
}

/**
 * Inverse camera rotation (rz -> ry -> rx negated) to map world-space vector into camera view space.
 */
function rotateVec3InverseCamera(
  vx: number,
  vy: number,
  vz: number,
  camRotX: number,
  camRotY: number,
  camRotZ: number
): { x: number; y: number; z: number } {
  let x = vx;
  let y = vy;
  let z = vz;

  if (Math.abs(camRotY) > 1e-5) {
    const ry = (-camRotY * Math.PI) / 180;
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const nx = x * cy + z * sy;
    const nz = -x * sy + z * cy;
    x = nx;
    z = nz;
  }

  if (Math.abs(camRotX) > 1e-5) {
    const rx = (-camRotX * Math.PI) / 180;
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const ny = y * cx - z * sx;
    const nz = y * sx + z * cx;
    y = ny;
    z = nz;
  }

  if (Math.abs(camRotZ) > 1e-5) {
    const rz = (-camRotZ * Math.PI) / 180;
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    const nx = x * cz - y * sz;
    const ny = x * sz + y * cz;
    x = nx;
    y = ny;
  }

  return { x, y, z };
}

export function localToWorldPoint3D(
  pt: { x: number; y: number; z: number },
  wt: Pick<WorldTransform, 'x' | 'y' | 'z' | 'scaleX' | 'scaleY' | 'rotationDeg' | 'rotateXDeg' | 'rotateYDeg'>
): { x: number; y: number; z: number } {
  const avgScale = (Math.abs(wt.scaleX) + Math.abs(wt.scaleY)) * 0.5;
  const sx = pt.x * wt.scaleX;
  const sy = pt.y * wt.scaleY;
  const sz = pt.z * avgScale;
  const rot = rotateVec3XYZ(sx, sy, sz, wt.rotateXDeg, wt.rotateYDeg, wt.rotationDeg);
  return {
    x: wt.x + rot.x,
    y: wt.y + rot.y,
    z: wt.z + rot.z,
  };
}

export function projectWorldPoint3D(
  pt: { x: number; y: number; z: number },
  compW: number,
  compH: number,
  cam3d: Camera3DState,
  scaleFactor = 1
): ProjectedPoint3D {
  const cxWorld = compW * 0.5 + cam3d.x;
  const cyWorld = compH * 0.5 + cam3d.y;

  const dx = pt.x - cxWorld;
  const dy = pt.y - cyWorld;
  const dz = pt.z;

  const view =
    Math.abs(cam3d.rotX) > 1e-5 || Math.abs(cam3d.rotY) > 1e-5 || Math.abs(cam3d.rotZ) > 1e-5
      ? rotateVec3InverseCamera(dx, dy, dz, cam3d.rotX, cam3d.rotY, cam3d.rotZ)
      : { x: dx, y: dy, z: dz };

  // Unzoomed base focal distance so camera.z=0 places z=0 plane at focal distance; camera.zoom scales perspective magnification
  const baseFocal = computeFocalLength(compH, cam3d.fov, 100);
  const zCam = baseFocal - cam3d.z + view.z;
  const nearPlane = 24;
  if (zCam <= nearPlane) {
    const clampedZ = nearPlane;
    const perspScale = cam3d.focalLength / clampedZ;
    return {
      sx: (compW * 0.5 + view.x * perspScale) * scaleFactor,
      sy: (compH * 0.5 + view.y * perspScale) * scaleFactor,
      zCam,
      scale: perspScale,
      visible: false,
    };
  }

  const perspScale = cam3d.focalLength / zCam;
  return {
    sx: (compW * 0.5 + view.x * perspScale) * scaleFactor,
    sy: (compH * 0.5 + view.y * perspScale) * scaleFactor,
    zCam,
    scale: perspScale,
    visible: true,
  };
}

export function getLayerCameraDepth(
  wt: Pick<WorldTransform, 'x' | 'y' | 'z'>,
  compW: number,
  compH: number,
  cam3d: Camera3DState
): number {
  const proj = projectWorldPoint3D({ x: wt.x, y: wt.y, z: wt.z }, compW, compH, cam3d, 1);
  return proj.zCam;
}

export function sortLayersByDepth<T extends { depth: number; trackOrder: number }>(
  items: T[],
  eps = 0.5
): T[] {
  return [...items].sort((a, b) => {
    const diff = b.depth - a.depth;
    if (Math.abs(diff) > eps) return diff;
    return a.trackOrder - b.trackOrder;
  });
}

export function getLayer3DGizmoHandles(
  wt: Pick<WorldTransform, 'x' | 'y' | 'z'>,
  compW: number,
  compH: number,
  cam3d: Camera3DState,
  scaleFactor = 1
): GizmoHandles3D {
  const axisLen = Math.max(85, Math.min(compW, compH) * 0.16);
  const origin = projectWorldPoint3D({ x: wt.x, y: wt.y, z: wt.z }, compW, compH, cam3d, scaleFactor);
  const xTip = projectWorldPoint3D({ x: wt.x + axisLen, y: wt.y, z: wt.z }, compW, compH, cam3d, scaleFactor);
  const yTip = projectWorldPoint3D({ x: wt.x, y: wt.y + axisLen, z: wt.z }, compW, compH, cam3d, scaleFactor);
  const zTip = projectWorldPoint3D({ x: wt.x, y: wt.y, z: wt.z - axisLen }, compW, compH, cam3d, scaleFactor);
  return { origin, xTip, yTip, zTip };
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-4) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const cx = ax + t * abx;
  const cy = ay + t * aby;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

export function hitTest3DGizmoAxis(
  compX: number,
  compY: number,
  gizmo: GizmoHandles3D,
  threshold = 24
): GizmoAxis3D | null {
  if (!gizmo.origin.visible) return null;
  const maxDistSq = threshold * threshold;
  const candidates: Array<{ axis: GizmoAxis3D; tip: ProjectedPoint3D }> = [
    { axis: 'z', tip: gizmo.zTip },
    { axis: 'x', tip: gizmo.xTip },
    { axis: 'y', tip: gizmo.yTip },
  ];

  let bestAxis: GizmoAxis3D | null = null;
  let bestDistSq = maxDistSq;

  for (const c of candidates) {
    if (!c.tip.visible) continue;
    // Tip circle gets priority radius bonus
    const tipDistSq = (compX - c.tip.sx) ** 2 + (compY - c.tip.sy) ** 2;
    const segDistSq = pointToSegmentDistSq(
      compX,
      compY,
      gizmo.origin.sx,
      gizmo.origin.sy,
      c.tip.sx,
      c.tip.sy
    );
    const dSq = Math.min(tipDistSq * 0.65, segDistSq);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestAxis = c.axis;
    }
  }

  return bestAxis;
}

export function solveGizmoAxisDragComp(
  dxComp: number,
  dyComp: number,
  axis: GizmoAxis3D,
  gizmo: GizmoHandles3D
): { dx: number; dy: number; dz: number } {
  const tip = axis === 'x' ? gizmo.xTip : axis === 'y' ? gizmo.yTip : gizmo.zTip;
  const vx = tip.sx - gizmo.origin.sx;
  const vy = tip.sy - gizmo.origin.sy;
  const screenLen = Math.hypot(vx, vy);

  // If axis projects near point-on screen, use gentle diagonal screen fallback for Z or axis default
  if (screenLen < 6) {
    if (axis === 'z') return { dx: 0, dy: 0, dz: Number((dyComp * 1.4).toFixed(2)) };
    if (axis === 'x') return { dx: Number(dxComp.toFixed(2)), dy: 0, dz: 0 };
    return { dx: 0, dy: Number(dyComp.toFixed(2)), dz: 0 };
  }

  const ux = vx / screenLen;
  const uy = vy / screenLen;
  const projComp = dxComp * ux + dyComp * uy;
  const depthCompensate = gizmo.origin.scale > 0.15 ? 1 / gizmo.origin.scale : 1;

  if (axis === 'x') {
    return { dx: Number((projComp * depthCompensate).toFixed(2)), dy: 0, dz: 0 };
  }
  if (axis === 'y') {
    return { dx: 0, dy: Number((projComp * depthCompensate).toFixed(2)), dz: 0 };
  }
  // Remember zTip is drawn toward -Z in world space (closer to camera), so dragging along zTip decreases Z
  return { dx: 0, dy: 0, dz: Number((-projComp * depthCompensate * 1.35).toFixed(2)) };
}

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  u2: number,
  v2: number
) {
  const denom = u0 * (v1 - v2) - v0 * (u1 - u2) + (u1 * v2 - v1 * u2);
  if (Math.abs(denom) < 1e-4) return;

  // Expand triangle slightly outward from centroid (~0.65px) to hide subpixel seams
  const cx = (sx0 + sx1 + sx2) / 3;
  const cy = (sy0 + sy1 + sy2) / 3;
  const pad = (x: number, y: number): [number, number] => {
    const vx = x - cx;
    const vy = y - cy;
    const len = Math.hypot(vx, vy);
    if (len < 1e-3) return [x, y];
    return [x + (vx / len) * 0.65, y + (vy / len) * 0.65];
  };
  const [p0x, p0y] = pad(sx0, sy0);
  const [p1x, p1y] = pad(sx1, sy1);
  const [p2x, p2y] = pad(sx2, sy2);

  const a = (sx0 * (v1 - v2) - v0 * (sx1 - sx2) + (sx1 * v2 - v1 * sx2)) / denom;
  const b = (sy0 * (v1 - v2) - v0 * (sy1 - sy2) + (sy1 * v2 - v1 * sy2)) / denom;
  const c = (u0 * (sx1 - sx2) - sx0 * (u1 - u2) + (u1 * sx2 - sx1 * u2)) / denom;
  const d = (u0 * (sy1 - sy2) - sy0 * (u1 - u2) + (u1 * sy2 - sy1 * u2)) / denom;
  const e = (u0 * (v1 * sx2 - sx1 * v2) - v0 * (u1 * sx2 - sx1 * u2) + sx0 * (u1 * v2 - v1 * u2)) / denom;
  const f = (u0 * (v1 * sy2 - sy1 * v2) - v0 * (u1 * sy2 - sy1 * u2) + sy0 * (u1 * v2 - v1 * u2)) / denom;

  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d) || !Number.isFinite(e) || !Number.isFinite(f)) {
    return;
  }

  if (img.width <= 0 || img.height <= 0) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p0x, p0y);
  ctx.lineTo(p1x, p1y);
  ctx.lineTo(p2x, p2y);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  try {
    ctx.drawImage(img, 0, 0);
  } catch {
    // ignore transient WebKit drawImage error
  }
  ctx.restore();
}

export function drawProjectedLayer3DMesh(
  ctx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  wt: WorldTransform,
  compW: number,
  compH: number,
  cam3d: Camera3DState,
  scaleFactor = 1,
  subdiv = 8
): void {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  if (sw <= 0 || sh <= 0) return;

  // Fast exact path when planar to camera (only Z depth scaling, pan/zoom/Z-roll)
  const isPlanarToCamera =
    Math.abs(wt.rotateXDeg) < 0.05 &&
    Math.abs(wt.rotateYDeg) < 0.05 &&
    Math.abs(cam3d.rotX) < 0.05 &&
    Math.abs(cam3d.rotY) < 0.05 &&
    Math.abs(cam3d.rotZ) < 0.05;

  if (isPlanarToCamera) {
    const pOrigin = projectWorldPoint3D({ x: wt.x, y: wt.y, z: wt.z }, compW, compH, cam3d, scaleFactor);
    if (!pOrigin.visible) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(pOrigin.sx, pOrigin.sy);
    ctx.rotate((wt.rotationDeg * Math.PI) / 180);
    ctx.scale(wt.scaleX * pOrigin.scale, wt.scaleY * pOrigin.scale);
    ctx.translate(-wt.anchorX * scaleFactor, -wt.anchorY * scaleFactor);
    try {
      ctx.drawImage(srcCanvas, -sw / 2, -sh / 2, sw, sh);
    } catch {
      // ignore transient WebKit drawImage error
    }
    ctx.restore();
    return;
  }

  const gridN = Math.max(2, Math.min(16, Math.round(subdiv)));
  const cols = gridN + 1;
  const projected: ProjectedPoint3D[] = new Array(cols * cols);

  for (let iy = 0; iy < cols; iy++) {
    const v = iy / gridN;
    const ly = (v - 0.5) * compH - wt.anchorY;
    for (let ix = 0; ix < cols; ix++) {
      const u = ix / gridN;
      const lx = (u - 0.5) * compW - wt.anchorX;
      const worldPt = localToWorldPoint3D({ x: lx, y: ly, z: -wt.anchorZ }, wt);
      projected[iy * cols + ix] = projectWorldPoint3D(worldPt, compW, compH, cam3d, scaleFactor);
    }
  }

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let iy = 0; iy < gridN; iy++) {
    const v0 = (iy / gridN) * sh;
    const v1 = ((iy + 1) / gridN) * sh;
    for (let ix = 0; ix < gridN; ix++) {
      const u0 = (ix / gridN) * sw;
      const u1 = ((ix + 1) / gridN) * sw;

      const p00 = projected[iy * cols + ix];
      const p10 = projected[iy * cols + (ix + 1)];
      const p01 = projected[(iy + 1) * cols + ix];
      const p11 = projected[(iy + 1) * cols + (ix + 1)];

      if (!p00.visible || !p10.visible || !p01.visible || !p11.visible) continue;

      drawTexturedTriangle(
        ctx,
        srcCanvas,
        p00.sx,
        p00.sy,
        p10.sx,
        p10.sy,
        p11.sx,
        p11.sy,
        u0,
        v0,
        u1,
        v0,
        u1,
        v1
      );
      drawTexturedTriangle(
        ctx,
        srcCanvas,
        p00.sx,
        p00.sy,
        p11.sx,
        p11.sy,
        p01.sx,
        p01.sy,
        u0,
        v0,
        u1,
        v1,
        u0,
        v1
      );
    }
  }
  ctx.restore();
}
