import type {
  AspectRatioKey,
  AudioBusMixer,
  EditorState,
  ExportConfig,
  MediaAsset,
  ProjectSummary,
  ReviewComment,
  SequenceItem,
  ShortcutProfile,
  StillItem,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
} from '../types/editor';

const DB_NAME = 'kinocut_studio_db_v1';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_MEDIA = 'mediaBlobs';
const STORE_WAVEFORMS = 'waveforms';
const ACTIVE_PROJECT_KEY = 'kinocut_active_project_id_v1';

// File System Access API minimal typing (Chrome/Edge zero-copy handles)
export interface FSFileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
  queryPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export interface StoredProjectRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  estimatedBytes: number;
  language: 'en' | 'ar';
  aspectRatio: AspectRatioKey;
  fps: number;
  sequences: SequenceItem[];
  activeSequenceId: string;
  assets: MediaAsset[];
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  audioMixer: AudioBusMixer;
  reviewComments: ReviewComment[];
  stills: StillItem[];
  exportConfig: ExportConfig;
  shortcutProfile: ShortcutProfile;
  customShortcuts: Record<string, string>;
  currentTime: number;
  duration: number;
  zoom: number;
}

export interface StoredMediaRecord {
  assetId: string;
  projectId: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'blob' | 'fs-handle' | 'opfs';
  blob?: Blob;
  handle?: FSFileHandleLike;
  opfsFileName?: string;
  savedAt: number;
}

const OPFS_MEDIA_DIR = 'kinocut-media';

interface OpfsFileWritable {
  write: (data: Blob | BufferSource | string) => Promise<void>;
  close: () => Promise<void>;
}

interface OpfsFileHandle {
  getFile: () => Promise<File>;
  createWritable?: () => Promise<OpfsFileWritable>;
}

interface OpfsDirHandle {
  getDirectoryHandle: (name: string, opts?: { create?: boolean }) => Promise<OpfsDirHandle>;
  getFileHandle: (name: string, opts?: { create?: boolean }) => Promise<OpfsFileHandle>;
  removeEntry: (name: string, opts?: { recursive?: boolean }) => Promise<void>;
}

export function isOpfsSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage !== 'undefined' &&
    typeof (navigator.storage as unknown as { getDirectory?: unknown }).getDirectory === 'function'
  );
}

async function getOpfsMediaDir(create = true): Promise<OpfsDirHandle | null> {
  if (!isOpfsSupported()) return null;
  try {
    const root = await (
      navigator.storage as unknown as { getDirectory: () => Promise<OpfsDirHandle> }
    ).getDirectory();
    return await root.getDirectoryHandle(OPFS_MEDIA_DIR, { create });
  } catch {
    return null;
  }
}

function sanitizeOpfsName(assetId: string): string {
  return `${assetId.replace(/[^a-zA-Z0-9_-]/g, '_')}.bin`;
}

async function writeFileToOPFS(assetId: string, file: File): Promise<string | null> {
  try {
    const dir = await getOpfsMediaDir(true);
    if (!dir) return null;
    const fileName = sanitizeOpfsName(assetId);
    const handle = await dir.getFileHandle(fileName, { create: true });
    if (typeof handle.createWritable !== 'function') return null;
    const writable = await handle.createWritable();
    // Stream directly to disk without reading multi-GB files into JS RAM
    if (typeof file.stream === 'function' && writable instanceof WritableStream) {
      await file.stream().pipeTo(writable);
    } else {
      await writable.write(file);
      await writable.close();
    }
    return fileName;
  } catch {
    return null;
  }
}

async function readFileFromOPFS(fileName: string): Promise<File | null> {
  try {
    const dir = await getOpfsMediaDir(false);
    if (!dir) return null;
    const handle = await dir.getFileHandle(fileName, { create: false });
    return await handle.getFile();
  } catch {
    return null;
  }
}

async function deleteFileFromOPFS(fileName: string): Promise<void> {
  try {
    const dir = await getOpfsMediaDir(false);
    if (!dir) return;
    await dir.removeEntry(fileName);
  } catch {}
}

async function clearOPFS(): Promise<void> {
  if (!isOpfsSupported()) return;
  try {
    const root = await (
      navigator.storage as unknown as { getDirectory: () => Promise<OpfsDirHandle> }
    ).getDirectory();
    await root.removeEntry(OPFS_MEDIA_DIR, { recursive: true });
  } catch {}
}

export interface StoredWaveformRecord {
  assetId: string;
  peaks: number[];
  duration: number;
  cachedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const s = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        const s = db.createObjectStore(STORE_MEDIA, { keyPath: 'assetId' });
        s.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_WAVEFORMS)) {
        db.createObjectStore(STORE_WAVEFORMS, { keyPath: 'assetId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };
  });
  return dbPromise;
}

