import type {
  AnimatedProperty,
  BezierHandles,
  InterpolationType,
  Keyframe,
  Layer,
  LayerMask,
  MaskVertex,
  TimeRemapSettings,
} from '../types/editor';

export const INTERPOLATION_PRESETS: Record<
  InterpolationType,
  { label: string; bezier: BezierHandles }
> = {
  linear: { label: 'Linear', bezier: [0, 0, 1, 1] },
  hold: { label: 'Hold', bezier: [0, 0, 0, 0] },
  easyEase: { label: 'Easy Ease', bezier: [0.42, 0, 0.58, 1] },
  easeIn: { label: 'Ease In', bezier: [0.42, 0, 1, 1] },
  easeOut: { label: 'Ease Out', bezier: [0, 0, 0.58, 1] },
  bezier: { label: 'Custom Bezier', bezier: [0.25, 0.1, 0.25, 1] },
  overshoot: { label: 'Overshoot', bezier: [0.34, 1.56, 0.64, 1] },
  bounce: { label: 'Bounce', bezier: [0.2, 0.8, 0.2, 1] },
  elastic: { label: 'Elastic', bezier: [0.5, 1.5, 0.5, 1] },
};

function sampleCubicBezier(t: number, p1: number, p2: number): number {
  const u = 1 - t;
  return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
}

function sampleCubicBezierDerivative(t: number, p1: number, p2: number): number {
  const u = 1 - t;
  return 3 * u * u * p1 + 6 * u * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

/**
 * Solves x(s) = progress for parameter s in [0, 1], then evaluates y(s).
 * Supports overshoot/elastic y control points outside [0, 1].
 */
export function evaluateCubicBezier(progress: number, handles: BezierHandles): number {
  const [x1, y1, x2, y2] = handles;
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  if (x1 === y1 && x2 === y2) return progress;

  let s = progress;
  for (let i = 0; i < 8; i++) {
    const err = sampleCubicBezier(s, x1, x2) - progress;
    if (Math.abs(err) < 1e-5) break;
    const deriv = sampleCubicBezierDerivative(s, x1, x2);
    if (Math.abs(deriv) < 1e-6) break;
    s = Math.max(0, Math.min(1, s - err / deriv));
  }

  // Fallback bisection if Newton didn't converge cleanly
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const x = sampleCubicBezier(s, x1, x2);
    if (Math.abs(x - progress) < 1e-5) break;
    if (x < progress) lo = s;
    else hi = s;
    s = 0.5 * (lo + hi);
  }

  return sampleCubicBezier(s, y1, y2);
}

export function easeBounceOut(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) {
    return n1 * t * t;
  } else if (t < 2 / d1) {
    const adj = t - 1.5 / d1;
    return n1 * adj * adj + 0.75;
  } else if (t < 2.5 / d1) {
    const adj = t - 2.25 / d1;
    return n1 * adj * adj + 0.9375;
  } else {
    const adj = t - 2.625 / d1;
    return n1 * adj * adj + 0.984375;
  }
}

export function easeElasticOut(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
}

export function applyEasing(
  progress: number,
  type: InterpolationType,
  bezier: BezierHandles
): number {
  const t = Math.max(0, Math.min(1, progress));
  switch (type) {
    case 'hold':
      return t >= 1 ? 1 : 0;
    case 'linear':
      return t;
    case 'easyEase':
      return evaluateCubicBezier(t, bezier || INTERPOLATION_PRESETS.easyEase.bezier);
    case 'easeIn':
      return evaluateCubicBezier(t, bezier || INTERPOLATION_PRESETS.easeIn.bezier);
    case 'easeOut':
      return evaluateCubicBezier(t, bezier || INTERPOLATION_PRESETS.easeOut.bezier);
    case 'overshoot':
      return evaluateCubicBezier(t, bezier || INTERPOLATION_PRESETS.overshoot.bezier);
    case 'bezier':
      return evaluateCubicBezier(t, bezier);
    case 'bounce':
      return easeBounceOut(t);
    case 'elastic':
      return easeElasticOut(t);
    default:
      return t;
  }
}

export function sortKeyframes(keyframes: Keyframe[]): Keyframe[] {
  return [...keyframes].sort((a, b) => a.time - b.time);
}

