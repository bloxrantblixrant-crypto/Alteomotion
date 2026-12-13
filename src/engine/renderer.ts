import type {
  Composition,
  EffectInstance,
  Layer,
  LayerMask,
  MediaItem,
  ShapeSettings,
  TextSettings,
} from '../types/editor';
import {
  easeBounceOut,
  evaluateAnimatedProperty,
  evaluateCubicBezier,
  evaluateMaskVertices,
  evaluateSourceTime,
} from './keyframes';
import { evaluateLayerWorldTransform, isLayerActiveAtTime } from './timeline';
import {
  drawProjectedLayer3DMesh,
  evaluateCamera3D,
  getLayer3DGizmoHandles,
  getLayerCameraDepth,
  isCamera3DTransformed,
  isLayerUsing3D,
  localToWorldPoint3D,
  projectWorldPoint3D,
  sortLayersByDepth,
} from './transform3d';
import {
  effectRequiresFlushAfterPointPass,
  hslToRgbPacked,
  isPointPixelEffect,
} from './exportHelpers';
import {
  clampVideoSourceTime,
  computeVideoSyncPlan,
  selectVideoFrameSource,
  shouldReapplySeekOnSeeked,
} from './videoSync';
import { canSeekMediaElement, hasDrawableSourceDimensions } from './stateGuards';

export interface MediaElementCache {
  images: Map<string, HTMLImageElement>;
  videos: Map<string, HTMLVideoElement>;
  prevFrames: Map<string, { canvas: HTMLCanvasElement; srcTime: number }>;
  lastGoodFrames: Map<string, { canvas: HTMLCanvasElement; srcTime: number }>;
  frameRings: Map<string, Array<{ canvas: HTMLCanvasElement; srcTime: number }>>;
  pendingSeekTimes: Map<string, number>;
  serverVideoFrames?: (media: MediaItem, srcTime: number) => Promise<HTMLCanvasElement | null> | HTMLCanvasElement | null;
}

export function createMediaCache(): MediaElementCache {
  return {
    images: new Map(),
    videos: new Map(),
    prevFrames: new Map(),
    lastGoodFrames: new Map(),
    frameRings: new Map(),
    pendingSeekTimes: new Map(),
  };
}

const activeMediaCaches = new Set<MediaElementCache>();
const cacheReadyCallbacks = new WeakMap<MediaElementCache, () => void>();

export function registerMediaCache(cache: MediaElementCache): void {
  activeMediaCaches.add(cache);
}

export function unregisterMediaCache(cache: MediaElementCache): void {
  activeMediaCaches.delete(cache);
}

interface ReverseFrameBank {
  status: 'building' | 'ready' | 'error';
  frames: Array<{ canvas: HTMLCanvasElement; srcTime: number }>;
  duration: number;
}

const reverseBankStore = new WeakMap<MediaElementCache, Map<string, ReverseFrameBank>>();

function getReverseBankMap(cache: MediaElementCache): Map<string, ReverseFrameBank> {
  let map = reverseBankStore.get(cache);
  if (!map) {
    map = new Map();
    reverseBankStore.set(cache, map);
  }
  return map;
}

function ensureReverseFrameBank(
  cache: MediaElementCache,
  media: MediaItem,
  onReady?: () => void
): ReverseFrameBank | null {
  const key = `${media.id}:${media.url}`;
  const map = getReverseBankMap(cache);
  const existing = map.get(key);
  if (existing) return existing;

  if (typeof document === 'undefined') return null;
  const bank: ReverseFrameBank = { status: 'building', frames: [], duration: media.duration || 0 };
  map.set(key, bank);

  const probe = document.createElement('video');
  probe.crossOrigin = 'anonymous';
  probe.muted = true;
  probe.playsInline = true;
  probe.preload = 'auto';

  const startExtract = async () => {
    const dur = probe.duration && Number.isFinite(probe.duration) ? probe.duration : media.duration || 0;
    if (dur <= 0.08 || probe.videoWidth <= 0) {
      bank.status = 'error';
      return;
    }
    // On long clips, cap extracted frames to prevent memory bloat and decoder stalling
    const effectiveDur = Math.min(dur, 20);
    bank.duration = dur;
    const maxFrames = Math.min(32, Math.max(8, Math.round(effectiveDur * 2)));
    const step = Math.max(1 / 24, effectiveDur / maxFrames);
    const targetW = Math.min(420, probe.videoWidth);
    const targetH = Math.max(1, Math.round((targetW / probe.videoWidth) * probe.videoHeight));

    try {
      for (let t = 0; t <= effectiveDur - 0.02; t += step) {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          probe.addEventListener('seeked', finish, { once: true });
          probe.addEventListener('error', finish, { once: true });
          try {
            if (canSeekMediaElement(probe.readyState, dur)) {
              probe.currentTime = Math.min(dur - 0.015, Math.max(0, t));
            } else {
              finish();
            }
          } catch {
            finish();
          }
          setTimeout(finish, 160);
        });
        if (probe.readyState >= 2 && hasDrawableSourceDimensions(probe.videoWidth, probe.videoHeight)) {
          const fc = document.createElement('canvas');
          fc.width = targetW;
          fc.height = targetH;
          const fCtx = fc.getContext('2d');
          if (fCtx && hasDrawableSourceDimensions(targetW, targetH)) {
            try {
              fCtx.drawImage(probe, 0, 0, targetW, targetH);
              bank.frames.push({ canvas: fc, srcTime: probe.currentTime });
            } catch {
              // ignore un-drawable frame
            }
          }
        }
      }
      bank.frames.sort((a, b) => a.srcTime - b.srcTime);
      bank.status = 'ready';
    } catch {
      bank.status = 'ready';
    } finally {
      try {
        probe.removeAttribute('src');
        probe.load();
      } catch {
        // ignore
      }
    }
  };

  probe.addEventListener(
    'loadeddata',
    () => {
      void startExtract();
    },
    { once: true }
  );
  probe.addEventListener(
    'error',
    () => {
      bank.status = 'error';
    },
    { once: true }
  );
  probe.src = media.url;
  return bank;
}

function findBracketingFrames(
  frames: Array<{ canvas: HTMLCanvasElement; srcTime: number }>,
  targetTime: number
): {
  prev: { canvas: HTMLCanvasElement; srcTime: number } | null;
  next: { canvas: HTMLCanvasElement; srcTime: number } | null;
  nearestDist: number;
} {
  if (frames.length === 0) return { prev: null, next: null, nearestDist: Infinity };
  let lo = 0;
  let hi = frames.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = frames[mid].srcTime;
    if (t === targetTime) {
      return { prev: frames[mid], next: frames[mid], nearestDist: 0 };
    }
    if (t < targetTime) lo = mid + 1;
    else hi = mid - 1;
  }
  const prev = hi >= 0 ? frames[hi] : null;
  const next = lo < frames.length ? frames[lo] : null;
  const dPrev = prev ? Math.abs(targetTime - prev.srcTime) : Infinity;
  const dNext = next ? Math.abs(next.srcTime - targetTime) : Infinity;
  return { prev, next, nearestDist: Math.min(dPrev, dNext) };
}

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

function getOrLoadImage(
  cache: MediaElementCache,
  media: MediaItem,
  onReady?: () => void
): HTMLImageElement | null {
  const key = `${media.id}:${media.url}`;
  let img = cache.images.get(key);
  if (!img) {
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => onReady?.();
    img.src = media.url;
    cache.images.set(key, img);
  } else if (onReady && !img.complete) {
    img.onload = () => onReady();
  }
  const readyW = img.naturalWidth || (img as unknown as { width?: number }).width || 0;
  return (img.complete || readyW > 0) && readyW > 0 ? img : null;
}

async function waitForImageReady(
  cache: MediaElementCache,
  media: MediaItem
): Promise<HTMLImageElement | null> {
  const ready = getOrLoadImage(cache, media);
  if (ready) return ready;
  const key = `${media.id}:${media.url}`;
  const img = cache.images.get(key);
  if (!img) return null;
  if (img.complete) return img.naturalWidth > 0 ? img : null;
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    setTimeout(done, 1500);
  });
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export function getOrLoadVideo(
  cache: MediaElementCache,
  media: MediaItem,
  onReady?: () => void
): HTMLVideoElement {
  const key = `${media.id}:${media.url}`;
  if (onReady) {
    cacheReadyCallbacks.set(cache, onReady);
  }
  let vid = cache.videos.get(key);
  if (!vid) {
    vid = document.createElement('video');
    vid.crossOrigin = 'anonymous';
    vid.muted = false;
    vid.playsInline = true;
    vid.preload = 'auto';

    let lastPlayReseekAt = 0;
    let lastPlayReseekTarget = -1;

    const applyPendingSeek = () => {
      const desired = cache.pendingSeekTimes.get(key);
      if (desired === undefined || vid!.readyState < 1) return false;
      const capped = clampVideoSourceTime(desired, media.duration, vid!.duration);
      if (Math.abs(vid!.currentTime - capped) > 0.01) {
        try {
          vid!.currentTime = capped;
          return true;
        } catch {
          // ignore unseekable state
        }
      }
      return false;
    };

    const notifyReady = () => {
      cacheReadyCallbacks.get(cache)?.();
    };

    vid.onloadedmetadata = () => {
      applyPendingSeek();
      notifyReady();
    };
    vid.onloadeddata = () => {
      applyPendingSeek();
      notifyReady();
    };
    vid.oncanplay = () => {
      applyPendingSeek();
      notifyReady();
    };
    vid.onseeked = () => {
      const desired = cache.pendingSeekTimes.get(key);
      const check = shouldReapplySeekOnSeeked({
        vidPaused: vid!.paused,
        vidReadyState: vid!.readyState,
        pendingTarget: desired,
        vidCurrentTime: vid!.currentTime,
        mediaDuration: media.duration,
        elementDuration: vid!.duration,
      });
      if (check.shouldSeek) {
        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const isRepeatSameTarget =
          !vid!.paused &&
          Math.abs(check.targetTime - lastPlayReseekTarget) < 0.02 &&
          nowMs - lastPlayReseekAt < 180;
        if (!isRepeatSameTarget) {
          if (!vid!.paused) {
            lastPlayReseekAt = nowMs;
            lastPlayReseekTarget = check.targetTime;
          }
          try {
            vid!.currentTime = check.targetTime;
          } catch {
            // ignore unseekable state
          }
        }
      }
      notifyReady();
    };

    vid.src = media.url;
    cache.videos.set(key, vid);
  }
  return vid;
}

export function pauseAllCachedVideos(cache: MediaElementCache): void {
  for (const vid of cache.videos.values()) {
    try {
      if (!vid.paused) vid.pause();
    } catch {
      // ignore
    }
  }
}

export function pauseAllRegisteredVideos(): void {
  for (const cache of activeMediaCaches) {
    pauseAllCachedVideos(cache);
  }
}

function resolveVideoTimingForLayer(
  layer: Layer,
  evalTime: number,
  media: MediaItem
): {
  clampedSrcTime: number;
  instantSpeed: number;
  effectiveRemap: Layer['timeRemap'];
  hasVariableRemap: boolean;
} {
  const twixtorFx = layer.effects.find((f) => f.enabled && f.type === 'twixtorPro');
  const twFx = twixtorFx || layer.effects.find((f) => f.enabled && f.type === 'timewarp');
  const twixtorBlendMode = twixtorFx
    ? Math.round(resolveEffectParam(layer, twixtorFx, 'frameBlend', evalTime))
    : twFx
    ? Math.round(resolveEffectParam(layer, twFx, 'pixelMotion', evalTime))
    : 0;
  const twSpeedAnim = twFx ? layer.properties[`effect:${twFx.id}:speed`] : undefined;
  const effectiveSpeedProp =
    layer.properties.speed?.keyframes?.length
      ? layer.properties.speed
      : twSpeedAnim && twSpeedAnim.keyframes.length > 0
      ? {
          value: twSpeedAnim.value / 100,
          keyframes: twSpeedAnim.keyframes.map((k) => ({ ...k, value: k.value / 100 })),
        }
      : layer.properties.speed;
  const effectiveRemap =
    !layer.timeRemap.enabled && twFx
      ? {
          ...layer.timeRemap,
          enabled: true,
          speed: resolveEffectParam(layer, twFx, 'speed', evalTime) / 100,
          frameBlending: twixtorBlendMode >= 1,
        }
      : twixtorFx && twixtorBlendMode >= 1 && !layer.timeRemap.frameBlending
      ? { ...layer.timeRemap, frameBlending: true }
      : layer.timeRemap;
  const sourceTime = evaluateSourceTime(
    evalTime,
    layer.startTime,
    layer.inPoint,
    layer.outPoint,
    effectiveRemap,
    effectiveSpeedProp,
    layer.properties.timeRemap
  );
  const clampedSrcTime = clampVideoSourceTime(sourceTime, media.duration);
  const nextSourceTime = evaluateSourceTime(
    evalTime + 0.02,
    layer.startTime,
    layer.inPoint,
    layer.outPoint,
    effectiveRemap,
    effectiveSpeedProp,
    layer.properties.timeRemap
  );
  const instantSpeed = (nextSourceTime - sourceTime) / 0.02;
  const hasVariableRemap =
    effectiveRemap.enabled &&
    (effectiveRemap.rampPreset !== 'constant' ||
      (effectiveSpeedProp?.keyframes.length || 0) > 0 ||
      (layer.properties.timeRemap?.keyframes.length || 0) > 0);
  return { clampedSrcTime, instantSpeed, effectiveRemap, hasVariableRemap };
}

/**
 * Called synchronously inside a user Play gesture (click / Spacebar) so browsers
 * (especially iOS Safari & mobile Chrome) seek active video clips to the exact
 * timeline stick position and unlock native playback immediately.
 */
export function primeActiveVideosForPlay(
  comp: Composition,
  playheadSec: number,
  mediaMap: Map<string, MediaItem>
): void {
  if (activeMediaCaches.size === 0) return;

  const anySolo = comp.layers.some((l) => l.solo && l.visible);
  const activeVideoLayers: Array<{ layer: Layer; evalTime: number; media: MediaItem }> = [];

  for (const layer of comp.layers) {
    if (!layer.visible || (anySolo && !layer.solo)) continue;
    if (!isLayerActiveAtTime(layer, playheadSec)) continue;
    if (layer.type === 'video' && layer.mediaId) {
      const media = mediaMap.get(layer.mediaId);
      if (media && !media.missing) {
        activeVideoLayers.push({ layer, evalTime: playheadSec, media });
      }
    } else if (layer.type === 'precomp' && layer.precompLayerIds?.length) {
      const hasRemap =
        layer.timeRemap.enabled &&
        ((layer.properties.timeRemap?.keyframes.length || 0) > 0 ||
          (layer.properties.speed?.keyframes.length || 0) > 0 ||
          layer.timeRemap.reverse ||
          layer.timeRemap.rampPreset !== 'constant' ||
          layer.timeRemap.freezeFrameTime !== null ||
          Math.abs(layer.timeRemap.speed - 1) > 0.01);
      const childTime = hasRemap
        ? layer.startTime +
          evaluateSourceTime(
            playheadSec,
            layer.startTime,
            layer.inPoint,
            layer.outPoint,
            layer.timeRemap,
            layer.properties.speed,
            layer.properties.timeRemap
          )
        : playheadSec;
      for (const cid of layer.precompLayerIds) {
        const child = comp.layers.find((c) => c.id === cid);
        if (child && child.type === 'video' && child.visible && child.mediaId && isLayerActiveAtTime(child, childTime)) {
          const media = mediaMap.get(child.mediaId);
          if (media && !media.missing) {
            activeVideoLayers.push({ layer: child, evalTime: childTime, media });
          }
        }
      }
    }
  }

  for (const cache of activeMediaCaches) {
    for (const { layer, evalTime, media } of activeVideoLayers) {
      const key = `${media.id}:${media.url}`;
      const vid = getOrLoadVideo(cache, media);
      if (vid.networkState === 0) {
        try {
          vid.load();
        } catch {
          // ignore
        }
      }
      const { clampedSrcTime, instantSpeed, effectiveRemap, hasVariableRemap } =
        resolveVideoTimingForLayer(layer, evalTime, media);
      const exactTarget = clampVideoSourceTime(clampedSrcTime, media.duration, vid.duration);
      cache.pendingSeekTimes.set(key, exactTarget);

      const canNativePlayNow =
        !effectiveRemap.reverse &&
        effectiveRemap.freezeFrameTime === null &&
        instantSpeed >= 0.1 &&
        (!hasVariableRemap || (instantSpeed >= 0.25 && instantSpeed <= 4.0));

      if (!canNativePlayNow) continue;

      vid.muted = Boolean(layer.audio?.muted || !layer.visible);
      const layerVol = Number.isFinite(layer.audio?.volume) ? layer.audio.volume : 100;
      vid.volume = Math.max(0, Math.min(1, layerVol / 100));

      const targetRate = hasVariableRemap
        ? Math.max(0.25, Math.min(4, instantSpeed))
        : effectiveRemap.enabled
          ? Math.max(0.25, Math.min(4, effectiveRemap.speed))
          : 1;
      try {
        if (Math.abs(vid.playbackRate - targetRate) > 0.04) {
          vid.playbackRate = targetRate;
        }
      } catch {
        // ignore unsupported playbackRate
      }

      if (vid.readyState >= 1 && Math.abs(vid.currentTime - exactTarget) > 0.02) {
        try {
          vid.currentTime = exactTarget;
        } catch {
          // ignore
        }
      }

      if (vid.paused) {
        const playPromise = vid.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            // Fallback muted play if browser autoplay policy blocks unmuted playback
            try {
              vid.muted = true;
              void vid.play().catch(() => {});
            } catch {
              // ignore
            }
          });
        }
      }
    }
  }
}

