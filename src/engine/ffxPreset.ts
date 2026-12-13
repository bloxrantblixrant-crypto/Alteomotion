import type {
  AnimatablePropertyKey,
  AnimatedProperty,
  BezierHandles,
  EffectInstance,
  EffectType,
  InterpolationType,
  Keyframe,
  Layer,
  TextPresetId,
  TimeRemapSettings,
} from '../types/editor';
import { createEffectInstance, getEffectDefinition } from './colorAndEffects';
import {
  INTERPOLATION_PRESETS,
  buildVelocityPresetKeyframes,
  evaluateAnimatedProperty,
  fitLayerKeyframesToClip,
  rescaleTimeRemapTemplates,
  sortKeyframes,
} from './keyframes';

export type FfxPresetCategory =
  | 'Shake & Impact'
  | 'Effects & CC'
  | 'Velocity & Time'
  | 'Text & Motion'
  | 'Imported';

export interface FfxKeyframeTemplate {
  timeOffset: number; // seconds relative to anchorTime
  value: number;
  /**
   * 'absolute' = exact value (default for opacity/scale/effects)
   * 'delta' = added to layer's baseline value at anchorTime (ideal for position/rotation shakes)
   */
  valueMode?: 'absolute' | 'delta';
  interpolation: InterpolationType;
  bezier: BezierHandles;
}

export interface FfxEffectTemplate {
  type: EffectType;
  name: string;
  sourceMatchName?: string;
  params: Record<string, number>;
  paramKeyframes?: Record<string, FfxKeyframeTemplate[]>;
}

export interface AlteoFfxPreset {
  id: string;
  name: string;
  category: FfxPresetCategory;
  sourceFormat: 'ae-binary-ffx' | 'alteo-ffx-json' | 'builtin';
  description: string;
  author?: string;
  createdAt: number;
  isBuiltin?: boolean;
  duration: number;
  effects: FfxEffectTemplate[];
  propertyKeyframes: Partial<Record<AnimatablePropertyKey, FfxKeyframeTemplate[]>>;
  timeRemap?: Partial<TimeRemapSettings>;
  textPreset?: TextPresetId;
  rawMatchNames?: string[];
  thirdPartyPlugins?: string[];
  warnings?: string[];
}

