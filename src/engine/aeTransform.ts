import type { Keyframe, Layer } from '../types/editor';

export interface ScrubValueOptions {
  step?: number;
  min?: number;
  max?: number;
  sensitivity?: number; // units per pixel
  shiftKey?: boolean;
  altKey?: boolean;
}

export function computeScrubbedValue(
  startValue: number,
  deltaPx: number,
  options: ScrubValueOptions = {}
): number {
  const {
    step = 1,
    min = -Infinity,
    max = Infinity,
    sensitivity = step < 1 ? step * 0.4 : Math.max(0.5, step),
    shiftKey = false,
    altKey = false,
  } = options;

  let multiplier = 1;
  if (shiftKey) multiplier *= 10;
  if (altKey) multiplier *= 0.1;

  const raw = startValue + deltaPx * sensitivity * multiplier;
  const clamped = Math.max(min, Math.min(max, raw));
  const decimals = step < 1 ? Math.min(4, Math.ceil(-Math.log10(step))) : 0;
  const snapped = Math.round(clamped / step) * step;
  return Number(snapped.toFixed(decimals));
}

export function computeWorkAreaBounds(
  currentStart: number,
  currentEnd: number,
  edge: 'start' | 'end',
  nextTime: number,
  duration: number,
  minSpan = 0.2
): { start: number; end: number } {
  const safeDuration = Math.max(minSpan, duration);
  const clampedEnd = Math.max(minSpan, Math.min(safeDuration, currentEnd));
  const clampedStart = Math.max(0, Math.min(clampedEnd - minSpan, currentStart));

  if (edge === 'start') {
    const start = Math.max(0, Math.min(clampedEnd - minSpan, nextTime));
    return { start: Number(start.toFixed(3)), end: Number(clampedEnd.toFixed(3)) };
  }
  const end = Math.max(clampedStart + minSpan, Math.min(safeDuration, nextTime));
  return { start: Number(clampedStart.toFixed(3)), end: Number(end.toFixed(3)) };
}

export interface TimelineSubrowDescriptor {
  id: string;
  kind: 'group' | 'property';
  label: string;
  propKeys: string[];
  primaryPropKey?: string;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  linkUniform?: boolean;
}

export function getExpandedLayerPropertyRows(layer: Layer): TimelineSubrowDescriptor[] {
  const rows: TimelineSubrowDescriptor[] = [
    {
      id: `${layer.id}:grp:transform`,
      kind: 'group',
      label: 'Transform',
      propKeys: [],
    },
    {
      id: `${layer.id}:prop:anchor`,
      kind: 'property',
      label: 'Anchor Point',
      propKeys: layer.is3D ? ['anchorX', 'anchorY', 'anchorZ'] : ['anchorX', 'anchorY'],
      primaryPropKey: 'anchorX',
      unit: '',
      step: 1,
    },
    {
      id: `${layer.id}:prop:position`,
      kind: 'property',
      label: 'Position',
      propKeys: layer.is3D ? ['posX', 'posY', 'posZ'] : ['posX', 'posY'],
      primaryPropKey: 'posX',
      unit: '',
      step: 1,
    },
    {
      id: `${layer.id}:prop:scale`,
      kind: 'property',
      label: 'Scale',
      propKeys: ['scaleX', 'scaleY'],
      primaryPropKey: 'scaleX',
      unit: '%',
      step: 1,
      min: 0,
      max: 2000,
      linkUniform: true,
    },
    {
      id: `${layer.id}:prop:rotation`,
      kind: 'property',
      label: layer.is3D ? 'Orientation / Rot' : 'Rotation',
      propKeys: layer.is3D ? ['rotateX', 'rotateY', 'rotation'] : ['rotation'],
      primaryPropKey: 'rotation',
      unit: '°',
      step: 1,
    },
    {
      id: `${layer.id}:prop:opacity`,
      kind: 'property',
      label: 'Opacity',
      propKeys: ['opacity'],
      primaryPropKey: 'opacity',
      unit: '%',
      step: 1,
      min: 0,
      max: 100,
    },
  ];

  // Time Remap / Speed keyframes (e.g., Twixtor Velocity or Speed Ramp)
  const hasTimeKfs =
    layer.timeRemap?.enabled ||
    Boolean(layer.properties.speed?.keyframes?.length) ||
    Boolean(layer.properties.timeRemap?.keyframes?.length);
  if (hasTimeKfs) {
    rows.push({
      id: `${layer.id}:prop:speed`,
      kind: 'property',
      label: 'Time / Speed',
      propKeys: ['speed', 'timeRemap'],
      primaryPropKey: 'speed',
      unit: '%',
      step: 1,
    });
  }

  // Applied Effects (show animated params or primary param row)
  if (layer.effects.length > 0) {
    rows.push({
      id: `${layer.id}:grp:effects`,
      kind: 'group',
      label: `Effects (${layer.effects.length})`,
      propKeys: [],
    });
    for (const fx of layer.effects) {
      const fxPropKeys = Object.keys(layer.properties).filter((k) =>
        k.startsWith(`effect:${fx.id}:`)
      );
      const fallbackKeys = Object.keys(fx.params || {})
        .slice(0, 1)
        .map((pk) => `effect:${fx.id}:${pk}`);
      const keysToShow = fxPropKeys.length > 0 ? fxPropKeys : fallbackKeys;
      rows.push({
        id: `${layer.id}:fx:${fx.id}`,
        kind: 'property',
        label: fx.name,
        propKeys: keysToShow,
        primaryPropKey: keysToShow[0],
        unit: '',
        step: 1,
      });
    }
  }

  // Applied Masks
  if (layer.masks.length > 0) {
    rows.push({
      id: `${layer.id}:grp:masks`,
      kind: 'group',
      label: `Masks (${layer.masks.length})`,
      propKeys: [],
    });
    for (const msk of layer.masks) {
      rows.push({
        id: `${layer.id}:msk:${msk.id}`,
        kind: 'property',
        label: msk.name,
        propKeys: [
          `mask:${msk.id}:feather`,
          `mask:${msk.id}:expansion`,
          `mask:${msk.id}:opacity`,
        ],
        primaryPropKey: `mask:${msk.id}:feather`,
        unit: 'px',
        step: 1,
      });
    }
  }

  return rows;
}

