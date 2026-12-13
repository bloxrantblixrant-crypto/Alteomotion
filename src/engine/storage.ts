import type { MediaItem, Project, WorkspacePreferences } from '../types/editor';
import type { AlteoFfxPreset } from './ffxPreset';
import { DEFAULT_WORKSPACE_PREFS } from './projectStore';
import { normalizeError } from './stateGuards';

const DB_NAME = 'alteo_ae_db_v1';
const DB_VERSION = 2;
const STORE_PROJECTS = 'projects';
const STORE_MEDIA_BLOBS = 'media_blobs';
const STORE_META = 'meta';
const STORE_FFX_PRESETS = 'ffx_presets';

const PREFS_KEY = 'alteo_ae_workspace_prefs';
const RECOVERY_KEY = 'alteo_ae_recovery_project';

interface StoredMediaRecord {
  id: string;
  name: string;
  kind: MediaItem['kind'];
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  duration?: number;
  thumbnailUrl?: string;
  waveform?: number[];
  buffer?: ArrayBuffer;
  blob?: Blob;
  createdAt: number;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore unsupported browsers
  }
  return false;
}

function normalizeStorageError(err: unknown, fallback: string): Error {
  return normalizeError(err, fallback);
}

export function safeWriteProjectsFallback(projects: Project[]): void {
  const key = 'alteo_ae_projects_fallback';
  try {
    localStorage.setItem(key, JSON.stringify(projects));
  } catch {
    try {
      const stripped = projects.map((p) => ({ ...p, thumbnailDataUrl: undefined }));
      localStorage.setItem(key, JSON.stringify(stripped));
    } catch {
      // Ignore if localStorage quota or availability is exhausted
    }
  }
}

export function safeWriteFfxPresetsFallback(presets: AlteoFfxPreset[]): void {
  try {
    localStorage.setItem('alteo_ae_ffx_presets_fallback', JSON.stringify(presets));
  } catch {
    // Ignore if localStorage quota or availability is exhausted
  }
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
          db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA_BLOBS)) {
          db.createObjectStore(STORE_MEDIA_BLOBS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_FFX_PRESETS)) {
          db.createObjectStore(STORE_FFX_PRESETS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(normalizeStorageError(req.error, 'Failed to open IndexedDB'));
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    } catch (err) {
      reject(normalizeStorageError(err, 'IndexedDB unavailable'));
    }
  });
}

export async function loadAllProjects(): Promise<Project[]> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_PROJECTS, 'readonly');
        const store = tx.objectStore(STORE_PROJECTS);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = (req.result as Project[]) || [];
          list.sort((a, b) => b.updatedAt - a.updatedAt);
          resolve(list);
        };
        req.onerror = () => reject(normalizeStorageError(req.error, 'Failed to load projects'));
        tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted loading projects'));
      } catch (err) {
        reject(normalizeStorageError(err, 'Failed to load projects'));
      }
    });
  } catch {
    try {
      const raw = localStorage.getItem('alteo_ae_projects_fallback');
      return raw ? (JSON.parse(raw) as Project[]) : [];
    } catch {
      return [];
    }
  }
}

export async function saveProjectToDB(project: Project): Promise<void> {
  const updated: Project = { ...project, updatedAt: Date.now() };
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_PROJECTS, 'readwrite');
        tx.objectStore(STORE_PROJECTS).put(updated);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeStorageError(tx.error, 'Failed to save project'));
        tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted saving project'));
      } catch (err) {
        reject(normalizeStorageError(err, 'Failed to save project'));
      }
    });
  } catch {
    const existing = await loadAllProjects();
    const filtered = existing.filter((p) => p.id !== updated.id);
    safeWriteProjectsFallback([updated, ...filtered]);
  }
}

export async function deleteProjectFromDB(projectId: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_PROJECTS, 'readwrite');
        tx.objectStore(STORE_PROJECTS).delete(projectId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeStorageError(tx.error, 'Failed to delete project'));
        tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted deleting project'));
      } catch (err) {
        reject(normalizeStorageError(err, 'Failed to delete project'));
      }
    });
  } catch {
    const existing = await loadAllProjects();
    safeWriteProjectsFallback(existing.filter((p) => p.id !== projectId));
  }
}

