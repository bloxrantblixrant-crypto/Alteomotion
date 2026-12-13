import type { EffectType, InterpolationType } from '../types/editor.ts';

export interface PluginParamKeyframeSpec {
  /** Normalized clip position in [0..1] (0 = clip start, 0.5 = clip middle, 1 = clip end) */
  position: number;
  value: number;
  interpolation?: InterpolationType;
}

export interface PluginEffectStep {
  type: EffectType;
  label?: string;
  params: Record<string, number>;
  /** Optional parameter keyframes mapped across [layer.inPoint .. layer.outPoint] */
  keyframes?: Record<string, PluginParamKeyframeSpec[]>;
}

export interface CommunityPlugin {
  id: string;
  name: string;
  description: string;
  author: string;
  category: string;
  effects: PluginEffectStep[];
}

export function synthesizePluginFromPrompt(prompt: string): CommunityPlugin {
  const p = prompt.trim();
  const lower = p.toLowerCase();

  const effects: PluginEffectStep[] = [];
  let category = 'Stylize';
  let name = '';
  let description = '';

  const hasTwixtor =
    lower.includes('twixtor') ||
    lower.includes('velocity') ||
    lower.includes('speed') ||
    lower.includes('slow mo') ||
    lower.includes('slowmo') ||
    lower.includes('optical flow') ||
    lower.includes('time remap');

  if (hasTwixtor) {
    category = 'Time & Speed';

    let startSpeed = 100;
    let midSpeed = 120;
    let endSpeed = -100;

    const seqMatch = lower.match(/(-?\d+)\s*(?:->|to|,|\s+)\s*(-?\d+)\s*(?:->|to|,|\s+)\s*(-?\d+)/);
    if (seqMatch) {
      startSpeed = Number(seqMatch[1]);
      midSpeed = Number(seqMatch[2]);
      endSpeed = Number(seqMatch[3]);
    } else {
      const firstMatch =
        lower.match(/(?:first|start|1st)[^\d\-]*(-?\d+)/) ||
        lower.match(/(?:speed|value)\s*(-?\d+)[^\n\r]*(?:first|start|1st)/);
      if (firstMatch) startSpeed = Number(firstMatch[1]);

      const midMatch =
        lower.match(/(?:second|middle|mid|2nd)[^\d\-]*(-?\d+)/) ||
        lower.match(/(?:speed|value)\s*(-?\d+)[^\n\r]*(?:second|middle|mid|2nd)/);
      if (midMatch) midSpeed = Number(midMatch[1]);

      const endMatch =
        lower.match(/(?:last|end|final|3rd)[^\d\-]*(-?\d+)/) ||
        lower.match(/(?:speed|value)\s*(-?\d+)[^\n\r]*(?:last|end|final|3rd)/);
      if (endMatch) endSpeed = Number(endMatch[1]);
    }

    effects.push({
      type: 'twixtorPro',
      label: 'Twixtor Pro',
      params: {
        speed: startSpeed,
        motionSensitivity: 80,
        frameBlend: 2,
        warpSmoothness: 85,
        motionBlurComp: 45,
      },
      keyframes: {
        speed: [
          { position: 0, value: startSpeed, interpolation: 'easyEase' },
          { position: 0.5, value: midSpeed, interpolation: 'easyEase' },
          { position: 1, value: endSpeed, interpolation: 'easyEase' },
        ],
      },
    });

    name = `Twixtor Velocity (${startSpeed} → ${midSpeed} → ${endSpeed})`;
    description = `Optical Flow velocity curve animates speed from ${startSpeed}% at start, ${midSpeed}% at middle, to ${endSpeed}% at clip end.`;
  }

  // Deep Glow / Glow
  if (
    lower.includes('glow') ||
    lower.includes('neon') ||
    lower.includes('shine') ||
    lower.includes('bloom') ||
    lower.includes('light')
  ) {
    if (!name) name = 'Ultra Deep Glow';
    if (!description) description = 'Rich multi-radius bloom glow with highlights and saturation tint.';
    effects.push({
      type: 'deepGlow',
      label: 'Deep Glow',
      params: { radius: 52, exposure: 55, threshold: 30, tintAmt: 25 },
    });
  }

  // Glitch
  if (
    lower.includes('glitch') ||
    lower.includes('pixel') ||
    lower.includes('cyber') ||
    lower.includes('databend') ||
    lower.includes('corrupt')
  ) {
    if (!name) name = 'Cyber Glitch FX';
    if (!description) description = 'Digital RGB displacement glitch with randomized block tearing.';
    effects.push({
      type: 'glitch',
      label: 'Digital Glitch',
      params: { amount: 50, speed: 65, blockSize: 28 },
    });
    category = 'Distort';
  }

  // VHS / Retro
  if (
    lower.includes('vhs') ||
    lower.includes('tape') ||
    lower.includes('analog') ||
    lower.includes('camcorder') ||
    lower.includes('retro')
  ) {
    if (!name) name = 'VHS Retro Camcorder';
    if (!description) description = 'Analog magnetic tape noise, scanline tracking jitter, and film grain.';
    effects.push({
      type: 'vhs',
      label: 'VHS Tape',
      params: { noise: 38, tracking: 32, chromatic: 40 },
    });
    effects.push({
      type: 'filmGrain',
      label: 'Film Grain',
      params: { amount: 24, size: 2 },
    });
    category = 'Stylize';
  }

  // Shake
  if (
    lower.includes('shake') ||
    lower.includes('twitch') ||
    lower.includes('impact') ||
    lower.includes('jitter') ||
    lower.includes('earthquake')
  ) {
    if (!name) name = 'Impact S_Shake';
    if (!description) description = 'High-energy organic camera shake with sinusoidal frequency oscillation.';
    effects.push({
      type: 'sShake',
      label: 'S_Shake',
      params: { amplitude: 44, frequency: 14 },
    });
    category = 'Distort';
  }

  // Chromatic Aberration
  if (
    lower.includes('chromatic') ||
    lower.includes('rgb') ||
    lower.includes('prism') ||
    lower.includes('split') ||
    lower.includes('fringe')
  ) {
    if (!name) name = 'Chromatic Prism Split';
    if (!description) description = 'Separates red, green, and blue color channels with optical prism angle offset.';
    effects.push({
      type: 'chromaticAberration',
      label: 'Chromatic Aberration',
      params: { shift: 16, angle: 22 },
    });
    category = 'Stylize';
  }

  // Blur / Motion Blur
  if (lower.includes('blur') || lower.includes('zoom blur')) {
    if (!name) name = 'Cinematic Motion Blur';
    if (!description) description = 'Smooth directional and curve blur pass.';
    if (lower.includes('radial')) {
      effects.push({
        type: 'radialBlur',
        label: 'Radial Blur',
        params: { amount: 35 },
      });
    } else if (lower.includes('curve') || lower.includes('zoom')) {
      effects.push({
        type: 'sBlurMoCurves',
        label: 'S_BlurMoCurves',
        params: { blur: 40, zoom: 110, rotate: 5 },
      });
    } else {
      effects.push({
        type: 'gaussianBlur',
        label: 'Gaussian Blur',
        params: { radius: 28 },
      });
    }
  }

  // Wave / Ripple / Turbulent
  if (
    lower.includes('wave') ||
    lower.includes('warp') ||
    lower.includes('ripple') ||
    lower.includes('displace') ||
    lower.includes('liquid')
  ) {
    if (!name) name = 'Turbulent Liquid Warp';
    if (!description) description = 'Organic fluid warping displacement map.';
    if (lower.includes('wave')) {
      effects.push({
        type: 'waveWarp',
        label: 'Wave Warp',
        params: { height: 16, width: 64, speed: 18 },
      });
    } else {
      effects.push({
        type: 'turbulentDisplace',
        label: 'Turbulent Displace',
        params: { amount: 36, size: 45 },
      });
    }
    category = 'Distort';
  }

  // Contrast / Vignette / Cinematic Grade
  if (
    lower.includes('contrast') ||
    lower.includes('cinematic') ||
    lower.includes('grade') ||
    lower.includes('vignette') ||
    lower.includes('teal') ||
    lower.includes('orange') ||
    lower.includes('color')
  ) {
    if (!name) name = 'Cinematic Grade & Vignette';
    if (!description) description = 'Rich punchy film contrast with feathered optical vignette.';
    effects.push({
      type: 'contrast',
      label: 'Punch Contrast',
      params: { contrast: 24 },
    });
    effects.push({
      type: 'vignette',
      label: 'Vignette',
      params: { amount: 42, size: 65 },
    });
    category = 'Color';
  }

  // Fallback if no specific keywords matched
  if (effects.length === 0) {
    name = prompt.length > 30 ? `${prompt.slice(0, 28).trim()}...` : prompt;
    name = name.charAt(0).toUpperCase() + name.slice(1);
    description = `Custom plugin generated from: "${prompt}"`;
    effects.push({
      type: 'deepGlow',
      label: 'Deep Glow',
      params: { radius: 45, exposure: 48, threshold: 32, tintAmt: 20 },
    });
    effects.push({
      type: 'chromaticAberration',
      label: 'Chromatic Edge',
      params: { shift: 12, angle: 18 },
    });
    effects.push({
      type: 'contrast',
      label: 'Contrast Boost',
      params: { contrast: 16 },
    });
  }

  if (!name) {
    name = 'Custom AI VFX';
  }
  if (!description) {
    description = `AI effect stack for: ${prompt}`;
  }

  return {
    id: `plug_ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    description,
    author: 'AI VFX Engine',
    category,
    effects,
  };
}