export function evaluateAnimatedProperty(prop: AnimatedProperty | undefined, time: number): number {
  if (!prop) return 0;
  const kfs = prop.keyframes;
  if (!kfs || kfs.length === 0) return prop.value;

  const sorted = sortKeyframes(kfs);
  if (time <= sorted[0].time) return sorted[0].value;
  if (time >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (time >= k0.time && time <= k1.time) {
      const span = k1.time - k0.time;
      if (span <= 1e-6) return k1.value;
      const progress = (time - k0.time) / span;
      const eased = applyEasing(progress, k0.interpolation, k0.bezier);
      return k0.value + (k1.value - k0.value) * eased;
    }
  }
  return prop.value;
}

/**
 * Computes instantaneous speed (units/sec) at `time` for the Speed Graph.
 */
export function evaluatePropertySpeed(
  prop: AnimatedProperty | undefined,
  time: number,
  dt = 0.005
): number {
  if (!prop || prop.keyframes.length < 2) return 0;
  const v0 = evaluateAnimatedProperty(prop, Math.max(0, time - dt));
  const v1 = evaluateAnimatedProperty(prop, time + dt);
  return Math.abs(v1 - v0) / (2 * dt);
}

/**
 * Updates outgoing [cx1, cy1] or incoming [cx2, cy2] cubic Bezier handle from 0..100% influence & slope bias.
 */
export function setBezierInfluence(
  bezier: BezierHandles,
  side: 'out' | 'in',
  influencePct: number,
  curveLockFlat = true
): BezierHandles {
  const inf = Math.max(0.05, Math.min(0.95, influencePct / 100));
  const next: BezierHandles = [...bezier] as BezierHandles;
  if (side === 'out') {
    next[0] = Number(inf.toFixed(3));
    if (curveLockFlat) next[1] = 0;
  } else {
    next[2] = Number((1 - inf).toFixed(3));
    if (curveLockFlat) next[3] = 1;
  }
  return next;
}

export function upsertKeyframe(
  prop: AnimatedProperty,
  time: number,
  value: number,
  interpolation: InterpolationType = 'easyEase'
): AnimatedProperty {
  const existingIdx = prop.keyframes.findIndex((k) => Math.abs(k.time - time) < 0.008);
  const bezier = INTERPOLATION_PRESETS[interpolation].bezier;
  if (existingIdx >= 0) {
    const next = [...prop.keyframes];
    next[existingIdx] = {
      ...next[existingIdx],
      value,
      interpolation,
    };
    return { value, keyframes: sortKeyframes(next) };
  }
  const newKf: Keyframe = {
    id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    time: Number(time.toFixed(4)),
    value,
    interpolation,
    bezier: [...bezier] as BezierHandles,
  };
  return {
    value,
    keyframes: sortKeyframes([...prop.keyframes, newKf]),
  };
}

export function removeKeyframeById(prop: AnimatedProperty, keyframeId: string): AnimatedProperty {
  return {
    ...prop,
    keyframes: prop.keyframes.filter((k) => k.id !== keyframeId),
  };
}

export function duplicateKeyframesAtOffset(
  prop: AnimatedProperty,
  keyframeIds: string[],
  offsetSeconds: number
): AnimatedProperty {
  const targets = prop.keyframes.filter((k) => keyframeIds.includes(k.id));
  if (targets.length === 0) return prop;
  const copies: Keyframe[] = targets.map((k) => ({
    ...k,
    id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    time: Math.max(0, Number((k.time + offsetSeconds).toFixed(4))),
    bezier: [...k.bezier] as BezierHandles,
  }));
  return {
    ...prop,
    keyframes: sortKeyframes([...prop.keyframes, ...copies]),
  };
}

export function evaluateMaskVertices(mask: LayerMask, time: number): MaskVertex[] {
  if (!mask.keyframes || mask.keyframes.length === 0) return mask.vertices;
  const sorted = [...mask.keyframes].sort((a, b) => a.time - b.time);
  if (time <= sorted[0].time) return sorted[0].vertices;
  if (time >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].vertices;

  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (time >= k0.time && time <= k1.time) {
      const span = k1.time - k0.time;
      const t = span <= 1e-6 ? 1 : (time - k0.time) / span;
      const eased = applyEasing(t, 'easyEase', INTERPOLATION_PRESETS.easyEase.bezier);
      const count = Math.min(k0.vertices.length, k1.vertices.length);
      const out: MaskVertex[] = [];
      for (let v = 0; v < count; v++) {
        out.push({
          x: k0.vertices[v].x + (k1.vertices[v].x - k0.vertices[v].x) * eased,
          y: k0.vertices[v].y + (k1.vertices[v].y - k0.vertices[v].y) * eased,
        });
      }
      return out;
    }
  }
  return mask.vertices;
}

