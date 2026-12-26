import type { EditorState } from '../types/editor';

const STORAGE_KEY = 'kinocut_studio_autosave_v1';

export interface SavedSessionPayload {
  savedAt: number;
  projectName: string;
  language: EditorState['language'];
  aspectRatio: EditorState['aspectRatio'];
  fps: number;
  tracks: EditorState['tracks'];
  clips: EditorState['clips'];
  markers: EditorState['markers'];
  shortcutProfile: EditorState['shortcutProfile'];
  customShortcuts: EditorState['customShortcuts'];
}

export function saveProjectToLocalStorage(state: EditorState): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const savedAt = Date.now();
    const payload: SavedSessionPayload = {
      savedAt,
      projectName: state.projectName,
      language: state.language,
      aspectRatio: state.aspectRatio,
      fps: state.fps,
      tracks: state.tracks,
      clips: state.clips,
      markers: state.markers,
      shortcutProfile: state.shortcutProfile,
      customShortcuts: state.customShortcuts,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    return savedAt;
  } catch {
    return null;
  }
}

export function loadSavedSession(): SavedSessionPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSessionPayload;
    if (!Array.isArray(parsed.tracks) || !Array.isArray(parsed.clips)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSavedSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {}
}
