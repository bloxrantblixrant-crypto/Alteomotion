import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import type { EffectInstance, Layer } from '../types/editor';
import type { AlteoFfxPreset } from './ffxPreset';
import { auth, db, handleFirestoreError, logFirestoreError, OperationType, storage } from '../firebase';

export type LibraryItemKind =
  | 'asset'
  | 'image'
  | 'effects'
  | 'ffx'
  | 'video'
  | 'greenscreen'
  | 'sound';

export interface LibraryItemRecord {
  id: string;
  ownerId: string;
  authorName: string;
  visibility: 'public' | 'private';
  kind: LibraryItemKind;
  title: string;
  description: string;
  tags: string[];
  mimeType: string;
  fileSize: number;
  durationSec?: number;
  width?: number;
  height?: number;
  thumbnailDataUrl?: string;
  mediaUrl?: string;
  chunkCount: number;
  waveform?: number[];
  effectsPayload?: EffectInstance[];
  ffxPresetPayload?: AlteoFfxPreset;
  chromaKeyHex?: string;
  likesCount: number;
  downloadsCount: number;
  createdAtMs: number;
  isSeed?: boolean;
  seedSynthPreset?: 'riser' | 'bassHit' | 'whoosh' | 'greenscreenPulse' | 'overlayGrid';
}

export const MAX_CHUNK_CHAR_SIZE = 500_000;
export const MAX_CHUNK_COUNT = 135;
export const MAX_THUMBNAIL_CHARS = 350_000;
export const MAX_DIRECT_FIRESTORE_BINARY_BYTES = 45 * 1024 * 1024; // 45 MB limit

export function sanitizeTags(rawTags: string[] | string): string[] {
  const parts = Array.isArray(rawTags)
    ? rawTags
    : rawTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    const clean = part.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().slice(0, 24);
    if (clean && !out.includes(clean)) {
      out.push(clean);
    }
    if (out.length >= 6) break;
  }
  return out;
}

export function sanitizePlainObject<T>(val: T): T {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.filter((v) => v !== undefined).map((v) => sanitizePlainObject(v)) as unknown as T;
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = sanitizePlainObject(v);
      }
    }
    return out as T;
  }
  return val;
}

export function extractLayerEffectsForLibrary(layer: Layer): EffectInstance[] {
  return layer.effects
    .slice(0, 24)
    .map((fx) => ({
      id: fx.id,
      type: fx.type,
      name: fx.name.slice(0, 64),
      enabled: Boolean(fx.enabled),
      params: sanitizePlainObject(fx.params || {}),
    }));
}

export function splitBase64IntoChunks(
  base64: string,
  maxChunkSize = MAX_CHUNK_CHAR_SIZE
): string[] {
  if (!base64) return [];
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += maxChunkSize) {
    chunks.push(base64.slice(i, i + maxChunkSize));
  }
  return chunks;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

export function reassembleChunksToBlob(chunks: string[], mimeType: string): Blob {
  return base64ToBlob(chunks.join(''), mimeType);
}

export function sanitizeLibraryMetadata(input: {
  title: string;
  description: string;
  tags: string[] | string;
  authorName: string;
}): {
  title: string;
  description: string;
  tags: string[];
  authorName: string;
} {
  const title = input.title.trim().slice(0, 80);
  if (!title) {
    throw new Error('Title is required.');
  }
  const description = input.description.trim().slice(0, 400);
  const authorName = (input.authorName.trim() || 'Creator').slice(0, 64);
  const tags = sanitizeTags(input.tags);
  return { title, description, tags, authorName };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Preset';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function generateSynthesizedSfxWavBlob(
  preset: 'riser' | 'bassHit' | 'whoosh'
): Blob {
  const sampleRate = 22050;
  const durationSec = preset === 'riser' ? 1.8 : preset === 'whoosh' ? 0.9 : 0.75;
  const numSamples = Math.floor(sampleRate * durationSec);
  const pcm = new Int16Array(numSamples);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const p = i / numSamples;
    let sample = 0;

    if (preset === 'bassHit') {
      const freq = 145 * Math.exp(-t * 9.5) + 42;
      const env = Math.exp(-t * 4.8);
      sample = Math.sin(2 * Math.PI * freq * t) * env * 0.88;
    } else if (preset === 'riser') {
      const freq = 120 + Math.pow(p, 2.2) * 1400;
      const env = Math.min(1, p * 1.4) * (p > 0.94 ? (1 - p) / 0.06 : 1);
      const noise = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      sample = (Math.sin(2 * Math.PI * freq * t) * 0.65 + noise * 0.18) * env * 0.72;
    } else {
      const env = Math.sin(Math.PI * p);
      const tone = Math.sin(2 * Math.PI * (240 + 380 * (1 - p)) * t);
      const noise = ((Math.sin(i * 78.233) * 19341.123) % 1) * 0.5;
      sample = (tone * 0.35 + noise * 0.55) * env * 0.7;
    }

    pcm[i] = Math.max(-32767, Math.min(32767, Math.round(sample * 32767)));
  }

  const byteLength = 44 + pcm.length * 2;
  const buf = new ArrayBuffer(byteLength);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    view.setInt16(44 + i * 2, pcm[i], true);
  }

  return new Blob([buf], { type: 'audio/wav' });
}