export type VelocityPresetId = 'velocity' | 'beatImpact' | 'freezeSnap' | 'pingPong' | 'reversePeak';

/**
 * Generates After Effects-style Bezier Time Remap keyframes (mapping compTime -> sourceTime sec)
 * so users can apply velocity curves in one tap and sculpt them in the Graph Editor.
 */
export function buildVelocityPresetKeyframes(
  preset: VelocityPresetId,
  inPoint: number,
  outPoint: number,
  sourceDuration: number
): Keyframe[] {
  const dur = Math.max(0.2, outPoint - inPoint);
  const srcDur = Math.max(0.2, sourceDuration);
  const makeKf = (
    suffix: string,
    fracT: number,
    fracV: number,
    interpolation: InterpolationType,
    bezier: BezierHandles
  ): Keyframe => ({
    id: `kf_tr_${suffix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    time: Number((inPoint + dur * fracT).toFixed(4)),
    value: Number((srcDur * fracV).toFixed(4)),
    interpolation,
    bezier,
  });

  if (preset === 'velocity') {
    return [
      makeKf('0', 0, 0, 'bezier', [0.14, 0.94, 0.32, 1]),
      makeKf('1', 0.28, 0.44, 'bezier', [0.25, 0.1, 0.25, 1]),
      makeKf('2', 0.72, 0.56, 'bezier', [0.68, 0, 0.86, 0.06]),
      makeKf('3', 1, 1, 'easyEase', [0.42, 0, 0.58, 1]),
    ];
  }
  if (preset === 'beatImpact') {
    return [
      makeKf('0', 0, 0, 'bezier', [0.62, 0, 0.88, 0.16]),
      makeKf('1', 0.42, 0.15, 'bezier', [0.12, 0.92, 0.22, 1]),
      makeKf('2', 0.65, 0.82, 'easyEase', [0.42, 0, 0.58, 1]),
      makeKf('3', 1, 1, 'easyEase', [0.42, 0, 0.58, 1]),
    ];
  }
  if (preset === 'freezeSnap') {
    return [
      makeKf('0', 0, 0, 'easeOut', [0, 0, 0.58, 1]),
      makeKf('1', 0.35, 0.48, 'hold', [0, 0, 0, 0]),
      makeKf('2', 0.65, 0.48, 'bezier', [0.72, 0, 0.88, 0.28]),
      makeKf('3', 1, 1, 'easyEase', [0.42, 0, 0.58, 1]),
    ];
  }
  if (preset === 'reversePeak') {
    // Smooth 3-keyframe AE Time Remap turnaround: 0 -> peak -> 0 with inward-pulled high-influence handles
    return [
      makeKf('0', 0, 0, 'bezier', [0.76, 0, 0.22, 1]),
      makeKf('1', 0.5, 0.88, 'bezier', [0.78, 0, 0.24, 1]),
      makeKf('2', 1, 0, 'easyEase', [0.42, 0, 0.58, 1]),
    ];
  }
  // pingPong with smooth Hermite turnaround segments
  return [
    makeKf('0', 0, 0, 'bezier', [0.45, 0, 0.55, 1]),
    makeKf('1', 0.42, 0.78, 'bezier', [0.45, 0, 0.55, 1]),
    makeKf('2', 0.68, 0.18, 'bezier', [0.45, 0, 0.55, 1]),
    makeKf('3', 1, 1, 'easyEase', [0.42, 0, 0.58, 1]),
  ];
}

/**
 * Proportionally fits Time Remapping templates from an .ffx preset onto a target clip [inPoint, outPoint]
 * while preserving the exact Bezier curve handles and interpolation modes of every keyframe.
 */
export function rescaleTimeRemapTemplates(
  templates: Array<{
    timeOffset: number;
    value: number;
    interpolation: InterpolationType;
    bezier: BezierHandles;
  }>,
  presetDuration: number,
  layerInPoint: number,
  layerOutPoint: number
): Keyframe[] {
  if (templates.length === 0) return [];
  const sorted = [...templates].sort((a, b) => a.timeOffset - b.timeOffset);
  const clipDur = Math.max(0.2, layerOutPoint - layerInPoint);
  const maxOffset = sorted[sorted.length - 1].timeOffset;
  const tplSpan = Math.max(0.05, maxOffset > 0.05 ? maxOffset : presetDuration);
  const maxVal = sorted.reduce((m, t) => Math.max(m, t.value), 0);
  const valueScale = maxVal > clipDur + 0.05 ? clipDur / maxVal : 1;

  return sorted.map((tpl, idx) => {
    const frac = tplSpan > 0 ? Math.max(0, Math.min(1, tpl.timeOffset / tplSpan)) : idx / Math.max(1, sorted.length - 1);
    const time = Number((layerInPoint + clipDur * frac).toFixed(4));
    return {
      id: `kf_ffx_tr_${idx}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      time,
      value: Math.max(0, Number((tpl.value * valueScale).toFixed(4))),
      interpolation: tpl.interpolation,
      bezier: [...tpl.bezier] as BezierHandles,
    };
  });
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates source media playback timestamp given composition time, layer start/out,
 * and Time Remapping settings (direct Source Time keyframes, variable speed, speed ramp, reverse, freeze frame).
 */