export async function saveMediaBlobToDB(item: MediaItem, blob: Blob): Promise<void> {
  try {
    const buffer = await blob.arrayBuffer();
    const db = await openDB();
    const record: StoredMediaRecord = {
      id: item.id,
      name: item.name,
      kind: item.kind,
      mimeType: item.mimeType || blob.type || 'application/octet-stream',
      size: item.size || buffer.byteLength,
      width: item.width,
      height: item.height,
      duration: item.duration,
      thumbnailUrl: item.thumbnailUrl,
      waveform: item.waveform,
      buffer,
      createdAt: item.createdAt,
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA_BLOBS, 'readwrite');
      tx.objectStore(STORE_MEDIA_BLOBS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(normalizeStorageError(tx.error, 'Failed to save media blob'));
      tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted saving media'));
    });
  } catch {
    // Fallback to raw Blob record if ArrayBuffer copy exceeded memory
    try {
      const db = await openDB();
      const fallbackRecord: StoredMediaRecord = {
        id: item.id,
        name: item.name,
        kind: item.kind,
        mimeType: item.mimeType || blob.type || 'application/octet-stream',
        size: item.size || blob.size,
        width: item.width,
        height: item.height,
        duration: item.duration,
        thumbnailUrl: item.thumbnailUrl,
        waveform: item.waveform,
        blob,
        createdAt: item.createdAt,
      };
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_MEDIA_BLOBS, 'readwrite');
        tx.objectStore(STORE_MEDIA_BLOBS).put(fallbackRecord);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(normalizeStorageError(tx.error, 'Failed to save fallback media blob'));
        tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted saving fallback media'));
      });
    } catch {
      // Non-fatal in-memory session fallback
    }
  }
}

export async function loadAllMediaFromDB(): Promise<MediaItem[]> {
  try {
    const db = await openDB();
    const records = await new Promise<StoredMediaRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_MEDIA_BLOBS).getAll();
      req.onsuccess = () => resolve((req.result as StoredMediaRecord[]) || []);
      req.onerror = () => reject(normalizeStorageError(req.error, 'Failed to load media blobs'));
      tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted loading media'));
    });
    return records.map((r) => {
      let reconstructed: Blob | null = null;
      if (r.buffer instanceof ArrayBuffer) {
        reconstructed = new Blob([r.buffer], {
          type: r.mimeType || 'application/octet-stream',
        });
      } else if (r.blob instanceof Blob) {
        reconstructed = r.blob;
      }
      return {
        id: r.id,
        name: r.name,
        kind: r.kind,
        mimeType: r.mimeType,
        size: r.size,
        width: r.width,
        height: r.height,
        duration: r.duration,
        thumbnailUrl: r.thumbnailUrl,
        waveform: r.waveform,
        url: reconstructed ? URL.createObjectURL(reconstructed) : '',
        missing: !reconstructed,
        createdAt: r.createdAt,
      };
    });
  } catch {
    return [];
  }
}

export async function deleteMediaFromDB(mediaId: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA_BLOBS, 'readwrite');
      tx.objectStore(STORE_MEDIA_BLOBS).delete(mediaId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(normalizeStorageError(tx.error, 'Failed to delete media blob'));
      tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted deleting media'));
    });
  } catch {
    // ignore
  }
}

export function loadWorkspacePreferences(): WorkspacePreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_WORKSPACE_PREFS;
    return { ...DEFAULT_WORKSPACE_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_WORKSPACE_PREFS;
  }
}

export function saveWorkspacePreferences(prefs: WorkspacePreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

const LAST_PROJECT_KEY = 'alteo_ae_last_project_id';

export function saveLastProjectId(projectId: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, projectId);
  } catch {
    // ignore
  }
}