export function collectRowKeyframes(
  layer: Layer,
  propKeys: string[]
): Array<{ propKey: string; kf: Keyframe }> {
  const out: Array<{ propKey: string; kf: Keyframe }> = [];
  for (const propKey of propKeys) {
    const prop = layer.properties[propKey];
    if (!prop?.keyframes?.length) continue;
    for (const kf of prop.keyframes) {
      out.push({ propKey, kf });
    }
  }
  return out;
}

export interface AeTimelineTick {
  time: number;
  frame: number;
  major: boolean;
  label: string;
}

export function getAeTimelineTicks(
  duration: number,
  fps: number,
  pixelsPerSec: number
): AeTimelineTick[] {
  const safeFps = Math.max(1, Math.round(fps));
  const safeDur = Math.max(1, duration);

  // Pick a minor frame step that divides safeFps cleanly when possible so 1s ticks always hit major lines
  let minorFrames = safeFps;
  let majorMultiple = 1;

  if (pixelsPerSec < 28) {
    minorFrames = safeFps;
    majorMultiple = 5;
  } else if (pixelsPerSec < 48) {
    minorFrames = safeFps % 2 === 0 ? safeFps / 2 : safeFps;
    majorMultiple = safeFps % 2 === 0 ? 2 : 1;
  } else if (pixelsPerSec < 110) {
    minorFrames = safeFps % 2 === 0 ? safeFps / 2 : safeFps;
    majorMultiple = safeFps % 2 === 0 ? 2 : 1;
  } else {
    const divisor = safeFps % 6 === 0 ? 6 : safeFps % 5 === 0 ? 5 : safeFps % 4 === 0 ? 4 : 2;
    minorFrames = Math.max(1, Math.floor(safeFps / divisor));
    majorMultiple = divisor;
  }

  const majorPeriodFrames = minorFrames * majorMultiple;
  const totalFrames = Math.ceil(safeDur * safeFps);
  const ticks: AeTimelineTick[] = [];
  for (let f = 0; f <= totalFrames; f += minorFrames) {
    const t = f / safeFps;
    const isMajor = f % majorPeriodFrames === 0;
    const wholeSec = Math.floor(f / safeFps);
    const remFrames = f % safeFps;
    const label =
      remFrames === 0
        ? wholeSec === 0
          ? '0s'
          : `${wholeSec}s`
        : `${wholeSec > 0 ? `${wholeSec}:` : ''}${String(remFrames).padStart(2, '0')}f`;
    ticks.push({
      time: t,
      frame: f,
      major: isMajor,
      label,
    });
  }
  return ticks;
}
