import type {
  Composition,
  FPSOption,
  Project,
  ResolutionPresetId,
  WorkspacePreferences,
} from '../types/editor';
import { createEffectInstance } from './colorAndEffects';
import { createAnimatedProp, createDefaultLayer } from './timeline';
import { createDefaultCameraState } from './transform3d';

export interface ResolutionPreset {
  id: ResolutionPresetId;
  label: string;
  width: number;
  height: number;
}

export const RESOLUTION_PRESETS: ResolutionPreset[] = [
  { id: '1080p', label: '1080p HD (1920×1080)', width: 1920, height: 1080 },
  { id: '720p', label: '720p HD (1280×720)', width: 1280, height: 720 },
  { id: '4k', label: '4K UHD (3840×2160)', width: 3840, height: 2160 },
  { id: 'vertical_9_16', label: '9:16 Vertical (1080×1920)', width: 1080, height: 1920 },
  { id: 'square_1_1', label: '1:1 Square (1080×1080)', width: 1080, height: 1080 },
  { id: 'widescreen_16_9', label: '16:9 Widescreen (1920×1080)', width: 1920, height: 1080 },
  { id: 'custom', label: 'Custom Dimensions', width: 1080, height: 1920 },
];

export const FPS_OPTIONS: FPSOption[] = [24, 25, 30, 50, 60];

export const DEFAULT_WORKSPACE_PREFS: WorkspacePreferences = {
  accent: 'cyan',
  surface: 'dark',
  preset: 'standard',
  timelineHeightPx: 260,
  previewResolutionScale: 0.75,
  showSafeMargins: true,
  showMotionPaths: true,
  snapToPlayhead: true,
  collapsedPanels: {
    left: false,
    right: false,
  },
};

