import type {
  Composition,
  ExportBitrate,
  ExportFormat,
  Layer,
  MediaItem,
  TopazEnhancementOptions,
} from '../types/editor';

export const DEFAULT_TOPAZ_OPTIONS: TopazEnhancementOptions = {
  enabled: false,
  cartoon: false,
  upscale4k: false,
  turbo: false,
};

export interface DirectVisualClipSpec {
  layerId: string;
  mediaId: string;
  kind: 'video' | 'image';
  inPoint: number;
  outPoint: number;
  startTime: number;
  mediaDuration: number;
}

export interface DirectAudioClipSpec {
  layerId: string;
  mediaId: string;
  inPoint: number;
  outPoint: number;
  startTime: number;
  volume: number; // 0..200
  fadeIn: number;
  fadeOut: number;
}

export interface DirectCloudCpuManifest {
  duration: number;
  fps: number;
  width: number;
  height: number;
  backgroundColor: string;
  visualClips: DirectVisualClipSpec[];
  audioClips: DirectAudioClipSpec[];
  requiredMediaIds: string[];
}

export function ensureEvenDim(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

/**
 * Computes final export dimensions, scaling proportionally up to 4K UHD (3840px long edge)
 * when Topaz "Make it 4K" is enabled.
 */
export function computeTopazTargetDimensions(
  width: number,
  height: number,
  upscale4k: boolean
): { width: number; height: number } {
  const safeW = ensureEvenDim(width);
  const safeH = ensureEvenDim(height);
  if (!upscale4k) {
    return { width: safeW, height: safeH };
  }
  const longEdge = Math.max(safeW, safeH);
  if (longEdge >= 3840) {
    return { width: safeW, height: safeH };
  }
  const factor = 3840 / longEdge;
  return {
    width: ensureEvenDim(safeW * factor),
    height: ensureEvenDim(safeH * factor),
  };
}

/**
 * When upscaling to 4K on Google Cloud CPU, capture intermediate browser frames
 * at fast <=1080p working resolution so Canvas2D stays responsive while Cloud CPU
 * handles 4K super-resolution upscaling.
 */
export function computeIntermediateCaptureDimensions(
  baseWidth: number,
  baseHeight: number,
  _turbo = false
): { width: number; height: number } {
  const safeW = ensureEvenDim(baseWidth);
  const safeH = ensureEvenDim(baseHeight);
  const maxLongEdge = 1920;
  const longEdge = Math.max(safeW, safeH);
  if (longEdge <= maxLongEdge) {
    return { width: safeW, height: safeH };
  }
  const scale = maxLongEdge / longEdge;
  return {
    width: ensureEvenDim(safeW * scale),
    height: ensureEvenDim(safeH * scale),
  };
}

export interface TopazFilterStages {
  preScale: string[];
  scaleFilter: string | null;
  postScale: string[];
}

/**
 * Builds the staged Google Cloud CPU FFmpeg filter pipeline for Topaz AI Enhancement:
 * - Cartoon Enhancement: pre-scale edge-preserving cel smooth (yaepblur + temporal denoise) + crisp outline recovery + vivid cel color
 * - Make it 4K: pre-scale compression cleanup + high-precision zscale/spline UHD upscaling + post-4K halo-free detail clarity
 * - Base AI Enhancement: temporal denoise, deband, micro-texture clarity & contrast depth
 * - Turbo: slice-threaded fast SIMD stages while preserving full output resolution
 */
export function buildTopazFilterStages(opts: {
  width: number;
  height: number;
  srcWidth?: number;
  srcHeight?: number;
  topaz: TopazEnhancementOptions;
}): TopazFilterStages {
  const w = ensureEvenDim(opts.width);
  const h = ensureEvenDim(opts.height);
  const { topaz } = opts;

  const needsScale =
    Boolean(topaz.enabled && topaz.upscale4k) ||
    (opts.srcWidth !== undefined &&
      opts.srcHeight !== undefined &&
      (ensureEvenDim(opts.srcWidth) !== w || ensureEvenDim(opts.srcHeight) !== h));

  if (!topaz.enabled) {
    return {
      preScale: [],
      scaleFilter: needsScale ? `scale=${w}:${h}:flags=lanczos` : null,
      postScale: [],
    };
  }

  const preScale: string[] = [];
  const postScale: string[] = [];

  if (topaz.cartoon) {
    if (topaz.turbo) {
      preScale.push('yaepblur=radius=2:planes=7:sigma=24');
      postScale.push(
        'cas=0.60',
        'unsharp=3:3:0.65:3:3:0.15',
        'eq=contrast=1.08:saturation=1.20',
        'vibrance=intensity=0.16'
      );
    } else {
      preScale.push(
        'atadenoise=0a=0.025:0b=0.05:1a=0.025:1b=0.05:2a=0.025:2b=0.05',
        'yaepblur=radius=4:planes=7:sigma=36'
      );
      postScale.push(
        'cas=0.65',
        'unsharp=3:3:0.75:3:3:0.15',
        'eq=contrast=1.10:saturation=1.24',
        'vibrance=intensity=0.20'
      );
    }

    const scaleFilter = needsScale
      ? topaz.turbo
        ? `scale=${w}:${h}:flags=spline`
        : `zscale=${w}:${h}:filter=spline36`
      : null;

    return { preScale, scaleFilter, postScale };
  }

  if (topaz.upscale4k) {
    if (topaz.turbo) {
      preScale.push('yaepblur=radius=1:planes=7:sigma=8');
      postScale.push(
        'cas=0.64',
        'unsharp=3:3:0.55:3:3:0.15',
        'eq=contrast=1.05',
        'vibrance=intensity=0.10'
      );
    } else {
      preScale.push(
        'atadenoise=0a=0.018:0b=0.036:1a=0.018:1b=0.036:2a=0.018:2b=0.036',
        'yaepblur=radius=2:planes=7:sigma=10'
      );
      postScale.push(
        'cas=0.68',
        'unsharp=3:3:0.65:3:3:0.15',
        'eq=contrast=1.06:gamma=1.01',
        'vibrance=intensity=0.12'
      );
    }

    const scaleFilter = needsScale
      ? topaz.turbo
        ? `scale=${w}:${h}:flags=spline`
        : `zscale=${w}:${h}:filter=lanczos`
      : null;

    return { preScale, scaleFilter, postScale };
  }

  // Base Topaz AI Enhancement (Proteus Clarity, Denoise & Color Depth)
  if (topaz.turbo) {
    preScale.push(
      'atadenoise=0a=0.018:0b=0.036:1a=0.018:1b=0.036:2a=0.018:2b=0.036',
      'yaepblur=radius=1:planes=7:sigma=10'
    );
    postScale.push(
      'cas=0.58',
      'unsharp=3:3:0.50:3:3:0.15',
      'eq=contrast=1.05:gamma=1.01',
      'vibrance=intensity=0.12'
    );
  } else {
    preScale.push(
      'atadenoise=0a=0.02:0b=0.04:1a=0.02:1b=0.04:2a=0.02:2b=0.04',
      'deband=1thr=0.014:2thr=0.014:3thr=0.014',
      'yaepblur=radius=2:planes=7:sigma=12'
    );
    postScale.push(
      'cas=0.62',
      'unsharp=3:3:0.55:3:3:0.15',
      'eq=contrast=1.06:gamma=1.02',
      'vibrance=intensity=0.14'
    );
  }

  const scaleFilter = needsScale
    ? topaz.turbo
      ? `scale=${w}:${h}:flags=spline`
      : `zscale=${w}:${h}:filter=lanczos`
    : null;

  return { preScale, scaleFilter, postScale };
}

export function buildTopazFilterChain(opts: {
  width: number;
  height: number;
  srcWidth?: number;
  srcHeight?: number;
  topaz: TopazEnhancementOptions;
}): string[] {
  const stages = buildTopazFilterStages(opts);
  return [
    ...stages.preScale,
    ...(stages.scaleFilter ? [stages.scaleFilter] : []),
    ...stages.postScale,
  ];
}

const BITRATE_TABLE: Record<ExportBitrate, number> = {
  low: 2_500_000,
  medium: 6_000_000,
  high: 12_000_000,
  master: 24_000_000,
};

export function selectCloudCpuEncoderArgs(
  format: ExportFormat,
  bitrate: ExportBitrate,
  topaz: TopazEnhancementOptions
): {
  outputArgs: string[];
  mimeType: string;
  extension: string;
} {
  let bps = BITRATE_TABLE[bitrate] || 12_000_000;
  if (topaz.enabled && topaz.upscale4k) {
    bps = Math.max(bps, 22_000_000);
  }

  if (format === 'webm') {
    return {
      extension: 'webm',
      mimeType: 'video/webm',
      outputArgs: [
        '-threads',
        '0',
        '-c:v',
        'libvpx',
        '-deadline',
        'realtime',
        '-cpu-used',
        topaz.enabled && topaz.turbo ? '8' : '5',
        '-b:v',
        String(bps),
        '-c:a',
        'libopus',
        '-b:a',
        '128k',
        '-f',
        'webm',
      ],
    };
  }

  const preset = topaz.enabled && topaz.turbo ? 'ultrafast' : 'veryfast';
  const args: string[] = [
    '-threads',
    '0',
    '-c:v',
    'libx264',
    '-preset',
    preset,
  ];
  if (topaz.enabled && topaz.cartoon) {
    args.push('-tune', 'animation');
  }
  args.push(
    '-pix_fmt',
    'yuv420p',
    '-b:v',
    String(bps),
    '-maxrate',
    String(Math.round(bps * 1.5)),
    '-bufsize',
    String(bps * 2),
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    '-f',
    format === 'mov' ? 'mov' : 'mp4'
  );

  return {
    extension: format === 'mov' ? 'mov' : 'mp4',
    mimeType: format === 'mov' ? 'video/quicktime' : 'video/mp4',
    outputArgs: args,
  };
}

function isStaticCenteredTransform(layer: Layer, comp: Composition): boolean {
  if (layer.is3D || layer.blendMode !== 'normal' || layer.parentId) return false;
  if ((layer.opacity ?? 100) !== 100) return false;
  if (layer.timeRemap.enabled) return false;
  if (layer.effects.some((fx) => fx.enabled)) return false;
  if (layer.masks.some((m) => m.enabled)) return false;

  const p = layer.properties;
  for (const prop of Object.values(p)) {
    if (prop && prop.keyframes && prop.keyframes.length > 0) return false;
  }

  const propOpacity = p.opacity?.value ?? 100;
  if (Math.abs(propOpacity - 100) > 0.5) return false;

  const posX = p.posX?.value ?? comp.width / 2;
  const posY = p.posY?.value ?? comp.height / 2;
  const scaleX = p.scaleX?.value ?? 100;
  const scaleY = p.scaleY?.value ?? 100;
  const rot = p.rotation?.value ?? 0;

  if (Math.abs(posX - comp.width / 2) > 1.5) return false;
  if (Math.abs(posY - comp.height / 2) > 1.5) return false;
  if (Math.abs(scaleX - 100) > 0.5 || Math.abs(scaleY - 100) > 0.5) return false;
  if (Math.abs(rot) > 0.1) return false;
  return true;
}

function isDefaultStaticCamera(comp: Composition): boolean {
  const cam = comp.camera;
  const check = (prop: { value: number; keyframes: unknown[] } | undefined, expected: number) => {
    if (!prop) return true;
    if (prop.keyframes && prop.keyframes.length > 0) return false;
    return Math.abs(prop.value - expected) < 0.5;
  };
  return (
    check(cam.x, 0) &&
    check(cam.y, 0) &&
    check(cam.z, 0) &&
    check(cam.zoom, 100) &&
    check(cam.rotX, 0) &&
    check(cam.rotY, 0) &&
    check(cam.rotZ, 0)
  );
}

/**
 * Determines whether the composition consists cleanly of un-keyframed video/image/audio clips
 * (+ optional solid backdrop) that Google's Cloud CPU can trim, join, mix, and enhance directly
 * with FFmpeg without slow frame-by-frame browser seeking.
 */
export function canRunDirectCloudCpuPipeline(
  comp: Composition,
  mediaMap: Map<string, MediaItem>
): boolean {
  if (!isDefaultStaticCamera(comp)) return false;
  const visibleLayers = comp.layers.filter((l) => l.visible);
  if (visibleLayers.length === 0 || visibleLayers.length > 14) return false;
  const anySolo = visibleLayers.some((l) => l.solo);

  let visualOrAudioCount = 0;
  for (const layer of visibleLayers) {
    if (anySolo && !layer.solo && layer.type !== 'solid') continue;
    if (layer.type === 'text' || layer.type === 'shape' || layer.type === 'adjustment' || layer.type === 'precomp' || layer.type === 'null') {
      return false;
    }
    if (layer.type === 'solid') {
      if (layer.effects.some((fx) => fx.enabled) || layer.masks.some((m) => m.enabled) || layer.is3D) {
        return false;
      }
      continue;
    }
    const media = layer.mediaId ? mediaMap.get(layer.mediaId) : undefined;
    if (!media || media.missing) return false;

    if (layer.type === 'video' || layer.type === 'image') {
      if (!isStaticCenteredTransform(layer, comp)) return false;
      visualOrAudioCount++;
    } else if (layer.type === 'audio') {
      visualOrAudioCount++;
    }
  }

  return visualOrAudioCount > 0;
}

export function buildDirectCloudCpuManifest(
  comp: Composition,
  mediaMap: Map<string, MediaItem>
): DirectCloudCpuManifest {
  const anySolo = comp.layers.some((l) => l.solo && l.visible);
  const ordered = [...comp.layers].reverse(); // bottom-to-top compositing order
  const visualClips: DirectVisualClipSpec[] = [];
  const audioClips: DirectAudioClipSpec[] = [];
  const requiredSet = new Set<string>();

  for (const layer of ordered) {
    if (!layer.visible || (anySolo && !layer.solo)) continue;
    if ((layer.type === 'video' || layer.type === 'image') && layer.mediaId) {
      const media = mediaMap.get(layer.mediaId);
      if (!media || media.missing) continue;
      requiredSet.add(media.id);
      visualClips.push({
        layerId: layer.id,
        mediaId: media.id,
        kind: layer.type,
        inPoint: Math.max(0, layer.inPoint),
        outPoint: Math.min(comp.duration, Math.max(layer.inPoint + 0.05, layer.outPoint)),
        startTime: layer.startTime,
        mediaDuration: media.duration || comp.duration,
      });
    }
    if ((layer.type === 'video' || layer.type === 'audio') && layer.mediaId && !layer.audio.muted) {
      const media = mediaMap.get(layer.mediaId);
      if (!media || media.missing) continue;
      requiredSet.add(media.id);
      audioClips.push({
        layerId: layer.id,
        mediaId: media.id,
        inPoint: Math.max(0, layer.inPoint),
        outPoint: Math.min(comp.duration, Math.max(layer.inPoint + 0.05, layer.outPoint)),
        startTime: layer.startTime,
        volume: Number.isFinite(layer.audio.volume) ? layer.audio.volume : 100,
        fadeIn: Math.max(0, layer.audio.fadeIn || 0),
        fadeOut: Math.max(0, layer.audio.fadeOut || 0),
      });
    }
  }

  return {
    duration: comp.duration,
    fps: comp.fps,
    width: ensureEvenDim(comp.width),
    height: ensureEvenDim(comp.height),
    backgroundColor: comp.backgroundColor || '#090b10',
    visualClips,
    audioClips,
    requiredMediaIds: Array.from(requiredSet),
  };
}
