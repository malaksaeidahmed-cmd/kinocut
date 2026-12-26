import type { ColorGrade, EffectsConfig, ExportConfig, TextConfig } from '../types/editor';

const PRESETS_KEY = 'kinocut_custom_presets_v1';

export type UserPresetCategory = 'color' | 'effects' | 'text' | 'export';

export interface UserPreset {
  id: string;
  name: string;
  category: UserPresetCategory;
  createdAt: number;
  payload: Partial<ColorGrade> | Partial<EffectsConfig> | Partial<TextConfig> | Partial<ExportConfig>;
}

export function loadUserPresets(): UserPreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveUserPreset(preset: Omit<UserPreset, 'id' | 'createdAt'>): UserPreset[] {
  const existing = loadUserPresets();
  const next: UserPreset[] = [
    {
      ...preset,
      id: `preset-${Date.now().toString(36)}`,
      createdAt: Date.now(),
    },
    ...existing,
  ];
  try {
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function deleteUserPreset(id: string): UserPreset[] {
  const next = loadUserPresets().filter((p) => p.id !== id);
  try {
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function replaceUserPresets(presets: UserPreset[]): UserPreset[] {
  try {
    window.localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
  } catch {}
  return presets;
}
