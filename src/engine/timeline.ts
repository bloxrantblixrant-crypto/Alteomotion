import type {
  AnimatedProperty,
  Composition,
  Layer,
  LayerType,
} from '../types/editor';
import { evaluateAnimatedProperty, sortKeyframes } from './keyframes';
import { rotateVec3XYZ } from './transform3d';

export interface WorldTransform {
  x: number;
  y: number;
  z: number;
  scaleX: number; // 1 = 100%
  scaleY: number;
  rotationDeg: number;
  rotateXDeg: number;
  rotateYDeg: number;
  opacity: number; // 0..1
  anchorX: number;
  anchorY: number;
  anchorZ: number;
}

export function createAnimatedProp(value: number): AnimatedProperty {
  return { value, keyframes: [] };
}

export const LAYER_COLOR_TAGS: Record<LayerType, string> = {
  video: '#3b82f6',
  image: '#06b6d4',
  text: '#ef4444',
  shape: '#a3e635',
  audio: '#10b981',
  solid: '#8b5cf6',
  adjustment: '#f59e0b',
  precomp: '#ec4899',
  null: '#94a3b8',
};

export function createDefaultLayer(
  type: LayerType,
  compWidth: number,
  compHeight: number,
  compDuration: number,
  overrides: Partial<Layer> = {}
): Layer {
  const id = `lyr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cx = compWidth / 2;
  const cy = compHeight / 2;

  const baseProperties: Record<string, AnimatedProperty> = {
    posX: createAnimatedProp(cx),
    posY: createAnimatedProp(cy),
    posZ: createAnimatedProp(0),
    scaleX: createAnimatedProp(100),
    scaleY: createAnimatedProp(100),
    rotation: createAnimatedProp(0),
    rotateX: createAnimatedProp(0),
    rotateY: createAnimatedProp(0),
    opacity: createAnimatedProp(100),
    anchorX: createAnimatedProp(0),
    anchorY: createAnimatedProp(0),
    anchorZ: createAnimatedProp(0),
    blur: createAnimatedProp(0),
    glow: createAnimatedProp(0),
    tracking: createAnimatedProp(0),
    textReveal: createAnimatedProp(100),
    volume: createAnimatedProp(100),
    speed: createAnimatedProp(1),
    timeRemap: createAnimatedProp(0),
  };

  const defaultNames: Record<LayerType, string> = {
    video: 'Video Clip',
    image: 'Image Layer',
    text: 'Title Text',
    shape: 'Shape Layer',
    audio: 'Audio Track',
    solid: 'Solid Matte',
    adjustment: 'Adjustment Layer',
    precomp: 'Pre-comp 01',
    null: 'Null Controller',
  };

  const base: Layer = {
    id,
    name: defaultNames[type],
    type,
    colorTag: LAYER_COLOR_TAGS[type],
    visible: true,
    locked: false,
    solo: false,
    parentId: null,
    groupId: null,
    inPoint: 0,
    outPoint: compDuration,
    startTime: 0,
    blendMode: 'normal',
    opacity: 100,
    uniformScale: true,
    motionBlur: false,
    solidColor: type === 'solid' ? '#1e3a5f' : undefined,
    properties: baseProperties,
    effects: [],
    masks: [],
    timeRemap: {
      enabled: false,
      speed: 1,
      reverse: false,
      freezeFrameTime: null,
      frameBlending: false,
      rampPreset: 'constant',
    },
    audio: {
      volume: 100,
      fadeIn: 0,
      fadeOut: 0,
      muted: false,
      solo: false,
    },
    ...overrides,
  };

  if (type === 'text' && !base.text) {
    base.text = {
      content: 'ALTEO MOTION',
      fontFamily: 'Outfit',
      fontSize: Math.round(Math.min(compWidth, compHeight) * 0.085),
      fontWeight: 700,
      lineHeight: 1.1,
      align: 'center',
      fillType: 'solid',
      color: '#ffffff',
      gradientStart: '#38bdf8',
      gradientEnd: '#a3e635',
      gradientAngle: 90,
      strokeWidth: 0,
      strokeColor: '#000000',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 6,
      shadowColor: 'rgba(0,0,0,0.55)',
      glowIntensity: 0,
      glowColor: '#38bdf8',
      preset: 'none',
    };
  }

  if (type === 'shape' && !base.shape) {
    const size = Math.round(Math.min(compWidth, compHeight) * 0.28);
    base.shape = {
      primitive: 'rectangle',
      width: size,
      height: size,
      cornerRadius: 20,
      points: 5,
      innerRadiusRatio: 0.45,
      customPath: [
        { x: -0.4, y: -0.4 },
        { x: 0.4, y: -0.2 },
        { x: 0.3, y: 0.4 },
        { x: -0.35, y: 0.3 },
      ],
      fillType: 'gradient',
      fillColor: '#3b82f6',
      gradientStart: '#3b82f6',
      gradientEnd: '#22d3ee',
      strokeWidth: 3,
      strokeColor: '#e2e8f0',
      trimStart: 0,
      trimEnd: 100,
      repeaterCount: 1,
      repeaterOffsetX: 48,
      repeaterOffsetY: 0,
      repeaterRotation: 15,
      repeaterScale: 92,
    };
  }

  return base;
}

export function wouldCreateParentCycle(
  layerId: string,
  candidateParentId: string | null,
  allLayers: Layer[]
): boolean {
  if (!candidateParentId) return false;
  if (candidateParentId === layerId) return true;
  const visited = new Set<string>([layerId]);
  let cur: string | null = candidateParentId;
  while (cur) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    const found = allLayers.find((l) => l.id === cur);
    cur = found?.parentId || null;
  }
  return false;
}

/**
 * Assigns or clears a layer's parentId safely (cycle-checked) and snapshots the parent's bind origin
 * so existing offsets are preserved and subsequent parent moves/animations translate the child.
 */
export function assignLayerParent(
  layers: Layer[],
  layerId: string,
  parentId: string | null,
  atTime = 0
): Layer[] {
  if (parentId && wouldCreateParentCycle(layerId, parentId, layers)) {
    return layers;
  }
  const parent = parentId ? layers.find((l) => l.id === parentId) : undefined;
  const bindPos = parent
    ? {
        x:
          parent.properties.posX.keyframes.length > 0
            ? parent.properties.posX.value
            : evaluateAnimatedProperty(parent.properties.posX, atTime),
        y:
          parent.properties.posY.keyframes.length > 0
            ? parent.properties.posY.value
            : evaluateAnimatedProperty(parent.properties.posY, atTime),
        z:
          parent.properties.posZ && parent.properties.posZ.keyframes.length > 0
            ? parent.properties.posZ.value
            : parent.properties.posZ
            ? evaluateAnimatedProperty(parent.properties.posZ, atTime)
            : 0,
      }
    : undefined;

  return layers.map((l) => {
    if (l.id !== layerId) return l;
    return {
      ...l,
      parentId: parent ? parent.id : null,
      parentBindPos: bindPos,
    };
  });
}

/**
 * Evaluates full parented world transform recursively (cycle-safe, supporting 3D hierarchy).
 */
export function evaluateLayerWorldTransform(
  layer: Layer,
  allLayers: Layer[],
  time: number,
  visited = new Set<string>()
): WorldTransform {
  const localX = evaluateAnimatedProperty(layer.properties.posX, time);
  const localY = evaluateAnimatedProperty(layer.properties.posY, time);
  const localZ = layer.properties.posZ ? evaluateAnimatedProperty(layer.properties.posZ, time) : 0;
  const localScaleX = evaluateAnimatedProperty(layer.properties.scaleX, time) / 100;
  const localScaleY = evaluateAnimatedProperty(layer.properties.scaleY, time) / 100;
  const localRot = evaluateAnimatedProperty(layer.properties.rotation, time);
  const localRotX = evaluateAnimatedProperty(layer.properties.rotateX, time);
  const localRotY = evaluateAnimatedProperty(layer.properties.rotateY, time);
  const propOpacity = Math.max(0, Math.min(1, evaluateAnimatedProperty(layer.properties.opacity, time) / 100));
  const layerFade =
    layer.opacity !== undefined ? Math.max(0, Math.min(1, layer.opacity / 100)) : 1;
  const localOpacity = propOpacity * layerFade;
  const anchorX = evaluateAnimatedProperty(layer.properties.anchorX, time);
  const anchorY = evaluateAnimatedProperty(layer.properties.anchorY, time);
  const anchorZ = layer.properties.anchorZ ? evaluateAnimatedProperty(layer.properties.anchorZ, time) : 0;

  if (!layer.parentId || visited.has(layer.parentId)) {
    return {
      x: localX,
      y: localY,
      z: localZ,
      scaleX: localScaleX,
      scaleY: localScaleY,
      rotationDeg: localRot,
      rotateXDeg: localRotX,
      rotateYDeg: localRotY,
      opacity: localOpacity,
      anchorX,
      anchorY,
      anchorZ,
    };
  }

  const parent = allLayers.find((l) => l.id === layer.parentId);
  if (!parent) {
    return {
      x: localX,
      y: localY,
      z: localZ,
      scaleX: localScaleX,
      scaleY: localScaleY,
      rotationDeg: localRot,
      rotateXDeg: localRotX,
      rotateYDeg: localRotY,
      opacity: localOpacity,
      anchorX,
      anchorY,
      anchorZ,
    };
  }

  visited.add(layer.id);
  const pw = evaluateLayerWorldTransform(parent, allLayers, time, visited);

  // Use bind-time reference origin (or parent rest origin) so any parent motion/keyframes move the child
  const refX = layer.parentBindPos ? layer.parentBindPos.x : parent.properties.posX.value;
  const refY = layer.parentBindPos ? layer.parentBindPos.y : parent.properties.posY.value;
  const refZ = layer.parentBindPos?.z ?? parent.properties.posZ?.value ?? 0;
  const avgParentScale = (Math.abs(pw.scaleX) + Math.abs(pw.scaleY)) * 0.5;
  const dx = (localX - refX) * pw.scaleX;
  const dy = (localY - refY) * pw.scaleY;
  const dz = (localZ - refZ) * avgParentScale;

  const rotatedOffset = rotateVec3XYZ(dx, dy, dz, pw.rotateXDeg, pw.rotateYDeg, pw.rotationDeg);

  return {
    x: pw.x + rotatedOffset.x,
    y: pw.y + rotatedOffset.y,
    z: pw.z + rotatedOffset.z,
    scaleX: pw.scaleX * localScaleX,
    scaleY: pw.scaleY * localScaleY,
    rotationDeg: pw.rotationDeg + localRot,
    rotateXDeg: pw.rotateXDeg + localRotX,
    rotateYDeg: pw.rotateYDeg + localRotY,
    opacity: pw.opacity * localOpacity,
    anchorX,
    anchorY,
    anchorZ,
  };
}

/**
 * Converts a screen/composition drag delta into a child's local delta when parented to a scaled/rotated parent.
 */
export function worldDeltaToLocalDelta(
  layer: Layer,
  allLayers: Layer[],
  time: number,
  dxWorld: number,
  dyWorld: number
): { dx: number; dy: number } {
  if (!layer.parentId) return { dx: dxWorld, dy: dyWorld };
  const parent = allLayers.find((l) => l.id === layer.parentId);
  if (!parent) return { dx: dxWorld, dy: dyWorld };
  const pw = evaluateLayerWorldTransform(parent, allLayers, time, new Set([layer.id]));
  const rad = (-pw.rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = dxWorld * cos - dyWorld * sin;
  const ry = dxWorld * sin + dyWorld * cos;
  const sx = Math.abs(pw.scaleX) < 0.01 ? 0.01 : pw.scaleX;
  const sy = Math.abs(pw.scaleY) < 0.01 ? 0.01 : pw.scaleY;
  return { dx: rx / sx, dy: ry / sy };
}

export function isLayerActiveAtTime(layer: Layer, time: number): boolean {
  if (!layer.visible) return false;
  return time >= layer.inPoint - 1e-4 && time <= layer.outPoint + 1e-4;
}

export function splitLayerAtTime(layers: Layer[], layerId: string, splitTime: number): Layer[] {
  const idx = layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return layers;
  const target = layers[idx];
  if (splitTime <= target.inPoint + 0.05 || splitTime >= target.outPoint - 0.05) {
    return layers;
  }

  const cloneProperties: Record<string, AnimatedProperty> = {};
  for (const [k, prop] of Object.entries(target.properties)) {
    cloneProperties[k] = {
      value: prop.value,
      keyframes: sortKeyframes(
        prop.keyframes.map((kf) => ({
          ...kf,
          id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          bezier: [...kf.bezier],
        }))
      ),
    };
  }

  const leftLayer: Layer = {
    ...target,
    outPoint: Number(splitTime.toFixed(4)),
  };

  const rightLayer: Layer = {
    ...target,
    id: `lyr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: `${target.name} [B]`,
    inPoint: Number(splitTime.toFixed(4)),
    properties: cloneProperties,
    effects: target.effects.map((e) => ({ ...e, id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, params: { ...e.params } })),
    masks: target.masks.map((m) => ({ ...m, id: `msk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, vertices: m.vertices.map((v) => ({ ...v })) })),
  };

  const next = [...layers];
  next.splice(idx, 1, rightLayer, leftLayer);
  return next;
}

export function duplicateLayer(layers: Layer[], layerId: string): { layers: Layer[]; newLayerId: string | null } {
  const idx = layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return { layers, newLayerId: null };
  const target = layers[idx];
  const newId = `lyr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const clonedProps: Record<string, AnimatedProperty> = {};
  for (const [k, prop] of Object.entries(target.properties)) {
    clonedProps[k] = {
      value: prop.value,
      keyframes: prop.keyframes.map((kf) => ({
        ...kf,
        id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        bezier: [...kf.bezier],
      })),
    };
  }

  const copy: Layer = {
    ...target,
    id: newId,
    name: `${target.name} Copy`,
    properties: clonedProps,
    effects: target.effects.map((e) => ({ ...e, id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, params: { ...e.params } })),
    masks: target.masks.map((m) => ({
      ...m,
      id: `msk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      vertices: m.vertices.map((v) => ({ ...v })),
      keyframes: m.keyframes.map((mk) => ({ ...mk, vertices: mk.vertices.map((v) => ({ ...v })) })),
    })),
    text: target.text ? { ...target.text } : undefined,
    shape: target.shape ? { ...target.shape, customPath: target.shape.customPath.map((v) => ({ ...v })) } : undefined,
    timeRemap: { ...target.timeRemap },
    audio: { ...target.audio },
  };

  const next = [...layers];
  next.splice(idx, 0, copy);
  return { layers: next, newLayerId: newId };
}

export function reorderLayer(layers: Layer[], layerId: string, direction: 'up' | 'down'): Layer[] {
  const idx = layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return layers;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= layers.length) return layers;
  const next = [...layers];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

export function moveLayerToIndex(layers: Layer[], layerId: string, targetIndex: number): Layer[] {
  const fromIdx = layers.findIndex((l) => l.id === layerId);
  if (fromIdx < 0) return layers;
  const clampedTarget = Math.max(0, Math.min(layers.length - 1, Math.round(targetIndex)));
  if (fromIdx === clampedTarget) return layers;
  const next = [...layers];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(clampedTarget, 0, moved);
  return next;
}

export function moveLayerClip(
  layer: Layer,
  deltaSeconds: number,
  compDuration: number
): Layer {
  const length = Math.max(0.1, layer.outPoint - layer.inPoint);
  const maxIn = Math.max(0, compDuration - length);
  const clampedIn = Math.max(0, Math.min(maxIn, layer.inPoint + deltaSeconds));
  const clampedOut = Math.min(compDuration, clampedIn + length);
  const actualDelta = clampedIn - layer.inPoint;
  return {
    ...layer,
    inPoint: Number(clampedIn.toFixed(4)),
    outPoint: Number(clampedOut.toFixed(4)),
    startTime: Number((layer.startTime + actualDelta).toFixed(4)),
  };
}

export function trimLayerClip(
  layer: Layer,
  edge: 'in' | 'out',
  newTime: number,
  compDuration: number
): Layer {
  if (edge === 'in') {
    const clamped = Math.max(0, Math.min(layer.outPoint - 0.1, newTime));
    return { ...layer, inPoint: Number(clamped.toFixed(4)) };
  }
  const clamped = Math.min(compDuration, Math.max(layer.inPoint + 0.1, newTime));
  return { ...layer, outPoint: Number(clamped.toFixed(4)) };
}

export function groupLayersIntoPrecomp(
  comp: Composition,
  selectedLayerIds: string[],
  precompName = 'Pre-comp 01'
): Composition {
  if (selectedLayerIds.length === 0) return comp;
  const groupId = `grp_${Date.now()}`;
  const targets = comp.layers.filter((l) => selectedLayerIds.includes(l.id));
  if (targets.length === 0) return comp;

  const minIn = Math.min(...targets.map((l) => l.inPoint));
  const maxOut = Math.max(...targets.map((l) => l.outPoint));

  const precomp = createDefaultLayer('precomp', comp.width, comp.height, comp.duration, {
    name: precompName,
    inPoint: minIn,
    outPoint: maxOut,
    precompLayerIds: targets.map((l) => l.id),
    groupId,
  });

  const remainingLayers = comp.layers.filter((l) => !selectedLayerIds.includes(l.id));

  return {
    ...comp,
    layers: [precomp, ...remainingLayers],
  };
}

/**
 * Fits composition.duration to the end of active clips/layers so edits end cleanly
 * where the video or rightmost layer ends (avoiding trailing blank/black frames).
 */
export function fitCompositionDurationToLayers(
  comp: Composition,
  options: { minDuration?: number; trimFullSpanSolids?: boolean } = {}
): Composition {
  const minDuration = options.minDuration ?? 0.5;
  if (comp.layers.length === 0) return comp;

  const contentLayers = comp.layers.filter(
    (l) => l.type !== 'solid' && (l.type !== 'adjustment' || l.inPoint > 0)
  );
  const pool =
    options.trimFullSpanSolids && contentLayers.length > 0 ? contentLayers : comp.layers;
  const maxOut = Math.max(minDuration, ...pool.map((l) => l.outPoint));
  const nextDuration = Number(maxOut.toFixed(4));

  const nextLayers = comp.layers.map((l) => {
    if (options.trimFullSpanSolids) {
      if (l.type === 'solid' && l.inPoint === 0) {
        return {
          ...l,
          outPoint: nextDuration,
        };
      }
      if (
        l.type === 'adjustment' &&
        l.inPoint === 0 &&
        (l.outPoint >= comp.duration - 0.15 || l.outPoint > nextDuration)
      ) {
        return {
          ...l,
          outPoint: nextDuration,
        };
      }
      if (l.type === 'solid' && l.outPoint > nextDuration) {
        return {
          ...l,
          outPoint: Math.max(Number((l.inPoint + 0.1).toFixed(4)), nextDuration),
        };
      }
    }
    return l.outPoint > nextDuration
      ? { ...l, outPoint: Math.max(Number((l.inPoint + 0.1).toFixed(4)), nextDuration) }
      : l;
  });

  const nextBeats = comp.beatMarkers
    ? comp.beatMarkers.filter((b) => b.time <= nextDuration + 1e-4)
    : comp.beatMarkers;

  return {
    ...comp,
    duration: nextDuration,
    layers: nextLayers,
    beatMarkers: nextBeats,
  };
}

/**
 * Cuts/trims the target layer's outPoint at cutTime and shrinks the composition
 * duration if the edit now ends earlier.
 */
export function cutLayerEndAndFitEdit(
  comp: Composition,
  layerId: string,
  cutTime: number
): Composition {
  const target = comp.layers.find((l) => l.id === layerId);
  if (!target) return comp;
  const clampedOut = Number(
    Math.max(target.inPoint + 0.1, Math.min(comp.duration, cutTime)).toFixed(4)
  );
  const updatedLayers = comp.layers.map((l) =>
    l.id === layerId ? { ...l, outPoint: clampedOut } : l
  );
  return fitCompositionDurationToLayers(
    { ...comp, layers: updatedLayers },
    { minDuration: 0.5, trimFullSpanSolids: true }
  );
}