export async function prewarmExportMedia(
  comp: Composition,
  mediaMap: Map<string, MediaItem>,
  cache: MediaElementCache
): Promise<void> {
  const seen = new Set<string>();
  const tasks: Promise<unknown>[] = [];

  for (const layer of comp.layers) {
    if (!layer.visible || !layer.mediaId) continue;
    if (layer.type !== 'image' && layer.type !== 'video') continue;
    const media = mediaMap.get(layer.mediaId);
    if (!media || media.missing) continue;
    const key = `${layer.type}:${media.id}:${media.url}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (layer.type === 'image') {
      tasks.push(waitForImageReady(cache, media));
    } else {
      const vid = getOrLoadVideo(cache, media);
      if (vid.readyState < 2) {
        tasks.push(
          new Promise<void>((resolve) => {
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              resolve();
            };
            vid.addEventListener('loadeddata', done, { once: true });
            vid.addEventListener('canplay', done, { once: true });
            vid.addEventListener('error', done, { once: true });
            if (vid.networkState === 0) {
              try {
                vid.load();
              } catch {
                // ignore
              }
            }
            setTimeout(done, 1500);
          })
        );
      }
    }
  }

  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

class ScratchPool {
  private layerCanvas: HTMLCanvasElement | null = null;
  private layerCtx: CanvasRenderingContext2D | null = null;
  private fxCanvas: HTMLCanvasElement | null = null;
  private fxCtx: CanvasRenderingContext2D | null = null;
  private maskCanvas: HTMLCanvasElement | null = null;
  private maskCtx: CanvasRenderingContext2D | null = null;
  private bufferCanvas: HTMLCanvasElement | null = null;
  private bufferCtx: CanvasRenderingContext2D | null = null;
  private precompCanvas: HTMLCanvasElement | null = null;
  private precompCtx: CanvasRenderingContext2D | null = null;
  private tempCanvas: HTMLCanvasElement | null = null;
  private tempCtx: CanvasRenderingContext2D | null = null;
  private pixelCopy: Uint8ClampedArray | null = null;
  private edgeImageData: ImageData | null = null;
  private lut = new Uint8Array(256);
  private scanlinePattern: CanvasPattern | null = null;
  private scanlineAlpha = -1;

  private ensureInit() {
    if (this.layerCanvas) return;
    this.layerCanvas = document.createElement('canvas');
    this.layerCtx = this.layerCanvas.getContext('2d', { willReadFrequently: true })!;
    this.fxCanvas = document.createElement('canvas');
    this.fxCtx = this.fxCanvas.getContext('2d', { willReadFrequently: true })!;
    this.maskCanvas = document.createElement('canvas');
    this.maskCtx = this.maskCanvas.getContext('2d')!;
    this.bufferCanvas = document.createElement('canvas');
    this.bufferCtx = this.bufferCanvas.getContext('2d')!;
    this.precompCanvas = document.createElement('canvas');
    this.precompCtx = this.precompCanvas.getContext('2d')!;
    this.tempCanvas = document.createElement('canvas');
    this.tempCtx = this.tempCanvas.getContext('2d', { willReadFrequently: true })!;
  }

  ensureSize(w: number, h: number) {
    this.ensureInit();
    for (const c of [
      this.layerCanvas!,
      this.fxCanvas!,
      this.maskCanvas!,
      this.bufferCanvas!,
      this.precompCanvas!,
    ]) {
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
    }
  }

  getLayer() {
    this.ensureInit();
    return { canvas: this.layerCanvas!, ctx: this.layerCtx! };
  }
  getFx() {
    this.ensureInit();
    return { canvas: this.fxCanvas!, ctx: this.fxCtx! };
  }
  getMask() {
    this.ensureInit();
    return { canvas: this.maskCanvas!, ctx: this.maskCtx! };
  }
  getBuffer() {
    this.ensureInit();
    return { canvas: this.bufferCanvas!, ctx: this.bufferCtx! };
  }
  getPrecomp() {
    this.ensureInit();
    return { canvas: this.precompCanvas!, ctx: this.precompCtx! };
  }
  getTemp(w: number, h: number) {
    this.ensureInit();
    if (this.tempCanvas!.width !== w || this.tempCanvas!.height !== h) {
      this.tempCanvas!.width = w;
      this.tempCanvas!.height = h;
    }
    return { canvas: this.tempCanvas!, ctx: this.tempCtx! };
  }
  getEdgeImageData(ctx: CanvasRenderingContext2D, w: number, h: number): ImageData {
    if (!this.edgeImageData || this.edgeImageData.width !== w || this.edgeImageData.height !== h) {
      this.edgeImageData = ctx.createImageData(w, h);
    } else {
      this.edgeImageData.data.fill(0);
    }
    return this.edgeImageData;
  }
  getPixelCopy(src: Uint8ClampedArray): Uint8ClampedArray {
    if (!this.pixelCopy || this.pixelCopy.length < src.length) {
      this.pixelCopy = new Uint8ClampedArray(src.length);
    }
    this.pixelCopy.set(src);
    return this.pixelCopy;
  }
  getLut(): Uint8Array {
    return this.lut;
  }
  getScanlinePattern(targetCtx: CanvasRenderingContext2D, alpha: number): CanvasPattern | null {
    const quantized = Math.round(alpha * 50) / 50;
    if (!this.scanlinePattern || this.scanlineAlpha !== quantized) {
      const pCanvas = document.createElement('canvas');
      pCanvas.width = 2;
      pCanvas.height = 4;
      const pCtx = pCanvas.getContext('2d');
      if (pCtx) {
        pCtx.fillStyle = `rgba(0,0,0,${quantized})`;
        pCtx.fillRect(0, 0, 2, 1.5);
        this.scanlinePattern = targetCtx.createPattern(pCanvas, 'repeat');
        this.scanlineAlpha = quantized;
      }
    }
    return this.scanlinePattern;
  }
}

const sharedPool = new ScratchPool();

function resolveEffectParam(layer: Layer, fx: EffectInstance, key: string, time: number): number {
  const animKey = `effect:${fx.id}:${key}`;
  const prop = layer.properties[animKey];
  if (prop && prop.keyframes.length > 0) {
    return evaluateAnimatedProperty(prop, time);
  }
  return fx.params[key] ?? 0;
}

function drawPolygonPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  points: number,
  isStar: boolean,
  innerRatio: number
) {
  const total = isStar ? points * 2 : points;
  ctx.beginPath();
  for (let i = 0; i < total; i++) {
    const angle = (i * Math.PI * 2) / total - Math.PI / 2;
    const radScale = isStar && i % 2 === 1 ? innerRatio : 1;
    const px = cx + Math.cos(angle) * rx * radScale;
    const py = cy + Math.sin(angle) * ry * radScale;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawShapeContent(ctx: CanvasRenderingContext2D, shape: ShapeSettings, scaleFactor: number) {
  const count = Math.max(1, Math.min(24, Math.round(shape.repeaterCount || 1)));
  for (let r = 0; r < count; r++) {
    ctx.save();
    const tx = r * shape.repeaterOffsetX * scaleFactor;
    const ty = r * shape.repeaterOffsetY * scaleFactor;
    const rot = (r * shape.repeaterRotation * Math.PI) / 180;
    const sc = Math.pow((shape.repeaterScale || 100) / 100, r);
    ctx.translate(tx, ty);
    ctx.rotate(rot);
    ctx.scale(sc, sc);

    const w = shape.width * scaleFactor;
    const h = shape.height * scaleFactor;
    const hw = w / 2;
    const hh = h / 2;

    if (shape.primitive === 'rectangle') {
      const radius = Math.min(shape.cornerRadius * scaleFactor, hw, hh);
      ctx.beginPath();
      ctx.roundRect(-hw, -hh, w, h, radius);
    } else if (shape.primitive === 'circle') {
      ctx.beginPath();
      ctx.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
    } else if (shape.primitive === 'polygon') {
      drawPolygonPath(ctx, 0, 0, hw, hh, Math.max(3, Math.round(shape.points || 6)), false, 1);
    } else if (shape.primitive === 'star') {
      drawPolygonPath(
        ctx,
        0,
        0,
        hw,
        hh,
        Math.max(3, Math.round(shape.points || 5)),
        true,
        Math.max(0.15, Math.min(0.9, shape.innerRadiusRatio || 0.45))
      );
    } else {
      ctx.beginPath();
      shape.customPath.forEach((pt, idx) => {
        const px = pt.x * w;
        const py = pt.y * h;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
    }

    if (shape.fillType === 'solid') {
      ctx.fillStyle = shape.fillColor;
      ctx.fill();
    } else if (shape.fillType === 'gradient') {
      const grad = ctx.createLinearGradient(-hw, -hh, hw, hh);
      grad.addColorStop(0, shape.gradientStart);
      grad.addColorStop(1, shape.gradientEnd);
      ctx.fillStyle = grad;
      ctx.fill();
    }

    if (shape.strokeWidth > 0) {
      const trimFrac = Math.max(0.02, (shape.trimEnd - shape.trimStart) / 100);
      if (trimFrac < 0.99) {
        const perim = 2 * (w + h);
        ctx.setLineDash([perim * trimFrac, perim]);
        ctx.lineDashOffset = -perim * (shape.trimStart / 100);
      } else {
        ctx.setLineDash([]);
      }
      ctx.lineWidth = shape.strokeWidth * scaleFactor;
      ctx.strokeStyle = shape.strokeColor;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
}

function drawTextContent(
  ctx: CanvasRenderingContext2D,
  text: TextSettings,
  layer: Layer,
  time: number,
  scaleFactor: number
) {
  const tracking = evaluateAnimatedProperty(layer.properties.tracking, time);
  const revealPct = Math.max(0, Math.min(100, evaluateAnimatedProperty(layer.properties.textReveal, time)));
  const fontSize = Math.max(8, text.fontSize * scaleFactor);

  // Preset behavior
  let activeContent = text.content;
  if (text.preset === 'typewriter' || revealPct < 99.5) {
    const frac =
      revealPct < 99.5
        ? revealPct / 100
        : Math.max(0, Math.min(1, (time - layer.inPoint) / 1.4));
    const charCount = Math.max(0, Math.round(text.content.length * frac));
    activeContent = text.content.slice(0, charCount);
  }

  let extraTracking = tracking * scaleFactor;
  if (text.preset === 'trackingExpand' && layer.properties.tracking.keyframes.length === 0) {
    const p = Math.max(0, Math.min(1, (time - layer.inPoint) / 1.2));
    extraTracking += (1 - p) * 18 * scaleFactor;
  }

  let slideYOffset = 0;
  if (text.preset === 'slideUp') {
    const p = Math.max(0, Math.min(1, (time - layer.inPoint) / 0.6));
    slideYOffset = (1 - p) * 40 * scaleFactor;
  }

  let pulseGlow = text.glowIntensity;
  if (text.preset === 'glowPulse') {
    pulseGlow = text.glowIntensity + 14 * (0.5 + 0.5 * Math.sin(time * 5));
  }

  let popScale = 1;
  if (text.preset === 'kineticPop') {
    const p = Math.max(0, Math.min(1, (time - layer.inPoint) / 0.45));
    popScale = p < 1 ? 0.55 + 0.55 * Math.sin(p * Math.PI * 0.72) : 1;
  }

  ctx.save();
  ctx.translate(0, slideYOffset);
  if (popScale !== 1) ctx.scale(popScale, popScale);
  ctx.font = `${text.fontWeight} ${fontSize}px "${text.fontFamily}", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';

  const lines = activeContent.split('\n');
  const lineSpacing = fontSize * text.lineHeight;
  const totalHeight = (lines.length - 1) * lineSpacing;

  // Measure widest line for gradient bounds
  let maxLineW = 100 * scaleFactor;
  for (const ln of lines) {
    const w = ctx.measureText(ln).width + Math.max(0, ln.length - 1) * extraTracking;
    if (w > maxLineW) maxLineW = w;
  }

  if (text.fillType === 'gradient') {
    const rad = (text.gradientAngle * Math.PI) / 180;
    const dx = Math.cos(rad) * (maxLineW / 2);
    const dy = Math.sin(rad) * (fontSize / 2 + totalHeight / 2);
    const grad = ctx.createLinearGradient(-dx, -dy, dx, dy);
    grad.addColorStop(0, text.gradientStart);
    grad.addColorStop(1, text.gradientEnd);
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = text.color;
  }

  if (pulseGlow > 0) {
    ctx.shadowColor = text.glowColor;
    ctx.shadowBlur = pulseGlow * scaleFactor;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  } else if (text.shadowBlur > 0 || text.shadowOffsetY !== 0) {
    ctx.shadowColor = text.shadowColor;
    ctx.shadowBlur = text.shadowBlur * scaleFactor;
    ctx.shadowOffsetX = text.shadowOffsetX * scaleFactor;
    ctx.shadowOffsetY = text.shadowOffsetY * scaleFactor;
  }

  lines.forEach((line, idx) => {
    const y = idx * lineSpacing - totalHeight / 2;
    if (Math.abs(extraTracking) < 0.25) {
      let xAnchor = 0;
      if (text.align === 'left') {
        ctx.textAlign = 'left';
        xAnchor = -maxLineW / 2;
      } else if (text.align === 'right') {
        ctx.textAlign = 'right';
        xAnchor = maxLineW / 2;
      } else {
        ctx.textAlign = 'center';
      }
      if (text.strokeWidth > 0) {
        ctx.lineWidth = text.strokeWidth * scaleFactor;
        ctx.strokeStyle = text.strokeColor;
        ctx.strokeText(line, xAnchor, y);
      }
      ctx.fillText(line, xAnchor, y);
    } else {
      // Manual tracking character placement
      const chars = Array.from(line);
      const widths = chars.map((c) => ctx.measureText(c).width);
      const lineW =
        widths.reduce((acc, w) => acc + w, 0) + Math.max(0, chars.length - 1) * extraTracking;
      let cursorX =
        text.align === 'left'
          ? -maxLineW / 2
          : text.align === 'right'
            ? maxLineW / 2 - lineW
            : -lineW / 2;
      ctx.textAlign = 'left';
      for (let i = 0; i < chars.length; i++) {
        if (text.strokeWidth > 0) {
          ctx.lineWidth = text.strokeWidth * scaleFactor;
          ctx.strokeStyle = text.strokeColor;
          ctx.strokeText(chars[i], cursorX, y);
        }
        ctx.fillText(chars[i], cursorX, y);
        cursorX += widths[i] + extraTracking;
      }
    }
  });

  ctx.restore();
}

function applyMaskList(
  targetCtx: CanvasRenderingContext2D,
  w: number,
  h: number,
  masks: LayerMask[],
  layer: Layer,
  time: number
) {
  const enabledMasks = masks.filter((m) => m.enabled);
  if (enabledMasks.length === 0) return;

  const { canvas: maskCanvas, ctx: mCtx } = sharedPool.getMask();

  for (const mask of enabledMasks) {
    const featherProp = layer.properties[`mask:${mask.id}:feather`];
    const expansionProp = layer.properties[`mask:${mask.id}:expansion`];
    const opacityProp = layer.properties[`mask:${mask.id}:opacity`];

    const feather = featherProp ? evaluateAnimatedProperty(featherProp, time) : mask.feather;
    const expansion = expansionProp ? evaluateAnimatedProperty(expansionProp, time) : mask.expansion;
    const opacity =
      Math.max(0, Math.min(100, opacityProp ? evaluateAnimatedProperty(opacityProp, time) : mask.opacity)) /
      100;

    mCtx.clearRect(0, 0, w, h);
    mCtx.save();

    if (mask.inverted) {
      mCtx.fillStyle = `rgba(255,255,255,${opacity})`;
      mCtx.fillRect(0, 0, w, h);
      mCtx.globalCompositeOperation = 'destination-out';
    }

    if (feather > 0) {
      mCtx.filter = `blur(${Math.max(0, feather * 0.6)}px)`;
    } else {
      mCtx.filter = 'none';
    }

    mCtx.fillStyle = `rgba(255,255,255,${mask.inverted ? 1 : opacity})`;
    const verts = evaluateMaskVertices(mask, time);
    const expScale = 1 + expansion / 200;

    mCtx.beginPath();
    if (mask.shape === 'rectangle') {
      const rw = w * 0.6 * expScale;
      const rh = h * 0.6 * expScale;
      mCtx.rect((w - rw) / 2, (h - rh) / 2, rw, rh);
    } else if (mask.shape === 'ellipse') {
      mCtx.ellipse(w / 2, h / 2, w * 0.3 * expScale, h * 0.3 * expScale, 0, 0, Math.PI * 2);
    } else if (verts.length >= 3) {
      verts.forEach((v, i) => {
        const px = w / 2 + v.x * w * expScale;
        const py = h / 2 + v.y * h * expScale;
        if (i === 0) mCtx.moveTo(px, py);
        else mCtx.lineTo(px, py);
      });
      mCtx.closePath();
    }
    mCtx.fill();
    mCtx.restore();

    targetCtx.save();
    targetCtx.globalCompositeOperation = 'destination-in';
    targetCtx.drawImage(maskCanvas, 0, 0);
    targetCtx.restore();
  }
}

function applyEffectsStack(
  srcCanvas: HTMLCanvasElement,
  srcCtx: CanvasRenderingContext2D,
  w: number,
  h: number,
  layer: Layer,
  time: number,
  scaleFactor: number,
  isPlaying = false,
  mediaCache?: MediaElementCache
) {
  const quickBlur = evaluateAnimatedProperty(layer.properties.blur, time);
  const quickGlow = evaluateAnimatedProperty(layer.properties.glow, time);
  const enabledFx = layer.effects.filter((e) => e.enabled);

  if (quickBlur <= 0.1 && quickGlow <= 0.1 && enabledFx.length === 0) return;

  const { canvas: fxCanvas, ctx: fxCtx } = sharedPool.getFx();

  const copyToFx = () => {
    fxCtx.clearRect(0, 0, w, h);
    fxCtx.filter = 'none';
    fxCtx.globalCompositeOperation = 'source-over';
    fxCtx.drawImage(srcCanvas, 0, 0);
  };

  if (quickBlur > 0.1) {
    copyToFx();
    srcCtx.clearRect(0, 0, w, h);
    srcCtx.save();
    srcCtx.filter = `blur(${(quickBlur * scaleFactor).toFixed(1)}px)`;
    srcCtx.drawImage(fxCanvas, 0, 0);
    srcCtx.restore();
  }

  if (quickGlow > 0.1) {
    copyToFx();
    srcCtx.save();
    srcCtx.globalCompositeOperation = 'screen';
    srcCtx.globalAlpha = Math.min(1, quickGlow / 60);
    srcCtx.filter = `blur(${Math.max(2, quickGlow * 0.65 * scaleFactor).toFixed(1)}px) brightness(140%)`;
    srcCtx.drawImage(fxCanvas, 0, 0);
    srcCtx.restore();
  }

  for (let fxIdx = 0; fxIdx < enabledFx.length; fxIdx++) {
    const fx = enabledFx[fxIdx];
    const p = (k: string) => resolveEffectParam(layer, fx, k, time);

    // Batch consecutive GPU CSS-filter effects into a single drawImage pass to eliminate lag
    if (
      fx.type === 'brightness' ||
      fx.type === 'contrast' ||
      fx.type === 'saturation' ||
      fx.type === 'hue' ||
      fx.type === 'blackAndWhite'
    ) {
      const filters: string[] = [];
      let endIdx = fxIdx;
      while (endIdx < enabledFx.length) {
        const cur = enabledFx[endIdx];
        const cp = (k: string) => resolveEffectParam(layer, cur, k, time);
        if (cur.type === 'brightness') {
          const v = cp('value');
          if (Math.abs(v) > 0.25) filters.push(`brightness(${Math.max(0, 100 + v)}%)`);
        } else if (cur.type === 'contrast') {
          const v = cp('value');
          if (Math.abs(v) > 0.25) filters.push(`contrast(${Math.max(0, 100 + v)}%)`);
        } else if (cur.type === 'saturation') {
          const v = cp('value');
          if (Math.abs(v) > 0.25) filters.push(`saturate(${Math.max(0, 100 + v)}%)`);
        } else if (cur.type === 'hue') {
          const a = cp('angle');
          if (Math.abs(a) > 0.25) filters.push(`hue-rotate(${a}deg)`);
        } else if (cur.type === 'blackAndWhite') {
          const m = cp('mix');
          if (m > 0.25) filters.push(`grayscale(${Math.max(0, Math.min(100, m))}%)`);
        } else {
          break;
        }
        endIdx++;
      }
      fxIdx = endIdx - 1;
      if (filters.length > 0) {
        copyToFx();
        srcCtx.clearRect(0, 0, w, h);
        srcCtx.save();
        srcCtx.filter = filters.join(' ');
        srcCtx.drawImage(fxCanvas, 0, 0);
        srcCtx.restore();
      }
      continue;
    }

    switch (fx.type) {
      case 'gaussianBlur':
      case 'boxBlur': {
        const iters = fx.type === 'boxBlur' ? Math.max(1, Math.round(p('iterations') || 1)) : 1;
        const rad = Math.max(0, p('radius') * scaleFactor * (fx.type === 'boxBlur' ? 0.75 * iters : 1));
        if (rad > 0.2) {
          copyToFx();
          srcCtx.clearRect(0, 0, w, h);
          srcCtx.save();
          srcCtx.filter = `blur(${rad.toFixed(1)}px)`;
          srcCtx.drawImage(fxCanvas, 0, 0);
          srcCtx.restore();
        }
        break;
      }
      case 'directionalBlur':
      case 'motionBlur': {
        const len = fx.type === 'directionalBlur' ? p('length') : (p('samples') * p('shutter')) / 360;
        const ang = ((fx.type === 'directionalBlur' ? p('angle') : 0) * Math.PI) / 180;
        if (len > 1) {
          copyToFx();
          srcCtx.save();
          const steps = isPlaying ? 3 : 7;
          srcCtx.globalAlpha = isPlaying ? 0.3 : 0.2;
          const cos = Math.cos(ang);
          const sin = Math.sin(ang);
          for (let s = -steps; s <= steps; s++) {
            if (s === 0) continue;
            const d = (s / steps) * len * scaleFactor;
            srcCtx.drawImage(fxCanvas, cos * d, sin * d);
          }
          srcCtx.restore();
        }
        break;
      }
      case 'forceMotionBlur':
      case 'timewarp':
      case 'twixtorPro': {
        const isForce = fx.type === 'forceMotionBlur';
        const isTwixtor = fx.type === 'twixtorPro';
        const amount = isForce
          ? p('amount') / 100
          : isTwixtor
          ? p('motionBlurComp') / 100
          : p('motionBlur') / 100;
        const shutterK = isForce
          ? Math.max(0.2, p('shutterAngle') / 180)
          : isTwixtor
          ? 0.65 + (p('warpSmoothness') / 100) * 0.75
          : 1.0;
        const pixelBlend = isForce
          ? true
          : isTwixtor
          ? Math.round(p('frameBlend')) >= 1
          : Math.round(p('pixelMotion')) === 1;
        const sensitivity = isTwixtor ? Math.max(0.2, p('motionSensitivity') / 100) : 1;
        const cacheKey = `${fx.type}:${layer.id}`;
        const prev = mediaCache?.prevFrames.get(cacheKey);
        if (pixelBlend && prev && prev.canvas.width === w && prev.canvas.height === h && Math.abs(prev.srcTime - time) > 0.001) {
          const blendAlpha = Math.min(0.68, 0.3 * Math.max(0.4, amount) * Math.min(1.5, shutterK) * sensitivity);
          srcCtx.save();
          srcCtx.globalAlpha = blendAlpha;
          srcCtx.drawImage(prev.canvas, 0, 0);
          srcCtx.restore();
        }
        if (amount > 0.05) {
          const steps = isPlaying ? 2 : Math.min(6, Math.max(2, Math.round((isForce ? p('samples') : isTwixtor ? 8 : 6) / 2)));
          const spread = amount * shutterK * (isTwixtor ? 9.5 : 8) * scaleFactor;
          copyToFx();
          srcCtx.save();
          srcCtx.globalAlpha = Math.min(0.26, 0.14 * amount);
          for (let s = 1; s <= steps; s++) {
            const off = (s / steps) * spread;
            srcCtx.drawImage(fxCanvas, -off, 0);
            srcCtx.drawImage(fxCanvas, off, 0);
          }
          srcCtx.restore();
        }
        if (mediaCache) {
          let entry = prev;
          if (!entry) {
            const fc = document.createElement('canvas');
            fc.width = w;
            fc.height = h;
            entry = { canvas: fc, srcTime: time };
            mediaCache.prevFrames.set(cacheKey, entry);
          } else if (entry.canvas.width !== w || entry.canvas.height !== h) {
            entry.canvas.width = w;
            entry.canvas.height = h;
          }
          const fCtx = entry.canvas.getContext('2d');
          if (fCtx) {
            fCtx.clearRect(0, 0, w, h);
            fCtx.drawImage(srcCanvas, 0, 0);
            entry.srcTime = time;
          }
        }
        break;
      }
      case 'posterizeTime': {
        break;
      }
      case 'timeSlice':
      case 'sTimeSlice': {
        const isSapphire = fx.type === 'sTimeSlice';
        const slices = Math.max(3, Math.min(32, Math.round(p('slices') || 10)));
        const delay = Math.max(1, Math.min(15, Math.round((isSapphire ? p('frameLag') : p('delay')) || 4)));
        const dir = Math.round(p('direction') || 0);
        const staggerPx = isSapphire ? p('offset') * scaleFactor : 0;
        const ringKey = `tslice:${layer.id}:${fx.id}`;
        const maxRing = 18;
        if (mediaCache) {
          let ring = mediaCache.frameRings.get(ringKey);
          if (!ring) {
            ring = [];
            mediaCache.frameRings.set(ringKey, ring);
          }
          const lastEntry = ring[ring.length - 1];
          if (!lastEntry || Math.abs(lastEntry.srcTime - time) > 0.008) {
            const snapCanvas = document.createElement('canvas');
            snapCanvas.width = w;
            snapCanvas.height = h;
            const snapCtx = snapCanvas.getContext('2d');
            if (snapCtx) snapCtx.drawImage(srcCanvas, 0, 0);
            ring.push({ canvas: snapCanvas, srcTime: time });
            while (ring.length > maxRing) ring.shift();
          }
          if (ring.length >= 2) {
            copyToFx();
            srcCtx.clearRect(0, 0, w, h);
            for (let i = 0; i < slices; i++) {
              const frac = i / Math.max(1, slices - 1);
              const lagFrames = Math.min(ring.length - 1, Math.round(frac * delay));
              const frameCanvas = ring[ring.length - 1 - lagFrames].canvas;
              const jOff = staggerPx * Math.sin(i * 1.45 + time * 4);
              if (dir === 1) {
                const sw = w / slices;
                const sx = i * sw;
                srcCtx.drawImage(frameCanvas, sx, 0, sw, h, sx, jOff, sw, h);
              } else {
                const sh = h / slices;
                const sy = i * sh;
                srcCtx.drawImage(frameCanvas, 0, sy, w, sh, jOff, sy, w, sh);
              }
            }
          } else if (Math.abs(staggerPx) > 0.5) {
            copyToFx();
            srcCtx.clearRect(0, 0, w, h);
            for (let i = 0; i < slices; i++) {
              const jOff = staggerPx * Math.sin(i * 1.45 + time * 4);
              if (dir === 1) {
                const sw = w / slices;
                const sx = i * sw;
                srcCtx.drawImage(fxCanvas, sx, 0, sw, h, sx, jOff, sw, h);
              } else {
                const sh = h / slices;
                const sy = i * sh;
                srcCtx.drawImage(fxCanvas, 0, sy, w, sh, jOff, sy, w, sh);
              }
            }
          }
        }
        break;
      }
      case 'shatter': {
        const force = Math.max(0, Math.min(1, p('force') / 100));
        const blastR = Math.max(0.1, p('radius') / 100);
        const pieces = Math.max(6, Math.min(36, Math.round(p('pieces') || 18)));
        const spinDeg = p('spin') || 0;
        const gravity = (p('gravity') || 0) * scaleFactor * 1.4;
        if (force > 0.01) {
          copyToFx();
          srcCtx.clearRect(0, 0, w, h);
          const cx = w / 2;
          const cy = h / 2;
          const maxDist = Math.hypot(cx, cy);
          const rings = 3;
          const sectors = Math.max(4, Math.ceil(pieces / rings));
          let seed = 48271;
          const rand = () => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
          };
          for (let rIdx = 0; rIdx < rings; rIdx++) {
            const rInner = (rIdx / rings) * maxDist * 1.05;
            const rOuter = ((rIdx + 1) / rings) * maxDist * 1.08;
            for (let sIdx = 0; sIdx < sectors; sIdx++) {
              const jitterA = (rand() - 0.5) * (Math.PI / sectors) * 0.45;
              const a0 = (sIdx / sectors) * Math.PI * 2 + jitterA + rIdx * 0.35;
              const a1 = ((sIdx + 1) / sectors) * Math.PI * 2 + (rand() - 0.5) * 0.15 + rIdx * 0.35;
              const midA = (a0 + a1) * 0.5;
              const midR = (rInner + rOuter) * 0.5;
              const shardCx = cx + Math.cos(midA) * midR;
              const shardCy = cy + Math.sin(midA) * midR;
              const radialBias = Math.max(0.15, 1.15 - midR / Math.max(1, maxDist * blastR * 1.35));
              const explodeDist = force * radialBias * (95 + rand() * 85) * scaleFactor;
              const dx = Math.cos(midA) * explodeDist;
              const dy = Math.sin(midA) * explodeDist + force * gravity * (0.4 + rand() * 0.8);
              const rot = ((rand() - 0.5) * 2 * spinDeg * force * Math.PI) / 180;

              srcCtx.save();
              srcCtx.translate(shardCx + dx, shardCy + dy);
              srcCtx.rotate(rot);
              srcCtx.translate(-shardCx, -shardCy);
              srcCtx.beginPath();
              srcCtx.moveTo(cx + Math.cos(a0) * rInner, cy + Math.sin(a0) * rInner);
              srcCtx.lineTo(cx + Math.cos(a0) * rOuter, cy + Math.sin(a0) * rOuter);
              srcCtx.lineTo(cx + Math.cos(a1) * rOuter, cy + Math.sin(a1) * rOuter);
              if (rInner > 2) {
                srcCtx.lineTo(cx + Math.cos(a1) * rInner, cy + Math.sin(a1) * rInner);
              }
              srcCtx.closePath();
              srcCtx.clip();
              srcCtx.drawImage(fxCanvas, 0, 0);
              srcCtx.strokeStyle = `rgba(255,255,255,${0.22 * force})`;
              srcCtx.lineWidth = Math.max(1, 1.5 * scaleFactor);
              srcCtx.stroke();
              srcCtx.restore();
            }
          }
        }
        break;
      }
      case 'cardWipe': {
        const comp = Math.max(0, Math.min(1, p('completion') / 100));
        const rows = Math.max(2, Math.min(14, Math.round(p('rows') || 5)));
        const cols = Math.max(2, Math.min(14, Math.round(p('cols') || 6)));
        const flipAxis = Math.round(p('flipAxis') || 0); // 0=H, 1=V
        const jitter = Math.max(0, Math.min(1, p('jitter') / 100));
        if (comp > 0.005) {
          copyToFx();
          srcCtx.clearRect(0, 0, w, h);
          const cw = w / cols;
          const ch = h / rows;
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const hash = Math.abs(Math.sin(r * 19.3 + c * 47.1) * 43758.5453) % 1;
              const order = (r + c) / Math.max(1, rows + cols - 2);
              const start = (order * 0.55 + hash * 0.25 * jitter);
              const localP = Math.max(0, Math.min(1, (comp - start * 0.65) / 0.35));
              const cosFlip = Math.cos(localP * Math.PI);
              if (localP >= 0.995) continue;
              const scaleFlip = Math.max(0.02, Math.abs(cosFlip));
              const sx = c * cw;
              const sy = r * ch;
              const cx = sx + cw / 2;
              const cy = sy + ch / 2;
              srcCtx.save();
              srcCtx.translate(cx, cy);
              if (flipAxis === 1) {
                srcCtx.scale(scaleFlip, 1);
              } else {
                srcCtx.scale(1, scaleFlip);
              }
              if (cosFlip < 0) {
                srcCtx.globalAlpha = 0.55;
              }
              srcCtx.drawImage(fxCanvas, sx, sy, cw, ch, -cw / 2, -ch / 2, cw, ch);
              if (localP > 0.04 && localP < 0.96) {
                srcCtx.fillStyle = `rgba(0,0,0,${(1 - scaleFlip) * 0.45})`;
                srcCtx.fillRect(-cw / 2, -ch / 2, cw, ch);
              }
              srcCtx.restore();
            }
          }
        }
        break;
      }
      case 'polytrace': {
        const cell = Math.max(12, Math.round(p('cellSize') * scaleFactor * (isPlaying ? 1.35 : 1)));
        const jitter = Math.max(0, Math.min(1, p('jitter') / 100));
        const edgeBoost = Math.max(0, Math.min(1, p('edgeBoost') / 100));
        const mix = Math.max(0, Math.min(1, p('mix') / 100));
        if (mix > 0.02) {
          copyToFx();
          const img = fxCtx.getImageData(0, 0, w, h);
          const data = img.data;
          const cols = Math.ceil(w / cell) + 1;
          const rows = Math.ceil(h / cell) + 1;
          const pts: Array<{ x: number; y: number }> = new Array(rows * cols);
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const isBorder = r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
              const h1 = Math.sin(r * 127.1 + c * 311.7) * 43758.5453;
              const h2 = Math.sin(r * 269.5 + c * 183.3) * 43758.5453;
              const jx = isBorder ? 0 : ((h1 - Math.floor(h1)) - 0.5) * cell * 0.72 * jitter;
              const jy = isBorder ? 0 : ((h2 - Math.floor(h2)) - 0.5) * cell * 0.72 * jitter;
              pts[r * cols + c] = {
                x: Math.max(0, Math.min(w, c * cell + jx)),
                y: Math.max(0, Math.min(h, r * cell + jy)),
              };
            }
          }

          if (mix >= 0.99) {
            srcCtx.clearRect(0, 0, w, h);
          }
          srcCtx.save();
          srcCtx.globalAlpha = mix;
          const drawTri = (a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) => {
            const mx = Math.max(0, Math.min(w - 1, Math.round((a.x + b.x + c.x) / 3)));
            const my = Math.max(0, Math.min(h - 1, Math.round((a.y + b.y + c.y) / 3)));
            const idx = (my * w + mx) * 4;
            const alpha = data[idx + 3] / 255;
            if (alpha < 0.04) return;
            srcCtx.fillStyle = `rgba(${data[idx]},${data[idx + 1]},${data[idx + 2]},${alpha})`;
            srcCtx.beginPath();
            srcCtx.moveTo(a.x, a.y);
            srcCtx.lineTo(b.x, b.y);
            srcCtx.lineTo(c.x, c.y);
            srcCtx.closePath();
            srcCtx.fill();
            if (edgeBoost > 0.04) {
              srcCtx.strokeStyle = `rgba(255,255,255,${edgeBoost * 0.25})`;
              srcCtx.lineWidth = 0.75;
              srcCtx.stroke();
            }
          };
          for (let r = 0; r < rows - 1; r++) {
            for (let c = 0; c < cols - 1; c++) {
              const p00 = pts[r * cols + c];
              const p10 = pts[r * cols + c + 1];
              const p01 = pts[(r + 1) * cols + c];
              const p11 = pts[(r + 1) * cols + c + 1];
              if ((r + c) % 2 === 0) {
                drawTri(p00, p10, p11);
                drawTri(p00, p11, p01);
              } else {
                drawTri(p00, p10, p01);
                drawTri(p10, p11, p01);
              }
            }
          }
          srcCtx.restore();
        }
        break;
      }
      case 'radialBlur':
      case 'radialFastBlur': {
        const amt = p('amount') / 100;
        if (amt > 0.02) {
          const cx = fx.type === 'radialFastBlur' ? (p('centerX') / 100) * w : w / 2;
          const cy = fx.type === 'radialFastBlur' ? (p('centerY') / 100) * h : h / 2;
          const rings = fx.type === 'radialFastBlur' ? (isPlaying ? 4 : 8) : isPlaying ? 3 : 5;
          copyToFx();
          srcCtx.save();
          srcCtx.globalAlpha = fx.type === 'radialFastBlur' ? 0.22 : 0.2;
          const scaleStep = fx.type === 'radialFastBlur' ? 0.055 : 0.04;
          for (let i = 1; i <= rings; i++) {
            const sc = 1 + amt * scaleStep * i;
            srcCtx.save();
            srcCtx.translate(cx, cy);
            srcCtx.scale(sc, sc);
            srcCtx.translate(-cx, -cy);
            srcCtx.drawImage(fxCanvas, 0, 0);
            srcCtx.restore();
          }
          srcCtx.restore();
        }
        break;
      }
      case 'glow':
      case 'advancedGlow':
      case 'bloom':
      case 'outerGlow':
      case 'innerGlow':
      case 'sGlow':
      case 'sGlow2': {
        const radius = Math.max(2, (p('radius') || p('glowWidth') || 20) * scaleFactor);
        const rawInt =
          fx.type === 'sGlow' || fx.type === 'sGlow2'
            ? (p('brightness') || 135) / 100
            : (p('intensity') || 80) / 100;
        copyToFx();
        srcCtx.save();
        srcCtx.globalCompositeOperation = fx.type === 'innerGlow' ? 'source-atop' : 'screen';
        srcCtx.globalAlpha = Math.min(1, rawInt * 0.72);
        const brightPct = fx.type === 'bloom' ? 165 : fx.type === 'sGlow2' ? 175 : 145;
        srcCtx.filter = `blur(${radius.toFixed(1)}px) brightness(${brightPct}%)`;
        srcCtx.drawImage(fxCanvas, 0, 0);
        if ((fx.type === 'sGlow' || fx.type === 'sGlow2') && p('tintAmt') > 2) {
          srcCtx.globalAlpha = Math.min(0.45, (p('tintAmt') / 100) * 0.45);
          srcCtx.fillStyle = `hsl(${p('hue') || 205}, 92%, 58%)`;
          srcCtx.fillRect(0, 0, w, h);
        }
        srcCtx.restore();
        break;
      }
      case 'deepGlow': {
        const radius = Math.max(6, p('radius') * scaleFactor);
        const exposure = Math.max(0.1, p('exposure') || 1.35);
        const threshold = Math.max(0, Math.min(100, p('threshold')));
        const aspect = (p('aspect') || 0) / 100;
        const hue = p('hue') || 200;
        const tintAmt = Math.max(0, Math.min(1, (p('tintAmt') || 0) / 100));

        copyToFx();
        const { canvas: gateCanvas, ctx: gateCtx } = sharedPool.getTemp(w, h);
        gateCtx.clearRect(0, 0, w, h);
        const gImg = fxCtx.getImageData(0, 0, w, h);
        const gd = gImg.data;
        const thLuma = threshold * 2.55;
        for (let i = 0; i < gd.length; i += 4) {
          if (gd[i + 3] === 0) continue;
          const lum = 0.299 * gd[i] + 0.587 * gd[i + 1] + 0.114 * gd[i + 2];
          if (lum < thLuma) {
            const k = Math.max(0, (lum - thLuma * 0.55) / Math.max(1, thLuma * 0.45));
            gd[i + 3] = Math.round(gd[i + 3] * k * 0.25);
          }
        }
        gateCtx.putImageData(gImg, 0, 0);

        const octaves = isPlaying ? [0.35, 1.0] : [0.28, 0.72, 1.45];
        const sx = aspect >= 0 ? 1 + aspect * 0.65 : 1;
        const sy = aspect < 0 ? 1 + Math.abs(aspect) * 0.65 : 1;
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        for (let o = 0; o < octaves.length; o++) {
          const rad = Math.max(1.5, radius * octaves[o]);
          srcCtx.save();
          srcCtx.globalAlpha = Math.min(0.85, (0.34 * exposure) / (o * 0.45 + 1));
          srcCtx.translate(w / 2, h / 2);
          srcCtx.scale(sx, sy);
          srcCtx.translate(-w / 2, -h / 2);
          srcCtx.filter = `blur(${rad.toFixed(1)}px) brightness(${Math.round(115 + exposure * 35)}%)`;
          srcCtx.drawImage(gateCanvas, 0, 0);
          srcCtx.restore();
        }
        if (tintAmt > 0.02) {
          srcCtx.globalCompositeOperation = 'color';
          srcCtx.globalAlpha = tintAmt * 0.45;
          srcCtx.fillStyle = `hsl(${hue}, 95%, 56%)`;
          srcCtx.fillRect(0, 0, w, h);
        }
        srcCtx.restore();
        break;
      }
      case 'anamorphicStreak': {
        const threshold = Math.max(5, Math.min(98, p('threshold')));
        const streakLen = Math.max(20, p('streakLen')) / 100;
        const intensity = Math.max(0, p('intensity') / 100);
        const hue = p('hue') || 340;
        copyToFx();
        const { canvas: stCanvas, ctx: stCtx } = sharedPool.getTemp(w, h);
        const img = fxCtx.getImageData(0, 0, w, h);
        const d = img.data;
        const gate = threshold * 2.55;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          if (lum < gate) {
            d[i + 3] = 0;
          }
        }
        stCtx.putImageData(img, 0, 0);
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        const taps = isPlaying ? 3 : 6;
        const maxShift = w * 0.22 * streakLen;
        srcCtx.globalAlpha = Math.min(0.42, 0.16 * intensity);
        srcCtx.filter = `blur(${(3 * scaleFactor).toFixed(1)}px)`;
        for (let t = -taps; t <= taps; t++) {
          if (t === 0) continue;
          const dx = (t / taps) * maxShift;
          srcCtx.drawImage(stCanvas, dx, 0);
        }
        srcCtx.globalCompositeOperation = 'screen';
        srcCtx.globalAlpha = Math.min(0.45, 0.22 * intensity);
        const grad = srcCtx.createLinearGradient(0, h / 2 - 20 * scaleFactor, 0, h / 2 + 20 * scaleFactor);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.5, `hsla(${hue}, 95%, 62%, 0.55)`);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        srcCtx.fillStyle = grad;
        srcCtx.fillRect(0, 0, w, h);
        srcCtx.restore();
        break;
      }
      case 'energyBeam': {
        const intensity = Math.max(0, p('intensity') / 100);
        const thickness = Math.max(2, p('thickness') * scaleFactor);
        const angle = (p('angle') * Math.PI) / 180;
        const hue = p('hue') || 195;
        const turb = Math.max(0, p('turbulence') / 100);
        const maxLen = Math.hypot(w, h) * 0.65;
        const cx = w / 2;
        const cy = h / 2;
        const dx = Math.cos(angle) * maxLen;
        const dy = Math.sin(angle) * maxLen;
        const nx = -Math.sin(angle);
        const ny = Math.cos(angle);
        const segs = 28;
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        srcCtx.lineCap = 'round';
        srcCtx.lineJoin = 'round';
        const tracePath = () => {
          srcCtx.beginPath();
          for (let i = 0; i <= segs; i++) {
            const u = i / segs;
            const px = cx - dx + dx * 2 * u;
            const py = cy - dy + dy * 2 * u;
            const envelope = Math.sin(u * Math.PI);
            const wave =
              (Math.sin(u * 14 + time * 16) * 0.6 + Math.sin(u * 29 - time * 24) * 0.4) *
              thickness *
              1.4 *
              turb *
              envelope;
            const fx = px + nx * wave;
            const fy = py + ny * wave;
            if (i === 0) srcCtx.moveTo(fx, fy);
            else srcCtx.lineTo(fx, fy);
          }
        };
        tracePath();
        srcCtx.strokeStyle = `hsla(${hue}, 96%, 55%, ${Math.min(0.85, 0.45 * intensity)})`;
        srcCtx.lineWidth = thickness * 2.5;
        srcCtx.shadowColor = `hsl(${hue}, 98%, 60%)`;
        srcCtx.shadowBlur = thickness * 2.2;
        srcCtx.stroke();

        tracePath();
        srcCtx.strokeStyle = `hsla(${hue}, 95%, 78%, ${Math.min(1, 0.78 * intensity)})`;
        srcCtx.lineWidth = thickness * 0.85;
        srcCtx.shadowBlur = thickness;
        srcCtx.stroke();

        tracePath();
        srcCtx.strokeStyle = `rgba(255,255,255,${Math.min(1, 0.92 * intensity)})`;
        srcCtx.lineWidth = Math.max(1.5, thickness * 0.34);
        srcCtx.shadowBlur = 0;
        srcCtx.stroke();
        srcCtx.restore();
        break;
      }
      case 'lightning': {
        const intensity = Math.max(0, p('intensity') / 100);
        const bolts = Math.max(1, Math.min(5, Math.round(p('bolts') || 2)));
        const branching = Math.max(0, p('branching') / 100);
        const glowAmt = Math.max(0, p('glow') / 100);
        const hue = p('hue') || 35;
        let rng = ((Math.floor(time * 24) + 19) * 1664525 + 1013904223) >>> 0;
        const rnd = () => {
          rng = (rng * 1664525 + 1013904223) >>> 0;
          return rng / 4294967296;
        };
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        srcCtx.lineCap = 'round';
        srcCtx.lineJoin = 'round';
        for (let b = 0; b < bolts; b++) {
          const sx = w * (0.18 + rnd() * 0.25);
          const sy = h * (0.05 + b * 0.08);
          const ex = w * (0.58 + rnd() * 0.3);
          const ey = h * (0.92 - b * 0.06);
          const pts: Array<{ x: number; y: number }> = [];
          const steps = 16;
          for (let i = 0; i <= steps; i++) {
            const u = i / steps;
            const jitter = (i === 0 || i === steps ? 0 : (rnd() - 0.5) * Math.min(w, h) * 0.14);
            pts.push({
              x: sx + (ex - sx) * u + jitter,
              y: sy + (ey - sy) * u + (rnd() - 0.5) * Math.min(w, h) * 0.04,
            });
          }
          srcCtx.beginPath();
          pts.forEach((pt, idx) => (idx === 0 ? srcCtx.moveTo(pt.x, pt.y) : srcCtx.lineTo(pt.x, pt.y)));
          srcCtx.strokeStyle = `hsla(${hue}, 96%, 62%, ${Math.min(1, 0.72 * intensity)})`;
          srcCtx.lineWidth = Math.max(2, 5 * scaleFactor);
          srcCtx.shadowColor = `hsl(${hue}, 100%, 60%)`;
          srcCtx.shadowBlur = Math.max(4, 24 * glowAmt * scaleFactor);
          srcCtx.stroke();

          srcCtx.strokeStyle = `rgba(255,250,235,${Math.min(1, 0.95 * intensity)})`;
          srcCtx.lineWidth = Math.max(1, 2 * scaleFactor);
          srcCtx.shadowBlur = 0;
          srcCtx.stroke();

          if (branching > 0.1) {
            const branchCount = Math.round(branching * 5);
            for (let k = 0; k < branchCount; k++) {
              const p0 = pts[2 + Math.floor(rnd() * (pts.length - 4))];
              const bx = p0.x + (rnd() - 0.5) * w * 0.22;
              const by = p0.y + rnd() * h * 0.2;
              srcCtx.beginPath();
              srcCtx.moveTo(p0.x, p0.y);
              srcCtx.lineTo((p0.x + bx) / 2 + (rnd() - 0.5) * 18 * scaleFactor, (p0.y + by) / 2);
              srcCtx.lineTo(bx, by);
              srcCtx.strokeStyle = `hsla(${hue}, 95%, 70%, ${Math.min(0.85, 0.55 * intensity)})`;
              srcCtx.lineWidth = Math.max(1, 1.8 * scaleFactor);
              srcCtx.stroke();
            }
          }
        }
        srcCtx.restore();
        break;
      }
      case 'sGlowAura':
      case 'sGlowAura2': {
        const auraW = Math.max(4, p('auraWidth') * scaleFactor);
        const rings = Math.max(1, Math.min(12, Math.round((p('frequency') || p('rings')) || 4)));
        const intensity = Math.max(0, p('intensity') / 100);
        const speedHz = fx.type === 'sGlowAura' ? p('speed') || 2.2 : 1.5;
        const hue = p('hue') || 285;
        copyToFx();
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        for (let r = 1; r <= rings; r++) {
          const frac = ((r / rings) + time * speedHz * 0.15) % 1;
          const sc = 1 + (auraW / Math.max(100, Math.min(w, h))) * frac * 2.2;
          srcCtx.save();
          srcCtx.globalAlpha = Math.min(0.45, (0.28 * intensity) * (1 - frac * 0.65));
          srcCtx.filter = `blur(${(3 + frac * auraW * 0.5).toFixed(1)}px) hue-rotate(${Math.round(hue + r * 35)}deg) saturate(160%)`;
          srcCtx.translate(w / 2, h / 2);
          srcCtx.scale(sc, sc);
          srcCtx.translate(-w / 2, -h / 2);
          srcCtx.drawImage(fxCanvas, 0, 0);
          srcCtx.restore();
        }
        srcCtx.restore();
        break;
      }
      case 'sGlint': {
        const threshold = Math.max(10, Math.min(98, p('threshold')));
        const glintSize = Math.max(8, p('glintSize') * scaleFactor);
        const bright = Math.max(0, p('brightness') / 100);
        const angRad = ((p('angle') || 15) * Math.PI) / 180;
        const hue = p('hue') || 195;
        const img = srcCtx.getImageData(0, 0, w, h);
        const d = img.data;
        const gate = threshold * 2.55;
        const step = Math.max(8, Math.round(Math.min(w, h) / 28));
        const peaks: Array<{ x: number; y: number; lum: number }> = [];
        for (let y = step; y < h - step; y += step) {
          for (let x = step; x < w - step; x += step) {
            const idx = (y * w + x) * 4;
            if (d[idx + 3] < 40) continue;
            const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
            if (lum >= gate) {
              peaks.push({ x, y, lum });
              if (peaks.length >= 16) break;
            }
          }
          if (peaks.length >= 16) break;
        }
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        for (const pt of peaks) {
          const strength = ((pt.lum - gate) / Math.max(10, 255 - gate)) * bright;
          const armLen = glintSize * (0.6 + strength * 0.65);
          for (let k = 0; k < 4; k++) {
            const a = angRad + (k * Math.PI) / 4;
            const gx = Math.cos(a) * armLen;
            const gy = Math.sin(a) * armLen;
            const grad = srcCtx.createLinearGradient(pt.x - gx, pt.y - gy, pt.x + gx, pt.y + gy);
            grad.addColorStop(0, 'rgba(255,255,255,0)');
            grad.addColorStop(0.5, `hsla(${hue}, 90%, 78%, ${Math.min(0.85, 0.45 * strength)})`);
            grad.addColorStop(1, 'rgba(255,255,255,0)');
            srcCtx.strokeStyle = grad;
            srcCtx.lineWidth = Math.max(1, 2.2 * scaleFactor);
            srcCtx.beginPath();
            srcCtx.moveTo(pt.x - gx, pt.y - gy);
            srcCtx.lineTo(pt.x + gx, pt.y + gy);
            srcCtx.stroke();
          }
        }
        srcCtx.restore();
        break;
      }
      case 'outlineRainbowGlow': {
        const thickness = Math.max(1, p('thickness') * scaleFactor);
        const glowRadius = Math.max(0, p('glowRadius') * scaleFactor);
        const intensity = Math.max(0, p('intensity') / 100);
        const threshold = Math.max(2, Math.min(95, p('threshold')));
        const colorMode = Math.round(p('colorMode') || 0);
        const speedHz = p('speed');
        const hueOffset = p('hueOffset');
        const spread = Math.max(0.25, p('spread') || 2.2);
        const outlineOnly = Math.round(p('outlineOnly')) === 1;

        copyToFx();
        const srcImg = fxCtx.getImageData(0, 0, w, h);
        const sd = srcImg.data;
        const { canvas: edgeCanvas, ctx: edgeCtx } = sharedPool.getTemp(w, h);
        const edgeImg = sharedPool.getEdgeImageData(edgeCtx, w, h);
        const ed = edgeImg.data;
        const stride = w * 4;
        const gate = threshold * 2.2;
        const inv255 = 1 / 255;

        for (let y = 1; y < h - 1; y++) {
          const row = y * w;
          for (let x = 1; x < w - 1; x++) {
            const idx = (row + x) * 4;
            const a = sd[idx + 3];
            const aDiff =
              Math.abs(a - sd[idx - 1]) +
              Math.abs(a - sd[idx + 7]) +
              Math.abs(a - sd[idx - stride + 3]) +
              Math.abs(a - sd[idx + stride + 3]);

            let mag = aDiff * 0.7;
            if (a > 15) {
              const o1 = idx - stride - 4;
              const o2 = idx - stride;
              const o3 = idx - stride + 4;
              const o4 = idx - 4;
              const o5 = idx + 4;
              const o6 = idx + stride - 4;
              const o7 = idx + stride;
              const o8 = idx + stride + 4;
              const tl = (0.299 * sd[o1] + 0.587 * sd[o1 + 1] + 0.114 * sd[o1 + 2]) * sd[o1 + 3] * inv255;
              const tc = (0.299 * sd[o2] + 0.587 * sd[o2 + 1] + 0.114 * sd[o2 + 2]) * sd[o2 + 3] * inv255;
              const tr = (0.299 * sd[o3] + 0.587 * sd[o3 + 1] + 0.114 * sd[o3 + 2]) * sd[o3 + 3] * inv255;
              const ml = (0.299 * sd[o4] + 0.587 * sd[o4 + 1] + 0.114 * sd[o4 + 2]) * sd[o4 + 3] * inv255;
              const mr = (0.299 * sd[o5] + 0.587 * sd[o5 + 1] + 0.114 * sd[o5 + 2]) * sd[o5 + 3] * inv255;
              const bl = (0.299 * sd[o6] + 0.587 * sd[o6 + 1] + 0.114 * sd[o6 + 2]) * sd[o6 + 3] * inv255;
              const bc = (0.299 * sd[o7] + 0.587 * sd[o7 + 1] + 0.114 * sd[o7 + 2]) * sd[o7 + 3] * inv255;
              const br = (0.299 * sd[o8] + 0.587 * sd[o8 + 1] + 0.114 * sd[o8 + 2]) * sd[o8 + 3] * inv255;
              const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
              const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
              const lMag = (Math.abs(gx) + Math.abs(gy)) * 0.42;
              if (lMag > mag) mag = lMag;
            }
            if (mag >= gate) {
              const alpha = Math.min(255, ((mag - gate) / Math.max(15, 255 - gate)) * 400);
              ed[idx] = 255;
              ed[idx + 1] = 255;
              ed[idx + 2] = 255;
              ed[idx + 3] = alpha;
            }
          }
        }
        edgeCtx.putImageData(edgeImg, 0, 0);

        const invTwoPiDeg = 360 / (Math.PI * 2);
        const gridSpreadX = (105 * spread) / w;
        const gridSpreadY = (105 * spread) / h;
        const angSpread = invTwoPiDeg * spread;
        const timeSinBase = time * 2.5;
        const timeColorShift1 = time * 45 * speedHz + hueOffset;
        const timeColorShift2 = time * 40 * speedHz + hueOffset;
        const timeColorShift3 = time * 50 * speedHz + hueOffset;
        const timeColorShift0 = time * 55 * speedHz + hueOffset;
        const cx = w * 0.5;
        const cy = h * 0.5;

        if (thickness > 1.2) {
          fxCtx.clearRect(0, 0, w, h);
          fxCtx.save();
          fxCtx.filter = `blur(${(thickness * 0.48).toFixed(1)}px)`;
          fxCtx.drawImage(edgeCanvas, 0, 0);
          fxCtx.restore();
          const thickImg = fxCtx.getImageData(0, 0, w, h);
          const td = thickImg.data;
          const boostMul = 1.3 + thickness * 0.14;
          for (let y = 0; y < h; y++) {
            const row = y * w;
            const dy = y - cy;
            const baseGridY = y * gridSpreadY;
            const basePhaseY = timeSinBase + y * 0.035;
            for (let x = 0; x < w; x++) {
              const idx = (row + x) * 4;
              const boostedA = Math.min(255, td[idx + 3] * boostMul);
              if (boostedA < 8) {
                td[idx + 3] = 0;
                continue;
              }
              const spotShift = Math.sin(basePhaseY + x * 0.035) * 140;
              const ang = (Math.atan2(dy, x - cx) / (Math.PI * 2) + 0.5) * angSpread;
              const gridMix = x * gridSpreadX + baseGridY + spotShift;
              let packed: number;
              if (colorMode === 1) {
                packed = hslToRgbPacked(300 + ((ang + gridMix + timeColorShift1) % 180), 0.98, 0.6);
              } else if (colorMode === 2) {
                packed = hslToRgbPacked(15 + ((ang + gridMix + timeColorShift2) % 130), 0.95, 0.55);
              } else if (colorMode === 3) {
                packed = hslToRgbPacked(170 + ((ang + gridMix + timeColorShift3) % 140), 0.98, 0.58);
              } else {
                packed = hslToRgbPacked(ang + gridMix + timeColorShift0, 0.96, 0.58);
              }
              td[idx] = (packed >> 16) & 255;
              td[idx + 1] = (packed >> 8) & 255;
              td[idx + 2] = packed & 255;
              td[idx + 3] = boostedA;
            }
          }
          edgeCtx.putImageData(thickImg, 0, 0);
        } else {
          for (let y = 0; y < h; y++) {
            const row = y * w;
            const dy = y - cy;
            const baseGridY = y * gridSpreadY;
            const basePhaseY = timeSinBase + y * 0.035;
            for (let x = 0; x < w; x++) {
              const idx = (row + x) * 4;
              if (ed[idx + 3] < 8) continue;
              const spotShift = Math.sin(basePhaseY + x * 0.035) * 140;
              const ang = (Math.atan2(dy, x - cx) / (Math.PI * 2) + 0.5) * angSpread;
              const gridMix = x * gridSpreadX + baseGridY + spotShift;
              let packed: number;
              if (colorMode === 1) {
                packed = hslToRgbPacked(300 + ((ang + gridMix + timeColorShift1) % 180), 0.98, 0.6);
              } else if (colorMode === 2) {
                packed = hslToRgbPacked(15 + ((ang + gridMix + timeColorShift2) % 130), 0.95, 0.55);
              } else if (colorMode === 3) {
                packed = hslToRgbPacked(170 + ((ang + gridMix + timeColorShift3) % 140), 0.98, 0.58);
              } else {
                packed = hslToRgbPacked(ang + gridMix + timeColorShift0, 0.96, 0.58);
              }
              ed[idx] = (packed >> 16) & 255;
              ed[idx + 1] = (packed >> 8) & 255;
              ed[idx + 2] = packed & 255;
            }
          }
          edgeCtx.putImageData(edgeImg, 0, 0);
        }

        if (outlineOnly) {
          srcCtx.clearRect(0, 0, w, h);
        }
        if (glowRadius > 0.5 && intensity > 0.02) {
          srcCtx.save();
          srcCtx.globalCompositeOperation = 'screen';
          srcCtx.globalAlpha = Math.min(1, intensity * 0.72);
          srcCtx.filter = `blur(${glowRadius.toFixed(1)}px) brightness(145%) saturate(130%)`;
          srcCtx.drawImage(edgeCanvas, 0, 0);
          srcCtx.restore();
        }
        srcCtx.save();
        srcCtx.globalCompositeOperation = outlineOnly ? 'source-over' : 'screen';
        srcCtx.globalAlpha = Math.min(1, intensity);
        srcCtx.drawImage(edgeCanvas, 0, 0);
        srcCtx.restore();
        break;
      }
      case 'dropShadow':
      case 'sDropShadow': {
        const op = Math.max(0, Math.min(1, p('opacity') / 100));
        const dist = p('distance') * scaleFactor;
        const soft = Math.max(0, p('softness') * scaleFactor);
        const rad = (p('direction') * Math.PI) / 180;
        const ox = Math.cos(rad) * dist;
        const oy = Math.sin(rad) * dist;
        copyToFx();
        const { canvas: shCanvas, ctx: shCtx } = sharedPool.getTemp(w, h);
        shCtx.clearRect(0, 0, w, h);
        shCtx.save();
        shCtx.filter = 'brightness(0)';
        shCtx.drawImage(fxCanvas, 0, 0);
        shCtx.restore();

        srcCtx.save();
        srcCtx.globalCompositeOperation = 'destination-over';
        srcCtx.globalAlpha = op;
        if (soft > 0.5) srcCtx.filter = `blur(${soft.toFixed(1)}px)`;
        srcCtx.drawImage(shCanvas, ox, oy);
        srcCtx.restore();
        break;
      }
      case 'gradientRamp':
      case 'sGradient':
      case 'threeColorGradient':
      case 'fourColorGradient': {
        const blend = Math.max(0, Math.min(1, p('blend') / 100));
        if (blend > 0.01) {
          srcCtx.save();
          srcCtx.globalCompositeOperation = 'source-atop';
          srcCtx.globalAlpha = blend;
          if (fx.type === 'fourColorGradient') {
            const corners: Array<[number, number, number]> = [
              [0, 0, p('hueTL')],
              [w, 0, p('hueTR')],
              [0, h, p('hueBL')],
              [w, h, p('hueBR')],
            ];
            const rad = Math.hypot(w, h) * 0.72;
            for (const [cx, cy, hue] of corners) {
              const rg = srcCtx.createRadialGradient(cx, cy, 0, cx, cy, rad);
              rg.addColorStop(0, `hsla(${hue}, 90%, 56%, 0.75)`);
              rg.addColorStop(1, `hsla(${hue}, 90%, 56%, 0)`);
              srcCtx.fillStyle = rg;
              srcCtx.fillRect(0, 0, w, h);
            }
          } else {
            const ang = (p('angle') * Math.PI) / 180;
            const dx = Math.cos(ang) * (w / 2);
            const dy = Math.sin(ang) * (h / 2);
            const grad = srcCtx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
            if (fx.type === 'threeColorGradient') {
              grad.addColorStop(0, `hsl(${p('hue1')}, 90%, 56%)`);
              grad.addColorStop(0.5, `hsl(${p('hue2')}, 90%, 54%)`);
              grad.addColorStop(1, `hsl(${p('hue3')}, 90%, 52%)`);
            } else {
              const hA = fx.type === 'sGradient' ? p('startHue') : p('hueA');
              const hB = fx.type === 'sGradient' ? p('endHue') : p('hueB');
              grad.addColorStop(0, `hsl(${hA}, 88%, 55%)`);
              grad.addColorStop(1, `hsl(${hB}, 88%, 50%)`);
            }
            srcCtx.fillStyle = grad;
            srcCtx.fillRect(0, 0, w, h);
          }
          srcCtx.restore();
        }
        break;
      }
      case 'lightRays': {
        const intensity = p('intensity') / 100;
        const cx = (p('centerX') / 100) * w;
        const cy = (p('centerY') / 100) * h;
        const maxD = Math.max(w, h);
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        for (let r = 0; r < 10; r++) {
          const ang = (r / 10) * Math.PI * 2 + time * 0.15;
          const grad = srcCtx.createLinearGradient(
            cx,
            cy,
            cx + Math.cos(ang) * maxD,
            cy + Math.sin(ang) * maxD
          );
          grad.addColorStop(0, `rgba(255,245,215,${0.32 * intensity})`);
          grad.addColorStop(1, 'rgba(255,245,215,0)');
          srcCtx.fillStyle = grad;
          srcCtx.beginPath();
          srcCtx.moveTo(cx, cy);
          srcCtx.lineTo(cx + Math.cos(ang - 0.08) * maxD, cy + Math.sin(ang - 0.08) * maxD);
          srcCtx.lineTo(cx + Math.cos(ang + 0.08) * maxD, cy + Math.sin(ang + 0.08) * maxD);
          srcCtx.closePath();
          srcCtx.fill();
        }
        srcCtx.restore();
        break;
      }
      case 'lensFlare': {
        const bright = p('brightness') / 100;
        const fxX = (p('posX') / 100) * w;
        const fxY = (p('posY') / 100) * h;
        const rad = Math.min(w, h) * 0.42;
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'screen';
        const g = srcCtx.createRadialGradient(fxX, fxY, 0, fxX, fxY, rad);
        g.addColorStop(0, `rgba(255,255,255,${Math.min(1, 0.9 * bright)})`);
        g.addColorStop(0.2, `rgba(125,211,252,${Math.min(1, 0.45 * bright)})`);
        g.addColorStop(1, 'rgba(56,189,248,0)');
        srcCtx.fillStyle = g;
        srcCtx.beginPath();
        srcCtx.arc(fxX, fxY, rad, 0, Math.PI * 2);
        srcCtx.fill();
        srcCtx.restore();
        break;
      }
      case 'vignette': {
        const amt = Math.max(0, Math.min(1, p('amount') / 100));
        const feather = Math.max(0.15, p('feather') / 100);
        const cx = w / 2;
        const cy = h / 2;
        const maxR = Math.hypot(cx, cy);
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'source-atop';
        const g = srcCtx.createRadialGradient(cx, cy, maxR * (1 - feather) * 0.6, cx, cy, maxR);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(0,0,0,${amt})`);
        srcCtx.fillStyle = g;
        srcCtx.fillRect(0, 0, w, h);
        srcCtx.restore();
        break;
      }
      case 'pixelate': {
        const blk = Math.max(2, Math.round(p('size') * scaleFactor));
        const sw = Math.max(1, Math.floor(w / blk));
        const sh = Math.max(1, Math.floor(h / blk));
        copyToFx();
        const { canvas: temp, ctx: tc } = sharedPool.getTemp(sw, sh);
        tc.clearRect(0, 0, sw, sh);
        tc.drawImage(fxCanvas, 0, 0, sw, sh);
        srcCtx.clearRect(0, 0, w, h);
        srcCtx.save();
        srcCtx.imageSmoothingEnabled = false;
        srcCtx.drawImage(temp, 0, 0, w, h);
        srcCtx.restore();
        break;
      }
      case 'halftone':
      case 'sHalfTone': {
        const isSapphireHT = fx.type === 'sHalfTone';
        const step = Math.max(4, Math.round((isSapphireHT ? p('dotSize') : p('size')) * scaleFactor));
        const contrast = p('contrast') / 100;
        const keepColor = !isSapphireHT || Math.round(p('colorize')) === 1;
        const img = srcCtx.getImageData(0, 0, w, h);
        const d = img.data;
        srcCtx.clearRect(0, 0, w, h);
        srcCtx.save();
        for (let y = Math.floor(step / 2); y < h; y += step) {
          for (let x = Math.floor(step / 2); x < w; x += step) {
            const idx = (y * w + x) * 4;
            if (d[idx + 3] < 20) continue;
            const lum = (0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]) / 255;
            const r = Math.max(0.8, (step * 0.52) * (0.3 + lum * (0.7 + contrast * 0.4)));
            srcCtx.fillStyle = keepColor
              ? `rgba(${d[idx]},${d[idx + 1]},${d[idx + 2]},${d[idx + 3] / 255})`
              : `rgba(${Math.round(lum * 255)},${Math.round(lum * 255)},${Math.round(lum * 255)},${d[idx + 3] / 255})`;
            srcCtx.beginPath();
            srcCtx.arc(x, y, r, 0, Math.PI * 2);
            srcCtx.fill();
          }
        }
        srcCtx.restore();
        break;
      }
      case 'sScanLines': {
        const spacing = Math.max(2, Math.round(p('frequency') * scaleFactor));
        const lineFrac = Math.max(0.1, Math.min(0.9, p('thickness') / 100));
        const op = Math.max(0, Math.min(1, p('opacity') / 100));
        const barH = Math.max(1, Math.round(spacing * lineFrac));
        srcCtx.save();
        srcCtx.globalCompositeOperation = 'source-atop';
        srcCtx.fillStyle = `rgba(0,0,0,${(0.72 * op).toFixed(2)})`;
        for (let y = 0; y < h; y += spacing) {
          srcCtx.fillRect(0, y, w, barH);
        }
        srcCtx.restore();
        break;
      }
      case 'sJpegDamage': {
        const blockSz = Math.max(4, Math.round(p('blockiness') * scaleFactor));
        const corrupt = Math.max(0, Math.min(1, p('corrupt') / 100));
        const cShift = Math.max(0, Math.min(1, p('colorShift') / 100));
        const sw = Math.max(2, Math.floor(w / blockSz));
        const sh = Math.max(2, Math.floor(h / blockSz));
        copyToFx();
        const { canvas: tmp, ctx: tCtx } = sharedPool.getTemp(sw, sh);
        tCtx.clearRect(0, 0, sw, sh);
        tCtx.drawImage(fxCanvas, 0, 0, sw, sh);
        srcCtx.clearRect(0, 0, w, h);
        srcCtx.save();
        srcCtx.imageSmoothingEnabled = false;
        srcCtx.drawImage(tmp, 0, 0, w, h);
        if (cShift > 0.05) {
          srcCtx.globalCompositeOperation = 'screen';
          srcCtx.globalAlpha = 0.28 * cShift;
          srcCtx.drawImage(tmp, Math.round(blockSz * 0.45), 0, w, h);
        }
        if (corrupt > 0.05) {
          let rng = ((Math.floor(time * 24) + 31) * 1664525 + 1013904223) >>> 0;
          const numBlocks = Math.round(corrupt * 16);
          for (let i = 0; i < numBlocks; i++) {
            rng = (rng * 1664525 + 1013904223) >>> 0;
            const bx = (rng % Math.max(1, sw - 2)) * blockSz;
            rng = (rng * 1664525 + 1013904223) >>> 0;
            const by = (rng % Math.max(1, sh - 1)) * blockSz;
            const bw = blockSz * (2 + (rng % 4));
            const offX = ((rng % 5) - 2) * blockSz * 0.5;
            srcCtx.drawImage(fxCanvas, bx, by, bw, blockSz, bx + offX, by, bw, blockSz);
          }
        }
        srcCtx.restore();
        break;
      }
      case 'sDistortBlur': {
        const zoomAmt = Math.max(0, p('zoomAmount') / 100);
        const dirShift = p('dirShift') * scaleFactor;
        const ang = (p('angle') * Math.PI) / 180;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);
        copyToFx();
        const steps = isPlaying ? 3 : 5;
        srcCtx.save();
        srcCtx.globalAlpha = 0.22;
        for (let s = 1; s <= steps; s++) {
          const frac = s / steps;
          const sc = 1 + zoomAmt * 0.08 * frac;
          const dx = cosA * dirShift * frac;
          const dy = sinA * dirShift * frac;
          srcCtx.save();
          srcCtx.translate(w / 2 + dx, h / 2 + dy);
          srcCtx.scale(sc, sc);
          srcCtx.translate(-w / 2, -h / 2);
          srcCtx.drawImage(fxCanvas, 0, 0);
          srcCtx.restore();
        }
        srcCtx.restore();
        break;
      }
      case 'sShake': {
        const amp = p('amplitude') * scaleFactor;
        const freq = Math.max(0.5, p('frequency') || 8);
        const zShake = (p('zShake') || 0) / 100;
        const tilt = ((p('tilt') || 0) * Math.PI) / 180;
        const mBlur = Math.max(0, Math.min(1, p('motionBlur') / 100));
        const tWave = time * freq * Math.PI * 2;
        const sx = (Math.sin(tWave) * 0.65 + Math.cos(tWave * 1.73 + 1.1) * 0.35) * amp * 0.55;
        const sy = (Math.cos(tWave * 1.17 + 0.4) * 0.65 + Math.sin(tWave * 2.1) * 0.35) * amp * 0.45;
        const rot = Math.sin(tWave * 0.85 + 2.0) * tilt * 0.5;
        const sc = 1 + Math.max(0, Math.sin(tWave * 1.3)) * zShake * 0.35;
        copyToFx();
        srcCtx.clearRect(0, 0, w, h);
        const drawMirrored = (alpha: number, ox: number, oy: number, rOff: number, sMul: number) => {
          srcCtx.save();
          srcCtx.globalAlpha = alpha;
          srcCtx.translate(w / 2 + ox, h / 2 + oy);
          srcCtx.rotate(rOff);
          srcCtx.scale(sMul, sMul);
          srcCtx.translate(-w / 2, -h / 2);
          for (let row = -1; row <= 1; row++) {
            for (let col = -1; col <= 1; col++) {
              const flipX = Math.abs(col) % 2 === 1;
              const flipY = Math.abs(row) % 2 === 1;
              srcCtx.save();
              srcCtx.translate(col * w + (flipX ? w : 0), row * h + (flipY ? h : 0));
              srcCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
              srcCtx.drawImage(fxCanvas, 0, 0, w, h);
              srcCtx.restore();
            }
          }
          srcCtx.restore();
        };
        drawMirrored(1, sx, sy, rot, sc);
        if (mBlur > 0.05) {
          const taps = isPlaying ? 2 : 3;
          for (let s = 1; s <= taps; s++) {
            const k = (s / taps) * mBlur * 0.45;
            drawMirrored(0.24 / taps, sx * (1 - k), sy * (1 - k), rot * (1 - k), sc);
          }
        }
        break;
      }
      case 'blobTracker': {
        const boxes = Math.max(2, Math.min(12, Math.round(p('boxes') || 5)));
        const hudOp = Math.max(0, Math.min(1, p('lineOpacity') / 100));
        const hue = p('hue') || 175;
        const sens = Math.max(0.1, p('sensitivity') / 100);
        if (hudOp > 0.02) {
          const nodes: Array<{ x: number; y: number; sz: number }> = [];
          const colStr = `hsla(${hue}, 95%, 62%, ${hudOp.toFixed(2)})`;
          for (let i = 0; i < boxes; i++) {
            const nx = 0.2 + 0.6 * (0.5 + 0.45 * Math.sin(time * (1.1 + i * 0.23) + i * 2.1));
            const ny = 0.2 + 0.6 * (0.5 + 0.45 * Math.cos(time * (0.9 + i * 0.19) + i * 1.4));
            const sz = (24 + ((i * 11) % 26) * sens) * scaleFactor;
            nodes.push({ x: nx * w, y: ny * h, sz });
          }
          srcCtx.save();
          srcCtx.strokeStyle = colStr;
          srcCtx.fillStyle = colStr;
          srcCtx.lineWidth = Math.max(1.2, 1.8 * scaleFactor);
          srcCtx.beginPath();
          nodes.forEach((n, idx) => (idx === 0 ? srcCtx.moveTo(n.x, n.y) : srcCtx.lineTo(n.x, n.y)));
          srcCtx.stroke();

          nodes.forEach((n, idx) => {
            const hs = n.sz * 0.5;
            srcCtx.strokeRect(n.x - hs, n.y - hs, n.sz, n.sz);
            srcCtx.beginPath();
            srcCtx.arc(n.x, n.y, Math.max(2, 3 * scaleFactor), 0, Math.PI * 2);
            srcCtx.fill();
            srcCtx.font = `600 ${Math.max(9, Math.round(11 * scaleFactor))}px "JetBrains Mono", monospace`;
            srcCtx.fillText(`B${String(idx + 1).padStart(2, '0')}`, n.x - hs, n.y - hs - 4 * scaleFactor);
          });
          srcCtx.restore();
        }
        break;
      }
      case 'motionTile': {
        const sc = Math.max(0.25, Math.min(2.5, p('scale') / 100));
        const mirrorEdges = Math.round(p('mirror')) === 1;
        const phase = (p('phase') / 100) * w;
        copyToFx();
        srcCtx.clearRect(0, 0, w, h);
        const tileW = w * sc;
        const tileH = h * sc;
        const startCol = Math.floor((-w / 2 - phase) / tileW) - 1;
        const endCol = Math.ceil((w * 1.5 - phase) / tileW) + 1;
        const startRow = Math.floor(-h / tileH) - 1;
        const endRow = Math.ceil((h * 2) / tileH) + 1;
        const ox = (w - tileW) / 2 + (phase % tileW);
        const oy = (h - tileH) / 2;
        srcCtx.save();
        for (let row = startRow; row <= endRow; row++) {
          for (let col = startCol; col <= endCol; col++) {
            const flipX = mirrorEdges && Math.abs(col) % 2 === 1;
            const flipY = mirrorEdges && Math.abs(row) % 2 === 1;
            const dx = ox + col * tileW;
            const dy = oy + row * tileH;
            if (dx + tileW < 0 || dx > w || dy + tileH < 0 || dy > h) continue;
            srcCtx.save();
            srcCtx.translate(dx + (flipX ? tileW : 0), dy + (flipY ? tileH : 0));
            srcCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
            srcCtx.drawImage(fxCanvas, 0, 0, tileW, tileH);
            srcCtx.restore();
          }
        }
        srcCtx.restore();
        break;
      }
      case 'motionCurves':
      case 'sBlurMoCurves': {
        const isSapphireCurves = fx.type === 'sBlurMoCurves';
        const mode = isSapphireCurves ? 0 : Math.round(p('mode'));
        const zoomPct = isSapphireCurves ? p('zDist') : p('zoom');
        const shiftXPct = p('shiftX');
        const shiftYPct = p('shiftY');
        const twistDeg = isSapphireCurves ? p('rotate') : p('rotation');
        const blurAmt = Math.max(0, Math.min(1, p('motionBlur') / 100));
        const rateHz = isSapphireCurves ? 1.25 : Math.max(0.1, p('speed') || 1.5);
        const mirrorEdges = Math.round(p('mirrorEdges')) === 1;

        const evalCurve = (u: number): number => {
          const t = Math.max(0, Math.min(1, u));
          if (mode === 0) return evaluateCubicBezier(t, [0.65, 0, 0.35, 1]); // Smooth Ease
          if (mode === 1) return 1 - evaluateCubicBezier(t, [0.16, 1, 0.3, 1]); // Snap Zoom
          if (mode === 2) return evaluateCubicBezier(t, [0.84, 0.02, 0.16, 0.98]) * 2 - 1; // Whip Pan
          if (mode === 3) return Math.sin(t * Math.PI * 2); // Wave Pendulum
          return 1 - easeBounceOut(t); // Bounce Snap
        };

        const localT = Math.max(0, time - layer.inPoint);
        const cycleDur = 1 / rateHz;
        const phase = ((localT % cycleDur) / cycleDur);
        const curveVal = isSapphireCurves ? 1 : evalCurve(phase);
        const dtEps = 0.015;
        const nextPhase = Math.min(1, phase + dtEps);
        const prevPhase = Math.max(0, phase - dtEps);
        const velocity = isSapphireCurves
          ? 1.15
          : (evalCurve(nextPhase) - evalCurve(prevPhase)) / Math.max(1e-4, nextPhase - prevPhase);

        const sc = Math.max(0.25, 1 + (zoomPct / 100) * curveVal);
        const dx = (shiftXPct / 100) * w * 0.45 * curveVal;
        const dy = (shiftYPct / 100) * h * 0.45 * curveVal;
        const rad = ((twistDeg * curveVal) * Math.PI) / 180;

        copyToFx();
        srcCtx.clearRect(0, 0, w, h);

        const drawTransformed = (
          alpha: number,
          sMul: number,
          ox: number,
          oy: number,
          rotOff: number
        ) => {
          srcCtx.save();
          srcCtx.globalAlpha = alpha;
          srcCtx.translate(w / 2 + ox, h / 2 + oy);
          srcCtx.rotate(rotOff);
          srcCtx.scale(sMul, sMul);
          srcCtx.translate(-w / 2, -h / 2);
          if (mirrorEdges) {
            for (let row = -1; row <= 1; row++) {
              for (let col = -1; col <= 1; col++) {
                const flipX = Math.abs(col) % 2 === 1;
                const flipY = Math.abs(row) % 2 === 1;
                srcCtx.save();
                srcCtx.translate(col * w + (flipX ? w : 0), row * h + (flipY ? h : 0));
                srcCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
                srcCtx.drawImage(fxCanvas, 0, 0, w, h);
                srcCtx.restore();
              }
            }
          } else {
            srcCtx.drawImage(fxCanvas, 0, 0, w, h);
          }
          srcCtx.restore();
        };

        drawTransformed(1, sc, dx, dy, rad);

        const velMag = Math.min(2.5, Math.abs(velocity) * 0.38) * blurAmt;
        if (velMag > 0.04) {
          const taps = isPlaying ? 2 : 4;
          const vDir = velocity >= 0 ? 1 : -1;
          for (let s = 1; s <= taps; s++) {
            const frac = (s / taps) * velMag * 0.14 * vDir;
            const tSc = Math.max(0.25, sc - (zoomPct / 100) * frac);
            const tDx = dx - (shiftXPct / 100) * w * 0.45 * frac;
            const tDy = dy - (shiftYPct / 100) * h * 0.45 * frac;
            const tRad = rad - ((twistDeg * frac) * Math.PI) / 180;
            drawTransformed(0.22 * (1 - (s - 1) / (taps + 1)), tSc, tDx, tDy, tRad);
          }
        }
        break;
      }
      case 'echoTrail': {
        const decay = Math.max(0.1, Math.min(0.95, p('decay') / 100));
        const echoes = Math.max(1, Math.min(6, Math.round(p('echoes') || 3)));
        const echoKey = `echo:${layer.id}`;
        const prev = mediaCache?.prevFrames.get(echoKey);
        if (prev && prev.canvas.width === w && prev.canvas.height === h) {
          copyToFx();
          srcCtx.save();
          for (let e = 1; e <= echoes; e++) {
            srcCtx.globalAlpha = Math.pow(decay, e) * 0.45;
            srcCtx.drawImage(prev.canvas, -e * 4 * scaleFactor, 0);
          }
          srcCtx.globalAlpha = 1;
          srcCtx.drawImage(fxCanvas, 0, 0);
          srcCtx.restore();
        }
        if (mediaCache) {
          let entry = prev;
          if (!entry) {
            const ec = document.createElement('canvas');
            ec.width = w;
            ec.height = h;
            entry = { canvas: ec, srcTime: time };
            mediaCache.prevFrames.set(echoKey, entry);
          } else if (entry.canvas.width !== w || entry.canvas.height !== h) {
            entry.canvas.width = w;
            entry.canvas.height = h;
          }
          const eCtx = entry.canvas.getContext('2d');
          if (eCtx) {
            eCtx.clearRect(0, 0, w, h);
            eCtx.drawImage(srcCanvas, 0, 0);
            entry.srcTime = time;
          }
        }
        break;
      }
      case 'mirror': {
        const axis = Math.round(p('axis'));
        copyToFx();
        srcCtx.save();
        if (axis === 0 || axis === 2) {
          srcCtx.save();
          srcCtx.beginPath();
          srcCtx.rect(w / 2, 0, w / 2, h);
          srcCtx.clip();
          srcCtx.clearRect(w / 2, 0, w / 2, h);
          srcCtx.translate(w, 0);
          srcCtx.scale(-1, 1);
          srcCtx.drawImage(fxCanvas, 0, 0);
          srcCtx.restore();
        }
        if (axis === 1 || axis === 2) {
          fxCtx.clearRect(0, 0, w, h);
          fxCtx.drawImage(srcCanvas, 0, 0);
          srcCtx.save();
          srcCtx.beginPath();
          srcCtx.rect(0, h / 2, w, h / 2);
          srcCtx.clip();
          srcCtx.clearRect(0, h / 2, w, h / 2);
          srcCtx.translate(0, h);
          srcCtx.scale(1, -1);
          srcCtx.drawImage(fxCanvas, 0, 0);
          srcCtx.restore();
        }
        srcCtx.restore();
        break;
      }
      case 'glitch': {
        const amt = p('intensity') / 100;
        const slices = Math.max(2, Math.round(p('slices')));
        copyToFx();
        srcCtx.clearRect(0, 0, w, h);
        const sliceH = Math.max(2, h / slices);
        for (let i = 0; i < slices; i++) {
          const sy = i * sliceH;
          const jitter = Math.sin(i * 17.3 + time * 41) * amt * 28 * scaleFactor;
          srcCtx.drawImage(fxCanvas, 0, sy, w, sliceH, jitter, sy, w, sliceH);
        }
        break;
      }
      case 'waveWarp': {
        const waveType = Math.round(p('waveType'));
        const wh = p('height') * scaleFactor;
        const ww = Math.max(8, p('width') * scaleFactor);
        const speed = fx.params.speed !== undefined ? p('speed') : 3;
        const phaseBase = (p('phase') * Math.PI) / 180 + time * speed;
        copyToFx();
        srcCtx.clearRect(0, 0, w, h);
        const stripH = isPlaying ? 5 : 3;
        const invW = (Math.PI * 2) / ww;
        const noiseBandH = Math.max(4, ww * 0.18);
        const tTick = Math.floor(time * (Math.abs(speed) + 4));
        for (let y = 0; y < h; y += stripH) {
          const arg = y * invW + phaseBase;
          let waveVal = 0;
          if (waveType === 1) {
            waveVal = Math.sin(arg) >= 0 ? 1 : -1;
          } else if (waveType === 2) {
            const band = Math.floor(y / noiseBandH);
            const h1 = Math.sin(band * 12.9898 + tTick * 78.233) * 43758.5453;
            const n = (h1 - Math.floor(h1)) * 2 - 1;
            waveVal = n * 0.85 + Math.sin(arg * 1.7) * 0.25;
          } else if (waveType === 3) {
            waveVal = (2 / Math.PI) * Math.asin(Math.sin(arg));
          } else {
            waveVal = Math.sin(arg);
          }
          srcCtx.drawImage(fxCanvas, 0, y, w, stripH, waveVal * wh, y, w, stripH);
        }
        break;
      }
      case 'vhs': {
        const scan = p('scanlines') / 100;
        const bleed = p('bleed') / 100;
        if (bleed > 0.05) {
          copyToFx();
          srcCtx.save();
          srcCtx.globalAlpha = 0.35 * bleed;
          srcCtx.globalCompositeOperation = 'screen';
          srcCtx.drawImage(fxCanvas, 4 * scaleFactor, 0);
          srcCtx.restore();
        }
        if (scan > 0.05) {
          const pat = sharedPool.getScanlinePattern(srcCtx, 0.32 * scan);
          if (pat) {
            srcCtx.save();
            srcCtx.fillStyle = pat;
            srcCtx.fillRect(0, 0, w, h);
            srcCtx.restore();
          }
        }
        break;
      }
      case 'tvDamage':
      case 'sFilmDamage': {
        const isFilm = fx.type === 'sFilmDamage';
        const ff = isFilm ? 0 : Math.max(0, p('fastForward') / 100);
        const jitter = isFilm ? Math.max(0, p('shake') / 100) : Math.max(0, p('vcrJitter') / 100);
        const scan = isFilm ? 0 : Math.max(0, p('scanlines') / 100);
        const snow = isFilm ? Math.max(0, p('dust') / 100) : Math.max(0, p('staticNoise') / 100);
        copyToFx();
        srcCtx.clearRect(0, 0, w, h);

        if (isFilm) {
          const shakeY = Math.sin(time * 38) * jitter * 8 * scaleFactor;
          const shakeX = Math.cos(time * 29) * jitter * 5 * scaleFactor;
          const sepiaPct = Math.round(p('sepia') || 0);
          srcCtx.save();
          srcCtx.filter = `sepia(${sepiaPct}%) contrast(108%)`;
          srcCtx.drawImage(fxCanvas, shakeX, shakeY);
          srcCtx.restore();

          const scratchAmt = Math.max(0, p('scratches') / 100);
          if (scratchAmt > 0.04) {
            srcCtx.save();
            const count = Math.round(3 + scratchAmt * 10);
            let rng = ((Math.floor(time * 18) + 11) * 1664525 + 1013904223) >>> 0;
            srcCtx.strokeStyle = `rgba(255,248,230,${0.25 + scratchAmt * 0.35})`;
            srcCtx.lineWidth = Math.max(1, 1.2 * scaleFactor);
            for (let i = 0; i < count; i++) {
              rng = (rng * 1664525 + 1013904223) >>> 0;
              const sx = (rng / 4294967296) * w;
              srcCtx.beginPath();
              srcCtx.moveTo(sx, 0);
              srcCtx.lineTo(sx + ((rng % 9) - 4) * scaleFactor, h);
              srcCtx.stroke();
            }
            srcCtx.restore();
          }
          const grainAmt = Math.max(0, p('grain') / 100);
          if (grainAmt > 0.04) {
            srcCtx.save();
            srcCtx.fillStyle = `rgba(255,255,255,${0.08 * grainAmt})`;
            for (let i = 0; i < Math.round(snow * 35 + 12); i++) {
              const rx = ((Math.sin(i * 91.7 + time * 53) * 43758.5453) % 1 + 1) % 1 * w;
              const ry = ((Math.cos(i * 47.3 + time * 41) * 23421.631) % 1 + 1) % 1 * h;
              srcCtx.fillRect(rx, ry, 2 * scaleFactor, 2 * scaleFactor);
            }
            srcCtx.restore();
          }
          break;
        }

        // Rolling VCR fast-forward tracking bar + horizontal sync strips
        const rollBandY = ((time * 1.45) % 1) * h;
        const bandH = h * (0.1 + ff * 0.14);
        const stripH = isPlaying ? 6 : 4;
        for (let y = 0; y < h; y += stripH) {
          const inBand = Math.abs(y - rollBandY) < bandH || Math.abs(y - (rollBandY - h)) < bandH;
          const wave = Math.sin(y * 0.09 + time * 32) * jitter * 14 * scaleFactor;
          const ffWarp = inBand ? Math.sin(y * 0.35 + time * 68) * ff * 28 * scaleFactor : 0;
          srcCtx.drawImage(fxCanvas, 0, y, w, stripH, wave + ffWarp, y, w, stripH);
        }

        // RGB color bleed on VCR rewind
        if (ff > 0.05 || jitter > 0.05) {
          srcCtx.save();
          srcCtx.globalAlpha = Math.min(0.45, 0.25 * (ff + jitter));
          srcCtx.globalCompositeOperation = 'screen';
          srcCtx.drawImage(fxCanvas, (4 + ff * 8) * scaleFactor, 0);
          srcCtx.restore();
        }

        // Static tape snow bursts around tracking bar
        if (snow > 0.04) {
          srcCtx.save();
          const burstCount = Math.round(18 + snow * 42);
          let rng = ((Math.floor(time * 48) + 7) * 1664525 + 1013904223) >>> 0;
          for (let i = 0; i < burstCount; i++) {
            rng = (rng * 1664525 + 1013904223) >>> 0;
            const rx = (rng / 4294967296) * w;
            rng = (rng * 1664525 + 1013904223) >>> 0;
            const nearRoll = i % 2 === 0;
            const ry = nearRoll
              ? (rollBandY + ((rng / 4294967296) - 0.5) * bandH * 1.4 + h) % h
              : (rng / 4294967296) * h;
            const sw = (8 + (rng % 44)) * scaleFactor;
            srcCtx.fillStyle = `rgba(255,255,255,${0.25 + snow * 0.55})`;
            srcCtx.fillRect(rx, ry, sw, Math.max(1.5, 2 * scaleFactor));
          }
          srcCtx.restore();
        }

        if (scan > 0.04) {
          const pat = sharedPool.getScanlinePattern(srcCtx, 0.38 * scan);
          if (pat) {
            srcCtx.save();
            srcCtx.fillStyle = pat;
            srcCtx.fillRect(0, 0, w, h);
            srcCtx.restore();
          }
        }
        break;
      }
      default: {
        // Batch consecutive pure point-pixel effects into a single getImageData -> putImageData pass
        if (isPointPixelEffect(fx.type)) {
          const img = srcCtx.getImageData(0, 0, w, h);
          const d = img.data;
          const len = d.length;
          const lut = sharedPool.getLut();

          let lastFx = fx;
          let endIdx = fxIdx;
          while (endIdx < enabledFx.length && isPointPixelEffect(enabledFx[endIdx].type)) {
            const curFx = enabledFx[endIdx];
            const cp = (k: string) => resolveEffectParam(layer, curFx, k, time);

            if (curFx.type === 'exposure') {
              const mul = Math.pow(2, cp('ev'));
              const invGamma = 1 / Math.max(0.1, cp('gamma'));
              for (let v = 0; v < 256; v++) {
                lut[v] = Math.min(255, Math.pow((v / 255) * mul, invGamma) * 255) | 0;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'vibrance') {
              const amt = cp('amount') / 100;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const r = d[i];
                const g = d[i + 1];
                const b = d[i + 2];
                const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
                const avg = (r + g + b) / 3;
                const vib = amt * (1 - (maxC - avg) / 128);
                d[i] = Math.max(0, Math.min(255, r + (r - avg) * vib));
                d[i + 1] = Math.max(0, Math.min(255, g + (g - avg) * vib));
                d[i + 2] = Math.max(0, Math.min(255, b + (b - avg) * vib));
              }
            } else if (curFx.type === 'invert') {
              const origMix = Math.max(0, Math.min(1, cp('blend') / 100));
              const invMix = 1 - origMix;
              for (let v = 0; v < 256; v++) {
                lut[v] = (v * origMix + (255 - v) * invMix) | 0;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'threshold') {
              const lvl = cp('level');
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                const out = lum >= lvl ? 255 : 0;
                d[i] = out;
                d[i + 1] = out;
                d[i + 2] = out;
              }
            } else if (curFx.type === 'solarize') {
              const th = cp('threshold');
              for (let v = 0; v < 256; v++) {
                lut[v] = v > th ? Math.max(0, 255 - v) : v;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'tritone') {
              const mix = Math.max(0, Math.min(1, cp('blend') / 100));
              const hRad = (cp('hue') * Math.PI) / 180;
              const mr = Math.round(128 + Math.cos(hRad) * 95);
              const mg = Math.round(128 + Math.cos(hRad - 2.094) * 95);
              const mb = Math.round(128 + Math.cos(hRad + 2.094) * 95);
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
                let tr: number, tg: number, tb: number;
                if (lum < 0.5) {
                  const t = lum * 2;
                  tr = 12 + (mr - 12) * t;
                  tg = 14 + (mg - 14) * t;
                  tb = 22 + (mb - 22) * t;
                } else {
                  const t = (lum - 0.5) * 2;
                  tr = mr + (248 - mr) * t;
                  tg = mg + (248 - mg) * t;
                  tb = mb + (248 - mb) * t;
                }
                d[i] = d[i] + (tr - d[i]) * mix;
                d[i + 1] = d[i + 1] + (tg - d[i + 1]) * mix;
                d[i + 2] = d[i + 2] + (tb - d[i + 2]) * mix;
              }
            } else if (curFx.type === 'temperature') {
              const warm = cp('warmth') * 0.9;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = Math.max(0, Math.min(255, d[i] + warm));
                d[i + 2] = Math.max(0, Math.min(255, d[i + 2] - warm));
              }
            } else if (curFx.type === 'tint') {
              const t = cp('tint') * 0.8;
              const tHalf = t * 0.5;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i + 1] = Math.max(0, Math.min(255, d[i + 1] - t));
                d[i] = Math.max(0, Math.min(255, d[i] + tHalf));
                d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + tHalf));
              }
            } else if (curFx.type === 'colorBalance') {
              const dr = cp('red') * 0.8;
              const dg = cp('green') * 0.8;
              const db = cp('blue') * 0.8;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = Math.max(0, Math.min(255, d[i] + dr));
                d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + dg));
                d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + db));
              }
            } else if (curFx.type === 'curves') {
              const sh = cp('shadows');
              const mid = cp('midtones');
              const hi = cp('highlights');
              for (let v = 0; v < 256; v++) {
                const norm = v / 255;
                const adj = sh * (1 - norm) * (1 - norm) + mid * 2 * norm * (1 - norm) + hi * norm * norm;
                lut[v] = Math.max(0, Math.min(255, v + adj * 1.4)) | 0;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'levels') {
              const inB = cp('inBlack');
              const inW = Math.max(inB + 1, cp('inWhite'));
              const invG = 1 / Math.max(0.1, cp('gamma'));
              const span = inW - inB;
              for (let v = 0; v < 256; v++) {
                const n = Math.max(0, Math.min(1, (v - inB) / span));
                lut[v] = (Math.pow(n, invG) * 255) | 0;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'filmGrain' || curFx.type === 'noise') {
              const amt = cp('amount') * 0.9;
              let rng = ((Math.floor(time * 60) + 1) * 1664525 + 1013904223) >>> 0;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                rng = (rng * 1664525 + 1013904223) >>> 0;
                const delta = (rng / 4294967296 - 0.5) * amt;
                d[i] = Math.max(0, Math.min(255, d[i] + delta));
                d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + delta));
                d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + delta));
              }
            } else if (curFx.type === 'posterize') {
              const levels = Math.max(2, Math.round(cp('levels')));
              const step = 255 / (levels - 1);
              for (let v = 0; v < 256; v++) {
                lut[v] = (Math.round(v / step) * step) | 0;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'retroFilm') {
              const fade = cp('fade') * 0.45;
              const sepia = cp('sepia') / 100;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const r = d[i];
                const g = d[i + 1];
                const b = d[i + 2];
                const sr = Math.min(255, r * 0.393 + g * 0.769 + b * 0.189);
                const sg = Math.min(255, r * 0.349 + g * 0.686 + b * 0.168);
                const sb = Math.min(255, r * 0.272 + g * 0.534 + b * 0.131);
                d[i] = Math.min(255, r + (sr - r) * sepia + fade);
                d[i + 1] = Math.min(255, g + (sg - g) * sepia + fade * 0.9);
                d[i + 2] = Math.min(255, b + (sb - b) * sepia + fade * 0.7);
              }
            } else if (curFx.type === 'memory') {
              const amt = Math.max(0, Math.min(1, cp('intensity') / 100));
              const warmth = Math.max(0, Math.min(1, cp('warmth') / 100)) * amt;
              const fadeLift = Math.max(0, Math.min(1, cp('fade') / 100)) * 34 * amt;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const r = d[i];
                const g = d[i + 1];
                const b = d[i + 2];
                const luma = 0.299 * r + 0.587 * g + 0.114 * b;
                const softR = r * (1 - 0.18 * amt) + luma * (0.18 * amt) + 18 * warmth;
                const softG = g * (1 - 0.16 * amt) + luma * (0.16 * amt) + 8 * warmth;
                const softB = b * (1 - 0.22 * amt) + luma * (0.22 * amt) - 10 * warmth;
                d[i] = Math.max(0, Math.min(255, softR + fadeLift));
                d[i + 1] = Math.max(0, Math.min(255, softG + fadeLift * 0.94));
                d[i + 2] = Math.max(0, Math.min(255, softB + fadeLift * 1.04));
              }
            } else if (curFx.type === 'sInvert') {
              const invLum = Math.max(0, Math.min(1, cp('invertLuma') / 100));
              const invChr = Math.max(0, Math.min(1, cp('invertChroma') / 100));
              const mix = Math.max(0, Math.min(1, cp('mix') / 100));
              const scaleC = 1 - 2 * invChr;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const r = d[i];
                const g = d[i + 1];
                const b = d[i + 2];
                const lum = 0.299 * r + 0.587 * g + 0.114 * b;
                const targetLum = lum + (255 - 2 * lum) * invLum;
                const nr = targetLum + (r - lum) * scaleC;
                const ng = targetLum + (g - lum) * scaleC;
                const nb = targetLum + (b - lum) * scaleC;
                d[i] = Math.max(0, Math.min(255, r + (nr - r) * mix));
                d[i + 1] = Math.max(0, Math.min(255, g + (ng - g) * mix));
                d[i + 2] = Math.max(0, Math.min(255, b + (nb - b) * mix));
              }
            } else if (curFx.type === 'sFlicker') {
              const amp = (cp('amplitude') / 100) * 0.48;
              const freq = cp('frequency') || 14;
              const bias = cp('bias') * 1.1;
              const wave = Math.sin(time * freq * Math.PI * 2) * 0.65 + Math.cos(time * freq * 3.7) * 0.35;
              const mul = Math.max(0.1, 1 + wave * amp);
              for (let v = 0; v < 256; v++) {
                lut[v] = Math.max(0, Math.min(255, v * mul + bias)) | 0;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'sMathOps') {
              const mode = Math.round(cp('mode'));
              const sc = cp('scale') || 1.25;
              const off = cp('offset') * 1.2;
              for (let v = 0; v < 256; v++) {
                let out = v;
                if (mode === 1) {
                  const n = Math.min(1, (v * sc) / 255);
                  out = (1 - (1 - n) * (1 - n)) * 255 + off;
                } else if (mode === 2) {
                  const n = v / 255;
                  out = n * n * sc * 255 + off;
                } else if (mode === 3) {
                  out = (v > 128 ? 255 - v : v) * sc + off;
                } else {
                  out = v * sc + off;
                }
                lut[v] = Math.max(0, Math.min(255, out)) | 0;
              }
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                d[i] = lut[d[i]];
                d[i + 1] = lut[d[i + 1]];
                d[i + 2] = lut[d[i + 2]];
              }
            } else if (curFx.type === 'sHotspots') {
              const gate = cp('threshold') * 2.55;
              const soft = Math.max(4, cp('softness') * 2.55);
              const boost = Math.max(0, cp('boost') / 100);
              const boostScale = 0.7 + boost * 1.4;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                const k = Math.max(0, Math.min(1, (lum - gate + soft * 0.5) / soft));
                const mul = k * boostScale;
                d[i] = Math.max(0, Math.min(255, d[i] * mul));
                d[i + 1] = Math.max(0, Math.min(255, d[i + 1] * mul));
                d[i + 2] = Math.max(0, Math.min(255, d[i + 2] * mul));
              }
            } else if (curFx.type === 'colorKey') {
              const targetHue = ((cp('targetHue') % 360) + 360) % 360;
              const tol = Math.max(3, (cp('tolerance') / 100) * 90);
              const feath = Math.max(1, (cp('feather') / 100) * 45);
              const despill = Math.max(0, Math.min(1, cp('despill') / 100));
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const r = d[i] / 255;
                const g = d[i + 1] / 255;
                const b = d[i + 2] / 255;
                const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
                const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
                const delta = max - min;
                const sat = max === 0 ? 0 : delta / max;
                let hue = 0;
                if (delta > 1e-4) {
                  if (max === r) hue = ((g - b) / delta) % 6;
                  else if (max === g) hue = (b - r) / delta + 2;
                  else hue = (r - g) / delta + 4;
                  hue = (hue * 60 + 360) % 360;
                }
                const dist = Math.min(Math.abs(hue - targetHue), 360 - Math.abs(hue - targetHue));
                if (sat > 0.15 && max > 0.12 && dist < tol + feath) {
                  const t = dist <= tol ? 0 : (dist - tol) / feath;
                  d[i + 3] = Math.round(d[i + 3] * t);
                  if (despill > 0.05 && t > 0) {
                    const luma = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
                    const dk = despill * (1 - t);
                    d[i] = d[i] + (luma - d[i]) * dk;
                    d[i + 1] = d[i + 1] + (luma - d[i + 1]) * dk;
                    d[i + 2] = d[i + 2] + (luma - d[i + 2]) * dk;
                  }
                }
              }
            } else if (curFx.type === 'ccToner') {
              const [hr, hg, hb] = hslToRgb(cp('highlightsHue'), 0.85, 0.82);
              const [mr, mg, mb] = hslToRgb(cp('midtonesHue'), 0.78, 0.5);
              const [sr, sg, sb] = hslToRgb(cp('shadowsHue'), 0.82, 0.18);
              const mix = Math.max(0, Math.min(1, cp('blend') / 100));
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
                let tr: number, tg: number, tb: number;
                if (lum < 0.5) {
                  const u = lum * 2;
                  tr = sr + (mr - sr) * u;
                  tg = sg + (mg - sg) * u;
                  tb = sb + (mb - sb) * u;
                } else {
                  const u = (lum - 0.5) * 2;
                  tr = mr + (hr - mr) * u;
                  tg = mg + (hg - mg) * u;
                  tb = mb + (hb - mb) * u;
                }
                d[i] = d[i] + (tr - d[i]) * mix;
                d[i + 1] = d[i + 1] + (tg - d[i + 1]) * mix;
                d[i + 2] = d[i + 2] + (tb - d[i + 2]) * mix;
              }
            } else if (curFx.type === 'magicBulletLooks' || curFx.type === 'colorLut') {
              const isLook = curFx.type === 'magicBulletLooks';
              const mode = Math.round(isLook ? cp('look') : cp('lut'));
              const mix = Math.max(0, Math.min(1, cp('intensity') / 100));
              const contrastK = isLook ? 1 + (cp('contrast') || 0) / 100 : 1.08;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                const r = d[i];
                const g = d[i + 1];
                const b = d[i + 2];
                const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
                let nr = (r - 128) * contrastK + 128;
                let ng = (g - 128) * contrastK + 128;
                let nb = (b - 128) * contrastK + 128;
                if (mode === 0) {
                  nr += lum * 28 - (1 - lum) * 18;
                  ng += lum * 6;
                  nb += (1 - lum) * 32 - lum * 18;
                } else if (mode === 1) {
                  nr = nr * 1.06 + 8;
                  ng = ng * 1.02 + 2;
                  nb = nb * 0.94 + (1 - lum) * 14;
                } else if (mode === 2) {
                  if (isLook) {
                    const avg = (nr + ng + nb) / 3;
                    nr = avg + (nr - avg) * 1.32;
                    ng = avg + (ng - avg) * 1.32;
                    nb = avg + (nb - avg) * 1.35 + 6;
                  } else {
                    const bleach = lum * 255;
                    nr = nr * 0.55 + bleach * 0.45;
                    ng = ng * 0.55 + bleach * 0.45;
                    nb = nb * 0.55 + bleach * 0.45;
                  }
                } else if (mode === 3) {
                  if (isLook) {
                    const bw = Math.max(0, Math.min(255, (lum * 255 - 128) * 1.35 + 128));
                    nr = bw;
                    ng = bw;
                    nb = bw + 4;
                  } else {
                    const avg = (nr + ng + nb) / 3;
                    nr = avg + (nr - avg) * 1.42;
                    ng = avg + (ng - avg) * 1.38;
                    nb = avg + (nb - avg) * 1.45;
                  }
                } else if (mode === 4) {
                  if (isLook) {
                    nr = nr * 0.96 + 22;
                    ng = ng * 0.94 + 14;
                    nb = nb * 0.84 + 4;
                  } else {
                    nr *= 0.78;
                    ng *= 0.9;
                    nb = nb * 1.18 + 20;
                  }
                } else {
                  nr += (1 - lum) * 24 + lum * 12;
                  ng *= 0.92;
                  nb += 32;
                }
                d[i] = Math.max(0, Math.min(255, r + (nr - r) * mix));
                d[i + 1] = Math.max(0, Math.min(255, g + (ng - g) * mix));
                d[i + 2] = Math.max(0, Math.min(255, b + (nb - b) * mix));
              }
            } else {
              // basicColorCorrection | colorGrading | advancedColor | colorAdjust
              const isBasic = curFx.type === 'basicColorCorrection';
              const isGrading = curFx.type === 'colorGrading';
              const isAdv = curFx.type === 'advancedColor';
              const hi = isBasic ? cp('highlights') : isGrading ? cp('gain') * 1.4 : 0;
              const sh = isBasic ? cp('shadows') : isGrading ? cp('lift') * 1.4 : 0;
              const whites = isBasic ? cp('whites') : isGrading ? cp('gamma') : 0;
              const blacks = isBasic ? cp('blacks') : 0;
              const satMul = isAdv ? 1 + cp('satBoost') / 100 : curFx.type === 'colorAdjust' ? 1 + cp('saturation') / 100 : 1;
              const lumaShift = isAdv ? cp('lumaBoost') * 0.9 : curFx.type === 'colorAdjust' ? (Math.pow(2, cp('exposure')) - 1) * 90 : 0;
              const warmth = curFx.type === 'colorAdjust' ? cp('warmth') * 0.7 : 0;
              const tintRgb = isGrading && cp('tintAmt') > 1 ? hslToRgb(cp('hueTint'), 0.65, 0.5) : null;
              const tintK = isGrading ? Math.max(0, Math.min(0.45, ((cp('tintAmt') || 0) / 100) * 0.45)) : 0;
              const clarityK = isAdv ? 1 + (cp('clarity') / 100) * 0.35 : 1;
              for (let i = 0; i < len; i += 4) {
                if (d[i + 3] === 0) continue;
                let r = d[i];
                let g = d[i + 1];
                let b = d[i + 2];
                const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
                const toneAdj =
                  sh * (1 - lum) * (1 - lum) +
                  whites * 2 * lum * (1 - lum) +
                  hi * lum * lum +
                  blacks * Math.max(0, 0.35 - lum);
                r += toneAdj + lumaShift + warmth;
                g += toneAdj + lumaShift;
                b += toneAdj + lumaShift - warmth;
                if (satMul !== 1) {
                  const avg = (r + g + b) / 3;
                  r = avg + (r - avg) * satMul;
                  g = avg + (g - avg) * satMul;
                  b = avg + (b - avg) * satMul;
                }
                if (clarityK !== 1) {
                  r = (r - 128) * clarityK + 128;
                  g = (g - 128) * clarityK + 128;
                  b = (b - 128) * clarityK + 128;
                }
                if (tintRgb && tintK > 0) {
                  r += (tintRgb[0] - r) * tintK;
                  g += (tintRgb[1] - g) * tintK;
                  b += (tintRgb[2] - b) * tintK;
                }
                d[i] = Math.max(0, Math.min(255, r));
                d[i + 1] = Math.max(0, Math.min(255, g));
                d[i + 2] = Math.max(0, Math.min(255, b));
              }
            }

            lastFx = curFx;
            endIdx++;
            if (effectRequiresFlushAfterPointPass(curFx.type)) {
              break;
            }
          }

          fxIdx = endIdx - 1;
          srcCtx.putImageData(img, 0, 0);

          if (lastFx.type === 'magicBulletLooks') {
            const vigParam = resolveEffectParam(layer, lastFx, 'vignette', time);
            if (vigParam > 2) {
              const vig = Math.max(0, Math.min(1, vigParam / 100));
              const cx = w * 0.5;
              const cy = h * 0.5;
              const maxR = Math.hypot(cx, cy);
              srcCtx.save();
              srcCtx.globalCompositeOperation = 'source-atop';
              const g = srcCtx.createRadialGradient(cx, cy, maxR * 0.42, cx, cy, maxR);
              g.addColorStop(0, 'rgba(0,0,0,0)');
              g.addColorStop(1, `rgba(0,0,0,${(0.68 * vig).toFixed(2)})`);
              srcCtx.fillStyle = g;
              srcCtx.fillRect(0, 0, w, h);
              srcCtx.restore();
            }
          } else if (lastFx.type === 'memory') {
            const mp = (k: string) => resolveEffectParam(layer, lastFx, k, time);
            const amt = Math.max(0, Math.min(1, mp('intensity') / 100));
            const dreamGlow = Math.max(0, Math.min(1, mp('dreamGlow') / 100)) * amt;
            const echoTrail = Math.max(0, Math.min(1, mp('echoTrail') / 100)) * amt;
            const vigAmt = Math.max(0, Math.min(1, mp('vignette') / 100)) * amt;

            if (echoTrail > 0.03 && mediaCache) {
              const ringKey = `memory:${layer.id}:${lastFx.id}`;
              let ring = mediaCache.frameRings.get(ringKey);
              if (!ring) {
                ring = [];
                mediaCache.frameRings.set(ringKey, ring);
              }
              const ghost = ring.length >= 2 ? ring[Math.max(0, ring.length - 3)] : ring[0];
              if (ghost && ghost.canvas.width === w && ghost.canvas.height === h) {
                srcCtx.save();
                srcCtx.globalCompositeOperation = 'screen';
                srcCtx.globalAlpha = 0.28 * echoTrail;
                srcCtx.translate(w * 0.5, h * 0.5);
                srcCtx.scale(1.028, 1.028);
                srcCtx.translate(-w * 0.5 + 3 * scaleFactor, -h * 0.5);
                srcCtx.drawImage(ghost.canvas, 0, 0);
                srcCtx.restore();
              }
              const last = ring[ring.length - 1];
              if (!last || Math.abs(last.srcTime - time) > 0.015) {
                const snap = document.createElement('canvas');
                snap.width = w;
                snap.height = h;
                const sCtx = snap.getContext('2d');
                if (sCtx) sCtx.drawImage(srcCanvas, 0, 0);
                ring.push({ canvas: snap, srcTime: time });
                while (ring.length > 6) ring.shift();
              }
            }

            if (dreamGlow > 0.03) {
              copyToFx();
              srcCtx.save();
              srcCtx.globalCompositeOperation = 'screen';
              srcCtx.globalAlpha = Math.min(0.75, 0.55 * dreamGlow);
              srcCtx.filter = `blur(${(14 * scaleFactor + 8 * dreamGlow).toFixed(1)}px) sepia(30%) saturate(135%) brightness(126%)`;
              srcCtx.drawImage(fxCanvas, 0, 0);
              srcCtx.restore();
            }

            if (vigAmt > 0.03) {
              const cx = w * 0.5;
              const cy = h * 0.5;
              const maxR = Math.hypot(cx, cy);
              srcCtx.save();
              srcCtx.globalCompositeOperation = 'source-atop';
              const g = srcCtx.createRadialGradient(cx, cy, maxR * 0.38, cx, cy, maxR);
              g.addColorStop(0, 'rgba(255,244,226,0)');
              g.addColorStop(1, `rgba(18,12,8,${0.62 * vigAmt})`);
              srcCtx.fillStyle = g;
              srcCtx.fillRect(0, 0, w, h);
              srcCtx.restore();
            }
          }
          break;
        }

        // Spatial / convolution / neighbor ImageData effects using pooled scratch buffers & LUTs
        const img = srcCtx.getImageData(0, 0, w, h);
        const d = img.data;
        const lut = sharedPool.getLut();

        if (fx.type === 'chromaticAberration' || fx.type === 'rgbSplit') {
          const shiftX = Math.round(
            (fx.type === 'chromaticAberration' ? p('shift') : p('offsetX')) * scaleFactor
          );
          const shiftY = Math.round((fx.type === 'rgbSplit' ? p('offsetY') : 0) * scaleFactor);
          const copy = sharedPool.getPixelCopy(d);
          for (let y = 0; y < h; y++) {
            const ry = Math.max(0, Math.min(h - 1, y + shiftY)) * w;
            const by = Math.max(0, Math.min(h - 1, y - shiftY)) * w;
            const rowOff = y * w;
            for (let x = 0; x < w; x++) {
              const idx = (rowOff + x) * 4;
              const rx = Math.max(0, Math.min(w - 1, x + shiftX));
              const bx = Math.max(0, Math.min(w - 1, x - shiftX));
              d[idx] = copy[(ry + rx) * 4];
              d[idx + 2] = copy[(by + bx) * 4 + 2];
            }
          }
        } else if (fx.type === 'cartoon') {
          const levels = Math.max(2, Math.round(p('levels')));
          const step = 255 / (levels - 1);
          for (let v = 0; v < 256; v++) {
            lut[v] = (Math.round(v / step) * step) | 0;
          }
          const edgeStrength = p('edge') / 100;
          const copy = edgeStrength > 0.05 ? sharedPool.getPixelCopy(d) : null;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4;
              if (d[i + 3] === 0) continue;
              let r = lut[d[i]];
              let g = lut[d[i + 1]];
              let b = lut[d[i + 2]];
              if (copy && x < w - 1 && y < h - 1) {
                const rightIdx = i + 4;
                const downIdx = i + w * 4;
                const diff =
                  Math.abs(copy[i] - copy[rightIdx]) +
                  Math.abs(copy[i] - copy[downIdx]) +
                  Math.abs(copy[i + 1] - copy[rightIdx + 1]) +
                  Math.abs(copy[i + 1] - copy[downIdx + 1]);
                if (diff > 110 - edgeStrength * 65) {
                  const ink = 1 - edgeStrength * 0.85;
                  r = (r * ink) | 0;
                  g = (g * ink) | 0;
                  b = (b * ink) | 0;
                }
              }
              d[i] = r;
              d[i + 1] = g;
              d[i + 2] = b;
            }
          }
        } else if (fx.type === 'findEdges' || fx.type === 'sEdgeColorize') {
          const isEdgeColor = fx.type === 'sEdgeColorize';
          const strength = ((isEdgeColor ? p('edgeStrength') : p('strength')) || 110) / 100;
          const floor = (p('threshold') || 14) * 2.55;
          const inv = !isEdgeColor && Math.round(p('invert') || 0) === 1;
          const mix = isEdgeColor ? 1 : Math.max(0, Math.min(1, p('blend') / 100));
          const [er, eg, eb] = isEdgeColor ? hslToRgb(p('hue') || 30, 0.95, 0.56) : [255, 255, 255];
          const bgKeep = isEdgeColor ? 1 - Math.max(0, Math.min(1, (p('bgDim') || 65) / 100)) : 1;
          const copy = sharedPool.getPixelCopy(d);
          const stride = w * 4;
          for (let y = 1; y < h - 1; y++) {
            const row = y * w;
            for (let x = 1; x < w - 1; x++) {
              const idx = (row + x) * 4;
              if (copy[idx + 3] === 0) continue;
              const o1 = idx - stride - 4;
              const o2 = idx - stride;
              const o3 = idx - stride + 4;
              const o4 = idx - 4;
              const o5 = idx + 4;
              const o6 = idx + stride - 4;
              const o7 = idx + stride;
              const o8 = idx + stride + 4;
              const tl = 0.299 * copy[o1] + 0.587 * copy[o1 + 1] + 0.114 * copy[o1 + 2];
              const tc = 0.299 * copy[o2] + 0.587 * copy[o2 + 1] + 0.114 * copy[o2 + 2];
              const tr = 0.299 * copy[o3] + 0.587 * copy[o3 + 1] + 0.114 * copy[o3 + 2];
              const ml = 0.299 * copy[o4] + 0.587 * copy[o4 + 1] + 0.114 * copy[o4 + 2];
              const mr = 0.299 * copy[o5] + 0.587 * copy[o5 + 1] + 0.114 * copy[o5 + 2];
              const bl = 0.299 * copy[o6] + 0.587 * copy[o6 + 1] + 0.114 * copy[o6 + 2];
              const bc = 0.299 * copy[o7] + 0.587 * copy[o7 + 1] + 0.114 * copy[o7 + 2];
              const br = 0.299 * copy[o8] + 0.587 * copy[o8 + 1] + 0.114 * copy[o8 + 2];
              const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
              const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
              let mag = (Math.abs(gx) + Math.abs(gy)) * 0.5 * strength;
              if (mag < floor) mag = 0;
              if (mag > 255) mag = 255;
              if (isEdgeColor) {
                const eNorm = mag / 255;
                d[idx] = Math.min(255, copy[idx] * bgKeep + er * eNorm);
                d[idx + 1] = Math.min(255, copy[idx + 1] * bgKeep + eg * eNorm);
                d[idx + 2] = Math.min(255, copy[idx + 2] * bgKeep + eb * eNorm);
              } else {
                const edgeCol = inv ? mag : 255 - mag;
                d[idx] = copy[idx] + (edgeCol - copy[idx]) * mix;
                d[idx + 1] = copy[idx + 1] + (edgeCol - copy[idx + 1]) * mix;
                d[idx + 2] = copy[idx + 2] + (edgeCol - copy[idx + 2]) * mix;
              }
            }
          }
        } else if (fx.type === 'bumpmap' || fx.type === 'sEmboss' || fx.type === 'sEmbossShiny') {
          const depth = ((fx.type === 'bumpmap' ? p('depth') : p('relief')) || 55) / 100;
          const ang = ((p('angle') || 135) * Math.PI) / 180;
          const gloss = fx.type === 'sEmboss' ? 0 : Math.max(0, Math.min(1, (p('gloss') || 50) / 100));
          const mix = fx.type === 'sEmboss' ? Math.max(0, Math.min(1, (p('mix') || 85) / 100)) : 1;
          const lx = Math.cos(ang);
          const ly = Math.sin(ang);
          const copy = sharedPool.getPixelCopy(d);
          const stride = w * 4;
          const isEmboss = fx.type === 'sEmboss';
          for (let y = 1; y < h - 1; y++) {
            const row = y * w;
            for (let x = 1; x < w - 1; x++) {
              const idx = (row + x) * 4;
              if (copy[idx + 3] === 0) continue;
              const rt = idx + 4;
              const lf = idx - 4;
              const dn = idx + stride;
              const up = idx - stride;
              const gx =
                0.299 * (copy[rt] - copy[lf]) +
                0.587 * (copy[rt + 1] - copy[lf + 1]) +
                0.114 * (copy[rt + 2] - copy[lf + 2]);
              const gy =
                0.299 * (copy[dn] - copy[up]) +
                0.587 * (copy[dn + 1] - copy[up + 1]) +
                0.114 * (copy[dn + 2] - copy[up + 2]);
              const shade = (gx * lx + gy * ly) * depth * 1.8;
              const spec = gloss > 0.05 && shade > 20 ? Math.pow(Math.min(1, shade / 95), 2) * gloss * 140 : 0;
              if (isEmboss) {
                const em = Math.max(0, Math.min(255, 128 + shade));
                d[idx] = copy[idx] + (em - copy[idx]) * mix;
                d[idx + 1] = copy[idx + 1] + (em - copy[idx + 1]) * mix;
                d[idx + 2] = copy[idx + 2] + (em - copy[idx + 2]) * mix;
              } else {
                const nr = Math.max(0, Math.min(255, copy[idx] + shade + spec));
                const ng = Math.max(0, Math.min(255, copy[idx + 1] + shade + spec));
                const nb = Math.max(0, Math.min(255, copy[idx + 2] + shade + spec));
                d[idx] = copy[idx] + (nr - copy[idx]) * mix;
                d[idx + 1] = copy[idx + 1] + (ng - copy[idx + 1]) * mix;
                d[idx + 2] = copy[idx + 2] + (nb - copy[idx + 2]) * mix;
              }
            }
          }
        } else if (fx.type === 'sharpen' || fx.type === 'unsharpMask' || fx.type === 'sharpenedEdges' || fx.type === 'sSharpen') {
          const amt = ((p('amount') || p('strength') || p('sharpen') || 40) / 100) * 2.2;
          const stepRad = fx.type === 'sSharpen' ? Math.max(1, Math.round(p('radius') || 2)) : 1;
          const copy = sharedPool.getPixelCopy(d);
          for (let y = stepRad; y < h - stepRad; y++) {
            const row = y * w;
            for (let x = stepRad; x < w - stepRad; x++) {
              const idx = (row + x) * 4;
              if (copy[idx + 3] === 0) continue;
              const up = idx - stepRad * w * 4;
              const dn = idx + stepRad * w * 4;
              const lf = idx - stepRad * 4;
              const rt = idx + stepRad * 4;
              for (let c = 0; c < 3; c++) {
                const center = copy[idx + c];
                const avg = (copy[up + c] + copy[dn + c] + copy[lf + c] + copy[rt + c]) * 0.25;
                d[idx + c] = Math.max(0, Math.min(255, center + (center - avg) * amt));
              }
            }
          }
        } else if (fx.type === 'channelBlur') {
          const rb = Math.round(p('redBlur') * scaleFactor);
          const gb = Math.round(p('greenBlur') * scaleFactor);
          const bb = Math.round(p('blueBlur') * scaleFactor);
          const repeatEdge = Math.round(p('edgeRepeat')) === 1;
          const copy = sharedPool.getPixelCopy(d);
          const blurCh = (cOff: number, rad: number) => {
            if (rad <= 0) return;
            const stride = Math.max(1, Math.floor(rad / 4));
            const taps = [-3, -2, -1, 0, 1, 2, 3];
            const invTaps = 1 / taps.length;
            for (let y = 0; y < h; y++) {
              const row = y * w;
              for (let x = 0; x < w; x++) {
                let acc = 0;
                for (let t = 0; t < taps.length; t++) {
                  const rx = x + taps[t] * stride;
                  const cx = repeatEdge ? Math.max(0, Math.min(w - 1, rx)) : rx;
                  if (cx >= 0 && cx < w) {
                    acc += copy[(row + cx) * 4 + cOff];
                  }
                }
                d[(row + x) * 4 + cOff] = acc * invTaps;
              }
            }
          };
          blurCh(0, rb);
          blurCh(1, gb);
          blurCh(2, bb);
        } else if (fx.type === 'shiftChannels') {
          const preset = Math.round(p('preset'));
          const off = Math.round(p('offset') * scaleFactor);
          const mix = Math.max(0, Math.min(1, p('mix') / 100));
          const copy = sharedPool.getPixelCopy(d);
          for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
              const idx = (row + x) * 4;
              if (copy[idx + 3] === 0) continue;
              const rx = Math.max(0, Math.min(w - 1, x + off));
              const bx = Math.max(0, Math.min(w - 1, x - off));
              const rSrc = copy[(row + rx) * 4];
              const gSrc = copy[idx + 1];
              const bSrc = copy[(row + bx) * 4 + 2];
              let tr = rSrc;
              let tg = gSrc;
              let tb = bSrc;
              if (preset === 1) {
                tr = gSrc;
                tg = bSrc;
                tb = rSrc;
              } else if (preset === 2) {
                tr = rSrc;
                tg = 0;
                tb = 0;
              } else if (preset === 3) {
                tr = bSrc;
                tg = gSrc;
                tb = rSrc;
              } else if (preset === 4) {
                tr = rSrc;
                tg = gSrc;
                tb = 255 - bSrc;
              } else if (preset === 5) {
                const lum = (0.299 * rSrc + 0.587 * gSrc + 0.114 * bSrc) | 0;
                tr = lum;
                tg = lum;
                tb = lum;
              }
              d[idx] = copy[idx] + (tr - copy[idx]) * mix;
              d[idx + 1] = copy[idx + 1] + (tg - copy[idx + 1]) * mix;
              d[idx + 2] = copy[idx + 2] + (tb - copy[idx + 2]) * mix;
            }
          }
        } else if (
          fx.type === 'radialChromatic' ||
          fx.type === 'sWarpChroma' ||
          fx.type === 'sTimeWarpRGB' ||
          fx.type === 'sDistortRGB'
        ) {
          const copy = sharedPool.getPixelCopy(d);
          const cx = w * 0.5;
          const cy = h * 0.5;
          const maxR = Math.max(1, Math.hypot(cx, cy));
          const radAmt = fx.type === 'radialChromatic' ? p('shift') * scaleFactor : fx.type === 'sTimeWarpRGB' ? (p('radial') / 100) * 20 * scaleFactor : 0;
          const falloff = fx.type === 'radialChromatic' ? Math.max(0.1, p('falloff') / 100) : 1;
          const spread = (fx.type === 'sWarpChroma' ? p('spread') : fx.type === 'sDistortRGB' ? p('amount') : 0) * scaleFactor;
          const ang = ((p('angle') || 0) * Math.PI) / 180;
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);
          const waveF = p('frequency') || 6;
          const waveT = time * (p('speed') || 3);
          const rSh = fx.type === 'sTimeWarpRGB' ? p('redShift') * scaleFactor : 0;
          const gSh = fx.type === 'sTimeWarpRGB' ? p('greenShift') * scaleFactor : 0;
          const bSh = fx.type === 'sTimeWarpRGB' ? p('blueShift') * scaleFactor : 0;

          for (let y = 0; y < h; y++) {
            const dy = y - cy;
            const row = y * w;
            for (let x = 0; x < w; x++) {
              const dx = x - cx;
              const idx = (row + x) * 4;
              if (copy[idx + 3] === 0) continue;
              let rx = x;
              let ry = y;
              let gx = x;
              let gy = y;
              let bx = x;
              let by = y;
              if (fx.type === 'radialChromatic') {
                const dist = Math.hypot(dx, dy);
                const k = Math.pow(dist / maxR, 1.5 - falloff * 0.7) * radAmt;
                const nx = dist > 0 ? dx / dist : 0;
                const ny = dist > 0 ? dy / dist : 0;
                rx = (x + nx * k) | 0;
                ry = (y + ny * k) | 0;
                bx = (x - nx * k) | 0;
                by = (y - ny * k) | 0;
              } else if (fx.type === 'sDistortRGB') {
                const wv = Math.sin((y / Math.max(8, h)) * waveF * Math.PI * 2 + waveT) * spread;
                rx = (x + cosA * wv) | 0;
                ry = (y + sinA * wv) | 0;
                bx = (x - cosA * wv) | 0;
                by = (y - sinA * wv) | 0;
              } else if (fx.type === 'sWarpChroma') {
                rx = (x + cosA * spread) | 0;
                ry = (y + sinA * spread) | 0;
                bx = (x - cosA * spread) | 0;
                by = (y - sinA * spread) | 0;
              } else {
                const dist = Math.hypot(dx, dy);
                const rK = (dist / maxR) * radAmt;
                const nx = dist > 0 ? dx / dist : 1;
                const ny = dist > 0 ? dy / dist : 0;
                rx = (x + rSh + nx * rK) | 0;
                ry = (y + ny * rK) | 0;
                gx = (x + gSh) | 0;
                bx = (x + bSh - nx * rK) | 0;
                by = (y - ny * rK) | 0;
              }
              rx = Math.max(0, Math.min(w - 1, rx));
              ry = Math.max(0, Math.min(h - 1, ry));
              gx = Math.max(0, Math.min(w - 1, gx));
              gy = Math.max(0, Math.min(h - 1, gy));
              bx = Math.max(0, Math.min(w - 1, bx));
              by = Math.max(0, Math.min(h - 1, by));
              d[idx] = copy[(ry * w + rx) * 4];
              d[idx + 1] = copy[(gy * w + gx) * 4 + 1];
              d[idx + 2] = copy[(by * w + bx) * 4 + 2];
            }
          }
        } else if (fx.type === 'sPsykoBlobs' || fx.type === 'sTextureFlux') {
          const isPsyko = fx.type === 'sPsykoBlobs';
          const sc = Math.max(8, p('scale') * scaleFactor);
          const invSc = 1 / sc;
          const spd = p('speed') || 2;
          const mix = Math.max(0, Math.min(1, p('blend') / 100));
          const satPsyko = isPsyko ? Math.min(1, 0.72 * (0.5 + (p('contrast') / 100) * 1.1)) : 0.85;
          const baseHue = isPsyko ? 0 : p('hue') || 195;
          const timeSpd = time * spd;
          const timeHueShift = time * 55 * spd;
          const timeSpd08 = timeSpd * 0.8;
          for (let y = 0; y < h; y++) {
            const row = y * w;
            const ny = y * invSc;
            const cosTermY = Math.cos(ny * 0.9 + timeSpd);
            for (let x = 0; x < w; x++) {
              const idx = (row + x) * 4;
              if (d[idx + 3] === 0) continue;
              const nx = x * invSc;
              const n =
                Math.sin(nx + cosTermY) +
                Math.cos(ny - Math.sin(nx * 0.8 - timeSpd08));
              if (isPsyko) {
                const packed = hslToRgbPacked(n * 110 + timeHueShift, satPsyko, 0.54);
                const pr = (packed >> 16) & 255;
                const pg = (packed >> 8) & 255;
                const pb = packed & 255;
                d[idx] = d[idx] + (pr - d[idx]) * mix;
                d[idx + 1] = d[idx + 1] + (pg - d[idx + 1]) * mix;
                d[idx + 2] = d[idx + 2] + (pb - d[idx + 2]) * mix;
              } else {
                const caustic = Math.pow(Math.max(0, 1 - Math.abs(n) * 0.65), 2.2);
                const packed = hslToRgbPacked(baseHue, 0.85, 0.35 + caustic * 0.55);
                const fr = (packed >> 16) & 255;
                const fg = (packed >> 8) & 255;
                const fb = packed & 255;
                const fluxMix = mix * (0.4 + caustic * 0.6);
                d[idx] = Math.min(255, d[idx] + (fr - d[idx]) * fluxMix);
                d[idx + 1] = Math.min(255, d[idx + 1] + (fg - d[idx + 1]) * fluxMix);
                d[idx + 2] = Math.min(255, d[idx + 2] + (fb - d[idx + 2]) * fluxMix);
              }
            }
          }
        } else if (
          fx.type === 'ripple' ||
          fx.type === 'turbulentDisplace' ||
          fx.type === 'displacementMap' ||
          fx.type === 'zoomDistortion' ||
          fx.type === 'opticsCompensation' ||
          fx.type === 'ccLens' ||
          fx.type === 'twirl' ||
          fx.type === 'liquidGlass' ||
          fx.type === 'sWarpBubble' ||
          fx.type === 'sWarpPuddle'
        ) {
          const copy = sharedPool.getPixelCopy(d);
          const cx = fx.type === 'opticsCompensation' ? (p('centerX') / 100) * w : w / 2;
          const cy = fx.type === 'opticsCompensation' ? (p('centerY') / 100) * h : h / 2;
          const maxR = Math.min(w / 2, h / 2);
          const amp = (p('amplitude') || p('amount') || p('scaleX') || p('strength') || p('refraction') || 15) * scaleFactor;
          const freq = p('frequency') || 8;
          const ringW = Math.max(8, (p('ringWidth') || 45) * scaleFactor);
          const spd = p('speed') || 3;
          const lensSize = Math.max(5, p('size')) / 100;
          const lensConv = (p('convergence') / 100) * 1.4;
          const twirlRad = Math.max(0.1, (p('radius') / 100) * maxR);
          const twirlAng = (p('angle') * Math.PI) / 180;
          const dispSz = Math.max(10, p('size') || 50) * scaleFactor;
          const zoomK = (p('strength') / 100) * 0.45;
          const opticsK = (p('fov') / 100) * 0.72;
          const opticsRev = Math.round(p('reverseLens')) === 1;
          const rippleFreqTerm = (freq * Math.PI * 2) / Math.max(w, h);
          const t5 = time * 5;
          const t2 = time * 2;
          const halfW = Math.max(1, w / 2);
          const halfH = Math.max(1, h / 2);
          const glassDisp = fx.type === 'liquidGlass' ? Math.round(p('dispersion') * scaleFactor * 0.45) : 0;

          for (let y = 0; y < h; y++) {
            const dyPix = y - cy;
            const dyNorm = dyPix / halfH;
            const rowOff = y * w;
            for (let x = 0; x < w; x++) {
              const dxPix = x - cx;
              let sx = x;
              let sy = y;
              if (fx.type === 'ripple' || fx.type === 'sWarpPuddle') {
                const dist = Math.hypot(dxPix, dyPix) || 1;
                const fTerm = fx.type === 'sWarpPuddle' ? (Math.PI * 2) / ringW : rippleFreqTerm;
                const wave = Math.sin(dist * fTerm - time * spd * 2.2) * amp * (fx.type === 'sWarpPuddle' ? Math.max(0.25, 1 - dist / (maxR * 1.6)) : 1);
                sx = (x + (dxPix / dist) * wave) | 0;
                sy = (y + (dyPix / dist) * wave) | 0;
              } else if (fx.type === 'sWarpBubble') {
                const bx = Math.sin((x / Math.max(20, w)) * freq * Math.PI + time * spd) * Math.cos((y / Math.max(20, h)) * freq * Math.PI - time * spd * 0.7);
                const by = Math.cos((y / Math.max(20, h)) * freq * Math.PI + time * spd) * Math.sin((x / Math.max(20, w)) * freq * Math.PI);
                sx = (x + bx * amp) | 0;
                sy = (y + by * amp) | 0;
              } else if (fx.type === 'liquidGlass') {
                const rDist = Math.hypot(dxPix / halfW, dyNorm);
                const edgeK = Math.min(1, rDist * rDist) * (amp * 0.36);
                const wave = Math.sin(x * 0.04 + time * 1.4) * Math.cos(y * 0.04 - time * 1.1) * amp * 0.2;
                sx = (x + (dxPix / Math.max(1, halfW)) * edgeK + wave) | 0;
                sy = (y + dyNorm * edgeK + wave) | 0;
              } else if (fx.type === 'opticsCompensation') {
                const dx = dxPix / halfW;
                const r2 = dx * dx + dyNorm * dyNorm;
                const f = opticsRev ? 1 / (1 + opticsK * r2) : 1 + opticsK * r2;
                sx = (cx + dx * f * halfW) | 0;
                sy = (cy + dyNorm * f * halfH) | 0;
              } else if (fx.type === 'zoomDistortion') {
                const dx = dxPix / halfW;
                const r2 = dx * dx + dyNorm * dyNorm;
                const f = 1 + zoomK * r2;
                sx = (cx + dx * f * halfW) | 0;
                sy = (cy + dyNorm * f * halfH) | 0;
              } else if (fx.type === 'ccLens') {
                const r = Math.hypot(dxPix, dyPix) / (maxR * lensSize);
                if (r < 1.35) {
                  const warp = Math.pow(Math.max(0.05, r), 1 - lensConv * 0.55) / Math.max(0.05, r);
                  sx = (cx + dxPix * warp) | 0;
                  sy = (cy + dyPix * warp) | 0;
                }
              } else if (fx.type === 'twirl') {
                const dist = Math.hypot(dxPix, dyPix);
                if (dist < twirlRad) {
                  const pct = (twirlRad - dist) / twirlRad;
                  const theta = pct * pct * twirlAng;
                  const cosT = Math.cos(theta);
                  const sinT = Math.sin(theta);
                  sx = (cx + dxPix * cosT - dyPix * sinT) | 0;
                  sy = (cy + dxPix * sinT + dyPix * cosT) | 0;
                }
              } else {
                sx = (x + Math.sin(y / dispSz + t2) * amp) | 0;
                sy = (y + Math.cos(x / dispSz + t2) * amp) | 0;
              }
              if (sx < 0) sx = 0;
              else if (sx >= w) sx = w - 1;
              if (sy < 0) sy = 0;
              else if (sy >= h) sy = h - 1;
              const dstIdx = (rowOff + x) * 4;
              const srcIdx = (sy * w + sx) * 4;
              if (glassDisp > 0) {
                const rx = Math.min(w - 1, sx + glassDisp);
                const bx = Math.max(0, sx - glassDisp);
                d[dstIdx] = copy[(sy * w + rx) * 4];
                d[dstIdx + 1] = copy[srcIdx + 1];
                d[dstIdx + 2] = copy[(sy * w + bx) * 4 + 2];
                d[dstIdx + 3] = copy[srcIdx + 3];
              } else {
                d[dstIdx] = copy[srcIdx];
                d[dstIdx + 1] = copy[srcIdx + 1];
                d[dstIdx + 2] = copy[srcIdx + 2];
                d[dstIdx + 3] = copy[srcIdx + 3];
              }
            }
          }
        }
        srcCtx.putImageData(img, 0, 0);

        if (fx.type === 'liquidGlass') {
          const frost = Math.max(0, p('frostBlur') * scaleFactor);
          const rim = Math.max(0, Math.min(1, p('rimHighlight') / 100));
          if (frost > 0.3) {
            copyToFx();
            srcCtx.save();
            srcCtx.globalAlpha = 0.35;
            srcCtx.filter = `blur(${frost.toFixed(1)}px)`;
            srcCtx.drawImage(fxCanvas, 0, 0);
            srcCtx.restore();
          }
          if (rim > 0.04) {
            srcCtx.save();
            srcCtx.globalCompositeOperation = 'screen';
            const sheen = srcCtx.createLinearGradient(0, 0, w, h);
            sheen.addColorStop(0, `rgba(255,255,255,${(0.32 * rim).toFixed(2)})`);
            sheen.addColorStop(0.35, 'rgba(255,255,255,0)');
            sheen.addColorStop(0.65, 'rgba(255,255,255,0)');
            sheen.addColorStop(1, `rgba(180,235,255,${(0.24 * rim).toFixed(2)})`);
            srcCtx.fillStyle = sheen;
            srcCtx.fillRect(0, 0, w, h);
            srcCtx.restore();
          }
        }
        break;
      }
    }
  }
}

export interface RenderOptions {
  targetWidth: number;
  targetHeight: number;
  selectedLayerId: string | null;
  showOverlays: boolean;
  showSafeMargins: boolean;
  showMotionPaths: boolean;
  show3DGuides?: boolean;
  mediaMap: Map<string, MediaItem>;
  mediaCache: MediaElementCache;
  syncVideoForExport?: boolean;
  directTarget?: boolean;
  isPlaying?: boolean;
  onMediaReady?: () => void;
}

export async function renderCompositionFrame(
  targetCtx: CanvasRenderingContext2D,
  comp: Composition,
  time: number,
  options: RenderOptions
): Promise<void> {
  const { targetWidth: w, targetHeight: h } = options;
  if (!hasDrawableSourceDimensions(w, h) || !hasDrawableSourceDimensions(comp.width, comp.height)) {
    return;
  }
  const scaleFactor = w / comp.width;
  sharedPool.ensureSize(w, h);

  // Offscreen export renders straight onto targetCtx to skip an extra full-frame blit; live viewport uses atomic scratch swap
  const directTarget = Boolean(options.directTarget);
  const { canvas: bufCanvas, ctx } = directTarget
    ? { canvas: targetCtx.canvas, ctx: targetCtx }
    : sharedPool.getBuffer();

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!directTarget) {
    ctx.clearRect(0, 0, w, h);
  }
  ctx.fillStyle = comp.backgroundColor || '#07090d';
  ctx.fillRect(0, 0, w, h);

  // Camera 2D + 3D state
  const cam3d = evaluateCamera3D(comp, time);
  const has3DCam = isCamera3DTransformed(cam3d);
  const camX = cam3d.x * scaleFactor;
  const camY = cam3d.y * scaleFactor;
  const camZoom = cam3d.zoom / 100;

  const apply2DCameraTransform = (target: CanvasRenderingContext2D) => {
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.translate(w / 2, h / 2);
    target.scale(camZoom, camZoom);
    target.translate(-w / 2 - camX, -h / 2 - camY);
  };

  apply2DCameraTransform(ctx);

  // Optional 3D Floor/Horizon Grid behind layers when 3D view or 3D camera is active
  if (options.showOverlays && (options.show3DGuides || has3DCam)) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const gridExtent = Math.max(comp.width, comp.height) * 0.7;
    const gridY = comp.height * 0.5 + comp.height * 0.28;
    const step = gridExtent / 4;
    const cxWorld = comp.width * 0.5;
    ctx.lineWidth = 1;
    for (let i = -4; i <= 4; i++) {
      const offset = i * step;
      // Z-depth lines
      const pA = projectWorldPoint3D({ x: cxWorld + offset, y: gridY, z: -gridExtent }, comp.width, comp.height, cam3d, scaleFactor);
      const pB = projectWorldPoint3D({ x: cxWorld + offset, y: gridY, z: gridExtent }, comp.width, comp.height, cam3d, scaleFactor);
      if (pA.visible && pB.visible) {
        ctx.strokeStyle = i === 0 ? 'rgba(34, 211, 238, 0.28)' : 'rgba(148, 163, 184, 0.14)';
        ctx.beginPath();
        ctx.moveTo(pA.sx, pA.sy);
        ctx.lineTo(pB.sx, pB.sy);
        ctx.stroke();
      }
      // X-width lines across depth
      const pC = projectWorldPoint3D({ x: cxWorld - gridExtent, y: gridY, z: offset }, comp.width, comp.height, cam3d, scaleFactor);
      const pD = projectWorldPoint3D({ x: cxWorld + gridExtent, y: gridY, z: offset }, comp.width, comp.height, cam3d, scaleFactor);
      if (pC.visible && pD.visible) {
        ctx.strokeStyle = i === 0 ? 'rgba(239, 68, 68, 0.28)' : 'rgba(148, 163, 184, 0.14)';
        ctx.beginPath();
        ctx.moveTo(pC.sx, pC.sy);
        ctx.lineTo(pD.sx, pD.sy);
        ctx.stroke();
      }
    }
    // Projected comp frame border on z=0 plane
    const fc = [
      projectWorldPoint3D({ x: 0, y: 0, z: 0 }, comp.width, comp.height, cam3d, scaleFactor),
      projectWorldPoint3D({ x: comp.width, y: 0, z: 0 }, comp.width, comp.height, cam3d, scaleFactor),
      projectWorldPoint3D({ x: comp.width, y: comp.height, z: 0 }, comp.width, comp.height, cam3d, scaleFactor),
      projectWorldPoint3D({ x: 0, y: comp.height, z: 0 }, comp.width, comp.height, cam3d, scaleFactor),
    ];
    if (fc.every((pt) => pt.visible)) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(fc[0].sx, fc[0].sy);
      ctx.lineTo(fc[1].sx, fc[1].sy);
      ctx.lineTo(fc[2].sx, fc[2].sy);
      ctx.lineTo(fc[3].sx, fc[3].sy);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.restore();
    apply2DCameraTransform(ctx);
  }

  const anySolo = comp.layers.some((l) => l.solo && l.visible);
  // Layers captured inside an active precomp are composited by that precomp
  const precompChildIds = new Set<string>();
  for (const l of comp.layers) {
    if (l.type === 'precomp' && l.visible && l.precompLayerIds?.length) {
      l.precompLayerIds.forEach((cid) => precompChildIds.add(cid));
    }
  }

  const ordered = [...comp.layers].reverse();
  const renderedVideoKeys = new Set<string>();

  const resolvePosterizedTime = (layer: Layer, orderedIdx: number): number => {
    let minFps: number | null = null;
    const checkFx = (holder: Layer) => {
      for (const fx of holder.effects) {
        if (fx.enabled && fx.type === 'posterizeTime') {
          const fps = Math.max(1, Math.min(60, resolveEffectParam(holder, fx, 'fps', time)));
          minFps = minFps === null ? fps : Math.min(minFps, fps);
        }
      }
    };
    checkFx(layer);
    for (let j = orderedIdx + 1; j < ordered.length; j++) {
      const upper = ordered[j];
      if (
        upper.type === 'adjustment' &&
        upper.visible &&
        (!anySolo || upper.solo) &&
        isLayerActiveAtTime(upper, time)
      ) {
        checkFx(upper);
      }
    }
    if (minFps === null) return time;
    const step = 1 / minFps;
    return Math.floor((time + 1e-6) / step) * step;
  };

  const applyAdjustmentToCanvas = (
    adjLayer: Layer,
    targetCanvas: HTMLCanvasElement,
    targetCtx: CanvasRenderingContext2D,
    evalTime: number
  ) => {
    const wt = evaluateLayerWorldTransform(adjLayer, comp.layers, evalTime);
    if (wt.opacity <= 0.005) return;

    const { canvas: lCanvas, ctx: lCtx } = sharedPool.getLayer();
    lCtx.clearRect(0, 0, w, h);

    const dx = (wt.x - comp.width / 2) * scaleFactor;
    const dy = (wt.y - comp.height / 2) * scaleFactor;
    const hasXform =
      Math.abs(dx) > 0.05 ||
      Math.abs(dy) > 0.05 ||
      Math.abs(wt.rotationDeg) > 0.05 ||
      Math.abs(wt.scaleX - 1) > 0.002 ||
      Math.abs(wt.scaleY - 1) > 0.002;

    if (hasXform) {
      const hasMirroredTile = adjLayer.effects.some(
        (f) =>
          f.enabled &&
          f.type === 'motionTile' &&
          Math.round(resolveEffectParam(adjLayer, f, 'mirror', evalTime)) === 1
      );
      lCtx.save();
      lCtx.translate(w / 2 + dx, h / 2 + dy);
      lCtx.rotate((wt.rotationDeg * Math.PI) / 180);
      lCtx.scale(wt.scaleX, wt.scaleY);
      lCtx.translate(-w / 2 - wt.anchorX * scaleFactor, -h / 2 - wt.anchorY * scaleFactor);
      if (hasMirroredTile) {
        for (let row = -1; row <= 1; row++) {
          for (let col = -1; col <= 1; col++) {
            const flipX = Math.abs(col) % 2 === 1;
            const flipY = Math.abs(row) % 2 === 1;
            lCtx.save();
            lCtx.translate(col * w + (flipX ? w : 0), row * h + (flipY ? h : 0));
            lCtx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
            lCtx.drawImage(targetCanvas, 0, 0, w, h);
            lCtx.restore();
          }
        }
      } else {
        lCtx.drawImage(targetCanvas, 0, 0, w, h);
      }
      lCtx.restore();
    } else {
      lCtx.drawImage(targetCanvas, 0, 0, w, h);
    }

    applyEffectsStack(
      lCanvas,
      lCtx,
      w,
      h,
      adjLayer,
      evalTime,
      scaleFactor,
      Boolean(options.isPlaying),
      options.mediaCache
    );
    if (adjLayer.masks.length > 0) {
      applyMaskList(lCtx, w, h, adjLayer.masks, adjLayer, evalTime);
    }

    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    if (adjLayer.masks.length === 0 && adjLayer.blendMode === 'normal' && wt.opacity >= 0.999) {
      targetCtx.globalCompositeOperation = 'copy';
      targetCtx.globalAlpha = 1;
    } else {
      targetCtx.globalCompositeOperation =
        adjLayer.blendMode === 'normal' ? 'source-over' : adjLayer.blendMode;
      targetCtx.globalAlpha = wt.opacity;
    }
    targetCtx.drawImage(lCanvas, 0, 0);
    targetCtx.restore();
  };

  const renderSingleLayerToScratch = async (
    layer: Layer,
    destCanvas: HTMLCanvasElement,
    destCtx: CanvasRenderingContext2D,
    evalTime = time,
    local3DSurface = false
  ) => {
    const wt = evaluateLayerWorldTransform(layer, comp.layers, evalTime);
    if (wt.opacity <= 0.005) return null;

    destCtx.clearRect(0, 0, w, h);
    destCtx.save();
    if (local3DSurface) {
      // Draw content centered at local quad center so true 3D projective mesh warp handles position, anchor, scale & 3D rotation
      destCtx.translate(w / 2, h / 2);
    } else {
      destCtx.translate(wt.x * scaleFactor, wt.y * scaleFactor);
      destCtx.rotate((wt.rotationDeg * Math.PI) / 180);

      const cosY = Math.cos((wt.rotateYDeg * Math.PI) / 180);
      const cosX = Math.cos((wt.rotateXDeg * Math.PI) / 180);
      const skewY = Math.sin((wt.rotateYDeg * Math.PI) / 180) * 0.25;
      destCtx.transform(cosY, skewY, 0, cosX, 0, 0);

      destCtx.scale(wt.scaleX, wt.scaleY);
      destCtx.translate(-wt.anchorX * scaleFactor, -wt.anchorY * scaleFactor);
    }

    if (layer.type === 'solid') {
      destCtx.fillStyle = layer.solidColor || '#111827';
      destCtx.fillRect(-w / 2, -h / 2, w, h);
    } else if (layer.type === 'shape' && layer.shape) {
      drawShapeContent(destCtx, layer.shape, scaleFactor);
    } else if (layer.type === 'text' && layer.text) {
      drawTextContent(destCtx, layer.text, layer, evalTime, scaleFactor);
    } else if (layer.type === 'image' && layer.mediaId) {
      const media = options.mediaMap.get(layer.mediaId);
      if (media && !media.missing) {
        const img = options.syncVideoForExport
          ? await waitForImageReady(options.mediaCache, media)
          : getOrLoadImage(options.mediaCache, media, options.onMediaReady);
        if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
          const fitScale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
          const dw = img.naturalWidth * fitScale;
          const dh = img.naturalHeight * fitScale;
          try {
            destCtx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
          } catch {
            // ignore broken/unready image decode
          }
        }
      } else {
        destCtx.strokeStyle = '#ef4444';
        destCtx.lineWidth = 3 * scaleFactor;
        destCtx.strokeRect(-w * 0.25, -h * 0.15, w * 0.5, h * 0.3);
        destCtx.fillStyle = '#ef4444';
        destCtx.font = `600 ${20 * scaleFactor}px "Manrope", sans-serif`;
        destCtx.textAlign = 'center';
        destCtx.fillText('OFFLINE MEDIA', 0, 0);
      }
    } else if (layer.type === 'video' && layer.mediaId) {
      const media = options.mediaMap.get(layer.mediaId);
      if (media && !media.missing) {
        if (options.mediaCache.serverVideoFrames) {
          const twixtorFx = layer.effects.find((f) => f.enabled && f.type === 'twixtorPro');
          const twFx = twixtorFx || layer.effects.find((f) => f.enabled && f.type === 'timewarp');
          const twixtorBlendMode = twixtorFx
            ? Math.round(resolveEffectParam(layer, twixtorFx, 'frameBlend', evalTime))
            : twFx
            ? Math.round(resolveEffectParam(layer, twFx, 'pixelMotion', evalTime))
            : 0;
          const twSpeedAnim = twFx ? layer.properties[`effect:${twFx.id}:speed`] : undefined;
          const effectiveSpeedProp =
            layer.properties.speed?.keyframes?.length
              ? layer.properties.speed
              : twSpeedAnim && twSpeedAnim.keyframes.length > 0
              ? {
                  value: twSpeedAnim.value / 100,
                  keyframes: twSpeedAnim.keyframes.map((k) => ({ ...k, value: k.value / 100 })),
                }
              : layer.properties.speed;
          const effectiveRemap =
            !layer.timeRemap.enabled && twFx
              ? {
                  ...layer.timeRemap,
                  enabled: true,
                  speed: resolveEffectParam(layer, twFx, 'speed', evalTime) / 100,
                  frameBlending: twixtorBlendMode >= 1,
                }
              : twixtorFx && twixtorBlendMode >= 1 && !layer.timeRemap.frameBlending
              ? { ...layer.timeRemap, frameBlending: true }
              : layer.timeRemap;
          const sourceTime = evaluateSourceTime(
            evalTime,
            layer.startTime,
            layer.inPoint,
            layer.outPoint,
            effectiveRemap,
            effectiveSpeedProp,
            layer.properties.timeRemap
          );
          const clampedSrcTime = clampVideoSourceTime(sourceTime, media.duration, media.duration);
          const drawSource = await options.mediaCache.serverVideoFrames(media, clampedSrcTime);
          if (drawSource) {
            const srcW = (drawSource as unknown as { width: number }).width;
            const srcH = (drawSource as unknown as { height: number }).height;
            if (hasDrawableSourceDimensions(srcW, srcH)) {
              const fitScale = Math.min(w / srcW, h / srcH);
              const dw = srcW * fitScale;
              const dh = srcH * fitScale;
              try {
                destCtx.drawImage(drawSource, -dw / 2, -dh / 2, dw, dh);
              } catch {
                // ignore transient draw error
              }
            }
          }
        } else {
        const vid = getOrLoadVideo(
          options.mediaCache,
          media,
          options.onMediaReady
        );
        if (options.syncVideoForExport && vid.readyState < 2) {
          await new Promise<void>((resolve) => {
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              resolve();
            };
            vid.addEventListener('loadeddata', done, { once: true });
            vid.addEventListener('canplay', done, { once: true });
            vid.addEventListener('error', done, { once: true });
            if (vid.networkState === 0) {
              try {
                vid.load();
              } catch {
                // ignore
              }
            }
            setTimeout(done, 1500);
          });
        }
        const mediaKey = `${media.id}:${media.url}`;
        renderedVideoKeys.add(mediaKey);
        const twixtorFx = layer.effects.find((f) => f.enabled && f.type === 'twixtorPro');
        const twFx = twixtorFx || layer.effects.find((f) => f.enabled && f.type === 'timewarp');
        const twixtorBlendMode = twixtorFx
          ? Math.round(resolveEffectParam(layer, twixtorFx, 'frameBlend', evalTime))
          : twFx
          ? Math.round(resolveEffectParam(layer, twFx, 'pixelMotion', evalTime))
          : 0;
        const twSpeedAnim = twFx ? layer.properties[`effect:${twFx.id}:speed`] : undefined;
        const effectiveSpeedProp =
          layer.properties.speed?.keyframes?.length
            ? layer.properties.speed
            : twSpeedAnim && twSpeedAnim.keyframes.length > 0
            ? {
                value: twSpeedAnim.value / 100,
                keyframes: twSpeedAnim.keyframes.map((k) => ({ ...k, value: k.value / 100 })),
              }
            : layer.properties.speed;
        const effectiveRemap =
          !layer.timeRemap.enabled && twFx
            ? {
                ...layer.timeRemap,
                enabled: true,
                speed: resolveEffectParam(layer, twFx, 'speed', evalTime) / 100,
                frameBlending: twixtorBlendMode >= 1,
              }
            : twixtorFx && twixtorBlendMode >= 1 && !layer.timeRemap.frameBlending
            ? { ...layer.timeRemap, frameBlending: true }
            : layer.timeRemap;
        const sourceTime = evaluateSourceTime(
          evalTime,
          layer.startTime,
          layer.inPoint,
          layer.outPoint,
          effectiveRemap,
          effectiveSpeedProp,
          layer.properties.timeRemap
        );
        const clampedSrcTime = clampVideoSourceTime(sourceTime, media.duration, vid.duration);
        const isNegativeSpeed =
          effectiveRemap.speed < 0 ||
          (effectiveSpeedProp?.keyframes.some((kf) => kf.value < 0) ?? false);
        const nextSourceTime = evaluateSourceTime(
          evalTime + 0.02,
          layer.startTime,
          layer.inPoint,
          layer.outPoint,
          effectiveRemap,
          effectiveSpeedProp,
          layer.properties.timeRemap
        );
        const instantSpeed = (nextSourceTime - sourceTime) / 0.02;
        const hasVariableRemap =
          effectiveRemap.enabled &&
          (effectiveRemap.rampPreset !== 'constant' ||
            (effectiveSpeedProp?.keyframes.length || 0) > 0 ||
            (layer.properties.timeRemap?.keyframes.length || 0) > 0);
        const isReversingNow =
          Boolean(effectiveRemap.reverse) || isNegativeSpeed || instantSpeed < -0.05;
        const shouldUseReverseBank =
          !options.syncVideoForExport &&
          (isReversingNow || (Boolean(twixtorFx) && twixtorBlendMode >= 1));
        const reverseBank = shouldUseReverseBank
          ? ensureReverseFrameBank(
              options.mediaCache,
              media,
              options.isPlaying ? undefined : options.onMediaReady
            )
          : null;

        const bankReadyFrames =
          reverseBank && reverseBank.frames.length >= 2 ? reverseBank.frames : null;
        const liveRingKey = `vframes:${media.id}:${media.url}`;
        const liveRing = options.mediaCache.frameRings.get(liveRingKey) || [];
        const activeFramePool =
          bankReadyFrames && bankReadyFrames.length >= liveRing.length
            ? bankReadyFrames
            : liveRing;
        const bracket = findBracketingFrames(activeFramePool, clampedSrcTime);
        const hasSmoothBankHit =
          isReversingNow &&
          bracket.nearestDist <= 0.14 &&
          (bracket.prev !== null || bracket.next !== null);

        // Always record latest target timestamp so loadedmetadata / onseeked snaps to exact stick position
        options.mediaCache.pendingSeekTimes.set(mediaKey, clampedSrcTime);
        if (vid.networkState === 0) {
          try {
            vid.load();
          } catch {
            // ignore
          }
        }

        const syncPlan = computeVideoSyncPlan({
          isPlaying: Boolean(options.isPlaying),
          syncVideoForExport: Boolean(options.syncVideoForExport),
          instantSpeed,
          effectiveSpeed: effectiveRemap.enabled ? effectiveRemap.speed : 1,
          reverse: Boolean(effectiveRemap.reverse),
          freezeFrameTime: effectiveRemap.freezeFrameTime,
          hasVariableRemap,
          evalMatchesCompTime: evalTime === time,
          clampedSrcTime,
          vidCurrentTime: vid.currentTime,
          vidReadyState: vid.readyState,
          vidSeeking: vid.seeking,
          vidPaused: vid.paused,
          vidPlaybackRate: vid.playbackRate,
          fps: comp.fps,
        });

        if (syncPlan.mode === 'nativePlay') {
          vid.muted = Boolean(layer.audio?.muted || !layer.visible);
          const layerVol = Number.isFinite(layer.audio?.volume) ? layer.audio.volume : 100;
          vid.volume = Math.max(0, Math.min(1, layerVol / 100));
          if (Math.abs(vid.playbackRate - syncPlan.targetPlaybackRate) > 0.04) {
            try {
              vid.playbackRate = syncPlan.targetPlaybackRate;
            } catch {
              // ignore unsupported playbackRate on certain browsers
            }
          }
          if (syncPlan.shouldSeek) {
            try {
              vid.currentTime = syncPlan.seekTarget;
            } catch {
              // ignore unseekable state
            }
          }
          if (syncPlan.shouldCallPlay) {
            const playPromise = vid.play();
            if (playPromise && typeof playPromise.catch === 'function') {
              playPromise.catch(() => {
                // Ensure video still plays visually synced to CTI if unmuted autoplay is blocked
                try {
                  vid.muted = true;
                  void vid.play().catch(() => {});
                } catch {
                  // ignore
                }
              });
            }
          }
        } else {
          vid.muted = true;
          if (syncPlan.shouldCallPause) {
            try {
              vid.pause();
            } catch {
              // ignore
            }
          }
          // When the reverse frame bank already covers this timestamp smoothly during playback, skip heavy backward seeks
          const skipReverseSeek =
            Boolean(options.isPlaying) &&
            !options.syncVideoForExport &&
            hasSmoothBankHit &&
            bracket.nearestDist <= 0.06;
          if (!skipReverseSeek && syncPlan.shouldSeek) {
            if (options.syncVideoForExport) {
              await new Promise<void>((resolve) => {
                let settled = false;
                const onSeek = () => {
                  if (settled) return;
                  settled = true;
                  resolve();
                };
                vid.addEventListener('seeked', onSeek, { once: true });
                try {
                  if (canSeekMediaElement(vid.readyState, vid.duration)) {
                    vid.currentTime = syncPlan.seekTarget;
                  } else {
                    onSeek();
                  }
                } catch {
                  onSeek();
                }
                setTimeout(onSeek, 600);
              });
            } else {
              try {
                // Always use exact frame-accurate currentTime seek (never fastSeek I-frame approximations)
                vid.currentTime = syncPlan.seekTarget;
              } catch {
                // ignore unseekable state
              }
            }
          }
        }

        const liveRingBracket = findBracketingFrames(liveRing, clampedSrcTime);
        const nearestRingFrame =
          liveRingBracket.prev && liveRingBracket.next
            ? Math.abs(liveRingBracket.prev.srcTime - clampedSrcTime) <=
              Math.abs(liveRingBracket.next.srcTime - clampedSrcTime)
              ? liveRingBracket.prev
              : liveRingBracket.next
            : liveRingBracket.prev || liveRingBracket.next;

        const lastGood = options.mediaCache.lastGoodFrames.get(layer.id);
        const vidReady = vid.readyState >= 2 && vid.videoWidth > 0;
        const sourceKind = selectVideoFrameSource({
          clampedSrcTime,
          vidCurrentTime: vid.currentTime,
          vidReady,
          vidSeeking: vid.seeking,
          hasReverseBankHit: hasSmoothBankHit,
          hasRingFrame: nearestRingFrame !== null,
          nearestRingDist: liveRingBracket.nearestDist,
          lastGoodSrcTime: lastGood ? lastGood.srcTime : null,
        });
        const drawSource: HTMLVideoElement | HTMLCanvasElement | null =
          sourceKind === 'bank'
            ? (bracket.prev || bracket.next)!.canvas
            : sourceKind === 'ring'
            ? nearestRingFrame!.canvas
            : sourceKind === 'video'
            ? vid
            : sourceKind === 'lastGood' && lastGood
            ? lastGood.canvas
            : null;

        if (drawSource) {
          const isHtmlVideo =
            typeof HTMLVideoElement !== 'undefined' && drawSource instanceof HTMLVideoElement;
          const srcW = isHtmlVideo ? drawSource.videoWidth : (drawSource as HTMLCanvasElement).width;
          const srcH = isHtmlVideo ? drawSource.videoHeight : (drawSource as HTMLCanvasElement).height;
          if (srcW > 0 && srcH > 0) {
            const fitScale = Math.min(w / srcW, h / srcH);
            const dw = srcW * fitScale;
            const dh = srcH * fitScale;

            try {
              // Smooth sub-frame temporal blending when reverse bank brackets the timestamp or frameBlending is active
              if (
                hasSmoothBankHit &&
                bracket.prev &&
                bracket.next &&
                bracket.prev !== bracket.next &&
                bracket.next.srcTime - bracket.prev.srcTime > 0.002 &&
                bracket.next.srcTime - bracket.prev.srcTime <= 0.25
              ) {
                const span = bracket.next.srcTime - bracket.prev.srcTime;
                const rawAlpha = Math.max(0, Math.min(1, (clampedSrcTime - bracket.prev.srcTime) / span));
                const smoothAlpha = rawAlpha * rawAlpha * (3 - 2 * rawAlpha);
                destCtx.drawImage(bracket.prev.canvas, -dw / 2, -dh / 2, dw, dh);
                if (smoothAlpha > 0.02) {
                  destCtx.save();
                  destCtx.globalAlpha = smoothAlpha;
                  destCtx.drawImage(bracket.next.canvas, -dw / 2, -dh / 2, dw, dh);
                  destCtx.restore();
                }
              } else if (effectiveRemap.frameBlending || isReversingNow) {
                const cachedPrev = options.mediaCache.prevFrames.get(layer.id);
                const dt = cachedPrev ? Math.abs(cachedPrev.srcTime - clampedSrcTime) : 0;
                if (cachedPrev && dt > 0.002 && dt < 0.25) {
                  const subAlpha = Math.max(0.2, Math.min(0.45, 0.18 + (dt / 0.1) * 0.27));
                  destCtx.save();
                  destCtx.globalAlpha = subAlpha;
                  destCtx.drawImage(cachedPrev.canvas, -dw / 2, -dh / 2, dw, dh);
                  destCtx.restore();
                  destCtx.save();
                  destCtx.globalAlpha = 1 - subAlpha * 0.5;
                  destCtx.drawImage(drawSource, -dw / 2, -dh / 2, dw, dh);
                  destCtx.restore();
                } else {
                  destCtx.drawImage(drawSource, -dw / 2, -dh / 2, dw, dh);
                }

                if (syncPlan.canRecordLastGoodFrame) {
                  let prevEntry = cachedPrev;
                  if (!prevEntry) {
                    const pCanvas = document.createElement('canvas');
                    pCanvas.width = Math.min(540, srcW);
                    pCanvas.height = Math.max(1, Math.round((pCanvas.width / srcW) * srcH));
                    prevEntry = { canvas: pCanvas, srcTime: vid.currentTime };
                    options.mediaCache.prevFrames.set(layer.id, prevEntry);
                  }
                  const pCtx = prevEntry.canvas.getContext('2d');
                  if (pCtx && Math.abs(prevEntry.srcTime - vid.currentTime) > 0.003) {
                    pCtx.clearRect(0, 0, prevEntry.canvas.width, prevEntry.canvas.height);
                    pCtx.drawImage(vid, 0, 0, prevEntry.canvas.width, prevEntry.canvas.height);
                    prevEntry.srcTime = vid.currentTime;
                  }
                }
              } else {
                destCtx.drawImage(drawSource, -dw / 2, -dh / 2, dw, dh);
              }

              if (!options.syncVideoForExport && syncPlan.canRecordLastGoodFrame && vid.videoWidth > 0) {
                let goodEntry = lastGood;
                if (!goodEntry) {
                  const gc = document.createElement('canvas');
                  gc.width = Math.min(960, vid.videoWidth);
                  gc.height = Math.max(1, Math.round((gc.width / vid.videoWidth) * vid.videoHeight));
                  goodEntry = { canvas: gc, srcTime: vid.currentTime };
                  options.mediaCache.lastGoodFrames.set(layer.id, goodEntry);
                }
                const gCtx = goodEntry.canvas.getContext('2d');
                if (gCtx) {
                  gCtx.clearRect(0, 0, goodEntry.canvas.width, goodEntry.canvas.height);
                  gCtx.drawImage(vid, 0, 0, goodEntry.canvas.width, goodEntry.canvas.height);
                  goodEntry.srcTime = vid.currentTime;
                }

                // Also record decoded frame into live ring sorted by srcTime for smooth backward/paused scrubbing
                let ring = options.mediaCache.frameRings.get(liveRingKey);
                if (!ring) {
                  ring = [];
                  options.mediaCache.frameRings.set(liveRingKey, ring);
                }
                const existingNear = ring.find((r) => Math.abs(r.srcTime - vid.currentTime) < 0.05);
                if (!existingNear) {
                  if (ring.length >= 300) {
                    // Thin out an interior frame with tightest neighbor gap so coverage spans the whole clip
                    let minGapIdx = 1;
                    let minGap = Infinity;
                    for (let ri = 1; ri < ring.length - 1; ri++) {
                      const gap = ring[ri + 1].srcTime - ring[ri - 1].srcTime;
                      if (gap < minGap) {
                        minGap = gap;
                        minGapIdx = ri;
                      }
                    }
                    ring.splice(minGapIdx, 1);
                  }
                  const rc = document.createElement('canvas');
                  rc.width = Math.min(520, vid.videoWidth);
                  rc.height = Math.max(1, Math.round((rc.width / vid.videoWidth) * vid.videoHeight));
                  const rCtx = rc.getContext('2d');
                  if (rCtx) {
                    rCtx.drawImage(vid, 0, 0, rc.width, rc.height);
                    ring.push({ canvas: rc, srcTime: vid.currentTime });
                    ring.sort((a, b) => a.srcTime - b.srcTime);
                  }
                }
              }
            } catch {
              // ignore un-drawable frame errors during seek/decode
            }
          }
        }
        }
      }
    }

    destCtx.restore();

    applyEffectsStack(destCanvas, destCtx, w, h, layer, evalTime, scaleFactor, Boolean(options.isPlaying), options.mediaCache);
    if (layer.masks.length > 0) {
      applyMaskList(destCtx, w, h, layer.masks, layer, evalTime);
    }

    return wt;
  };

  // Partition layers at adjustment boundaries so 3D layers within each band Z-sort cleanly back-to-front
  const activeIndices: number[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const l = ordered[i];
    if (l.type === 'audio' || l.type === 'null') continue;
    if (precompChildIds.has(l.id)) continue;
    if (anySolo && !l.solo) continue;
    if (!isLayerActiveAtTime(l, time)) continue;
    activeIndices.push(i);
  }

  const drawSchedule: number[] = [];
  let band: Array<{ orderedIdx: number; depth: number; trackOrder: number; uses3D: boolean }> = [];
  const flushBand = () => {
    if (band.length === 0) return;
    if (band.some((b) => b.uses3D)) {
      const sorted = sortLayersByDepth(band, 0.5);
      for (const item of sorted) drawSchedule.push(item.orderedIdx);
    } else {
      for (const item of band) drawSchedule.push(item.orderedIdx);
    }
    band = [];
  };

  for (const orderedIdx of activeIndices) {
    const l = ordered[orderedIdx];
    if (l.type === 'adjustment') {
      flushBand();
      drawSchedule.push(orderedIdx);
    } else {
      const wtProbe = evaluateLayerWorldTransform(l, comp.layers, time);
      const uses3D = isLayerUsing3D(l, wtProbe, cam3d);
      const depth = uses3D ? getLayerCameraDepth(wtProbe, comp.width, comp.height, cam3d) : cam3d.focalLength;
      band.push({ orderedIdx, depth, trackOrder: band.length, uses3D });
    }
  }
  flushBand();

  const meshSubdiv = options.syncVideoForExport ? 10 : options.isPlaying ? 6 : 8;

  for (const orderedIdx of drawSchedule) {
    const layer = ordered[orderedIdx];
    if (layer.type === 'adjustment') {
      applyAdjustmentToCanvas(layer, bufCanvas, ctx, time);
      continue;
    }

    const evalTime = resolvePosterizedTime(layer, orderedIdx);
    const hasActiveTimeRemap =
      layer.timeRemap.enabled &&
      ((layer.properties.timeRemap?.keyframes.length || 0) > 0 ||
        (layer.properties.speed?.keyframes.length || 0) > 0 ||
        layer.timeRemap.reverse ||
        layer.timeRemap.rampPreset !== 'constant' ||
        layer.timeRemap.freezeFrameTime !== null ||
        Math.abs(layer.timeRemap.speed - 1) > 0.01);
    const remappedCompTime = hasActiveTimeRemap
      ? layer.startTime +
        evaluateSourceTime(
          evalTime,
          layer.startTime,
          layer.inPoint,
          layer.outPoint,
          layer.timeRemap,
          layer.properties.speed,
          layer.properties.timeRemap
        )
      : evalTime;

    if (layer.type === 'precomp') {
      const { canvas: pCanvas, ctx: pCtx } = sharedPool.getPrecomp();
      pCtx.clearRect(0, 0, w, h);
      const childIds = layer.precompLayerIds || [];
      const childLayers = ordered.filter((c) => childIds.includes(c.id));
      for (const child of childLayers) {
        if (!isLayerActiveAtTime(child, remappedCompTime)) continue;
        if (child.type === 'adjustment') {
          applyAdjustmentToCanvas(child, pCanvas, pCtx, remappedCompTime);
          continue;
        }
        const { canvas: lCanvas, ctx: lCtx } = sharedPool.getLayer();
        const cwt = await renderSingleLayerToScratch(child, lCanvas, lCtx, remappedCompTime, false);
        if (cwt) {
          pCtx.save();
          pCtx.globalAlpha = cwt.opacity;
          pCtx.globalCompositeOperation = child.blendMode === 'normal' ? 'source-over' : child.blendMode;
          pCtx.drawImage(lCanvas, 0, 0);
          pCtx.restore();
        }
      }
      const wt = evaluateLayerWorldTransform(layer, comp.layers, evalTime);
      const layerIs3D = isLayerUsing3D(layer, wt, cam3d);
      if (wt.opacity > 0.005) {
        applyEffectsStack(pCanvas, pCtx, w, h, layer, evalTime, scaleFactor, Boolean(options.isPlaying), options.mediaCache);
        if (layer.masks.length > 0) {
          applyMaskList(pCtx, w, h, layer.masks, layer, evalTime);
        }
        ctx.save();
        ctx.globalAlpha = wt.opacity;
        ctx.globalCompositeOperation = layer.blendMode === 'normal' ? 'source-over' : layer.blendMode;
        if (layerIs3D) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          drawProjectedLayer3DMesh(ctx, pCanvas, wt, comp.width, comp.height, cam3d, scaleFactor, meshSubdiv);
        } else {
          ctx.translate(wt.x * scaleFactor, wt.y * scaleFactor);
          ctx.rotate((wt.rotationDeg * Math.PI) / 180);
          ctx.scale(wt.scaleX, wt.scaleY);
          ctx.translate(-w / 2, -h / 2);
          ctx.drawImage(pCanvas, 0, 0);
        }
        ctx.restore();
      }
      if (childLayers.length === 0 && options.showOverlays) {
        ctx.save();
        if (layerIs3D) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          const pOrigin = projectWorldPoint3D({ x: wt.x, y: wt.y, z: wt.z }, comp.width, comp.height, cam3d, scaleFactor);
          if (pOrigin.visible) {
            ctx.translate(pOrigin.sx, pOrigin.sy);
            ctx.scale(Math.max(0.25, pOrigin.scale), Math.max(0.25, pOrigin.scale));
          }
        } else {
          ctx.translate(wt.x * scaleFactor, wt.y * scaleFactor);
        }
        ctx.rotate((wt.rotationDeg * Math.PI) / 180);
        ctx.scale(wt.scaleX, wt.scaleY);
        const bw = w * 0.42;
        const bh = h * 0.24;
        ctx.strokeStyle = 'rgba(236, 72, 153, 0.75)';
        ctx.lineWidth = Math.max(1.5, 2 * scaleFactor);
        ctx.setLineDash([8 * scaleFactor, 6 * scaleFactor]);
        ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
        ctx.fillStyle = 'rgba(236, 72, 153, 0.12)';
        ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
        ctx.fillStyle = '#f9a8d4';
        ctx.font = `600 ${Math.max(11, 20 * scaleFactor)}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('PRE-COMP', 0, 0);
        ctx.restore();
      }
      continue;
    }

    const wtPreview = evaluateLayerWorldTransform(layer, comp.layers, evalTime);
    const layerIs3D = isLayerUsing3D(layer, wtPreview, cam3d);
    const { canvas: lCanvas, ctx: lCtx } = sharedPool.getLayer();
    const wt = await renderSingleLayerToScratch(
      layer,
      lCanvas,
      lCtx,
      layer.type === 'video' ? evalTime : remappedCompTime,
      layerIs3D
    );
    if (!wt) continue;

    ctx.save();
    ctx.globalAlpha = wt.opacity;
    ctx.globalCompositeOperation = layer.blendMode === 'normal' ? 'source-over' : layer.blendMode;
    if (layerIs3D) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawProjectedLayer3DMesh(ctx, lCanvas, wt, comp.width, comp.height, cam3d, scaleFactor, meshSubdiv);
    } else {
      ctx.drawImage(lCanvas, 0, 0);
    }
    ctx.restore();
  }

  // Overlays (safe margins, motion paths, active 2D/3D gizmo) — never rendered during export
  if (options.showOverlays) {
    if (options.showSafeMargins) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
      ctx.strokeRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8);
      ctx.restore();
    }

    const selected = comp.layers.find((l) => l.id === options.selectedLayerId);
    if (selected) {
      const wtSel = evaluateLayerWorldTransform(selected, comp.layers, time);
      const selectedUses3D = isLayerUsing3D(selected, wtSel, cam3d);

      if (
        options.showMotionPaths &&
        (selected.properties.posX.keyframes.length > 1 ||
          selected.properties.posY.keyframes.length > 1 ||
          (selected.properties.posZ?.keyframes.length || 0) > 1)
      ) {
        ctx.save();
        if (selectedUses3D || options.show3DGuides) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        const steps = 36;
        let started = false;
        for (let i = 0; i <= steps; i++) {
          const st = (i / steps) * comp.duration;
          const wtPath = evaluateLayerWorldTransform(selected, comp.layers, st);
          if (selectedUses3D || options.show3DGuides) {
            const pt = projectWorldPoint3D(
              { x: wtPath.x, y: wtPath.y, z: wtPath.z },
              comp.width,
              comp.height,
              cam3d,
              scaleFactor
            );
            if (!pt.visible) continue;
            if (!started) {
              ctx.moveTo(pt.sx, pt.sy);
              started = true;
            } else {
              ctx.lineTo(pt.sx, pt.sy);
            }
          } else {
            const px = wtPath.x * scaleFactor;
            const py = wtPath.y * scaleFactor;
            if (!started) {
              ctx.moveTo(px, py);
              started = true;
            } else {
              ctx.lineTo(px, py);
            }
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      if (selectedUses3D || options.show3DGuides) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const halfBoxComp = Math.min(comp.width, comp.height) * 0.16;
        const corners = [
          localToWorldPoint3D({ x: -halfBoxComp, y: -halfBoxComp, z: 0 }, wtSel),
          localToWorldPoint3D({ x: halfBoxComp, y: -halfBoxComp, z: 0 }, wtSel),
          localToWorldPoint3D({ x: halfBoxComp, y: halfBoxComp, z: 0 }, wtSel),
          localToWorldPoint3D({ x: -halfBoxComp, y: halfBoxComp, z: 0 }, wtSel),
        ].map((wp) => projectWorldPoint3D(wp, comp.width, comp.height, cam3d, scaleFactor));

        if (corners.every((c) => c.visible)) {
          ctx.strokeStyle = 'rgba(163, 230, 53, 0.85)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(corners[0].sx, corners[0].sy);
          ctx.lineTo(corners[1].sx, corners[1].sy);
          ctx.lineTo(corners[2].sx, corners[2].sy);
          ctx.lineTo(corners[3].sx, corners[3].sy);
          ctx.closePath();
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          for (const c of corners) {
            ctx.fillRect(c.sx - 3.5, c.sy - 3.5, 7, 7);
          }
        }

        // Draw Interactive 3D Translation Axis Gizmo (X=red, Y=green, Z=cyan)
        const gizmo = getLayer3DGizmoHandles(wtSel, comp.width, comp.height, cam3d, scaleFactor);
        if (gizmo.origin.visible) {
          const axes: Array<{ tip: typeof gizmo.xTip; color: string; label: string }> = [
            { tip: gizmo.zTip, color: '#22d3ee', label: 'Z' },
            { tip: gizmo.xTip, color: '#ef4444', label: 'X' },
            { tip: gizmo.yTip, color: '#22c55e', label: 'Y' },
          ];
          for (const ax of axes) {
            if (!ax.tip.visible) continue;
            ctx.strokeStyle = ax.color;
            ctx.fillStyle = ax.color;
            ctx.lineWidth = 2.25;
            ctx.beginPath();
            ctx.moveTo(gizmo.origin.sx, gizmo.origin.sy);
            ctx.lineTo(ax.tip.sx, ax.tip.sy);
            ctx.stroke();

            // Arrow tip handle circle
            ctx.beginPath();
            ctx.arc(ax.tip.sx, ax.tip.sy, 5, 0, Math.PI * 2);
            ctx.fill();

            ctx.font = '600 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const dx = ax.tip.sx - gizmo.origin.sx;
            const dy = ax.tip.sy - gizmo.origin.sy;
            const dLen = Math.max(1, Math.hypot(dx, dy));
            ctx.fillText(ax.label, ax.tip.sx + (dx / dLen) * 12, ax.tip.sy + (dy / dLen) * 12);
          }

          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(gizmo.origin.sx, gizmo.origin.sy, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      } else {
        const gx = wtSel.x * scaleFactor;
        const gy = wtSel.y * scaleFactor;
        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate((wtSel.rotationDeg * Math.PI) / 180);
        ctx.strokeStyle = '#a3e635';
        ctx.lineWidth = 1.5;
        const box = Math.min(w, h) * 0.18 * Math.max(0.3, wtSel.scaleX);
        ctx.strokeRect(-box / 2, -box / 2, box, box);
        ctx.fillStyle = '#ffffff';
        for (const [cx, cy] of [
          [-box / 2, -box / 2],
          [box / 2, -box / 2],
          [-box / 2, box / 2],
          [box / 2, box / 2],
        ]) {
          ctx.fillRect(cx - 4, cy - 4, 8, 8);
        }
        ctx.strokeStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.moveTo(-10, 0);
        ctx.lineTo(10, 0);
        ctx.moveTo(0, -10);
        ctx.lineTo(0, 10);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // Pause any cached videos not active at the current timeline stick timestamp
  for (const [vKey, cachedVid] of options.mediaCache.videos.entries()) {
    if (!renderedVideoKeys.has(vKey)) {
      cachedVid.muted = true;
      if (!cachedVid.paused) {
        try {
          cachedVid.pause();
        } catch {
          // ignore
        }
      }
    }
  }

  ctx.restore();

  if (!directTarget && hasDrawableSourceDimensions(bufCanvas.width, bufCanvas.height)) {
    // Atomic swap onto visible target canvas (zero flicker/glitch)
    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.globalCompositeOperation = 'copy';
    try {
      targetCtx.drawImage(bufCanvas, 0, 0);
    } catch {
      // ignore transient WebKit canvas draw error
    }
    targetCtx.restore();
  }
}

export async function captureProjectThumbnail(
  comp: Composition,
  mediaMap: Map<string, MediaItem>,
  mediaCache: MediaElementCache
): Promise<string> {
  const c = document.createElement('canvas');
  const maxDim = 240;
  const scale = maxDim / Math.max(comp.width, comp.height);
  c.width = Math.max(80, Math.round(comp.width * scale));
  c.height = Math.max(80, Math.round(comp.height * scale));
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  await renderCompositionFrame(ctx, comp, Math.min(comp.duration * 0.35, 1.2), {
    targetWidth: c.width,
    targetHeight: c.height,
    selectedLayerId: null,
    showOverlays: false,
    showSafeMargins: false,
    showMotionPaths: false,
    mediaMap,
    mediaCache,
  });
  return c.toDataURL('image/jpeg', 0.75);
}