export function evaluateSourceTime(
  compTime: number,
  layerStartTime: number,
  layerInPoint: number,
  layerOutPoint: number,
  timeRemap: TimeRemapSettings,
  animatedSpeedProp?: AnimatedProperty,
  animatedTimeRemapProp?: AnimatedProperty
): number {
  if (timeRemap.freezeFrameTime !== null && Number.isFinite(timeRemap.freezeFrameTime)) {
    return Math.max(0, timeRemap.freezeFrameTime);
  }

  const localTime = Math.max(0, compTime - layerStartTime);
  const clipDuration = Math.max(0.05, layerOutPoint - layerInPoint);

  // Direct AE-style Time Remap curve (Source Time in seconds over Comp Time)
  if (
    timeRemap.enabled &&
    animatedTimeRemapProp &&
    animatedTimeRemapProp.keyframes.length > 0
  ) {
    const remapped = Math.max(0, evaluateAnimatedProperty(animatedTimeRemapProp, compTime));
    if (timeRemap.reverse) {
      const maxSrc = Math.max(
        clipDuration,
        ...animatedTimeRemapProp.keyframes.map((k) => k.value)
      );
      return Math.max(0, maxSrc - remapped);
    }
    return remapped;
  }

  let effectiveTime = localTime;
  let hasKeyframedSpeed = false;
  if (timeRemap.enabled) {
    if (animatedSpeedProp && animatedSpeedProp.keyframes.length > 0) {
      hasKeyframedSpeed = true;
      // High-precision 96-step trapezoidal integration supporting both positive & negative (reverse) speeds
      const span = compTime - layerStartTime;
      const clipEndSpan = Math.max(0.05, layerOutPoint - layerStartTime);
      const steps = 96;
      const fullDt = clipEndSpan / steps;
      let prevFull = Math.max(-4, Math.min(4, evaluateAnimatedProperty(animatedSpeedProp, layerStartTime)));
      let fullIntegral = 0;
      let minIntegral = 0;
      let maxIntegral = 0;
      for (let i = 1; i <= steps; i++) {
        const s = Math.max(-4, Math.min(4, evaluateAnimatedProperty(animatedSpeedProp, layerStartTime + i * fullDt)));
        fullIntegral += 0.5 * (prevFull + s) * fullDt;
        if (fullIntegral < minIntegral) minIntegral = fullIntegral;
        if (fullIntegral > maxIntegral) maxIntegral = fullIntegral;
        prevFull = s;
      }

      let integrated = 0;
      if (span > 0) {
        const dt = span / steps;
        let prevSpd = Math.max(-4, Math.min(4, evaluateAnimatedProperty(animatedSpeedProp, layerStartTime)));
        for (let i = 1; i <= steps; i++) {
          const sampleT = layerStartTime + i * dt;
          const spd = Math.max(-4, Math.min(4, evaluateAnimatedProperty(animatedSpeedProp, sampleT)));
          integrated += 0.5 * (prevSpd + spd) * dt;
          prevSpd = spd;
        }
      }
      // Shift by -minIntegral if speed curve dips negative so reversed segments stay >= 0 cleanly
      const shifted = integrated - minIntegral;
      const maxShifted = Math.max(clipDuration, maxIntegral - minIntegral);
      effectiveTime = timeRemap.reverse ? Math.max(0, maxShifted - shifted) : Math.max(0, shifted);
    } else {
      const baseSpeed =
        animatedSpeedProp &&
        animatedSpeedProp.keyframes.length === 0 &&
        Math.abs(timeRemap.speed - 1) < 0.001 &&
        Math.abs(animatedSpeedProp.value - 1) > 0.001
          ? animatedSpeedProp.value
          : timeRemap.speed;
      const absSpeed = Math.abs(baseSpeed);
      if (timeRemap.rampPreset === 'easeRamp') {
        const p = Math.max(0, Math.min(1, (compTime - layerInPoint) / clipDuration));
        const easedP = evaluateCubicBezier(p, [0.7, 0, 0.3, 1]);
        effectiveTime = easedP * clipDuration * absSpeed;
      } else if (timeRemap.rampPreset === 'pulse') {
        const p = Math.max(0, Math.min(1, (compTime - layerInPoint) / clipDuration));
        const warped = p + 0.12 * Math.sin(p * Math.PI * 2);
        effectiveTime = Math.max(0, warped * clipDuration * absSpeed);
      } else if (timeRemap.rampPreset === 'velocity') {
        const p = Math.max(0, Math.min(1, (compTime - layerInPoint) / clipDuration));
        const bez = evaluateCubicBezier(p, [0.16, 0.92, 0.84, 0.08]);
        const blended = 0.65 * bez + 0.35 * (p + 0.14 * Math.sin(p * Math.PI * 2));
        effectiveTime = Math.max(0, blended * clipDuration * absSpeed);
      } else if (timeRemap.rampPreset === 'beatImpact') {
        const p = Math.max(0, Math.min(1, (compTime - layerInPoint) / clipDuration));
        const slowPart = evaluateCubicBezier(Math.min(1, p / 0.45), [0.35, 0, 0.85, 0.45]) * 0.22;
        const fastPart = 0.22 + evaluateCubicBezier(Math.max(0, (p - 0.45) / 0.55), [0.12, 0.92, 0.28, 1]) * 0.78;
        const mix = smoothstep01((p - 0.41) / 0.08);
        const warped = slowPart * (1 - mix) + fastPart * mix;
        effectiveTime = Math.max(0, warped * clipDuration * absSpeed);
      } else if (timeRemap.rampPreset === 'reversePeak') {
        const p = Math.max(0, Math.min(1, (compTime - layerInPoint) / clipDuration));
        const segP = p <= 0.5 ? p * 2 : (1 - p) * 2;
        const eased = evaluateCubicBezier(segP, [0.76, 0, 0.24, 1]);
        effectiveTime = Math.max(0, eased * 0.88 * clipDuration * absSpeed);
      } else if (timeRemap.rampPreset === 'pingPong') {
        const p = Math.max(0, Math.min(1, (compTime - layerInPoint) / clipDuration));
        let warped = 0;
        if (p < 0.45) {
          warped = evaluateCubicBezier(p / 0.45, [0.45, 0, 0.55, 1]) * 0.85;
        } else if (p < 0.72) {
          warped = 0.85 - evaluateCubicBezier((p - 0.45) / 0.27, [0.45, 0, 0.55, 1]) * 0.65;
        } else {
          warped = 0.2 + evaluateCubicBezier((p - 0.72) / 0.28, [0.45, 0, 0.55, 1]) * 0.8;
        }
        effectiveTime = Math.max(0, warped * clipDuration * absSpeed);
      } else {
        effectiveTime = localTime * absSpeed;
      }

      // Negative speed reverses playback direction (XOR with explicit reverse flag)
      const isNegSpeed = baseSpeed < 0;
      if (isNegSpeed !== timeRemap.reverse) {
        const total = clipDuration * absSpeed;
        effectiveTime = Math.max(0, total - effectiveTime);
      }
      return effectiveTime;
    }
  }

  if (!hasKeyframedSpeed && timeRemap.reverse) {
    const total = clipDuration * (timeRemap.enabled ? Math.abs(timeRemap.speed) : 1);
    effectiveTime = Math.max(0, total - effectiveTime);
  }

  return effectiveTime;
}

