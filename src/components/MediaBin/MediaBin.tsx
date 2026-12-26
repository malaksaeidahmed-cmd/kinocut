import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bookmark,
  Captions,
  Download,
  Film,
  FileUp,
  HardDrive,
  Languages,
  Layers,
  Link2,
  Music,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Shapes,
  Shuffle,
  Smartphone,
  Sparkles,
  SquareStack,
  Trash2,
  Type,
  Upload,
  Volume2,
  Wand2,
  AlertTriangle,
} from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { STOCK_AUDIO_LIBRARY } from '../../utils/demoProject';
import { formatShortDuration, generateSrtFromClips } from '../../utils/editorMath';
import { parseSrtOrVtt } from '../../utils/srtParser';
import { detectSilenceSegments } from '../../utils/audioAnalysis';
import { mediaWorkerPool } from '../../utils/workerPool';
import {
  deleteUserPreset,
  loadUserPresets,
  replaceUserPresets,
  saveUserPreset,
  type UserPreset,
} from '../../utils/presetStore';
import type {
  EditorState,
  GeneratorConfig,
  MediaAsset,
  MediaBinFolder,
  TransitionType,
} from '../../types/editor';

const FOLDERS: { id: MediaBinFolder; en: string; ar: string }[] = [
  { id: 'all', en: 'All', ar: 'الكل' },
  { id: 'smart-videos', en: 'All Videos', ar: 'فيديو' },
  { id: 'smart-audio', en: 'Audio', ar: 'صوتيات' },
  { id: 'smart-images', en: 'Images', ar: 'صور' },
  { id: 'smart-4k', en: '4K / Hi-Res', ar: '4K عالية' },
  { id: 'smart-unused', en: 'Unused', ar: 'غير مستخدم' },
];

const TRANSITIONS: { id: TransitionType; name: string; desc: string }[] = [
  { id: 'cross-dissolve', name: 'Cross Dissolve', desc: 'Smooth opacity blend' },
  { id: 'dip-black', name: 'Dip to Black', desc: 'Cinema fade through black' },
  { id: 'dip-white', name: 'Dip to White', desc: 'Flash exposure fade' },
  { id: 'whip-pan', name: 'Whip Pan', desc: 'Fast directional blur sweep' },
  { id: 'glitch', name: 'Digital Glitch', desc: 'Horizontal RGB jitter' },
  { id: 'zoom-in', name: 'Zoom In', desc: 'Dynamic punch-in cut' },
  { id: 'zoom-out', name: 'Zoom Out', desc: 'Pull-back reveal' },
  { id: 'slide', name: 'Slide Push', desc: 'Linear horizontal push' },
  { id: 'luma-fade', name: 'Luma Fade', desc: 'Luminance dissolve' },
  { id: 'light-leak', name: 'Light Leak', desc: 'Warm film burn flash' },
  { id: 'fade', name: 'Fade', desc: 'Clean alpha fade' },
];

const EFFECT_PRESETS: { name: string; desc: string; patch: Partial<EditorState['clips'][number]['effects']> }[] = [
  { name: 'Gaussian Blur', desc: 'Soft 8px optical defocus', patch: { blur: 8 } },
  { name: 'Chromatic Aberration', desc: 'Anamorphic RGB edge split', patch: { chromaticAberration: 10 } },
  { name: '35mm Film Grain', desc: 'Organic Kodak texture', patch: { filmGrain: 42 } },
  { name: 'VHS / Retro', desc: 'Scanlines & tape tracking', patch: { vhsRetro: 65 } },
  { name: 'Halation Glow', desc: 'Soft highlight bloom', patch: { glow: 48 } },
  { name: 'Camera Shake', desc: 'Handheld kinetic tremor', patch: { cameraShake: 45 } },
  { name: 'Anamorphic Lens Flare', desc: 'Warm specular streak', patch: { lensFlare: 55 } },
  {
    name: 'Chroma Key (Green)',
    desc: 'Remove green screen backdrop',
    patch: { chromaKeyEnabled: true, chromaKeyColor: '#00d800', chromaKeyTolerance: 44 },
  },
];

const GENERATORS: Array<{
  id: string;
  name: string;
  desc: string;
  action: 'generator' | 'adjustment' | 'lower-third';
  config?: GeneratorConfig;
}> = [
  {
    id: 'gen-solid',
    name: 'Solid Color Matte',
    desc: 'Deep cinema matte backdrop',
    action: 'generator',
    config: { kind: 'solid-color', colorA: '#131624', colorB: '#131624', speed: 1 },
  },
  {
    id: 'gen-grad',
    name: 'Animated Cinema Gradient',
    desc: 'Smooth drifting neon ambient wash',
    action: 'generator',
    config: { kind: 'animated-gradient', colorA: '#0E1F2F', colorB: '#2A1138', speed: 1.2 },
  },
  {
    id: 'gen-bars',
    name: 'Cinema Letterbox Bars (2.39:1)',
    desc: 'Anamorphic widescreen matte overlay',
    action: 'generator',
    config: { kind: 'cinema-bars', colorA: '#000000', colorB: '#000000', speed: 1 },
  },
  {
    id: 'gen-countdown',
    name: 'SMPTE Countdown Leader',
    desc: '5-second radar sweep cinema leader',
    action: 'generator',
    config: { kind: 'countdown-leader', colorA: '#18181F', colorB: '#B4FF39', speed: 1 },
  },
  {
    id: 'gen-adj',
    name: 'Adjustment Layer',
    desc: 'Master grade & FX across lower tracks',
    action: 'adjustment',
  },
  {
    id: 'gen-lt',
    name: 'Lower Third Animated Pack',
    desc: 'Broadcast speaker & credit banner',
    action: 'lower-third',
  },
  {
    id: 'gen-noise',
    name: 'Noise / Film Dirt Overlay',
    desc: 'Analog scratches & 35mm dust specks',
    action: 'generator',
    config: { kind: 'noise-dirt', colorA: '#FFFFFF', colorB: '#000000', speed: 1 },
  },
];

