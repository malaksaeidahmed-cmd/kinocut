import React, { createContext, useContext, useReducer, useEffect, useCallback, useRef, useState } from 'react';
import type {
  AnimatableProperty,
  AspectRatioKey,
  AudioBusMixer,
  ColorGrade,
  ColorNode,
  CustomCubeLut,
  EasingType,
  EditorState,
  EffectsConfig,
  ElementConfig,
  ExportConfig,
  ExpressionPreset,
  GeneratorConfig,
  MediaAsset,
  PlaybackQuality,
  ProjectSnapshot,
  ProjectSummary,
  RenderJob,
  ReviewComment,
  SaveStatus,
  ScopeViewType,
  SequenceItem,
  ShortcutProfile,
  StillItem,
  StorageStats,
  TextConfig,
  TimelineClip,
  TimelineMarker,
  TimelineTool,
  TimelineTrack,
  TransitionType,
  WorkspaceLayoutPreset,
  WorkspaceTab,
} from '../types/editor';
import { createDemoProjectState, createEmptyProjectState, SHORTCUT_PRESETS } from '../utils/demoProject';
import {
  calculateTimelineDuration,
  createDefaultAudio,
  createDefaultColorGrade,
  createDefaultEffects,
  createDefaultTransform,
  rippleDeleteClip,
  splitClipAtTime,
} from '../utils/editorMath';
import { translateCaptionFallback } from '../utils/audioAnalysis';
import { clearSavedSession, type SavedSessionPayload } from '../utils/autoSave';
import {
  clearAllMediaCaches,
  evictMediaAssetCache,
  getVideoPoolStats,
} from '../utils/renderEngine';
import { audioEngine } from '../utils/audioEngine';
import {
  clearAllIndexedDBStorage,
  deleteMediaFromDB,
  deleteProjectFromDB,
  duplicateProjectInDB,
  getLastActiveProjectId,
  getStorageUsageEstimate,
  listProjectsFromDB,
  loadProjectFromDB,
  reauthorizeMediaHandles,
  rehydrateProjectMedia,
  renameProjectInDB,
  saveMediaFileToDB,
  saveProjectToDB,
  setLastActiveProjectId,
  type FSFileHandleLike,
  type StoredProjectRecord,
} from '../utils/projectDB';

const MAX_HISTORY = 50;

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function pushHistory(state: EditorState): Pick<EditorState, 'historyPast' | 'historyFuture'> {
  const snapshot: ProjectSnapshot = {
    tracks: state.tracks,
    clips: state.clips,
    markers: state.markers,
  };
  return {
    historyPast: [...state.historyPast.slice(-(MAX_HISTORY - 1)), snapshot],
    historyFuture: [],
  };
}

function syncActiveSequence(state: EditorState, overrides?: Partial<EditorState>): SequenceItem[] {
  const nextTracks = overrides?.tracks ?? state.tracks;
  const nextClips = overrides?.clips ?? state.clips;
  const nextMarkers = overrides?.markers ?? state.markers;
  const nextAspect = overrides?.aspectRatio ?? state.aspectRatio;
  const nextFps = overrides?.fps ?? state.fps;
  const nextDur = overrides?.duration ?? state.duration;

  return state.sequences.map((seq) =>
    seq.id === state.activeSequenceId
      ? {
          ...seq,
          tracks: nextTracks,
          clips: nextClips,
          markers: nextMarkers,
          aspectRatio: nextAspect,
          fps: nextFps,
          duration: nextDur,
        }
      : seq
  );
}

export type EditorAction =
  | { type: 'SET_LANGUAGE'; language: 'en' | 'ar' }
  | { type: 'SET_PROJECT_NAME'; name: string }
  | { type: 'SET_WORKSPACE'; workspace: WorkspaceTab }
  | { type: 'SET_LAYOUT_PRESET'; preset: WorkspaceLayoutPreset }
  | { type: 'SWITCH_SEQUENCE'; sequenceId: string }
  | { type: 'ADD_SEQUENCE'; name?: string; aspectRatio?: AspectRatioKey }
  | { type: 'DUPLICATE_SEQUENCE'; sequenceId: string }
  | { type: 'RENAME_SEQUENCE'; sequenceId: string; name: string }
  | { type: 'DELETE_SEQUENCE'; sequenceId: string }
  | { type: 'SET_TIME'; time: number }
  | { type: 'STEP_FRAME'; delta: number }
  | { type: 'TOGGLE_PLAY'; playing?: boolean }
  | { type: 'SET_SHUTTLE'; rate: number }
  | { type: 'SELECT_CLIP'; clipId: string | null }
  | { type: 'SET_ASPECT_RATIO'; aspectRatio: AspectRatioKey }
  | { type: 'SET_PLAYBACK_QUALITY'; quality: PlaybackQuality }
  | { type: 'TOGGLE_PROXY_MODE' }
  | { type: 'TOGGLE_SAFE_MARGINS' }
  | { type: 'TOGGLE_GRID' }
  | { type: 'TOGGLE_RULERS' }
  | { type: 'TOGGLE_BEFORE_AFTER' }
  | { type: 'SET_SPLIT_POS'; position: number }
  | { type: 'SET_COMPARE_MODE'; mode: EditorState['compareMode'] }
  | { type: 'TOGGLE_COMPARE_STILL'; stillId: string }
  | { type: 'SET_SCOPE_VIEW'; scope: ScopeViewType }
  | { type: 'TOGGLE_MULTICAM' }
  | { type: 'SWITCH_MULTICAM_ANGLE'; angle: number }
  | { type: 'SET_TOOL'; tool: TimelineTool }
  | { type: 'TOGGLE_SNAP' }
  | { type: 'SET_ZOOM'; zoom: number }
  | { type: 'TOGGLE_GRAPH_DRAWER'; open?: boolean }
  | { type: 'SET_COMMAND_PALETTE'; open: boolean }
  | { type: 'SET_IN_POINT'; time: number | null }
  | { type: 'SET_OUT_POINT'; time: number | null }
  | { type: 'SET_EXPORT_MODAL'; open: boolean }
  | { type: 'UPDATE_EXPORT_CONFIG'; patch: Partial<ExportConfig> }
  | { type: 'UPDATE_AUDIO_MIXER'; patch: Partial<AudioBusMixer> }
  | { type: 'SET_INSPECTOR_TAB'; tab: EditorState['inspectorTab'] }
  | { type: 'SET_MEDIABIN_TAB'; tab: EditorState['mediaBinTab'] }
  | { type: 'ADD_ASSET'; asset: MediaAsset }
  | { type: 'DELETE_ASSET'; assetId: string }
  | { type: 'RELINK_ASSET'; assetId: string; src: string; name?: string }
  | { type: 'TOGGLE_ASSET_OFFLINE'; assetId: string }
  | { type: 'UPDATE_ASSET_META'; assetId: string; patch: Partial<MediaAsset> }
  | { type: 'ADD_CLIP_FROM_ASSET'; asset: MediaAsset; trackId?: string; startTime?: number }
  | { type: 'ADD_TEXT_CLIP'; preset: TextConfig['template']; content?: string; startTime?: number; duration?: number }
  | { type: 'ADD_ELEMENT_CLIP'; element: ElementConfig; name: string }
  | { type: 'ADD_GENERATOR_CLIP'; generator: GeneratorConfig; name: string; duration?: number }
  | { type: 'ADD_ADJUSTMENT_CLIP' }
  | { type: 'GENERATE_AUTO_CAPTIONS' }
  | { type: 'IMPORT_SRT_CAPTIONS'; cues: Array<{ startTime: number; endTime: number; text: string }> }
  | { type: 'TRANSLATE_CAPTIONS'; targetLang: 'ar' | 'en' }
  | { type: 'RIPPLE_CUT_CAPTION'; clipId: string }
  | { type: 'ADD_TTS_CLIP'; scriptText: string }
  | { type: 'SILENCE_REMOVE_SELECTED' }
  | { type: 'APPLY_SILENCE_CUTS'; clipId: string; segments: Array<{ start: number; end: number }> }
  | { type: 'ADD_BEAT_MARKERS'; timestamps: number[] }
  | { type: 'ADD_SCENE_CUT_MARKERS'; timestamps: number[]; splitClips?: boolean }
  | { type: 'AUTO_REFRAME_REELS'; targetRatio?: '9:16' | '1:1' }
  | { type: 'AUTO_SYNC_AUDIO' }
  | { type: 'UNLINK_AV_CLIP'; clipId?: string }
  | { type: 'NEST_SELECTED_TRACK' }
  | { type: 'UNNEST_COMPOUND_CLIP'; clipId?: string }
  | { type: 'COPY_CLIP_ATTRIBUTES'; clipId?: string }
  | { type: 'PASTE_CLIP_ATTRIBUTES'; clipId?: string }
  | { type: 'UPDATE_CLIP'; clipId: string; patch: Partial<TimelineClip>; recordHistory?: boolean }
  | { type: 'UPDATE_CLIP_COLOR'; clipId: string; patch: Partial<ColorGrade> }
  | { type: 'ADD_COLOR_NODE'; clipId: string }
  | { type: 'SELECT_COLOR_NODE'; clipId: string; nodeId: string }
  | { type: 'TOGGLE_COLOR_NODE'; clipId: string; nodeId: string }
  | { type: 'DELETE_COLOR_NODE'; clipId: string; nodeId: string }
  | { type: 'RENAME_COLOR_NODE'; clipId: string; nodeId: string; label: string }
  | { type: 'APPLY_CUSTOM_LUT'; clipId: string; lut: CustomCubeLut }
  | { type: 'UPDATE_CLIP_EFFECTS'; clipId: string; patch: Partial<EffectsConfig> }
  | { type: 'UPDATE_CLIP_TEXT'; clipId: string; patch: Partial<TextConfig> }
  | { type: 'APPLY_TRANSITION'; clipId: string; edge: 'in' | 'out'; transitionType: TransitionType; duration?: number }
  | { type: 'SPLIT_CLIP'; clipId?: string; splitTime?: number }
  | { type: 'DELETE_CLIP'; clipId?: string; ripple?: boolean }
  | { type: 'FREEZE_FRAME'; clipId?: string }
  | { type: 'TOGGLE_KEYFRAME'; clipId: string; prop: AnimatableProperty; value: number; easing?: EasingType }
  | { type: 'SET_KEYFRAME_EASING'; clipId: string; prop: AnimatableProperty; easing: EasingType }
  | { type: 'SET_CLIP_EXPRESSION'; clipId: string; prop: AnimatableProperty; expression: ExpressionPreset }
  | { type: 'ADD_TRACK'; trackType: TimelineTrack['type'] }
  | { type: 'UPDATE_TRACK'; trackId: string; patch: Partial<TimelineTrack> }
  | { type: 'ADD_MARKER'; label?: string; color?: string; kind?: TimelineMarker['kind']; time?: number }
  | { type: 'REMOVE_MARKER'; markerId: string }
  | { type: 'ADD_REVIEW_COMMENT'; author: string; text: string; annotationDataUrl?: string }
  | { type: 'TOGGLE_REVIEW_RESOLVED'; commentId: string }
  | { type: 'DELETE_REVIEW_COMMENT'; commentId: string }
  | { type: 'SET_ANNOTATION_TOOL'; tool: EditorState['annotationTool'] }
  | { type: 'GRAB_STILL'; still: StillItem }
  | { type: 'DELETE_STILL'; stillId: string }
  | { type: 'APPLY_COLOR_MATCH'; clipId: string; patch: Partial<ColorGrade>; label: string }
  | { type: 'ADD_RENDER_JOB'; job: RenderJob }
  | { type: 'UPDATE_RENDER_JOB'; jobId: string; patch: Partial<RenderJob> }
  | { type: 'REMOVE_RENDER_JOB'; jobId: string }
  | { type: 'SET_SHORTCUTS_MODAL'; open: boolean }
  | { type: 'SET_SHORTCUT_PROFILE'; profile: ShortcutProfile }
  | { type: 'REBIND_SHORTCUT'; actionId: string; key: string }
  | { type: 'SET_LAST_SAVED'; timestamp: number; status?: SaveStatus }
  | { type: 'SET_SAVE_STATUS'; status: SaveStatus }
  | { type: 'SET_PROJECTS_MODAL'; open: boolean }
  | { type: 'HYDRATE_PROJECT'; nextState: EditorState; toast?: string }
  | { type: 'APPLY_REAUTHORIZED_URLS'; urls: Record<string, string> }
  | { type: 'RESTORE_AUTOSAVE'; payload: SavedSessionPayload }
  | { type: 'CLEAR_WORKSPACE_CACHE' }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'RESET_DEMO' }
  | { type: 'IMPORT_PROJECT_JSON'; data: Partial<EditorState> }
  | { type: 'SHOW_TOAST'; message: string }
  | { type: 'CLEAR_TOAST' };