export interface KeyframeRef {
  layerId: string;
  propKey: string;
  keyframeId: string;
}

export function keyframeRefId(ref: KeyframeRef): string {
  return `${ref.layerId}::${ref.propKey}::${ref.keyframeId}`;
}

export function parseKeyframeRefId(id: string): KeyframeRef | null {
  const firstSep = id.indexOf('::');
  const lastSep = id.lastIndexOf('::');
  if (firstSep <= 0 || lastSep <= firstSep + 2 || lastSep >= id.length - 2) return null;
  return {
    layerId: id.slice(0, firstSep),
    propKey: id.slice(firstSep + 2, lastSep),
    keyframeId: id.slice(lastSep + 2),
  };
}

export function selectIdsInMarqueeBox<T extends { id: string; x: number; y: number }>(
  items: T[],
  box: { x1: number; y1: number; x2: number; y2: number },
  hitRadius = 6
): string[] {
  const minX = Math.min(box.x1, box.x2) - hitRadius;
  const maxX = Math.max(box.x1, box.x2) + hitRadius;
  const minY = Math.min(box.y1, box.y2) - hitRadius;
  const maxY = Math.max(box.y1, box.y2) + hitRadius;
  return items
    .filter((item) => item.x >= minX && item.x <= maxX && item.y >= minY && item.y <= maxY)
    .map((item) => item.id);
}

