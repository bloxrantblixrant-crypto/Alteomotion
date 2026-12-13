import type {
  AnimatablePropertyKey,
  AnimatedProperty,
  BezierHandles,
  BlendMode,
  Composition,
  EffectInstance,
  EffectType,
  FPSOption,
  Keyframe,
  Layer,
  LayerType,
  MediaItem,
  MediaKind,
  Project,
  ResolutionPresetId,
} from '../types/editor';
import { createEffectInstance, getEffectDefinition } from './colorAndEffects';
import {
  AE_EFFECT_MAPPINGS,
  buildWiggleKeyframes,
  collectStreamDataFromSubtree,
  detectWiggleExpression,
  findRiffRootOffset,
  parseRiffChunks,
  readAscii,
  readFloat64Values,
  decodeStringsFromChunk,
  type ParsedLdatKeyframe,
  type RiffChunk,
} from './ffxPreset';
import { INTERPOLATION_PRESETS, sortKeyframes } from './keyframes';
import { createDefaultLayer } from './timeline';
import { createDefaultCameraState } from './transform3d';

export interface AepImportStats {
  format: 'aep-binary' | 'aepx-xml';
  compCount: number;
  layerCount: number;
  layer3DCount: number;
  effectCount: number;
  keyframeCount: number;
  footageCount: number;
  missingFootageCount: number;
  textLayerCount: number;
  hasCamera3D: boolean;
  warnings: string[];
}

export interface AepImportResult {
  project: Project;
  missingMediaPlaceholders: MediaItem[];
  stats: AepImportStats;
}

export interface AepParseOptions {
  existingMedia?: MediaItem[];
}

const VALID_FPS: FPSOption[] = [24, 25, 30, 50, 60];
const LAYER_COLORS = ['#22d3ee', '#a3e635', '#3b82f6', '#f472b6', '#fbbf24', '#a78bfa'];

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function snapFps(rawFps: number): FPSOption {
  if (!Number.isFinite(rawFps) || rawFps <= 0) return 30;
  let best: FPSOption = 30;
  let bestDiff = Infinity;
  for (const fps of VALID_FPS) {
    const diff = Math.abs(rawFps - fps);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = fps;
    }
  }
  return best;
}

function inferResolutionPreset(width: number, height: number): ResolutionPresetId {
  if (width === 1280 && height === 720) return '720p';
  if (width === 1920 && height === 1080) return '1080p';
  if (width === 3840 && height === 2160) return '4k';
  if (width === 1080 && height === 1920) return 'vertical_9_16';
  if (width === 1080 && height === 1080) return 'square_1_1';
  return 'custom';
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/**
 * Pure-TS XML chunk parser for Adobe After Effects XML (.aepx) project files.
 * Works identically in browser and Node.js (node:test) without needing DOMParser.
 */
function parseAepxXmlToRiffTree(xmlText: string): {
  rootChunks: RiffChunk[];
  extraAttrs: WeakMap<RiffChunk, Record<string, string>>;
} {
  const enc = new TextEncoder();
  const extraAttrs = new WeakMap<RiffChunk, Record<string, string>>();
  const stack: Array<{ tag: string; chunk: RiffChunk; textParts: string[] }> = [];
  const topLevel: RiffChunk[] = [];

  const CONTAINER_TAGS = new Set([
    'AfterEffectsProject',
    'Fold',
    'Item',
    'Layr',
    'tdgp',
    'tdbs',
    'Kfrm',
    'list',
    'List',
    'head',
    'Effx',
    'Prop',
    'CmrO',
    'CLyr',
    'Pin',
    'Opti',
    'Soli',
    'fRef',
    'fileReference',
  ]);

  const tagRegex = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z0-9_:-]+)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const parseAttrs = (raw: string): Record<string, string> => {
    const attrs: Record<string, string> = {};
    const attrRe = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(raw)) !== null) {
      attrs[am[1]] = decodeXmlEntities(am[2] ?? am[3] ?? '');
    }
    return attrs;
  };

  while ((match = tagRegex.exec(xmlText)) !== null) {
    if (match.index > lastIndex && stack.length > 0) {
      const textSeg = xmlText.slice(lastIndex, match.index);
      if (textSeg.trim().length > 0) {
        stack[stack.length - 1].textParts.push(decodeXmlEntities(textSeg.trim()));
      }
    }
    lastIndex = tagRegex.lastIndex;

    if (match[1] !== undefined) {
      if (stack.length > 0) {
        stack[stack.length - 1].textParts.push(match[1]);
      }
      continue;
    }
    if (match[3] === undefined) continue; // comment or <?xml ...?>

    const isClose = match[2] === '/';
    const tag = match[3];
    const attrStr = match[4] || '';
    const isSelfClose = match[5] === '/';

    if (!isClose) {
      const attrs = parseAttrs(attrStr);
      const isContainer = CONTAINER_TAGS.has(tag) && !attrs.bdata;
      const bytes = attrs.bdata ? hexToBytes(attrs.bdata) : new Uint8Array(0);
      const chunkId = isContainer && tag !== 'AfterEffectsProject' ? 'LIST' : tag.slice(0, 4);
      const chunk: RiffChunk = {
        id: chunkId,
        listType: isContainer ? tag.slice(0, 4) : undefined,
        offset: 0,
        size: bytes.byteLength,
        data: bytes,
        children: [],
      };
      if (Object.keys(attrs).length > 0) {
        extraAttrs.set(chunk, attrs);
      }

      if (isSelfClose) {
        if (stack.length > 0) {
          stack[stack.length - 1].chunk.children.push(chunk);
        } else {
          topLevel.push(chunk);
        }
      } else {
        stack.push({ tag, chunk, textParts: [] });
      }
    } else {
      // Pop matching open tag cleanly even if malformed inner tags appeared
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          const popped = stack.splice(i, 1)[0];
          const textVal = popped.textParts.join('');
          if (popped.chunk.data.byteLength === 0 && textVal.length > 0) {
            popped.chunk.data = enc.encode(textVal);
            popped.chunk.size = popped.chunk.data.byteLength;
          }
          if (stack.length > 0) {
            stack[stack.length - 1].chunk.children.push(popped.chunk);
          } else {
            topLevel.push(popped.chunk);
          }
          break;
        }
      }
    }
  }

  // If AfterEffectsProject is single root, unwrap its children as root chunks
  if (
    topLevel.length === 1 &&
    topLevel[0].listType === 'Afte' &&
    topLevel[0].children.length > 0
  ) {
    return { rootChunks: topLevel[0].children, extraAttrs };
  }
  return { rootChunks: topLevel, extraAttrs };
}

function readInt32Safe(dv: DataView, offset: number, le: boolean): number {
  if (offset < 0 || offset + 4 > dv.byteLength) return 0;
  return dv.getInt32(offset, le);
}

function readUint32Safe(dv: DataView, offset: number, le: boolean): number {
  if (offset < 0 || offset + 4 > dv.byteLength) return 0;
  return dv.getUint32(offset, le);
}

function readUint16Safe(dv: DataView, offset: number, le: boolean): number {
  if (offset < 0 || offset + 2 > dv.byteLength) return 0;
  return dv.getUint16(offset, le);
}