function txPromise<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

export function getLastActiveProjectId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setLastActiveProjectId(id: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (id) window.localStorage.setItem(ACTIVE_PROJECT_KEY, id);
    else window.localStorage.removeItem(ACTIVE_PROJECT_KEY);
  } catch {}
}

/**
 * Serializes EditorState cleanly for IndexedDB (strips ephemeral blob: URLs so they are always freshly rehydrated).
 */
export function serializeEditorProject(
  state: EditorState,
  createdAt?: number
): StoredProjectRecord {
  const now = Date.now();
  const cleanAssets: MediaAsset[] = state.assets.map((a) => ({
    ...a,
    // Keep non-blob built-in/synth paths; blob: URLs are ephemeral per session and rehydrated from mediaBlobs store
    src: a.src.startsWith('blob:') ? '' : a.src,
    thumbnail: a.thumbnail?.startsWith('blob:') ? undefined : a.thumbnail,
    needsPermission: false,
  }));

  const mediaBytes = state.assets.reduce((sum, a) => sum + (a.fileSizeBytes || 0), 0);
  const record: StoredProjectRecord = {
    id: state.projectId,
    name: state.projectName,
    createdAt: createdAt || now,
    updatedAt: now,
    estimatedBytes: mediaBytes,
    language: state.language,
    aspectRatio: state.aspectRatio,
    fps: state.fps,
    sequences: state.sequences,
    activeSequenceId: state.activeSequenceId,
    assets: cleanAssets,
    tracks: state.tracks,
    clips: state.clips,
    markers: state.markers,
    audioMixer: state.audioMixer,
    reviewComments: state.reviewComments,
    stills: state.stills,
    exportConfig: state.exportConfig,
    shortcutProfile: state.shortcutProfile,
    customShortcuts: state.customShortcuts,
    currentTime: state.currentTime,
    duration: state.duration,
    zoom: state.zoom,
  };
  const jsonBytes = JSON.stringify(record).length * 2;
  record.estimatedBytes = jsonBytes + mediaBytes;
  return record;
}