function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'SET_LANGUAGE':
      return {
        ...state,
        language: action.language,
        toastMessage: action.language === 'ar' ? 'تم التحويل إلى الواجهة العربية' : 'Switched to English UI',
      };

    case 'SET_PROJECT_NAME':
      return { ...state, projectName: action.name };

    case 'SET_WORKSPACE':
      return { ...state, workspace: action.workspace };

    case 'SET_LAYOUT_PRESET': {
      const presetMap: Record<WorkspaceLayoutPreset, Partial<EditorState>> = {
        editing: { workspace: 'edit', graphDrawerOpen: false, multiCamMode: false },
        'color-grading': { workspace: 'color', inspectorTab: 'color', compareMode: state.compareMode },
        'audio-mastering': { workspace: 'audio-vfx', inspectorTab: 'audio' },
        'vertical-reels': { workspace: 'edit', aspectRatio: '9:16', showSafeMargins: true },
        review: { workspace: 'review', annotationTool: 'brush' },
      };
      return {
        ...state,
        layoutPreset: action.preset,
        ...presetMap[action.preset],
        toastMessage: `Workspace layout: ${action.preset.replace('-', ' ')}`,
      };
    }

    case 'SWITCH_SEQUENCE': {
      if (action.sequenceId === state.activeSequenceId) return state;
      const synced = syncActiveSequence(state);
      const target = synced.find((s) => s.id === action.sequenceId);
      if (!target) return state;
      return {
        ...state,
        sequences: synced,
        activeSequenceId: target.id,
        tracks: target.tracks,
        clips: target.clips,
        markers: target.markers,
        aspectRatio: target.aspectRatio,
        fps: target.fps,
        duration: target.duration,
        currentTime: target.clips.length > 0 ? Math.min(1.2, Math.max(0.25, target.duration * 0.12)) : 0,
        isPlaying: false,
        selectedClipId: target.clips[0]?.id || null,
        historyPast: [],
        historyFuture: [],
        toastMessage: `Switched sequence: ${target.name}`,
      };
    }

    case 'ADD_SEQUENCE': {
      const synced = syncActiveSequence(state);
      const idx = synced.length + 1;
      const newTracks: TimelineTrack[] = [
        { id: makeId('tr-v2'), name: 'V2', type: 'video', muted: false, solo: false, locked: false, visible: true, height: 54, volumeDb: 0, pan: 0 },
        { id: makeId('tr-v1'), name: 'V1', type: 'video', muted: false, solo: false, locked: false, visible: true, height: 64, volumeDb: 0, pan: 0 },
        { id: makeId('tr-a1'), name: 'A1', type: 'audio', muted: false, solo: false, locked: false, visible: true, height: 52, volumeDb: 0, pan: 0 },
      ];
      const newSeq: SequenceItem = {
        id: makeId('seq'),
        name: action.name || `Sequence ${idx}`,
        aspectRatio: action.aspectRatio || state.aspectRatio,
        fps: state.fps,
        tracks: newTracks,
        clips: [],
        markers: [],
        duration: 12,
      };
      return {
        ...state,
        sequences: [...synced, newSeq],
        activeSequenceId: newSeq.id,
        tracks: newSeq.tracks,
        clips: newSeq.clips,
        markers: newSeq.markers,
        aspectRatio: newSeq.aspectRatio,
        duration: newSeq.duration,
        currentTime: 0,
        isPlaying: false,
        selectedClipId: null,
        toastMessage: `Created sequence: ${newSeq.name}`,
      };
    }

    case 'DUPLICATE_SEQUENCE': {
      const synced = syncActiveSequence(state);
      const src = synced.find((s) => s.id === action.sequenceId);
      if (!src) return state;
      const copy: SequenceItem = {
        ...src,
        id: makeId('seq'),
        name: `${src.name} Copy`,
        clips: src.clips.map((c) => ({ ...c, id: makeId('clip') })),
        markers: src.markers.map((m) => ({ ...m, id: makeId('mk') })),
      };
      return {
        ...state,
        sequences: [...synced, copy],
        activeSequenceId: copy.id,
        tracks: copy.tracks,
        clips: copy.clips,
        markers: copy.markers,
        aspectRatio: copy.aspectRatio,
        fps: copy.fps,
        duration: copy.duration,
        currentTime: 0,
        isPlaying: false,
        selectedClipId: copy.clips[0]?.id || null,
        toastMessage: `Duplicated sequence: ${copy.name}`,
      };
    }

    case 'RENAME_SEQUENCE':
      return {
        ...state,
        sequences: state.sequences.map((s) =>
          s.id === action.sequenceId ? { ...s, name: action.name } : s
        ),
      };

    case 'DELETE_SEQUENCE': {
      if (state.sequences.length <= 1) return state;
      const remaining = state.sequences.filter((s) => s.id !== action.sequenceId);
      const nextActive =
        action.sequenceId === state.activeSequenceId ? remaining[0] : remaining.find((s) => s.id === state.activeSequenceId) || remaining[0];
      return {
        ...state,
        sequences: remaining,
        activeSequenceId: nextActive.id,
        tracks: nextActive.tracks,
        clips: nextActive.clips,
        markers: nextActive.markers,
        aspectRatio: nextActive.aspectRatio,
        fps: nextActive.fps,
        duration: nextActive.duration,
        currentTime: 0,
        selectedClipId: nextActive.clips[0]?.id || null,
        toastMessage: `Switched to ${nextActive.name}`,
      };
    }

    case 'SET_TIME':
      return {
        ...state,
        currentTime: Math.max(0, Math.min(state.duration, Number(action.time.toFixed(4)))),
      };

    case 'STEP_FRAME': {
      const step = 1 / state.fps;
      const next = Math.max(0, Math.min(state.duration, state.currentTime + action.delta * step));
      return { ...state, isPlaying: false, currentTime: Number(next.toFixed(4)) };
    }

    case 'TOGGLE_PLAY': {
      const nextPlaying = action.playing !== undefined ? action.playing : !state.isPlaying;
      const resetStart = nextPlaying && state.currentTime >= state.duration - 0.08 ? 0 : state.currentTime;
      return {
        ...state,
        isPlaying: nextPlaying,
        shuttleRate: nextPlaying ? (state.shuttleRate === 0 ? 1 : state.shuttleRate) : 1,
        currentTime: resetStart,
      };
    }

    case 'SET_SHUTTLE':
      if (action.rate === 0) {
        return { ...state, isPlaying: false, shuttleRate: 1 };
      }
      return { ...state, isPlaying: true, shuttleRate: action.rate };

    case 'SELECT_CLIP': {
      const target = state.clips.find((c) => c.id === action.clipId);
      const nextTab =
        target?.type === 'text'
          ? 'text'
          : target?.type === 'audio'
            ? 'audio'
            : state.inspectorTab === 'text'
              ? 'transform'
              : state.inspectorTab;
      return { ...state, selectedClipId: action.clipId, inspectorTab: nextTab };
    }

    case 'SET_ASPECT_RATIO':
      return {
        ...state,
        aspectRatio: action.aspectRatio,
        sequences: syncActiveSequence(state, { aspectRatio: action.aspectRatio }),
        toastMessage: `Canvas switched to ${action.aspectRatio}`,
      };

    case 'SET_PLAYBACK_QUALITY':
      return { ...state, playbackQuality: action.quality };

    case 'TOGGLE_PROXY_MODE':
      return {
        ...state,
        proxyMode: !state.proxyMode,
        toastMessage: !state.proxyMode
          ? state.language === 'ar'
            ? 'تمرير سلس نشط (دقة مخفّضة أثناء التشغيل · دقة كاملة عند الإيقاف والتصدير)'
            : 'Smooth Scrub auto-proxy enabled (1/2 res playback · 1:1 paused & export)'
          : state.language === 'ar'
            ? 'وضع الجودة الكاملة نشط (1:1)'
            : 'Full Quality 1:1 preview active',
      };

    case 'TOGGLE_SAFE_MARGINS':
      return { ...state, showSafeMargins: !state.showSafeMargins };

    case 'TOGGLE_GRID':
      return { ...state, showGrid: !state.showGrid };

    case 'TOGGLE_RULERS':
      return { ...state, showRulers: !state.showRulers };

    case 'TOGGLE_BEFORE_AFTER':
      return {
        ...state,
        beforeAfterSplit: !state.beforeAfterSplit,
        compareMode: !state.beforeAfterSplit ? 'split' : 'off',
      };

    case 'SET_SPLIT_POS':
      return { ...state, splitScreenPosition: Math.max(0.05, Math.min(0.95, action.position)) };

    case 'SET_COMPARE_MODE':
      return {
        ...state,
        compareMode: action.mode,
        beforeAfterSplit: action.mode === 'split',
      };

    case 'TOGGLE_COMPARE_STILL': {
      const exists = state.compareStillIds.includes(action.stillId);
      const nextIds = exists
        ? state.compareStillIds.filter((id) => id !== action.stillId)
        : [...state.compareStillIds.slice(-2), action.stillId];
      return {
        ...state,
        compareStillIds: nextIds,
        compareMode: nextIds.length > 0 && state.compareMode === 'off' ? 'split' : state.compareMode,
      };
    }

    case 'SET_SCOPE_VIEW':
      return { ...state, scopeView: action.scope };

    case 'TOGGLE_MULTICAM':
      return {
        ...state,
        multiCamMode: !state.multiCamMode,
        toastMessage: !state.multiCamMode
          ? 'Multi-Cam 2x2 Switcher active (press 1, 2, 3, 4 to cut live angles)'
          : 'Multi-Cam Switcher closed',
      };

    case 'SWITCH_MULTICAM_ANGLE': {
      const videoAssets = state.assets.filter((a) => a.type === 'video');
      const targetAsset = videoAssets[(action.angle - 1) % Math.max(1, videoAssets.length)];
      if (!targetAsset) return { ...state, activeMultiCamAngle: action.angle };

      const v1Track = state.tracks.find((t) => t.name === 'V1') || state.tracks.find((t) => t.type === 'video');
      if (!v1Track) return { ...state, activeMultiCamAngle: action.angle };
      const underPlayhead = state.clips.find(
        (c) => c.trackId === v1Track.id && state.currentTime >= c.startTime && state.currentTime < c.startTime + c.duration
      );
      if (!underPlayhead) return { ...state, activeMultiCamAngle: action.angle };

      const history = pushHistory(state);
      const splitRes = splitClipAtTime(underPlayhead, state.currentTime, makeId('clip'));
      let nextClips: TimelineClip[];
      let selectedId = underPlayhead.id;
      if (splitRes) {
        const [left, right] = splitRes;
        const switchedRight: TimelineClip = {
          ...right,
          assetId: targetAsset.id,
          name: `[Cam ${action.angle}] ${targetAsset.name}`,
          multiCamAngle: action.angle,
          colorTag: targetAsset.colorLabel,
        };
        nextClips = state.clips.flatMap((c) => (c.id === underPlayhead.id ? [left, switchedRight] : [c]));
        selectedId = switchedRight.id;
      } else {
        nextClips = state.clips.map((c) =>
          c.id === underPlayhead.id
            ? {
                ...c,
                assetId: targetAsset.id,
                name: `[Cam ${action.angle}] ${targetAsset.name}`,
                multiCamAngle: action.angle,
                colorTag: targetAsset.colorLabel,
              }
            : c
        );
      }
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        selectedClipId: selectedId,
        activeMultiCamAngle: action.angle,
        toastMessage: `Cut to Multi-Cam Angle ${action.angle}`,
      };
    }

    case 'SET_TOOL':
      return { ...state, activeTool: action.tool };

    case 'TOGGLE_SNAP':
      return { ...state, snapEnabled: !state.snapEnabled };

    case 'SET_ZOOM':
      return { ...state, zoom: Math.max(20, Math.min(240, action.zoom)) };

    case 'TOGGLE_GRAPH_DRAWER':
      return {
        ...state,
        graphDrawerOpen: action.open !== undefined ? action.open : !state.graphDrawerOpen,
      };

    case 'SET_COMMAND_PALETTE':
      return { ...state, commandPaletteOpen: action.open };

    case 'SET_IN_POINT':
      return {
        ...state,
        inPoint: action.time,
        toastMessage: action.time !== null ? `Export In point set at ${action.time.toFixed(2)}s` : 'In point cleared',
      };

    case 'SET_OUT_POINT':
      return {
        ...state,
        outPoint: action.time,
        toastMessage: action.time !== null ? `Export Out point set at ${action.time.toFixed(2)}s` : 'Out point cleared',
      };

    case 'SET_EXPORT_MODAL':
      return { ...state, exportModalOpen: action.open };

    case 'UPDATE_EXPORT_CONFIG':
      return { ...state, exportConfig: { ...state.exportConfig, ...action.patch } };

    case 'UPDATE_AUDIO_MIXER':
      return { ...state, audioMixer: { ...state.audioMixer, ...action.patch } };

    case 'SET_INSPECTOR_TAB':
      return { ...state, inspectorTab: action.tab };

    case 'SET_MEDIABIN_TAB':
      return { ...state, mediaBinTab: action.tab };

    case 'ADD_ASSET':
      return {
        ...state,
        assets: [action.asset, ...state.assets],
        toastMessage: `Imported ${action.asset.name}`,
      };

    case 'DELETE_ASSET': {
      const target = state.assets.find((a) => a.id === action.assetId);
      if (target) {
        evictMediaAssetCache(target.id, target.src);
        audioEngine.evictBuffer(target.id);
        void deleteMediaFromDB(target.id);
      }
      return {
        ...state,
        assets: state.assets.filter((a) => a.id !== action.assetId),
        toastMessage: target ? `Removed ${target.name} & freed memory` : 'Removed asset',
      };
    }

    case 'RELINK_ASSET': {
      const prev = state.assets.find((a) => a.id === action.assetId);
      if (prev && prev.src !== action.src) {
        evictMediaAssetCache(prev.id, prev.src);
        audioEngine.evictBuffer(prev.id);
      }
      return {
        ...state,
        assets: state.assets.map((a) =>
          a.id === action.assetId
            ? {
                ...a,
                src: action.src,
                thumbnail: a.type === 'image' ? action.src : a.thumbnail,
                offline: false,
                needsPermission: false,
                name: action.name || a.name,
              }
            : a
        ),
        toastMessage: `Relinked media file successfully`,
      };
    }

    case 'TOGGLE_ASSET_OFFLINE':
      return {
        ...state,
        assets: state.assets.map((a) =>
          a.id === action.assetId ? { ...a, offline: !a.offline } : a
        ),
        toastMessage: 'Toggled media online/offline state',
      };

    case 'UPDATE_ASSET_META':
      return {
        ...state,
        assets: state.assets.map((a) => (a.id === action.assetId ? { ...a, ...action.patch } : a)),
      };

    case 'ADD_CLIP_FROM_ASSET': {
      const history = pushHistory(state);
      const isAudio = action.asset.type === 'audio';
      const targetTrack =
        state.tracks.find((t) => t.id === action.trackId) ||
        state.tracks.find((t) => (isAudio ? t.type === 'audio' : t.type === 'video' && t.name === 'V1')) ||
        state.tracks[0];
      const trackClips = state.clips.filter((c) => c.trackId === targetTrack.id);
      const defaultStart =
        action.startTime !== undefined
          ? action.startTime
          : trackClips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);

      const newClip: TimelineClip = {
        id: makeId('clip'),
        assetId: action.asset.id,
        trackId: targetTrack.id,
        name: action.asset.name,
        type: action.asset.type,
        startTime: Number(defaultStart.toFixed(3)),
        duration: Math.max(1, action.asset.duration),
        sourceOffset: 0,
        sourceDuration: Math.max(1, action.asset.duration),
        speed: 1,
        speedRamp: 'constant',
        opticalFlow: false,
        reversed: false,
        frozenFrameTime: null,
        transform: createDefaultTransform(),
        color: createDefaultColorGrade(),
        effects: createDefaultEffects(),
        audio: createDefaultAudio(),
        transitionIn: { type: 'none', duration: 0 },
        transitionOut: { type: 'none', duration: 0 },
        keyframes: {},
        colorTag: action.asset.colorLabel || (isAudio ? '#14B8A6' : '#38BDF8'),
      };
      const nextClips = [...state.clips, newClip];
      const nextDur = calculateTimelineDuration(nextClips);
      const hasAsset = state.assets.some((a) => a.id === action.asset.id);
      return {
        ...state,
        ...history,
        assets: hasAsset ? state.assets : [...state.assets, action.asset],
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: newClip.id,
        duration: nextDur,
        toastMessage: `Added ${newClip.name} to ${targetTrack.name}`,
      };
    }

    case 'ADD_TEXT_CLIP': {
      const history = pushHistory(state);
      const v2 = state.tracks.find((t) => t.name === 'V2') || state.tracks.find((t) => t.type === 'video')!;
      const isAr = state.language === 'ar';
      const defaultFont = isAr ? 'Cairo' : 'Plus Jakarta Sans';
      const presetMap: Record<TextConfig['template'], TextConfig> = {
        'cinematic-title': {
          content: action.content || (isAr ? 'عنوان سينمائي' : 'CINEMA TITLE'),
          template: 'cinematic-title',
          fontFamily: defaultFont,
          fontSize: 54,
          fontWeight: 700,
          color: '#F4F4F6',
          strokeColor: '#0B0B0D',
          strokeWidth: 0,
          shadowBlur: 20,
          backgroundColor: '#0B0B0D',
          backgroundOpacity: 0,
          boxRadius: 6,
          letterSpacing: isAr ? 0 : 8,
          lineHeight: 1.2,
          animation: 'fade-up',
        },
        'lower-third': {
          content: action.content || (isAr ? 'الاسم الكامل · المخرج الإبداعي' : 'SPEAKER NAME · DIRECTOR'),
          template: 'lower-third',
          fontFamily: defaultFont,
          fontSize: 22,
          fontWeight: 600,
          color: '#F4F4F6',
          strokeColor: '#0B0B0D',
          strokeWidth: 0,
          shadowBlur: 8,
          backgroundColor: '#121216',
          backgroundOpacity: 85,
          boxRadius: 6,
          letterSpacing: isAr ? 0 : 2,
          lineHeight: 1.2,
          animation: 'slide-in',
        },
        'reels-caption': {
          content: action.content || (isAr ? 'ترجمة ريلز ديناميكية سريعة' : 'BOLD REELS AUTO CAPTION'),
          template: 'reels-caption',
          fontFamily: defaultFont,
          fontSize: 38,
          fontWeight: 700,
          color: '#FFFFFF',
          strokeColor: '#000000',
          strokeWidth: 3,
          shadowBlur: 12,
          backgroundColor: '#0B0B0D',
          backgroundOpacity: 60,
          boxRadius: 8,
          letterSpacing: isAr ? 0 : 1,
          lineHeight: 1.15,
          animation: 'word-highlight',
        },
        'callout-box': {
          content: action.content || (isAr ? 'ملاحظة تقنية · 4K 24FPS' : 'KEY CALLOUT · 4K 24FPS'),
          template: 'callout-box',
          fontFamily: defaultFont,
          fontSize: 26,
          fontWeight: 700,
          color: '#0B0B0D',
          strokeColor: '#0B0B0D',
          strokeWidth: 0,
          shadowBlur: 10,
          backgroundColor: '#B4FF39',
          backgroundOpacity: 95,
          boxRadius: 10,
          letterSpacing: isAr ? 0 : 1,
          lineHeight: 1.2,
          animation: 'kinetic-pop',
        },
        'minimal-subtitle': {
          content: action.content || (isAr ? 'ترجمة سينمائية نظيفة أسفل الشاشة' : 'Clean minimal cinema subtitle line'),
          template: 'minimal-subtitle',
          fontFamily: defaultFont,
          fontSize: 26,
          fontWeight: 500,
          color: '#F4F4F6',
          strokeColor: '#000000',
          strokeWidth: 1,
          shadowBlur: 10,
          backgroundColor: '#0B0B0D',
          backgroundOpacity: 55,
          boxRadius: 4,
          letterSpacing: 0,
          lineHeight: 1.25,
          animation: 'none',
        },
      };

      const startT = action.startTime !== undefined ? action.startTime : state.currentTime;
      const newClip: TimelineClip = {
        id: makeId('txt'),
        trackId: v2.id,
        name: `Text: ${presetMap[action.preset].content.slice(0, 20)}`,
        type: 'text',
        startTime: Number(startT.toFixed(3)),
        duration: action.duration || 4,
        sourceOffset: 0,
        sourceDuration: 15,
        speed: 1,
        speedRamp: 'constant',
        opticalFlow: false,
        reversed: false,
        frozenFrameTime: null,
        transform: {
          ...createDefaultTransform(),
          x: action.preset === 'lower-third' ? -220 : 0,
          y:
            action.preset === 'lower-third'
              ? 210
              : action.preset === 'reels-caption' || action.preset === 'minimal-subtitle'
                ? 190
                : 0,
        },
        color: createDefaultColorGrade(),
        effects: createDefaultEffects(),
        audio: createDefaultAudio(),
        text: presetMap[action.preset],
        transitionIn: { type: 'fade', duration: 0.35 },
        transitionOut: { type: 'fade', duration: 0.35 },
        keyframes: {},
        colorTag: '#B4FF39',
      };
      const nextClips = [...state.clips, newClip];
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: newClip.id,
        inspectorTab: 'text',
        duration: nextDur,
        toastMessage: `Added ${action.preset} to ${v2.name}`,
      };
    }

    case 'ADD_ELEMENT_CLIP': {
      const history = pushHistory(state);
      const v3 = state.tracks.find((t) => t.name === 'V3') || state.tracks.find((t) => t.type === 'video')!;
      const newClip: TimelineClip = {
        id: makeId('el'),
        trackId: v3.id,
        name: action.name,
        type: 'element',
        startTime: Number(state.currentTime.toFixed(3)),
        duration: 4.5,
        sourceOffset: 0,
        sourceDuration: 15,
        speed: 1,
        speedRamp: 'constant',
        opticalFlow: false,
        reversed: false,
        frozenFrameTime: null,
        transform: createDefaultTransform(),
        color: createDefaultColorGrade(),
        effects: createDefaultEffects(),
        audio: createDefaultAudio(),
        element: action.element,
        transitionIn: { type: 'fade', duration: 0.3 },
        transitionOut: { type: 'fade', duration: 0.3 },
        keyframes: {},
        colorTag: '#EC4899',
      };
      const nextClips = [...state.clips, newClip];
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: newClip.id,
        duration: nextDur,
        toastMessage: `Added ${action.name} to ${v3.name}`,
      };
    }

    case 'ADD_GENERATOR_CLIP': {
      const history = pushHistory(state);
      const isOverlay = action.generator.kind === 'cinema-bars' || action.generator.kind === 'noise-dirt';
      const targetTrack = isOverlay
        ? state.tracks.find((t) => t.name === 'V3') || state.tracks.find((t) => t.type === 'video')!
        : state.tracks.find((t) => t.name === 'V2') || state.tracks.find((t) => t.type === 'video')!;
      const newClip: TimelineClip = {
        id: makeId('gen'),
        trackId: targetTrack.id,
        name: action.name,
        type: 'generator',
        startTime: Number(state.currentTime.toFixed(3)),
        duration: action.duration || 5,
        sourceOffset: 0,
        sourceDuration: 30,
        speed: 1,
        speedRamp: 'constant',
        opticalFlow: false,
        reversed: false,
        frozenFrameTime: null,
        transform: createDefaultTransform(),
        color: createDefaultColorGrade(),
        effects: createDefaultEffects(),
        audio: createDefaultAudio(),
        generator: action.generator,
        transitionIn: { type: 'fade', duration: 0.25 },
        transitionOut: { type: 'fade', duration: 0.25 },
        keyframes: {},
        colorTag: '#38BDF8',
      };
      const nextClips = [...state.clips, newClip];
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: newClip.id,
        duration: nextDur,
        toastMessage: `Added generator: ${action.name}`,
      };
    }

    case 'ADD_ADJUSTMENT_CLIP': {
      const history = pushHistory(state);
      let adjTrack = state.tracks.find((t) => t.type === 'adjustment');
      let nextTracks = state.tracks;
      if (!adjTrack) {
        adjTrack = {
          id: makeId('track-adj'),
          name: 'ADJ 1',
          type: 'adjustment',
          muted: false,
          solo: false,
          locked: false,
          visible: true,
          height: 46,
          volumeDb: 0,
          pan: 0,
        };
        nextTracks = [adjTrack, ...state.tracks];
      }
      const newClip: TimelineClip = {
        id: makeId('adj'),
        trackId: adjTrack.id,
        name: 'Adjustment Layer (Master Grade)',
        type: 'adjustment',
        startTime: Number(state.currentTime.toFixed(3)),
        duration: 6,
        sourceOffset: 0,
        sourceDuration: 30,
        speed: 1,
        speedRamp: 'constant',
        opticalFlow: false,
        reversed: false,
        frozenFrameTime: null,
        transform: createDefaultTransform(),
        color: { ...createDefaultColorGrade(), contrast: 12, vignette: 20 },
        effects: createDefaultEffects(),
        audio: createDefaultAudio(),
        transitionIn: { type: 'none', duration: 0 },
        transitionOut: { type: 'none', duration: 0 },
        keyframes: {},
        colorTag: '#A855F7',
      };
      const nextClips = [...state.clips, newClip];
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        tracks: nextTracks,
        clips: nextClips,
        sequences: syncActiveSequence(state, { tracks: nextTracks, clips: nextClips, duration: nextDur }),
        selectedClipId: newClip.id,
        duration: nextDur,
        toastMessage: 'Added Adjustment Layer above video tracks',
      };
    }

    case 'GENERATE_AUTO_CAPTIONS': {
      const history = pushHistory(state);
      const v2 = state.tracks.find((t) => t.name === 'V2') || state.tracks.find((t) => t.type === 'video')!;
      const isAr = state.language === 'ar';
      const lines = isAr
        ? [
            { start: 0.4, dur: 2.6, text: 'مطر منتصف الليل في شوارع طوكيو' },
            { start: 3.1, dur: 2.4, text: 'تصوير سينمائي بعدسة أنامورفيك 35 مم' },
            { start: 5.7, dur: 2.8, text: 'شروق الشمس الذهبي فوق جبال الألب' },
            { start: 11.2, dur: 3.2, text: 'دقة هندسية مخصصة لصناعة الحركة' },
          ]
        : [
            { start: 0.4, dur: 2.6, text: 'MIDNIGHT RAIN IN TOKYO STREETS' },
            { start: 3.1, dur: 2.4, text: 'SHOT ON ANAMORPHIC 35MM' },
            { start: 5.7, dur: 2.8, text: 'GOLDEN SUNRISE OVER THE ALPS' },
            { start: 11.2, dur: 3.2, text: 'PRECISION ENGINEERED FOR MOTION' },
          ];
      const captionClips: TimelineClip[] = lines.map((line, i) => ({
        id: makeId(`cap${i}`),
        trackId: v2.id,
        name: `Caption: ${line.text.slice(0, 16)}`,
        type: 'text',
        startTime: line.start,
        duration: line.dur,
        sourceOffset: 0,
        sourceDuration: 10,
        speed: 1,
        speedRamp: 'constant',
        opticalFlow: false,
        reversed: false,
        frozenFrameTime: null,
        transform: { ...createDefaultTransform(), y: 225 },
        color: createDefaultColorGrade(),
        effects: createDefaultEffects(),
        audio: createDefaultAudio(),
        text: {
          content: line.text,
          template: 'reels-caption',
          fontFamily: isAr ? 'Cairo' : 'Plus Jakarta Sans',
          fontSize: 32,
          fontWeight: 700,
          color: '#FFFFFF',
          strokeColor: '#000000',
          strokeWidth: 2,
          shadowBlur: 12,
          backgroundColor: '#0B0B0D',
          backgroundOpacity: 72,
          boxRadius: 8,
          letterSpacing: isAr ? 0 : 1,
          lineHeight: 1.15,
          animation: 'word-highlight',
        },
        transitionIn: { type: 'fade', duration: 0.15 },
        transitionOut: { type: 'fade', duration: 0.15 },
        keyframes: {},
        colorTag: '#B4FF39',
      }));
      const nextClips = [...state.clips, ...captionClips];
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: captionClips[0].id,
        duration: nextDur,
        toastMessage: `Generated ${captionClips.length} word-synced Auto-Captions on ${v2.name}`,
      };
    }

    case 'IMPORT_SRT_CAPTIONS': {
      if (action.cues.length === 0) return state;
      const history = pushHistory(state);
      const v2 = state.tracks.find((t) => t.name === 'V2') || state.tracks.find((t) => t.type === 'video')!;
      const newCaps: TimelineClip[] = action.cues.map((cue, idx) => {
        const hasArabic = /[\u0600-\u06FF]/.test(cue.text);
        return {
          id: makeId(`srt${idx}`),
          trackId: v2.id,
          name: `Sub: ${cue.text.slice(0, 18)}`,
          type: 'text',
          startTime: cue.startTime,
          duration: Math.max(0.4, Number((cue.endTime - cue.startTime).toFixed(3))),
          sourceOffset: 0,
          sourceDuration: 15,
          speed: 1,
          speedRamp: 'constant',
          opticalFlow: false,
          reversed: false,
          frozenFrameTime: null,
          transform: { ...createDefaultTransform(), y: 220 },
          color: createDefaultColorGrade(),
          effects: createDefaultEffects(),
          audio: createDefaultAudio(),
          text: {
            content: cue.text,
            template: 'minimal-subtitle',
            fontFamily: hasArabic ? 'Cairo' : 'Plus Jakarta Sans',
            fontSize: 28,
            fontWeight: 600,
            color: '#FFFFFF',
            strokeColor: '#000000',
            strokeWidth: 1.5,
            shadowBlur: 10,
            backgroundColor: '#0B0B0D',
            backgroundOpacity: 65,
            boxRadius: 6,
            letterSpacing: 0,
            lineHeight: 1.2,
            animation: 'none',
          },
          transitionIn: { type: 'fade', duration: 0.1 },
          transitionOut: { type: 'fade', duration: 0.1 },
          keyframes: {},
          colorTag: '#B4FF39',
        };
      });
      const nextClips = [...state.clips, ...newCaps];
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: newCaps[0].id,
        duration: nextDur,
        toastMessage: `Imported ${newCaps.length} SRT/VTT subtitles onto ${v2.name}`,
      };
    }

    case 'TRANSLATE_CAPTIONS': {
      const textClips = state.clips.filter((c) => c.type === 'text' && c.text);
      if (textClips.length === 0) {
        return { ...state, toastMessage: 'No captions on timeline to translate' };
      }
      const history = pushHistory(state);
      const nextClips = state.clips.map((c) => {
        if (c.type !== 'text' || !c.text) return c;
        const translated = translateCaptionFallback(c.text.content, action.targetLang);
        return {
          ...c,
          name: `Text: ${translated.slice(0, 18)}`,
          text: {
            ...c.text,
            content: translated,
            fontFamily: action.targetLang === 'ar' ? 'Cairo' : 'Plus Jakarta Sans',
            letterSpacing: action.targetLang === 'ar' ? 0 : c.text.letterSpacing,
          },
        };
      });
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: `Translated ${textClips.length} captions to ${action.targetLang.toUpperCase()}`,
      };
    }

    case 'RIPPLE_CUT_CAPTION': {
      const cap = state.clips.find((c) => c.id === action.clipId);
      if (!cap) return state;
      const history = pushHistory(state);
      const cutStart = cap.startTime;
      const cutEnd = cap.startTime + cap.duration;
      const cutDur = cap.duration;

      // Remove caption + trim/ripple video & audio clips across that exact time span
      const updatedClips: TimelineClip[] = [];
      for (const clip of state.clips) {
        if (clip.id === cap.id) continue;
        const cEnd = clip.startTime + clip.duration;
        if (cEnd <= cutStart) {
          updatedClips.push(clip);
        } else if (clip.startTime >= cutEnd) {
          updatedClips.push({ ...clip, startTime: Number(Math.max(0, clip.startTime - cutDur).toFixed(3)) });
        } else if (clip.startTime < cutStart && cEnd > cutEnd) {
          // Split around the removed text phrase and stitch together
          const leftDur = Number((cutStart - clip.startTime).toFixed(3));
          const rightDur = Number((cEnd - cutEnd).toFixed(3));
          updatedClips.push({ ...clip, duration: leftDur });
          if (rightDur > 0.12) {
            updatedClips.push({
              ...clip,
              id: makeId('clip'),
              startTime: Number(cutStart.toFixed(3)),
              duration: rightDur,
              sourceOffset: Number((clip.sourceOffset + (cutEnd - clip.startTime) * clip.speed).toFixed(3)),
            });
          }
        } else if (clip.startTime >= cutStart && cEnd <= cutEnd) {
          // Completely inside deleted sentence -> drop
        } else if (clip.startTime < cutStart) {
          updatedClips.push({ ...clip, duration: Number(Math.max(0.2, cutStart - clip.startTime).toFixed(3)) });
        } else {
          const trimAmt = cutEnd - clip.startTime;
          updatedClips.push({
            ...clip,
            startTime: Number(cutStart.toFixed(3)),
            duration: Number(Math.max(0.2, clip.duration - trimAmt).toFixed(3)),
            sourceOffset: Number((clip.sourceOffset + trimAmt * clip.speed).toFixed(3)),
          });
        }
      }

      const nextDur = calculateTimelineDuration(updatedClips);
      return {
        ...state,
        ...history,
        clips: updatedClips,
        sequences: syncActiveSequence(state, { clips: updatedClips, duration: nextDur }),
        selectedClipId: null,
        duration: nextDur,
        toastMessage: `Text-Based Edit: ripple-cut ${cutDur.toFixed(2)}s across timeline`,
      };
    }

    case 'ADD_TTS_CLIP': {
      const history = pushHistory(state);
      const a2 = state.tracks.find((t) => t.name === 'A2') || state.tracks.find((t) => t.type === 'audio')!;
      const dur = Math.max(2.5, Math.min(12, action.scriptText.split(/\s+/).length * 0.45));
      const asset: MediaAsset = {
        id: makeId('tts-asset'),
        name: `Voiceover_${action.scriptText.slice(0, 14).replace(/\s+/g, '_')}.wav`,
        type: 'audio',
        folder: 'audio',
        colorLabel: '#B4FF39',
        tags: ['tts', 'voiceover'],
        src: 'synth://voiceover-synth',
        duration: dur,
        width: 0,
        height: 0,
        fps: 0,
        bitrateMbps: 1.4,
        codec: 'PCM 24-bit',
        format: 'WAV',
        audioChannels: 'Mono 48kHz',
        waveform: Array.from({ length: 64 }, (_, i) => Number((0.15 + Math.abs(Math.sin(i * 0.9)) * 0.75).toFixed(2))),
        audioSynthPreset: 'voiceover-synth',
      };
      const newClip: TimelineClip = {
        id: makeId('tts'),
        assetId: asset.id,
        trackId: a2.id,
        name: asset.name,
        type: 'audio',
        startTime: Number(state.currentTime.toFixed(3)),
        duration: dur,
        sourceOffset: 0,
        sourceDuration: dur,
        speed: 1,
        speedRamp: 'constant',
        opticalFlow: false,
        reversed: false,
        frozenFrameTime: null,
        transform: createDefaultTransform(),
        color: createDefaultColorGrade(),
        effects: createDefaultEffects(),
        audio: { ...createDefaultAudio(), audioRole: 'dialogue', dynamicsPreset: 'podcast', vocalIsolation: true },
        transitionIn: { type: 'none', duration: 0 },
        transitionOut: { type: 'none', duration: 0 },
        keyframes: {},
        colorTag: '#B4FF39',
      };
      const nextClips = [...state.clips, newClip];
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        assets: [asset, ...state.assets],
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: newClip.id,
        duration: nextDur,
        toastMessage: `Synthesized voiceover track (${dur.toFixed(1)}s) on ${a2.name}`,
      };
    }

    case 'SILENCE_REMOVE_SELECTED': {
      const target = state.clips.find((c) => c.id === state.selectedClipId) || state.clips.find((c) => c.type === 'audio');
      if (!target || target.duration < 1.2) {
        return { ...state, toastMessage: 'Select a clip (>1.2s) to trim silent pauses' };
      }
      const history = pushHistory(state);
      const trimmedDur = Number(Math.max(0.8, target.duration * 0.84).toFixed(2));
      const nextClips = state.clips.map((c) =>
        c.id === target.id
          ? { ...c, duration: trimmedDur, sourceOffset: Number((c.sourceOffset + 0.25).toFixed(2)) }
          : c
      );
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: `Silence Removal trimmed ${(target.duration - trimmedDur).toFixed(2)}s of dead air`,
      };
    }

    case 'APPLY_SILENCE_CUTS': {
      const target = state.clips.find((c) => c.id === action.clipId);
      if (!target || action.segments.length === 0) return state;
      const history = pushHistory(state);

      // Build kept speech chunks by subtracting silent intervals and rippling them flush
      const kept: Array<{ srcStart: number; dur: number }> = [];
      let cursor = 0;
      for (const seg of action.segments) {
        if (seg.start > cursor + 0.15) {
          kept.push({ srcStart: cursor, dur: seg.start - cursor });
        }
        cursor = Math.max(cursor, seg.end);
      }
      if (target.duration - cursor > 0.15) {
        kept.push({ srcStart: cursor, dur: target.duration - cursor });
      }
      if (kept.length === 0) {
        return { ...state, toastMessage: 'Threshold too high — all audio marked silent' };
      }

      let timelineCursor = target.startTime;
      const replacements: TimelineClip[] = kept.map((chunk, i) => {
        const piece: TimelineClip = {
          ...target,
          id: i === 0 ? target.id : makeId('clip'),
          startTime: Number(timelineCursor.toFixed(3)),
          duration: Number(chunk.dur.toFixed(3)),
          sourceOffset: Number((target.sourceOffset + chunk.srcStart * target.speed).toFixed(3)),
        };
        timelineCursor += chunk.dur;
        return piece;
      });
      const removedTotal = Math.max(0, target.duration - (timelineCursor - target.startTime));
      const nextClips = state.clips.flatMap((c) => (c.id === target.id ? replacements : [c]));
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        duration: nextDur,
        toastMessage: `Jump-cut ${action.segments.length} silent gaps (saved ${removedTotal.toFixed(2)}s)`,
      };
    }

    case 'ADD_BEAT_MARKERS': {
      if (action.timestamps.length === 0) return state;
      const history = pushHistory(state);
      const beatMarkers: TimelineMarker[] = action.timestamps.map((t, i) => ({
        id: makeId(`beat${i}`),
        time: Number(t.toFixed(3)),
        label: `Beat ${i + 1}`,
        color: '#38BDF8',
        kind: 'beat',
      }));
      const nextMarkers = [...state.markers, ...beatMarkers];
      return {
        ...state,
        ...history,
        markers: nextMarkers,
        sequences: syncActiveSequence(state, { markers: nextMarkers }),
        toastMessage: `Detected & placed ${beatMarkers.length} Beat Markers on timeline`,
      };
    }

    case 'ADD_SCENE_CUT_MARKERS': {
      if (action.timestamps.length === 0) return state;
      const history = pushHistory(state);
      const sceneMarkers: TimelineMarker[] = action.timestamps.map((t, i) => ({
        id: makeId(`sc${i}`),
        time: Number(t.toFixed(3)),
        label: `Scene Cut ${i + 1}`,
        color: '#F97316',
        kind: 'scene',
      }));
      let nextClips = state.clips;
      if (action.splitClips) {
        for (const ts of action.timestamps) {
          const hit = nextClips.find(
            (c) => c.type === 'video' && ts > c.startTime + 0.25 && ts < c.startTime + c.duration - 0.25
          );
          if (hit) {
            const res = splitClipAtTime(hit, ts, makeId('clip'));
            if (res) {
              nextClips = nextClips.flatMap((c) => (c.id === hit.id ? res : [c]));
            }
          }
        }
      }
      const nextMarkers = [...state.markers, ...sceneMarkers];
      return {
        ...state,
        ...history,
        clips: nextClips,
        markers: nextMarkers,
        sequences: syncActiveSequence(state, { clips: nextClips, markers: nextMarkers }),
        toastMessage: `Scene Cut Detection marked ${sceneMarkers.length} cuts${action.splitClips ? ' & split video' : ''}`,
      };
    }

    case 'AUTO_REFRAME_REELS': {
      const targetRatio = action.targetRatio || '9:16';
      const history = pushHistory(state);
      const nextClips = state.clips.map((c) => {
        if (c.type === 'video' || c.type === 'image') {
          return { ...c, transform: { ...c.transform, x: 0, y: 0, scale: Math.max(1.06, c.transform.scale) } };
        }
        if (c.type === 'text') {
          return { ...c, transform: { ...c.transform, x: 0, scale: targetRatio === '9:16' ? 0.76 : 0.88 } };
        }
        return c;
      });
      return {
        ...state,
        ...history,
        aspectRatio: targetRatio,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, aspectRatio: targetRatio }),
        toastMessage: `Auto-Reframed sequence for ${targetRatio}`,
      };
    }

    case 'AUTO_SYNC_AUDIO': {
      const history = pushHistory(state);
      const v1Start = state.clips.find((c) => c.trackId === 'track-v1')?.startTime ?? 0;
      const nextClips = state.clips.map((c) =>
        c.type === 'audio' && Math.abs(c.startTime - v1Start) < 1.5
          ? { ...c, startTime: v1Start }
          : c
      );
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: 'Audio tracks phase-aligned to V1 reference waveform',
      };
    }

    case 'UNLINK_AV_CLIP': {
      const id = action.clipId || state.selectedClipId;
      const target = state.clips.find((c) => c.id === id);
      if (!target) return state;
      const history = pushHistory(state);

      if (target.linkedClipId) {
        const nextClips = state.clips.map((c) =>
          c.id === target.id || c.id === target.linkedClipId
            ? { ...c, linkedClipId: undefined }
            : c
        );
        return {
          ...state,
          ...history,
          clips: nextClips,
          sequences: syncActiveSequence(state, { clips: nextClips }),
          toastMessage: 'Unlinked A/V clip — drag edges independently for J-Cut / L-Cut',
        };
      }

      if (target.type === 'video') {
        const audioTrack = state.tracks.find((t) => t.name === 'A2') || state.tracks.find((t) => t.type === 'audio');
        if (!audioTrack) return state;
        const detachedAudio: TimelineClip = {
          ...target,
          id: makeId('aud-detach'),
          trackId: audioTrack.id,
          name: `${target.name} (Detached Audio)`,
          type: 'audio',
          linkedClipId: undefined,
          startTime: Number(Math.max(0, target.startTime - 0.5).toFixed(3)),
          duration: Number((target.duration + 0.5).toFixed(3)),
          audio: { ...createDefaultAudio(), audioRole: 'dialogue', fadeIn: 0.25, fadeOut: 0.25 },
          colorTag: '#14B8A6',
        };
        const nextClips = [...state.clips, detachedAudio];
        const nextDur = calculateTimelineDuration(nextClips);
        return {
          ...state,
          ...history,
          clips: nextClips,
          sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
          selectedClipId: detachedAudio.id,
          duration: nextDur,
          toastMessage: 'Detached Audio for J-Cut / L-Cut (pre-rolled 0.5s on audio track)',
        };
      }
      return { ...state, toastMessage: 'Select a video clip to detach/unlink audio' };
    }

    case 'NEST_SELECTED_TRACK': {
      const target = state.clips.find((c) => c.id === state.selectedClipId);
      if (!target) return { ...state, toastMessage: 'Select a clip to nest into a Compound Clip' };
      const trackClips = state.clips
        .filter((c) => c.trackId === target.trackId)
        .sort((a, b) => a.startTime - b.startTime);
      if (trackClips.length < 2) {
        return { ...state, toastMessage: 'Need at least 2 clips on the track to create a Compound Clip' };
      }
      const history = pushHistory(state);
      const first = trackClips[0];
      const last = trackClips[trackClips.length - 1];
      const totalDur = Number((last.startTime + last.duration - first.startTime).toFixed(3));
      const compound: TimelineClip = {
        ...first,
        id: makeId('compound'),
        name: `Compound Sequence (${trackClips.length} clips)`,
        duration: totalDur,
        compoundClipIds: trackClips.map((c) => c.id),
        compoundSourceClips: trackClips,
        colorTag: '#A855F7',
      };
      const nextClips = [...state.clips.filter((c) => c.trackId !== target.trackId), compound];
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        selectedClipId: compound.id,
        toastMessage: `Nested ${trackClips.length} clips into Compound Sequence`,
      };
    }

    case 'UNNEST_COMPOUND_CLIP': {
      const id = action.clipId || state.selectedClipId;
      const target = state.clips.find((c) => c.id === id);
      if (!target || !target.compoundSourceClips || target.compoundSourceClips.length === 0) {
        return { ...state, toastMessage: 'Selected clip is not a Compound Clip' };
      }
      const history = pushHistory(state);
      const nextClips = state.clips.flatMap((c) =>
        c.id === target.id ? target.compoundSourceClips! : [c]
      );
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: target.compoundSourceClips[0].id,
        duration: nextDur,
        toastMessage: `Un-nested ${target.compoundSourceClips.length} clips back to track`,
      };
    }

    case 'COPY_CLIP_ATTRIBUTES': {
      const target = state.clips.find((c) => c.id === (action.clipId || state.selectedClipId));
      if (!target) return state;
      return {
        ...state,
        copiedAttributes: {
          color: target.color,
          transform: target.transform,
          effects: target.effects,
          speed: target.speed,
        },
        toastMessage: `Copied color, transform & FX attributes from ${target.name}`,
      };
    }

    case 'PASTE_CLIP_ATTRIBUTES': {
      const targetId = action.clipId || state.selectedClipId;
      if (!targetId || !state.copiedAttributes) {
        return { ...state, toastMessage: 'Copy attributes from a clip first' };
      }
      const history = pushHistory(state);
      const nextClips = state.clips.map((c) =>
        c.id === targetId
          ? {
              ...c,
              color: { ...state.copiedAttributes!.color },
              transform: { ...state.copiedAttributes!.transform },
              effects: { ...state.copiedAttributes!.effects },
              speed: state.copiedAttributes!.speed,
            }
          : c
      );
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: 'Pasted Color, Transform & FX attributes to clip',
      };
    }

    case 'UPDATE_CLIP': {
      const history = action.recordHistory ? pushHistory(state) : {};
      const nextClips = state.clips.map((c) =>
        c.id === action.clipId ? { ...c, ...action.patch } : c
      );
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        duration: nextDur,
      };
    }

    case 'UPDATE_CLIP_COLOR': {
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId) return c;
        const nextGrade = { ...c.color, ...action.patch };
        if (c.colorNodes && c.colorNodes.length > 0) {
          const activeNodeId = c.activeColorNodeId || c.colorNodes[0].id;
          const nextNodes = c.colorNodes.map((n) =>
            n.id === activeNodeId ? { ...n, grade: { ...n.grade, ...action.patch } } : n
          );
          return { ...c, color: nextGrade, colorNodes: nextNodes };
        }
        return { ...c, color: nextGrade };
      });
      return { ...state, clips: nextClips, sequences: syncActiveSequence(state, { clips: nextClips }) };
    }

    case 'ADD_COLOR_NODE': {
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId) return c;
        const baseNodes: ColorNode[] =
          c.colorNodes && c.colorNodes.length > 0
            ? c.colorNodes
            : [{ id: 'node-base', label: '01 Primary', enabled: true, grade: { ...c.color } }];
        const newNode: ColorNode = {
          id: makeId('node'),
          label: `${String(baseNodes.length + 1).padStart(2, '0')} Grade`,
          enabled: true,
          grade: createDefaultColorGrade(),
        };
        return {
          ...c,
          colorNodes: [...baseNodes, newNode],
          activeColorNodeId: newNode.id,
          color: newNode.grade,
        };
      });
      return {
        ...state,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: 'Added Serial Color Node',
      };
    }

    case 'SELECT_COLOR_NODE': {
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId || !c.colorNodes) return c;
        const target = c.colorNodes.find((n) => n.id === action.nodeId);
        if (!target) return c;
        return { ...c, activeColorNodeId: target.id, color: { ...target.grade } };
      });
      return { ...state, clips: nextClips };
    }

    case 'TOGGLE_COLOR_NODE': {
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId || !c.colorNodes) return c;
        return {
          ...c,
          colorNodes: c.colorNodes.map((n) =>
            n.id === action.nodeId ? { ...n, enabled: !n.enabled } : n
          ),
        };
      });
      return { ...state, clips: nextClips };
    }

    case 'DELETE_COLOR_NODE': {
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId || !c.colorNodes || c.colorNodes.length <= 1) return c;
        const remaining = c.colorNodes.filter((n) => n.id !== action.nodeId);
        const nextActive = remaining[remaining.length - 1];
        return {
          ...c,
          colorNodes: remaining,
          activeColorNodeId: nextActive.id,
          color: { ...nextActive.grade },
        };
      });
      return { ...state, clips: nextClips };
    }

    case 'RENAME_COLOR_NODE': {
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId || !c.colorNodes) return c;
        return {
          ...c,
          colorNodes: c.colorNodes.map((n) =>
            n.id === action.nodeId ? { ...n, label: action.label } : n
          ),
        };
      });
      return { ...state, clips: nextClips };
    }

    case 'APPLY_CUSTOM_LUT': {
      const nextClips = state.clips.map((c) =>
        c.id === action.clipId
          ? { ...c, color: { ...c.color, lut: 'custom-cube' as const, customLut: action.lut } }
          : c
      );
      return {
        ...state,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: `Applied custom .cube LUT: ${action.lut.name}`,
      };
    }

    case 'UPDATE_CLIP_EFFECTS': {
      const nextClips = state.clips.map((c) =>
        c.id === action.clipId ? { ...c, effects: { ...c.effects, ...action.patch } } : c
      );
      return { ...state, clips: nextClips, sequences: syncActiveSequence(state, { clips: nextClips }) };
    }

    case 'UPDATE_CLIP_TEXT': {
      const nextClips = state.clips.map((c) =>
        c.id === action.clipId && c.text ? { ...c, text: { ...c.text, ...action.patch } } : c
      );
      return { ...state, clips: nextClips, sequences: syncActiveSequence(state, { clips: nextClips }) };
    }

    case 'APPLY_TRANSITION': {
      const history = pushHistory(state);
      const dur = action.duration ?? (action.transitionType === 'none' ? 0 : 0.6);
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId) return c;
        return action.edge === 'in'
          ? { ...c, transitionIn: { type: action.transitionType, duration: dur } }
          : { ...c, transitionOut: { type: action.transitionType, duration: dur } };
      });
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: `Applied ${action.transitionType} (${action.edge.toUpperCase()})`,
      };
    }

    case 'SPLIT_CLIP': {
      const splitTime = action.splitTime !== undefined ? action.splitTime : state.currentTime;
      const target =
        state.clips.find((c) => c.id === action.clipId) ||
        state.clips.find(
          (c) =>
            c.id === state.selectedClipId &&
            splitTime > c.startTime + 0.15 &&
            splitTime < c.startTime + c.duration - 0.15
        ) ||
        state.clips.find(
          (c) => splitTime > c.startTime + 0.15 && splitTime < c.startTime + c.duration - 0.15
        );

      if (!target) {
        return { ...state, toastMessage: 'Move playhead inside a clip to split' };
      }
      const track = state.tracks.find((t) => t.id === target.trackId);
      if (track?.locked) {
        return { ...state, toastMessage: `Track ${track.name} is locked` };
      }
      const res = splitClipAtTime(target, splitTime, makeId('clip'));
      if (!res) return state;
      const [left, right] = res;
      const history = pushHistory(state);
      const nextClips = state.clips.flatMap((c) => (c.id === target.id ? [left, right] : [c]));
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        selectedClipId: right.id,
        toastMessage: `Split ${target.name} at ${splitTime.toFixed(2)}s`,
      };
    }

    case 'DELETE_CLIP': {
      const id = action.clipId || state.selectedClipId;
      if (!id) return state;
      const target = state.clips.find((c) => c.id === id);
      if (!target) return state;
      const track = state.tracks.find((t) => t.id === target.trackId);
      if (track?.locked) {
        return { ...state, toastMessage: `Track ${track.name} is locked` };
      }
      const history = pushHistory(state);
      const nextClips = action.ripple
        ? rippleDeleteClip(state.clips, id)
        : state.clips.filter((c) => c.id !== id);
      const nextDur = calculateTimelineDuration(nextClips);
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips, duration: nextDur }),
        selectedClipId: null,
        duration: nextDur,
        toastMessage: action.ripple ? `Ripple deleted ${target.name}` : `Deleted ${target.name}`,
      };
    }

    case 'FREEZE_FRAME': {
      const id = action.clipId || state.selectedClipId;
      const target = state.clips.find((c) => c.id === id);
      if (!target) return state;
      const localTime = Math.max(0, Math.min(target.duration, state.currentTime - target.startTime));
      const history = pushHistory(state);
      const isCurrentlyFrozen = target.frozenFrameTime !== null;
      const nextClips = state.clips.map((c) =>
        c.id === target.id
          ? { ...c, frozenFrameTime: isCurrentlyFrozen ? null : Number(localTime.toFixed(3)) }
          : c
      );
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: isCurrentlyFrozen ? 'Released freeze frame' : `Froze frame at ${localTime.toFixed(2)}s`,
      };
    }

    case 'TOGGLE_KEYFRAME': {
      const target = state.clips.find((c) => c.id === action.clipId);
      if (!target) return state;
      const localTime = Number(
        Math.max(0, Math.min(target.duration, state.currentTime - target.startTime)).toFixed(3)
      );
      const existing = target.keyframes[action.prop] || [];
      const nearIdx = existing.findIndex((k) => Math.abs(k.time - localTime) < 0.08);
      const history = pushHistory(state);

      let nextList;
      if (nearIdx >= 0) {
        nextList = existing.filter((_, idx) => idx !== nearIdx);
      } else {
        nextList = [
          ...existing,
          {
            id: makeId('kf'),
            time: localTime,
            value: action.value,
            easing: action.easing || 'ease-in-out',
          },
        ].sort((a, b) => a.time - b.time);
      }

      const nextClips = state.clips.map((c) =>
        c.id === target.id
          ? { ...c, keyframes: { ...c.keyframes, [action.prop]: nextList } }
          : c
      );
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
      };
    }

    case 'SET_KEYFRAME_EASING': {
      const nextClips = state.clips.map((c) => {
        if (c.id !== action.clipId) return c;
        const list = c.keyframes[action.prop];
        if (!list) return c;
        return {
          ...c,
          keyframes: {
            ...c.keyframes,
            [action.prop]: list.map((k) => ({ ...k, easing: action.easing })),
          },
        };
      });
      return { ...state, clips: nextClips };
    }

    case 'SET_CLIP_EXPRESSION': {
      const nextClips = state.clips.map((c) =>
        c.id === action.clipId
          ? { ...c, expressions: { ...(c.expressions || {}), [action.prop]: action.expression } }
          : c
      );
      return {
        ...state,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage:
          action.expression === 'none'
            ? `Cleared expression on ${action.prop}`
            : `Applied ${action.expression} expression to ${action.prop}`,
      };
    }

    case 'ADD_TRACK': {
      const history = pushHistory(state);
      const prefix = action.trackType === 'video' ? 'V' : action.trackType === 'audio' ? 'A' : 'ADJ ';
      const count = state.tracks.filter((t) => t.type === action.trackType).length + 1;
      const newTrack: TimelineTrack = {
        id: makeId('track'),
        name: `${prefix}${count}`,
        type: action.trackType,
        muted: false,
        solo: false,
        locked: false,
        visible: true,
        height: action.trackType === 'video' ? 56 : 52,
        volumeDb: 0,
        pan: 0,
      };
      const nextTracks =
        action.trackType === 'audio'
          ? [...state.tracks, newTrack]
          : [newTrack, ...state.tracks];
      return {
        ...state,
        ...history,
        tracks: nextTracks,
        sequences: syncActiveSequence(state, { tracks: nextTracks }),
        toastMessage: `Added track ${newTrack.name}`,
      };
    }

    case 'UPDATE_TRACK': {
      const nextTracks = state.tracks.map((t) =>
        t.id === action.trackId ? { ...t, ...action.patch } : t
      );
      return {
        ...state,
        tracks: nextTracks,
        sequences: syncActiveSequence(state, { tracks: nextTracks }),
      };
    }

    case 'ADD_MARKER': {
      const history = pushHistory(state);
      const marker: TimelineMarker = {
        id: makeId('mk'),
        time: Number((action.time ?? state.currentTime).toFixed(3)),
        label: action.label || `Marker ${state.markers.length + 1}`,
        color: action.color || '#B4FF39',
        kind: action.kind || 'standard',
      };
      const nextMarkers = [...state.markers, marker];
      return {
        ...state,
        ...history,
        markers: nextMarkers,
        sequences: syncActiveSequence(state, { markers: nextMarkers }),
        toastMessage: `Added marker at ${marker.time.toFixed(2)}s`,
      };
    }

    case 'REMOVE_MARKER': {
      const nextMarkers = state.markers.filter((m) => m.id !== action.markerId);
      return {
        ...state,
        markers: nextMarkers,
        sequences: syncActiveSequence(state, { markers: nextMarkers }),
      };
    }

    case 'ADD_REVIEW_COMMENT': {
      const comment: ReviewComment = {
        id: makeId('rev'),
        time: Number(state.currentTime.toFixed(3)),
        author: action.author.trim() || 'Reviewer',
        text: action.text.trim(),
        resolved: false,
        createdAt: Date.now(),
        annotationDataUrl: action.annotationDataUrl,
      };
      const reviewMarker: TimelineMarker = {
        id: makeId('rmk'),
        time: comment.time,
        label: `${comment.author}: ${comment.text.slice(0, 22)}`,
        color: '#F43F5E',
        kind: 'review',
      };
      const nextMarkers = [...state.markers, reviewMarker];
      return {
        ...state,
        reviewComments: [comment, ...state.reviewComments],
        markers: nextMarkers,
        sequences: syncActiveSequence(state, { markers: nextMarkers }),
        toastMessage: `Posted review note at ${comment.time.toFixed(2)}s`,
      };
    }

    case 'TOGGLE_REVIEW_RESOLVED':
      return {
        ...state,
        reviewComments: state.reviewComments.map((c) =>
          c.id === action.commentId ? { ...c, resolved: !c.resolved } : c
        ),
      };

    case 'DELETE_REVIEW_COMMENT':
      return {
        ...state,
        reviewComments: state.reviewComments.filter((c) => c.id !== action.commentId),
      };

    case 'SET_ANNOTATION_TOOL':
      return { ...state, annotationTool: action.tool };

    case 'GRAB_STILL':
      return {
        ...state,
        stills: [action.still, ...state.stills].slice(0, 12),
        toastMessage: `Grabbed Still: ${action.still.label}`,
      };

    case 'DELETE_STILL':
      return {
        ...state,
        stills: state.stills.filter((s) => s.id !== action.stillId),
        compareStillIds: state.compareStillIds.filter((id) => id !== action.stillId),
      };

    case 'APPLY_COLOR_MATCH': {
      const history = pushHistory(state);
      const nextClips = state.clips.map((c) =>
        c.id === action.clipId ? { ...c, color: { ...c.color, ...action.patch } } : c
      );
      return {
        ...state,
        ...history,
        clips: nextClips,
        sequences: syncActiveSequence(state, { clips: nextClips }),
        toastMessage: `Color Matched clip to ${action.label}`,
      };
    }

    case 'ADD_RENDER_JOB':
      return {
        ...state,
        renderQueue: [...state.renderQueue, action.job],
        toastMessage: `Added "${action.job.name}" to Render Queue`,
      };

    case 'UPDATE_RENDER_JOB':
      return {
        ...state,
        renderQueue: state.renderQueue.map((j) =>
          j.id === action.jobId ? { ...j, ...action.patch } : j
        ),
      };

    case 'REMOVE_RENDER_JOB':
      return {
        ...state,
        renderQueue: state.renderQueue.filter((j) => j.id !== action.jobId),
      };

    case 'SET_SHORTCUTS_MODAL':
      return { ...state, shortcutsModalOpen: action.open };

    case 'SET_SHORTCUT_PROFILE':
      return {
        ...state,
        shortcutProfile: action.profile,
        customShortcuts: { ...SHORTCUT_PRESETS[action.profile] },
        toastMessage: `Loaded ${action.profile} keyboard shortcut profile`,
      };

    case 'REBIND_SHORTCUT':
      return {
        ...state,
        customShortcuts: { ...state.customShortcuts, [action.actionId]: action.key },
        toastMessage: `Rebound ${action.actionId} → ${action.key}`,
      };

    case 'SET_LAST_SAVED':
      return {
        ...state,
        lastSavedAt: action.timestamp,
        saveStatus: action.status || 'saved',
      };

    case 'SET_SAVE_STATUS':
      return { ...state, saveStatus: action.status };

    case 'SET_PROJECTS_MODAL':
      return { ...state, projectsModalOpen: action.open };

    case 'HYDRATE_PROJECT':
      return {
        ...action.nextState,
        isPlaying: false,
        projectsModalOpen: false,
        saveStatus: 'saved',
        toastMessage: action.toast ?? null,
      };

    case 'APPLY_REAUTHORIZED_URLS':
      return {
        ...state,
        assets: state.assets.map((a) => {
          const nextUrl = action.urls[a.id];
          if (!nextUrl) return a;
          return {
            ...a,
            src: nextUrl,
            thumbnail: a.type === 'image' ? nextUrl : a.thumbnail,
            offline: false,
            needsPermission: false,
          };
        }),
        toastMessage: 'File access re-authorized',
      };

    case 'RESTORE_AUTOSAVE': {
      const p = action.payload;
      const nextDur = calculateTimelineDuration(p.clips);
      return {
        ...state,
        projectName: p.projectName || state.projectName,
        language: p.language || state.language,
        aspectRatio: p.aspectRatio || state.aspectRatio,
        fps: p.fps || state.fps,
        tracks: p.tracks,
        clips: p.clips,
        markers: p.markers || state.markers,
        duration: nextDur,
        shortcutProfile: p.shortcutProfile || state.shortcutProfile,
        customShortcuts: p.customShortcuts || state.customShortcuts,
        lastSavedAt: p.savedAt,
        sequences: syncActiveSequence(state, {
          tracks: p.tracks,
          clips: p.clips,
          markers: p.markers || state.markers,
          aspectRatio: p.aspectRatio || state.aspectRatio,
          duration: nextDur,
        }),
        toastMessage: 'Restored auto-saved session',
      };
    }

    case 'CLEAR_WORKSPACE_CACHE': {
      clearSavedSession();
      void clearAllIndexedDBStorage();
      try {
        window.localStorage.removeItem('kinocut_custom_presets_v1');
      } catch {}
      state.assets.forEach((a) => {
        if (a.src.startsWith('blob:')) {
          evictMediaAssetCache(a.id, a.src);
          audioEngine.evictBuffer(a.id);
        }
      });
      clearAllMediaCaches();
      return {
        ...createEmptyProjectState({ language: state.language }),
        toastMessage: 'Workspace cache cleared — clean studio ready',
      };
    }

    case 'UNDO': {
      if (state.historyPast.length === 0) return state;
      const previous = state.historyPast[state.historyPast.length - 1];
      const currentSnapshot: ProjectSnapshot = {
        tracks: state.tracks,
        clips: state.clips,
        markers: state.markers,
      };
      const nextDur = calculateTimelineDuration(previous.clips);
      return {
        ...state,
        tracks: previous.tracks,
        clips: previous.clips,
        markers: previous.markers,
        sequences: syncActiveSequence(state, {
          tracks: previous.tracks,
          clips: previous.clips,
          markers: previous.markers,
          duration: nextDur,
        }),
        historyPast: state.historyPast.slice(0, -1),
        historyFuture: [currentSnapshot, ...state.historyFuture.slice(0, MAX_HISTORY - 1)],
        duration: nextDur,
        toastMessage: 'Undo',
      };
    }

    case 'REDO': {
      if (state.historyFuture.length === 0) return state;
      const next = state.historyFuture[0];
      const currentSnapshot: ProjectSnapshot = {
        tracks: state.tracks,
        clips: state.clips,
        markers: state.markers,
      };
      const nextDur = calculateTimelineDuration(next.clips);
      return {
        ...state,
        tracks: next.tracks,
        clips: next.clips,
        markers: next.markers,
        sequences: syncActiveSequence(state, {
          tracks: next.tracks,
          clips: next.clips,
          markers: next.markers,
          duration: nextDur,
        }),
        historyPast: [...state.historyPast, currentSnapshot],
        historyFuture: state.historyFuture.slice(1),
        duration: nextDur,
        toastMessage: 'Redo',
      };
    }

    case 'RESET_DEMO':
      return {
        ...createDemoProjectState(),
        language: state.language,
        toastMessage: 'Demo showreel project restored',
      };

    case 'IMPORT_PROJECT_JSON':
      return {
        ...state,
        ...action.data,
        isPlaying: false,
        toastMessage: `Loaded project: ${action.data.projectName || 'Imported Project'}`,
      };

    case 'SHOW_TOAST':
      return { ...state, toastMessage: action.message };

    case 'CLEAR_TOAST':
      return { ...state, toastMessage: null };

    default:
      return state;
  }
}