export function buildDefaultShakeKeyframes(
  duration = 0.65,
  intensity: 'subtle' | 'medium' | 'heavy' = 'medium'
): {
  posX: FfxKeyframeTemplate[];
  posY: FfxKeyframeTemplate[];
  rotation: FfxKeyframeTemplate[];
} {
  const amp =
    intensity === 'heavy'
      ? { x: 42, y: 30, r: 4.5 }
      : intensity === 'subtle'
      ? { x: 11, y: 8, r: 1.2 }
      : { x: 24, y: 18, r: 2.6 };
  const d = Math.max(0.3, Number(duration.toFixed(2)));
  const t = (frac: number) => Number((d * frac).toFixed(3));
  const easeOut: BezierHandles = [0, 0, 0.58, 1];
  const easy: BezierHandles = [0.42, 0, 0.58, 1];

  return {
    posX: [
      { timeOffset: 0, value: -amp.x, valueMode: 'delta', interpolation: 'easeOut', bezier: easeOut },
      { timeOffset: t(0.14), value: Number((amp.x * 0.82).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: t(0.3), value: Number((-amp.x * 0.52).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: t(0.5), value: Number((amp.x * 0.28).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: t(0.72), value: Number((-amp.x * 0.12).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: d, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
    ],
    posY: [
      { timeOffset: 0, value: amp.y, valueMode: 'delta', interpolation: 'easeOut', bezier: easeOut },
      { timeOffset: t(0.16), value: Number((-amp.y * 0.8).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: t(0.35), value: Number((amp.y * 0.48).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: t(0.6), value: Number((-amp.y * 0.2).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: d, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
    ],
    rotation: [
      { timeOffset: 0, value: -amp.r, valueMode: 'delta', interpolation: 'easeOut', bezier: easeOut },
      { timeOffset: t(0.22), value: Number((amp.r * 0.7).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: t(0.48), value: Number((-amp.r * 0.32).toFixed(2)), valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
      { timeOffset: d, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: easy },
    ],
  };
}

// -----------------------------------------------------------------------------
// Built-in After Effects-Inspired FFX Presets
// -----------------------------------------------------------------------------

export const BUILTIN_FFX_PRESETS: AlteoFfxPreset[] = [
  {
    id: 'builtin_ffx_impact_shake',
    name: 'AE Camera Impact Shake',
    category: 'Shake & Impact',
    sourceFormat: 'builtin',
    description: 'Punchy damped position + rotation + motion blur impact shake modeled on S_Shake.',
    author: 'ALTEO AE',
    createdAt: 1700000001000,
    isBuiltin: true,
    duration: 0.65,
    effects: [
      {
        type: 'motionBlur',
        name: 'Motion Blur',
        sourceMatchName: 'ADBE Motion Blur',
        params: { shutter: 220, samples: 65 },
      },
      {
        type: 'chromaticAberration',
        name: 'Chromatic Aberration',
        sourceMatchName: 'S_ChromaticAberration',
        params: { shift: 4 },
        paramKeyframes: {
          shift: [
            { timeOffset: 0, value: 14, interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
            { timeOffset: 0.35, value: 2, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
            { timeOffset: 0.65, value: 0, interpolation: 'linear', bezier: [0, 0, 1, 1] },
          ],
        },
      },
    ],
    propertyKeyframes: {
      posX: [
        { timeOffset: 0, value: -34, valueMode: 'delta', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.08, value: 28, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.17, value: -18, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.28, value: 10, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.44, value: -4, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.65, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      posY: [
        { timeOffset: 0, value: 22, valueMode: 'delta', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.09, value: -20, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.2, value: 11, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.36, value: -5, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.65, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      rotation: [
        { timeOffset: 0, value: -3.5, valueMode: 'delta', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.12, value: 2.5, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.28, value: -1.1, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.65, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      scaleX: [
        { timeOffset: 0, value: 116, valueMode: 'absolute', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.45, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      scaleY: [
        { timeOffset: 0, value: 116, valueMode: 'absolute', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.45, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
    },
  },
  {
    id: 'builtin_ffx_zoom_in_bounce',
    name: 'Snap Zoom-In Overshoot + Shake',
    category: 'Shake & Impact',
    sourceFormat: 'builtin',
    description: 'Signature AE edit zoom-in from 165% with Bezier snap, camera shake, and Motion Tile.',
    author: 'ALTEO AE',
    createdAt: 1700000002000,
    isBuiltin: true,
    duration: 0.75,
    effects: [
      {
        type: 'motionTile',
        name: 'Motion Tile',
        sourceMatchName: 'ADBE Motion Tile',
        params: { scale: 100, mirror: 1, phase: 0 },
      },
      {
        type: 'motionBlur',
        name: 'Motion Blur',
        sourceMatchName: 'ADBE Motion Blur',
        params: { shutter: 200, samples: 55 },
      },
      {
        type: 'zoomDistortion',
        name: 'Zoom Distortion',
        sourceMatchName: 'ADBE Optics Compensation',
        params: { strength: 0 },
        paramKeyframes: {
          strength: [
            { timeOffset: 0, value: 42, interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
            { timeOffset: 0.45, value: 0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(0.7, 'medium'),
      scaleX: [
        { timeOffset: 0, value: 165, valueMode: 'absolute', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.48, value: 96, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.75, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      scaleY: [
        { timeOffset: 0, value: 165, valueMode: 'absolute', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.48, value: 96, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.75, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      blur: [
        { timeOffset: 0, value: 10, valueMode: 'absolute', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.35, value: 0, valueMode: 'absolute', interpolation: 'linear', bezier: [0, 0, 1, 1] },
      ],
    },
  },
  {
    id: 'builtin_ffx_crisp_cc_glow',
    name: 'Crisp Sports / Edit CC + Glow',
    category: 'Effects & CC',
    sourceFormat: 'builtin',
    description: 'High-clarity sharpen, contrast, saturation boost, bloom, Motion Tile, and impact shake.',
    author: 'ALTEO AE',
    createdAt: 1700000003000,
    isBuiltin: true,
    duration: 1.0,
    effects: [
      { type: 'motionTile', name: 'Motion Tile', sourceMatchName: 'ADBE Motion Tile', params: { scale: 100, mirror: 1, phase: 0 } },
      { type: 'motionBlur', name: 'Motion Blur', sourceMatchName: 'ADBE Motion Blur', params: { shutter: 180, samples: 45 } },
      { type: 'unsharpMask', name: 'Unsharp Mask', sourceMatchName: 'ADBE Unsharp Mask2', params: { amount: 75, radius: 1.5 } },
      { type: 'contrast', name: 'Contrast', sourceMatchName: 'ADBE Brightness & Contrast 2', params: { value: 24 } },
      { type: 'saturation', name: 'Saturation', sourceMatchName: 'ADBE Hue/Saturation', params: { value: 20 } },
      { type: 'bloom', name: 'Bloom', sourceMatchName: 'S_Bloom', params: { threshold: 62, radius: 22, intensity: 65 } },
      { type: 'vignette', name: 'Vignette', sourceMatchName: 'CC Vignette', params: { amount: 42, feather: 65 } },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(0.6, 'subtle'),
    },
  },
  {
    id: 'builtin_ffx_velocity_impact',
    name: 'Twixtor Velocity + Flash',
    category: 'Velocity & Time',
    sourceFormat: 'builtin',
    description: 'Fast-slow-fast AE Time Remap curve synced with exposure flash, camera shake & Motion Tile.',
    author: 'ALTEO AE',
    createdAt: 1700000004000,
    isBuiltin: true,
    duration: 2.0,
    effects: [
      {
        type: 'motionTile',
        name: 'Motion Tile',
        sourceMatchName: 'ADBE Motion Tile',
        params: { scale: 100, mirror: 1, phase: 0 },
      },
      {
        type: 'motionBlur',
        name: 'Motion Blur',
        sourceMatchName: 'ADBE Motion Blur',
        params: { shutter: 210, samples: 60 },
      },
      {
        type: 'exposure',
        name: 'Exposure',
        sourceMatchName: 'ADBE Exposure2',
        params: { ev: 0.25, gamma: 1.0 },
        paramKeyframes: {
          ev: [
            { timeOffset: 0, value: 1.6, interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
            { timeOffset: 0.3, value: 0.15, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      },
      {
        type: 'advancedGlow',
        name: 'Advanced Glow',
        sourceMatchName: 'Deep Glow',
        params: { threshold: 58, radius: 26, intensity: 80 },
      },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(0.65, 'medium'),
    },
    timeRemap: {
      enabled: true,
      speed: 1,
      reverse: false,
      freezeFrameTime: null,
      frameBlending: true,
      rampPreset: 'velocity',
    },
  },
  {
    id: 'builtin_ffx_rgb_glitch',
    name: 'Cyber RGB Glitch Hit',
    category: 'Effects & CC',
    sourceFormat: 'builtin',
    description: 'Digital slice glitch + animated RGB Split + camera jitter shake with Motion Tile.',
    author: 'ALTEO AE',
    createdAt: 1700000005000,
    isBuiltin: true,
    duration: 0.5,
    effects: [
      {
        type: 'motionTile',
        name: 'Motion Tile',
        sourceMatchName: 'ADBE Motion Tile',
        params: { scale: 100, mirror: 1, phase: 0 },
      },
      {
        type: 'motionBlur',
        name: 'Motion Blur',
        sourceMatchName: 'ADBE Motion Blur',
        params: { shutter: 200, samples: 55 },
      },
      {
        type: 'glitch',
        name: 'Glitch',
        sourceMatchName: 'S_DigitalDamage',
        params: { intensity: 40, slices: 14 },
        paramKeyframes: {
          intensity: [
            { timeOffset: 0, value: 78, interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
            { timeOffset: 0.25, value: 18, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
            { timeOffset: 0.5, value: 0, interpolation: 'linear', bezier: [0, 0, 1, 1] },
          ],
        },
      },
      {
        type: 'rgbSplit',
        name: 'RGB Split',
        sourceMatchName: 'S_ColorWarp',
        params: { offsetX: 12, offsetY: -6 },
        paramKeyframes: {
          offsetX: [
            { timeOffset: 0, value: 22, interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
            { timeOffset: 0.5, value: 0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(0.5, 'medium'),
    },
  },
  {
    id: 'builtin_ffx_vhs_crt',
    name: '90s VHS CRT Camcorder',
    category: 'Effects & CC',
    sourceFormat: 'builtin',
    description: 'Scanlines, tape bleed, analog grain, chromatic shift, and handheld tape shake.',
    author: 'ALTEO AE',
    createdAt: 1700000006000,
    isBuiltin: true,
    duration: 1.0,
    effects: [
      { type: 'motionTile', name: 'Motion Tile', sourceMatchName: 'ADBE Motion Tile', params: { scale: 100, mirror: 1, phase: 0 } },
      { type: 'vhs', name: 'VHS', sourceMatchName: 'Universe VHS', params: { scanlines: 52, bleed: 48 } },
      { type: 'filmGrain', name: 'Film Grain', sourceMatchName: 'ADBE Add Grain', params: { amount: 26 } },
      { type: 'chromaticAberration', name: 'Chromatic Aberration', sourceMatchName: 'ADBE Chromatic Aberration', params: { shift: 4.5 } },
      { type: 'retroFilm', name: 'Retro Film', sourceMatchName: 'MBL Looks', params: { fade: 28, sepia: 18 } },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(0.85, 'subtle'),
    },
  },
  {
    id: 'builtin_ffx_text_pop_slide',
    name: 'Kinetic Text Pop & Slide',
    category: 'Text & Motion',
    sourceFormat: 'builtin',
    description: 'Clean overshoot scale + vertical slide + impact micro-shake + opacity reveal + tracking.',
    author: 'ALTEO AE',
    createdAt: 1700000007000,
    isBuiltin: true,
    duration: 0.8,
    effects: [
      { type: 'motionTile', name: 'Motion Tile', sourceMatchName: 'ADBE Motion Tile', params: { scale: 100, mirror: 1, phase: 0 } },
      { type: 'outerGlow', name: 'Outer Glow', sourceMatchName: 'ADBE Outer Glow', params: { radius: 14, intensity: 75 } },
    ],
    propertyKeyframes: {
      posX: buildDefaultShakeKeyframes(0.65, 'subtle').posX,
      posY: [
        { timeOffset: 0, value: 65, valueMode: 'delta', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.55, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      rotation: buildDefaultShakeKeyframes(0.65, 'subtle').rotation,
      scaleX: [
        { timeOffset: 0, value: 68, valueMode: 'absolute', interpolation: 'overshoot', bezier: [0.34, 1.56, 0.64, 1] },
        { timeOffset: 0.5, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      scaleY: [
        { timeOffset: 0, value: 68, valueMode: 'absolute', interpolation: 'overshoot', bezier: [0.34, 1.56, 0.64, 1] },
        { timeOffset: 0.5, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      opacity: [
        { timeOffset: 0, value: 0, valueMode: 'absolute', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.25, value: 100, valueMode: 'absolute', interpolation: 'linear', bezier: [0, 0, 1, 1] },
      ],
      tracking: [
        { timeOffset: 0, value: -6, valueMode: 'absolute', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.6, value: 8, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
    },
    textPreset: 'trackingExpand',
  },
  {
    id: 'builtin_ffx_s_shake_heavy',
    name: 'S_Shake Heavy Bass Hit',
    category: 'Shake & Impact',
    sourceFormat: 'builtin',
    description: 'High-energy bass drop multi-axis damped shake with Directional Blur, Motion Tile & Flash.',
    author: 'ALTEO AE',
    createdAt: 1700000008000,
    isBuiltin: true,
    duration: 0.75,
    effects: [
      { type: 'motionTile', name: 'Motion Tile', sourceMatchName: 'ADBE Motion Tile', params: { scale: 100, mirror: 1, phase: 0 } },
      { type: 'motionBlur', name: 'Motion Blur', sourceMatchName: 'ADBE Motion Blur', params: { shutter: 250, samples: 70 } },
      {
        type: 'directionalBlur',
        name: 'Directional Blur',
        sourceMatchName: 'ADBE Directional Blur',
        params: { length: 0, angle: 35 },
        paramKeyframes: {
          length: [
            { timeOffset: 0, value: 48, interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
            { timeOffset: 0.45, value: 0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      },
      {
        type: 'exposure',
        name: 'Exposure',
        sourceMatchName: 'ADBE Exposure2',
        params: { ev: 0, gamma: 1.0 },
        paramKeyframes: {
          ev: [
            { timeOffset: 0, value: 1.3, interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
            { timeOffset: 0.25, value: 0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(0.75, 'heavy'),
      scaleX: [
        { timeOffset: 0, value: 124, valueMode: 'absolute', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.5, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      scaleY: [
        { timeOffset: 0, value: 124, valueMode: 'absolute', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.5, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
    },
  },
  {
    id: 'builtin_ffx_whip_shake',
    name: 'Whip Pan + Y-Axis Shake',
    category: 'Shake & Impact',
    sourceFormat: 'builtin',
    description: 'AMV/edit whip slide into Y-axis bounce shake with Optics Compensation & Motion Tile.',
    author: 'ALTEO AE',
    createdAt: 1700000009000,
    isBuiltin: true,
    duration: 0.65,
    effects: [
      { type: 'motionTile', name: 'Motion Tile', sourceMatchName: 'ADBE Motion Tile', params: { scale: 100, mirror: 1, phase: 0 } },
      { type: 'motionBlur', name: 'Motion Blur', sourceMatchName: 'ADBE Motion Blur', params: { shutter: 240, samples: 65 } },
      {
        type: 'opticsCompensation',
        name: 'Optics Compensation',
        sourceMatchName: 'ADBE Optics Compensation',
        params: { fov: 0, reverseLens: 1, centerX: 50, centerY: 50 },
        paramKeyframes: {
          fov: [
            { timeOffset: 0, value: 92, interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
            { timeOffset: 0.42, value: 0, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      },
    ],
    propertyKeyframes: {
      posX: [
        { timeOffset: 0, value: -110, valueMode: 'delta', interpolation: 'bezier', bezier: [0.16, 1, 0.3, 1] },
        { timeOffset: 0.24, value: 26, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.42, value: -10, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.65, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      posY: buildDefaultShakeKeyframes(0.65, 'heavy').posY,
      rotation: buildDefaultShakeKeyframes(0.65, 'medium').rotation,
    },
  },
  {
    id: 'builtin_ffx_micro_handheld',
    name: 'Handheld Camera Micro-Shake',
    category: 'Shake & Impact',
    sourceFormat: 'builtin',
    description: 'Organic wiggle(4, 10) camera float with Motion Tile mirror edges & light motion blur.',
    author: 'ALTEO AE',
    createdAt: 1700000010000,
    isBuiltin: true,
    duration: 1.4,
    effects: [
      { type: 'motionTile', name: 'Motion Tile', sourceMatchName: 'ADBE Motion Tile', params: { scale: 100, mirror: 1, phase: 0 } },
      { type: 'motionBlur', name: 'Motion Blur', sourceMatchName: 'ADBE Motion Blur', params: { shutter: 165, samples: 40 } },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(1.4, 'subtle'),
    },
  },
  {
    id: 'builtin_ffx_motion_curves',
    name: 'Motion Curves Snap + Blur',
    category: 'Velocity & Time',
    sourceFormat: 'builtin',
    description: 'Smooth Motion Curves zoom-twist progression with directional velocity blur & mirror edges.',
    author: 'ALTEO AE',
    createdAt: 1700000011000,
    isBuiltin: true,
    duration: 0.75,
    effects: [
      {
        type: 'motionCurves',
        name: 'Motion Curves',
        sourceMatchName: 'Motion Curves',
        params: {
          mode: 1,
          zoom: 42,
          shiftX: 0,
          shiftY: 0,
          rotation: 8,
          motionBlur: 55,
          speed: 1.5,
          mirrorEdges: 1,
        },
      },
      {
        type: 'motionTile',
        name: 'Motion Tile',
        sourceMatchName: 'ADBE Motion Tile',
        params: { scale: 100, mirror: 1, phase: 0 },
      },
    ],
    propertyKeyframes: {
      ...buildDefaultShakeKeyframes(0.65, 'subtle'),
    },
  },
];

// -----------------------------------------------------------------------------
// Adobe After Effects Match Name -> ALTEO AE Mapping
// -----------------------------------------------------------------------------

export interface EffectMappingRule {
  patterns: RegExp[];
  type: EffectType;
  label: string;
  mapParams?: (cdatValues: number[]) => Record<string, number>;
  synthesizedPropKeyframes?: () => Partial<Record<AnimatablePropertyKey, FfxKeyframeTemplate[]>>;
}

export const AE_EFFECT_MAPPINGS: EffectMappingRule[] = [
  {
    patterns: [/Fast Box Blur/i, /ADBE Box Blur/i, /ADBE Fast Blur/i],
    type: 'boxBlur',
    label: 'Fast Box Blur',
    mapParams: (vals) => ({
      radius: clampNum(firstSane(vals, 14, 1, 50), 0, 50),
      iterations: clampNum(firstSane(vals.slice(1), 2, 1, 5), 1, 5),
    }),
  },
  {
    patterns: [/ADBE Gaussian Blur/i, /S_Blur(?!Mo|Dir)/i, /BCC Gaussian Blur/i, /BCC.*Lens Blur/i, /uni\.Blur/i],
    type: 'gaussianBlur',
    label: 'Gaussian Blur',
    mapParams: (vals) => ({
      radius: clampNum(firstSane(vals, 12, 0.5, 60), 0, 60),
    }),
  },
  {
    patterns: [/CC Force Motion Blur/i, /ADBE Force Motion Blur/i, /RSMB/i, /ReelSmart/i],
    type: 'forceMotionBlur',
    label: 'CC Force Motion Blur (RSMB)',
    mapParams: (vals) => ({
      shutterAngle: clampNum(firstSane(vals, 220, 10, 720), 0, 720),
      samples: clampNum(firstSane(vals.slice(1), 8, 2, 16), 2, 16),
      amount: 85,
    }),
  },
  {
    patterns: [/ADBE Channel Blur/i, /Channel Blur/i],
    type: 'channelBlur',
    label: 'Channel Blur',
    mapParams: (vals) => ({
      redBlur: clampNum(firstSane(vals, 14, 0, 60), 0, 60),
      greenBlur: clampNum(firstSane(vals.slice(1), 0, 0, 60), 0, 60),
      blueBlur: clampNum(firstSane(vals.slice(2), 18, 0, 60), 0, 60),
      edgeRepeat: 1,
    }),
  },
  {
    patterns: [/ADBE Directional Blur/i, /S_BlurDirectional/i, /BCC Directional Blur/i],
    type: 'directionalBlur',
    label: 'Directional Blur',
    mapParams: (vals) => ({
      length: clampNum(firstSane(vals, 45, 0, 150), 0, 150),
      angle: clampNum(firstSane(vals.slice(1), 0, -180, 180), -180, 180),
    }),
  },
  {
    patterns: [/ADBE Motion Blur/i],
    type: 'motionBlur',
    label: 'Motion Blur',
    mapParams: (vals) => ({
      shutter: clampNum(firstSane(vals, 180, 10, 360), 0, 360),
      samples: clampNum(firstSane(vals.slice(1), 50, 1, 100), 0, 100),
    }),
  },
  {
    patterns: [/S_BlurMoCurves/i, /Motion Curves/i, /MoCurves/i, /Curve Warp/i],
    type: 'motionCurves',
    label: 'Motion Curves',
    mapParams: (vals) => ({
      mode: 1,
      zoom: clampNum(firstSane(vals, 38, -75, 160), -75, 160),
      shiftX: 0,
      shiftY: 0,
      rotation: clampNum(firstSane(vals.slice(1), 8, -90, 90), -90, 90),
      motionBlur: 50,
      speed: 1.5,
      mirrorEdges: 1,
    }),
  },
  {
    patterns: [/CC Radial Fast Blur/i, /Radial Fast Blur/i],
    type: 'radialFastBlur',
    label: 'CC Radial Fast Blur',
    mapParams: (vals) => ({
      amount: clampNum(firstSane(vals, 55, 1, 100), 0, 100),
      centerX: 50,
      centerY: 50,
    }),
  },
  {
    patterns: [/ADBE Radial Blur/i, /CC Radial.*Blur/i, /BCC Radial Blur/i, /Zoom Blur/i],
    type: 'radialBlur',
    label: 'Radial Blur',
    mapParams: (vals) => ({
      amount: clampNum(firstSane(vals, 35, 1, 100), 0, 100),
    }),
  },
  {
    patterns: [/ADBE Unsharp Mask/i],
    type: 'unsharpMask',
    label: 'Unsharp Mask',
    mapParams: (vals) => ({
      amount: clampNum(firstSane(vals, 65, 1, 150), 0, 150),
      radius: clampNum(firstSane(vals.slice(1), 2, 0.5, 10), 1, 10),
    }),
  },
  {
    patterns: [/ADBE Sharpen/i, /S_Sharpen/i],
    type: 'sharpen',
    label: 'Sharpen',
    mapParams: (vals) => ({
      amount: clampNum(firstSane(vals, 45, 1, 100), 0, 100),
    }),
  },
  {
    patterns: [/ADBE Brightness/i],
    type: 'brightness',
    label: 'Brightness',
    mapParams: (vals) => ({
      value: clampNum(firstSane(vals, 15, -100, 100), -100, 100),
    }),
  },
  {
    patterns: [/ADBE Contrast/i, /CC Contrast/i, /S_Contrast/i],
    type: 'contrast',
    label: 'Contrast',
    mapParams: (vals) => ({
      value: clampNum(firstSane(vals, 20, -100, 100), -100, 100),
    }),
  },
  {
    patterns: [/ADBE Hue\/Saturation/i, /ADBE HueSat/i, /S_HueSatBright/i],
    type: 'saturation',
    label: 'Saturation',
    mapParams: (vals) => ({
      value: clampNum(firstSane(vals, 25, -100, 100), -100, 100),
    }),
  },
  {
    patterns: [/ADBE Vibrance/i],
    type: 'vibrance',
    label: 'Vibrance',
    mapParams: (vals) => ({
      amount: clampNum(firstSane(vals, 35, -100, 100), -100, 100),
    }),
  },
  {
    patterns: [/ADBE Exposure/i],
    type: 'exposure',
    label: 'Exposure',
    mapParams: (vals) => ({
      ev: clampNum(firstSane(vals, 0.45, -3, 3), -3, 3),
      gamma: clampNum(firstSane(vals.slice(1), 1.0, 0.4, 2.2), 0.4, 2.2),
    }),
  },
  {
    patterns: [/ADBE Curves/i],
    type: 'curves',
    label: 'Curves',
    mapParams: (vals) => ({
      shadows: clampNum(firstSane(vals, -8, -50, 50), -50, 50),
      midtones: clampNum(firstSane(vals.slice(1), 10, -50, 50), -50, 50),
      highlights: clampNum(firstSane(vals.slice(2), 14, -50, 50), -50, 50),
    }),
  },
  {
    patterns: [/ADBE Color Balance/i],
    type: 'colorBalance',
    label: 'Color Balance',
    mapParams: (vals) => ({
      red: clampNum(firstSane(vals, 12, -100, 100), -100, 100),
      green: clampNum(firstSane(vals.slice(1), 0, -100, 100), -100, 100),
      blue: clampNum(firstSane(vals.slice(2), -10, -100, 100), -100, 100),
    }),
  },
  {
    patterns: [/ADBE Levels/i, /ADBE Pro Levels/i],
    type: 'levels',
    label: 'Levels',
    mapParams: (vals) => ({
      inBlack: clampNum(firstSane(vals, 12, 0, 128), 0, 128),
      inWhite: clampNum(firstSane(vals.slice(1), 242, 129, 255), 129, 255),
      gamma: clampNum(firstSane(vals.slice(2), 1.05, 0.3, 2.5), 0.3, 2.5),
    }),
  },
  {
    patterns: [/ADBE Tritone/i, /CC Toner/i],
    type: 'tritone',
    label: 'Tritone',
  },
  {
    patterns: [/ADBE Invert/i],
    type: 'invert',
    label: 'Invert',
    mapParams: (vals) => ({
      blend: clampNum(firstSane(vals, 100, 0, 100), 0, 100),
    }),
  },
  {
    patterns: [/ADBE Threshold/i],
    type: 'threshold',
    label: 'Threshold',
    mapParams: (vals) => ({
      level: clampNum(firstSane(vals, 128, 1, 254), 1, 254),
    }),
  },
  {
    patterns: [/ADBE Black & White/i, /ADBE Tint/i],
    type: 'blackAndWhite',
    label: 'Black & White',
  },
  {
    patterns: [/Deep Glow/i, /S_Glow/i, /OpticalGlow/i, /BCC.*Glow/i, /uni\.Glow/i, /ADBE Glo2/i, /ADBE Glow/i],
    type: 'advancedGlow',
    label: 'Advanced Glow',
    mapParams: (vals) => ({
      threshold: clampNum(firstSane(vals, 55, 5, 100), 0, 100),
      radius: clampNum(firstSane(vals.slice(1), 32, 2, 100), 0, 100),
      intensity: clampNum(firstSane(vals.slice(2), 110, 5, 250), 0, 250),
    }),
  },
  {
    patterns: [/CC Light Rays/i, /CC Light Sweep/i, /S_Rays/i, /Light Rays/i],
    type: 'lightRays',
    label: 'Light Rays',
  },
  {
    patterns: [/ADBE Lens Flare/i, /Optical Flares/i, /S_LensFlare/i],
    type: 'lensFlare',
    label: 'Lens Flare',
  },
  {
    patterns: [/S_Bloom/i, /BCC Bloom/i, /Bloom/i],
    type: 'bloom',
    label: 'Bloom',
  },
  {
    patterns: [/ADBE Drop Shadow/i, /BCC Drop Shadow/i],
    type: 'dropShadow',
    label: 'Drop Shadow',
    mapParams: (vals) => ({
      opacity: clampNum(firstSane(vals, 65, 0, 100), 0, 100),
      distance: clampNum(firstSane(vals.slice(1), 16, 0, 80), 0, 80),
      softness: clampNum(firstSane(vals.slice(2), 18, 0, 60), 0, 60),
    }),
  },
  {
    patterns: [/ADBE Outer Glow/i],
    type: 'outerGlow',
    label: 'Outer Glow',
  },
  {
    patterns: [/ADBE Ramp/i, /ADBE 4ColorGradient/i, /4-Color Gradient/i],
    type: 'gradientRamp',
    label: 'Gradient Ramp',
    mapParams: (vals) => ({
      mix: clampNum(firstSane(vals, 50, 0, 100), 0, 100),
      hueA: 210,
      hueB: 320,
    }),
  },
  {
    patterns: [/ADBE Turbulent Displace/i, /S_Distort/i],
    type: 'turbulentDisplace',
    label: 'Turbulent Displace',
    mapParams: (vals) => ({
      amount: clampNum(firstSane(vals, 28, 1, 100), 0, 100),
      size: clampNum(firstSane(vals.slice(1), 55, 10, 200), 10, 200),
      evolution: 45,
    }),
  },
  {
    patterns: [/ADBE Motion Tile/i, /S_Tile/i],
    type: 'motionTile',
    label: 'Motion Tile',
    mapParams: (vals) => ({
      scale: clampNum(firstSane(vals, 100, 25, 250), 25, 250),
      phase: clampNum(firstSane(vals.slice(1), 0, -100, 100), -100, 100),
      mirror: 1,
    }),
  },
  {
    patterns: [/CC Lens/i],
    type: 'ccLens',
    label: 'CC Lens',
    mapParams: (vals) => ({
      size: clampNum(firstSane(vals, 110, 10, 250), 10, 250),
      convergence: clampNum(firstSane(vals.slice(1), 55, -100, 100), -100, 100),
    }),
  },
  {
    patterns: [/ADBE Twirl/i],
    type: 'twirl',
    label: 'Twirl',
    mapParams: (vals) => ({
      angle: clampNum(firstSane(vals, 55, -360, 360), -360, 360),
      radius: clampNum(firstSane(vals.slice(1), 55, 10, 100), 10, 100),
    }),
  },
  {
    patterns: [/ADBE Wave Warp/i, /S_WarpWaves/i],
    type: 'waveWarp',
    label: 'Wave Warp',
  },
  {
    patterns: [/ADBE Ripple/i],
    type: 'ripple',
    label: 'Ripple',
  },
  {
    patterns: [/ADBE Mirror/i],
    type: 'mirror',
    label: 'Mirror',
  },
  {
    patterns: [/ADBE Optics Compensation/i, /Optics Compensation/i],
    type: 'opticsCompensation',
    label: 'Optics Compensation',
    mapParams: (vals) => ({
      fov: clampNum(firstSane(vals, 90, 0, 160), 0, 160),
      reverseLens: 1,
      centerX: 50,
      centerY: 50,
    }),
  },
  {
    patterns: [/ADBE Bulge/i, /ADBE Spherize/i, /S_WarpFishEye/i, /S_WarpTransform/i],
    type: 'zoomDistortion',
    label: 'Zoom Distortion',
    mapParams: (vals) => ({
      strength: clampNum(firstSane(vals, 35, -100, 100), -100, 100),
    }),
  },
  {
    patterns: [/ADBE Displacement Map/i],
    type: 'displacementMap',
    label: 'Displacement Map',
  },
  {
    patterns: [/Chromatic Aberration/i, /S_ChromaticAberration/i, /S_WarpChroma/i, /Quick Chromatic/i, /uni\.Chromatic/i, /BCC Chromatic/i],
    type: 'chromaticAberration',
    label: 'Chromatic Aberration',
    mapParams: (vals) => ({
      shift: clampNum(firstSane(vals, 7, 0.5, 30), 0, 30),
    }),
  },
  {
    patterns: [/ADBE Shift Channels/i, /Shift Channels/i],
    type: 'shiftChannels',
    label: 'Shift Channels',
    mapParams: () => ({ preset: 1, offset: 8, mix: 100 }),
  },
  {
    patterns: [/RGB Split/i, /S_ColorWarp/i],
    type: 'rgbSplit',
    label: 'RGB Split',
  },
  {
    patterns: [/S_TVDamage/i, /TVDamage/i, /VHS Cam/i],
    type: 'tvDamage',
    label: 'S_TVDamage (VHS Rewind)',
    mapParams: () => ({ fastForward: 60, vcrJitter: 45, scanlines: 70, staticNoise: 35 }),
  },
  {
    patterns: [/ADBE Posterize Time/i, /Posterize Time/i],
    type: 'posterizeTime',
    label: 'Posterize Time',
    mapParams: (vals) => ({
      fps: clampNum(firstSane(vals, 12, 1, 60), 1, 60),
    }),
  },
  {
    patterns: [/ADBE Timewarp/i, /Twixtor/i],
    type: 'timewarp',
    label: 'Timewarp / Twixtor',
    mapParams: (vals) => ({
      speed: clampNum(firstSane(vals, 65, 10, 300), 10, 300),
      pixelMotion: 1,
      motionBlur: 45,
    }),
  },
  {
    patterns: [/Glitch/i, /S_DigitalDamage/i, /Pixel Sorter/i, /uni\.Glitch/i, /BCC Glitch/i],
    type: 'glitch',
    label: 'Glitch',
  },
  {
    patterns: [/S_Shake/i, /BCC Camera Shake/i],
    type: 'motionBlur',
    label: 'Motion Blur (Shake)',
    mapParams: () => ({ shutter: 200, samples: 55 }),
    synthesizedPropKeyframes: () => ({
      posX: [
        { timeOffset: 0, value: -26, valueMode: 'delta', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.1, value: 24, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.22, value: -14, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.36, value: 7, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.55, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      posY: [
        { timeOffset: 0, value: 18, valueMode: 'delta', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.12, value: -16, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.28, value: 9, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.55, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
      rotation: [
        { timeOffset: 0, value: -2.8, valueMode: 'delta', interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
        { timeOffset: 0.16, value: 2.0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        { timeOffset: 0.55, value: 0, valueMode: 'delta', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
      ],
    }),
  },
  {
    patterns: [/S_VHS/i, /Universe VHS/i, /uni\.VHS/i, /ADBE VHS/i],
    type: 'vhs',
    label: 'VHS',
  },
  {
    patterns: [/MBL Looks/i, /Magic Bullet/i, /Lumetri/i, /ADBE Lumetri/i, /ADBE Colorama/i, /BCC Film/i, /S_FilmEffect/i],
    type: 'retroFilm',
    label: 'Retro Film Look',
  },
  {
    patterns: [/ADBE Add Grain/i, /VISINF Grain/i, /Film Grain/i],
    type: 'filmGrain',
    label: 'Film Grain',
  },
  {
    patterns: [/ADBE Noise/i, /ADBE Fractal Noise/i],
    type: 'noise',
    label: 'Noise',
  },
  {
    patterns: [/ADBE Mosaic/i],
    type: 'pixelate',
    label: 'Pixelate',
  },
  {
    patterns: [/ADBE Posterize/i],
    type: 'posterize',
    label: 'Posterize',
  },
  {
    patterns: [/ADBE Solarize/i],
    type: 'solarize',
    label: 'Solarize',
  },
  {
    patterns: [/ADBE Echo/i],
    type: 'echoTrail',
    label: 'Echo Trail',
  },
  {
    patterns: [/CC Halftone/i, /Halftone/i],
    type: 'halftone',
    label: 'Halftone',
  },
  {
    patterns: [/ADBE Shatter/i, /Shatter/i],
    type: 'shatter',
    label: 'Shatter',
    mapParams: (vals) => ({
      force: clampNum(firstSane(vals, 42, 0, 100), 0, 100),
      radius: clampNum(firstSane(vals.slice(1), 60, 10, 100), 10, 100),
      pieces: clampNum(firstSane(vals.slice(2), 18, 6, 36), 6, 36),
    }),
  },
  {
    patterns: [/ADBE Polytrace/i, /Polytrace/i, /Low Poly/i],
    type: 'polytrace',
    label: 'Polytrace',
    mapParams: (vals) => ({
      cellSize: clampNum(firstSane(vals, 32, 12, 96), 12, 96),
      jitter: clampNum(firstSane(vals.slice(1), 55, 0, 100), 0, 100),
    }),
  },
  {
    patterns: [/ADBE Card Wipe/i, /Card Wipe/i, /ADBE Card Dance/i],
    type: 'cardWipe',
    label: 'Card Wipe',
    mapParams: (vals) => ({
      completion: clampNum(firstSane(vals, 38, 0, 100), 0, 100),
      rows: clampNum(firstSane(vals.slice(1), 5, 2, 14), 2, 14),
      cols: clampNum(firstSane(vals.slice(2), 6, 2, 14), 2, 14),
    }),
  },
  {
    patterns: [/ADBE Time Slice/i, /Time Slice/i, /Slit Scan/i, /CC Time Blend/i],
    type: 'timeSlice',
    label: 'Time Slice',
    mapParams: (vals) => ({
      slices: clampNum(firstSane(vals, 10, 3, 24), 3, 24),
      delay: clampNum(firstSane(vals.slice(1), 4, 1, 15), 1, 15),
    }),
  },
  {
    patterns: [/ADBE Find Edges/i, /Find Edges/i],
    type: 'findEdges',
    label: 'Find Edges',
    mapParams: (vals) => ({
      strength: clampNum(firstSane(vals, 110, 10, 200), 10, 200),
      invert: clampNum(firstSane(vals.slice(1), 0, 0, 1), 0, 1),
    }),
  },
  {
    patterns: [/Vignette/i, /ADBE Vignette/i],
    type: 'vignette',
    label: 'Vignette',
  },
  {
    patterns: [/ADBE Cartoon/i],
    type: 'cartoon',
    label: 'Cartoon',
  },
];

function clampNum(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function firstSane(vals: number[], fallback: number, min: number, max: number): number {
  for (const v of vals) {
    if (Number.isFinite(v) && v >= min && v <= max) return v;
  }
  return fallback;
}

// -----------------------------------------------------------------------------
// Binary Adobe After Effects .ffx (RIFX / RIFF) Parser & Serializer
// -----------------------------------------------------------------------------

export interface RiffChunk {
  id: string;
  listType?: string;
  offset: number;
  size: number;
  data: Uint8Array;
  children: RiffChunk[];
}

export function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  for (let i = 0; i < len && start + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

export function findRiffRootOffset(bytes: Uint8Array): number {
  const limit = Math.min(bytes.byteLength - 12, 512);
  for (let i = 0; i <= limit; i++) {
    const tag = readAscii(bytes, i, 4);
    if (tag === 'RIFX' || tag === 'RIFF') {
      return i;
    }
  }
  return -1;
}

export function parseRiffChunks(
  view: DataView,
  bytes: Uint8Array,
  start: number,
  end: number,
  littleEndian: boolean,
  depth = 0
): RiffChunk[] {
  if (depth > 24) return [];
  const chunks: RiffChunk[] = [];
  let cursor = start;

  while (cursor + 8 <= end) {
    const id = readAscii(bytes, cursor, 4);
    if (!/^[\x20-\x7E]{4}$/.test(id)) break;
    const size = view.getUint32(cursor + 4, littleEndian);
    const payloadStart = cursor + 8;
    const payloadEnd = Math.min(end, payloadStart + size);

    if ((id === 'LIST' || id === 'RIFX' || id === 'RIFF') && payloadStart + 4 <= payloadEnd) {
      const listType = readAscii(bytes, payloadStart, 4);
      const children = parseRiffChunks(
        view,
        bytes,
        payloadStart + 4,
        payloadEnd,
        littleEndian,
        depth + 1
      );
      chunks.push({
        id,
        listType,
        offset: cursor,
        size,
        data: bytes.subarray(payloadStart, payloadEnd),
        children,
      });
    } else {
      chunks.push({
        id,
        offset: cursor,
        size,
        data: bytes.subarray(payloadStart, payloadEnd),
        children: [],
      });
    }

    const step = 8 + size + (size % 2);
    if (step <= 8 && size === 0) {
      cursor += 8;
    } else if (step < 8) {
      break;
    } else {
      cursor += step;
    }
  }

  return chunks;
}

export function decodeStringsFromChunk(data: Uint8Array): string[] {
  const out = new Set<string>();
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(data);
    for (const part of utf8.split(/\0+/)) {
      const s = part.trim();
      if (s.length >= 2 && /[\x20-\x7E]/.test(s)) out.add(s);
    }
  } catch {
    // ignore
  }
  // Also strip NUL bytes for UTF-16BE / UTF-16LE encoded Adobe match names & names
  if (data.byteLength >= 4) {
    let nulCount = 0;
    for (let i = 0; i < Math.min(data.byteLength, 64); i++) {
      if (data[i] === 0) nulCount++;
    }
    if (nulCount > data.byteLength * 0.25) {
      const compact = new Uint8Array(data.filter((b) => b !== 0));
      try {
        const s = new TextDecoder('latin1').decode(compact).trim();
        if (s.length >= 3 && /[A-Za-z0-9_ ]{3,}/.test(s)) out.add(s);
      } catch {
        // ignore
      }
    }
  }
  return Array.from(out);
}

export function readFloat64Values(data: Uint8Array, littleEndian: boolean): number[] {
  const out: number[] = [];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i + 8 <= data.byteLength; i += 8) {
    const v = view.getFloat64(i, littleEndian);
    if (Number.isFinite(v) && Math.abs(v) < 1e7) {
      out.push(v);
    }
  }
  return out;
}

export interface ParsedLdatKeyframe {
  time: number;
  values: number[];
  interpolation: InterpolationType;
  bezier: BezierHandles;
  valueMode?: 'absolute' | 'delta';
}

export function parseLdatKeyframes(
  listChunk: RiffChunk,
  littleEndian: boolean,
  dimCount: number,
  timeScaleHint = 0,
  cdatHint: number[] = []
): ParsedLdatKeyframe[] {
  const lhd3 = listChunk.children.find((c) => c.id === 'lhd3' || c.id === 'lhd2');
  const ldat = listChunk.children.find((c) => c.id === 'ldat');
  if (!ldat || ldat.data.byteLength < 16) return [];

  let count = 0;
  let itemSize = 0;
  if (lhd3 && lhd3.data.byteLength >= 8) {
    const lv = new DataView(lhd3.data.buffer, lhd3.data.byteOffset, lhd3.data.byteLength);
    const w0 = lv.getUint32(0, littleEndian);
    const w1 = lv.getUint32(4, littleEndian);
    if (w0 > 0 && w1 >= 16 && w0 * w1 <= ldat.data.byteLength) {
      count = w0;
      itemSize = w1;
    } else if (lhd3.data.byteLength >= 12) {
      const w2 = lv.getUint32(8, littleEndian);
      if (w1 > 0 && w2 >= 16 && w1 * w2 <= ldat.data.byteLength) {
        count = w1;
        itemSize = w2;
      } else if (lhd3.data.byteLength >= 16) {
        const w3 = lv.getUint32(12, littleEndian);
        if (w2 > 0 && w3 >= 16 && w2 * w3 <= ldat.data.byteLength) {
          count = w2;
          itemSize = w3;
        }
      }
    }
  }

  if (count === 0 || itemSize === 0) {
    const candidateStrides = [56, 8 + dimCount * 8 + 8, 48, 64, 72, 80, 96, 32, 40, 24];
    for (const s of candidateStrides) {
      if (s >= 16 && ldat.data.byteLength % s === 0) {
        itemSize = s;
        count = ldat.data.byteLength / s;
        break;
      }
    }
  }

  if (count === 0 || itemSize < 16) return [];

  const view = new DataView(ldat.data.buffer, ldat.data.byteOffset, ldat.data.byteLength);

  // Detect whether this ldat uses ALTEO Float64-seconds records vs real AE (int32 timeTick, uint32 timeScale) records.
  // Note: in big-endian RIFX, (timeTick=0, timeScale=600) looks like a subnormal Float64 (~3e-321), so check timeScale first!
  let isFloat64Seconds = true;
  for (let i = 0; i < count; i++) {
    const base = i * itemSize;
    if (base + 16 > ldat.data.byteLength) break;
    const tFloat = view.getFloat64(base, littleEndian);
    const recScale = view.getUint32(base + 4, littleEndian);
    const looksLikeAeTicks =
      recScale >= 24 &&
      recScale <= 600000 &&
      (tFloat === 0 || Math.abs(tFloat) < 1e-12);
    if (looksLikeAeTicks) {
      isFloat64Seconds = false;
      break;
    }
    if (!Number.isFinite(tFloat) || tFloat < -100 || tFloat > 3600) {
      isFloat64Seconds = false;
      break;
    }
  }

  if (isFloat64Seconds) {
    const results: ParsedLdatKeyframe[] = [];
    for (let i = 0; i < count; i++) {
      const base = i * itemSize;
      if (base + 16 > ldat.data.byteLength) break;
      const tFloat = view.getFloat64(base, littleEndian);
      const values: number[] = [];
      for (let d = 0; d < dimCount; d++) {
        const off = base + 8 + d * 8;
        if (off + 8 <= base + itemSize) {
          const val = view.getFloat64(off, littleEndian);
          if (Number.isFinite(val) && Math.abs(val) < 1e6) values.push(val);
        }
      }
      if (values.length === 0) continue;

      let interpolation: InterpolationType = 'easyEase';
      let valueMode: 'absolute' | 'delta' | undefined;
      const flagOff = base + 8 + dimCount * 8;
      if (flagOff < base + itemSize) {
        const code = ldat.data[flagOff];
        if (code === 1) interpolation = 'linear';
        else if (code === 2) interpolation = 'hold';
        else if (code === 3) interpolation = 'bezier';
        else if (code === 4) interpolation = 'easeIn';
        else if (code === 5) interpolation = 'easeOut';
        else if (code === 6) interpolation = 'overshoot';
      }
      if (flagOff + 1 < base + itemSize) {
        const vm = ldat.data[flagOff + 1];
        if (vm === 1) valueMode = 'delta';
        else if (vm === 0) valueMode = 'absolute';
      }

      let bezier: BezierHandles = [...INTERPOLATION_PRESETS[interpolation].bezier] as BezierHandles;
      const bezOff = flagOff + 8;
      if (bezOff + 32 <= base + itemSize) {
        const cx1 = view.getFloat64(bezOff, littleEndian);
        const cy1 = view.getFloat64(bezOff + 8, littleEndian);
        const cx2 = view.getFloat64(bezOff + 16, littleEndian);
        const cy2 = view.getFloat64(bezOff + 24, littleEndian);
        if (
          Number.isFinite(cx1) &&
          Number.isFinite(cy1) &&
          Number.isFinite(cx2) &&
          Number.isFinite(cy2) &&
          cx1 >= 0 &&
          cx1 <= 1 &&
          cx2 >= 0 &&
          cx2 <= 1 &&
          Math.abs(cy1) <= 3 &&
          Math.abs(cy2) <= 3 &&
          (cx1 !== 0 || cy1 !== 0 || cx2 !== 0 || cy2 !== 0)
        ) {
          bezier = [
            Number(cx1.toFixed(4)),
            Number(cy1.toFixed(4)),
            Number(cx2.toFixed(4)),
            Number(cy2.toFixed(4)),
          ];
        }
      }
      results.push({ time: Math.max(0, tFloat), values, interpolation, bezier, valueMode });
    }
    return results.sort((a, b) => a.time - b.time);
  }

  // Real AE binary ldat layout: int32 timeTicks at +0 + uint32 timeScale at +4 + flags + float64 values & temporal ease
  const rawRecords: Array<{ time: number; base: number; isHold: boolean; isLinear: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const base = i * itemSize;
    if (base + 16 > ldat.data.byteLength) break;
    const timeTick = view.getInt32(base, littleEndian);
    const recScale = view.getUint32(base + 4, littleEndian);
    const scale = recScale >= 1 && recScale <= 600000 ? recScale : timeScaleHint >= 24 ? timeScaleHint : 0;
    if (scale <= 0) continue;
    const tSec = Math.max(0, timeTick / scale);
    const flagByteA = ldat.data[base + 10] ?? 0;
    const flagByteB = ldat.data[base + 11] ?? 0;
    const isHold = flagByteA === 3 || flagByteB === 3;
    const isLinear = flagByteA === 1 && flagByteB === 1;
    rawRecords.push({ time: tSec, base, isHold, isLinear });
  }
  if (rawRecords.length === 0) return [];

  // Determine which float64 slot holds the actual property value(s) vs temporal ease (inSpeed, inInf, outSpeed, outInf)
  const valWidth = dimCount * 8;
  const candidateRelOffsets: number[] = [];
  for (let rel = 16; rel + valWidth <= itemSize; rel += 8) {
    candidateRelOffsets.push(rel);
  }
  if (candidateRelOffsets.length === 0 && itemSize >= 16) {
    candidateRelOffsets.push(Math.max(8, itemSize - valWidth));
  }

  let bestValueRel = candidateRelOffsets[candidateRelOffsets.length - 1] ?? 16;
  let bestScore = -Infinity;

  for (const rel of candidateRelOffsets) {
    const col0Vals: number[] = [];
    let valid = true;
    for (const rec of rawRecords) {
      for (let d = 0; d < dimCount; d++) {
        const v = view.getFloat64(rec.base + rel + d * 8, littleEndian);
        if (!Number.isFinite(v) || Math.abs(v) > 100000) {
          valid = false;
          break;
        }
        if (d === 0) col0Vals.push(v);
      }
      if (!valid) break;
    }
    if (!valid || col0Vals.length === 0) continue;

    let score = 0;
    const minV = Math.min(...col0Vals);
    const maxV = Math.max(...col0Vals);
    const spanV = maxV - minV;

    // Matching cdat static value is a strong signal
    if (cdatHint.length > 0 && col0Vals.some((v) => Math.abs(v - cdatHint[0]) < 1e-3)) {
      score += 50;
    }
    // Varying values (e.g. 0 -> 1.8 -> 0 or 100 -> 135 -> 100) are values, not constant 0.3333 ease influences
    if (spanV > 1e-4) score += 20;
    // Ease influences almost always sit in [0.05, 1.0] (like 0.333333 or 0.166667); real values often start at 0 or exceed 1
    const allLookLikeEaseInfluence = col0Vals.every(
      (v) => v >= 0.05 && v <= 1.0001 && (Math.abs(v - 1 / 3) < 0.02 || Math.abs(v - 1 / 6) < 0.02 || v > 0.05)
    );
    if (!allLookLikeEaseInfluence) score += 15;
    if (col0Vals.some((v) => Math.abs(v) < 1e-6)) score += 12;
    if (col0Vals.some((v) => v > 1.01)) score += 15;
    // Slight preference for canonical AE head (+16) or tail (itemSize - valWidth)
    if (rel === 16 || rel === itemSize - valWidth) score += 4;

    if (score > bestScore) {
      bestScore = score;
      bestValueRel = rel;
    }
  }

  // Gather values and ease floats for each record
  const rawParsed = rawRecords.map((rec) => {
    const values: number[] = [];
    for (let d = 0; d < dimCount; d++) {
      values.push(view.getFloat64(rec.base + bestValueRel + d * 8, littleEndian));
    }

    const easeSlots: number[] = [];
    for (let rel = 16; rel + 8 <= itemSize; rel += 8) {
      if (rel >= bestValueRel && rel < bestValueRel + valWidth) continue;
      const eVal = view.getFloat64(rec.base + rel, littleEndian);
      if (Number.isFinite(eVal) && Math.abs(eVal) <= 10000) {
        easeSlots.push(eVal);
      }
    }

    const easeInfs = easeSlots
      .filter((v) => v >= 0.05 && v <= 1.0)
      .map((v) => clampNum(v, 0.05, 0.98));

    return {
      time: rec.time,
      values,
      isHold: rec.isHold,
      isLinear: rec.isLinear,
      easeInfs,
      easeSlots,
    };
  });

  rawParsed.sort((a, b) => a.time - b.time);

  return rawParsed.map((cur, idx) => {
    const next = rawParsed[idx + 1];
    let interpolation: InterpolationType = 'easyEase';
    let bezier: BezierHandles = [...INTERPOLATION_PRESETS.easyEase.bezier] as BezierHandles;

    if (cur.isHold) {
      interpolation = 'hold';
      bezier = [0, 0, 0, 0];
    } else if (cur.isLinear && (!next || next.isLinear)) {
      interpolation = 'linear';
      bezier = [0, 0, 1, 1];
    } else if (cur.easeInfs.length >= 2 || (next && next.easeInfs.length >= 1)) {
      const outInf = cur.easeInfs[cur.easeInfs.length - 1] ?? cur.easeInfs[0] ?? 0.42;
      const inInf = next?.easeInfs[0] ?? cur.easeInfs[0] ?? 0.42;
      const cx1 = Number(clampNum(outInf, 0.05, 0.98).toFixed(3));
      const cx2 = Number(clampNum(1 - inInf, 0.02, 0.95).toFixed(3));
      let cy1 = 0;
      let cy2 = 1;
      if (next && next.time > cur.time + 1e-4 && cur.easeSlots.length >= 4 && next.easeSlots.length >= 2) {
        const dv = (next.values[0] ?? 0) - (cur.values[0] ?? 0);
        const dt = next.time - cur.time;
        if (Math.abs(dv) > 1e-4) {
          const outSpeed = cur.easeSlots[2] ?? 0;
          const inSpeed = next.easeSlots[0] ?? 0;
          if (Math.abs(outSpeed) > 1e-4 && Math.abs(outSpeed) < 1000) {
            cy1 = Number(clampNum((outSpeed * dt * cx1) / dv, -1.5, 2.5).toFixed(3));
          }
          if (Math.abs(inSpeed) > 1e-4 && Math.abs(inSpeed) < 1000) {
            cy2 = Number(clampNum(1 - (inSpeed * dt * (1 - cx2)) / dv, -1.5, 2.5).toFixed(3));
          }
        }
      }
      interpolation = 'bezier';
      bezier = [cx1, cy1, cx2, cy2];
    }

    return { time: cur.time, values: cur.values, interpolation, bezier };
  });
}

export function scanAsciiMatchTokens(bytes: Uint8Array): string[] {
  const found = new Set<string>();
  const regex =
    /(?:ADBE [A-Za-z0-9 &/_()-]{2,48}|S_[A-Za-z0-9_]{2,32}|BCC [A-Za-z0-9 ]{2,32}|Twixtor[A-Za-z0-9 ]{0,20}|Deep Glow|Optical Flares|OpticalGlow|RSMB[A-Za-z0-9 ]{0,20}|Universe [A-Za-z0-9 ]{2,28}|uni\.[A-Za-z0-9_]+|Magic Bullet[A-Za-z0-9 ]{0,20}|MBL[A-Za-z0-9 ]{0,20}|CC [A-Za-z0-9 ]{2,28}|Card Wipe|Polytrace|Time Slice|Find Edges|Shatter)/g;

  const rawText = new TextDecoder('latin1').decode(bytes);
  let m: RegExpExecArray | null;
  while ((m = regex.exec(rawText)) !== null) {
    found.add(m[0].trim());
  }

  // UTF-16 strings (ASCII chars interleaved with NULs): scan each byte parity separately so
  // neighbouring chunk ids / strings never get glued onto a match name.
  for (const parity of [0, 1]) {
    const half = new Uint8Array(Math.ceil((bytes.length - parity) / 2));
    for (let i = parity, j = 0; i < bytes.length; i += 2, j++) half[j] = bytes[i];
    const halfText = new TextDecoder('latin1').decode(half);
    regex.lastIndex = 0;
    while ((m = regex.exec(halfText)) !== null) {
      found.add(m[0].trim());
    }
  }
  regex.lastIndex = 0;

  return Array.from(found);
}

export function detectWiggleExpression(bytes: Uint8Array): { freq: number; amp: number } | null {
  const texts = [
    new TextDecoder('utf-8', { fatal: false }).decode(bytes),
    new TextDecoder('latin1').decode(bytes.filter((b) => b !== 0)),
  ];
  for (const text of texts) {
    const m = text.match(/wiggle\(\s*([0-9]+(?:\.[0-9]+)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (m) {
      return { freq: clampNum(Number(m[1]), 0.5, 30), amp: clampNum(Number(m[2]), 1, 250) };
    }
  }
  return null;
}

export function buildWiggleKeyframes(
  freq: number,
  amp: number,
  duration = 1.2,
  valueMode: 'absolute' | 'delta' = 'delta'
): FfxKeyframeTemplate[] {
  const steps = Math.max(4, Math.min(16, Math.round(duration * freq * 2)));
  const kfs: FfxKeyframeTemplate[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = Number(((i / steps) * duration).toFixed(3));
    const wave = i === steps ? 0 : Math.sin(i * 2.15) * amp * (1 - (i / steps) * 0.25);
    kfs.push({
      timeOffset: t,
      value: Number(wave.toFixed(2)),
      valueMode,
      interpolation: 'easyEase',
      bezier: [0.42, 0, 0.58, 1],
    });
  }
  return kfs;
}

export function collectStreamDataFromSubtree(
  chunk: RiffChunk,
  littleEndian: boolean
): {
  staticVals: number[];
  parsedKfs: ParsedLdatKeyframe[];
  expressions: Uint8Array[];
} {
  let staticVals: number[] = [];
  let parsedKfs: ParsedLdatKeyframe[] = [];
  const expressions: Uint8Array[] = [];
  let timeScaleHint = 0;

  const inspect = (node: RiffChunk) => {
    if (node.id === 'tdb4' && node.data.byteLength >= 16) {
      const dv = new DataView(node.data.buffer, node.data.byteOffset, node.data.byteLength);
      for (const off of [16, 20, 24, 40, 12, 4]) {
        if (off + 4 <= node.data.byteLength) {
          const ts = dv.getUint32(off, littleEndian);
          if (ts >= 24 && ts <= 600000) {
            timeScaleHint = ts;
            break;
          }
        }
      }
    }
    if (node.id === 'cdat' && staticVals.length === 0) {
      staticVals = readFloat64Values(node.data, littleEndian);
    }
    if ((node.id === 'list' || node.listType === 'list' || node.listType === 'Kfrm') && parsedKfs.length === 0) {
      const dim = Math.max(1, Math.min(3, staticVals.length || 1));
      parsedKfs = parseLdatKeyframes(node, littleEndian, dim, timeScaleHint, staticVals);
    }
    if (node.id === 'utf8' || node.id === 'Utf8') {
      expressions.push(node.data);
    }
    // Descend into tdbs / Kfrm / list containers, but not unrelated nested tdgp groups
    if (
      node === chunk ||
      node.listType === 'tdbs' ||
      node.listType === 'Kfrm' ||
      node.listType === 'list' ||
      node.id === 'list'
    ) {
      for (const child of node.children) inspect(child);
    }
  };

  inspect(chunk);
  return { staticVals, parsedKfs, expressions };
}

export function parseBinaryFfxBuffer(buffer: ArrayBuffer, fileName: string): AlteoFfxPreset {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 12) {
    throw new Error('File is too small to be a valid After Effects .ffx preset.');
  }

  const rootOffset = findRiffRootOffset(bytes);
  if (rootOffset < 0) {
    throw new Error('Not a binary RIFX/RIFF After Effects .ffx container.');
  }

  const magic = readAscii(bytes, rootOffset, 4);
  const littleEndian = magic === 'RIFF';
  const view = new DataView(buffer);
  const rootChunks = parseRiffChunks(view, bytes, rootOffset + 12, bytes.byteLength, littleEndian);

  const rawMatchNames = new Set<string>(scanAsciiMatchTokens(bytes));
  const effects: FfxEffectTemplate[] = [];
  const propertyKeyframes: Partial<Record<AnimatablePropertyKey, FfxKeyframeTemplate[]>> = {};
  let timeRemap: Partial<TimeRemapSettings> | undefined;
  const warnings: string[] = [];
  const seenEffectTypes = new Set<EffectType>();
  const effectByType = new Map<EffectType, FfxEffectTemplate>();
  let maxDuration = 0.8;

  const handledCompositeTokens = new Set<string>();
  const processMatchAndStream = (
    matchName: string,
    streamNode: RiffChunk
  ) => {
    if (!matchName) return;
    rawMatchNames.add(matchName);
    const { staticVals, parsedKfs, expressions } = collectStreamDataFromSubtree(
      streamNode,
      littleEndian
    );

    if (parsedKfs.length > 0) {
      const span = parsedKfs[parsedKfs.length - 1].time - parsedKfs[0].time;
      if (span > maxDuration) maxDuration = span;
    }

    const exprBytes = expressions.find((b) => detectWiggleExpression(b) !== null);
    const wig = exprBytes ? detectWiggleExpression(exprBytes) : null;

    const toFfxTemplates = (
      kfs: ParsedLdatKeyframe[],
      mapVal: (k: ParsedLdatKeyframe, idx: number) => number,
      defaultMode: 'absolute' | 'delta'
    ): FfxKeyframeTemplate[] => {
      const sortedKfs = [...kfs].sort((a, b) => a.time - b.time);
      const baseT = sortedKfs[0].time;
      return sortedKfs.map((k, idx) => ({
        timeOffset: Number((k.time - baseT).toFixed(4)),
        value: mapVal(k, idx),
        valueMode: k.valueMode ?? defaultMode,
        interpolation: k.interpolation,
        bezier: k.bezier ? ([...k.bezier] as BezierHandles) : INTERPOLATION_PRESETS[k.interpolation].bezier,
      }));
    };

    const ensureEffectParam = (
      fxType: EffectType,
      sourceMatchName: string,
      paramKey: string,
      staticVal: number | undefined,
      kfs: ParsedLdatKeyframe[]
    ) => {
      const def = getEffectDefinition(fxType);
      if (!def) return;
      const spec = def.params.find((p) => p.key === paramKey) || def.params[0];
      if (!spec) return;

      let tpl = effectByType.get(fxType);
      if (!tpl) {
        const defaults: Record<string, number> = {};
        for (const p of def.params) defaults[p.key] = p.defaultValue;
        tpl = {
          type: fxType,
          name: def.name,
          sourceMatchName,
          params: defaults,
        };
        effects.push(tpl);
        effectByType.set(fxType, tpl);
        seenEffectTypes.add(fxType);
      }
      if (staticVal !== undefined && Number.isFinite(staticVal)) {
        tpl.params[spec.key] = clampNum(staticVal, spec.min, spec.max);
      }
      if (kfs.length > 0) {
        if (!tpl.paramKeyframes) tpl.paramKeyframes = {};
        tpl.paramKeyframes[spec.key] = toFfxTemplates(
          kfs,
          (k) => clampNum(Number((k.values[0] ?? spec.defaultValue).toFixed(3)), spec.min, spec.max),
          'absolute'
        );
      }
    };

    // 1. Layer Transform, Time Remapping & Speed tracks
    if (/^ADBE Position_1$/i.test(matchName) && parsedKfs.length > 0) {
      const useRawDelta = parsedKfs[0].valueMode === 'delta';
      const baseY = useRawDelta ? 0 : parsedKfs[0].values[0] ?? 0;
      propertyKeyframes.posY = toFfxTemplates(
        parsedKfs,
        (k) => Number(((k.values[0] ?? baseY) - baseY).toFixed(2)),
        'delta'
      );
    } else if (/ADBE Position|ADBE Geometry2-0002/i.test(matchName)) {
      if (parsedKfs.length > 0) {
        const useRawDelta = parsedKfs[0].valueMode === 'delta';
        const baseX = useRawDelta ? 0 : parsedKfs[0].values[0] ?? 0;
        const baseY = useRawDelta ? 0 : parsedKfs[0].values[1] ?? 0;
        propertyKeyframes.posX = toFfxTemplates(
          parsedKfs,
          (k) => Number(((k.values[0] ?? baseX) - baseX).toFixed(2)),
          'delta'
        );
        if (parsedKfs[0].values.length > 1) {
          propertyKeyframes.posY = toFfxTemplates(
            parsedKfs,
            (k) => Number(((k.values[1] ?? baseY) - baseY).toFixed(2)),
            'delta'
          );
        }
      } else if (wig) {
        propertyKeyframes.posX = buildWiggleKeyframes(wig.freq, wig.amp, 1.2, 'delta');
        propertyKeyframes.posY = buildWiggleKeyframes(wig.freq * 1.15, wig.amp * 0.85, 1.2, 'delta');
        warnings.push(`Converted AE wiggle(${wig.freq}, ${wig.amp}) expression on Position into editable keyframes.`);
      }
    } else if (/^ADBE Scale_Y$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.scaleY = toFfxTemplates(
        parsedKfs,
        (k) => clampNum(Number((k.values[0] ?? 100).toFixed(2)), 0, 500),
        'absolute'
      );
    } else if (/ADBE Scale|ADBE Geometry2-0003|ADBE Geometry2-0004/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.scaleX = toFfxTemplates(
        parsedKfs,
        (k) => clampNum(Number((k.values[0] ?? 100).toFixed(2)), 0, 500),
        'absolute'
      );
      if (parsedKfs[0].values.length > 1 || !propertyKeyframes.scaleY) {
        propertyKeyframes.scaleY = toFfxTemplates(
          parsedKfs,
          (k) => clampNum(Number((k.values[1] ?? k.values[0] ?? 100).toFixed(2)), 0, 500),
          'absolute'
        );
      }
    } else if (/^ADBE Rotate X$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.rotateX = toFfxTemplates(parsedKfs, (k) => Number((k.values[0] ?? 0).toFixed(2)), 'delta');
    } else if (/^ADBE Rotate Y$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.rotateY = toFfxTemplates(parsedKfs, (k) => Number((k.values[0] ?? 0).toFixed(2)), 'delta');
    } else if (/ADBE Rotate Z|ADBE Orientation|ADBE Geometry2-0007/i.test(matchName)) {
      if (parsedKfs.length > 0) {
        const useRawDelta = parsedKfs[0].valueMode === 'delta';
        const baseR = useRawDelta ? 0 : parsedKfs[0].values[0] ?? 0;
        propertyKeyframes.rotation = toFfxTemplates(
          parsedKfs,
          (k) => Number(((k.values[0] ?? baseR) - baseR).toFixed(2)),
          'delta'
        );
      } else if (wig) {
        propertyKeyframes.rotation = buildWiggleKeyframes(wig.freq, Math.min(25, wig.amp), 1.2, 'delta');
        warnings.push(`Converted AE wiggle(${wig.freq}, ${wig.amp}) on Rotation into keyframes.`);
      }
    } else if (/ADBE Opacity|ADBE Geometry2-0008/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.opacity = toFfxTemplates(
        parsedKfs,
        (k) => clampNum(Number((k.values[0] ?? 100).toFixed(2)), 0, 100),
        'absolute'
      );
    } else if (/^ADBE Anchor Point_1$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.anchorY = toFfxTemplates(parsedKfs, (k) => Number((k.values[0] ?? 0).toFixed(2)), 'absolute');
    } else if (/^ADBE Anchor Point$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.anchorX = toFfxTemplates(parsedKfs, (k) => Number((k.values[0] ?? 0).toFixed(2)), 'absolute');
    } else if (/^ADBE Layer Blur$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.blur = toFfxTemplates(parsedKfs, (k) => clampNum(Number((k.values[0] ?? 0).toFixed(2)), 0, 100), 'absolute');
    } else if (/^ADBE Layer Glow$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.glow = toFfxTemplates(parsedKfs, (k) => clampNum(Number((k.values[0] ?? 0).toFixed(2)), 0, 100), 'absolute');
    } else if (/^ADBE Text Tracking$/i.test(matchName) && parsedKfs.length > 0) {
      propertyKeyframes.tracking = toFfxTemplates(parsedKfs, (k) => Number((k.values[0] ?? 0).toFixed(2)), 'absolute');
    } else if (/ADBE Time Remapping/i.test(matchName) || (/^(?:timeRemap)$/i.test(matchName) && parsedKfs.length > 0)) {
      timeRemap = {
        enabled: true,
        frameBlending: true,
        rampPreset: 'constant',
      };
      if (parsedKfs.length > 0) {
        propertyKeyframes.timeRemap = toFfxTemplates(
          parsedKfs,
          (k) => Math.max(0, Number((k.values[0] ?? 0).toFixed(4))),
          'absolute'
        );
      }
    } else if (/Twixtor|ADBE Timewarp/i.test(matchName) || (/^speed$/i.test(matchName) && parsedKfs.length > 0)) {
      timeRemap = {
        enabled: true,
        frameBlending: true,
        rampPreset: parsedKfs.length > 0 ? 'constant' : 'velocity',
      };
      if (parsedKfs.length > 0) {
        propertyKeyframes.speed = toFfxTemplates(
          parsedKfs,
          (k) => {
            const raw = k.values[0] ?? 1;
            const normSpeed = Math.abs(raw) > 5 ? raw / 100 : raw;
            return clampNum(Number(normSpeed.toFixed(3)), -4, 4);
          },
          'absolute'
        );
      }
    }

    // 2. Effect match names + nested child parameter streams (e.g. ADBE Glo2-0001)
    const childParamMatch = matchName.match(/-(\d{4})$/);
    const childParamNumber = childParamMatch ? parseInt(childParamMatch[1], 10) : 0;

    // 2a. Composite Color Correction matchers (multi-effect / multi-stream CC reconstruction)
    if (/ADBE Brightness & Contrast/i.test(matchName)) {
      handledCompositeTokens.add(matchName);
      if (childParamNumber === 1) {
        ensureEffectParam('brightness', matchName, 'value', staticVals[0], parsedKfs);
      } else if (childParamNumber === 2) {
        ensureEffectParam('contrast', matchName, 'value', staticVals[0], parsedKfs);
      } else {
        if (staticVals.length >= 1) ensureEffectParam('brightness', matchName, 'value', staticVals[0], parsedKfs);
        if (staticVals.length >= 2) ensureEffectParam('contrast', matchName, 'value', staticVals[1], []);
        if (staticVals.length === 0 && parsedKfs.length === 0) {
          ensureEffectParam('brightness', matchName, 'value', undefined, []);
          ensureEffectParam('contrast', matchName, 'value', undefined, []);
        }
      }
      return;
    }

    if (/ADBE Hue\/Saturation|ADBE HueSat|S_HueSatBright/i.test(matchName)) {
      handledCompositeTokens.add(matchName);
      if (childParamNumber === 1 || childParamNumber === 3 || childParamNumber === 6) {
        ensureEffectParam('hue', matchName, 'angle', staticVals[0], parsedKfs);
      } else if (childParamNumber === 2 || childParamNumber === 4 || childParamNumber === 7) {
        ensureEffectParam('saturation', matchName, 'value', staticVals[0], parsedKfs);
      } else if (childParamNumber === 5 || childParamNumber === 8) {
        ensureEffectParam('brightness', matchName, 'value', staticVals[0], parsedKfs);
      } else {
        ensureEffectParam('saturation', matchName, 'value', staticVals[1] ?? staticVals[0], parsedKfs);
        if (staticVals.length >= 1 && Math.abs(staticVals[0]) > 0.5) {
          ensureEffectParam('hue', matchName, 'angle', staticVals[0], []);
        }
        if (staticVals.length >= 3 && Math.abs(staticVals[2]) > 0.5) {
          ensureEffectParam('brightness', matchName, 'value', staticVals[2], []);
        }
      }
      return;
    }

    if (/ADBE Lumetri/i.test(matchName)) {
      handledCompositeTokens.add(matchName);
      if (childParamNumber === 2 || childParamNumber === 3) {
        ensureEffectParam('temperature', matchName, 'warmth', staticVals[0], parsedKfs);
      } else if (childParamNumber === 4) {
        ensureEffectParam('tint', matchName, 'tint', staticVals[0], parsedKfs);
      } else if (childParamNumber === 5) {
        ensureEffectParam('saturation', matchName, 'value', staticVals[0], parsedKfs);
      } else if (childParamNumber === 7 || childParamNumber === 8) {
        ensureEffectParam('exposure', matchName, 'ev', staticVals[0], parsedKfs);
      } else if (childParamNumber === 9) {
        ensureEffectParam('contrast', matchName, 'value', staticVals[0], parsedKfs);
      } else {
        ensureEffectParam('exposure', matchName, 'ev', 0.25, []);
        ensureEffectParam('contrast', matchName, 'value', 16, []);
        ensureEffectParam('saturation', matchName, 'value', 18, []);
        ensureEffectParam('curves', matchName, 'highlights', 12, []);
      }
      return;
    }

    for (const rule of AE_EFFECT_MAPPINGS) {
      if (!rule.patterns.some((re) => re.test(matchName))) continue;
      const def = getEffectDefinition(rule.type);

      if (!seenEffectTypes.has(rule.type)) {
        seenEffectTypes.add(rule.type);
        const defaults: Record<string, number> = {};
        for (const p of def?.params || []) defaults[p.key] = p.defaultValue;
        const mappedParams = rule.mapParams ? { ...defaults, ...rule.mapParams(staticVals) } : defaults;

        const paramKfs: Record<string, FfxKeyframeTemplate[]> = {};
        if (parsedKfs.length > 0 && def && def.params[0]) {
          const targetParam =
            childParamNumber >= 1
              ? def.params[Math.min(def.params.length - 1, childParamNumber - 1)]
              : def.params[0];
          paramKfs[targetParam.key] = toFfxTemplates(
            parsedKfs,
            (k) => clampNum(k.values[0] ?? targetParam.defaultValue, targetParam.min, targetParam.max),
            'absolute'
          );
        }

        const tpl: FfxEffectTemplate = {
          type: rule.type,
          name: def?.name || rule.label,
          sourceMatchName: matchName,
          params: mappedParams,
          paramKeyframes: Object.keys(paramKfs).length > 0 ? paramKfs : undefined,
        };
        effects.push(tpl);
        effectByType.set(rule.type, tpl);

        if (rule.synthesizedPropKeyframes) {
          const extra = rule.synthesizedPropKeyframes();
          for (const [pk, kfs] of Object.entries(extra)) {
            const key = pk as AnimatablePropertyKey;
            if (!propertyKeyframes[key] && kfs) propertyKeyframes[key] = kfs;
          }
        }
      } else if ((parsedKfs.length > 0 || staticVals.length > 0) && def && def.params.length > 0) {
        const existingFx = effectByType.get(rule.type);
        if (existingFx) {
          const paramIdx =
            childParamNumber >= 1
              ? Math.min(def.params.length - 1, childParamNumber - 1)
              : 0;
          const targetParam = def.params[paramIdx];
          if (staticVals.length > 0) {
            const sane = firstSane(
              staticVals,
              targetParam.defaultValue,
              targetParam.min,
              targetParam.max
            );
            existingFx.params[targetParam.key] = clampNum(sane, targetParam.min, targetParam.max);
          }
          if (parsedKfs.length > 0) {
            if (!existingFx.paramKeyframes) existingFx.paramKeyframes = {};
            if (!existingFx.paramKeyframes[targetParam.key]) {
              existingFx.paramKeyframes[targetParam.key] = toFfxTemplates(
                parsedKfs,
                (k) =>
                  clampNum(
                    k.values[0] ?? targetParam.defaultValue,
                    targetParam.min,
                    targetParam.max
                  ),
                'absolute'
              );
            }
          }
        }
      }
      break;
    }
  };

  // Recursive walker supporting BOTH self-contained LISTs and AE paired sibling [tdmn -> (optional tdsn) -> LIST 'tdbs']
  const walkTree = (chunk: RiffChunk) => {
    const tdmnOwn = chunk.children
      .filter((c) => c.id === 'tdmn')
      .flatMap((c) => decodeStringsFromChunk(c.data))[0];
    const tdsnOwn = chunk.children
      .filter((c) => c.id === 'tdsn')
      .flatMap((c) => decodeStringsFromChunk(c.data))[0];
    const ownName = tdmnOwn || tdsnOwn;

    if (ownName) {
      processMatchAndStream(ownName, chunk);
    }

    let pendingSiblingMatchName = '';
    for (const child of chunk.children) {
      if (child.id === 'tdmn') {
        const decoded = decodeStringsFromChunk(child.data)[0];
        if (decoded) {
          pendingSiblingMatchName = decoded === ownName ? '' : decoded;
          rawMatchNames.add(decoded);
        }
      } else if (child.id === 'tdsn') {
        const decoded = decodeStringsFromChunk(child.data)[0];
        if (decoded && !pendingSiblingMatchName && decoded !== ownName) {
          pendingSiblingMatchName = decoded;
        }
      } else if (child.id === 'LIST') {
        if (pendingSiblingMatchName && child.listType === 'tdbs') {
          processMatchAndStream(pendingSiblingMatchName, child);
          pendingSiblingMatchName = '';
        } else if (child.listType !== 'tdsn') {
          pendingSiblingMatchName = '';
        }
        walkTree(child);
      }
    }
  };

  let metaOverride: {
    name?: string;
    description?: string;
    timeRemap?: Partial<TimeRemapSettings>;
    textPreset?: TextPresetId;
  } | null = null;

  for (const root of rootChunks) {
    if (root.id === 'AlTo') {
      try {
        const json = JSON.parse(new TextDecoder('utf-8').decode(root.data));
        if (json && typeof json === 'object') {
          metaOverride = json;
        }
      } catch {
        // ignore malformed metadata chunk
      }
    } else {
      walkTree(root);
    }
  }

  if (metaOverride?.timeRemap) {
    timeRemap = { ...(timeRemap || {}), ...metaOverride.timeRemap };
  }

  // Fallback token scan across whole binary only for match names missed by chunk structure
  const allNames = Array.from(rawMatchNames);
  for (const token of allNames) {
    if (handledCompositeTokens.has(token)) continue;
    if (/ADBE Time Remapping/i.test(token) && !timeRemap) {
      timeRemap = { enabled: true, frameBlending: true, rampPreset: 'constant' };
    } else if (/Twixtor|ADBE Timewarp/i.test(token) && !timeRemap) {
      timeRemap = { enabled: true, frameBlending: true, rampPreset: 'velocity' };
    }
    for (const rule of AE_EFFECT_MAPPINGS) {
      if (rule.patterns.some((re) => re.test(token)) && !seenEffectTypes.has(rule.type)) {
        seenEffectTypes.add(rule.type);
        const def = getEffectDefinition(rule.type);
        const params: Record<string, number> = {};
        for (const p of def?.params || []) params[p.key] = p.defaultValue;
        effects.push({
          type: rule.type,
          name: def?.name || rule.label,
          sourceMatchName: token,
          params,
        });
        if (rule.synthesizedPropKeyframes) {
          const extra = rule.synthesizedPropKeyframes();
          for (const [pk, kfs] of Object.entries(extra)) {
            const key = pk as AnimatablePropertyKey;
            if (!propertyKeyframes[key] && kfs) propertyKeyframes[key] = kfs;
          }
        }
      }
    }
  }

  // Whole-file wiggle expression fallback
  if (Object.keys(propertyKeyframes).length === 0) {
    const globalWig = detectWiggleExpression(bytes);
    if (globalWig) {
      propertyKeyframes.posX = buildWiggleKeyframes(globalWig.freq, globalWig.amp, 1.2, 'delta');
      propertyKeyframes.posY = buildWiggleKeyframes(globalWig.freq * 1.1, globalWig.amp * 0.8, 1.2, 'delta');
      warnings.push(`Translated wiggle(${globalWig.freq}, ${globalWig.amp}) expression into keyframes.`);
    }
  }

  const baseName =
    metaOverride?.name ||
    fileName.replace(/\.(ffx|alteo-ffx|json|xml|jsx)$/i, '') ||
    'Imported AE Preset';

  if (effects.length === 0 && Object.keys(propertyKeyframes).length === 0 && !timeRemap) {
    warnings.push(
      allNames.length > 0
        ? `No supported animated tracks or effects matched (${allNames.slice(0, 4).join(', ')}).`
        : 'No supported effects or keyframes were found inside this .ffx file.'
    );
  }

  const thirdPartyPlugins = allNames.filter(
    (n) => /^S_|^(?:CC )|^(?:RG )|^(?:BCC )|Deep Glow|Optical Flares|Universe|Magic Bullet/i.test(n)
  );
  if (thirdPartyPlugins.length > 0) {
    warnings.push(`Third-party plugin dependencies detected: ${thirdPartyPlugins.join(', ')}`);
  }

  return {
    id: `ffx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: baseName,
    category: 'Imported',
    sourceFormat: 'ae-binary-ffx',
    description:
      metaOverride?.description ||
      `Imported Adobe After Effects .ffx (${effects.length} effects, ${Object.keys(propertyKeyframes).length} animated tracks)`,
    createdAt: Date.now(),
    duration: Number(Math.max(0.5, maxDuration).toFixed(2)),
    effects,
    propertyKeyframes,
    timeRemap,
    textPreset: metaOverride?.textPreset,
    rawMatchNames: allNames.slice(0, 24),
    thirdPartyPlugins: thirdPartyPlugins.length > 0 ? thirdPartyPlugins : undefined,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

/**
 * Serializes an AlteoFfxPreset into a real RIFX...FFXP binary container compatible with parseBinaryFfxBuffer.
 */
export function exportPresetAsBinaryFfx(preset: AlteoFfxPreset): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();

  const makeChunk = (id: string, payload: Uint8Array): Uint8Array => {
    const paddedLen = payload.byteLength + (payload.byteLength % 2);
    const out = new Uint8Array(8 + paddedLen);
    out.set(enc.encode(id.slice(0, 4).padEnd(4, ' ')), 0);
    new DataView(out.buffer).setUint32(4, payload.byteLength, false);
    out.set(payload, 8);
    return out;
  };

  const makeList = (listType: string, children: Uint8Array[]): Uint8Array => {
    const total = 4 + children.reduce((acc, c) => acc + c.byteLength, 0);
    const payload = new Uint8Array(total);
    payload.set(enc.encode(listType.slice(0, 4).padEnd(4, ' ')), 0);
    let offset = 4;
    for (const c of children) {
      payload.set(c, offset);
      offset += c.byteLength;
    }
    return makeChunk('LIST', payload);
  };

  const propToAeMatchName: Record<string, string> = {
    posX: 'ADBE Position',
    posY: 'ADBE Position_1',
    scaleX: 'ADBE Scale',
    scaleY: 'ADBE Scale_Y',
    rotation: 'ADBE Rotate Z',
    rotateX: 'ADBE Rotate X',
    rotateY: 'ADBE Rotate Y',
    opacity: 'ADBE Opacity',
    anchorX: 'ADBE Anchor Point',
    anchorY: 'ADBE Anchor Point_1',
    blur: 'ADBE Layer Blur',
    glow: 'ADBE Layer Glow',
    tracking: 'ADBE Text Tracking',
    timeRemap: 'ADBE Time Remapping',
    speed: 'ADBE Timewarp',
  };

  const interpToCode = (interp: InterpolationType): number => {
    switch (interp) {
      case 'linear':
        return 1;
      case 'hold':
        return 2;
      case 'bezier':
        return 3;
      case 'easeIn':
        return 4;
      case 'easeOut':
        return 5;
      case 'overshoot':
        return 6;
      default:
        return 0;
    }
  };

  const buildLdatChunks = (kfs: FfxKeyframeTemplate[]): Uint8Array[] => {
    const itemSize = 56; // 8 time + 8 value + 8 flags/mode + 32 bezier handles
    const lhd3Buf = new Uint8Array(8);
    const lhdView = new DataView(lhd3Buf.buffer);
    lhdView.setUint32(0, kfs.length, false);
    lhdView.setUint32(4, itemSize, false);
    const ldatBuf = new Uint8Array(kfs.length * itemSize);
    const ldView = new DataView(ldatBuf.buffer);

    kfs.forEach((kf, i) => {
      const base = i * itemSize;
      ldView.setFloat64(base, kf.timeOffset, false);
      ldView.setFloat64(base + 8, kf.value, false);
      ldatBuf[base + 16] = interpToCode(kf.interpolation);
      ldatBuf[base + 17] = kf.valueMode === 'delta' ? 1 : 0;
      const bez = kf.bezier || INTERPOLATION_PRESETS[kf.interpolation].bezier;
      ldView.setFloat64(base + 24, bez[0], false);
      ldView.setFloat64(base + 32, bez[1], false);
      ldView.setFloat64(base + 40, bez[2], false);
      ldView.setFloat64(base + 48, bez[3], false);
    });

    return [makeChunk('lhd3', lhd3Buf), makeChunk('ldat', ldatBuf)];
  };

  if (preset.timeRemap || preset.textPreset) {
    const metaPayload = enc.encode(
      JSON.stringify({
        name: preset.name,
        description: preset.description,
        timeRemap: preset.timeRemap,
        textPreset: preset.textPreset,
      })
    );
    chunks.push(makeChunk('AlTo', metaPayload));
  }

  for (const [propKey, kfs] of Object.entries(preset.propertyKeyframes)) {
    if (!kfs || kfs.length === 0) continue;
    const matchName = propToAeMatchName[propKey] || propKey;
    const tdmn = makeChunk('tdmn', enc.encode(`${matchName}\0`));

    const cdatBuf = new Uint8Array(8);
    new DataView(cdatBuf.buffer).setFloat64(0, kfs[0].value, false);
    const cdat = makeChunk('cdat', cdatBuf);
    const kfList = makeList('Kfrm', buildLdatChunks(kfs));
    chunks.push(makeList('Prop', [tdmn, cdat, kfList]));
  }

  for (const fx of preset.effects) {
    const def = getEffectDefinition(fx.type);
    const matchName = fx.sourceMatchName || `ADBE ${fx.name}`;
    const tdmn = makeChunk('tdmn', enc.encode(`${matchName}\0`));
    const paramVals = Object.values(fx.params);
    const cdatBuf = new Uint8Array(Math.max(1, paramVals.length) * 8);
    const cdView = new DataView(cdatBuf.buffer);
    paramVals.forEach((v, idx) => cdView.setFloat64(idx * 8, v, false));
    const fxChildren: Uint8Array[] = [tdmn, makeChunk('cdat', cdatBuf)];

    if (fx.paramKeyframes) {
      for (const [pKey, pKfs] of Object.entries(fx.paramKeyframes)) {
        if (!pKfs || pKfs.length === 0) continue;
        const pIdx = (def?.params.findIndex((p) => p.key === pKey) ?? 0) + 1;
        const childMatch = `${matchName}-${String(Math.max(1, pIdx)).padStart(4, '0')}`;
        const childTdmn = makeChunk('tdmn', enc.encode(`${childMatch}\0`));
        const childCdat = new Uint8Array(8);
        new DataView(childCdat.buffer).setFloat64(0, fx.params[pKey] ?? pKfs[0].value, false);
        const childKf = makeList('Kfrm', buildLdatChunks(pKfs));
        fxChildren.push(makeList('tdgp', [childTdmn, makeList('tdbs', [makeChunk('cdat', childCdat), childKf])]));
      }
    }

    chunks.push(makeList('Effx', fxChildren));
  }

  const bodyLen = 4 + chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const full = new Uint8Array(8 + bodyLen);
  full.set(enc.encode('RIFX'), 0);
  new DataView(full.buffer).setUint32(4, bodyLen, false);
  full.set(enc.encode('FFXP'), 8);
  let off = 12;
  for (const c of chunks) {
    full.set(c, off);
    off += c.byteLength;
  }
  return full;
}

function parseTextOrXmlFfxFallback(
  bytes: Uint8Array,
  text: string,
  fileName: string
): AlteoFfxPreset | null {
  const tokens = scanAsciiMatchTokens(bytes);
  const wig = detectWiggleExpression(bytes);
  const isFfxExt = /\.(ffx|xml|aepx|jsx)$/i.test(fileName);
  if (tokens.length === 0 && !wig && !isFfxExt) {
    return null;
  }
  if (tokens.length === 0 && !wig && !text.includes('ADBE') && !text.includes('<')) {
    return null;
  }

  const effects: FfxEffectTemplate[] = [];
  const propertyKeyframes: Partial<Record<AnimatablePropertyKey, FfxKeyframeTemplate[]>> = {};
  const seen = new Set<EffectType>();
  let timeRemap: Partial<TimeRemapSettings> | undefined;
  let duration = 1.0;

  // Parse XML/AEPX <key time="..." value="..."/> or JSX setValueAtTime(t, v) blocks near ADBE Time Remapping
  const extractJsxOrXmlPairs = (segment: string): Array<{ t: number; v: number }> => {
    const pairs: Array<{ t: number; v: number }> = [];
    const jsxRegex = /setValueAtTime\(\s*([0-9.]+)\s*,\s*(-?[0-9.]+)\s*\)/gi;
    let m: RegExpExecArray | null;
    while ((m = jsxRegex.exec(segment)) !== null) {
      const t = Number(m[1]);
      const v = Number(m[2]);
      if (Number.isFinite(t) && Number.isFinite(v)) pairs.push({ t, v });
    }
    const xmlKeyRegex = /<(?:key|kf)\b[^>]*\btime=["']([0-9.]+)["'][^>]*\bvalue=["'](-?[0-9.]+)["'][^>]*>/gi;
    while ((m = xmlKeyRegex.exec(segment)) !== null) {
      const t = Number(m[1]);
      const v = Number(m[2]);
      if (Number.isFinite(t) && Number.isFinite(v)) pairs.push({ t, v });
    }
    return pairs.sort((a, b) => a.t - b.t);
  };

  if (/ADBE Time Remapping/i.test(text)) {
    const idx = text.search(/ADBE Time Remapping/i);
    const localSlice = text.slice(idx, idx + 3000);
    const pairs = extractJsxOrXmlPairs(localSlice);
    if (pairs.length > 0) {
      const baseT = pairs[0].t;
      const span = pairs[pairs.length - 1].t - baseT;
      if (span > duration) duration = span;
      propertyKeyframes.timeRemap = pairs.map((p) => ({
        timeOffset: Number((p.t - baseT).toFixed(4)),
        value: Math.max(0, Number(p.v.toFixed(4))),
        valueMode: 'absolute',
        interpolation: 'easyEase',
        bezier: [0.42, 0, 0.58, 1],
      }));
    }
    timeRemap = { enabled: true, frameBlending: true, rampPreset: 'constant' };
  }

  for (const tok of tokens) {
    if (/ADBE Time Remapping/i.test(tok) && !timeRemap) {
      timeRemap = { enabled: true, frameBlending: true, rampPreset: 'constant' };
    } else if (/Twixtor|ADBE Timewarp/i.test(tok) && !timeRemap) {
      timeRemap = { enabled: true, frameBlending: true, rampPreset: 'velocity' };
    }
    for (const rule of AE_EFFECT_MAPPINGS) {
      if (rule.patterns.some((re) => re.test(tok)) && !seen.has(rule.type)) {
        seen.add(rule.type);
        const def = getEffectDefinition(rule.type);
        const params: Record<string, number> = {};
        for (const p of def?.params || []) params[p.key] = p.defaultValue;
        effects.push({
          type: rule.type,
          name: def?.name || rule.label,
          sourceMatchName: tok,
          params,
        });
        if (rule.synthesizedPropKeyframes) {
          const extra = rule.synthesizedPropKeyframes();
          for (const [pk, kfs] of Object.entries(extra)) {
            const key = pk as AnimatablePropertyKey;
            if (!propertyKeyframes[key] && kfs) propertyKeyframes[key] = kfs;
          }
        }
      }
    }
  }

  if (wig && !propertyKeyframes.posX) {
    propertyKeyframes.posX = buildWiggleKeyframes(wig.freq, wig.amp, 1.2, 'delta');
    propertyKeyframes.posY = buildWiggleKeyframes(wig.freq * 1.1, wig.amp * 0.85, 1.2, 'delta');
  }

  return {
    id: `ffx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: fileName.replace(/\.(ffx|alteo-ffx|json|xml|aepx|jsx)$/i, '') || 'Imported FFX Preset',
    category: 'Imported',
    sourceFormat: 'ae-binary-ffx',
    description: `Imported After Effects preset (${effects.length} effects, ${Object.keys(propertyKeyframes).length} animated tracks)`,
    createdAt: Date.now(),
    duration: Number(Math.max(0.5, duration).toFixed(2)),
    effects,
    propertyKeyframes,
    timeRemap,
    rawMatchNames: tokens.slice(0, 24),
  };
}

export interface FFXProperty {
  matchName: string;
  displayName?: string;
  staticValues: number[];
  keyframes: { time: number; values: number[] }[];
  expression?: string;
}

export interface FFXEffect {
  matchName: string;
  isThirdParty: boolean;
  properties: FFXProperty[];
}

export interface ParsedFFX {
  version: string;
  effects: FFXEffect[];
  transforms: FFXProperty[];
  allProperties: FFXProperty[];
  rawStrings: string[];
  warnings: string[];
}

export async function parseFFXFile(file: File): Promise<ParsedFFX> {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder("utf-8");

  const readTag = (offset: number): string =>
    String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );

  const magic = readTag(0);
  if (magic !== "RIFX") {
    throw new Error(`Invalid .ffx header: expected RIFX, got ${magic}`);
  }

  const formType = readTag(8);
  const result: ParsedFFX = {
    version: formType,
    effects: [],
    transforms: [],
    allProperties: [],
    rawStrings: [],
    warnings: [],
  };

  let currentGroupMatchName = "";
  let currentEffect: FFXEffect | null = null;
  let currentProp: FFXProperty | null = null;

  const cleanString = (start: number, length: number): string => {
    const slice = bytes.subarray(start, start + length);
    return decoder.decode(slice).replace(/\0/g, "").trim();
  };

  const extractDoubles = (start: number, length: number): number[] => {
    const values: number[] = [];
    for (let p = start; p + 8 <= start + length; p += 8) {
      const val = view.getFloat64(p, false);
      if (Number.isFinite(val) && Math.abs(val) < 1e9) {
        values.push(Number(val.toFixed(6)));
      }
    }
    return values;
  };

  const walkChunks = (start: number, end: number) => {
    let offset = start;
    while (offset + 8 <= end) {
      const id = readTag(offset);
      const size = view.getUint32(offset + 4, false);
      const dataStart = offset + 8;
      const dataEnd = Math.min(dataStart + size, end);

      if (id === "LIST") {
        const listType = readTag(dataStart);
        walkChunks(dataStart + 4, dataEnd);
        if (listType === "tdgp") {
          currentEffect = null;
        }
      } else if (id === "tdmn") {
        const matchName = cleanString(dataStart, size);
        result.rawStrings.push(matchName);

        if (matchName.startsWith("ADBE Effect Parade")) {
          currentGroupMatchName = "ADBE Effect Parade";
        } else if (
          matchName.startsWith("ADBE Transform Group") ||
          matchName.startsWith("ADBE Mask Parade")
        ) {
          currentGroupMatchName = matchName.startsWith("ADBE Transform Group")
            ? "ADBE Transform Group"
            : "ADBE Mask Parade";
          currentEffect = null;
        } else if (
          (currentGroupMatchName === "ADBE Effect Parade" ||
            matchName.startsWith("S_") ||
            matchName.startsWith("RG ") ||
            matchName.startsWith("CC ") ||
            matchName.startsWith("BCC ")) &&
          !matchName.includes("-") &&
          !matchName.startsWith("ADBE ")
        ) {
          const isThirdParty = !matchName.startsWith("ADBE");
          currentEffect = { matchName, isThirdParty, properties: [] };
          currentProp = null;
          result.effects.push(currentEffect);
          if (isThirdParty) {
            result.warnings.push(`Third-party plugin required: ${matchName}`);
          }
        } else if (
          currentGroupMatchName === "ADBE Effect Parade" &&
          matchName.startsWith("ADBE ") &&
          !currentEffect
        ) {
          currentEffect = { matchName, isThirdParty: false, properties: [] };
          currentProp = null;
          result.effects.push(currentEffect);
        } else {
          currentProp = {
            matchName,
            staticValues: [],
            keyframes: [],
          };
          result.allProperties.push(currentProp);
          if (currentEffect) {
            currentEffect.properties.push(currentProp);
          } else if (currentGroupMatchName === "ADBE Transform Group") {
            result.transforms.push(currentProp);
          }
        }
      } else if (id === "utf8") {
        const text = cleanString(dataStart, size);
        if (text) {
          result.rawStrings.push(text);
          if (currentProp && !currentProp.displayName && text.length < 80) {
            currentProp.displayName = text;
          } else if (
            currentProp &&
            (text.includes(";") || text.includes("(") || text.includes("\n"))
          ) {
            currentProp.expression = text;
          }
        }
      } else if (id === "cdat" || id === "bdata") {
        const nums = extractDoubles(dataStart, size);
        if (currentProp && nums.length > 0) {
          currentProp.staticValues.push(...nums);
        } else if (currentEffect && nums.length > 0) {
          const fxProp: FFXProperty = {
            matchName: `${currentEffect.matchName}_Param`,
            staticValues: [...nums],
            keyframes: [],
          };
          currentEffect.properties.push(fxProp);
          result.allProperties.push(fxProp);
        }
      } else if (id === "ldat") {
        const nums = extractDoubles(dataStart, size);
        if (currentProp && nums.length >= 2) {
          currentProp.keyframes.push({
            time: nums[0],
            values: nums.slice(1),
          });
        }
      }

      offset = dataStart + size + (size % 2);
    }
  };

  walkChunks(12, buffer.byteLength);
  return result;
}

export function convertParsedFFXToPreset(parsed: ParsedFFX, fileName: string): AlteoFfxPreset {
  let maxDuration = 1.0;

  const effects: FfxEffectTemplate[] = parsed.effects.map((fx) => {
    let effectType: EffectType = 'glow';
    for (const rule of AE_EFFECT_MAPPINGS) {
      if (rule.patterns.some((re) => re.test(fx.matchName))) {
        effectType = rule.type;
        break;
      }
    }

    const def = getEffectDefinition(effectType);
    const params: Record<string, number> = {};
    for (const p of def?.params || []) params[p.key] = p.defaultValue;

    const paramKeyframes: Record<string, FfxKeyframeTemplate[]> = {};
    for (const prop of fx.properties) {
      const pKey = prop.matchName.replace(/^ADBE\s*/i, '').toLowerCase() || 'value';
      const targetParam =
        def?.params.find(
          (p) =>
            p.key.toLowerCase() === pKey ||
            prop.matchName.toLowerCase().includes(p.key.toLowerCase())
        ) || def?.params[0];
      const paramName = targetParam ? targetParam.key : pKey;

      if (prop.staticValues.length > 0) {
        params[paramName] = prop.staticValues[0];
      }
      if (prop.keyframes.length > 0) {
        paramKeyframes[paramName] = prop.keyframes.map((kf) => {
          if (kf.time > maxDuration) maxDuration = kf.time;
          return {
            timeOffset: kf.time,
            value: kf.values[0] ?? 0,
            interpolation: 'easyEase',
            bezier: [0.42, 0, 0.58, 1],
          };
        });
      }
    }
    return {
      type: effectType,
      name: def?.name || fx.matchName,
      sourceMatchName: fx.matchName,
      params,
      paramKeyframes: Object.keys(paramKeyframes).length > 0 ? paramKeyframes : undefined,
    };
  });

  const propertyKeyframes: Partial<Record<AnimatablePropertyKey, FfxKeyframeTemplate[]>> = {};

  // Inspect both parsed.transforms and parsed.allProperties for transform tracks
  const candidateTransforms =
    parsed.transforms.length > 0
      ? parsed.transforms
      : parsed.allProperties.filter((p) =>
          /Position|Scale|Rotate|Opacity|Anchor/i.test(p.matchName)
        );

  for (const tProp of candidateTransforms) {
    const isPos = /Position/i.test(tProp.matchName);
    const isScale = /Scale/i.test(tProp.matchName);
    const isRot = /Rotate|Rotation|Orientation/i.test(tProp.matchName);
    const isOpacity = /Opacity/i.test(tProp.matchName);

    if (tProp.keyframes.length > 0) {
      for (const kf of tProp.keyframes) {
        if (kf.time > maxDuration) maxDuration = kf.time;
      }
      if (isPos) {
        propertyKeyframes.posX = tProp.keyframes.map((kf) => ({
          timeOffset: kf.time,
          value: kf.values[0] ?? 0,
          interpolation: 'easyEase',
          bezier: [0.42, 0, 0.58, 1],
        }));
        if (tProp.keyframes.some((kf) => kf.values.length > 1)) {
          propertyKeyframes.posY = tProp.keyframes.map((kf) => ({
            timeOffset: kf.time,
            value: kf.values[1] ?? 0,
            interpolation: 'easyEase',
            bezier: [0.42, 0, 0.58, 1],
          }));
        }
      } else if (isScale) {
        propertyKeyframes.scaleX = tProp.keyframes.map((kf) => ({
          timeOffset: kf.time,
          value: kf.values[0] ?? 100,
          interpolation: 'easyEase',
          bezier: [0.42, 0, 0.58, 1],
        }));
        propertyKeyframes.scaleY = tProp.keyframes.map((kf) => ({
          timeOffset: kf.time,
          value: kf.values[1] ?? kf.values[0] ?? 100,
          interpolation: 'easyEase',
          bezier: [0.42, 0, 0.58, 1],
        }));
      } else if (isRot) {
        propertyKeyframes.rotation = tProp.keyframes.map((kf) => ({
          timeOffset: kf.time,
          value: kf.values[0] ?? 0,
          interpolation: 'easyEase',
          bezier: [0.42, 0, 0.58, 1],
        }));
      } else if (isOpacity) {
        propertyKeyframes.opacity = tProp.keyframes.map((kf) => ({
          timeOffset: kf.time,
          value: kf.values[0] ?? 100,
          interpolation: 'easyEase',
          bezier: [0.42, 0, 0.58, 1],
        }));
      }
    } else if (tProp.staticValues.length > 0) {
      if (isPos) {
        propertyKeyframes.posX = [
          { timeOffset: 0, value: tProp.staticValues[0], interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ];
        if (tProp.staticValues.length > 1) {
          propertyKeyframes.posY = [
            { timeOffset: 0, value: tProp.staticValues[1], interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          ];
        }
      } else if (isScale) {
        propertyKeyframes.scaleX = [
          { timeOffset: 0, value: tProp.staticValues[0], interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ];
        propertyKeyframes.scaleY = [
          {
            timeOffset: 0,
            value: tProp.staticValues[1] ?? tProp.staticValues[0],
            interpolation: 'easyEase',
            bezier: [0.42, 0, 0.58, 1],
          },
        ];
      } else if (isRot) {
        propertyKeyframes.rotation = [
          { timeOffset: 0, value: tProp.staticValues[0], interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ];
      } else if (isOpacity) {
        propertyKeyframes.opacity = [
          { timeOffset: 0, value: tProp.staticValues[0], interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ];
      }
    }
  }

  return {
    id: `ffx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: fileName.replace(/\.ffx$/i, ''),
    category: 'Imported',
    sourceFormat: 'ae-binary-ffx',
    description: `Imported RIFX preset (${parsed.effects.length} effects, ${parsed.warnings.length} warnings)`,
    createdAt: Date.now(),
    duration: Number(Math.max(0.5, maxDuration).toFixed(2)),
    effects,
    propertyKeyframes,
    rawMatchNames: parsed.rawStrings.slice(0, 24),
    thirdPartyPlugins: parsed.effects.filter((e) => e.isThirdParty).map((e) => e.matchName),
    warnings: parsed.warnings.length > 0 ? parsed.warnings : undefined,
  };
}

function isEmptyFfxPreset(p: AlteoFfxPreset): boolean {
  return p.effects.length === 0 && Object.keys(p.propertyKeyframes).length === 0 && !p.timeRemap;
}

function parseAlteoJsonPreset(text: string, fileName: string): AlteoFfxPreset | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const json = JSON.parse(trimmed);
    if (!json || typeof json !== 'object' || !Array.isArray(json.effects)) return null;
    const propertyKeyframes =
      json.propertyKeyframes && typeof json.propertyKeyframes === 'object' ? json.propertyKeyframes : {};
    return {
      ...json,
      id: `ffx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name:
        (typeof json.name === 'string' && json.name.trim()) ||
        fileName.replace(/\.[^.]+$/, '') ||
        'Imported Preset',
      category: 'Imported',
      sourceFormat: 'alteo-ffx-json',
      description: typeof json.description === 'string' ? json.description : 'Imported Alteo preset',
      createdAt: Date.now(),
      isBuiltin: false,
      duration: Number.isFinite(json.duration) && json.duration > 0 ? json.duration : 1,
      effects: json.effects,
      propertyKeyframes,
    } as AlteoFfxPreset;
  } catch {
    return null;
  }
}

/**
 * Imports an After Effects .ffx (binary RIFX/RIFF), an Alteo JSON preset, or a text/XML/JSX preset.
 * Never shows popups or logs the file; failures surface as thrown Errors with a readable message.
 */
export async function parseFfxFile(file: File): Promise<AlteoFfxPreset> {
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength === 0) {
    throw new Error(`${file.name} is empty.`);
  }
  const bytes = new Uint8Array(buffer);
  const text = new TextDecoder('utf-8', { fatal: false }).decode(
    bytes.subarray(0, Math.min(bytes.byteLength, 4 * 1024 * 1024))
  );

  const json = parseAlteoJsonPreset(text, file.name);
  if (json) return json;

  let binaryPreset: AlteoFfxPreset | null = null;
  let binaryError: Error | null = null;
  try {
    binaryPreset = parseBinaryFfxBuffer(buffer, file.name);
  } catch (err) {
    binaryError = err instanceof Error ? err : new Error(String(err));
  }
  if (binaryPreset && !isEmptyFfxPreset(binaryPreset)) {
    return binaryPreset;
  }

  const textPreset = parseTextOrXmlFfxFallback(bytes, text, file.name);
  if (textPreset && !isEmptyFfxPreset(textPreset)) {
    return textPreset;
  }

  if (binaryPreset) {
    const plugins = binaryPreset.thirdPartyPlugins?.length
      ? ` Third-party plugins found: ${binaryPreset.thirdPartyPlugins.join(', ')}.`
      : '';
    const seen = binaryPreset.rawMatchNames?.length
      ? ` Detected: ${binaryPreset.rawMatchNames.slice(0, 6).join(', ')}.`
      : '';
    throw new Error(
      `${file.name} has no effects or animated properties Alteo can import.${seen}${plugins}`
    );
  }
  throw new Error(
    binaryError
      ? `${file.name} is not a valid .ffx preset (${binaryError.message})`
      : `${file.name} is not a valid .ffx preset.`
  );
}

// -----------------------------------------------------------------------------
// Apply & Capture Presets on Layers
// -----------------------------------------------------------------------------

export interface ApplyPresetOptions {
  anchorTime: number;
  replaceEffects: boolean;
  addShake?: boolean;
  shakeIntensity?: 'subtle' | 'medium' | 'heavy';
  fitToClip?: boolean;
}

export function applyFfxPresetToLayer(
  layer: Layer,
  preset: AlteoFfxPreset,
  options: ApplyPresetOptions
): Layer {
  const nextProps: Record<string, AnimatedProperty> = {};
  for (const [k, p] of Object.entries(layer.properties)) {
    nextProps[k] = { value: p.value, keyframes: [...p.keyframes] };
  }

  const rawAnchor = Math.max(0, options.anchorTime);
  const anchor =
    rawAnchor >= layer.outPoint - 0.05
      ? Math.max(layer.inPoint, layer.outPoint - 0.25)
      : rawAnchor < layer.inPoint
      ? layer.inPoint
      : rawAnchor;

  const createdEffects: EffectInstance[] = [];
  for (const fxTpl of preset.effects) {
    const inst = createEffectInstance(fxTpl.type);
    inst.name = fxTpl.name || inst.name;
    inst.params = { ...inst.params, ...fxTpl.params };
    createdEffects.push(inst);

    if (fxTpl.paramKeyframes) {
      for (const [paramKey, kfs] of Object.entries(fxTpl.paramKeyframes)) {
        const animKey = `effect:${inst.id}:${paramKey}`;
        const built: Keyframe[] = kfs.map((tpl) => ({
          id: `kf_fx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          time: Number((anchor + tpl.timeOffset).toFixed(4)),
          value: tpl.value,
          interpolation: tpl.interpolation,
          bezier: [...tpl.bezier] as BezierHandles,
        }));
        nextProps[animKey] = {
          value: built[0]?.value ?? inst.params[paramKey] ?? 0,
          keyframes: sortKeyframes(built),
        };
      }
    }
  }

  const nextEffects = options.replaceEffects
    ? [...createdEffects]
    : [...layer.effects, ...createdEffects];

  // Build effective property keyframe templates, adding damped shake + Motion Tile + Motion Blur if addShake is enabled
  const effectivePropertyKeyframes: Partial<Record<AnimatablePropertyKey, FfxKeyframeTemplate[]>> = {
    ...preset.propertyKeyframes,
  };

  if (options.addShake) {
    const hasShakeX = (effectivePropertyKeyframes.posX?.length || 0) >= 3;
    const hasShakeY = (effectivePropertyKeyframes.posY?.length || 0) >= 3;
    const hasShakeRot = (effectivePropertyKeyframes.rotation?.length || 0) >= 3;
    if (!hasShakeX || !hasShakeY || !hasShakeRot) {
      const shakeTpls = buildDefaultShakeKeyframes(
        Math.min(0.85, Math.max(0.5, preset.duration || 0.65)),
        options.shakeIntensity || 'medium'
      );
      if (!effectivePropertyKeyframes.posX || effectivePropertyKeyframes.posX.length < 3) {
        effectivePropertyKeyframes.posX = shakeTpls.posX;
      }
      if (!effectivePropertyKeyframes.posY || effectivePropertyKeyframes.posY.length < 3) {
        effectivePropertyKeyframes.posY = shakeTpls.posY;
      }
      if (!effectivePropertyKeyframes.rotation || effectivePropertyKeyframes.rotation.length < 3) {
        effectivePropertyKeyframes.rotation = shakeTpls.rotation;
      }
    }

    if (!nextEffects.some((fx) => fx.type === 'motionTile')) {
      const tileFx = createEffectInstance('motionTile');
      tileFx.params = { ...tileFx.params, scale: 100, mirror: 1, phase: 0 };
      nextEffects.unshift(tileFx);
    }
    if (
      !nextEffects.some(
        (fx) =>
          fx.type === 'motionBlur' ||
          fx.type === 'forceMotionBlur' ||
          fx.type === 'directionalBlur'
      )
    ) {
      const mbFx = createEffectInstance('motionBlur');
      mbFx.params = { ...mbFx.params, shutter: 195, samples: 55 };
      nextEffects.push(mbFx);
    }
  }

  for (const [propKey, templates] of Object.entries(effectivePropertyKeyframes)) {
    if (!templates || templates.length === 0) continue;

    // Fit Time Remapping curves cleanly onto the full clip span [inPoint, outPoint] while preserving exact Bezier handles
    if (propKey === 'timeRemap') {
      const rescaled = rescaleTimeRemapTemplates(
        templates,
        preset.duration,
        layer.inPoint,
        layer.outPoint
      );
      nextProps.timeRemap = {
        value: rescaled[0]?.value ?? 0,
        keyframes: rescaled,
      };
      continue;
    }

    const existing = nextProps[propKey] || { value: 0, keyframes: [] };
    const baseline =
      existing.keyframes.length > 0 ? evaluateAnimatedProperty(existing, anchor) : existing.value;

    const generated: Keyframe[] = templates.map((tpl) => ({
      id: `kf_ffx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      time: Number((anchor + tpl.timeOffset).toFixed(4)),
      value: tpl.valueMode === 'delta' ? Number((baseline + tpl.value).toFixed(3)) : tpl.value,
      interpolation: tpl.interpolation,
      bezier: [...tpl.bezier] as BezierHandles,
    }));

    const windowStart = generated[0].time - 0.01;
    const windowEnd = generated[generated.length - 1].time + 0.01;
    const preserved = existing.keyframes.filter(
      (k) => k.time < windowStart || k.time > windowEnd
    );
    nextProps[propKey] = {
      ...existing,
      keyframes: sortKeyframes([...preserved, ...generated]),
    };
  }

  // If preset animates scaleX without scaleY on a uniformScale layer, keep scaleY synchronized
  if (
    layer.uniformScale &&
    effectivePropertyKeyframes.scaleX &&
    effectivePropertyKeyframes.scaleX.length > 0 &&
    (!effectivePropertyKeyframes.scaleY || effectivePropertyKeyframes.scaleY.length === 0) &&
    nextProps.scaleX
  ) {
    nextProps.scaleY = {
      ...nextProps.scaleX,
      keyframes: nextProps.scaleX.keyframes.map((k) => ({
        ...k,
        id: `${k.id}_sy`,
      })),
    };
  }

  let nextUniformScale = layer.uniformScale;
  const sxTpls = preset.propertyKeyframes.scaleX;
  const syTpls = preset.propertyKeyframes.scaleY;
  if (sxTpls && syTpls && sxTpls.length > 0 && syTpls.length > 0) {
    const differs =
      sxTpls.length !== syTpls.length ||
      sxTpls.some((sx, idx) => Math.abs(sx.value - (syTpls[idx]?.value ?? sx.value)) > 0.05);
    if (differs) {
      nextUniformScale = false;
    }
  }

  let nextTimeRemap = { ...layer.timeRemap };
  if (preset.timeRemap || (nextProps.timeRemap?.keyframes.length || 0) > 0 || (nextProps.speed?.keyframes.length || 0) > 0) {
    nextTimeRemap = {
      ...nextTimeRemap,
      ...(preset.timeRemap || {}),
      enabled: preset.timeRemap?.enabled ?? true,
      frameBlending: preset.timeRemap?.frameBlending ?? true,
      speed:
        preset.timeRemap?.speed ??
        nextProps.speed?.keyframes[0]?.value ??
        nextTimeRemap.speed,
    };
    if (
      (nextProps.timeRemap?.keyframes.length || 0) > 0 ||
      (nextProps.speed?.keyframes.length || 0) > 0
    ) {
      nextTimeRemap.rampPreset = 'constant';
    } else if (
      nextTimeRemap.enabled &&
      (!nextProps.timeRemap || nextProps.timeRemap.keyframes.length === 0) &&
      (nextTimeRemap.rampPreset === 'velocity' ||
        nextTimeRemap.rampPreset === 'beatImpact' ||
        nextTimeRemap.rampPreset === 'pingPong' ||
        nextTimeRemap.rampPreset === 'reversePeak')
    ) {
      const clipDur = Math.max(0.5, layer.outPoint - layer.inPoint);
      nextProps.timeRemap = {
        value: 0,
        keyframes: buildVelocityPresetKeyframes(nextTimeRemap.rampPreset, layer.inPoint, layer.outPoint, clipDur),
      };
    }
  }

  const appliedLayer: Layer = {
    ...layer,
    uniformScale: nextUniformScale,
    effects: nextEffects,
    properties: nextProps,
    timeRemap: nextTimeRemap,
    text:
      layer.text && preset.textPreset
        ? { ...layer.text, preset: preset.textPreset }
        : layer.text,
  };

  if (options.fitToClip) {
    return fitLayerKeyframesToClip(appliedLayer, 'all');
  }

  return appliedLayer;
}

export function extractPresetFromLayer(
  layer: Layer,
  presetName: string,
  anchorTime = layer.inPoint
): AlteoFfxPreset {
  const propertyKeyframes: Partial<Record<AnimatablePropertyKey, FfxKeyframeTemplate[]>> = {};
  let maxSpan = 0.8;

  const trackKeys: AnimatablePropertyKey[] = [
    'posX',
    'posY',
    'scaleX',
    'scaleY',
    'rotation',
    'opacity',
    'blur',
    'glow',
    'tracking',
    'speed',
    'timeRemap',
  ];

  for (const key of trackKeys) {
    const prop = layer.properties[key];
    if (!prop || prop.keyframes.length === 0) continue;
    const sorted = sortKeyframes(prop.keyframes);
    const originTime = Math.min(anchorTime, sorted[0].time);
    const baseVal = sorted[0].value;
    const isDelta = key === 'posX' || key === 'posY' || key === 'rotation';

    propertyKeyframes[key] = sorted.map((k) => {
      const offset = Math.max(0, Number((k.time - originTime).toFixed(4)));
      if (offset > maxSpan) maxSpan = offset;
      return {
        timeOffset: offset,
        value: isDelta ? Number((k.value - baseVal).toFixed(3)) : k.value,
        valueMode: isDelta ? 'delta' : 'absolute',
        interpolation: k.interpolation,
        bezier: [...k.bezier] as BezierHandles,
      };
    });
  }

  const effects: FfxEffectTemplate[] = layer.effects.map((fx) => {
    const def = getEffectDefinition(fx.type);
    const paramKeyframes: Record<string, FfxKeyframeTemplate[]> = {};
    for (const p of def?.params || []) {
      const animProp = layer.properties[`effect:${fx.id}:${p.key}`];
      if (animProp && animProp.keyframes.length > 0) {
        const sorted = sortKeyframes(animProp.keyframes);
        const originTime = Math.min(anchorTime, sorted[0].time);
        paramKeyframes[p.key] = sorted.map((k) => {
          const offset = Math.max(0, Number((k.time - originTime).toFixed(4)));
          if (offset > maxSpan) maxSpan = offset;
          return {
            timeOffset: offset,
            value: k.value,
            valueMode: 'absolute',
            interpolation: k.interpolation,
            bezier: [...k.bezier] as BezierHandles,
          };
        });
      }
    }
    return {
      type: fx.type,
      name: fx.name,
      params: { ...fx.params },
      paramKeyframes: Object.keys(paramKeyframes).length > 0 ? paramKeyframes : undefined,
    };
  });

  return {
    id: `ffx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: presetName.trim() || `${layer.name} Preset`,
    category: 'Imported',
    sourceFormat: 'ae-binary-ffx',
    description: `Custom preset (${effects.length} effects, ${Object.keys(propertyKeyframes).length} animated tracks)`,
    author: 'ALTEO AE',
    createdAt: Date.now(),
    duration: Number(maxSpan.toFixed(2)),
    effects,
    propertyKeyframes,
    timeRemap: layer.timeRemap.enabled ? { ...layer.timeRemap } : undefined,
    textPreset: layer.text?.preset,
  };
}