function toHexColor(r: number, g: number, b: number): string {
  const c = (n: number) => clampNum(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function normalizeFilename(pathOrName: string): string {
  const clean = pathOrName.replace(/\\/g, '/').split('/').pop() || pathOrName;
  return clean.trim().toLowerCase();
}

function inferMediaKindFromPath(pathStr: string): MediaKind {
  const lower = pathStr.toLowerCase();
  if (/\.(mp3|wav|m4a|aac|ogg|opus|flac|aif|aiff|wma)$/i.test(lower)) return 'audio';
  if (/\.(png|jpg|jpeg|webp|gif|bmp|tiff|tif|psd|ai|svg|heic|exr|dpx)$/i.test(lower)) return 'image';
  return 'video';
}

function findFirstStringInSubtree(
  node: RiffChunk,
  extraAttrs: WeakMap<RiffChunk, Record<string, string>>
): string {
  const attrs = extraAttrs.get(node);
  if (attrs?.name) return attrs.name;
  for (const child of node.children) {
    if (child.id === 'Utf8' || child.id === 'utf8' || child.id === 'stri' || child.id === 'tdsn') {
      const strs = decodeStringsFromChunk(child.data);
      if (strs[0]) return strs[0];
    }
    const cAttrs = extraAttrs.get(child);
    if (cAttrs?.name) return cAttrs.name;
  }
  return '';
}

function findFilePathInItem(
  itemChunk: RiffChunk,
  extraAttrs: WeakMap<RiffChunk, Record<string, string>>
): string {
  let found = '';
  const walk = (n: RiffChunk) => {
    if (found) return;
    const attrs = extraAttrs.get(n);
    if (attrs?.fullpath) {
      found = attrs.fullpath;
      return;
    }
    if (n.id === 'alas' && n.data.byteLength > 0) {
      const raw = new TextDecoder('utf-8', { fatal: false }).decode(n.data);
      try {
        const parsed = JSON.parse(raw.replace(/\0+$/, ''));
        if (parsed && typeof parsed.fullpath === 'string' && parsed.fullpath.trim()) {
          found = parsed.fullpath.trim();
          return;
        }
      } catch {
        const pathMatch = raw.match(/(?:[A-Za-z]:\\|\/)[^\0"\r\n<>]{2,260}/);
        if (pathMatch) {
          found = pathMatch[0];
          return;
        }
      }
    }
    if ((n.id === 'fRef' || n.id === 'Pin ') && n.data.byteLength > 4) {
      const strs = decodeStringsFromChunk(n.data).filter((s) => s.includes('.') || s.includes('/'));
      if (strs[0]) {
        found = strs[0];
        return;
      }
    }
    for (const ch of n.children) walk(ch);
  };
  walk(itemChunk);
  return found;
}

interface ParsedCompHeader {
  width: number;
  height: number;
  fps: FPSOption;
  timeScale: number;
  duration: number;
  backgroundColor: string;
}

function parseCompHeader(
  cdtaChunk: RiffChunk | undefined,
  le: boolean,
  extraAttrs: WeakMap<RiffChunk, Record<string, string>>
): ParsedCompHeader {
  const defaults: ParsedCompHeader = {
    width: 1920,
    height: 1080,
    fps: 30,
    timeScale: 30000,
    duration: 10,
    backgroundColor: '#050608',
  };
  if (!cdtaChunk) return defaults;

  const attrs = extraAttrs.get(cdtaChunk);
  if (attrs) {
    const aw = Number(attrs.width);
    const ah = Number(attrs.height);
    const afps = Number(attrs.frameRate || attrs.fps);
    const adur = Number(attrs.duration);
    if (aw >= 16 && ah >= 16) {
      return {
        width: clampNum(Math.round(aw), 128, 7680),
        height: clampNum(Math.round(ah), 128, 7680),
        fps: Number.isFinite(afps) ? snapFps(afps) : 30,
        timeScale: 30000,
        duration: Number.isFinite(adur) && adur > 0.1 ? clampNum(adur, 0.5, 600) : 10,
        backgroundColor: attrs.bgColor || '#050608',
      };
    }
  }

  const d = cdtaChunk.data;
  if (d.byteLength < 16) return defaults;
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);

  // Check for compact/explicit ALTEO or AE CDta encodings
  let width = 1920;
  let height = 1080;
  let fps: FPSOption = 30;
  let timeScale = 30000;
  let duration = 10;
  let backgroundColor = '#050608';

  // Standard AE CDta (CC / CS6, ~150+ bytes):
  // timeScale is typically uint32 at offset 4 (e.g. 24000, 29970, 30000, 60000, 600)
  // duration numerator is around offset 36 or 40, width/height around 140..143 (uint16) or 132..139
  const tsCandidate = readUint32Safe(dv, 4, le);
  if (tsCandidate >= 24 && tsCandidate <= 1200000) {
    timeScale = tsCandidate;
  }

  // Known width/height offsets across AE versions (CS4-CC 2024 & synthetic headers)
  const dimCandidates: Array<[number, number, 'u16' | 'u32']> = [
    [140, 142, 'u16'],
    [136, 138, 'u16'],
    [132, 136, 'u32'],
    [8, 12, 'u32'],
    [0, 2, 'u16'],
  ];

  const isReasonableDimPair = (w: number, h: number) =>
    w >= 160 && w <= 7680 && h >= 160 && h <= 7680 && w / h >= 0.25 && w / h <= 4.0;

  let matchedDim = false;
  for (const [ox, oy, kind] of dimCandidates) {
    if (kind === 'u16' && oy + 2 <= d.byteLength) {
      const w = readUint16Safe(dv, ox, le);
      const h = readUint16Safe(dv, oy, le);
      // Prefer standard or non-trivial dimensions (avoid reading flag=1,1 or 256,256 noise)
      if (isReasonableDimPair(w, h) && (w >= 320 || h >= 320)) {
        width = w;
        height = h;
        matchedDim = true;
        break;
      }
    } else if (kind === 'u32' && oy + 4 <= d.byteLength) {
      const w = readUint32Safe(dv, ox, le);
      const h = readUint32Safe(dv, oy, le);
      if (isReasonableDimPair(w, h) && (w >= 320 || h >= 320)) {
        width = w;
        height = h;
        matchedDim = true;
        break;
      }
    }
  }

  // Try extracting fps from uint16 numerator at offsets 52 / 56 / 120 / 128 or from timeScale
  const fpsOffsets = [120, 124, 52, 56, 48];
  let foundFps = false;
  for (const off of fpsOffsets) {
    if (off + 2 <= d.byteLength) {
      const val = readUint16Safe(dv, off, le);
      if (val >= 12 && val <= 240) {
        fps = snapFps(val);
        foundFps = true;
        break;
      }
    }
  }
  if (!foundFps && timeScale >= 24 && timeScale <= 120000) {
    if (timeScale >= 1000) fps = snapFps(timeScale / 1000);
    else if (timeScale <= 240) fps = snapFps(timeScale);
  }

  // Extract duration ticks using timeScale
  const durOffsets = [40, 36, 44, 32, 16];
  for (const off of durOffsets) {
    if (off + 4 <= d.byteLength) {
      const ticks = readUint32Safe(dv, off, le);
      if (ticks > 0 && timeScale > 0) {
        const secs = ticks / timeScale;
        if (secs >= 0.5 && secs <= 600) {
          duration = Number(secs.toFixed(3));
          break;
        }
      }
    }
  }

  // Background color bytes (often around offset 114..116 or 148..150)
  if (matchedDim && d.byteLength >= 152) {
    const r = d[149];
    const g = d[150];
    const b = d[151];
    if (r + g + b > 0 && r + g + b <= 765) {
      backgroundColor = toHexColor(r, g, b);
    }
  }

  return { width, height, fps, timeScale, duration, backgroundColor };
}

interface ParsedLayerHeader {
  layerId: number;
  sourceItemId: number;
  parentIdNum: number;
  inPoint: number;
  outPoint: number;
  startTime: number;
  is3D: boolean;
  visible: boolean;
  solo: boolean;
  locked: boolean;
  isAdjustment: boolean;
  layerKindHint: 'av' | 'light' | 'camera' | 'text' | 'shape' | 'null';
  blendMode: BlendMode;
  colorTag: string;
}

function parseLayerHeader(
  ldtaChunk: RiffChunk | undefined,
  timeScale: number,
  le: boolean,
  layerIndex: number,
  extraAttrs: WeakMap<RiffChunk, Record<string, string>>
): ParsedLayerHeader {
  const defaults: ParsedLayerHeader = {
    layerId: layerIndex + 1,
    sourceItemId: 0,
    parentIdNum: 0,
    inPoint: 0,
    outPoint: 10,
    startTime: 0,
    is3D: false,
    visible: true,
    solo: false,
    locked: false,
    isAdjustment: false,
    layerKindHint: 'av',
    blendMode: 'normal',
    colorTag: LAYER_COLORS[layerIndex % LAYER_COLORS.length],
  };
  if (!ldtaChunk) return defaults;

  const attrs = extraAttrs.get(ldtaChunk);
  if (attrs && (attrs.inPoint !== undefined || attrs.is3D !== undefined)) {
    const inPt = Number(attrs.inPoint);
    const outPt = Number(attrs.outPoint);
    return {
      ...defaults,
      layerId: Number(attrs.layerId) || defaults.layerId,
      sourceItemId: Number(attrs.sourceId) || 0,
      parentIdNum: Number(attrs.parentId) || 0,
      inPoint: Number.isFinite(inPt) ? Math.max(0, inPt) : 0,
      outPoint: Number.isFinite(outPt) && outPt > 0 ? outPt : 10,
      startTime: Number(attrs.startTime) || 0,
      is3D: attrs.is3D === '1' || attrs.is3D === 'true',
      visible: attrs.visible !== '0' && attrs.visible !== 'false',
      solo: attrs.solo === '1' || attrs.solo === 'true',
      locked: attrs.locked === '1' || attrs.locked === 'true',
      isAdjustment: attrs.adjustment === '1' || attrs.adjustment === 'true',
      layerKindHint: (attrs.kind as ParsedLayerHeader['layerKindHint']) || 'av',
      blendMode: (attrs.blendMode as BlendMode) || 'normal',
    };
  }

  const d = ldtaChunk.data;
  if (d.byteLength < 12) return defaults;
  const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);

  const safeScale = timeScale > 0 ? timeScale : 30000;
  const layerId = readUint32Safe(dv, 0, le) || defaults.layerId;

  // Timing ticks in AE ldta: startTime / inPoint / outPoint
  let startTime = 0;
  let inPoint = 0;
  let outPoint = 10;

  if (d.byteLength >= 48) {
    // AE ldta stores layer inPoint/outPoint around offsets 12..35 in ticks or timeScale units
    const stTicks = readInt32Safe(dv, 12, le);
    const inTicks = readInt32Safe(dv, 20, le);
    const durTicks = readInt32Safe(dv, 28, le);
    const stSec = stTicks / safeScale;
    const inSec = inTicks / safeScale;
    const durSec = durTicks / safeScale;
    if (Number.isFinite(inSec) && inSec >= 0 && inSec < 600) {
      inPoint = Number(inSec.toFixed(3));
    }
    if (Number.isFinite(durSec) && durSec >= 0.1 && durSec <= 600) {
      outPoint = Number((inPoint + durSec).toFixed(3));
    }
    if (Number.isFinite(stSec) && Math.abs(stSec) < 600) {
      startTime = Number(stSec.toFixed(3));
    }
  }

  let sourceItemId = 0;
  let parentIdNum = 0;
  if (d.byteLength >= 68) {
    sourceItemId = readUint32Safe(dv, 64, le);
  }
  if (d.byteLength >= 120) {
    parentIdNum = readUint32Safe(dv, 116, le);
  }

  // Flags bitmask (in AE ldta flags sits around bytes 52..55 or compact flags at byte 8..11)
  const flags = d.byteLength >= 56 ? readUint32Safe(dv, 52, le) : readUint32Safe(dv, 8, le);
  const visible = d.byteLength >= 56 ? (flags & 0x01) !== 0 || flags === 0 : true;
  const locked = (flags & 0x20) !== 0;
  const solo = (flags & 0x40) !== 0;
  const isAdjustment = (flags & 0x400) !== 0;
  const is3D = (flags & 0x20000) !== 0 || (flags & 0x02) !== 0 && d.byteLength < 56;

  // AE layerType byte (around offset 59 or 63): 0=AV, 1=Light, 2=Camera, 3=Text, 4=Vector/Shape
  let layerKindHint: ParsedLayerHeader['layerKindHint'] = 'av';
  if (d.byteLength >= 64) {
    const ltypeByte = d[63];
    if (ltypeByte === 1) layerKindHint = 'light';
    else if (ltypeByte === 2) layerKindHint = 'camera';
    else if (ltypeByte === 3) layerKindHint = 'text';
    else if (ltypeByte === 4) layerKindHint = 'shape';
  }

  const blendByte = d.byteLength >= 76 ? d[75] : 0;
  const blendMode: BlendMode =
    blendByte === 2
      ? 'multiply'
      : blendByte === 7
      ? 'screen'
      : blendByte === 13
      ? 'overlay'
      : blendByte === 6
      ? 'lighter'
      : 'normal';

  return {
    layerId,
    sourceItemId,
    parentIdNum: parentIdNum === layerId ? 0 : parentIdNum,
    inPoint,
    outPoint: Math.max(inPoint + 0.1, outPoint),
    startTime,
    is3D,
    visible,
    solo,
    locked,
    isAdjustment,
    layerKindHint,
    blendMode,
    colorTag: LAYER_COLORS[layerIndex % LAYER_COLORS.length],
  };
}

function ldatToKeyframes(
  kfs: ParsedLdatKeyframe[],
  dimIndex = 0,
  mapValue?: (v: number) => number
): Keyframe[] {
  const mapped: Keyframe[] = kfs.map((k, i) => {
    const rawVal = k.values[dimIndex] ?? k.values[0] ?? 0;
    const val = mapValue ? mapValue(rawVal) : rawVal;
    return {
      id: `kf_aep_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      time: Math.max(0, Number(k.time.toFixed(4))),
      value: Number(val.toFixed(3)),
      interpolation: k.interpolation,
      bezier: k.bezier ? ([...k.bezier] as BezierHandles) : [...INTERPOLATION_PRESETS[k.interpolation].bezier],
    };
  });
  return sortKeyframes(mapped);
}

function extractTextContentFromLayer(layerChunk: RiffChunk): string {
  let found = '';
  const walk = (n: RiffChunk) => {
    if (found) return;
    if (n.id === 'tdmn') {
      const m = decodeStringsFromChunk(n.data)[0] || '';
      if (/ADBE Text Document/i.test(m)) {
        // Check sibling/parent children for bdat / Utf8 text
        return;
      }
    }
    if (n.listType === 'bdat' || n.id === 'bdat' || n.id === 'Utf8' || n.id === 'utf8') {
      const raw = new TextDecoder('utf-8', { fatal: false }).decode(n.data);
      // Clean control bytes around AE bdat text document COS dictionary ("/0 (Hello World)")
      const cosMatch = raw.match(/\/0\s*\(([^)]{1,240})\)/);
      if (cosMatch && cosMatch[1].trim()) {
        found = cosMatch[1].trim();
        return;
      }
      const strings = decodeStringsFromChunk(n.data).filter(
        (s) =>
          s.length >= 1 &&
          !/^(ADBE|tdmn|tdsn|bdat|0x)/i.test(s) &&
          !/^[\d.,\s-]+$/.test(s)
      );
      if (strings[0] && (n.id === 'bdat' || n.id === 'Utf8' || n.id === 'utf8')) {
        found = strings[0];
        return;
      }
    }
    for (const ch of n.children) walk(ch);
  };

  // Prefer inside ADBE Text Properties subtree first
  const textGroup = findSubtreeByMatchName(layerChunk, /ADBE Text Properties|ADBE Text Document/i);
  if (textGroup) walk(textGroup);
  return found;
}

function findSubtreeByMatchName(node: RiffChunk, pattern: RegExp): RiffChunk | null {
  for (const child of node.children) {
    if (child.id === 'tdmn') {
      const name = decodeStringsFromChunk(child.data)[0] || '';
      if (pattern.test(name)) return node;
    }
    const deeper = findSubtreeByMatchName(child, pattern);
    if (deeper) return deeper;
  }
  return null;
}

function containsMatchName(node: RiffChunk, pattern: RegExp): boolean {
  return findSubtreeByMatchName(node, pattern) !== null;
}

interface ExtractedItem {
  id: number;
  kind: 'folder' | 'comp' | 'footage' | 'solid';
  name: string;
  chunk: RiffChunk;
  filePath?: string;
  solidColor?: string;
  width?: number;
  height?: number;
}

function collectItems(
  rootChunks: RiffChunk[],
  le: boolean,
  extraAttrs: WeakMap<RiffChunk, Record<string, string>>
): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  let fallbackId = 100;

  const walk = (node: RiffChunk) => {
    if (node.listType === 'Item') {
      const idta = node.children.find((c) => c.id === 'idta');
      const attrs = extraAttrs.get(node) || (idta ? extraAttrs.get(idta) : undefined);
      let itemId = fallbackId++;
      let kind: ExtractedItem['kind'] = 'footage';

      if (idta && idta.data.byteLength >= 2) {
        const dv = new DataView(idta.data.buffer, idta.data.byteOffset, idta.data.byteLength);
        const typeCode = readUint16Safe(dv, 0, le);
        if (idta.data.byteLength >= 20) {
          const idCand = readUint32Safe(dv, 16, le);
          if (idCand > 0 && idCand < 10_000_000) itemId = idCand;
        } else if (idta.data.byteLength >= 8) {
          const idCand = readUint32Safe(dv, 4, le);
          if (idCand > 0 && idCand < 10_000_000) itemId = idCand;
        }
        if (typeCode === 1) kind = 'folder';
        else if (typeCode === 4) kind = 'comp';
        else if (typeCode === 7) kind = 'footage';
      }

      const hasCdta = node.children.some((c) => c.id === 'CDta');
      const hasLayr = node.children.some((c) => c.listType === 'Layr');
      const hasFold = node.children.some((c) => c.listType === 'Fold');
      if (hasCdta || hasLayr) kind = 'comp';
      else if (hasFold) kind = 'folder';

      if (attrs?.itemType === 'comp') kind = 'comp';
      else if (attrs?.itemType === 'folder') kind = 'folder';

      const name =
        findFirstStringInSubtree(node, extraAttrs) ||
        (kind === 'comp' ? `AE Comp ${items.length + 1}` : `Footage ${items.length + 1}`);

      const soli = node.children.find((c) => c.id === 'Soli') || node.children.find((c) => c.listType === 'Soli');
      let solidColor: string | undefined;
      if (soli && soli.data.byteLength >= 4) {
        solidColor = toHexColor(soli.data[1] ?? 18, soli.data[2] ?? 24, soli.data[3] ?? 38);
        if (kind === 'footage') kind = 'solid';
      }

      const filePath = findFilePathInItem(node, extraAttrs);
      items.push({ id: itemId, kind, name, chunk: node, filePath, solidColor });

      if (kind === 'folder') {
        for (const ch of node.children) walk(ch);
      }
      return;
    }

    for (const ch of node.children) walk(ch);
  };

  for (const r of rootChunks) walk(r);
  return items;
}

function buildCompositionFromItem(
  item: ExtractedItem,
  allItemsById: Map<number, ExtractedItem>,
  footageMediaByItemId: Map<number, MediaItem>,
  compListByItemId: Map<number, string>,
  compId: string,
  le: boolean,
  extraAttrs: WeakMap<RiffChunk, Record<string, string>>,
  warnings: string[]
): {
  comp: Composition;
  layer3DCount: number;
  effectCount: number;
  keyframeCount: number;
  textLayerCount: number;
  hasCamera3D: boolean;
} {
  const cdtaChunk = item.chunk.children.find((c) => c.id === 'CDta');
  const header = parseCompHeader(cdtaChunk, le, extraAttrs);
  const layrNodes = item.chunk.children.filter((c) => c.listType === 'Layr');

  const compCamera = createDefaultCameraState();
  let hasCamera3D = false;
  let layer3DCount = 0;
  let effectCount = 0;
  let keyframeCount = 0;
  let textLayerCount = 0;

  const aeLayerIdToAlteoId = new Map<number, string>();
  const pendingParents: Array<{ layerIndex: number; aeParentId: number }> = [];
  const layers: Layer[] = [];

  for (let idx = 0; idx < layrNodes.length; idx++) {
    const layrChunk = layrNodes[idx];
    const ldtaChunk = layrChunk.children.find((c) => c.id === 'ldta');
    const hdr = parseLayerHeader(ldtaChunk, header.timeScale, le, idx, extraAttrs);
    const layerName = findFirstStringInSubtree(layrChunk, extraAttrs) || `AE Layer ${idx + 1}`;

    const isText = hdr.layerKindHint === 'text' || containsMatchName(layrChunk, /ADBE Text Properties|ADBE Text Document/i);
    const isShape = hdr.layerKindHint === 'shape' || containsMatchName(layrChunk, /ADBE Root Vectors Group/i);
    const isCamera = hdr.layerKindHint === 'camera' || containsMatchName(layrChunk, /ADBE Camera Options Group/i);

    const sourceItem = hdr.sourceItemId ? allItemsById.get(hdr.sourceItemId) : undefined;
    const mappedMedia = hdr.sourceItemId ? footageMediaByItemId.get(hdr.sourceItemId) : undefined;

    // Handle Camera layer -> map directly into Composition's 3D Camera rig
    if (isCamera) {
      hasCamera3D = true;
      const walkCameraStreams = (node: RiffChunk, inheritedMatchName = '') => {
        const tdmnOwn = node.children
          .filter((c) => c.id === 'tdmn')
          .flatMap((c) => decodeStringsFromChunk(c.data))[0];
        const own = tdmnOwn || inheritedMatchName;
        if (own) {
          const { staticVals, parsedKfs } = collectStreamDataFromSubtree(node, le);
          if (/ADBE Position/i.test(own)) {
            const cx = staticVals[0] ?? header.width / 2;
            const cy = staticVals[1] ?? header.height / 2;
            const cz = staticVals[2] ?? 0;
            const offX = cx - header.width / 2;
            const offY = cy - header.height / 2;
            // In AE camera default Z sits negative relative to focus (~ -1300px); convert offset smoothly
            compCamera.x = {
              value: Math.round(offX),
              keyframes: parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0, (v) => v - header.width / 2) : [],
            };
            compCamera.y = {
              value: Math.round(offY),
              keyframes: parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 1, (v) => v - header.height / 2) : [],
            };
            compCamera.z = {
              value: Math.round(clampNum(cz < -300 ? cz + 1200 : cz, -1200, 1200)),
              keyframes:
                parsedKfs.length > 0 && (parsedKfs[0]?.values.length || 0) >= 3
                  ? ldatToKeyframes(parsedKfs, 2, (v) => clampNum(v < -300 ? v + 1200 : v, -1200, 1200))
                  : [],
            };
            keyframeCount += compCamera.x.keyframes.length + compCamera.y.keyframes.length + (compCamera.z?.keyframes.length || 0);
          } else if (/ADBE Rotate X/i.test(own)) {
            compCamera.rotX = {
              value: clampNum(staticVals[0] ?? 0, -180, 180),
              keyframes: parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [],
            };
          } else if (/ADBE Rotate Y/i.test(own)) {
            compCamera.rotY = {
              value: clampNum(staticVals[0] ?? 0, -180, 180),
              keyframes: parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [],
            };
          } else if (/ADBE Rotate Z/i.test(own)) {
            compCamera.rotZ = {
              value: clampNum(staticVals[0] ?? 0, -360, 360),
              keyframes: parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [],
            };
          } else if (/ADBE Camera Zoom/i.test(own)) {
            const camZoomPx = staticVals[0] ?? header.width;
            const fovDeg =
              camZoomPx > 50
                ? clampNum((2 * Math.atan(header.height / (2 * camZoomPx)) * 180) / Math.PI, 15, 120)
                : 50;
            compCamera.fov = {
              value: Number(fovDeg.toFixed(1)),
              keyframes: [],
            };
          }
        }
        let pending = '';
        for (const ch of node.children) {
          if (ch.id === 'tdmn') {
            pending = decodeStringsFromChunk(ch.data)[0] || '';
          } else if (ch.id === 'LIST' && ch.listType === 'tdbs' && pending) {
            walkCameraStreams(ch, pending);
            pending = '';
          } else if (ch.id === 'LIST') {
            pending = '';
            walkCameraStreams(ch);
          }
        }
      };
      walkCameraStreams(layrChunk);
      continue;
    }

    // Determine ALTEO LayerType
    let layerType: LayerType = 'solid';
    if (hdr.isAdjustment) {
      layerType = 'adjustment';
    } else if (isText) {
      layerType = 'text';
      textLayerCount += 1;
    } else if (isShape) {
      layerType = 'shape';
    } else if (mappedMedia) {
      layerType =
        mappedMedia.kind === 'audio'
          ? 'audio'
          : mappedMedia.kind === 'image'
          ? 'image'
          : 'video';
    } else if (sourceItem?.kind === 'comp') {
      layerType = 'precomp';
    } else if (sourceItem?.kind === 'solid') {
      layerType = 'solid';
    } else if (/null/i.test(layerName)) {
      layerType = 'null';
    }

    const layer = createDefaultLayer(layerType, header.width, header.height, header.duration, {
      name: layerName,
      inPoint: hdr.inPoint,
      outPoint: Math.max(hdr.inPoint + 0.1, hdr.outPoint),
      startTime: hdr.startTime,
      visible: hdr.visible,
      solo: hdr.solo,
      locked: hdr.locked,
      blendMode: hdr.blendMode,
      colorTag: hdr.colorTag,
      mediaId: mappedMedia?.id,
      solidColor: sourceItem?.solidColor,
      precompId:
        sourceItem && sourceItem.kind === 'comp'
          ? compListByItemId.get(sourceItem.id)
          : undefined,
    });

    if (isText) {
      const textStr = extractTextContentFromLayer(layrChunk);
      layer.text = {
        ...layer.text!,
        content: textStr || layerName,
        fontFamily: 'Outfit',
        fontSize: Math.round(clampNum(header.height * 0.08, 36, 180)),
        color: '#ffffff',
        preset: 'none',
      };
    }

    aeLayerIdToAlteoId.set(hdr.layerId, layer.id);
    if (hdr.parentIdNum > 0) {
      pendingParents.push({ layerIndex: layers.length, aeParentId: hdr.parentIdNum });
    }

    // Walk Transform, Effect Parade, and Time Remapping inside the layer chunk
    let detected3D = hdr.is3D;
    const seenEffectTypes = new Set<EffectType>();
    const effectByType = new Map<EffectType, EffectInstance>();

    const setPropStaticAndKfs = (
      key: AnimatablePropertyKey,
      val: number | undefined,
      kfs: Keyframe[]
    ) => {
      const existing: AnimatedProperty = layer.properties[key] || { value: 0, keyframes: [] };
      const finalVal = val !== undefined && Number.isFinite(val) ? val : existing.value;
      layer.properties[key] = {
        value: kfs.length > 0 ? kfs[0].value : finalVal,
        keyframes: kfs,
      };
      keyframeCount += kfs.length;
    };

    const ensureEffectParam = (
      fxType: EffectType,
      sourceMatchName: string,
      paramKey: string,
      staticVal: number | undefined,
      parsedKfs: ParsedLdatKeyframe[]
    ) => {
      const def = getEffectDefinition(fxType);
      if (!def) return;
      const spec = def.params.find((p) => p.key === paramKey) || def.params[0];
      if (!spec) return;

      let fx = effectByType.get(fxType);
      if (!fx) {
        fx = createEffectInstance(fxType);
        layer.effects.push(fx);
        effectByType.set(fxType, fx);
        seenEffectTypes.add(fxType);
        effectCount += 1;
      }
      if (staticVal !== undefined && Number.isFinite(staticVal)) {
        fx.params[spec.key] = clampNum(staticVal, spec.min, spec.max);
      }
      if (parsedKfs.length > 0) {
        const kfs = ldatToKeyframes(parsedKfs, 0, (v) => clampNum(v, spec.min, spec.max));
        layer.properties[`effect:${fx.id}:${spec.key}`] = {
          value: fx.params[spec.key],
          keyframes: kfs,
        };
        keyframeCount += kfs.length;
      }
    };

    const processLayerStream = (matchName: string, streamNode: RiffChunk) => {
      const { staticVals, parsedKfs, expressions } = collectStreamDataFromSubtree(streamNode, le);
      const exprBytes = expressions.find((b) => detectWiggleExpression(b) !== null);
      const wig = exprBytes ? detectWiggleExpression(exprBytes) : null;

      if (/^ADBE Position_0$/i.test(matchName)) {
        const kfs = parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [];
        setPropStaticAndKfs('posX', staticVals[0], kfs);
        return;
      }
      if (/^ADBE Position_1$/i.test(matchName)) {
        const kfs = parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [];
        setPropStaticAndKfs('posY', staticVals[0], kfs);
        return;
      }
      if (/^ADBE Position_2$/i.test(matchName)) {
        const kfs = parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [];
        setPropStaticAndKfs('posZ', staticVals[0], kfs);
        if ((staticVals[0] && Math.abs(staticVals[0]) > 0.1) || kfs.length > 0) detected3D = true;
        return;
      }
      if (/ADBE Position|ADBE Geometry2-0002/i.test(matchName)) {
        if (parsedKfs.length > 0) {
          setPropStaticAndKfs('posX', staticVals[0], ldatToKeyframes(parsedKfs, 0));
          if ((parsedKfs[0]?.values.length || 0) >= 2) {
            setPropStaticAndKfs('posY', staticVals[1], ldatToKeyframes(parsedKfs, 1));
          }
          if ((parsedKfs[0]?.values.length || 0) >= 3) {
            const zKfs = ldatToKeyframes(parsedKfs, 2);
            setPropStaticAndKfs('posZ', staticVals[2], zKfs);
            if (zKfs.some((k) => Math.abs(k.value) > 0.1)) detected3D = true;
          }
        } else if (staticVals.length > 0) {
          setPropStaticAndKfs('posX', staticVals[0], []);
          if (staticVals.length >= 2) setPropStaticAndKfs('posY', staticVals[1], []);
          if (staticVals.length >= 3) {
            setPropStaticAndKfs('posZ', staticVals[2], []);
            if (Math.abs(staticVals[2]) > 0.1) detected3D = true;
          }
        } else if (wig) {
          const baseX = layer.properties.posX?.value ?? header.width / 2;
          const baseY = layer.properties.posY?.value ?? header.height / 2;
          const kx = buildWiggleKeyframes(wig.freq, wig.amp, 1.4, 'delta').map((t, i) => ({
            id: `kf_wigx_${idx}_${i}`,
            time: t.timeOffset,
            value: Number((baseX + t.value).toFixed(2)),
            interpolation: t.interpolation,
            bezier: [...t.bezier] as BezierHandles,
          }));
          const ky = buildWiggleKeyframes(wig.freq * 1.15, wig.amp * 0.85, 1.4, 'delta').map((t, i) => ({
            id: `kf_wigy_${idx}_${i}`,
            time: t.timeOffset,
            value: Number((baseY + t.value).toFixed(2)),
            interpolation: t.interpolation,
            bezier: [...t.bezier] as BezierHandles,
          }));
          setPropStaticAndKfs('posX', baseX, kx);
          setPropStaticAndKfs('posY', baseY, ky);
        }
        return;
      }

      if (/^ADBE Anchor Point$/i.test(matchName)) {
        if (parsedKfs.length > 0) {
          setPropStaticAndKfs('anchorX', staticVals[0], ldatToKeyframes(parsedKfs, 0));
          if ((parsedKfs[0]?.values.length || 0) >= 2) {
            setPropStaticAndKfs('anchorY', staticVals[1], ldatToKeyframes(parsedKfs, 1));
          }
          if ((parsedKfs[0]?.values.length || 0) >= 3) {
            const az = ldatToKeyframes(parsedKfs, 2);
            setPropStaticAndKfs('anchorZ', staticVals[2], az);
            if (az.some((k) => Math.abs(k.value) > 0.1)) detected3D = true;
          }
        } else if (staticVals.length > 0) {
          // Only apply sane relative anchor offsets (AE footage layers store center coords w/2,h/2 as Anchor Point!)
          const ax = staticVals[0] ?? 0;
          const ay = staticVals[1] ?? 0;
          if (Math.abs(ax) <= 1000 && Math.abs(Math.abs(ax) - header.width / 2) > 4) {
            setPropStaticAndKfs('anchorX', ax, []);
          }
          if (Math.abs(ay) <= 1000 && Math.abs(Math.abs(ay) - header.height / 2) > 4) {
            setPropStaticAndKfs('anchorY', ay, []);
          }
          if (staticVals.length >= 3 && Math.abs(staticVals[2]) > 0.1 && Math.abs(staticVals[2]) <= 1500) {
            setPropStaticAndKfs('anchorZ', staticVals[2], []);
            detected3D = true;
          }
        }
        return;
      }

      if (/^ADBE Scale$/i.test(matchName)) {
        if (parsedKfs.length > 0) {
          setPropStaticAndKfs('scaleX', staticVals[0], ldatToKeyframes(parsedKfs, 0, (v) => clampNum(v, 0, 600)));
          const syKfs = ldatToKeyframes(parsedKfs, parsedKfs[0].values.length >= 2 ? 1 : 0, (v) =>
            clampNum(v, 0, 600)
          );
          setPropStaticAndKfs('scaleY', staticVals[1] ?? staticVals[0], syKfs);
        } else if (staticVals.length > 0) {
          const sx = clampNum(staticVals[0], 0, 600);
          const sy = clampNum(staticVals[1] ?? sx, 0, 600);
          if (sx > 0) setPropStaticAndKfs('scaleX', sx, []);
          if (sy > 0) setPropStaticAndKfs('scaleY', sy, []);
          if (Math.abs(sx - sy) > 0.2) layer.uniformScale = false;
        }
        return;
      }

      if (/^ADBE Rotate X$/i.test(matchName)) {
        const kfs = parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [];
        if ((staticVals[0] && Math.abs(staticVals[0]) > 0.1) || kfs.length > 0) detected3D = true;
        setPropStaticAndKfs('rotateX', staticVals[0], kfs);
        return;
      }
      if (/^ADBE Rotate Y$/i.test(matchName)) {
        const kfs = parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [];
        if ((staticVals[0] && Math.abs(staticVals[0]) > 0.1) || kfs.length > 0) detected3D = true;
        setPropStaticAndKfs('rotateY', staticVals[0], kfs);
        return;
      }
      if (/^ADBE Orientation$/i.test(matchName)) {
        if ((staticVals[0] && Math.abs(staticVals[0]) > 0.1) || (staticVals[1] && Math.abs(staticVals[1]) > 0.1)) {
          detected3D = true;
          if (staticVals[0] !== undefined) setPropStaticAndKfs('rotateX', staticVals[0], []);
          if (staticVals[1] !== undefined) setPropStaticAndKfs('rotateY', staticVals[1], []);
        }
        return;
      }
      if (/ADBE Rotate Z|ADBE Geometry2-0007/i.test(matchName)) {
        const kfs = parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0) : [];
        setPropStaticAndKfs('rotation', staticVals[0], kfs);
        return;
      }
      if (/ADBE Opacity/i.test(matchName)) {
        const kfs = parsedKfs.length > 0 ? ldatToKeyframes(parsedKfs, 0, (v) => clampNum(v, 0, 100)) : [];
        const val = staticVals[0] !== undefined ? clampNum(staticVals[0], 0, 100) : undefined;
        setPropStaticAndKfs('opacity', val, kfs);
        return;
      }
      if (/ADBE Time Remapping/i.test(matchName)) {
        layer.timeRemap = { ...layer.timeRemap, enabled: true, frameBlending: true, rampPreset: 'constant' };
        if (parsedKfs.length > 0) {
          const kfs = ldatToKeyframes(parsedKfs, 0, (v) => Math.max(0, v));
          setPropStaticAndKfs('timeRemap', staticVals[0] ?? 0, kfs);
        }
        return;
      }

      // Effect stream or effect group child parameter
      const childParamMatch = matchName.match(/-(\d{4})$/);
      const childParamNum = childParamMatch ? parseInt(childParamMatch[1], 10) : 0;

      if (/ADBE Brightness & Contrast/i.test(matchName)) {
        if (childParamNum === 1) ensureEffectParam('brightness', matchName, 'value', staticVals[0], parsedKfs);
        else if (childParamNum === 2) ensureEffectParam('contrast', matchName, 'value', staticVals[0], parsedKfs);
        else ensureEffectParam('brightness', matchName, 'value', staticVals[0], parsedKfs);
        return;
      }
      if (/ADBE Lumetri/i.test(matchName)) {
        ensureEffectParam('exposure', matchName, 'ev', staticVals[0] ?? 0.25, parsedKfs);
        return;
      }

      for (const rule of AE_EFFECT_MAPPINGS) {
        if (!rule.patterns.some((re) => re.test(matchName))) continue;
        const def = getEffectDefinition(rule.type);
        if (!seenEffectTypes.has(rule.type)) {
          seenEffectTypes.add(rule.type);
          const fx = createEffectInstance(rule.type);
          if (rule.mapParams) {
            Object.assign(fx.params, rule.mapParams(staticVals));
          }
          layer.effects.push(fx);
          effectByType.set(rule.type, fx);
          effectCount += 1;

          if (parsedKfs.length > 0 && def && def.params[0]) {
            const spec =
              childParamNum >= 1
                ? def.params[Math.min(def.params.length - 1, childParamNum - 1)]
                : def.params[0];
            const kfs = ldatToKeyframes(parsedKfs, 0, (v) => clampNum(v, spec.min, spec.max));
            layer.properties[`effect:${fx.id}:${spec.key}`] = {
              value: fx.params[spec.key],
              keyframes: kfs,
            };
            keyframeCount += kfs.length;
          }
        } else if (def && def.params.length > 0) {
          const existingFx = effectByType.get(rule.type);
          if (existingFx) {
            const pIdx = childParamNum >= 1 ? Math.min(def.params.length - 1, childParamNum - 1) : 0;
            const spec = def.params[pIdx];
            if (staticVals.length > 0 && Number.isFinite(staticVals[0])) {
              existingFx.params[spec.key] = clampNum(staticVals[0], spec.min, spec.max);
            }
            if (parsedKfs.length > 0) {
              const kfs = ldatToKeyframes(parsedKfs, 0, (v) => clampNum(v, spec.min, spec.max));
              layer.properties[`effect:${existingFx.id}:${spec.key}`] = {
                value: existingFx.params[spec.key],
                keyframes: kfs,
              };
              keyframeCount += kfs.length;
            }
          }
        }
        break;
      }
    };

    const walkLayerStreams = (chunk: RiffChunk) => {
      const tdmnOwn = chunk.children
        .filter((c) => c.id === 'tdmn')
        .flatMap((c) => decodeStringsFromChunk(c.data))[0];
      if (tdmnOwn) {
        processLayerStream(tdmnOwn, chunk);
      }

      let pendingSibling = '';
      for (const ch of chunk.children) {
        if (ch.id === 'tdmn') {
          const decoded = decodeStringsFromChunk(ch.data)[0] || '';
          pendingSibling = decoded === tdmnOwn ? '' : decoded;
        } else if (ch.id === 'LIST') {
          if (pendingSibling && ch.listType === 'tdbs') {
            processLayerStream(pendingSibling, ch);
            pendingSibling = '';
          } else if (ch.listType !== 'tdsn') {
            pendingSibling = '';
          }
          walkLayerStreams(ch);
        }
      }
    };

    walkLayerStreams(layrChunk);

    if (detected3D) {
      layer.is3D = true;
      layer3DCount += 1;
    }

    layers.push(layer);
  }

  // Link AE parent IDs cleanly to generated ALTEO layer IDs
  for (const { layerIndex, aeParentId } of pendingParents) {
    const parentAlteoId = aeLayerIdToAlteoId.get(aeParentId);
    const childLayer = layers[layerIndex];
    if (parentAlteoId && childLayer && parentAlteoId !== childLayer.id) {
      childLayer.parentId = parentAlteoId;
      const parentLayer = layers.find((l) => l.id === parentAlteoId);
      if (parentLayer) {
        childLayer.parentBindPos = {
          x: parentLayer.properties.posX?.value ?? header.width / 2,
          y: parentLayer.properties.posY?.value ?? header.height / 2,
          z: parentLayer.properties.posZ?.value ?? 0,
        };
      }
    }
  }

  // Re-ensure comp duration covers imported layers smoothly
  const maxLayerOut = Math.max(header.duration, ...layers.map((l) => l.outPoint), 1);

  if (layers.length === 0) {
    warnings.push(`Composition "${item.name}" contained no layers; added a default background solid.`);
    layers.push(
      createDefaultLayer('solid', header.width, header.height, header.duration, {
        name: `${item.name} Backdrop`,
        solidColor: header.backgroundColor,
      })
    );
  }

  const comp: Composition = {
    id: compId,
    name: item.name,
    width: header.width,
    height: header.height,
    resolutionPreset: inferResolutionPreset(header.width, header.height),
    fps: header.fps,
    duration: Number(clampNum(maxLayerOut, 0.5, 600).toFixed(3)),
    backgroundColor: header.backgroundColor,
    camera: compCamera,
    layers,
    beatMarkers: [],
  };

  return { comp, layer3DCount, effectCount, keyframeCount, textLayerCount, hasCamera3D };
}

export function parseAepBufferOrText(
  input: ArrayBuffer | string,
  fileName: string,
  opts: AepParseOptions = {}
): AepImportResult {
  const warnings: string[] = [];
  let rootChunks: RiffChunk[] = [];
  let extraAttrs = new WeakMap<RiffChunk, Record<string, string>>();
  let littleEndian = false;
  let format: 'aep-binary' | 'aepx-xml' = 'aep-binary';

  if (typeof input === 'string') {
    format = 'aepx-xml';
    const cleaned = input.trimStart().replace(/^\uFEFF/, '');
    if (!cleaned.includes('<')) {
      throw new Error('File is not a valid After Effects .aepx XML project.');
    }
    const parsedXml = parseAepxXmlToRiffTree(cleaned);
    rootChunks = parsedXml.rootChunks;
    extraAttrs = parsedXml.extraAttrs;
  } else {
    const bytes = new Uint8Array(input);
    const prefix = new TextDecoder('utf-8', { fatal: false })
      .decode(bytes.subarray(0, Math.min(256, bytes.byteLength)))
      .trimStart()
      .replace(/^\uFEFF/, '');

    if (prefix.startsWith('<?xml') || prefix.includes('<AfterEffectsProject')) {
      format = 'aepx-xml';
      const fullXml = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const parsedXml = parseAepxXmlToRiffTree(fullXml);
      rootChunks = parsedXml.rootChunks;
      extraAttrs = parsedXml.extraAttrs;
    } else {
      const rootOffset = findRiffRootOffset(bytes);
      if (rootOffset < 0) {
        throw new Error('Not a valid binary Adobe After Effects (.aep) or XML (.aepx) project file.');
      }
      const magic = readAscii(bytes, rootOffset, 4);
      littleEndian = magic === 'RIFF';
      const view = new DataView(input);
      rootChunks = parseRiffChunks(view, bytes, rootOffset + 12, bytes.byteLength, littleEndian);
    }
  }

  const allItems = collectItems(rootChunks, littleEndian, extraAttrs);
  const allItemsById = new Map<number, ExtractedItem>();
  for (const it of allItems) allItemsById.set(it.id, it);

  // Match existing media or create clean missing placeholders for footage items
  const existingMedia = opts.existingMedia || [];
  const existingByName = new Map<string, MediaItem>();
  for (const m of existingMedia) {
    existingByName.set(normalizeFilename(m.name), m);
  }

  const footageItems = allItems.filter((it) => it.kind === 'footage');
  const footageMediaByItemId = new Map<number, MediaItem>();
  const missingMediaPlaceholders: MediaItem[] = [];

  for (const fit of footageItems) {
    const candidatePath = fit.filePath || fit.name;
    const norm = normalizeFilename(candidatePath);
    const matched = existingByName.get(norm) || existingByName.get(normalizeFilename(fit.name));
    if (matched) {
      footageMediaByItemId.set(fit.id, matched);
    } else {
      const displayName = candidatePath.replace(/\\/g, '/').split('/').pop() || fit.name;
      const placeholder: MediaItem = {
        id: `med_aep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: displayName,
        kind: inferMediaKindFromPath(candidatePath),
        mimeType: 'application/octet-stream',
        size: 0,
        duration: 10,
        url: '',
        createdAt: Date.now(),
        missing: true,
      };
      footageMediaByItemId.set(fit.id, placeholder);
      missingMediaPlaceholders.push(placeholder);
    }
  }

  const compItems = allItems.filter((it) => it.kind === 'comp');
  const compListByItemId = new Map<number, string>();
  compItems.forEach((ci, idx) => {
    compListByItemId.set(ci.id, `comp_aep_${Date.now()}_${idx}`);
  });

  let total3D = 0;
  let totalEffects = 0;
  let totalKeyframes = 0;
  let totalText = 0;
  let anyCam3D = false;

  const builtComps: Composition[] = compItems.map((ci) => {
    const compId = compListByItemId.get(ci.id) || `comp_aep_${Date.now()}`;
    const res = buildCompositionFromItem(
      ci,
      allItemsById,
      footageMediaByItemId,
      compListByItemId,
      compId,
      littleEndian,
      extraAttrs,
      warnings
    );
    total3D += res.layer3DCount;
    totalEffects += res.effectCount;
    totalKeyframes += res.keyframeCount;
    totalText += res.textLayerCount;
    if (res.hasCamera3D) anyCam3D = true;
    return res.comp;
  });

  // Fallback if project had no explicit Item comps
  if (builtComps.length === 0) {
    const fallbackName = fileName.replace(/\.(aepx?|xml)$/i, '') || 'Imported AE Project';
    const layer = createDefaultLayer('text', 1920, 1080, 8, {
      name: fallbackName,
      is3D: true,
    });
    layer.text = {
      ...layer.text!,
      content: fallbackName,
      fontFamily: 'Outfit',
      fontSize: 82,
      color: '#ffffff',
      preset: 'none',
    };
    total3D = 1;
    totalText = 1;
    warnings.push('No Composition chunk was found in this .aep; created a 3D starter scene.');
    builtComps.push({
      id: `comp_aep_${Date.now()}`,
      name: fallbackName,
      width: 1920,
      height: 1080,
      resolutionPreset: '1080p',
      fps: 30,
      duration: 8,
      backgroundColor: '#050608',
      camera: createDefaultCameraState(),
      layers: [layer],
      beatMarkers: [],
    });
  }

  // Pick main composition (prefer root comp not referenced as precomp, with most layers)
  const precompReferencedIds = new Set<string>();
  for (const c of builtComps) {
    for (const l of c.layers) {
      if (l.precompId) precompReferencedIds.add(l.precompId);
    }
  }
  const sortedComps = [...builtComps].sort((a, b) => {
    const aIsRoot = !precompReferencedIds.has(a.id) ? 1 : 0;
    const bIsRoot = !precompReferencedIds.has(b.id) ? 1 : 0;
    if (aIsRoot !== bIsRoot) return bIsRoot - aIsRoot;
    return b.layers.length - a.layers.length;
  });

  const mainComp = sortedComps[0];
  const projectName = fileName.replace(/\.(aepx?|xml)$/i, '') || mainComp.name;
  const now = Date.now();
  const collectedMediaIds = Array.from(
    new Set(
      sortedComps
        .flatMap((c) => c.layers.map((l) => l.mediaId))
        .filter((id): id is string => Boolean(id))
    )
  );

  const project: Project = {
    id: `proj_aep_${now}_${Math.random().toString(36).slice(2, 6)}`,
    name: projectName,
    createdAt: now,
    updatedAt: now,
    composition: mainComp,
    allCompositions: sortedComps,
    mediaIds: collectedMediaIds,
  };

  if (missingMediaPlaceholders.length > 0) {
    warnings.push(
      `${missingMediaPlaceholders.length} external footage item(s) imported as placeholders — relink them anytime in Media Bin.`
    );
  }

  return {
    project,
    missingMediaPlaceholders,
    stats: {
      format,
      compCount: builtComps.length,
      layerCount: mainComp.layers.length,
      layer3DCount: total3D,
      effectCount: totalEffects,
      keyframeCount: totalKeyframes,
      footageCount: footageItems.length,
      missingFootageCount: missingMediaPlaceholders.length,
      textLayerCount: totalText,
      hasCamera3D: anyCam3D,
      warnings,
    },
  };
}

export async function parseAepProjectFile(
  file: File,
  opts: AepParseOptions = {}
): Promise<AepImportResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'aepx' || ext === 'xml') {
    const text = await file.text();
    return parseAepBufferOrText(text, file.name, opts);
  }
  const buffer = await file.arrayBuffer();
  const prefix = new TextDecoder('utf-8', { fatal: false })
    .decode(buffer.slice(0, Math.min(256, buffer.byteLength)))
    .trimStart()
    .replace(/^\uFEFF/, '');
  if (prefix.startsWith('<?xml') || prefix.includes('<AfterEffectsProject')) {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    return parseAepBufferOrText(text, file.name, opts);
  }
  return parseAepBufferOrText(buffer, file.name, opts);
}
