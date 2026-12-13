import type {
  AnimatedProperty,
  BezierHandles,
  EffectInstance,
  InterpolationType,
  Keyframe,
  Layer,
} from '../types/editor';
import { createEffectInstance, getEffectDefinition } from './colorAndEffects';
import { INTERPOLATION_PRESETS, sortKeyframes } from './keyframes';
import type {
  CommunityPlugin,
  PluginEffectStep,
  PluginParamKeyframeSpec,
} from './pluginSynthesizer';

export {
  synthesizePluginFromPrompt,
  type CommunityPlugin,
  type PluginEffectStep,
  type PluginParamKeyframeSpec,
} from './pluginSynthesizer';

export const BUILTIN_COMMUNITY_PLUGINS: CommunityPlugin[] = [
  {
    id: 'plug_builtin_twixtor_100_120_rev',
    name: 'Twixtor Velocity (100 → 120 → -100)',
    description:
      'Adds Twixtor Pro with Optical Flow and animates Speed keyframes from 100% at start, 120% at the middle, to -100% reverse at the end.',
    author: 'ALTEO AE',
    category: 'Time & Speed',
    effects: [
      {
        type: 'twixtorPro',
        label: 'Twixtor Pro',
        params: {
          speed: 100,
          motionSensitivity: 80,
          frameBlend: 2,
          warpSmoothness: 82,
          motionBlurComp: 45,
        },
        keyframes: {
          speed: [
            { position: 0, value: 100, interpolation: 'easyEase' },
            { position: 0.5, value: 120, interpolation: 'easyEase' },
            { position: 1, value: -100, interpolation: 'easyEase' },
          ],
        },
      },
    ],
  },
  {
    id: 'plug_builtin_cyberpunk',
    name: 'Cyberpunk Neon Glow',
    description: 'Vibrant deep highlight glow paired with RGB chromatic edge split and high contrast.',
    author: 'Alteo Community',
    category: 'Stylize',
    effects: [
      { type: 'deepGlow', label: 'Deep Glow', params: { radius: 48, exposure: 52, threshold: 35, tintAmt: 25 } },
      { type: 'chromaticAberration', label: 'Chromatic Split', params: { shift: 12, angle: 15 } },
      { type: 'contrast', label: 'Punch Contrast', params: { contrast: 18 } },
    ],
  },
  {
    id: 'plug_builtin_vhs',
    name: 'VHS Retro Camcorder',
    description: 'Authentic VHS analog noise, tracking distortion, RGB drift, and soft film grain.',
    author: 'NovaVFX',
    category: 'Distort',
    effects: [
      { type: 'vhs', label: 'VHS Tape', params: { noise: 35, tracking: 28, chromatic: 42 } },
      { type: 'filmGrain', label: 'Grain', params: { amount: 22, size: 2 } },
    ],
  },
  {
    id: 'plug_builtin_cinema',
    name: 'Teal & Orange Blockbuster',
    description: 'Warm cinematic grade with dramatic vignette and subtle optical lens bloom.',
    author: 'KinoCut',
    category: 'Color',
    effects: [
      { type: 'tint', label: 'Film Tint', params: { amount: 45 } },
      { type: 'contrast', label: 'Contrast', params: { contrast: 22 } },
      { type: 'vignette', label: 'Vignette', params: { amount: 45, size: 65 } },
    ],
  },
];

export function applyPluginToLayer(layer: Layer, plugin: CommunityPlugin): Layer {
  const nextProps: Record<string, AnimatedProperty> = { ...layer.properties };
  const clipStart = Math.max(0, layer.inPoint);
  const clipEnd = Math.max(clipStart + 0.05, layer.outPoint);
  const clipSpan = clipEnd - clipStart;

  const createdEffects: EffectInstance[] = plugin.effects.map((step, i) => {
    const def = getEffectDefinition(step.type);
    const base = def ? createEffectInstance(step.type) : null;
    const fxId = `fx_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    const mergedParams: Record<string, number> = {
      ...(base?.params || {}),
      ...(step.params || {}),
    };

    if (step.keyframes) {
      for (const [paramKey, rawPoints] of Object.entries(step.keyframes)) {
        if (!Array.isArray(rawPoints) || rawPoints.length === 0) continue;
        const animKey = `effect:${fxId}:${paramKey}`;
        const builtKfs: Keyframe[] = rawPoints.map((pt, kIdx) => {
          const clampedPos = Math.max(0, Math.min(1, Number.isFinite(pt.position) ? pt.position : 0));
          const interp: InterpolationType = pt.interpolation || 'easyEase';
          const bezier = [...(INTERPOLATION_PRESETS[interp]?.bezier || [0.42, 0, 0.58, 1])] as BezierHandles;
          const time = Number((clipStart + clampedPos * clipSpan).toFixed(4));
          return {
            id: `kf_plug_${Date.now()}_${i}_${kIdx}_${Math.random().toString(36).slice(2, 5)}`,
            time,
            value: Number(pt.value),
            interpolation: interp,
            bezier,
          };
        });
        const sorted = sortKeyframes(builtKfs);
        nextProps[animKey] = {
          value: sorted[0]?.value ?? mergedParams[paramKey] ?? 0,
          keyframes: sorted,
        };
        if (sorted[0] !== undefined) {
          mergedParams[paramKey] = sorted[0].value;
        }
      }
    }

    return {
      id: fxId,
      name: step.label || def?.name || plugin.name,
      type: step.type,
      enabled: true,
      params: mergedParams,
    };
  });

  return {
    ...layer,
    properties: nextProps,
    effects: [...layer.effects, ...createdEffects],
  };
}