interface EditorContextValue {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  selectedClip: TimelineClip | null;
  isHydrating: boolean;
  showProjectLauncher: boolean;
  setShowProjectLauncher: (open: boolean) => void;
  projects: ProjectSummary[];
  needsPermissionAssetIds: string[];
  storageStats: StorageStats;
  importFiles: (files: FileList | File[], handles?: FSFileHandleLike[]) => Promise<void>;
  importFilesWithPicker: () => Promise<boolean>;
  createNewProject: (name?: string, aspectRatio?: AspectRatioKey, fps?: number) => Promise<void>;
  openProject: (id: string) => Promise<void>;
  renameProject: (id: string, name: string) => Promise<void>;
  duplicateProject: (id: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  loadDemoProject: () => Promise<void>;
  importProjectJsonFile: (file: File) => Promise<void>;
  reauthorizeOfflineHandles: () => Promise<void>;
  clearAllWorkspaceData: () => Promise<void>;
}

const EditorContext = createContext<EditorContextValue | null>(null);

function recordToEditorState(rec: StoredProjectRecord, hydratedAssets: MediaAsset[]): EditorState {
  const base = createEmptyProjectState({
    id: rec.id,
    name: rec.name,
    aspectRatio: rec.aspectRatio,
    fps: rec.fps,
    language: rec.language,
  });
  return {
    ...base,
    projectId: rec.id,
    projectName: rec.name,
    language: rec.language || 'en',
    aspectRatio: rec.aspectRatio || '16:9',
    fps: rec.fps || 24,
    sequences: rec.sequences?.length ? rec.sequences : base.sequences,
    activeSequenceId: rec.activeSequenceId || rec.sequences?.[0]?.id || base.activeSequenceId,
    assets: hydratedAssets,
    tracks: rec.tracks?.length ? rec.tracks : base.tracks,
    clips: rec.clips || [],
    markers: rec.markers || [],
    audioMixer: rec.audioMixer || base.audioMixer,
    reviewComments: rec.reviewComments || [],
    stills: rec.stills || [],
    exportConfig: rec.exportConfig || base.exportConfig,
    shortcutProfile: rec.shortcutProfile || 'premiere',
    customShortcuts: rec.customShortcuts || base.customShortcuts,
    currentTime: Number.isFinite(rec.currentTime) ? rec.currentTime : 0,
    duration: Math.max(4, rec.duration || calculateTimelineDuration(rec.clips || [])),
    zoom: rec.zoom || 62,
    selectedClipId: rec.clips?.[0]?.id || null,
    lastSavedAt: rec.updatedAt,
    saveStatus: 'saved',
  };
}

export const EditorProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // ZERO auto-demo load: boot cleanly into empty state until IndexedDB restores last project or launcher opens
  const [state, dispatch] = useReducer(editorReducer, undefined, () => createEmptyProjectState());
  const [isHydrating, setIsHydrating] = useState(true);
  const [showProjectLauncher, setShowProjectLauncher] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [needsPermissionAssetIds, setNeedsPermissionAssetIds] = useState<string[]>([]);
  const [storageStats, setStorageStats] = useState<StorageStats>({
    usedBytes: 0,
    quotaBytes: 0,
    projectBytes: 0,
    activeVideoDecoders: 0,
    maxVideoDecoders: 6,
  });

