export type FPSOption = 24 | 25 | 30 | 50 | 60;

export type ResolutionPresetId =
  | '720p'
  | '1080p'
  | '4k'
  | 'vertical_9_16'
  | 'square_1_1'
  | 'widescreen_16_9'
  | 'custom';

export type LayerType =
  | 'video'
  | 'image'
  | 'text'
  | 'shape'
  | 'audio'
  | 'solid'
  | 'adjustment'
  | 'precomp'
  | 'null';

export type BlendMode = 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighter';

export type InterpolationType =
  | 'linear'
  | 'hold'
  | 'easyEase'
  | 'easeIn'
  | 'easeOut'
  | 'bezier'
  | 'overshoot'
  | 'bounce'
  | 'elastic';

export type BezierHandles = [number, number, number, number]; // [cx1, cy1, cx2, cy2]

export interface Keyframe {
  id: string;
  time: number; // composition seconds
  value: number;
  interpolation: InterpolationType;
  bezier: BezierHandles;
}

export type AnimatablePropertyKey =
  | 'posX'
  | 'posY'
  | 'posZ'
  | 'scaleX'
  | 'scaleY'
  | 'rotation'
  | 'rotateX'
  | 'rotateY'
  | 'opacity'
  | 'anchorX'
  | 'anchorY'
  | 'anchorZ'
  | 'blur'
  | 'glow'
  | 'tracking'
  | 'textReveal'
  | 'volume'
  | 'speed'
  | 'timeRemap'
  | 'cameraX'
  | 'cameraY'
  | 'cameraZ'
  | 'cameraZoom'
  | 'cameraRotX'
  | 'cameraRotY'
  | 'cameraRotZ'
  | 'cameraFov'
  | `effect:${string}:${string}`
  | `mask:${string}:${'feather' | 'expansion' | 'opacity'}`;

export interface AnimatedProperty {
  value: number;
  keyframes: Keyframe[];
}

export type EffectType =
  // Time & Speed
  | 'twixtorPro'
  | 'timewarp'
  | 'posterizeTime'
  | 'timeSlice'
  | 'sTimeSlice'
  | 'echoTrail'
  // Blur & Sharpen
  | 'gaussianBlur'
  | 'directionalBlur'
  | 'radialBlur'
  | 'radialFastBlur'
  | 'boxBlur'
  | 'motionBlur'
  | 'forceMotionBlur'
  | 'channelBlur'
  | 'sharpen'
  | 'unsharpMask'
  // Color Correction
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'vibrance'
  | 'hue'
  | 'exposure'
  | 'temperature'
  | 'tint'
  | 'curves'
  | 'colorBalance'
  | 'blackAndWhite'
  | 'levels'
  | 'invert'
  | 'threshold'
  | 'tritone'
  | 'solarize'
  | 'shiftChannels'
  | 'magicBulletLooks'
  | 'threeColorGradient'
  | 'fourColorGradient'
  | 'advancedColor'
  | 'colorLut'
  | 'basicColorCorrection'
  | 'colorGrading'
  | 'colorAdjust'
  | 'ccToner'
  | 'colorKey'
  // Glow & Lighting
  | 'glow'
  | 'advancedGlow'
  | 'deepGlow'
  | 'liquidGlass'
  | 'energyBeam'
  | 'lightning'
  | 'anamorphicStreak'
  | 'lightRays'
  | 'lensFlare'
  | 'bloom'
  | 'outerGlow'
  | 'innerGlow'
  | 'outlineRainbowGlow'
  | 'dropShadow'
  | 'gradientRamp'
  // Distortion
  | 'displacementMap'
  | 'turbulentDisplace'
  | 'waveWarp'
  | 'ripple'
  | 'mirror'
  | 'motionTile'
  | 'motionCurves'
  | 'ccLens'
  | 'opticsCompensation'
  | 'twirl'
  | 'zoomDistortion'
  | 'chromaticAberration'
  | 'radialChromatic'
  | 'bumpmap'
  | 'rgbSplit'
  | 'glitch'
  | 'shatter'
  | 'cardWipe'
  // Stylization
  | 'tvDamage'
  | 'filmGrain'
  | 'noise'
  | 'pixelate'
  | 'posterize'
  | 'vignette'
  | 'sharpenedEdges'
  | 'findEdges'
  | 'cartoon'
  | 'polytrace'
  | 'vhs'
  | 'retroFilm'
  | 'memory'
  | 'halftone'
  | 'blobTracker'
  // Boris FX (S_)
  | 'sBlurMoCurves'
  | 'sShake'
  | 'sGlow'
  | 'sGlow2'
  | 'sGlint'
  | 'sEmboss'
  | 'sEmbossShiny'
  | 'sInvert'
  | 'sFlicker'
  | 'sMathOps'
  | 'sSharpen'
  | 'sGlowAura'
  | 'sGlowAura2'
  | 'sGradient'
  | 'sHalfTone'
  | 'sHotspots'
  | 'sScanLines'
  | 'sDistortRGB'
  | 'sDropShadow'
  | 'sFilmDamage'
  | 'sJpegDamage'
  | 'sPsykoBlobs'
  | 'sWarpBubble'
  | 'sWarpChroma'
  | 'sWarpPuddle'
  | 'sDistortBlur'
  | 'sTextureFlux'
  | 'sTimeWarpRGB'
  | 'sEdgeColorize';

export interface EffectInstance {
  id: string;
  type: EffectType;
  name: string;
  enabled: boolean;
  params: Record<string, number>;
}

export type MaskShapeType = 'rectangle' | 'ellipse' | 'path';