/**
 * Moves selected keyframes in a single AnimatedProperty relative to their drag-start snapshots,
 * clamping the time delta at the group level so relative spacing is preserved.
 */
export function moveSelectedKeyframesFromSnapshots(
  keyframes: Keyframe[],
  baseSnapshots: Record<string, { time: number; value: number }>,
  deltaTime: number,
  deltaValue: number,
  options: {
    minTime?: number;
    maxTime?: number;
    valuePrecision?: number;
    updateValue?: boolean;
  } = {}
): Keyframe[] {
  const selectedEntries = Object.entries(baseSnapshots);
  if (selectedEntries.length === 0) return keyframes;
  const minT = options.minTime ?? 0;
  const maxT = options.maxTime ?? Infinity;

  let minDelta = -Infinity;
  let maxDelta = Infinity;
  for (const [, base] of selectedEntries) {
    minDelta = Math.max(minDelta, minT - base.time);
    maxDelta = Math.min(maxDelta, maxT - base.time);
  }
  const clampedDt = Math.max(minDelta, Math.min(maxDelta, deltaTime));
  const precision = options.valuePrecision ?? 1;
  const updateVal = options.updateValue ?? true;

  const updated = keyframes.map((k) => {
    const base = baseSnapshots[k.id];
    if (!base) return k;
    return {
      ...k,
      time: Number((base.time + clampedDt).toFixed(3)),
      value: updateVal ? Number((base.value + deltaValue).toFixed(precision)) : k.value,
    };
  });
  return sortKeyframes(updated);
}

/**
 * Moves multiple selected keyframes across any number of layers and properties simultaneously,
 * preserving exact relative timing by clamping deltaTime across the entire selection group.
 */
export function moveMultiLayerKeyframesFromSnapshots(
  layers: Layer[],
  selectedRefs: KeyframeRef[],
  baseTimes: Record<string, number>,
  deltaTime: number,
  options: { minTime?: number; maxTime?: number } = {}
): Layer[] {
  if (selectedRefs.length === 0) return layers;
  const minT = options.minTime ?? 0;
  const maxT = options.maxTime ?? Infinity;

  let minDelta = -Infinity;
  let maxDelta = Infinity;
  const byLayerProp = new Map<string, Set<string>>();

  for (const ref of selectedRefs) {
    const fullId = keyframeRefId(ref);
    const baseTime = baseTimes[fullId];
    if (baseTime === undefined) continue;
    minDelta = Math.max(minDelta, minT - baseTime);
    maxDelta = Math.min(maxDelta, maxT - baseTime);
    const lpKey = `${ref.layerId}::${ref.propKey}`;
    let set = byLayerProp.get(lpKey);
    if (!set) {
      set = new Set<string>();
      byLayerProp.set(lpKey, set);
    }
    set.add(ref.keyframeId);
  }

  if (byLayerProp.size === 0) return layers;
  const clampedDt = Math.max(minDelta, Math.min(maxDelta, deltaTime));

  return layers.map((layer) => {
    let layerChanged = false;
    const nextProps = { ...layer.properties };
    for (const [propKey, prop] of Object.entries(layer.properties)) {
      const selectedKfIds = byLayerProp.get(`${layer.id}::${propKey}`);
      if (!selectedKfIds || selectedKfIds.size === 0) continue;
      layerChanged = true;
      const nextKfs = prop.keyframes.map((kf) => {
        if (!selectedKfIds.has(kf.id)) return kf;
        const baseTime = baseTimes[keyframeRefId({ layerId: layer.id, propKey, keyframeId: kf.id })];
        if (baseTime === undefined) return kf;
        return {
          ...kf,
          time: Number((baseTime + clampedDt).toFixed(4)),
        };
      });
      nextProps[propKey] = {
        ...prop,
        keyframes: sortKeyframes(nextKfs),
      };
    }
    return layerChanged ? { ...layer, properties: nextProps } : layer;
  });
}

