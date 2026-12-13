import type { EffectInstance, EffectType } from '../types/editor';

export interface EffectParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
}

export interface EffectDefinition {
  type: EffectType;
  name: string;
  params: EffectParamSpec[];
}

export const EFFECT_CATALOG: EffectDefinition[] = [
  // Time & Speed
  {
    type: 'twixtorPro',
    name: 'Twixtor Pro',
    params: [
      { key: 'speed', label: 'Speed %', min: -400, max: 400, step: 5, defaultValue: 40, unit: '%' },
      { key: 'motionSensitivity', label: 'Motion Sensitivity', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
      { key: 'frameBlend', label: 'Interp (0:Near 1:Mix 2:Flow)', min: 0, max: 2, step: 1, defaultValue: 2 },
      { key: 'warpSmoothness', label: 'Warp Smoothness', min: 0, max: 100, step: 1, defaultValue: 78, unit: '%' },
      { key: 'motionBlurComp', label: 'Motion Blur Comp', min: 0, max: 150, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'sTimeSlice',
    name: 'S_TimeSlice',
    params: [
      { key: 'slices', label: 'Slices', min: 3, max: 32, step: 1, defaultValue: 12 },
      { key: 'frameLag', label: 'Frame Lag', min: 1, max: 15, step: 1, defaultValue: 4, unit: 'f' },
      { key: 'direction', label: 'Axis (0:H / 1:V)', min: 0, max: 1, step: 1, defaultValue: 0 },
      { key: 'offset', label: 'Slice Offset', min: -50, max: 50, step: 1, defaultValue: 8, unit: 'px' },
    ],
  },

  // Blur & Sharpen
  {
    type: 'gaussianBlur',
    name: 'Gaussian Blur',
    params: [{ key: 'radius', label: 'Blurriness', min: 0, max: 60, step: 0.5, defaultValue: 12, unit: 'px' }],
  },
  {
    type: 'directionalBlur',
    name: 'Directional Blur',
    params: [
      { key: 'length', label: 'Blur Length', min: 0, max: 150, step: 1, defaultValue: 28, unit: 'px' },
      { key: 'angle', label: 'Direction', min: -180, max: 180, step: 1, defaultValue: 0, unit: '°' },
    ],
  },
  {
    type: 'radialBlur',
    name: 'Radial Blur',
    params: [{ key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' }],
  },
  {
    type: 'radialFastBlur',
    name: 'CC Radial Fast Blur',
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'centerX', label: 'Center X', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'centerY', label: 'Center Y', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    ],
  },
  {
    type: 'boxBlur',
    name: 'Fast Box Blur',
    params: [
      { key: 'radius', label: 'Blur Radius', min: 0, max: 50, step: 0.5, defaultValue: 10, unit: 'px' },
      { key: 'iterations', label: 'Iterations', min: 1, max: 5, step: 1, defaultValue: 2 },
    ],
  },
  {
    type: 'motionBlur',
    name: 'Motion Blur',
    params: [
      { key: 'shutter', label: 'Shutter Angle', min: 0, max: 360, step: 5, defaultValue: 180, unit: '°' },
      { key: 'samples', label: 'Trail Strength', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'forceMotionBlur',
    name: 'CC Force Motion Blur (RSMB)',
    params: [
      { key: 'shutterAngle', label: 'Shutter Angle', min: 0, max: 720, step: 10, defaultValue: 220, unit: '°' },
      { key: 'samples', label: 'Motion Samples', min: 2, max: 16, step: 1, defaultValue: 8 },
      { key: 'amount', label: 'RSMB Amount', min: 0, max: 150, step: 1, defaultValue: 85, unit: '%' },
    ],
  },
  {
    type: 'channelBlur',
    name: 'Channel Blur',
    params: [
      { key: 'redBlur', label: 'Red Blurriness', min: 0, max: 60, step: 1, defaultValue: 14, unit: 'px' },
      { key: 'greenBlur', label: 'Green Blurriness', min: 0, max: 60, step: 1, defaultValue: 0, unit: 'px' },
      { key: 'blueBlur', label: 'Blue Blurriness', min: 0, max: 60, step: 1, defaultValue: 18, unit: 'px' },
      { key: 'edgeRepeat', label: 'Repeat Edge Pixels (0/1)', min: 0, max: 1, step: 1, defaultValue: 1 },
    ],
  },
  {
    type: 'sharpen',
    name: 'Sharpen',
    params: [{ key: 'amount', label: 'Sharpen Amount', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' }],
  },
  {
    type: 'unsharpMask',
    name: 'Unsharp Mask',
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 150, step: 1, defaultValue: 60, unit: '%' },
      { key: 'radius', label: 'Radius', min: 1, max: 10, step: 0.5, defaultValue: 2, unit: 'px' },
    ],
  },

  // Color Correction
  {
    type: 'brightness',
    name: 'Brightness',
    params: [{ key: 'value', label: 'Brightness', min: -100, max: 100, step: 1, defaultValue: 15 }],
  },
  {
    type: 'contrast',
    name: 'Contrast',
    params: [{ key: 'value', label: 'Contrast', min: -100, max: 100, step: 1, defaultValue: 20 }],
  },
  {
    type: 'saturation',
    name: 'Saturation',
    params: [{ key: 'value', label: 'Saturation', min: -100, max: 100, step: 1, defaultValue: 25 }],
  },
  {
    type: 'vibrance',
    name: 'Vibrance',
    params: [{ key: 'amount', label: 'Vibrance', min: -100, max: 100, step: 1, defaultValue: 35 }],
  },
  {
    type: 'hue',
    name: 'Hue Shift',
    params: [{ key: 'angle', label: 'Hue Angle', min: -180, max: 180, step: 1, defaultValue: 30, unit: '°' }],
  },
  {
    type: 'exposure',
    name: 'Exposure',
    params: [
      { key: 'ev', label: 'Exposure (EV)', min: -3, max: 3, step: 0.05, defaultValue: 0.4 },
      { key: 'gamma', label: 'Gamma', min: 0.4, max: 2.2, step: 0.05, defaultValue: 1.0 },
    ],
  },
  {
    type: 'temperature',
    name: 'Temperature',
    params: [{ key: 'warmth', label: 'Temp (Warm/Cool)', min: -100, max: 100, step: 1, defaultValue: 22 }],
  },
  {
    type: 'tint',
    name: 'Tint',
    params: [{ key: 'tint', label: 'Green / Magenta', min: -100, max: 100, step: 1, defaultValue: 12 }],
  },
  {
    type: 'curves',
    name: 'Curves',
    params: [
      { key: 'shadows', label: 'Shadows Lift', min: -50, max: 50, step: 1, defaultValue: -8 },
      { key: 'midtones', label: 'Midtones Gamma', min: -50, max: 50, step: 1, defaultValue: 10 },
      { key: 'highlights', label: 'Highlights Gain', min: -50, max: 50, step: 1, defaultValue: 14 },
    ],
  },
  {
    type: 'colorBalance',
    name: 'Color Balance',
    params: [
      { key: 'red', label: 'Cyan / Red', min: -100, max: 100, step: 1, defaultValue: 12 },
      { key: 'green', label: 'Magenta / Green', min: -100, max: 100, step: 1, defaultValue: 0 },
      { key: 'blue', label: 'Yellow / Blue', min: -100, max: 100, step: 1, defaultValue: -10 },
    ],
  },
  {
    type: 'blackAndWhite',
    name: 'Black & White',
    params: [{ key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' }],
  },
  {
    type: 'levels',
    name: 'Levels',
    params: [
      { key: 'inBlack', label: 'Input Black', min: 0, max: 128, step: 1, defaultValue: 12 },
      { key: 'inWhite', label: 'Input White', min: 129, max: 255, step: 1, defaultValue: 242 },
      { key: 'gamma', label: 'Gamma', min: 0.3, max: 2.5, step: 0.05, defaultValue: 1.05 },
    ],
  },
  {
    type: 'invert',
    name: 'Invert',
    params: [{ key: 'blend', label: 'Blend With Original', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' }],
  },
  {
    type: 'threshold',
    name: 'Threshold',
    params: [{ key: 'level', label: 'Threshold Level', min: 1, max: 254, step: 1, defaultValue: 128 }],
  },
  {
    type: 'tritone',
    name: 'Tritone',
    params: [
      { key: 'blend', label: 'Mix', min: 0, max: 100, step: 1, defaultValue: 85, unit: '%' },
      { key: 'hue', label: 'Midtone Hue', min: 0, max: 360, step: 5, defaultValue: 200, unit: '°' },
    ],
  },
  {
    type: 'solarize',
    name: 'Solarize',
    params: [{ key: 'threshold', label: 'Threshold', min: 0, max: 255, step: 1, defaultValue: 128 }],
  },
  {
    type: 'shiftChannels',
    name: 'Shift Channels',
    params: [
      { key: 'preset', label: 'Mode (0:Off 1:Cycle 2:Red 3:G/B 4:InvB 5:Luma)', min: 0, max: 5, step: 1, defaultValue: 1 },
      { key: 'offset', label: 'RGB Bleed', min: 0, max: 40, step: 1, defaultValue: 8, unit: 'px' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
    ],
  },
  {
    type: 'magicBulletLooks',
    name: 'Magic Bullet Looks',
    params: [
      { key: 'look', label: 'Look (0:TealOrange 1:Blockbstr 2:Anime 3:Noir 4:Vintage 5:Cyber)', min: 0, max: 5, step: 1, defaultValue: 0 },
      { key: 'intensity', label: 'Look Strength', min: 0, max: 100, step: 1, defaultValue: 85, unit: '%' },
      { key: 'contrast', label: 'Punch Contrast', min: -50, max: 50, step: 1, defaultValue: 16 },
      { key: 'vignette', label: 'Lens Vignette', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    ],
  },
  {
    type: 'threeColorGradient',
    name: '3 Color Gradient',
    params: [
      { key: 'hue1', label: 'Color 1 Hue', min: 0, max: 360, step: 5, defaultValue: 195, unit: '°' },
      { key: 'hue2', label: 'Color 2 Hue', min: 0, max: 360, step: 5, defaultValue: 275, unit: '°' },
      { key: 'hue3', label: 'Color 3 Hue', min: 0, max: 360, step: 5, defaultValue: 335, unit: '°' },
      { key: 'angle', label: 'Angle', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
      { key: 'blend', label: 'Blend Mix', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'fourColorGradient',
    name: '4 Color Gradient',
    params: [
      { key: 'hueTL', label: 'Top-Left Hue', min: 0, max: 360, step: 5, defaultValue: 190, unit: '°' },
      { key: 'hueTR', label: 'Top-Right Hue', min: 0, max: 360, step: 5, defaultValue: 290, unit: '°' },
      { key: 'hueBL', label: 'Bottom-Left Hue', min: 0, max: 360, step: 5, defaultValue: 145, unit: '°' },
      { key: 'hueBR', label: 'Bottom-Right Hue', min: 0, max: 360, step: 5, defaultValue: 35, unit: '°' },
      { key: 'blend', label: 'Blend Mix', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'advancedColor',
    name: 'Advanced Color',
    params: [
      { key: 'hueShift', label: 'Hue Wheel', min: -180, max: 180, step: 1, defaultValue: 0, unit: '°' },
      { key: 'satBoost', label: 'Saturation Boost', min: -100, max: 100, step: 1, defaultValue: 32 },
      { key: 'lumaBoost', label: 'Luminance', min: -100, max: 100, step: 1, defaultValue: 12 },
      { key: 'clarity', label: 'Color Clarity', min: 0, max: 100, step: 1, defaultValue: 28, unit: '%' },
    ],
  },
  {
    type: 'colorLut',
    name: 'Apply Color LUT',
    params: [
      { key: 'lut', label: 'LUT (0:CineStill 1:Kodak 2:Bleach 3:Velvia 4:Moonlight)', min: 0, max: 4, step: 1, defaultValue: 0 },
      { key: 'intensity', label: 'LUT Intensity', min: 0, max: 100, step: 1, defaultValue: 80, unit: '%' },
    ],
  },
  {
    type: 'basicColorCorrection',
    name: 'Basic Color Correction',
    params: [
      { key: 'highlights', label: 'Highlights', min: -100, max: 100, step: 1, defaultValue: 15 },
      { key: 'shadows', label: 'Shadows', min: -100, max: 100, step: 1, defaultValue: -12 },
      { key: 'whites', label: 'Whites', min: -100, max: 100, step: 1, defaultValue: 10 },
      { key: 'blacks', label: 'Blacks', min: -100, max: 100, step: 1, defaultValue: -10 },
    ],
  },
  {
    type: 'colorGrading',
    name: 'Color Grading (Lift/Gamma/Gain)',
    params: [
      { key: 'lift', label: 'Lift (Shadows)', min: -50, max: 50, step: 1, defaultValue: -6 },
      { key: 'gamma', label: 'Gamma (Midtones)', min: -50, max: 50, step: 1, defaultValue: 8 },
      { key: 'gain', label: 'Gain (Highlights)', min: -50, max: 50, step: 1, defaultValue: 14 },
      { key: 'hueTint', label: 'Wheel Hue', min: 0, max: 360, step: 5, defaultValue: 210, unit: '°' },
      { key: 'tintAmt', label: 'Wheel Amount', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' },
    ],
  },
  {
    type: 'colorAdjust',
    name: 'Color Adjust',
    params: [
      { key: 'exposure', label: 'Exposure', min: -2, max: 2, step: 0.05, defaultValue: 0.15 },
      { key: 'saturation', label: 'Saturation', min: -100, max: 100, step: 1, defaultValue: 24 },
      { key: 'warmth', label: 'Color Temp', min: -100, max: 100, step: 1, defaultValue: 14 },
    ],
  },
  {
    type: 'ccToner',
    name: 'CC Toner',
    params: [
      { key: 'highlightsHue', label: 'Highlights Hue', min: 0, max: 360, step: 5, defaultValue: 48, unit: '°' },
      { key: 'midtonesHue', label: 'Midtones Hue', min: 0, max: 360, step: 5, defaultValue: 210, unit: '°' },
      { key: 'shadowsHue', label: 'Shadows Hue', min: 0, max: 360, step: 5, defaultValue: 245, unit: '°' },
      { key: 'blend', label: 'Blend Mix', min: 0, max: 100, step: 1, defaultValue: 80, unit: '%' },
    ],
  },
  {
    type: 'colorKey',
    name: 'Color Key',
    params: [
      { key: 'targetHue', label: 'Key Hue', min: 0, max: 360, step: 2, defaultValue: 120, unit: '°' },
      { key: 'tolerance', label: 'Tolerance', min: 5, max: 100, step: 1, defaultValue: 35, unit: '%' },
      { key: 'feather', label: 'Edge Feather', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
      { key: 'despill', label: 'Spill Suppress', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    ],
  },

  // Glow & Lighting
  {
    type: 'deepGlow',
    name: 'Deep Glow',
    params: [
      { key: 'radius', label: 'Glow Radius', min: 10, max: 180, step: 2, defaultValue: 65, unit: 'px' },
      { key: 'exposure', label: 'Exposure', min: 0.2, max: 3.0, step: 0.05, defaultValue: 1.35 },
      { key: 'threshold', label: 'Threshold', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'aspect', label: 'Aspect Ratio', min: -50, max: 50, step: 1, defaultValue: 0, unit: '%' },
      { key: 'hue', label: 'Tint Hue', min: 0, max: 360, step: 5, defaultValue: 200, unit: '°' },
      { key: 'tintAmt', label: 'Tint Mix', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
    ],
  },
  {
    type: 'liquidGlass',
    name: 'Liquid Glass',
    params: [
      { key: 'refraction', label: 'Refraction', min: 0, max: 100, step: 1, defaultValue: 48, unit: '%' },
      { key: 'frostBlur', label: 'Frost Blur', min: 0, max: 30, step: 0.5, defaultValue: 6, unit: 'px' },
      { key: 'dispersion', label: 'Chromatic Edge', min: 0, max: 40, step: 1, defaultValue: 14, unit: 'px' },
      { key: 'rimHighlight', label: 'Glass Rim Shine', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    ],
  },
  {
    type: 'energyBeam',
    name: 'Energy Beam',
    params: [
      { key: 'intensity', label: 'Beam Glow', min: 0, max: 200, step: 5, defaultValue: 120, unit: '%' },
      { key: 'thickness', label: 'Beam Width', min: 2, max: 60, step: 1, defaultValue: 18, unit: 'px' },
      { key: 'angle', label: 'Angle', min: -180, max: 180, step: 2, defaultValue: -28, unit: '°' },
      { key: 'hue', label: 'Beam Hue', min: 0, max: 360, step: 5, defaultValue: 195, unit: '°' },
      { key: 'turbulence', label: 'Arc Ripple', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'lightning',
    name: 'Lightning',
    params: [
      { key: 'intensity', label: 'Arc Brightness', min: 0, max: 200, step: 5, defaultValue: 115, unit: '%' },
      { key: 'bolts', label: 'Bolt Count', min: 1, max: 5, step: 1, defaultValue: 2 },
      { key: 'branching', label: 'Branching', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'glow', label: 'Core Glow', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
      { key: 'hue', label: 'Bolt Hue', min: 0, max: 360, step: 5, defaultValue: 35, unit: '°' },
    ],
  },
  {
    type: 'anamorphicStreak',
    name: 'Anamorphic Streak',
    params: [
      { key: 'threshold', label: 'Threshold', min: 10, max: 98, step: 1, defaultValue: 68, unit: '%' },
      { key: 'streakLen', label: 'Streak Length', min: 20, max: 250, step: 5, defaultValue: 135, unit: '%' },
      { key: 'intensity', label: 'Intensity', min: 0, max: 200, step: 5, defaultValue: 110, unit: '%' },
      { key: 'hue', label: 'Streak Hue', min: 0, max: 360, step: 5, defaultValue: 340, unit: '°' },
    ],
  },
  {
    type: 'glow',
    name: 'Glow',
    params: [
      { key: 'radius', label: 'Glow Radius', min: 0, max: 80, step: 1, defaultValue: 24, unit: 'px' },
      { key: 'intensity', label: 'Intensity', min: 0, max: 200, step: 1, defaultValue: 85, unit: '%' },
    ],
  },
  {
    type: 'advancedGlow',
    name: 'Advanced Glow',
    params: [
      { key: 'threshold', label: 'Threshold', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'radius', label: 'Spread Radius', min: 0, max: 100, step: 1, defaultValue: 32, unit: 'px' },
      { key: 'intensity', label: 'Intensity', min: 0, max: 250, step: 1, defaultValue: 110, unit: '%' },
    ],
  },
  {
    type: 'lightRays',
    name: 'Light Rays',
    params: [
      { key: 'intensity', label: 'Intensity', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'centerX', label: 'Source X', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'centerY', label: 'Source Y', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    ],
  },
  {
    type: 'lensFlare',
    name: 'Lens Flare',
    params: [
      { key: 'brightness', label: 'Flare Brightness', min: 0, max: 150, step: 1, defaultValue: 75, unit: '%' },
      { key: 'posX', label: 'Flare X', min: 0, max: 100, step: 1, defaultValue: 68, unit: '%' },
      { key: 'posY', label: 'Flare Y', min: 0, max: 100, step: 1, defaultValue: 28, unit: '%' },
    ],
  },
  {
    type: 'bloom',
    name: 'Bloom',
    params: [
      { key: 'threshold', label: 'Luminance Gate', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
      { key: 'radius', label: 'Bloom Radius', min: 1, max: 60, step: 1, defaultValue: 20, unit: 'px' },
      { key: 'intensity', label: 'Amount', min: 0, max: 150, step: 1, defaultValue: 70, unit: '%' },
    ],
  },
  {
    type: 'outerGlow',
    name: 'Outer Glow',
    params: [
      { key: 'radius', label: 'Size', min: 0, max: 60, step: 1, defaultValue: 18, unit: 'px' },
      { key: 'intensity', label: 'Strength', min: 0, max: 200, step: 1, defaultValue: 90, unit: '%' },
    ],
  },
  {
    type: 'innerGlow',
    name: 'Inner Glow',
    params: [
      { key: 'radius', label: 'Choke / Size', min: 0, max: 50, step: 1, defaultValue: 16, unit: 'px' },
      { key: 'intensity', label: 'Strength', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    ],
  },
  {
    type: 'outlineRainbowGlow',
    name: 'Outline Rainbow Glow',
    params: [
      { key: 'thickness', label: 'Outline Width', min: 1, max: 36, step: 1, defaultValue: 8, unit: 'px' },
      { key: 'glowRadius', label: 'Glow Spread', min: 0, max: 64, step: 1, defaultValue: 24, unit: 'px' },
      { key: 'intensity', label: 'Glow Intensity', min: 0, max: 300, step: 5, defaultValue: 160, unit: '%' },
      { key: 'threshold', label: 'Edge Sensitivity', min: 2, max: 95, step: 1, defaultValue: 22, unit: '%' },
      { key: 'colorMode', label: 'Color Mode (0:Rainbow 1:Cyber 2:Flame 3:Electric)', min: 0, max: 3, step: 1, defaultValue: 0 },
      { key: 'speed', label: 'Shift Speed', min: -10, max: 10, step: 0.1, defaultValue: 2.5, unit: 'Hz' },
      { key: 'hueOffset', label: 'Base Hue / Color', min: 0, max: 360, step: 5, defaultValue: 0, unit: '°' },
      { key: 'spread', label: 'Color Mixing Spread', min: 0.5, max: 6, step: 0.25, defaultValue: 2.2, unit: 'x' },
      { key: 'outlineOnly', label: 'Outline Only (0/1)', min: 0, max: 1, step: 1, defaultValue: 0 },
    ],
  },
  {
    type: 'dropShadow',
    name: 'Drop Shadow',
    params: [
      { key: 'opacity', label: 'Opacity', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
      { key: 'distance', label: 'Distance', min: 0, max: 80, step: 1, defaultValue: 18, unit: 'px' },
      { key: 'softness', label: 'Softness', min: 0, max: 60, step: 1, defaultValue: 22, unit: 'px' },
      { key: 'direction', label: 'Direction', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
    ],
  },
  {
    type: 'gradientRamp',
    name: 'Gradient Ramp',
    params: [
      { key: 'blend', label: 'Blend Overlay', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'angle', label: 'Ramp Angle', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
      { key: 'hueA', label: 'Start Hue', min: 0, max: 360, step: 5, defaultValue: 200, unit: '°' },
      { key: 'hueB', label: 'End Hue', min: 0, max: 360, step: 5, defaultValue: 295, unit: '°' },
    ],
  },

  // Distortion
  {
    type: 'motionTile',
    name: 'Motion Tile',
    params: [
      { key: 'scale', label: 'Tile Scale', min: 25, max: 250, step: 1, defaultValue: 100, unit: '%' },
      { key: 'mirror', label: 'Mirror Edges (0/1)', min: 0, max: 1, step: 1, defaultValue: 1 },
      { key: 'phase', label: 'Phase Shift', min: -100, max: 100, step: 1, defaultValue: 0, unit: '%' },
    ],
  },
  {
    type: 'motionCurves',
    name: 'Motion Curves',
    params: [
      { key: 'mode', label: 'Curve (0:Ease 1:SnapZoom 2:WhipPan 3:Wave 4:Bounce)', min: 0, max: 4, step: 1, defaultValue: 1 },
      { key: 'zoom', label: 'Zoom Curve', min: -75, max: 160, step: 1, defaultValue: 38, unit: '%' },
      { key: 'shiftX', label: 'Curve Pan X', min: -100, max: 100, step: 1, defaultValue: 0, unit: '%' },
      { key: 'shiftY', label: 'Curve Pan Y', min: -100, max: 100, step: 1, defaultValue: 0, unit: '%' },
      { key: 'rotation', label: 'Curve Twist', min: -90, max: 90, step: 1, defaultValue: 8, unit: '°' },
      { key: 'motionBlur', label: 'Curve Blur', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'speed', label: 'Cycle Rate', min: 0.2, max: 6, step: 0.1, defaultValue: 1.5, unit: 'Hz' },
      { key: 'mirrorEdges', label: 'Mirror Edges (0/1)', min: 0, max: 1, step: 1, defaultValue: 1 },
    ],
  },
  {
    type: 'ccLens',
    name: 'CC Lens',
    params: [
      { key: 'size', label: 'Size', min: 5, max: 200, step: 1, defaultValue: 75 },
      { key: 'convergence', label: 'Convergence', min: -100, max: 100, step: 1, defaultValue: 45 },
    ],
  },
  {
    type: 'opticsCompensation',
    name: 'Optics Compensation',
    params: [
      { key: 'fov', label: 'Field Of View', min: 0, max: 160, step: 1, defaultValue: 90, unit: '°' },
      { key: 'reverseLens', label: 'Reverse Lens Distortion (0/1)', min: 0, max: 1, step: 1, defaultValue: 1 },
      { key: 'centerX', label: 'Center X', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'centerY', label: 'Center Y', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    ],
  },
  {
    type: 'twirl',
    name: 'Twirl',
    params: [
      { key: 'angle', label: 'Angle', min: -360, max: 360, step: 5, defaultValue: 65, unit: '°' },
      { key: 'radius', label: 'Radius', min: 10, max: 100, step: 1, defaultValue: 55, unit: '%' },
    ],
  },
  {
    type: 'displacementMap',
    name: 'Displacement Map',
    params: [
      { key: 'scaleX', label: 'Max Horizontal', min: -80, max: 80, step: 1, defaultValue: 18, unit: 'px' },
      { key: 'scaleY', label: 'Max Vertical', min: -80, max: 80, step: 1, defaultValue: 12, unit: 'px' },
    ],
  },
  {
    type: 'turbulentDisplace',
    name: 'Turbulent Displace',
    params: [
      { key: 'amount', label: 'Amount', min: 0, max: 100, step: 1, defaultValue: 28 },
      { key: 'size', label: 'Size', min: 10, max: 200, step: 2, defaultValue: 55 },
      { key: 'evolution', label: 'Evolution', min: 0, max: 360, step: 5, defaultValue: 45, unit: '°' },
    ],
  },
  {
    type: 'waveWarp',
    name: 'Wave Warp',
    params: [
      { key: 'waveType', label: 'Wave Type (0:Sine 1:Sq 2:Noise 3:Tri)', min: 0, max: 3, step: 1, defaultValue: 2 },
      { key: 'height', label: 'Wave Height', min: 0, max: 60, step: 1, defaultValue: 14, unit: 'px' },
      { key: 'width', label: 'Wave Width', min: 10, max: 250, step: 2, defaultValue: 80, unit: 'px' },
      { key: 'speed', label: 'Wave Speed', min: -20, max: 20, step: 0.5, defaultValue: 6 },
      { key: 'phase', label: 'Phase', min: 0, max: 360, step: 5, defaultValue: 0, unit: '°' },
    ],
  },
  {
    type: 'ripple',
    name: 'Ripple',
    params: [
      { key: 'amplitude', label: 'Amplitude', min: 0, max: 50, step: 1, defaultValue: 14 },
      { key: 'frequency', label: 'Frequency', min: 1, max: 30, step: 1, defaultValue: 8 },
    ],
  },
  {
    type: 'mirror',
    name: 'Mirror',
    params: [{ key: 'axis', label: 'Mode (0:H / 1:V / 2:Quad)', min: 0, max: 2, step: 1, defaultValue: 0 }],
  },
  {
    type: 'zoomDistortion',
    name: 'Zoom Distortion',
    params: [{ key: 'strength', label: 'Optics / Bulge', min: -100, max: 100, step: 1, defaultValue: 35 }],
  },
  {
    type: 'chromaticAberration',
    name: 'Chromatic Aberration',
    params: [{ key: 'shift', label: 'Dispersion', min: 0, max: 30, step: 0.5, defaultValue: 6, unit: 'px' }],
  },
  {
    type: 'rgbSplit',
    name: 'RGB Split',
    params: [
      { key: 'offsetX', label: 'Offset X', min: -40, max: 40, step: 1, defaultValue: 8, unit: 'px' },
      { key: 'offsetY', label: 'Offset Y', min: -40, max: 40, step: 1, defaultValue: -4, unit: 'px' },
    ],
  },
  {
    type: 'glitch',
    name: 'Glitch',
    params: [
      { key: 'intensity', label: 'Glitch Amount', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'slices', label: 'Slice Density', min: 2, max: 32, step: 1, defaultValue: 10 },
    ],
  },
  {
    type: 'shatter',
    name: 'Shatter',
    params: [
      { key: 'force', label: 'Force / Explosion', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
      { key: 'radius', label: 'Blast Radius', min: 10, max: 100, step: 1, defaultValue: 60, unit: '%' },
      { key: 'pieces', label: 'Shard Pieces', min: 6, max: 36, step: 1, defaultValue: 18 },
      { key: 'spin', label: 'Shard Spin', min: 0, max: 180, step: 5, defaultValue: 45, unit: '°' },
      { key: 'gravity', label: 'Gravity', min: -50, max: 100, step: 1, defaultValue: 20 },
    ],
  },
  {
    type: 'cardWipe',
    name: 'Card Wipe',
    params: [
      { key: 'completion', label: 'Transition Completion', min: 0, max: 100, step: 1, defaultValue: 38, unit: '%' },
      { key: 'rows', label: 'Rows', min: 2, max: 14, step: 1, defaultValue: 5 },
      { key: 'cols', label: 'Columns', min: 2, max: 14, step: 1, defaultValue: 6 },
      { key: 'flipAxis', label: 'Flip Axis (0:H / 1:V)', min: 0, max: 1, step: 1, defaultValue: 0 },
      { key: 'jitter', label: 'Flip Timing Jitter', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
    ],
  },
  {
    type: 'radialChromatic',
    name: 'Radial Chromatic',
    params: [
      { key: 'shift', label: 'Radial Shift', min: 0, max: 45, step: 1, defaultValue: 16, unit: 'px' },
      { key: 'falloff', label: 'Edge Falloff', min: 10, max: 100, step: 1, defaultValue: 55, unit: '%' },
    ],
  },
  {
    type: 'bumpmap',
    name: 'Bumpmap',
    params: [
      { key: 'depth', label: 'Bump Depth', min: 0, max: 100, step: 1, defaultValue: 45 },
      { key: 'angle', label: 'Light Angle', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
      { key: 'gloss', label: 'Surface Gloss', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    ],
  },

  // Stylization
  {
    type: 'timewarp',
    name: 'Timewarp / Twixtor',
    params: [
      { key: 'speed', label: 'Speed', min: -400, max: 400, step: 5, defaultValue: 65, unit: '%' },
      { key: 'pixelMotion', label: 'Pixel Motion Blend (0/1)', min: 0, max: 1, step: 1, defaultValue: 1 },
      { key: 'motionBlur', label: 'Motion Blur Amount', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'posterizeTime',
    name: 'Posterize Time',
    params: [
      { key: 'fps', label: 'Frame Rate', min: 1, max: 60, step: 1, defaultValue: 12, unit: 'fps' },
    ],
  },
  {
    type: 'timeSlice',
    name: 'Time Slice',
    params: [
      { key: 'slices', label: 'Slice Bands', min: 3, max: 24, step: 1, defaultValue: 10 },
      { key: 'delay', label: 'Frame Lag', min: 1, max: 15, step: 1, defaultValue: 4, unit: 'f' },
      { key: 'direction', label: 'Direction (0:H / 1:V)', min: 0, max: 1, step: 1, defaultValue: 0 },
    ],
  },
  {
    type: 'tvDamage',
    name: 'S_TVDamage (VHS Rewind)',
    params: [
      { key: 'fastForward', label: 'Fast Forward Amt', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'vcrJitter', label: 'VCR Sync Tear', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
      { key: 'scanlines', label: 'Scanlines', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
      { key: 'staticNoise', label: 'Static Snow', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    ],
  },
  {
    type: 'echoTrail',
    name: 'Echo (Ghost Trail)',
    params: [
      { key: 'decay', label: 'Decay', min: 10, max: 95, step: 1, defaultValue: 65, unit: '%' },
      { key: 'echoes', label: 'Number of Echoes', min: 1, max: 6, step: 1, defaultValue: 3 },
    ],
  },
  {
    type: 'halftone',
    name: 'CC Halftone Dots',
    params: [
      { key: 'size', label: 'Dot Grid Size', min: 4, max: 28, step: 1, defaultValue: 10, unit: 'px' },
      { key: 'contrast', label: 'Dot Contrast', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
    ],
  },
  {
    type: 'filmGrain',
    name: 'Film Grain',
    params: [{ key: 'amount', label: 'Grain Intensity', min: 0, max: 100, step: 1, defaultValue: 28, unit: '%' }],
  },
  {
    type: 'noise',
    name: 'Noise',
    params: [{ key: 'amount', label: 'Noise Amount', min: 0, max: 100, step: 1, defaultValue: 22, unit: '%' }],
  },
  {
    type: 'pixelate',
    name: 'Pixelate',
    params: [{ key: 'size', label: 'Block Size', min: 2, max: 48, step: 1, defaultValue: 10, unit: 'px' }],
  },
  {
    type: 'posterize',
    name: 'Posterize',
    params: [{ key: 'levels', label: 'Levels', min: 2, max: 24, step: 1, defaultValue: 6 }],
  },
  {
    type: 'vignette',
    name: 'Vignette',
    params: [
      { key: 'amount', label: 'Darkness', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'feather', label: 'Feather', min: 10, max: 100, step: 1, defaultValue: 60, unit: '%' },
    ],
  },
  {
    type: 'sharpenedEdges',
    name: 'Sharpened Edges',
    params: [{ key: 'strength', label: 'Edge Gain', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }],
  },
  {
    type: 'findEdges',
    name: 'Find Edges',
    params: [
      { key: 'strength', label: 'Edge Strength', min: 10, max: 200, step: 5, defaultValue: 110, unit: '%' },
      { key: 'threshold', label: 'Noise Floor', min: 0, max: 80, step: 1, defaultValue: 14, unit: '%' },
      { key: 'invert', label: 'Invert (0:Ink / 1:Glow)', min: 0, max: 1, step: 1, defaultValue: 0 },
      { key: 'blend', label: 'Blend', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
    ],
  },
  {
    type: 'polytrace',
    name: 'Polytrace',
    params: [
      { key: 'cellSize', label: 'Polygon Size', min: 12, max: 96, step: 2, defaultValue: 32, unit: 'px' },
      { key: 'jitter', label: 'Facet Jitter', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'edgeBoost', label: 'Facet Stroke', min: 0, max: 100, step: 1, defaultValue: 22, unit: '%' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
    ],
  },
  {
    type: 'cartoon',
    name: 'Cartoon',
    params: [
      { key: 'levels', label: 'Color Bands', min: 3, max: 12, step: 1, defaultValue: 5 },
      { key: 'edge', label: 'Ink Edge', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    ],
  },
  {
    type: 'vhs',
    name: 'VHS',
    params: [
      { key: 'scanlines', label: 'Scanlines', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'bleed', label: 'Tape Bleed', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'retroFilm',
    name: 'Retro Film',
    params: [
      { key: 'fade', label: 'Film Fade', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
      { key: 'sepia', label: 'Warm Sepia', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
    ],
  },
  {
    type: 'memory',
    name: 'Memory',
    params: [
      { key: 'intensity', label: 'Memory Strength', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
      { key: 'dreamGlow', label: 'Dream Halation', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
      { key: 'warmth', label: 'Nostalgia Warmth', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'fade', label: 'Shadow Fade', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
      { key: 'echoTrail', label: 'Memory Ghost', min: 0, max: 100, step: 1, defaultValue: 52, unit: '%' },
      { key: 'vignette', label: 'Soft Vignette', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'blobTracker',
    name: 'Blob Tracker',
    params: [
      { key: 'sensitivity', label: 'Track Sensitivity', min: 10, max: 100, step: 1, defaultValue: 60, unit: '%' },
      { key: 'boxes', label: 'Tracker Nodes', min: 2, max: 12, step: 1, defaultValue: 5 },
      { key: 'lineOpacity', label: 'HUD Opacity', min: 0, max: 100, step: 1, defaultValue: 85, unit: '%' },
      { key: 'hue', label: 'HUD Hue', min: 0, max: 360, step: 5, defaultValue: 175, unit: '°' },
    ],
  },

  // Boris FX (S_)
  {
    type: 'sBlurMoCurves',
    name: 'S_BlurMoCurves',
    params: [
      { key: 'zDist', label: 'Z Dist (Zoom)', min: -80, max: 120, step: 1, defaultValue: 32, unit: '%' },
      { key: 'rotate', label: 'Rotate', min: -90, max: 90, step: 1, defaultValue: 12, unit: '°' },
      { key: 'shiftX', label: 'Shift X', min: -100, max: 100, step: 1, defaultValue: 0, unit: '%' },
      { key: 'shiftY', label: 'Shift Y', min: -100, max: 100, step: 1, defaultValue: 0, unit: '%' },
      { key: 'motionBlur', label: 'Motion Blur', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'mirrorEdges', label: 'Reflect Edges (0/1)', min: 0, max: 1, step: 1, defaultValue: 1 },
    ],
  },
  {
    type: 'sShake',
    name: 'S_Shake',
    params: [
      { key: 'amplitude', label: 'Amplitude', min: 0, max: 100, step: 1, defaultValue: 32 },
      { key: 'frequency', label: 'Frequency', min: 0.5, max: 25, step: 0.5, defaultValue: 8, unit: 'Hz' },
      { key: 'zShake', label: 'Z Shake', min: 0, max: 60, step: 1, defaultValue: 14, unit: '%' },
      { key: 'tilt', label: 'Tilt Shake', min: 0, max: 35, step: 1, defaultValue: 5, unit: '°' },
      { key: 'motionBlur', label: 'Motion Blur', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'sGlow',
    name: 'S_Glow',
    params: [
      { key: 'brightness', label: 'Brightness', min: 0, max: 300, step: 5, defaultValue: 135, unit: '%' },
      { key: 'threshold', label: 'Threshold', min: 0, max: 100, step: 1, defaultValue: 58, unit: '%' },
      { key: 'glowWidth', label: 'Glow Width', min: 2, max: 100, step: 1, defaultValue: 28, unit: 'px' },
      { key: 'hue', label: 'Glow Hue', min: 0, max: 360, step: 5, defaultValue: 205, unit: '°' },
      { key: 'tintAmt', label: 'Color Mix', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
    ],
  },
  {
    type: 'sGlow2',
    name: 'S_Glow 2',
    params: [
      { key: 'brightness', label: 'Brightness', min: 0, max: 300, step: 5, defaultValue: 150, unit: '%' },
      { key: 'threshold', label: 'Threshold', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'radius', label: 'Gaussian Radius', min: 4, max: 140, step: 2, defaultValue: 42, unit: 'px' },
      { key: 'smoothness', label: 'Smoothness', min: 0, max: 100, step: 1, defaultValue: 85, unit: '%' },
    ],
  },
  {
    type: 'sGlint',
    name: 'S_Glint',
    params: [
      { key: 'threshold', label: 'Threshold', min: 15, max: 98, step: 1, defaultValue: 70, unit: '%' },
      { key: 'glintSize', label: 'Glint Size', min: 10, max: 160, step: 2, defaultValue: 65, unit: 'px' },
      { key: 'brightness', label: 'Brightness', min: 0, max: 250, step: 5, defaultValue: 125, unit: '%' },
      { key: 'angle', label: 'Star Angle', min: 0, max: 90, step: 1, defaultValue: 15, unit: '°' },
      { key: 'hue', label: 'Glint Hue', min: 0, max: 360, step: 5, defaultValue: 195, unit: '°' },
    ],
  },
  {
    type: 'sEmboss',
    name: 'S_Emboss',
    params: [
      { key: 'relief', label: 'Relief Amount', min: 0, max: 100, step: 1, defaultValue: 55 },
      { key: 'angle', label: 'Light Angle', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, defaultValue: 85, unit: '%' },
    ],
  },
  {
    type: 'sEmbossShiny',
    name: 'S_EmbossShiny',
    params: [
      { key: 'relief', label: 'Relief Depth', min: 0, max: 100, step: 1, defaultValue: 65 },
      { key: 'gloss', label: 'Specular Shine', min: 0, max: 100, step: 1, defaultValue: 70, unit: '%' },
      { key: 'angle', label: 'Light Angle', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
    ],
  },
  {
    type: 'sInvert',
    name: 'S_Invert',
    params: [
      { key: 'invertLuma', label: 'Invert Luma', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
      { key: 'invertChroma', label: 'Invert Chroma', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' },
    ],
  },
  {
    type: 'sFlicker',
    name: 'S_Flicker',
    params: [
      { key: 'amplitude', label: 'Amplitude', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'frequency', label: 'Speed', min: 1, max: 30, step: 1, defaultValue: 14, unit: 'Hz' },
      { key: 'bias', label: 'Luma Bias', min: -50, max: 50, step: 1, defaultValue: 0 },
    ],
  },
  {
    type: 'sMathOps',
    name: 'S_MathOps',
    params: [
      { key: 'mode', label: 'Op (0:Gain 1:Screen 2:Mult 3:Solar)', min: 0, max: 3, step: 1, defaultValue: 0 },
      { key: 'scale', label: 'Channel Scale', min: 0.2, max: 3.0, step: 0.05, defaultValue: 1.25 },
      { key: 'offset', label: 'Offset', min: -100, max: 100, step: 1, defaultValue: 0 },
    ],
  },
  {
    type: 'sSharpen',
    name: 'S_Sharpen',
    params: [
      { key: 'sharpen', label: 'Sharpen', min: 0, max: 200, step: 5, defaultValue: 75, unit: '%' },
      { key: 'radius', label: 'Detail Radius', min: 1, max: 8, step: 0.5, defaultValue: 2, unit: 'px' },
    ],
  },
  {
    type: 'sGlowAura',
    name: 'S_GlowAura',
    params: [
      { key: 'auraWidth', label: 'Aura Width', min: 4, max: 80, step: 1, defaultValue: 26, unit: 'px' },
      { key: 'frequency', label: 'Aura Rings', min: 1, max: 12, step: 1, defaultValue: 4 },
      { key: 'intensity', label: 'Intensity', min: 0, max: 200, step: 5, defaultValue: 115, unit: '%' },
      { key: 'speed', label: 'Phase Speed', min: 0, max: 8, step: 0.2, defaultValue: 2.2, unit: 'Hz' },
      { key: 'hue', label: 'Base Hue', min: 0, max: 360, step: 5, defaultValue: 285, unit: '°' },
    ],
  },
  {
    type: 'sGlowAura2',
    name: 'S_GlowAura 2',
    params: [
      { key: 'auraWidth', label: 'Aura Spread', min: 4, max: 80, step: 1, defaultValue: 32, unit: 'px' },
      { key: 'rings', label: 'Radial Bands', min: 2, max: 10, step: 1, defaultValue: 5 },
      { key: 'intensity', label: 'Intensity', min: 0, max: 200, step: 5, defaultValue: 110, unit: '%' },
      { key: 'hue', label: 'Aura Hue', min: 0, max: 360, step: 5, defaultValue: 190, unit: '°' },
    ],
  },
  {
    type: 'sGradient',
    name: 'S_Gradient',
    params: [
      { key: 'startHue', label: 'Start Hue', min: 0, max: 360, step: 5, defaultValue: 210, unit: '°' },
      { key: 'endHue', label: 'End Hue', min: 0, max: 360, step: 5, defaultValue: 310, unit: '°' },
      { key: 'angle', label: 'Ramp Angle', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
      { key: 'blend', label: 'Blend Mix', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
    ],
  },
  {
    type: 'sHalfTone',
    name: 'S_HalfTone',
    params: [
      { key: 'dotSize', label: 'Dot Frequency', min: 4, max: 28, step: 1, defaultValue: 9, unit: 'px' },
      { key: 'contrast', label: 'Contrast', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
      { key: 'colorize', label: 'Preserve Color (0/1)', min: 0, max: 1, step: 1, defaultValue: 1 },
    ],
  },
  {
    type: 'sHotspots',
    name: 'S_Hotspots',
    params: [
      { key: 'threshold', label: 'Luma Threshold', min: 10, max: 98, step: 1, defaultValue: 65, unit: '%' },
      { key: 'softness', label: 'Softness', min: 1, max: 50, step: 1, defaultValue: 15, unit: '%' },
      { key: 'boost', label: 'Hotspot Gain', min: 0, max: 200, step: 5, defaultValue: 100, unit: '%' },
    ],
  },
  {
    type: 'sScanLines',
    name: 'S_ScanLines',
    params: [
      { key: 'frequency', label: 'Line Spacing', min: 2, max: 20, step: 1, defaultValue: 5, unit: 'px' },
      { key: 'thickness', label: 'Line Width', min: 10, max: 90, step: 1, defaultValue: 45, unit: '%' },
      { key: 'opacity', label: 'Scanline Opacity', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    ],
  },
  {
    type: 'sDistortRGB',
    name: 'S_DistortRGB',
    params: [
      { key: 'amount', label: 'Distort Amount', min: 0, max: 60, step: 1, defaultValue: 18, unit: 'px' },
      { key: 'frequency', label: 'Wave Freq', min: 1, max: 20, step: 1, defaultValue: 6 },
      { key: 'angle', label: 'Direction', min: 0, max: 360, step: 5, defaultValue: 25, unit: '°' },
      { key: 'speed', label: 'Shift Speed', min: 0, max: 10, step: 0.5, defaultValue: 3 },
    ],
  },
  {
    type: 'sDropShadow',
    name: 'S_DropShadow',
    params: [
      { key: 'opacity', label: 'Shadow Opacity', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
      { key: 'distance', label: 'Offset Distance', min: 0, max: 80, step: 1, defaultValue: 20, unit: 'px' },
      { key: 'softness', label: 'Softness', min: 0, max: 60, step: 1, defaultValue: 18, unit: 'px' },
      { key: 'direction', label: 'Angle', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
    ],
  },
  {
    type: 'sFilmDamage',
    name: 'S_FilmDamage',
    params: [
      { key: 'grain', label: 'Film Grain', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'scratches', label: 'Scratches', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'shake', label: 'Gate Shake', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
      { key: 'sepia', label: 'Vintage Tone', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'dust', label: 'Dust Specks', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
    ],
  },
  {
    type: 'sJpegDamage',
    name: 'S_JpegDamage',
    params: [
      { key: 'blockiness', label: 'Block Size', min: 4, max: 48, step: 2, defaultValue: 14, unit: 'px' },
      { key: 'corrupt', label: 'Block Artifacting', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'colorShift', label: 'Chroma Quantize', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    ],
  },
  {
    type: 'sPsykoBlobs',
    name: 'S_PsykoBlobs',
    params: [
      { key: 'scale', label: 'Blob Scale', min: 10, max: 150, step: 2, defaultValue: 50 },
      { key: 'speed', label: 'Flow Speed', min: 0, max: 8, step: 0.2, defaultValue: 2 },
      { key: 'contrast', label: 'Saturation Punch', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
      { key: 'blend', label: 'Blend Mix', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    ],
  },
  {
    type: 'sWarpBubble',
    name: 'S_WarpBubble',
    params: [
      { key: 'amplitude', label: 'Bubble Strength', min: 0, max: 60, step: 1, defaultValue: 22, unit: 'px' },
      { key: 'frequency', label: 'Bubble Count', min: 1, max: 18, step: 1, defaultValue: 6 },
      { key: 'speed', label: 'Evolution Speed', min: 0, max: 8, step: 0.2, defaultValue: 2.5 },
    ],
  },
  {
    type: 'sWarpChroma',
    name: 'S_WarpChroma',
    params: [
      { key: 'spread', label: 'Spectrum Spread', min: 0, max: 60, step: 1, defaultValue: 24, unit: 'px' },
      { key: 'steps', label: 'Prism Steps', min: 3, max: 12, step: 1, defaultValue: 6 },
      { key: 'angle', label: 'Warp Angle', min: 0, max: 360, step: 5, defaultValue: 0, unit: '°' },
    ],
  },
  {
    type: 'sWarpPuddle',
    name: 'S_WarpPuddle',
    params: [
      { key: 'amplitude', label: 'Ripple Depth', min: 0, max: 60, step: 1, defaultValue: 22, unit: 'px' },
      { key: 'ringWidth', label: 'Ring Size', min: 10, max: 120, step: 2, defaultValue: 45, unit: 'px' },
      { key: 'speed', label: 'Ripple Speed', min: 0, max: 10, step: 0.2, defaultValue: 4 },
    ],
  },
  {
    type: 'sDistortBlur',
    name: 'S_DistortBlur',
    params: [
      { key: 'zoomAmount', label: 'Zoom Warp', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
      { key: 'dirShift', label: 'Dir Blur Shift', min: 0, max: 60, step: 1, defaultValue: 16, unit: 'px' },
      { key: 'angle', label: 'Blur Angle', min: -180, max: 180, step: 2, defaultValue: 20, unit: '°' },
    ],
  },
  {
    type: 'sTextureFlux',
    name: 'S_TextureFlux',
    params: [
      { key: 'scale', label: 'Cell Scale', min: 10, max: 120, step: 2, defaultValue: 42 },
      { key: 'speed', label: 'Flux Speed', min: 0, max: 8, step: 0.2, defaultValue: 2.4 },
      { key: 'hue', label: 'Plasma Hue', min: 0, max: 360, step: 5, defaultValue: 195, unit: '°' },
      { key: 'blend', label: 'Blend Mix', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
    ],
  },
  {
    type: 'sTimeWarpRGB',
    name: 'S_TimeWarpRGB',
    params: [
      { key: 'redShift', label: 'Red Channel Offset', min: -40, max: 40, step: 1, defaultValue: 16, unit: 'px' },
      { key: 'greenShift', label: 'Green Offset', min: -40, max: 40, step: 1, defaultValue: 0, unit: 'px' },
      { key: 'blueShift', label: 'Blue Channel Offset', min: -40, max: 40, step: 1, defaultValue: -16, unit: 'px' },
      { key: 'radial', label: 'Radial Spread', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
    ],
  },
  {
    type: 'sEdgeColorize',
    name: 'S_EdgeColorize',
    params: [
      { key: 'edgeStrength', label: 'Edge Gain', min: 10, max: 250, step: 5, defaultValue: 135, unit: '%' },
      { key: 'threshold', label: 'Edge Threshold', min: 0, max: 80, step: 1, defaultValue: 14, unit: '%' },
      { key: 'hue', label: 'Neon Edge Hue', min: 0, max: 360, step: 5, defaultValue: 30, unit: '°' },
      { key: 'bgDim', label: 'Background Dim', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
    ],
  },
];

export function getEffectDefinition(type: EffectType): EffectDefinition | undefined {
  return EFFECT_CATALOG.find((e) => e.type === type);
}

export function createEffectInstance(type: EffectType): EffectInstance {
  const def = getEffectDefinition(type);
  if (!def) {
    throw new Error(`Unknown effect type: ${type}`);
  }
  const params: Record<string, number> = {};
  for (const p of def.params) {
    params[p.key] = p.defaultValue;
  }
  return {
    id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: def.type,
    name: def.name,
    enabled: true,
    params,
  };
}

export type EffectCategory =
  | 'Time & Speed'
  | 'Blur & Sharpen'
  | 'Color Correction'
  | 'Glow & Lighting'
  | 'Distortion'
  | 'Stylization'
  | 'Boris FX (S_)';

const EFFECT_CATEGORY_BY_TYPE: Record<EffectType, EffectCategory> = {
  // Time & Speed
  twixtorPro: 'Time & Speed',
  timewarp: 'Time & Speed',
  posterizeTime: 'Time & Speed',
  timeSlice: 'Time & Speed',
  sTimeSlice: 'Time & Speed',
  echoTrail: 'Time & Speed',
  // Blur & Sharpen
  gaussianBlur: 'Blur & Sharpen',
  directionalBlur: 'Blur & Sharpen',
  radialBlur: 'Blur & Sharpen',
  radialFastBlur: 'Blur & Sharpen',
  boxBlur: 'Blur & Sharpen',
  motionBlur: 'Blur & Sharpen',
  forceMotionBlur: 'Blur & Sharpen',
  channelBlur: 'Blur & Sharpen',
  sharpen: 'Blur & Sharpen',
  unsharpMask: 'Blur & Sharpen',
  // Color Correction
  brightness: 'Color Correction',
  contrast: 'Color Correction',
  saturation: 'Color Correction',
  vibrance: 'Color Correction',
  hue: 'Color Correction',
  exposure: 'Color Correction',
  temperature: 'Color Correction',
  tint: 'Color Correction',
  curves: 'Color Correction',
  colorBalance: 'Color Correction',
  blackAndWhite: 'Color Correction',
  levels: 'Color Correction',
  invert: 'Color Correction',
  threshold: 'Color Correction',
  tritone: 'Color Correction',
  solarize: 'Color Correction',
  shiftChannels: 'Color Correction',
  magicBulletLooks: 'Color Correction',
  threeColorGradient: 'Color Correction',
  fourColorGradient: 'Color Correction',
  advancedColor: 'Color Correction',
  colorLut: 'Color Correction',
  basicColorCorrection: 'Color Correction',
  colorGrading: 'Color Correction',
  colorAdjust: 'Color Correction',
  ccToner: 'Color Correction',
  colorKey: 'Color Correction',
  // Glow & Lighting
  glow: 'Glow & Lighting',
  advancedGlow: 'Glow & Lighting',
  deepGlow: 'Glow & Lighting',
  liquidGlass: 'Glow & Lighting',
  energyBeam: 'Glow & Lighting',
  lightning: 'Glow & Lighting',
  anamorphicStreak: 'Glow & Lighting',
  lightRays: 'Glow & Lighting',
  lensFlare: 'Glow & Lighting',
  bloom: 'Glow & Lighting',
  outerGlow: 'Glow & Lighting',
  innerGlow: 'Glow & Lighting',
  outlineRainbowGlow: 'Glow & Lighting',
  dropShadow: 'Glow & Lighting',
  gradientRamp: 'Glow & Lighting',
  // Distortion
  displacementMap: 'Distortion',
  turbulentDisplace: 'Distortion',
  waveWarp: 'Distortion',
  ripple: 'Distortion',
  mirror: 'Distortion',
  motionTile: 'Distortion',
  motionCurves: 'Distortion',
  ccLens: 'Distortion',
  opticsCompensation: 'Distortion',
  twirl: 'Distortion',
  zoomDistortion: 'Distortion',
  chromaticAberration: 'Distortion',
  radialChromatic: 'Distortion',
  bumpmap: 'Distortion',
  rgbSplit: 'Distortion',
  glitch: 'Distortion',
  shatter: 'Distortion',
  cardWipe: 'Distortion',
  // Stylization
  tvDamage: 'Stylization',
  filmGrain: 'Stylization',
  noise: 'Stylization',
  pixelate: 'Stylization',
  posterize: 'Stylization',
  vignette: 'Stylization',
  sharpenedEdges: 'Stylization',
  findEdges: 'Stylization',
  cartoon: 'Stylization',
  polytrace: 'Stylization',
  vhs: 'Stylization',
  retroFilm: 'Stylization',
  memory: 'Stylization',
  halftone: 'Stylization',
  blobTracker: 'Stylization',
  // Boris FX (S_)
  sBlurMoCurves: 'Boris FX (S_)',
  sShake: 'Boris FX (S_)',
  sGlow: 'Boris FX (S_)',
  sGlow2: 'Boris FX (S_)',
  sGlint: 'Boris FX (S_)',
  sEmboss: 'Boris FX (S_)',
  sEmbossShiny: 'Boris FX (S_)',
  sInvert: 'Boris FX (S_)',
  sFlicker: 'Boris FX (S_)',
  sMathOps: 'Boris FX (S_)',
  sSharpen: 'Boris FX (S_)',
  sGlowAura: 'Boris FX (S_)',
  sGlowAura2: 'Boris FX (S_)',
  sGradient: 'Boris FX (S_)',
  sHalfTone: 'Boris FX (S_)',
  sHotspots: 'Boris FX (S_)',
  sScanLines: 'Boris FX (S_)',
  sDistortRGB: 'Boris FX (S_)',
  sDropShadow: 'Boris FX (S_)',
  sFilmDamage: 'Boris FX (S_)',
  sJpegDamage: 'Boris FX (S_)',
  sPsykoBlobs: 'Boris FX (S_)',
  sWarpBubble: 'Boris FX (S_)',
  sWarpChroma: 'Boris FX (S_)',
  sWarpPuddle: 'Boris FX (S_)',
  sDistortBlur: 'Boris FX (S_)',
  sTextureFlux: 'Boris FX (S_)',
  sTimeWarpRGB: 'Boris FX (S_)',
  sEdgeColorize: 'Boris FX (S_)',
};

export function getEffectCategory(type: EffectType): EffectCategory {
  return EFFECT_CATEGORY_BY_TYPE[type] || 'Stylization';
}