export interface MaskVertex {
  x: number; // normalized -0.5..0.5 relative to layer width/height or canvas
  y: number;
}

export interface MaskKeyframe {
  id: string;
  time: number;
  vertices: MaskVertex[];
}

export interface LayerMask {
  id: string;
  name: string;
  shape: MaskShapeType;
  enabled: boolean;
  inverted: boolean;
  feather: number;
  expansion: number;
  opacity: number; // 0..100
  vertices: MaskVertex[];
  keyframes: MaskKeyframe[]; // animated mask vertices
}

export type TextPresetId =
  | 'none'
  | 'typewriter'
  | 'trackingExpand'
  | 'slideUp'
  | 'glowPulse'
  | 'kineticPop';

export interface TextSettings {
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  align: 'left' | 'center' | 'right';
  fillType: 'solid' | 'gradient';
  color: string;
  gradientStart: string;
  gradientEnd: string;
  gradientAngle: number;
  strokeWidth: number;
  strokeColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  shadowColor: string;
  glowIntensity: number;
  glowColor: string;
  preset: TextPresetId;
}

export type ShapePrimitiveType = 'rectangle' | 'circle' | 'polygon' | 'star' | 'path';

export interface ShapeSettings {
  primitive: ShapePrimitiveType;
  width: number;
  height: number;
  cornerRadius: number;
  points: number; // polygon/star points
  innerRadiusRatio: number; // star inner ratio
  customPath: MaskVertex[];
  fillType: 'solid' | 'gradient' | 'none';
  fillColor: string;
  gradientStart: string;
  gradientEnd: string;
  strokeWidth: number;
  strokeColor: string;
  trimStart: number; // 0..100
  trimEnd: number; // 0..100
  repeaterCount: number; // 1..24
  repeaterOffsetX: number;
  repeaterOffsetY: number;
  repeaterRotation: number;
  repeaterScale: number; // % per copy
}

export interface TimeRemapSettings {
  enabled: boolean;
  speed: number; // -4.0..4.0 (negative values play in reverse)
  reverse: boolean;
  freezeFrameTime: number | null; // source seconds if frozen
  frameBlending: boolean;
  rampPreset: 'constant' | 'easeRamp' | 'pulse' | 'velocity' | 'beatImpact' | 'pingPong' | 'reversePeak';
}

export interface AudioSettings {
  volume: number; // 0..200%
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  muted: boolean;
  solo: boolean;
}

export interface Layer {
  id: string;
  name: string;
  type: LayerType;
  colorTag: string;
  visible: boolean;
  locked: boolean;
  solo: boolean;
  parentId: string | null;
  parentBindPos?: { x: number; y: number; z?: number };
  groupId: string | null;
  inPoint: number; // comp seconds
  outPoint: number; // comp seconds
  startTime: number; // source offset in comp seconds
  blendMode: BlendMode;
  opacity?: number; // 0..100 master layer fade
  uniformScale: boolean;
  motionBlur: boolean;
  is3D?: boolean;
  mediaId?: string; // links to MediaItem
  solidColor?: string;
  precompId?: string;
  precompLayerIds?: string[]; // if precomp
  properties: Record<string, AnimatedProperty>;
  effects: EffectInstance[];
  masks: LayerMask[];
  text?: TextSettings;
  shape?: ShapeSettings;
  timeRemap: TimeRemapSettings;
  audio: AudioSettings;
}

export type MediaKind = 'video' | 'image' | 'audio';

export interface MediaItem {
  id: string;
  name: string;
  kind: MediaKind;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  duration?: number; // seconds
  url: string; // blob objectURL or data URL
  thumbnailUrl?: string;
  waveform?: number[]; // normalized 0..1 peaks for audio/video
  missing?: boolean;
  createdAt: number;
}

export interface BeatMarker {
  id: string;
  time: number; // composition seconds
  label?: string;
  source?: 'manual' | 'auto';
}

export interface Composition {
  id: string;
  name: string;
  width: number;
  height: number;
  resolutionPreset: ResolutionPresetId;
  fps: FPSOption;
  duration: number; // seconds
  backgroundColor: string;
  camera: {
    x: AnimatedProperty;
    y: AnimatedProperty;
    z?: AnimatedProperty;
    zoom: AnimatedProperty;
    rotX?: AnimatedProperty;
    rotY?: AnimatedProperty;
    rotZ?: AnimatedProperty;
    fov?: AnimatedProperty;
  };
  layers: Layer[];
  beatMarkers?: BeatMarker[];
}

export type AccentTheme = 'blue' | 'lime' | 'cyan';
export type SurfaceTheme = 'dark' | 'extraDark';
export type WorkspacePreset = 'standard' | 'animation' | 'color' | 'audio';

export interface WorkspacePreferences {
  accent: AccentTheme;
  surface: SurfaceTheme;
  preset: WorkspacePreset;
  timelineHeightPx: number;
  previewResolutionScale: 0.25 | 0.5 | 0.75 | 1;
  showSafeMargins: boolean;
  showMotionPaths: boolean;
  snapToPlayhead: boolean;
  collapsedPanels: {
    left: boolean;
    right: boolean;
  };
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnailDataUrl?: string;
  composition: Composition;
  allCompositions?: Composition[];
  mediaIds: string[];
}

export type ExportFormat = 'mp4' | 'mov' | 'webm';
export type ExportBitrate = 'low' | 'medium' | 'high' | 'master';
export type ExportEngineMode = 'cloud-cpu' | 'browser';

export interface TopazEnhancementOptions {
  enabled: boolean;
  cartoon: boolean;
  upscale4k: boolean;
  turbo: boolean;
}

