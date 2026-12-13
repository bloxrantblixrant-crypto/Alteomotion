import type { Composition, Layer } from '../types/editor';
import { evaluateAnimatedProperty } from './keyframes';
import { evaluateLayerWorldTransform, isLayerActiveAtTime } from './timeline';

export interface TapPoint {
  x: number;
  y: number;
  timeMs: number;
}

/**
 * Pure helper to detect whether two sequential pointer taps constitute a double-tap.
 */
export function isDoubleTapGesture(
  prevTap: TapPoint | null,
  nextTap: TapPoint,
  maxIntervalMs = 360,
  maxDistancePx = 24
): boolean {
  if (!prevTap) return false;
  const dt = nextTap.timeMs - prevTap.timeMs;
  if (dt < 0 || dt > maxIntervalMs) return false;
  const dist = Math.hypot(nextTap.x - prevTap.x, nextTap.y - prevTap.y);
  return dist <= maxDistancePx;
}

/**
 * Maps screen-space composition coordinates (0..comp.width, 0..comp.height)
 * through the inverse composition camera transform into world coordinates.
 */
export function screenCompToWorldComp(
  comp: Composition,
  time: number,
  screenCompX: number,
  screenCompY: number
): { worldX: number; worldY: number } {
  const camX = evaluateAnimatedProperty(comp.camera.x, time);
  const camY = evaluateAnimatedProperty(comp.camera.y, time);
  const camZoom = Math.max(10, evaluateAnimatedProperty(comp.camera.zoom, time)) / 100;

  return {
    worldX: (screenCompX - comp.width / 2) / camZoom + comp.width / 2 + camX,
    worldY: (screenCompY - comp.height / 2) / camZoom + comp.height / 2 + camY,
  };
}

/**
 * Maps world composition coordinates through the active composition camera transform
 * into clamped viewport percentage coordinates (0..100) for floating overlays.
 */
export function worldCompToScreenPct(
  comp: Composition,
  time: number,
  worldX: number,
  worldY: number
): { xPct: number; yPct: number } {
  const camX = evaluateAnimatedProperty(comp.camera.x, time);
  const camY = evaluateAnimatedProperty(comp.camera.y, time);
  const camZoom = Math.max(10, evaluateAnimatedProperty(comp.camera.zoom, time)) / 100;

  const screenX = (worldX - comp.width / 2 - camX) * camZoom + comp.width / 2;
  const screenY = (worldY - comp.height / 2 - camY) * camZoom + comp.height / 2;

  const rawXPct = (screenX / Math.max(1, comp.width)) * 100;
  const rawYPct = (screenY / Math.max(1, comp.height)) * 100;

  return {
    xPct: Math.max(14, Math.min(86, rawXPct)),
    yPct: Math.max(14, Math.min(84, rawYPct)),
  };
}

export function estimateTextLocalBounds(
  layer: Layer,
  time: number
): { halfW: number; halfH: number } {
  const text = layer.text;
  if (!text) return { halfW: 60, halfH: 30 };

  const fontSize = Math.max(12, text.fontSize);
  const tracking = evaluateAnimatedProperty(layer.properties.tracking, time);
  const lines = (text.content || ' ').split('\n');
  const maxChars = Math.max(1, ...lines.map((ln) => ln.length));

  const charAdv = fontSize * 0.62 + Math.max(0, tracking);
  const contentW = Math.max(fontSize * 2.2, maxChars * charAdv);
  const lineH = fontSize * Math.max(0.8, text.lineHeight || 1.1);
  const contentH = Math.max(fontSize * 1.35, lines.length * lineH);

  // Generous touch-friendly padding around glyphs
  const padX = Math.max(36, fontSize * 0.45);
  const padY = Math.max(32, fontSize * 0.45);

  return {
    halfW: contentW / 2 + padX,
    halfH: contentH / 2 + padY,
  };
}

/**
 * Finds the topmost visible, unlocked text layer under (screenCompX, screenCompY) at `time`.
 * Composition layers are stored top-to-bottom (`layers[0]` is frontmost).
 */
export function findHitTextLayerAtCompPoint(
  comp: Composition,
  time: number,
  screenCompX: number,
  screenCompY: number
): Layer | null {
  const anySolo = comp.layers.some((l) => l.solo && l.visible);
  const precompChildIds = new Set<string>();
  for (const l of comp.layers) {
    if (l.type === 'precomp' && l.visible && l.precompLayerIds?.length) {
      l.precompLayerIds.forEach((cid) => precompChildIds.add(cid));
    }
  }

  const { worldX, worldY } = screenCompToWorldComp(comp, time, screenCompX, screenCompY);

  for (const layer of comp.layers) {
    if (layer.type !== 'text' || !layer.text) continue;
    if (!layer.visible || layer.locked) continue;
    if (precompChildIds.has(layer.id)) continue;
    if (anySolo && !layer.solo) continue;
    if (!isLayerActiveAtTime(layer, time)) continue;

    const wt = evaluateLayerWorldTransform(layer, comp.layers, time);
    if (wt.opacity <= 0.01) continue;

    const dx = worldX - wt.x;
    const dy = worldY - wt.y;
    const rad = (-wt.rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;

    const sx = Math.abs(wt.scaleX) < 0.05 ? 0.05 : wt.scaleX;
    const sy = Math.abs(wt.scaleY) < 0.05 ? 0.05 : wt.scaleY;

    const localX = rx / sx + wt.anchorX;
    const localY = ry / sy + wt.anchorY;

    const bounds = estimateTextLocalBounds(layer, time);
    if (Math.abs(localX) <= bounds.halfW && Math.abs(localY) <= bounds.halfH) {
      return layer;
    }
  }

  return null;
}

/**
 * Computes the screen-space percentage anchor where an inline editor for `layer`
 * should be displayed over the composition canvas.
 */
export function getTextLayerScreenAnchorPct(
  comp: Composition,
  layer: Layer,
  time: number
): { xPct: number; yPct: number } {
  const wt = evaluateLayerWorldTransform(layer, comp.layers, time);
  return worldCompToScreenPct(comp, time, wt.x, wt.y);
}