export async function generateSeedVisualAssetBlob(
  variant: 'greenscreenPulse' | 'overlayGrid'
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new Blob([], { type: 'image/png' });

  if (variant === 'greenscreenPulse') {
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 720, 720);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(360, 360, 180, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('SUBSCRIBE', 360, 360);
  } else {
    ctx.clearRect(0, 0, 720, 720);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= 720; x += 72) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 720);
      ctx.stroke();
    }
    for (let y = 0; y <= 720; y += 72) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(720, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 3;
    ctx.strokeRect(48, 48, 624, 624);
  }

  return await new Promise<Blob>((resolve) => {
    canvas.toBlob((b) => resolve(b || new Blob([], { type: 'image/png' })), 'image/png');
  });
}

export const CURATED_STARTER_LIBRARY_ITEMS: LibraryItemRecord[] = [
  {
    id: 'seed_ffx_velocity_impact',
    ownerId: 'alteo_community',
    authorName: 'ALTEO Studio',
    visibility: 'public',
    kind: 'ffx',
    title: 'Beat Impact Zoom + Motion Curves',
    description: 'Punchy beat-hit scale burst with Motion Curves warp and subtle chromatic split.',
    tags: ['ffx', 'velocity', 'impact'],
    mimeType: 'application/json',
    fileSize: 2048,
    chunkCount: 0,
    likesCount: 42,
    downloadsCount: 189,
    createdAtMs: 1732800000000,
    isSeed: true,
    ffxPresetPayload: {
      id: 'seed_ffx_velocity_impact',
      name: 'Beat Impact Zoom + Motion Curves',
      category: 'Shake & Impact',
      sourceFormat: 'alteo-ffx-json',
      description: 'Punchy beat-hit scale burst with Motion Curves warp and chromatic split.',
      author: 'ALTEO Studio',
      createdAt: 1732800000000,
      duration: 0.65,
      effects: [
        {
          type: 'motionCurves',
          name: 'Motion Curves',
          params: { intensity: 38, frequency: 2.2, phase: 0, curveBend: 24, damping: 32 },
        },
        {
          type: 'chromaticAberration',
          name: 'Chromatic Aberration',
          params: { shift: 12, angle: 15 },
        },
      ],
      propertyKeyframes: {
        scaleX: [
          { timeOffset: 0, value: 128, valueMode: 'absolute', interpolation: 'easeOut', bezier: [0, 0, 0.25, 1] },
          { timeOffset: 0.35, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
        scaleY: [
          { timeOffset: 0, value: 128, valueMode: 'absolute', interpolation: 'easeOut', bezier: [0, 0, 0.25, 1] },
          { timeOffset: 0.35, value: 100, valueMode: 'absolute', interpolation: 'easyEase', bezier: [0.42, 0, 0.58, 1] },
        ],
      },
    },
  },
  {
    id: 'seed_fx_cyber_glow_cc',
    ownerId: 'alteo_community',
    authorName: 'luke.ffx',
    visibility: 'public',
    kind: 'effects',
    title: 'Crisp Edit Glow & Sharp CC',
    description: 'High-contrast edit color grade paired with soft bloom and sharpen edge pop.',
    tags: ['cc', 'glow', 'sharpen'],
    mimeType: 'application/json',
    fileSize: 1024,
    chunkCount: 0,
    likesCount: 68,
    downloadsCount: 245,
    createdAtMs: 1732790000000,
    isSeed: true,
    effectsPayload: [
      {
        id: 'seed_fx_1',
        type: 'contrast',
        name: 'Contrast',
        enabled: true,
        params: { amount: 22 },
      },
      {
        id: 'seed_fx_2',
        type: 'sharpen',
        name: 'Sharpen',
        enabled: true,
        params: { amount: 35 },
      },
      {
        id: 'seed_fx_3',
        type: 'glow',
        name: 'Glow',
        enabled: true,
        params: { threshold: 55, radius: 22, intensity: 45 },
      },
    ],
  },
  {
    id: 'seed_sfx_bass_hit',
    ownerId: 'alteo_community',
    authorName: 'ALTEO Sound',
    visibility: 'public',
    kind: 'sound',
    title: 'Sub Bass Impact Hit (WAV)',
    description: 'Clean 808 sub-drop punch tailored for cut points and beat markers.',
    tags: ['sfx', 'bass', 'impact'],
    mimeType: 'audio/wav',
    fileSize: 33118,
    durationSec: 0.75,
    chunkCount: 0,
    waveform: [0.98, 0.92, 0.85, 0.74, 0.62, 0.5, 0.39, 0.3, 0.22, 0.16, 0.12, 0.09],
    likesCount: 53,
    downloadsCount: 310,
    createdAtMs: 1732780000000,
    isSeed: true,
    seedSynthPreset: 'bassHit',
  },
  {
    id: 'seed_sfx_riser_whoosh',
    ownerId: 'alteo_community',
    authorName: 'ALTEO Sound',
    visibility: 'public',
    kind: 'sound',
    title: 'Velocity Transition Whoosh + Riser',
    description: '1.8s smooth transition riser for whip pans and zoom cuts.',
    tags: ['whoosh', 'riser', 'transition'],
    mimeType: 'audio/wav',
    fileSize: 79424,
    durationSec: 1.8,
    chunkCount: 0,
    waveform: [0.12, 0.18, 0.24, 0.31, 0.42, 0.54, 0.68, 0.81, 0.94, 0.98, 0.75, 0.22],
    likesCount: 37,
    downloadsCount: 164,
    createdAtMs: 1732770000000,
    isSeed: true,
    seedSynthPreset: 'riser',
  },
  {
    id: 'seed_gs_subscribe_badge',
    ownerId: 'alteo_community',
    authorName: 'ALTEO Studio',
    visibility: 'public',
    kind: 'greenscreen',
    title: 'Chroma Key Ring Overlay (Green)',
    description: 'Pure #00FF00 green screen graphic ready for keying on top of edits.',
    tags: ['greenscreen', 'chroma', 'overlay'],
    mimeType: 'image/png',
    fileSize: 18400,
    width: 720,
    height: 720,
    chromaKeyHex: '#00ff00',
    chunkCount: 0,
    likesCount: 29,
    downloadsCount: 112,
    createdAtMs: 1732760000000,
    isSeed: true,
    seedSynthPreset: 'greenscreenPulse',
  },
  {
    id: 'seed_img_hud_grid',
    ownerId: 'alteo_community',
    authorName: 'ALTEO Studio',
    visibility: 'public',
    kind: 'image',
    title: 'HUD Framing Grid PNG',
    description: 'Transparent cyan composition overlay grid for edit intros and overlays.',
    tags: ['hud', 'png', 'overlay'],
    mimeType: 'image/png',
    fileSize: 14200,
    width: 720,
    height: 720,
    chunkCount: 0,
    likesCount: 24,
    downloadsCount: 98,
    createdAtMs: 1732750000000,
    isSeed: true,
    seedSynthPreset: 'overlayGrid',
  },
];

function docToLibraryRecord(id: string, raw: Record<string, unknown>): LibraryItemRecord {
  const createdAt = raw.createdAt as { toMillis?: () => number } | undefined;
  return {
    id,
    ownerId: String(raw.ownerId || ''),
    authorName: String(raw.authorName || 'Creator'),
    visibility: raw.visibility === 'private' ? 'private' : 'public',
    kind: (raw.kind as LibraryItemKind) || 'asset',
    title: String(raw.title || 'Untitled'),
    description: String(raw.description || ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    mimeType: String(raw.mimeType || 'application/octet-stream'),
    fileSize: Number(raw.fileSize || 0),
    durationSec: typeof raw.durationSec === 'number' ? raw.durationSec : undefined,
    width: typeof raw.width === 'number' ? raw.width : undefined,
    height: typeof raw.height === 'number' ? raw.height : undefined,
    thumbnailDataUrl:
      typeof raw.thumbnailDataUrl === 'string' ? raw.thumbnailDataUrl : undefined,
    mediaUrl: typeof raw.mediaUrl === 'string' ? raw.mediaUrl : undefined,
    chunkCount: Number(raw.chunkCount || 0),
    waveform: Array.isArray(raw.waveform) ? raw.waveform.map(Number) : undefined,
    effectsPayload: Array.isArray(raw.effectsPayload)
      ? (raw.effectsPayload as EffectInstance[])
      : undefined,
    ffxPresetPayload:
      raw.ffxPresetPayload && typeof raw.ffxPresetPayload === 'object'
        ? (raw.ffxPresetPayload as AlteoFfxPreset)
        : undefined,
    chromaKeyHex: typeof raw.chromaKeyHex === 'string' ? raw.chromaKeyHex : undefined,
    likesCount: Number(raw.likesCount || 0),
    downloadsCount: Number(raw.downloadsCount || 0),
    createdAtMs:
      createdAt && typeof createdAt.toMillis === 'function' ? createdAt.toMillis() : Date.now(),
  };
}

export function subscribePublicLibraryItems(
  onItems: (items: LibraryItemRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = 'libraryItems';
  const q = query(
    collection(db, path),
    where('visibility', '==', 'public'),
    limit(80)
  );
  return onSnapshot(
    q,
    (snap) => {
      const records = snap.docs
        .map((d) => docToLibraryRecord(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onItems(records);
    },
    (error) => {
      const formattedErr = logFirestoreError(error, OperationType.LIST, path);
      if (onError) onError(formattedErr);
    }
  );
}

export async function publishLibraryItem(params: {
  user: User;
  authorName?: string;
  kind: LibraryItemKind;
  title: string;
  description: string;
  tags: string;
  file?: File;
  thumbnailDataUrl?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  waveform?: number[];
  effectsPayload?: EffectInstance[];
  ffxPresetPayload?: AlteoFfxPreset;
  chromaKeyHex?: string;
  onProgress?: (msg: string) => void;
}): Promise<LibraryItemRecord> {
  const { user, kind } = params;
  if (!user.emailVerified) {
    throw new Error('Please verify your email address before publishing to the Community Library.');
  }

  const meta = sanitizeLibraryMetadata({
    title: params.title,
    description: params.description,
    tags: params.tags,
    authorName: params.authorName || user.displayName || user.email?.split('@')[0] || 'Creator',
  });

  const itemId = `lib_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let mediaUrl: string | undefined;
  let chunks: string[] = [];
  let fileSize = params.file?.size || 0;
  let mimeType = params.file?.type || 'application/json';

  if (params.file) {
    params.onProgress?.('Preparing upload...');
    // Try Firebase Storage first if available, gracefully fall back to Firestore bounded chunks
    let uploadedToStorage = false;
    try {
      const safeFileName = params.file.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
      const storageRef = ref(storage, `library/${user.uid}/${itemId}/${safeFileName}`);
      const snap = await Promise.race([
        uploadBytes(storageRef, params.file, { contentType: params.file.type || undefined }),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error('storage-timeout')), 8000)
        ),
      ]);
      mediaUrl = await getDownloadURL(snap.ref);
      uploadedToStorage = true;
    } catch {
      uploadedToStorage = false;
    }

    if (!uploadedToStorage) {
      if (params.file.size > MAX_DIRECT_FIRESTORE_BINARY_BYTES) {
        throw new Error(
          `File is ${(params.file.size / (1024 * 1024)).toFixed(1)} MB. Direct uploads without Firebase Storage are capped at 45.0 MB.`
        );
      }
      params.onProgress?.('Encoding asset for Community Library...');
      const buf = await params.file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      chunks = splitBase64IntoChunks(b64, MAX_CHUNK_CHAR_SIZE);
      if (chunks.length > MAX_CHUNK_COUNT) {
        throw new Error('File exceeds maximum Library share chunk limit.');
      }
    }
  } else if (kind === 'effects' && params.effectsPayload) {
    mimeType = 'application/json';
    fileSize = JSON.stringify(params.effectsPayload).length;
  } else if (kind === 'ffx' && params.ffxPresetPayload) {
    mimeType = 'application/json';
    fileSize = JSON.stringify(params.ffxPresetPayload).length;
  }

  const docData: Record<string, unknown> = {
    id: itemId,
    ownerId: user.uid,
    authorName: meta.authorName,
    visibility: 'public',
    kind,
    title: meta.title,
    description: meta.description,
    tags: meta.tags,
    mimeType: mimeType.slice(0, 120),
    fileSize: Math.max(0, Math.round(fileSize)),
    chunkCount: chunks.length,
    likesCount: 0,
    downloadsCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (typeof params.durationSec === 'number' && Number.isFinite(params.durationSec)) {
    docData.durationSec = Math.max(0, Math.min(7200, Number(params.durationSec.toFixed(2))));
  }
  if (typeof params.width === 'number' && Number.isFinite(params.width) && params.width >= 1) {
    docData.width = Math.max(1, Math.min(8192, Math.round(params.width)));
  }
  if (typeof params.height === 'number' && Number.isFinite(params.height) && params.height >= 1) {
    docData.height = Math.max(1, Math.min(8192, Math.round(params.height)));
  }
  if (params.thumbnailDataUrl && params.thumbnailDataUrl.length <= MAX_THUMBNAIL_CHARS) {
    docData.thumbnailDataUrl = params.thumbnailDataUrl;
  }
  if (mediaUrl && mediaUrl.length <= 2048) {
    docData.mediaUrl = mediaUrl;
  }
  if (params.waveform && params.waveform.length > 0) {
    docData.waveform = params.waveform
      .slice(0, 96)
      .map((v) =>
        Number.isFinite(v) ? Math.max(0, Math.min(1, Number(v.toFixed(3)))) : 0
      );
  }
  if (params.effectsPayload && params.effectsPayload.length > 0) {
    docData.effectsPayload = sanitizePlainObject(params.effectsPayload.slice(0, 24));
  }
  if (params.ffxPresetPayload) {
    docData.ffxPresetPayload = sanitizePlainObject(params.ffxPresetPayload);
  }
  if (params.chromaKeyHex) {
    docData.chromaKeyHex = params.chromaKeyHex.slice(0, 16);
  }

  const itemPath = `libraryItems/${itemId}`;
  try {
    params.onProgress?.('Publishing to Library...');
    const batch = writeBatch(db);
    batch.set(doc(db, 'libraryItems', itemId), docData);
    await batch.commit();

    for (let i = 0; i < chunks.length; i++) {
      const chunkId = `chunk_${String(i).padStart(3, '0')}`;
      const chunkBatch = writeBatch(db);
      chunkBatch.set(doc(db, 'libraryItems', itemId, 'chunks', chunkId), {
        itemId,
        ownerId: user.uid,
        visibility: 'public',
        index: i,
        data: chunks[i],
        createdAt: serverTimestamp(),
      });
      await chunkBatch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, itemPath);
  }

  return {
    id: itemId,
    ownerId: user.uid,
    authorName: meta.authorName,
    visibility: 'public',
    kind,
    title: meta.title,
    description: meta.description,
    tags: meta.tags,
    mimeType,
    fileSize,
    durationSec: docData.durationSec as number | undefined,
    width: docData.width as number | undefined,
    height: docData.height as number | undefined,
    thumbnailDataUrl: docData.thumbnailDataUrl as string | undefined,
    mediaUrl,
    chunkCount: chunks.length,
    waveform: docData.waveform as number[] | undefined,
    effectsPayload: params.effectsPayload,
    ffxPresetPayload: params.ffxPresetPayload,
    chromaKeyHex: params.chromaKeyHex,
    likesCount: 0,
    downloadsCount: 0,
    createdAtMs: Date.now(),
  };
}

export async function toggleLibraryLike(
  itemId: string,
  userId: string,
  currentlyLiked: boolean
): Promise<void> {
  const path = `libraryItems/${itemId}/likes/${userId}`;
  try {
    const batch = writeBatch(db);
    const itemRef = doc(db, 'libraryItems', itemId);
    const likeRef = doc(db, 'libraryItems', itemId, 'likes', userId);
    if (currentlyLiked) {
      batch.delete(likeRef);
      batch.update(itemRef, {
        likesCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(likeRef, {
        itemId,
        userId,
        createdAt: serverTimestamp(),
      });
      batch.update(itemRef, {
        likesCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function recordLibraryDownload(item: LibraryItemRecord): Promise<void> {
  if (item.isSeed) return;
  const path = `libraryItems/${item.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'libraryItems', item.id), {
      downloadsCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function getChunksListFilter(
  item: Pick<LibraryItemRecord, 'visibility' | 'ownerId'>,
  mode: 'read' | 'delete',
  currentUid?: string | null
): { field: 'visibility' | 'ownerId'; value: string } {
  if (mode === 'delete' || item.visibility === 'private') {
    return { field: 'ownerId', value: currentUid || item.ownerId };
  }
  return { field: 'visibility', value: 'public' };
}

export async function resolveLibraryItemFile(item: LibraryItemRecord): Promise<File> {
  const safeBase = item.title.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'library_asset';
  if (item.seedSynthPreset) {
    if (
      item.seedSynthPreset === 'riser' ||
      item.seedSynthPreset === 'bassHit' ||
      item.seedSynthPreset === 'whoosh'
    ) {
      const wav = generateSynthesizedSfxWavBlob(item.seedSynthPreset);
      return new File([wav], `${safeBase}.wav`, { type: 'audio/wav' });
    }
    const png = await generateSeedVisualAssetBlob(item.seedSynthPreset);
    return new File([png], `${safeBase}.png`, { type: 'image/png' });
  }

  if (item.mediaUrl) {
    const resp = await fetch(item.mediaUrl);
    if (!resp.ok) throw new Error('Failed to fetch shared media file.');
    const blob = await resp.blob();
    const ext = item.mimeType.split('/')[1]?.split(';')[0] || 'bin';
    return new File([blob], `${safeBase}.${ext}`, { type: item.mimeType || blob.type });
  }

  if (item.chunkCount > 0) {
    const path = `libraryItems/${item.id}/chunks`;
    try {
      const filter = getChunksListFilter(item, 'read', auth.currentUser?.uid);
      const snap = await getDocs(
        query(collection(db, path), where(filter.field, '==', filter.value))
      );
      const parts = snap.docs
        .map((d) => d.data() as { index: number; data: string })
        .sort((a, b) => a.index - b.index)
        .map((c) => c.data);
      if (parts.length === 0) {
        throw new Error('Media payload chunks are unavailable for this Library item.');
      }
      const blob = reassembleChunksToBlob(parts, item.mimeType);
      const ext = item.mimeType.split('/')[1]?.split(';')[0] || 'bin';
      return new File([blob], `${safeBase}.${ext}`, { type: item.mimeType });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }

  if (item.thumbnailDataUrl) {
    const resp = await fetch(item.thumbnailDataUrl);
    const blob = await resp.blob();
    return new File([blob], `${safeBase}.png`, { type: blob.type || 'image/png' });
  }

  throw new Error('This Library item has no downloadable media payload.');
}

export async function deleteLibraryItem(item: LibraryItemRecord): Promise<void> {
  if (item.isSeed) return;
  const path = `libraryItems/${item.id}`;
  try {
    if (item.chunkCount > 0) {
      const filter = getChunksListFilter(item, 'delete', auth.currentUser?.uid);
      const chunkSnap = await getDocs(
        query(
          collection(db, 'libraryItems', item.id, 'chunks'),
          where(filter.field, '==', filter.value)
        )
      );
      for (const c of chunkSnap.docs) {
        await deleteDoc(c.ref);
      }
    }
    await deleteDoc(doc(db, 'libraryItems', item.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