export function toProjectSummary(rec: StoredProjectRecord): ProjectSummary {
  const totalClips = rec.sequences.reduce((acc, s) => acc + s.clips.length, 0) || rec.clips.length;
  return {
    id: rec.id,
    name: rec.name,
    aspectRatio: rec.aspectRatio,
    fps: rec.fps,
    clipCount: totalClips,
    assetCount: rec.assets.length,
    estimatedBytes: rec.estimatedBytes || 0,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

export async function saveProjectToDB(
  state: EditorState
): Promise<{ savedAt: number; bytes: number }> {
  let existingCreatedAt: number | undefined;
  try {
    const existing = await txPromise<StoredProjectRecord | undefined>(
      STORE_PROJECTS,
      'readonly',
      (s) => s.get(state.projectId)
    );
    existingCreatedAt = existing?.createdAt;
  } catch {}

  const record = serializeEditorProject(state, existingCreatedAt);
  await txPromise(STORE_PROJECTS, 'readwrite', (s) => s.put(record));
  setLastActiveProjectId(record.id);
  return { savedAt: record.updatedAt, bytes: record.estimatedBytes };
}

export async function loadProjectFromDB(id: string): Promise<StoredProjectRecord | null> {
  try {
    const rec = await txPromise<StoredProjectRecord | undefined>(
      STORE_PROJECTS,
      'readonly',
      (s) => s.get(id)
    );
    return rec || null;
  } catch {
    return null;
  }
}

export async function listProjectsFromDB(): Promise<ProjectSummary[]> {
  try {
    const all = await txPromise<StoredProjectRecord[]>(STORE_PROJECTS, 'readonly', (s) => s.getAll());
    return all
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map(toProjectSummary);
  } catch {
    return [];
  }
}

export async function renameProjectInDB(id: string, name: string): Promise<void> {
  const rec = await loadProjectFromDB(id);
  if (!rec) return;
  rec.name = name.trim() || rec.name;
  rec.updatedAt = Date.now();
  await txPromise(STORE_PROJECTS, 'readwrite', (s) => s.put(rec));
}

export async function duplicateProjectInDB(id: string): Promise<StoredProjectRecord | null> {
  const rec = await loadProjectFromDB(id);
  if (!rec) return null;
  const now = Date.now();
  const nextId = `proj-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const copy: StoredProjectRecord = {
    ...rec,
    id: nextId,
    name: `${rec.name} (Copy)`,
    createdAt: now,
    updatedAt: now,
  };
  await txPromise(STORE_PROJECTS, 'readwrite', (s) => s.put(copy));
  return copy;
}

export async function deleteProjectFromDB(id: string): Promise<void> {
  await txPromise(STORE_PROJECTS, 'readwrite', (s) => s.delete(id));
  // Clean up orphaned media blobs & OPFS files belonging exclusively to this project
  try {
    const db = await openDB();
    const opfsToDelete: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_MEDIA, STORE_WAVEFORMS], 'readwrite');
      const mediaStore = tx.objectStore(STORE_MEDIA);
      const wfStore = tx.objectStore(STORE_WAVEFORMS);
      const idx = mediaStore.index('projectId');
      const req = idx.getAll(IDBKeyRange.only(id));
      req.onsuccess = () => {
        const items = (req.result || []) as StoredMediaRecord[];
        for (const item of items) {
          if (item.kind === 'opfs' && item.opfsFileName) {
            opfsToDelete.push(item.opfsFileName);
          }
          mediaStore.delete(item.assetId);
          wfStore.delete(item.assetId);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    await Promise.all(opfsToDelete.map((name) => deleteFileFromOPFS(name)));
  } catch {}
  if (getLastActiveProjectId() === id) {
    setLastActiveProjectId(null);
  }
}

/**
 * Two-Tier Zero-Copy Media Persistence:
 * - Tier 1 (`fs-handle`): Stores FileSystemFileHandle with zero disk duplication (instant multi-GB 4K).
 * - Tier 2 (`opfs`): Streams dropped/imported files directly into Origin Private File System (OPFS),
 *   storing only lightweight metadata in IndexedDB.
 * - Fallback (`blob`): Transparently falls back to IndexedDB Blob when OPFS is unavailable.
 */
export async function saveMediaFileToDB(
  assetId: string,
  projectId: string,
  file: File,
  handle?: FSFileHandleLike
): Promise<'fs-handle' | 'opfs' | 'blob'> {
  if (handle) {
    const record: StoredMediaRecord = {
      assetId,
      projectId,
      name: file.name,
      mimeType: file.type,
      size: file.size,
      kind: 'fs-handle',
      handle,
      savedAt: Date.now(),
    };
    await txPromise(STORE_MEDIA, 'readwrite', (s) => s.put(record));
    return 'fs-handle';
  }

  // Tier 2: Attempt streaming write into Origin Private File System (OPFS)
  const opfsFileName = await writeFileToOPFS(assetId, file);
  if (opfsFileName) {
    const record: StoredMediaRecord = {
      assetId,
      projectId,
      name: file.name,
      mimeType: file.type,
      size: file.size,
      kind: 'opfs',
      opfsFileName,
      savedAt: Date.now(),
    };
    await txPromise(STORE_MEDIA, 'readwrite', (s) => s.put(record));
    return 'opfs';
  }

  // Fallback: IndexedDB native Blob storage (never reads multi-GB files into ArrayBuffer)
  const record: StoredMediaRecord = {
    assetId,
    projectId,
    name: file.name,
    mimeType: file.type,
    size: file.size,
    kind: 'blob',
    blob: file,
    savedAt: Date.now(),
  };

  await txPromise(STORE_MEDIA, 'readwrite', (s) => s.put(record));
  return 'blob';
}

export async function deleteMediaFromDB(assetId: string): Promise<void> {
  try {
    const existing = await txPromise<StoredMediaRecord | undefined>(
      STORE_MEDIA,
      'readonly',
      (s) => s.get(assetId)
    );
    if (existing?.kind === 'opfs' && existing.opfsFileName) {
      await deleteFileFromOPFS(existing.opfsFileName);
    }
    await txPromise(STORE_MEDIA, 'readwrite', (s) => s.delete(assetId));
    await txPromise(STORE_WAVEFORMS, 'readwrite', (s) => s.delete(assetId));
  } catch {}
}

/**
 * Rehydrates all persisted media blob URLs & cached waveforms for a loaded project.
 * Checks FileSystemFileHandle permissions cleanly without blocking; flags any handle requiring re-auth.
 */
export async function rehydrateProjectMedia(assets: MediaAsset[]): Promise<{
  assets: MediaAsset[];
  needsPermissionIds: string[];
  createdUrls: string[];
}> {
  const needsPermissionIds: string[] = [];
  const createdUrls: string[] = [];

  const hydrated = await Promise.all(
    assets.map(async (asset) => {
      // Built-in assets or synth tracks already have valid non-blob src
      if (asset.storageKind === 'builtin' || asset.src.startsWith('synth://') || asset.src.startsWith('/')) {
        return { ...asset, offline: false, needsPermission: false };
      }

      // Check waveform cache
      let cachedWf = asset.waveform;
      if (!cachedWf || cachedWf.length === 0) {
        const wfRec = await getCachedWaveform(asset.id);
        if (wfRec?.peaks?.length) cachedWf = wfRec.peaks;
      }

      try {
        const rec = await txPromise<StoredMediaRecord | undefined>(
          STORE_MEDIA,
          'readonly',
          (s) => s.get(asset.id)
        );
        if (!rec) {
          return {
            ...asset,
            waveform: cachedWf,
            offline: !asset.src,
            needsPermission: false,
          };
        }

        if (rec.kind === 'fs-handle' && rec.handle) {
          const perm = rec.handle.queryPermission
            ? await rec.handle.queryPermission({ mode: 'read' })
            : 'granted';
          if (perm === 'granted') {
            const file = await rec.handle.getFile();
            const url = URL.createObjectURL(file);
            createdUrls.push(url);
            return {
              ...asset,
              src: url,
              thumbnail: asset.type === 'image' ? url : asset.thumbnail,
              waveform: cachedWf,
              offline: false,
              needsPermission: false,
            };
          }
          needsPermissionIds.push(asset.id);
          return {
            ...asset,
            waveform: cachedWf,
            offline: true,
            needsPermission: true,
          };
        }

        if (rec.kind === 'opfs' && rec.opfsFileName) {
          const opfsFile = await readFileFromOPFS(rec.opfsFileName);
          if (opfsFile) {
            const url = URL.createObjectURL(opfsFile);
            createdUrls.push(url);
            return {
              ...asset,
              src: url,
              thumbnail: asset.type === 'image' ? url : asset.thumbnail,
              waveform: cachedWf,
              storageKind: 'opfs' as const,
              offline: false,
              needsPermission: false,
            };
          }
        }

        if (rec.blob) {
          const url = URL.createObjectURL(rec.blob);
          createdUrls.push(url);
          return {
            ...asset,
            src: url,
            thumbnail: asset.type === 'image' ? url : asset.thumbnail,
            waveform: cachedWf,
            offline: false,
            needsPermission: false,
          };
        }
      } catch {}

      return { ...asset, waveform: cachedWf, offline: !asset.src };
    })
  );

  return { assets: hydrated, needsPermissionIds, createdUrls };
}

/**
 * Requests user permission for stored FileSystemFileHandles after browser restart.
 * Must be triggered from a user click gesture.
 */
export async function reauthorizeMediaHandles(
  assetIds: string[]
): Promise<{ urls: Record<string, string>; remainingIds: string[] }> {
  const urls: Record<string, string> = {};
  const remainingIds: string[] = [];

  for (const id of assetIds) {
    try {
      const rec = await txPromise<StoredMediaRecord | undefined>(
        STORE_MEDIA,
        'readonly',
        (s) => s.get(id)
      );
      if (rec?.kind === 'fs-handle' && rec.handle) {
        const perm = rec.handle.requestPermission
          ? await rec.handle.requestPermission({ mode: 'read' })
          : 'granted';
        if (perm === 'granted') {
          const file = await rec.handle.getFile();
          urls[id] = URL.createObjectURL(file);
          continue;
        }
      }
      remainingIds.push(id);
    } catch {
      remainingIds.push(id);
    }
  }
  return { urls, remainingIds };
}

export async function getCachedWaveform(assetId: string): Promise<StoredWaveformRecord | null> {
  try {
    const rec = await txPromise<StoredWaveformRecord | undefined>(
      STORE_WAVEFORMS,
      'readonly',
      (s) => s.get(assetId)
    );
    return rec || null;
  } catch {
    return null;
  }
}

export async function saveCachedWaveform(
  assetId: string,
  peaks: number[],
  duration: number
): Promise<void> {
  try {
    const rec: StoredWaveformRecord = {
      assetId,
      peaks,
      duration,
      cachedAt: Date.now(),
    };
    await txPromise(STORE_WAVEFORMS, 'readwrite', (s) => s.put(rec));
  } catch {}
}

export async function getStorageUsageEstimate(projectBytes = 0): Promise<{
  usedBytes: number;
  quotaBytes: number;
  projectBytes: number;
}> {
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usedBytes: est.usage || projectBytes,
        quotaBytes: est.quota || 0,
        projectBytes,
      };
    } catch {}
  }
  return { usedBytes: projectBytes, quotaBytes: 0, projectBytes };
}

export async function clearAllIndexedDBStorage(): Promise<void> {
  setLastActiveProjectId(null);
  await clearOPFS();
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_MEDIA, STORE_WAVEFORMS], 'readwrite');
      tx.objectStore(STORE_PROJECTS).clear();
      tx.objectStore(STORE_MEDIA).clear();
      tx.objectStore(STORE_WAVEFORMS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {}
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