export function loadLastProjectId(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function writeRecoverySnapshot(project: Project): void {
  const savedAt = Date.now();
  try {
    localStorage.setItem(RECOVERY_KEY, JSON.stringify({ savedAt, project }));
  } catch {
    // Retry without thumbnail payload if localStorage quota is tight
    try {
      const lightProject: Project = { ...project, thumbnailDataUrl: undefined };
      localStorage.setItem(RECOVERY_KEY, JSON.stringify({ savedAt, project: lightProject }));
    } catch {
      // ignore if storage completely unavailable
    }
  }
}

export function readRecoverySnapshot(): { savedAt: number; project: Project } | null {
  try {
    const raw = localStorage.getItem(RECOVERY_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as { savedAt: number; project: Project };
  } catch {
    return null;
  }
}

export function clearRecoverySnapshot(): void {
  try {
    localStorage.removeItem(RECOVERY_KEY);
  } catch {
    // ignore
  }
}

/**
 * Merges persisted IndexedDB projects with any newer emergency recovery snapshot
 * so sudden app switches, iOS tab purges, exports, or power-offs never drop clips.
 */
export function mergeProjectsWithRecovery(
  dbProjects: Project[],
  recovery: { savedAt: number; project: Project } | null,
  lastProjectId: string | null
): { projects: Project[]; activeProject: Project | null; usedRecovery: boolean } {
  let merged = [...dbProjects];
  let usedRecovery = false;

  if (recovery?.project?.id && recovery.project.composition) {
    const recProj = recovery.project;
    const existingIdx = merged.findIndex((p) => p.id === recProj.id);
    if (existingIdx === -1) {
      merged = [recProj, ...merged];
      usedRecovery = true;
    } else {
      const dbProj = merged[existingIdx];
      const recTimestamp = Math.max(recovery.savedAt || 0, recProj.updatedAt || 0);
      if (recTimestamp >= (dbProj.updatedAt || 0)) {
        merged[existingIdx] = {
          ...recProj,
          thumbnailDataUrl: recProj.thumbnailDataUrl || dbProj.thumbnailDataUrl,
        };
        usedRecovery = true;
      }
    }
  }

  merged.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const activeProject =
    (lastProjectId && merged.find((p) => p.id === lastProjectId)) ||
    (usedRecovery && recovery?.project?.id && merged.find((p) => p.id === recovery.project.id)) ||
    merged[0] ||
    null;

  return { projects: merged, activeProject, usedRecovery };
}

export async function serializeProjectBundle(
  project: Project,
  mediaItems: MediaItem[]
): Promise<Blob> {
  const usedIds = new Set(
    project.composition.layers.map((l) => l.mediaId).filter((id): id is string => !!id)
  );
  const embeddedMedia: Array<{
    meta: Omit<MediaItem, 'url'>;
    dataUrl: string;
  }> = [];

  for (const item of mediaItems) {
    if (!usedIds.has(item.id) || item.missing) continue;
    try {
      const resp = await fetch(item.url);
      const blob = await resp.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(normalizeStorageError(reader.error, 'Failed to read media file'));
        reader.readAsDataURL(blob);
      });
      const { url: _unused, ...meta } = item;
      embeddedMedia.push({ meta, dataUrl });
    } catch {
      // skip unreadable blob
    }
  }

  const payload = JSON.stringify({
    format: 'alteo-ae-project-v1',
    exportedAt: Date.now(),
    project,
    media: embeddedMedia,
  });
  return new Blob([payload], { type: 'application/json' });
}

export async function parseProjectBundle(
  file: File
): Promise<{ project: Project; media: { item: MediaItem; blob: Blob }[] }> {
  const text = await file.text();
  const parsed = JSON.parse(text) as {
    format?: string;
    project: Project;
    media?: Array<{ meta: Omit<MediaItem, 'url'>; dataUrl: string }>;
  };
  if (!parsed?.project?.composition) {
    throw new Error('Invalid ALTEO AE project file');
  }
  const importedMedia: { item: MediaItem; blob: Blob }[] = [];
  for (const entry of parsed.media || []) {
    try {
      const res = await fetch(entry.dataUrl);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      importedMedia.push({
        item: { ...entry.meta, url, missing: false },
        blob,
      });
    } catch {
      // skip broken media
    }
  }
  const clonedProject: Project = {
    ...parsed.project,
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    updatedAt: Date.now(),
  };
  return { project: clonedProject, media: importedMedia };
}

const FFX_FALLBACK_KEY = 'alteo_ae_ffx_presets_fallback';

export async function loadFfxPresetsFromDB(): Promise<AlteoFfxPreset[]> {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FFX_PRESETS, 'readonly');
      const req = tx.objectStore(STORE_FFX_PRESETS).getAll();
      req.onsuccess = () => {
        const list = (req.result as AlteoFfxPreset[]) || [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(normalizeStorageError(req.error, 'Failed to load FFX presets'));
      tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted loading FFX presets'));
    });
  } catch {
    try {
      const raw = localStorage.getItem(FFX_FALLBACK_KEY);
      return raw ? (JSON.parse(raw) as AlteoFfxPreset[]) : [];
    } catch {
      return [];
    }
  }
}

export async function saveFfxPresetToDB(preset: AlteoFfxPreset): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FFX_PRESETS, 'readwrite');
      tx.objectStore(STORE_FFX_PRESETS).put(preset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(normalizeStorageError(tx.error, 'Failed to save FFX preset'));
      tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted saving FFX preset'));
    });
  } catch {
    const existing = await loadFfxPresetsFromDB();
    const filtered = existing.filter((p) => p.id !== preset.id);
    safeWriteFfxPresetsFallback([preset, ...filtered]);
  }
}

export async function deleteFfxPresetFromDB(presetId: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_FFX_PRESETS, 'readwrite');
      tx.objectStore(STORE_FFX_PRESETS).delete(presetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(normalizeStorageError(tx.error, 'Failed to delete FFX preset'));
      tx.onabort = () => reject(normalizeStorageError(tx.error, 'Transaction aborted deleting FFX preset'));
    });
  } catch {
    const existing = await loadFfxPresetsFromDB();
    safeWriteFfxPresetsFallback(existing.filter((p) => p.id !== presetId));
  }
}