export function removeMultiLayerKeyframes(
  layers: Layer[],
  selectedRefs: KeyframeRef[]
): Layer[] {
  if (selectedRefs.length === 0) return layers;
  const byLayerProp = new Map<string, Set<string>>();
  for (const ref of selectedRefs) {
    const lpKey = `${ref.layerId}::${ref.propKey}`;
    let set = byLayerProp.get(lpKey);
    if (!set) {
      set = new Set<string>();
      byLayerProp.set(lpKey, set);
    }
    set.add(ref.keyframeId);
  }

  return layers.map((layer) => {
    let layerChanged = false;
    const nextProps = { ...layer.properties };
    for (const [propKey, prop] of Object.entries(layer.properties)) {
      const selectedKfIds = byLayerProp.get(`${layer.id}::${propKey}`);
      if (!selectedKfIds || selectedKfIds.size === 0) continue;
      layerChanged = true;
      nextProps[propKey] = {
        ...prop,
        keyframes: prop.keyframes.filter((kf) => !selectedKfIds.has(kf.id)),
      };
    }
    return layerChanged ? { ...layer, properties: nextProps } : layer;
  });
}

export interface MisalignedKeyframesInfo {
  misaligned: boolean;
  minTime: number;
  maxTime: number;
  hasTimeRemapMisaligned: boolean;
  hasEffectMisaligned: boolean;
  totalKeyframes: number;
  clipIn: number;
  clipOut: number;
  clipDur: number;
  kfDur: number;
}

/**
 * Checks whether any keyframes (Time Remap, effects with keyframes, or transform properties)
 * extend outside the clip bounds [inPoint, outPoint] or do not match the clip duration.
 */
export function doesLayerHaveMisalignedKeyframes(
  layer: Layer | null | undefined,
  toleranceSec = 0.05
): MisalignedKeyframesInfo {
  if (!layer) {
    return {
      misaligned: false,
      minTime: 0,
      maxTime: 0,
      hasTimeRemapMisaligned: false,
      hasEffectMisaligned: false,
      totalKeyframes: 0,
      clipIn: 0,
      clipOut: 0,
      clipDur: 0,
      kfDur: 0,
    };
  }

  const clipIn = layer.inPoint;
  const clipOut = layer.outPoint;
  const clipDur = Math.max(0.01, clipOut - clipIn);

  const allKfs: Array<{ propKey: string; kf: Keyframe }> = [];
  const trKfs: Keyframe[] = [];
  const fxKfs: Array<{ propKey: string; kf: Keyframe }> = [];

  for (const [propKey, prop] of Object.entries(layer.properties)) {
    if (!prop || !prop.keyframes || prop.keyframes.length === 0) continue;
    for (const kf of prop.keyframes) {
      allKfs.push({ propKey, kf });
      if (propKey === 'timeRemap') {
        trKfs.push(kf);
      } else if (propKey.startsWith('effect:')) {
        fxKfs.push({ propKey, kf });
      }
    }
  }

  if (allKfs.length === 0) {
    return {
      misaligned: false,
      minTime: clipIn,
      maxTime: clipOut,
      hasTimeRemapMisaligned: false,
      hasEffectMisaligned: false,
      totalKeyframes: 0,
      clipIn,
      clipOut,
      clipDur,
      kfDur: clipDur,
    };
  }

  const times = allKfs.map((x) => x.kf.time);
  const minTime = Math.min(...times);
  const maxTime = Math.max(...times);
  const kfDur = Math.max(0, maxTime - minTime);

  let hasTimeRemapMisaligned = false;
  if (trKfs.length > 0) {
    const trTimes = trKfs.map((k) => k.time);
    const trMin = Math.min(...trTimes);
    const trMax = Math.max(...trTimes);
    if (
      trMin < clipIn - toleranceSec ||
      trMax > clipOut + toleranceSec ||
      (trKfs.length >= 2 &&
        (Math.abs(trMin - clipIn) > toleranceSec || Math.abs(trMax - clipOut) > toleranceSec))
    ) {
      hasTimeRemapMisaligned = true;
    }
  }

  let hasEffectMisaligned = false;
  if (fxKfs.length > 0) {
    const fxTimes = fxKfs.map((x) => x.kf.time);
    const fxMin = Math.min(...fxTimes);
    const fxMax = Math.max(...fxTimes);
    if (
      fxMin < clipIn - toleranceSec ||
      fxMax > clipOut + toleranceSec ||
      (fxKfs.length >= 2 &&
        (Math.abs(fxMin - clipIn) > toleranceSec || Math.abs(fxMax - clipOut) > toleranceSec))
    ) {
      hasEffectMisaligned = true;
    }
  }

  const misaligned =
    hasTimeRemapMisaligned ||
    hasEffectMisaligned ||
    minTime < clipIn - toleranceSec ||
    maxTime > clipOut + toleranceSec ||
    (allKfs.length >= 2 &&
      (Math.abs(minTime - clipIn) > toleranceSec || Math.abs(maxTime - clipOut) > toleranceSec));

  return {
    misaligned,
    minTime,
    maxTime,
    hasTimeRemapMisaligned,
    hasEffectMisaligned,
    totalKeyframes: allKfs.length,
    clipIn,
    clipOut,
    clipDur,
    kfDur,
  };
}