export function createStarterProject(
  name = 'Kinetic Title Sequence',
  width = 1080,
  height = 1920,
  resolutionPreset: ResolutionPresetId = 'vertical_9_16',
  fps: FPSOption = 30,
  duration = 8
): Project {
  const cx = width / 2;
  const cy = height / 2;

  const titleLayer = createDefaultLayer('text', width, height, duration, {
    name: 'Hero Title',
    inPoint: 0.2,
    outPoint: duration,
    properties: {
      posX: createAnimatedProp(cx),
      posY: {
        value: cy - 30,
        keyframes: [
          { id: 'k_ty0', time: 0.2, value: cy + 90, interpolation: 'easyEase', bezier: [0.22, 1, 0.36, 1] },
          { id: 'k_ty1', time: 1.4, value: cy - 30, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
      scaleX: {
        value: 100,
        keyframes: [
          { id: 'k_tsx0', time: 0.2, value: 78, interpolation: 'overshoot', bezier: [0.34, 1.56, 0.64, 1] },
          { id: 'k_tsx1', time: 1.4, value: 100, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
      scaleY: {
        value: 100,
        keyframes: [
          { id: 'k_tsy0', time: 0.2, value: 78, interpolation: 'overshoot', bezier: [0.34, 1.56, 0.64, 1] },
          { id: 'k_tsy1', time: 1.4, value: 100, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
      rotation: createAnimatedProp(0),
      rotateX: createAnimatedProp(0),
      rotateY: createAnimatedProp(0),
      opacity: {
        value: 100,
        keyframes: [
          { id: 'k_top0', time: 0.2, value: 0, interpolation: 'easeOut', bezier: [0, 0, 0.58, 1] },
          { id: 'k_top1', time: 0.9, value: 100, interpolation: 'linear', bezier: [0, 0, 1, 1] },
        ],
      },
      anchorX: createAnimatedProp(0),
      anchorY: createAnimatedProp(0),
      blur: createAnimatedProp(0),
      glow: createAnimatedProp(18),
      tracking: {
        value: 8,
        keyframes: [
          { id: 'k_ttr0', time: 0.2, value: 26, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          { id: 'k_ttr1', time: 1.8, value: 8, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
      textReveal: createAnimatedProp(100),
      volume: createAnimatedProp(100),
      speed: createAnimatedProp(1),
    },
    text: {
      content: 'ALTEO AE',
      fontFamily: 'Outfit',
      fontSize: Math.round(Math.min(width, height) * 0.11),
      fontWeight: 700,
      lineHeight: 1.05,
      align: 'center',
      fillType: 'gradient',
      color: '#ffffff',
      gradientStart: '#f8fafc',
      gradientEnd: '#38bdf8',
      gradientAngle: 120,
      strokeWidth: 0,
      strokeColor: '#000000',
      shadowBlur: 18,
      shadowOffsetX: 0,
      shadowOffsetY: 10,
      shadowColor: 'rgba(0,0,0,0.65)',
      glowIntensity: 24,
      glowColor: '#22d3ee',
      preset: 'trackingExpand',
    },
  });

  const subtitleLayer = createDefaultLayer('text', width, height, duration, {
    name: 'Subtitle Tag',
    inPoint: 0.9,
    outPoint: duration,
    properties: {
      posX: createAnimatedProp(cx),
      posY: createAnimatedProp(cy + Math.round(Math.min(width, height) * 0.11)),
      scaleX: createAnimatedProp(100),
      scaleY: createAnimatedProp(100),
      rotation: createAnimatedProp(0),
      rotateX: createAnimatedProp(0),
      rotateY: createAnimatedProp(0),
      opacity: {
        value: 100,
        keyframes: [
          { id: 'k_sop0', time: 0.9, value: 0, interpolation: 'linear', bezier: [0, 0, 1, 1] },
          { id: 'k_sop1', time: 1.4, value: 90, interpolation: 'linear', bezier: [0, 0, 1, 1] },
        ],
      },
      anchorX: createAnimatedProp(0),
      anchorY: createAnimatedProp(0),
      blur: createAnimatedProp(0),
      glow: createAnimatedProp(0),
      tracking: createAnimatedProp(6),
      textReveal: {
        value: 100,
        keyframes: [
          { id: 'k_srv0', time: 0.9, value: 0, interpolation: 'linear', bezier: [0, 0, 1, 1] },
          { id: 'k_srv1', time: 2.3, value: 100, interpolation: 'linear', bezier: [0, 0, 1, 1] },
        ],
      },
      volume: createAnimatedProp(100),
      speed: createAnimatedProp(1),
    },
    text: {
      content: 'MOTION WORKSTATION',
      fontFamily: 'JetBrains Mono',
      fontSize: Math.round(Math.min(width, height) * 0.032),
      fontWeight: 500,
      lineHeight: 1.2,
      align: 'center',
      fillType: 'solid',
      color: '#a3e635',
      gradientStart: '#a3e635',
      gradientEnd: '#22d3ee',
      gradientAngle: 90,
      strokeWidth: 0,
      strokeColor: '#000000',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      shadowColor: 'rgba(0,0,0,0.5)',
      glowIntensity: 0,
      glowColor: '#a3e635',
      preset: 'typewriter',
    },
  });

  const orbitShape = createDefaultLayer('shape', width, height, duration, {
    name: 'Kinetic Ring',
    inPoint: 0,
    outPoint: duration,
    blendMode: 'screen',
    properties: {
      posX: createAnimatedProp(cx),
      posY: createAnimatedProp(cy),
      scaleX: {
        value: 100,
        keyframes: [
          { id: 'k_shsx0', time: 0, value: 35, interpolation: 'easyEase', bezier: [0.22, 1, 0.36, 1] },
          { id: 'k_shsx1', time: 1.8, value: 115, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          { id: 'k_shsx2', time: 4.5, value: 102, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
      scaleY: {
        value: 100,
        keyframes: [
          { id: 'k_shsy0', time: 0, value: 35, interpolation: 'easyEase', bezier: [0.22, 1, 0.36, 1] },
          { id: 'k_shsy1', time: 1.8, value: 115, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
          { id: 'k_shsy2', time: 4.5, value: 102, interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
      rotation: {
        value: 0,
        keyframes: [
          { id: 'k_shr0', time: 0, value: 0, interpolation: 'linear', bezier: [0, 0, 1, 1] },
          { id: 'k_shr1', time: duration, value: 180, interpolation: 'linear', bezier: [0, 0, 1, 1] },
        ],
      },
      rotateX: createAnimatedProp(0),
      rotateY: createAnimatedProp(0),
      opacity: createAnimatedProp(75),
      anchorX: createAnimatedProp(0),
      anchorY: createAnimatedProp(0),
      blur: createAnimatedProp(0),
      glow: createAnimatedProp(22),
      tracking: createAnimatedProp(0),
      textReveal: createAnimatedProp(100),
      volume: createAnimatedProp(100),
      speed: createAnimatedProp(1),
    },
    shape: {
      primitive: 'polygon',
      width: Math.round(Math.min(width, height) * 0.55),
      height: Math.round(Math.min(width, height) * 0.55),
      cornerRadius: 0,
      points: 6,
      innerRadiusRatio: 0.5,
      customPath: [],
      fillType: 'none',
      fillColor: '#22d3ee',
      gradientStart: '#22d3ee',
      gradientEnd: '#3b82f6',
      strokeWidth: 3,
      strokeColor: '#22d3ee',
      trimStart: 0,
      trimEnd: 100,
      repeaterCount: 3,
      repeaterOffsetX: 0,
      repeaterOffsetY: 0,
      repeaterRotation: 22,
      repeaterScale: 84,
    },
  });

  const vignetteFx = createEffectInstance('vignette');
  vignetteFx.params.amount = 42;
  const bgSolid = createDefaultLayer('solid', width, height, duration, {
    name: 'Studio Backdrop',
    inPoint: 0,
    outPoint: duration,
    solidColor: '#0c111d',
    effects: [vignetteFx],
  });

  const comp: Composition = {
    id: `comp_${Date.now()}`,
    name: 'Main Comp 01',
    width,
    height,
    resolutionPreset,
    fps,
    duration,
    backgroundColor: '#07090d',
    camera: createDefaultCameraState(),
    layers: [subtitleLayer, titleLayer, orbitShape, bgSolid],
  };

  return {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    composition: comp,
    mediaIds: [],
  };
}

export function createBlankProject(
  name: string,
  width: number,
  height: number,
  resolutionPreset: ResolutionPresetId,
  fps: FPSOption,
  duration: number
): Project {
  const bgSolid = createDefaultLayer('solid', width, height, duration, {
    name: 'Background Solid',
    solidColor: '#0b0d12',
  });
  const titleLayer = createDefaultLayer('text', width, height, duration, {
    name: 'Text 01',
  });

  return {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    composition: {
      id: `comp_${Date.now()}`,
      name: `${name} Comp`,
      width,
      height,
      resolutionPreset,
      fps,
      duration,
      backgroundColor: '#07090d',
      camera: createDefaultCameraState(),
      layers: [titleLayer, bgSolid],
    },
    mediaIds: [],
  };
}