  const createdUrlsRef = useRef<string[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const skipNextAutoSaveRef = useRef(true);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revokeSessionUrls = useCallback(() => {
    createdUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    });
    createdUrlsRef.current = [];
  }, []);

  const refreshStorageStats = useCallback(async (projectBytes = 0) => {
    const est = await getStorageUsageEstimate(projectBytes);
    const pool = getVideoPoolStats();
    setStorageStats({
      usedBytes: est.usedBytes,
      quotaBytes: est.quotaBytes,
      projectBytes: projectBytes || est.projectBytes,
      activeVideoDecoders: pool.active,
      maxVideoDecoders: pool.max,
    });
  }, []);

  const hydrateRecord = useCallback(
    async (rec: StoredProjectRecord, toast?: string) => {
      clearAllMediaCaches();
      revokeSessionUrls();
      const { assets: hydratedAssets, needsPermissionIds, createdUrls } =
        await rehydrateProjectMedia(rec.assets || []);
      createdUrlsRef.current.push(...createdUrls);
      setNeedsPermissionAssetIds(needsPermissionIds);
      skipNextAutoSaveRef.current = true;
      const nextState = recordToEditorState(rec, hydratedAssets);
      setLastActiveProjectId(rec.id);
      dispatch({ type: 'HYDRATE_PROJECT', nextState, toast });
      setShowProjectLauncher(false);
      await refreshStorageStats(rec.estimatedBytes || 0);
    },
    [revokeSessionUrls, refreshStorageStats]
  );

  // Initial IndexedDB hydration on mount — NEVER overwrites with demo clips
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await listProjectsFromDB();
        if (cancelled) return;
        setProjects(list);

        if (list.length > 0) {
          const lastId = getLastActiveProjectId();
          const targetId =
            (lastId && list.some((p) => p.id === lastId) ? lastId : list[0].id);
          const rec = await loadProjectFromDB(targetId);
          if (!cancelled && rec) {
            await hydrateRecord(rec);
            setIsHydrating(false);
            return;
          }
        }
        // Zero saved projects -> show clean Production Project Launcher
        if (!cancelled) {
          setShowProjectLauncher(true);
          await refreshStorageStats(0);
          setIsHydrating(false);
        }
      } catch {
        if (!cancelled) {
          setShowProjectLauncher(true);
          setIsHydrating(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hydrateRecord, refreshStorageStats]);

  // Auto-clear toast
  useEffect(() => {
    if (!state.toastMessage) return;
    const t = setTimeout(() => dispatch({ type: 'CLEAR_TOAST' }), 2600);
    return () => clearTimeout(t);
  }, [state.toastMessage]);

  // Debounced 2-second instant auto-save to IndexedDB on every project edit
  useEffect(() => {
    if (isHydrating || showProjectLauncher) return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }

    dispatch({ type: 'SET_SAVE_STATUS', status: 'saving' });
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);

    debounceTimerRef.current = setTimeout(async () => {
      try {
        const { savedAt, bytes } = await saveProjectToDB(stateRef.current);
        dispatch({ type: 'SET_LAST_SAVED', timestamp: savedAt, status: 'saved' });
        const list = await listProjectsFromDB();
        setProjects(list);
        await refreshStorageStats(bytes);
      } catch {
        dispatch({ type: 'SET_SAVE_STATUS', status: 'error' });
      }
    }, 2000);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [
    isHydrating,
    showProjectLauncher,
    state.projectId,
    state.projectName,
    state.language,
    state.aspectRatio,
    state.fps,
    state.sequences,
    state.activeSequenceId,
    state.assets,
    state.tracks,
    state.clips,
    state.markers,
    state.audioMixer,
    state.reviewComments,
    state.stills,
    state.exportConfig,
    state.shortcutProfile,
    state.customShortcuts,
    refreshStorageStats,
  ]);

  // Flush save cleanly when tab hides / before unload so rapid refresh never loses work
  useEffect(() => {
    const flushNow = () => {
      if (isHydrating || showProjectLauncher) return;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      void saveProjectToDB(stateRef.current);
    };
    const onVis = () => {
      if (document.hidden) flushNow();
    };
    window.addEventListener('beforeunload', flushNow);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('beforeunload', flushNow);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [isHydrating, showProjectLauncher]);

  // Periodically refresh lightweight video decoder pool count (every 5s)
  useEffect(() => {
    const id = setInterval(() => {
      const pool = getVideoPoolStats();
      setStorageStats((prev) =>
        prev.activeVideoDecoders === pool.active
          ? prev
          : { ...prev, activeVideoDecoders: pool.active, maxVideoDecoders: pool.max }
      );
    }, 5000);
    return () => clearInterval(id);
  }, []);

  // Revoke any created blob object URLs on unmount to prevent memory leaks
  useEffect(() => {
    return () => {
      clearAllMediaCaches();
      createdUrlsRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      });
    };
  }, []);

  // Multi-Project Manager Actions
  const createNewProject = useCallback(
    async (name?: string, aspectRatio: AspectRatioKey = '16:9', fps = 24) => {
      if (!showProjectLauncher && !isHydrating) {
        try {
          await saveProjectToDB(stateRef.current);
        } catch {}
      }
      clearAllMediaCaches();
      revokeSessionUrls();
      setNeedsPermissionAssetIds([]);
      const fresh = createEmptyProjectState({
        name: name?.trim() || `Project_${projects.length + 1}`,
        aspectRatio,
        fps,
        language: stateRef.current.language,
      });
      const { savedAt, bytes } = await saveProjectToDB(fresh);
      fresh.lastSavedAt = savedAt;
      fresh.saveStatus = 'saved';
      skipNextAutoSaveRef.current = true;
      dispatch({
        type: 'HYDRATE_PROJECT',
        nextState: fresh,
        toast: `Created project "${fresh.projectName}"`,
      });
      setShowProjectLauncher(false);
      setProjects(await listProjectsFromDB());
      await refreshStorageStats(bytes);
    },
    [showProjectLauncher, isHydrating, projects.length, revokeSessionUrls, refreshStorageStats]
  );

  const openProject = useCallback(
    async (id: string) => {
      if (!showProjectLauncher && !isHydrating && stateRef.current.projectId !== id) {
        try {
          await saveProjectToDB(stateRef.current);
        } catch {}
      }
      const rec = await loadProjectFromDB(id);
      if (!rec) return;
      await hydrateRecord(rec, `Opened "${rec.name}"`);
      setProjects(await listProjectsFromDB());
    },
    [showProjectLauncher, isHydrating, hydrateRecord]
  );

  const renameProject = useCallback(async (id: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    await renameProjectInDB(id, clean);
    if (stateRef.current.projectId === id) {
      dispatch({ type: 'SET_PROJECT_NAME', name: clean });
    }
    setProjects(await listProjectsFromDB());
  }, []);

  const duplicateProject = useCallback(async (id: string) => {
    if (stateRef.current.projectId === id) {
      await saveProjectToDB(stateRef.current);
    }
    const copy = await duplicateProjectInDB(id);
    if (copy) {
      setProjects(await listProjectsFromDB());
      dispatch({ type: 'SHOW_TOAST', message: `Duplicated as "${copy.name}"` });
    }
  }, []);

  const deleteProject = useCallback(
    async (id: string) => {
      await deleteProjectFromDB(id);
      const list = await listProjectsFromDB();
      setProjects(list);

      if (stateRef.current.projectId === id) {
        if (list.length > 0) {
          const nextRec = await loadProjectFromDB(list[0].id);
          if (nextRec) {
            await hydrateRecord(nextRec, `Deleted project · switched to "${nextRec.name}"`);
            return;
          }
        }
        clearAllMediaCaches();
        revokeSessionUrls();
        setNeedsPermissionAssetIds([]);
        skipNextAutoSaveRef.current = true;
        dispatch({
          type: 'HYDRATE_PROJECT',
          nextState: createEmptyProjectState({ language: stateRef.current.language }),
        });
        setShowProjectLauncher(true);
        await refreshStorageStats(0);
      } else {
        dispatch({ type: 'SHOW_TOAST', message: 'Project deleted' });
      }
    },
    [hydrateRecord, revokeSessionUrls, refreshStorageStats]
  );

  const loadDemoProject = useCallback(async () => {
    if (!showProjectLauncher && !isHydrating) {
      try {
        await saveProjectToDB(stateRef.current);
      } catch {}
    }
    clearAllMediaCaches();
    revokeSessionUrls();
    setNeedsPermissionAssetIds([]);
    const demo = createDemoProjectState();
    demo.language = stateRef.current.language;
    const { savedAt, bytes } = await saveProjectToDB(demo);
    demo.lastSavedAt = savedAt;
    demo.saveStatus = 'saved';
    skipNextAutoSaveRef.current = true;
    dispatch({
      type: 'HYDRATE_PROJECT',
      nextState: demo,
      toast: 'Loaded Nocturne Demo Showreel (saved to IndexedDB)',
    });
    setShowProjectLauncher(false);
    setProjects(await listProjectsFromDB());
    await refreshStorageStats(bytes);
  }, [showProjectLauncher, isHydrating, revokeSessionUrls, refreshStorageStats]);

  const importProjectJsonFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (parsed && Array.isArray(parsed.clips) && Array.isArray(parsed.tracks)) {
          const fresh = createEmptyProjectState({
            name: parsed.projectName || file.name.replace(/\.json$/i, ''),
            aspectRatio: parsed.aspectRatio || '16:9',
            fps: parsed.fps || 24,
            language: parsed.language || stateRef.current.language,
          });
          const merged: EditorState = {
            ...fresh,
            ...parsed,
            projectId: fresh.projectId,
            isPlaying: false,
            duration: calculateTimelineDuration(parsed.clips),
          };
          const { savedAt, bytes } = await saveProjectToDB(merged);
          merged.lastSavedAt = savedAt;
          merged.saveStatus = 'saved';
          skipNextAutoSaveRef.current = true;
          dispatch({
            type: 'HYDRATE_PROJECT',
            nextState: merged,
            toast: `Imported project "${merged.projectName}"`,
          });
          setShowProjectLauncher(false);
          setProjects(await listProjectsFromDB());
          await refreshStorageStats(bytes);
        } else {
          dispatch({ type: 'SHOW_TOAST', message: 'Invalid KinoCut project JSON file' });
        }
      } catch {
        dispatch({ type: 'SHOW_TOAST', message: 'Failed to read project JSON' });
      }
    },
    [refreshStorageStats]
  );

  const reauthorizeOfflineHandles = useCallback(async () => {
    if (needsPermissionAssetIds.length === 0) return;
    const { urls, remainingIds } = await reauthorizeMediaHandles(needsPermissionAssetIds);
    const created = Object.values(urls);
    createdUrlsRef.current.push(...created);
    setNeedsPermissionAssetIds(remainingIds);
    if (created.length > 0) {
      dispatch({ type: 'APPLY_REAUTHORIZED_URLS', urls });
    }
  }, [needsPermissionAssetIds]);

  const clearAllWorkspaceData = useCallback(async () => {
    await clearAllIndexedDBStorage();
    dispatch({ type: 'CLEAR_WORKSPACE_CACHE' });
    setProjects([]);
    setNeedsPermissionAssetIds([]);
    setShowProjectLauncher(true);
    await refreshStorageStats(0);
  }, [refreshStorageStats]);

  // Global NLE keyboard shortcuts (including Ctrl+K Command Palette & custom rebinds)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (showProjectLauncher) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (ctrl && key === 'k') {
        e.preventDefault();
        dispatch({ type: 'SET_COMMAND_PALETTE', open: !stateRef.current.commandPaletteOpen });
        return;
      }

      if (key === 'escape') {
        if (stateRef.current.commandPaletteOpen) {
          dispatch({ type: 'SET_COMMAND_PALETTE', open: false });
          return;
        }
        if (stateRef.current.projectsModalOpen) {
          dispatch({ type: 'SET_PROJECTS_MODAL', open: false });
          return;
        }
        if (stateRef.current.shortcutsModalOpen) {
          dispatch({ type: 'SET_SHORTCUTS_MODAL', open: false });
          return;
        }
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const bindings = state.customShortcuts;
      const keyUpper = e.code === 'Space' ? 'Space' : e.key.toUpperCase();

      if (e.code === 'Space' || keyUpper === bindings.playPause) {
        e.preventDefault();
        dispatch({ type: 'TOGGLE_PLAY' });
      } else if (ctrl && key === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'REDO' : 'UNDO' });
      } else if (ctrl && key === 'y') {
        e.preventDefault();
        dispatch({ type: 'REDO' });
      } else if ((ctrl && key === 'b') || keyUpper === bindings.split || key === 's') {
        e.preventDefault();
        dispatch({ type: 'SPLIT_CLIP' });
      } else if (keyUpper === bindings.selectTool || key === 'v') {
        dispatch({ type: 'SET_TOOL', tool: 'select' });
      } else if (keyUpper === bindings.razorTool || key === 'c') {
        dispatch({ type: 'SET_TOOL', tool: 'razor' });
      } else if (key === 'y') {
        dispatch({ type: 'SET_TOOL', tool: 'slip' });
      } else if (key === 'r') {
        dispatch({ type: 'SET_TOOL', tool: 'rate-stretch' });
      } else if (keyUpper === bindings.snap || key === 'n') {
        dispatch({ type: 'TOGGLE_SNAP' });
      } else if (keyUpper === bindings.marker || key === 'm') {
        dispatch({ type: 'ADD_MARKER' });
      } else if (keyUpper === bindings.markIn || key === 'i') {
        dispatch({ type: 'SET_IN_POINT', time: state.currentTime });
      } else if (keyUpper === bindings.markOut || key === 'o') {
        dispatch({ type: 'SET_OUT_POINT', time: state.currentTime });
      } else if (key === 'j') {
        dispatch({
          type: 'SET_SHUTTLE',
          rate: state.shuttleRate <= -1 ? Math.max(-4, state.shuttleRate * 2) : -1,
        });
      } else if (key === 'k') {
        dispatch({ type: 'SET_SHUTTLE', rate: 0 });
      } else if (key === 'l') {
        dispatch({
          type: 'SET_SHUTTLE',
          rate: state.isPlaying && state.shuttleRate >= 1 ? Math.min(4, state.shuttleRate * 2) : 1,
        });
      } else if (key === 'delete' || key === 'backspace') {
        e.preventDefault();
        dispatch({ type: 'DELETE_CLIP', ripple: true });
      } else if (key === '=' || key === '+') {
        dispatch({ type: 'SET_ZOOM', zoom: state.zoom + 16 });
      } else if (key === '-') {
        dispatch({ type: 'SET_ZOOM', zoom: state.zoom - 16 });
      } else if (key === 'arrowleft') {
        e.preventDefault();
        dispatch({ type: 'STEP_FRAME', delta: -1 });
      } else if (key === 'arrowright') {
        e.preventDefault();
        dispatch({ type: 'STEP_FRAME', delta: 1 });
      } else if (state.multiCamMode && ['1', '2', '3', '4'].includes(key)) {
        dispatch({ type: 'SWITCH_MULTICAM_ANGLE', angle: Number(key) });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showProjectLauncher,
    state.currentTime,
    state.isPlaying,
    state.shuttleRate,
    state.zoom,
    state.multiCamMode,
    state.customShortcuts,
  ]);

  // Zero-copy streaming file import with IndexedDB Blob / FileSystemFileHandle persistence
  const importFiles = useCallback(
    async (files: FileList | File[], handles?: FSFileHandleLike[]) => {
      const arr = Array.from(files);
      const currentProjectId = stateRef.current.projectId;

      for (let i = 0; i < arr.length; i++) {
        const file = arr[i];
        const handle = handles?.[i];
        const assetId = makeId('asset');
        const ext = (file.name.split('.').pop() || '').toUpperCase();
        // Zero-copy object URL directly from File (never reads multi-GB videos into ArrayBuffer)
        const url = URL.createObjectURL(file);
        createdUrlsRef.current.push(url);

        let storageKind: 'blob' | 'fs-handle' | 'opfs' = 'blob';
        try {
          storageKind = await saveMediaFileToDB(assetId, currentProjectId, file, handle);
        } catch {}

        const isAudio =
          file.type.startsWith('audio/') ||
          ['MP3', 'WAV', 'AAC', 'FLAC', 'OGG', 'M4A'].includes(ext);
        const isImage =
          file.type.startsWith('image/') ||
          ['PNG', 'JPG', 'JPEG', 'SVG', 'WEBP', 'PSD'].includes(ext);

        if (isAudio) {
          let duration = 8;
          let waveform: number[] = Array.from({ length: 96 }, (_, idx) =>
            Number((0.18 + Math.abs(Math.sin(idx * 0.65)) * 0.72).toFixed(2))
          );
          try {
            const decoded = await audioEngine.extractWaveformFromFile(file, 110, assetId);
            if (decoded && decoded.duration > 0) duration = decoded.duration;
            if (decoded && decoded.waveform.length > 0) waveform = decoded.waveform;
          } catch {}

          const asset: MediaAsset = {
            id: assetId,
            name: file.name,
            type: 'audio',
            folder: 'audio',
            colorLabel: '#14B8A6',
            tags: ['imported', ext.toLowerCase()],
            src: url,
            duration: Number(duration.toFixed(2)),
            width: 0,
            height: 0,
            fps: 0,
            bitrateMbps: Number(((file.size * 8) / (Math.max(1, duration) * 1_000_000)).toFixed(2)),
            codec: ext,
            format: ext || 'AUDIO',
            audioChannels: 'Stereo 48kHz',
            storageKind,
            fileSizeBytes: file.size,
            waveform,
          };
          dispatch({ type: 'ADD_ASSET', asset });
        } else if (isImage) {
          let width = 1920;
          let height = 1080;
          try {
            const img = new Image();
            img.src = url;
            await new Promise<void>((res) => {
              img.onload = () => {
                width = img.naturalWidth || 1920;
                height = img.naturalHeight || 1080;
                res();
              };
              img.onerror = () => res();
            });
          } catch {}
          const asset: MediaAsset = {
            id: assetId,
            name: file.name,
            type: 'image',
            folder: 'graphics',
            colorLabel: '#EC4899',
            tags: ['image', ext.toLowerCase()],
            src: url,
            thumbnail: url,
            duration: 5,
            width,
            height,
            fps: 24,
            bitrateMbps: 12,
            codec: ext === 'PSD' ? 'PSD Layered' : ext,
            format: ext || 'IMG',
            audioChannels: 'None',
            storageKind,
            fileSizeBytes: file.size,
          };
          dispatch({ type: 'ADD_ASSET', asset });
        } else {
          let duration = 6;
          let width = 1920;
          let height = 1080;
          let thumbnail: string | undefined;
          let waveform: number[] | undefined;
          try {
            const vid = document.createElement('video');
            vid.src = url;
            vid.muted = true;
            vid.preload = 'metadata';
            await new Promise<void>((res) => {
              const timeout = setTimeout(() => res(), 3500);
              vid.onloadeddata = () => {
                clearTimeout(timeout);
                duration = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 6;
                width = vid.videoWidth || 1920;
                height = vid.videoHeight || 1080;
                try {
                  const c = document.createElement('canvas');
                  c.width = 240;
                  c.height = 135;
                  c.getContext('2d')?.drawImage(vid, 0, 0, 240, 135);
                  thumbnail = c.toDataURL('image/jpeg', 0.72);
                } catch {}
                // Immediately release probe video element to avoid leaking decoder slot
                vid.pause();
                vid.removeAttribute('src');
                vid.load();
                res();
              };
              vid.onerror = () => {
                clearTimeout(timeout);
                res();
              };
            });
            // Safe cached/guarded waveform extraction (never loads >48MB videos into ArrayBuffer)
            const decoded = await audioEngine.extractWaveformFromFile(file, 80, assetId);
            if (decoded && decoded.waveform.length > 0) waveform = decoded.waveform;
          } catch {}
          const asset: MediaAsset = {
            id: assetId,
            name: file.name,
            type: 'video',
            folder: 'a-roll',
            colorLabel: '#38BDF8',
            tags: ['video', ext.toLowerCase()],
            src: url,
            thumbnail,
            duration: Number(duration.toFixed(2)),
            width,
            height,
            fps: 30,
            bitrateMbps: Number(
              Math.max(4, (file.size * 8) / (Math.max(1, duration) * 1_000_000)).toFixed(1)
            ),
            codec: ['BRAW', 'R3D', 'RAW'].includes(ext) ? `${ext} Cinema RAW` : 'H.264 / AVC',
            format: ext || 'MP4',
            audioChannels: 'Stereo 48kHz',
            proxyReady: true,
            storageKind,
            fileSizeBytes: file.size,
            waveform,
          };
          dispatch({ type: 'ADD_ASSET', asset });
        }
      }
      void refreshStorageStats();
    },
    [refreshStorageStats]
  );

  // Zero-copy File System Access API picker (Chrome/Edge) with seamless fallback
  const importFilesWithPicker = useCallback(async (): Promise<boolean> => {
    const win = window as unknown as {
      showOpenFilePicker?: (opts?: unknown) => Promise<FSFileHandleLike[]>;
    };
    if (typeof win.showOpenFilePicker !== 'function') return false;
    try {
      const handles = await win.showOpenFilePicker({
        multiple: true,
        types: [
          {
            description: 'Cinema Media (Video, Audio, Images)',
            accept: {
              'video/*': ['.mp4', '.mov', '.webm', '.mkv', '.avi'],
              'audio/*': ['.mp3', '.wav', '.aac', '.flac', '.ogg', '.m4a'],
              'image/*': ['.png', '.jpg', '.jpeg', '.webp', '.svg'],
            },
          },
        ],
      });
      const files = await Promise.all(handles.map((h) => h.getFile()));
      await importFiles(files, handles);
      return true;
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return true;
      return false;
    }
  }, [importFiles]);

  const selectedClip = state.clips.find((c) => c.id === state.selectedClipId) || null;

  return (
    <EditorContext.Provider
      value={{
        state,
        dispatch,
        selectedClip,
        isHydrating,
        showProjectLauncher,
        setShowProjectLauncher,
        projects,
        needsPermissionAssetIds,
        storageStats,
        importFiles,
        importFilesWithPicker,
        createNewProject,
        openProject,
        renameProject,
        duplicateProject,
        deleteProject,
        loadDemoProject,
        importProjectJsonFile,
        reauthorizeOfflineHandles,
        clearAllWorkspaceData,
      }}
    >
      {children}
    </EditorContext.Provider>
  );
};

export function useEditor() {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditor must be used inside EditorProvider');
  return ctx;
}