/**
 * Fits all keyframes (or specified track scope) on a layer to match the clip's [inPoint, outPoint].
 * Preserves exact relative timing between keyframes and tracks as well as Bezier curve handles.
 * For Time Remapping source-time seconds, scales values proportionally with the new clip duration.
 */
export function fitLayerKeyframesToClip(
  layer: Layer,
  scope: 'all' | 'timeRemap' | 'effects' = 'all'
): Layer {
  const clipIn = layer.inPoint;
  const clipOut = layer.outPoint;
  const clipDur = Math.max(0.05, clipOut - clipIn);

  const targetKeys: string[] = [];
  for (const [propKey, prop] of Object.entries(layer.properties)) {
    if (!prop || !prop.keyframes || prop.keyframes.length === 0) continue;
    if (scope === 'timeRemap' && propKey !== 'timeRemap') continue;
    if (scope === 'effects' && !propKey.startsWith('effect:')) continue;
    targetKeys.push(propKey);
  }

  if (targetKeys.length === 0) return layer;

  let minTime = Infinity;
  let maxTime = -Infinity;
  for (const k of targetKeys) {
    const prop = layer.properties[k];
    for (const kf of prop.keyframes) {
      if (kf.time < minTime) minTime = kf.time;
      if (kf.time > maxTime) maxTime = kf.time;
    }
  }

  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime)) return layer;

  const originalSpan = Math.max(0, maxTime - minTime);
  const nextProps = { ...layer.properties };

  for (const k of targetKeys) {
    const prop = layer.properties[k];
    const isTimeRemap = k === 'timeRemap';
    const sortedKfs = sortKeyframes(prop.keyframes);

    if (originalSpan < 0.001) {
      const step = sortedKfs.length > 1 ? clipDur / (sortedKfs.length - 1) : 0;
      nextProps[k] = {
        ...prop,
        keyframes: sortedKfs.map((kf, idx) => ({
          ...kf,
          time: Number((clipIn + idx * step).toFixed(4)),
        })),
      };
      continue;
    }

    let valMin = 0;
    let valMax = 0;
    let valSpan = 0;
    if (isTimeRemap && sortedKfs.length >= 2) {
      const values = sortedKfs.map((kf) => kf.value);
      valMin = Math.min(...values);
      valMax = Math.max(...values);
      valSpan = valMax - valMin;
    }

    const retimed: Keyframe[] = sortedKfs.map((kf) => {
      const progress = Math.max(0, Math.min(1, (kf.time - minTime) / originalSpan));
      const newTime = Number((clipIn + progress * clipDur).toFixed(4));

      let nextVal = kf.value;
      if (isTimeRemap && valSpan > 0.01 && originalSpan > 0.01) {
        const valProgress = (kf.value - valMin) / valSpan;
        const targetValSpan = (valSpan / originalSpan) * clipDur;
        nextVal = Number((valMin + valProgress * targetValSpan).toFixed(4));
      }

      return {
        ...kf,
        time: newTime,
        value: nextVal,
      };
    });

    nextProps[k] = {
      ...prop,
      value: retimed[0]?.value ?? prop.value,
      keyframes: sortKeyframes(retimed),
    };
  }

  return {
    ...layer,
    properties: nextProps,
  };
}