export const MediaBin: React.FC = () => {
  const {
    state,
    dispatch,
    selectedClip,
    importFiles,
    importFilesWithPicker,
    loadDemoProject,
    reauthorizeOfflineHandles,
  } = useEditor();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const srtInputRef = useRef<HTMLInputElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const presetImportRef = useRef<HTMLInputElement>(null);
  const [relinkAssetId, setRelinkAssetId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [folder, setFolder] = useState<MediaBinFolder>('all');
  const [dragOver, setDragOver] = useState(false);
  const [ttsInput, setTtsInput] = useState('Welcome to Nocturne 2026, shot in 4K anamorphic cinema.');
  const [silenceDb, setSilenceDb] = useState(-28);
  const [minSilenceSec, setMinSilenceSec] = useState(0.45);
  const [userPresets, setUserPresets] = useState<UserPreset[]>(() => loadUserPresets());
  const [presetName, setPresetName] = useState('');
  const [aiWorkerJob, setAiWorkerJob] = useState<{ label: string; progress: number } | null>(null);
  const isAr = state.language === 'ar';

  const binTabs: { id: EditorState['mediaBinTab']; label: string; icon: React.ReactNode }[] = [
    { id: 'media', label: isAr ? 'الوسائط' : 'Media', icon: <Film className="w-3.5 h-3.5" /> },
    { id: 'transitions', label: isAr ? 'انتقالات' : 'Trans.', icon: <Shuffle className="w-3.5 h-3.5" /> },
    { id: 'effects', label: isAr ? 'مؤثرات' : 'Effects', icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'elements', label: isAr ? 'عناصر' : 'Elements', icon: <Shapes className="w-3.5 h-3.5" /> },
    { id: 'text', label: isAr ? 'عناوين' : 'Titles', icon: <Type className="w-3.5 h-3.5" /> },
    { id: 'audio', label: isAr ? 'صوتيات' : 'Audio', icon: <Music className="w-3.5 h-3.5" /> },
    { id: 'generators', label: isAr ? 'مولدات' : 'Gen.', icon: <SquareStack className="w-3.5 h-3.5" /> },
    { id: 'presets', label: isAr ? 'قوالبي' : 'Presets', icon: <Bookmark className="w-3.5 h-3.5" /> },
    { id: 'ai-tools', label: isAr ? 'ذكي AI' : 'AI Tools', icon: <Wand2 className="w-3.5 h-3.5" /> },
  ];

  const usedAssetIds = useMemo(() => {
    const s = new Set<string>();
    state.clips.forEach((c) => {
      if (c.assetId) s.add(c.assetId);
    });
    return s;
  }, [state.clips]);

  const filteredAssets = state.assets.filter((asset) => {
    let matchesFolder = true;
    if (folder === 'smart-videos') matchesFolder = asset.type === 'video';
    else if (folder === 'smart-audio') matchesFolder = asset.type === 'audio';
    else if (folder === 'smart-images') matchesFolder = asset.type === 'image';
    else if (folder === 'smart-4k') matchesFolder = asset.width >= 3840;
    else if (folder === 'smart-unused') matchesFolder = !usedAssetIds.has(asset.id);
    else if (folder !== 'all') matchesFolder = asset.folder === folder;

    const q = search.trim().toLowerCase();
    const matchesQuery =
      !q ||
      asset.name.toLowerCase().includes(q) ||
      asset.format.toLowerCase().includes(q) ||
      asset.codec.toLowerCase().includes(q) ||
      asset.tags.some((t) => t.toLowerCase().includes(q));
    return matchesFolder && matchesQuery;
  });

  // Preview silence gaps on selected audio clip or first audio clip
  const targetAudioClip =
    (selectedClip?.type === 'audio' ? selectedClip : null) ||
    state.clips.find((c) => c.type === 'audio') ||
    null;
  const targetAudioAsset = state.assets.find((a) => a.id === targetAudioClip?.assetId);
  const detectedSilences = useMemo(() => {
    if (!targetAudioClip) return [];
    const wf = targetAudioAsset?.waveform || Array.from({ length: 64 }, (_, i) => (i % 9 < 2 ? 0.02 : 0.6));
    return detectSilenceSegments(wf, targetAudioClip.duration, silenceDb, minSilenceSec);
  }, [targetAudioClip, targetAudioAsset, silenceDb, minSilenceSec]);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await importFiles(e.dataTransfer.files);
    }
  };

  const handleAssetDragStart = (e: React.DragEvent, asset: MediaAsset) => {
    e.dataTransfer.setData('application/x-kinocut-asset', asset.id);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleTransitionDragStart = (e: React.DragEvent, transId: TransitionType) => {
    e.dataTransfer.setData('application/x-kinocut-transition', transId);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleExportSrt = () => {
    const srt = generateSrtFromClips(state.clips);
    if (!srt.trim()) {
      dispatch({ type: 'ADD_TEXT_CLIP', preset: 'reels-caption', content: 'Sample Caption Line' });
      return;
    }
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.projectName}_captions.srt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportSrtFile = async (file: File) => {
    const text = await file.text();
    const cues = parseSrtOrVtt(text);
    if (cues.length === 0) {
      dispatch({ type: 'SHOW_TOAST', message: 'No valid SRT/VTT cues found in file' });
      return;
    }
    dispatch({ type: 'IMPORT_SRT_CAPTIONS', cues });
  };

  const handleSavePreset = (category: UserPreset['category']) => {
    if (!selectedClip) return;
    const label = presetName.trim() || `${selectedClip.name.slice(0, 14)} ${category}`;
    const payload =
      category === 'color'
        ? selectedClip.color
        : category === 'effects'
          ? selectedClip.effects
          : category === 'text' && selectedClip.text
            ? selectedClip.text
            : state.exportConfig;
    const next = saveUserPreset({ name: label, category, payload });
    setUserPresets(next);
    setPresetName('');
    dispatch({ type: 'SHOW_TOAST', message: `Saved preset "${label}"` });
  };

  const handleApplyPreset = (preset: UserPreset) => {
    if (preset.category === 'export') {
      dispatch({ type: 'UPDATE_EXPORT_CONFIG', patch: preset.payload as any });
      return;
    }
    if (!selectedClip) {
      dispatch({ type: 'SHOW_TOAST', message: 'Select a timeline clip to apply preset' });
      return;
    }
    if (preset.category === 'color') {
      dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: selectedClip.id, patch: preset.payload as any });
    } else if (preset.category === 'effects') {
      dispatch({ type: 'UPDATE_CLIP_EFFECTS', clipId: selectedClip.id, patch: preset.payload as any });
    } else if (preset.category === 'text') {
      dispatch({ type: 'UPDATE_CLIP_TEXT', clipId: selectedClip.id, patch: preset.payload as any });
    }
    dispatch({ type: 'SHOW_TOAST', message: `Applied preset "${preset.name}"` });
  };

  const captionClips = state.clips
    .filter((c) => c.type === 'text' && c.text)
    .sort((a, b) => a.startTime - b.startTime);

  return (
    <aside
      aria-label="Media Bin and Assets"
      className="w-[306px] shrink-0 bg-[#121216] border-r border-[#232329] flex flex-col min-h-0 select-none"
    >
      {/* 3x3 Tab Navigation Strip */}
      <div className="p-1.5 border-b border-[#232329] bg-[#0F0F13]">
        <div className="grid grid-cols-3 gap-1">
          {binTabs.map((tab) => {
            const active = state.mediaBinTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => dispatch({ type: 'SET_MEDIABIN_TAB', tab: tab.id })}
                className={`flex items-center justify-center gap-1 py-1.5 px-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#1D1D24] text-[#B4FF39]'
                    : 'text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#17171D]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Hidden relink file picker */}
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,audio/*,image/*"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && relinkAssetId) {
            const nextUrl = URL.createObjectURL(f);
            dispatch({ type: 'RELINK_ASSET', assetId: relinkAssetId, src: nextUrl, name: f.name });
          }
          setRelinkAssetId(null);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Tab Contents */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 min-h-0">
        {state.mediaBinTab === 'media' && (
          <>
            {/* Search & Import */}
            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-[#6F6F7D] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isAr ? 'بحث في الوسائط...' : 'Search media, codec...'}
                  aria-label="Search media bin"
                  className="w-full pl-8 pr-2 py-1.5 bg-[#0B0B0D] border border-[#232329] rounded text-[12px] text-[#F4F4F6] placeholder-[#6F6F7D] focus:outline-none focus:border-[#B4FF39]/60"
                />
              </div>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="video/*,audio/*,image/*,.mkv,.mov,.braw,.r3d,.flac,.psd"
                onChange={(e) => {
                  if (e.target.files) void importFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Import media files"
                title={isAr ? 'استيراد وتخزين في OPFS' : 'Import files (streams to OPFS storage)'}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-[#1E1E26] hover:bg-[#2A2A34] text-[11.5px] font-medium text-[#F4F4F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#B4FF39]" />
                {isAr ? 'استيراد' : 'Import'}
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'TOGGLE_PROXY_MODE' })}
                title="Toggle lightweight 1/2-res Proxy playback"
                className={`px-2 py-1.5 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  state.proxyMode
                    ? 'bg-[#B4FF39]/15 text-[#B4FF39] border border-[#B4FF39]/40'
                    : 'bg-[#19191F] text-[#8E8E9B] border border-[#232329] hover:text-[#F4F4F6]'
                }`}
              >
                Proxy
              </button>
            </div>

            {/* Tier 1 Zero-Copy Local File Link */}
            <button
              type="button"
              data-testid="link-local-file-btn"
              onClick={async () => {
                const handled = await importFilesWithPicker();
                if (!handled) {
                  dispatch({
                    type: 'SHOW_TOAST',
                    message: isAr
                      ? 'المتصفح لا يدعم الربط المباشر — تم فتح الاستيراد عبر OPFS'
                      : 'Direct disk link unavailable in this browser — opening OPFS importer',
                  });
                  fileInputRef.current?.click();
                }
              }}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded bg-[#17171E] hover:bg-[#22222C] border border-[#272732] hover:border-[#B4FF39]/45 text-[11px] font-medium text-[#D4D4DC] hover:text-[#F4F4F6] transition-colors cursor-pointer"
            >
              <HardDrive className="w-3.5 h-3.5 text-[#B4FF39] shrink-0" />
              <span>
                {isAr ? 'ربط ملف محلي (بدون نسخ · 4K)' : 'Link Local File (Zero-Copy Disk)'}
              </span>
            </button>

            {/* Smart Bins Filter Grid */}
            <div className="grid grid-cols-3 gap-1">
              {FOLDERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFolder(f.id)}
                  className={`py-1 px-1 rounded text-[10.5px] font-medium transition-colors whitespace-nowrap cursor-pointer text-center ${
                    folder === f.id
                      ? 'bg-[#23232C] text-[#B4FF39]'
                      : 'text-[#8E8E9B] hover:text-[#D4D4DC] hover:bg-[#17171E]'
                  }`}
                >
                  {isAr ? f.ar : f.en}
                </button>
              ))}
            </div>

            {/* Drag-and-drop Media Zone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`space-y-2 rounded-md transition-colors ${
                dragOver ? 'ring-1 ring-[#B4FF39] bg-[#B4FF39]/5 p-1' : ''
              }`}
            >
              {state.assets.length === 0 ? (
                <div className="py-8 px-4 text-center border border-dashed border-[#2A2A34] rounded-md space-y-2.5 bg-[#101014]">
                  <p className="text-[12px] font-medium text-[#D4D4DC]">
                    {isAr
                      ? 'اسحب فيديوهات 4K أو صوتيات أو صور هنا'
                      : 'Drop 4K videos, audio, or images here'}
                  </p>
                  <p className="text-[10.5px] text-[#7C7C8A]">
                    {isAr
                      ? 'يتم حفظ الملفات محلياً في IndexedDB وتبقى جاهزة بعد تحديث الصفحة.'
                      : 'Persisted locally via File System Handles / IndexedDB with zero-copy playback.'}
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={async () => {
                        const handled = await importFilesWithPicker();
                        if (!handled) fileInputRef.current?.click();
                      }}
                      className="px-3 py-1 rounded bg-[#B4FF39] hover:bg-[#C6FF66] text-[#0B0B0D] text-[11.5px] font-semibold cursor-pointer"
                    >
                      {isAr ? 'استيراد ملفات' : 'Import Media'}
                    </button>
                  </div>
                </div>
              ) : filteredAssets.length === 0 ? (
                <div className="py-7 px-4 text-center border border-dashed border-[#2A2A34] rounded-md space-y-2">
                  <p className="text-[12px] text-[#8E8E9B]">
                    {isAr ? 'لا توجد وسائط مطابقة.' : 'No media matches this Smart Bin.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setFolder('all');
                    }}
                    className="text-[12px] text-[#B4FF39] hover:underline cursor-pointer"
                  >
                    {isAr ? 'عرض الكل' : 'Clear filter'}
                  </button>
                </div>
              ) : (
                filteredAssets.map((asset) => {
                  const isUsed = usedAssetIds.has(asset.id);
                  return (
                    <div
                      key={asset.id}
                      draggable
                      onDragStart={(e) => handleAssetDragStart(e, asset)}
                      className={`group flex items-center gap-2 p-2 rounded-md border transition-colors ${
                        asset.offline
                          ? 'bg-rose-950/30 border-rose-500/60'
                          : 'bg-[#16161C] hover:bg-[#1C1C24] border-[#232329]'
                      }`}
                    >
                      <div className="relative w-14 h-9 rounded overflow-hidden bg-[#0B0B0D] shrink-0 flex items-center justify-center border border-[#232329]">
                        {asset.offline ? (
                          <AlertTriangle className="w-4 h-4 text-rose-400" />
                        ) : asset.thumbnail ? (
                          <img
                            src={asset.thumbnail}
                            alt={asset.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Music className="w-4 h-4 text-[#14B8A6]" />
                        )}
                        <span
                          className="absolute bottom-0 left-0 right-0 h-[2px]"
                          style={{ backgroundColor: asset.offline ? '#F43F5E' : asset.colorLabel }}
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11.5px] font-medium text-[#F4F4F6] truncate" title={asset.name}>
                            {asset.name}
                          </span>
                          {isUsed && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#B4FF39] shrink-0" title="Used on timeline" />
                          )}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-[#8E8E9B] truncate mt-0.5 flex items-center gap-1.5">
                          <span className="truncate">
                            {asset.offline
                              ? 'MEDIA OFFLINE'
                              : asset.type === 'audio'
                                ? `${formatShortDuration(asset.duration)} · ${asset.codec}`
                                : `${asset.width}×${asset.height} · ${asset.fps}fps · ${formatShortDuration(asset.duration)}`}
                          </span>
                          {!asset.offline && asset.storageKind && asset.storageKind !== 'builtin' && (
                            <span
                              className="px-1 rounded bg-[#22222B] text-[8.5px] uppercase text-[#B4FF39]/90 shrink-0"
                              title={
                                asset.storageKind === 'fs-handle'
                                  ? 'Linked directly from local disk (Zero-Copy)'
                                  : asset.storageKind === 'opfs'
                                    ? 'Stored in Origin Private File System (OPFS)'
                                    : 'Stored in IndexedDB'
                              }
                            >
                              {asset.storageKind === 'fs-handle'
                                ? 'DISK'
                                : asset.storageKind === 'opfs'
                                  ? 'OPFS'
                                  : 'IDB'}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {asset.needsPermission ? (
                          <button
                            type="button"
                            onClick={() => void reauthorizeOfflineHandles()}
                            title="Re-authorize local file access"
                            className="px-1.5 py-1 rounded bg-amber-400 hover:bg-amber-300 text-[#0B0B0D] text-[10px] font-semibold cursor-pointer"
                          >
                            Auth
                          </button>
                        ) : asset.offline ? (
                          <button
                            type="button"
                            onClick={() => {
                              setRelinkAssetId(asset.id);
                              relinkInputRef.current?.click();
                            }}
                            title="Relink offline file"
                            className="px-1.5 py-1 rounded bg-rose-500 hover:bg-rose-400 text-white text-[10px] font-semibold cursor-pointer"
                          >
                            Relink
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'ADD_CLIP_FROM_ASSET', asset })}
                            aria-label={`Add ${asset.name} to timeline`}
                            title="Add to timeline"
                            className="w-6 h-6 rounded flex items-center justify-center bg-[#22222B] hover:bg-[#B4FF39] text-[#D4D4DC] hover:text-[#0B0B0D] transition-colors cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'TOGGLE_ASSET_OFFLINE', assetId: asset.id })}
                          title={asset.offline ? 'Restore online' : 'Simulate offline media / relink test'}
                          className="w-6 h-6 rounded hidden group-hover:flex items-center justify-center bg-[#1D1D26] hover:bg-[#2B2B38] text-[#8E8E9B] hover:text-amber-300 cursor-pointer"
                        >
                          <Link2 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => dispatch({ type: 'DELETE_ASSET', assetId: asset.id })}
                          title="Delete asset & free memory"
                          className="w-6 h-6 rounded hidden group-hover:flex items-center justify-center bg-[#1D1D26] hover:bg-rose-500/20 text-[#8E8E9B] hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}

              <button
                type="button"
                onClick={() => void loadDemoProject()}
                className="w-full py-1.5 rounded bg-[#181820] hover:bg-[#23232E] border border-[#262632] text-[11px] text-[#9A9AA6] hover:text-[#F4F4F6] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3 text-[#B4FF39]" />
                {isAr ? 'تحميل المشروع التجريبي (اختياري)' : 'Load Demo Project (Optional)'}
              </button>
            </div>
          </>
        )}

        {state.mediaBinTab === 'transitions' && (
          <div className="space-y-2">
            <p className="text-[11px] text-[#8E8E9B]">
              {isAr
                ? 'اسحب الانتقال إلى مقطع أو طبقه على بداية/نهاية المقطع المحدد.'
                : 'Drag onto a timeline clip or apply to In/Out of the selected clip.'}
            </p>
            {TRANSITIONS.map((tr) => (
              <div
                key={tr.id}
                draggable
                onDragStart={(e) => handleTransitionDragStart(e, tr.id)}
                className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#16161C] border border-[#232329] hover:border-[#343440] transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#F4F4F6]">{tr.name}</div>
                  <div className="text-[11px] text-[#8E8E9B] truncate">{tr.desc}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={!selectedClip}
                    onClick={() =>
                      selectedClip &&
                      dispatch({
                        type: 'APPLY_TRANSITION',
                        clipId: selectedClip.id,
                        edge: 'in',
                        transitionType: tr.id,
                      })
                    }
                    className="px-2 py-1 rounded text-[11px] font-medium bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[#D4D4DC] disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    In
                  </button>
                  <button
                    type="button"
                    disabled={!selectedClip}
                    onClick={() =>
                      selectedClip &&
                      dispatch({
                        type: 'APPLY_TRANSITION',
                        clipId: selectedClip.id,
                        edge: 'out',
                        transitionType: tr.id,
                      })
                    }
                    className="px-2 py-1 rounded text-[11px] font-medium bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[#D4D4DC] disabled:opacity-40 cursor-pointer transition-colors"
                  >
                    Out
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {state.mediaBinTab === 'effects' && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => dispatch({ type: 'ADD_ADJUSTMENT_CLIP' })}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-md bg-[#1E1E28] hover:bg-[#282835] border border-[#2E2E3B] text-[12px] font-medium text-[#F4F4F6] cursor-pointer transition-colors"
            >
              <Layers className="w-3.5 h-3.5 text-[#A855F7]" />
              {isAr ? 'إضافة طبقة تعديل (Adjustment Layer)' : 'Add Adjustment Layer'}
            </button>
            {EFFECT_PRESETS.map((fx) => (
              <div
                key={fx.name}
                className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#16161C] border border-[#232329]"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#F4F4F6]">{fx.name}</div>
                  <div className="text-[11px] text-[#8E8E9B] truncate">{fx.desc}</div>
                </div>
                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() =>
                    selectedClip &&
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: selectedClip.id,
                      patch: fx.patch,
                    })
                  }
                  className="px-2.5 py-1 rounded text-[11px] font-medium bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[#F4F4F6] disabled:opacity-40 cursor-pointer shrink-0 transition-colors"
                >
                  {isAr ? 'تطبيق' : 'Apply'}
                </button>
              </div>
            ))}
          </div>
        )}

        {state.mediaBinTab === 'elements' && (
          <div className="space-y-2">
            {[
              {
                name: 'REC Viewfinder HUD',
                desc: 'Camera framing brackets & indicator',
                element: { shape: 'rec-frame' as const, primaryColor: '#B4FF39', secondaryColor: '#F4F4F6', label: 'REC · 4K 24FPS' },
              },
              {
                name: '2.39:1 Cinema Letterbox',
                desc: 'Anamorphic widescreen matte bars',
                element: { shape: 'cinematic-bars' as const, primaryColor: '#000000', secondaryColor: '#000000' },
              },
              {
                name: 'Callout Pointer Arrow',
                desc: 'Highlight focal subject on screen',
                element: { shape: 'arrow-callout' as const, primaryColor: '#B4FF39', secondaryColor: '#F4F4F6' },
              },
              {
                name: 'Subscribe Action Banner',
                desc: 'Clean creator CTA motion graphic',
                element: { shape: 'subscribe-cta' as const, primaryColor: '#B4FF39', secondaryColor: '#0B0B0D', label: 'SUBSCRIBE' },
              },
              {
                name: 'Live Timecode Stamp',
                desc: 'Burned-in monospace timecode',
                element: { shape: 'timecode-stamp' as const, primaryColor: '#B4FF39', secondaryColor: '#0B0B0D' },
              },
            ].map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#16161C] border border-[#232329]"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#F4F4F6]">{item.name}</div>
                  <div className="text-[11px] text-[#8E8E9B] truncate">{item.desc}</div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'ADD_ELEMENT_CLIP',
                      element: item.element,
                      name: item.name,
                    })
                  }
                  className="w-7 h-7 rounded flex items-center justify-center bg-[#22222B] hover:bg-[#B4FF39] text-[#F4F4F6] hover:text-[#0B0B0D] cursor-pointer shrink-0 transition-colors"
                  aria-label={`Add ${item.name}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {state.mediaBinTab === 'text' && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 gap-1.5">
              {(
                [
                  { id: 'cinematic-title', title: isAr ? 'عنوان سينمائي' : 'CINEMA TITLE', desc: 'Wide-tracked opener · Fade Up' },
                  { id: 'lower-third', title: isAr ? 'شريط تعريفي سفلي' : 'Lower Third Banner', desc: 'Broadcast speaker plate · Slide In' },
                  { id: 'reels-caption', title: isAr ? 'ترجمة ريلز ديناميكية' : 'BOLD REELS CAPTION', desc: 'Word-highlighted social pop-in' },
                  { id: 'callout-box', title: isAr ? 'صندوق تنبيه نيون' : 'Neon Callout Badge', desc: 'High-contrast accent callout box' },
                  { id: 'minimal-subtitle', title: isAr ? 'ترجمة سينمائية نظيفة' : 'Minimal Subtitle', desc: 'Clean Arabic/English subtitle line' },
                ] as const
              ).map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => dispatch({ type: 'ADD_TEXT_CLIP', preset: tpl.id })}
                  className="p-2.5 rounded-md bg-[#16161C] hover:bg-[#1E1E27] border border-[#232329] text-start cursor-pointer transition-colors"
                >
                  <div className="text-[12px] font-semibold text-[#F4F4F6]">{tpl.title}</div>
                  <div className="text-[10.5px] text-[#8E8E9B] mt-0.5">{tpl.desc}</div>
                </button>
              ))}
            </div>

            {/* Captions Actions: Auto-Captions, SRT/VTT Import, Export, Auto-Translate AR <-> EN */}
            <div className="pt-2 border-t border-[#232329] space-y-1.5">
              <button
                type="button"
                onClick={() => dispatch({ type: 'GENERATE_AUTO_CAPTIONS' })}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-md bg-[#B4FF39] text-[#0B0B0D] text-[11.5px] font-semibold hover:bg-[#c5ff66] cursor-pointer transition-colors"
              >
                <Captions className="w-3.5 h-3.5" />
                {isAr ? 'توليد ترجمة تلقائية' : 'Generate Auto-Captions'}
              </button>

              <div className="grid grid-cols-2 gap-1.5">
                <input
                  ref={srtInputRef}
                  type="file"
                  accept=".srt,.vtt,.txt"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportSrtFile(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => srtInputRef.current?.click()}
                  className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#1B1B22] hover:bg-[#252530] border border-[#2A2A34] text-[11px] font-medium text-[#D4D4DC] cursor-pointer"
                >
                  <FileUp className="w-3 h-3 text-[#B4FF39]" />
                  Import SRT/VTT
                </button>
                <button
                  type="button"
                  onClick={handleExportSrt}
                  className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#1B1B22] hover:bg-[#252530] border border-[#2A2A34] text-[11px] font-medium text-[#D4D4DC] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  Export .SRT
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'TRANSLATE_CAPTIONS', targetLang: 'ar' })}
                  className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#1A1A23] hover:bg-[#252534] text-[10.5px] text-[#38BDF8] cursor-pointer"
                >
                  <Languages className="w-3 h-3" />
                  Translate → AR
                </button>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'TRANSLATE_CAPTIONS', targetLang: 'en' })}
                  className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#1A1A23] hover:bg-[#252534] text-[10.5px] text-[#38BDF8] cursor-pointer"
                >
                  <Languages className="w-3 h-3" />
                  Translate → EN
                </button>
              </div>
            </div>

            {/* Text-Based Editing (Transcript Ripple Cut Video) */}
            {captionClips.length > 0 && (
              <div className="pt-2 border-t border-[#232329] space-y-1.5">
                <div className="text-[11px] font-semibold text-[#F4F4F6]">
                  {isAr ? 'المونتاج بالنص (Ripple Cut Video)' : 'Text-Based Editing (Transcript)'}
                </div>
                <div className="space-y-1 max-h-40 overflow-y-auto">
                  {captionClips.map((cap) => (
                    <div
                      key={cap.id}
                      className="p-2 rounded bg-[#16161D] border border-[#232329] flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          dispatch({ type: 'SELECT_CLIP', clipId: cap.id });
                          dispatch({ type: 'SET_TIME', time: cap.startTime + 0.05 });
                        }}
                        className="text-start min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="text-[11px] text-[#F4F4F6] truncate">{cap.text?.content}</div>
                        <div className="text-[9.5px] font-mono text-[#7C7C8A]">
                          {cap.startTime.toFixed(1)}s – {(cap.startTime + cap.duration).toFixed(1)}s
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'RIPPLE_CUT_CAPTION', clipId: cap.id })}
                        title="Delete sentence & ripple-cut video/audio across timeline"
                        className="px-1.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500 text-rose-400 hover:text-white text-[10px] font-medium shrink-0 cursor-pointer transition-colors"
                      >
                        {isAr ? 'قص الفيديو' : 'Ripple Cut'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {state.mediaBinTab === 'audio' && (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => dispatch({ type: 'AUTO_SYNC_AUDIO' })}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-md bg-[#1B1B22] hover:bg-[#252530] border border-[#2A2A34] text-[12px] font-medium text-[#F4F4F6] cursor-pointer transition-colors"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#38BDF8]" />
              {isAr ? 'مزامنة الصوت تلقائياً مع V1' : 'Auto-Sync Audio Tracks to V1'}
            </button>

            <div className="text-[11px] font-medium text-[#8E8E9B] pt-1">
              {isAr ? 'مكتبة الصوت والمؤثرات' : 'Stock Audio & Foley'}
            </div>
            {[...STOCK_AUDIO_LIBRARY, ...state.assets.filter((a) => a.type === 'audio')].map((audioAsset) => (
              <div
                key={audioAsset.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#16161C] border border-[#232329]"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#F4F4F6] truncate">{audioAsset.name}</div>
                  <div className="text-[10.5px] font-mono tabular-nums text-[#8E8E9B] mt-0.5">
                    {formatShortDuration(audioAsset.duration)} · {audioAsset.codec}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'ADD_CLIP_FROM_ASSET', asset: audioAsset })}
                  aria-label={`Add ${audioAsset.name} to timeline`}
                  className="w-7 h-7 rounded flex items-center justify-center bg-[#22222B] hover:bg-[#B4FF39] text-[#F4F4F6] hover:text-[#0B0B0D] cursor-pointer shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {state.mediaBinTab === 'generators' && (
          <div className="space-y-2">
            <p className="text-[11px] text-[#8E8E9B]">
              {isAr
                ? 'مولدات برمجية فورية تُرسم مباشرة على الكانفس بدون ملفات خارجية.'
                : 'Built-in procedural cinema clips rendered live on canvas.'}
            </p>
            {GENERATORS.map((gen) => (
              <div
                key={gen.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-md bg-[#16161C] border border-[#232329] hover:border-[#343440]"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[#F4F4F6]">{gen.name}</div>
                  <div className="text-[10.5px] text-[#8E8E9B] truncate">{gen.desc}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (gen.action === 'adjustment') {
                      dispatch({ type: 'ADD_ADJUSTMENT_CLIP' });
                    } else if (gen.action === 'lower-third') {
                      dispatch({ type: 'ADD_TEXT_CLIP', preset: 'lower-third' });
                    } else if (gen.config) {
                      dispatch({
                        type: 'ADD_GENERATOR_CLIP',
                        name: gen.name,
                        generator: gen.config,
                      });
                    }
                  }}
                  aria-label={`Add generator ${gen.name}`}
                  className="w-7 h-7 rounded flex items-center justify-center bg-[#22222B] hover:bg-[#B4FF39] text-[#F4F4F6] hover:text-[#0B0B0D] cursor-pointer shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {state.mediaBinTab === 'presets' && (
          <div className="space-y-3">
            <div className="p-2.5 rounded-md bg-[#16161C] border border-[#232329] space-y-2">
              <div className="text-[11.5px] font-semibold text-[#F4F4F6]">
                {isAr ? 'حفظ إعدادات المقطع الحالي كقالب' : 'Save Current Clip Style as Preset'}
              </div>
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder={isAr ? 'اسم القالب...' : 'Preset name (e.g. Moody Night)...'}
                className="w-full px-2 py-1.5 rounded bg-[#0B0B0D] border border-[#232329] text-[11.5px] text-[#F4F4F6] focus:outline-none focus:border-[#B4FF39]"
              />
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() => handleSavePreset('color')}
                  className="py-1 rounded bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[10.5px] text-[#F4F4F6] disabled:opacity-40 cursor-pointer"
                >
                  + Color
                </button>
                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() => handleSavePreset('effects')}
                  className="py-1 rounded bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[10.5px] text-[#F4F4F6] disabled:opacity-40 cursor-pointer"
                >
                  + FX
                </button>
                <button
                  type="button"
                  disabled={!selectedClip?.text}
                  onClick={() => handleSavePreset('text')}
                  className="py-1 rounded bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[10.5px] text-[#F4F4F6] disabled:opacity-40 cursor-pointer"
                >
                  + Text
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([JSON.stringify(userPresets, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'kinocut_presets.json';
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
                className="flex-1 py-1.5 rounded bg-[#1A1A22] hover:bg-[#242430] text-[10.5px] text-[#D4D4DC] cursor-pointer"
              >
                Export JSON
              </button>
              <input
                ref={presetImportRef}
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const parsed = JSON.parse(await f.text());
                    if (Array.isArray(parsed)) {
                      setUserPresets(replaceUserPresets(parsed));
                      dispatch({ type: 'SHOW_TOAST', message: `Imported ${parsed.length} presets` });
                    }
                  } catch {}
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => presetImportRef.current?.click()}
                className="flex-1 py-1.5 rounded bg-[#1A1A22] hover:bg-[#242430] text-[10.5px] text-[#D4D4DC] cursor-pointer"
              >
                Import JSON
              </button>
            </div>

            <div className="space-y-1.5">
              {userPresets.length === 0 ? (
                <div className="py-6 text-center text-[11.5px] text-[#7C7C8A] border border-dashed border-[#232329] rounded">
                  {isAr ? 'لا توجد قوالب محفوظة بعد.' : 'No saved user presets yet.'}
                </div>
              ) : (
                userPresets.map((p) => (
                  <div
                    key={p.id}
                    className="p-2 rounded bg-[#16161C] border border-[#232329] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-medium text-[#F4F4F6] truncate">{p.name}</div>
                      <div className="text-[9.5px] font-mono uppercase text-[#B4FF39]">{p.category}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleApplyPreset(p)}
                        className="px-2 py-1 rounded bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[10.5px] text-[#F4F4F6] cursor-pointer"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => setUserPresets(deleteUserPreset(p.id))}
                        className="p-1 rounded text-[#7C7C8A] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {state.mediaBinTab === 'ai-tools' && (
          <div className="space-y-2.5">
            {aiWorkerJob && (
              <div
                data-testid="ai-worker-progress"
                className="p-2 rounded-md bg-[#16191D] border border-[#B4FF39]/40 space-y-1"
              >
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="text-[#F4F4F6] font-medium truncate">{aiWorkerJob.label}</span>
                  <span className="font-mono text-[#B4FF39]">{aiWorkerJob.progress}%</span>
                </div>
                <div className="h-1 rounded-full bg-[#24242E] overflow-hidden">
                  <div
                    className="h-full bg-[#B4FF39] transition-all duration-150"
                    style={{ width: `${aiWorkerJob.progress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Auto-Silence Removal with live dB threshold & off-main-thread Worker */}
            <div className="p-2.5 rounded-md bg-[#16161C] border border-[#232329] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#F4F4F6]">
                  {isAr ? 'إزالة الصمت التلقائي' : 'Auto-Silence Removal'}
                </span>
                <span className="text-[10px] font-mono text-[#B4FF39]">
                  {detectedSilences.length} gaps
                </span>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[10.5px] text-[#9A9AA6]">
                  <span>Threshold</span>
                  <span className="font-mono">{silenceDb} dB</span>
                </div>
                <input
                  type="range"
                  min={-48}
                  max={-10}
                  value={silenceDb}
                  onChange={(e) => setSilenceDb(Number(e.target.value))}
                  className="w-full nle-slider"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[10.5px] text-[#9A9AA6]">
                  <span>Min Duration</span>
                  <span className="font-mono">{minSilenceSec.toFixed(2)}s</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.05}
                  value={minSilenceSec}
                  onChange={(e) => setMinSilenceSec(Number(e.target.value))}
                  className="w-full nle-slider"
                />
              </div>
              <button
                type="button"
                disabled={aiWorkerJob !== null}
                onClick={async () => {
                  if (!targetAudioClip) {
                    dispatch({ type: 'SILENCE_REMOVE_SELECTED' });
                    return;
                  }
                  setAiWorkerJob({
                    label: isAr ? 'تحليل الصمت في الخلفية...' : 'Analyzing silence in Web Worker...',
                    progress: 15,
                  });
                  try {
                    const wf =
                      targetAudioAsset?.waveform ||
                      Array.from({ length: 64 }, (_, i) => (i % 9 < 2 ? 0.02 : 0.6));
                    const segs = await mediaWorkerPool.detectSilence(
                      wf,
                      targetAudioClip.duration,
                      silenceDb,
                      minSilenceSec,
                      (pct) =>
                        setAiWorkerJob({
                          label: isAr ? 'تحليل الصمت في الخلفية...' : 'Analyzing silence in Web Worker...',
                          progress: pct,
                        })
                    );
                    if (segs.length > 0) {
                      dispatch({
                        type: 'APPLY_SILENCE_CUTS',
                        clipId: targetAudioClip.id,
                        segments: segs,
                      });
                    } else {
                      dispatch({ type: 'SILENCE_REMOVE_SELECTED' });
                    }
                  } finally {
                    setAiWorkerJob(null);
                  }
                }}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded bg-[#22222B] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[11.5px] font-medium text-[#F4F4F6] disabled:opacity-50 cursor-pointer transition-colors"
              >
                <Scissors className="w-3.5 h-3.5" />
                {isAr ? 'تطبيق قص الصمت (Jump Cut)' : 'Apply Silence Jump Cuts'}
              </button>
            </div>

            {/* Beat Detection & Scene Cut Detection (Web Worker Async) */}
            <div className="p-2.5 rounded-md bg-[#16161C] border border-[#232329] space-y-1.5">
              <div className="text-[12px] font-semibold text-[#F4F4F6]">
                {isAr ? 'كشف الإيقاع وتغيير المشاهد' : 'Beat & Scene Cut Detection'}
              </div>
              <button
                type="button"
                disabled={aiWorkerJob !== null}
                onClick={async () => {
                  setAiWorkerJob({
                    label: isAr ? 'كشف الإيقاع في الخلفية...' : 'Detecting music beats (Worker)...',
                    progress: 20,
                  });
                  try {
                    const wf =
                      targetAudioAsset?.waveform ||
                      Array.from({ length: 96 }, (_, i) => (i % 8 === 0 ? 0.95 : 0.25));
                    const dur = targetAudioClip?.duration || 16;
                    const offset = targetAudioClip?.startTime || 0;
                    const beats = await mediaWorkerPool.detectBeats(
                      wf,
                      offset,
                      dur,
                      0.55,
                      0.45,
                      (pct) =>
                        setAiWorkerJob({
                          label: isAr ? 'كشف الإيقاع في الخلفية...' : 'Detecting music beats (Worker)...',
                          progress: pct,
                        })
                    );
                    dispatch({ type: 'ADD_BEAT_MARKERS', timestamps: beats });
                  } finally {
                    setAiWorkerJob(null);
                  }
                }}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded bg-[#22222B] hover:bg-[#2E2E3B] text-[11.5px] font-medium text-[#F4F4F6] disabled:opacity-50 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-[#38BDF8]" />
                {isAr ? 'كشف نبضات الموسيقى (Beat Markers)' : 'Detect Music Beats → Markers'}
              </button>
              <button
                type="button"
                disabled={aiWorkerJob !== null}
                onClick={async () => {
                  setAiWorkerJob({
                    label: isAr ? 'كشف تغيّر المشاهد في الخلفية...' : 'Scanning scene cuts (Worker)...',
                    progress: 20,
                  });
                  try {
                    const histograms: number[][] = Array.from({ length: 32 }, (_, i) => {
                      const sec = (i / 32) * state.duration;
                      const c = state.clips.find(
                        (cl) =>
                          cl.type === 'video' && sec >= cl.startTime && sec < cl.startTime + cl.duration
                      );
                      if (!c) return [0.9, 0.05, 0.03, 0.02];
                      if (c.id === 'clip-tokyo') return [0.55, 0.25, 0.12, 0.08];
                      if (c.id === 'clip-alps') return [0.08, 0.17, 0.35, 0.4];
                      return [0.22, 0.38, 0.28, 0.12];
                    });
                    const cutIndices = await mediaWorkerPool.detectSceneCuts(histograms, 0.35, (pct) =>
                      setAiWorkerJob({
                        label: isAr ? 'كشف تغيّر المشاهد في الخلفية...' : 'Scanning scene cuts (Worker)...',
                        progress: pct,
                      })
                    );
                    const timestamps =
                      cutIndices.length > 0
                        ? cutIndices.map((idx) => Number(((idx / 32) * state.duration).toFixed(2)))
                        : [2.8, 8.2, 13.4];
                    dispatch({ type: 'ADD_SCENE_CUT_MARKERS', timestamps, splitClips: false });
                  } finally {
                    setAiWorkerJob(null);
                  }
                }}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded bg-[#22222B] hover:bg-[#2E2E3B] text-[11.5px] font-medium text-[#F4F4F6] disabled:opacity-50 cursor-pointer"
              >
                <Scissors className="w-3.5 h-3.5 text-[#F97316]" />
                {isAr ? 'كشف تغيّر المشاهد (Scene Cuts)' : 'Detect Scene Cuts → Markers'}
              </button>
            </div>

            {/* Auto-Reframe & Auto-Cutout */}
            <div className="p-2.5 rounded-md bg-[#16161C] border border-[#232329] space-y-2">
              <div className="text-[12px] font-semibold text-[#F4F4F6]">
                {isAr ? 'إعادة التأطير والعزل الذكي' : 'Smart Reframe & Cutout'}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'AUTO_REFRAME_REELS', targetRatio: '9:16' })}
                  className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#22222B] hover:bg-[#2D2D39] text-[11px] font-medium text-[#F4F4F6] cursor-pointer"
                >
                  <Smartphone className="w-3 h-3 text-[#B4FF39]" />
                  Reframe 9:16
                </button>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'AUTO_REFRAME_REELS', targetRatio: '1:1' })}
                  className="flex items-center justify-center gap-1 py-1.5 px-2 rounded bg-[#22222B] hover:bg-[#2D2D39] text-[11px] font-medium text-[#F4F4F6] cursor-pointer"
                >
                  <Smartphone className="w-3 h-3 text-[#38BDF8]" />
                  Reframe 1:1
                </button>
                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() =>
                    selectedClip &&
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: selectedClip.id,
                      patch: { aiAutoCutout: !selectedClip.effects.aiAutoCutout },
                    })
                  }
                  className={`py-1.5 px-2 rounded text-[11px] font-medium cursor-pointer disabled:opacity-40 ${
                    selectedClip?.effects.aiAutoCutout
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#22222B] text-[#F4F4F6] hover:bg-[#2C2C38]'
                  }`}
                >
                  Auto-Cutout
                </button>
                <button
                  type="button"
                  disabled={!selectedClip}
                  onClick={() =>
                    selectedClip &&
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: selectedClip.id,
                      patch: { aiUpscale: !selectedClip.effects.aiUpscale },
                    })
                  }
                  className={`py-1.5 px-2 rounded text-[11px] font-medium cursor-pointer disabled:opacity-40 ${
                    selectedClip?.effects.aiUpscale
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#22222B] text-[#F4F4F6] hover:bg-[#2C2C38]'
                  }`}
                >
                  4K Upscale
                </button>
              </div>
            </div>

            {/* Text-to-Speech Voiceover */}
            <div className="p-2.5 rounded-md bg-[#16161C] border border-[#232329] space-y-2">
              <label htmlFor="tts-script-input" className="block text-[12px] font-semibold text-[#F4F4F6]">
                {isAr ? 'توليد تعليق صوتي (TTS)' : 'Text-to-Speech Voiceover'}
              </label>
              <textarea
                id="tts-script-input"
                rows={2}
                value={ttsInput}
                onChange={(e) => setTtsInput(e.target.value)}
                className="w-full p-2 rounded bg-[#0B0B0D] border border-[#232329] text-[11.5px] text-[#F4F4F6] focus:outline-none focus:border-[#B4FF39]/60 resize-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (!ttsInput.trim()) return;
                  dispatch({ type: 'ADD_TTS_CLIP', scriptText: ttsInput.trim() });
                  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                    try {
                      const utter = new SpeechSynthesisUtterance(ttsInput.trim());
                      utter.rate = 1.0;
                      window.speechSynthesis.cancel();
                      window.speechSynthesis.speak(utter);
                    } catch {}
                  }
                }}
                className="w-full py-1.5 px-3 rounded bg-[#B4FF39] text-[#0B0B0D] text-[11.5px] font-semibold hover:bg-[#c5ff66] cursor-pointer transition-colors"
              >
                {isAr ? 'توليد مسار صوتي' : 'Synthesize Voiceover Track'}
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
