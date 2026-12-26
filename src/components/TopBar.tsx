import React, { useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Command,
  Download,
  FolderOpen,
  HardDrive,
  Keyboard,
  Loader2,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { t } from '../utils/i18n';
import { formatBytes } from '../utils/projectDB';
import { PWAInstallButton } from './PWAInstallButton';
import type { AspectRatioKey, WorkspaceLayoutPreset, WorkspaceTab } from '../types/editor';

const ASPECT_OPTIONS: AspectRatioKey[] = ['16:9', '9:16', '1:1', '4:5', '2.39:1'];

const LAYOUT_PRESETS: Array<{ id: WorkspaceLayoutPreset; en: string; ar: string }> = [
  { id: 'editing', en: 'Editing', ar: 'المونتاج' },
  { id: 'color-grading', en: 'Color Grading', ar: 'الألوان' },
  { id: 'audio-mastering', en: 'Audio Mastering', ar: 'الصوتيات' },
  { id: 'vertical-reels', en: 'Vertical / Reels', ar: 'ريلز عمودي' },
  { id: 'review', en: 'Review', ar: 'المراجعة' },
];

export const TopBar: React.FC = () => {
  const {
    state,
    dispatch,
    storageStats,
    importProjectJsonFile,
    clearAllWorkspaceData,
  } = useEditor();
  const loadJsonRef = useRef<HTMLInputElement>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const isAr = state.language === 'ar';

  const workspaceTabs: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'edit', label: t(state.language, 'edit') },
    { id: 'color', label: t(state.language, 'color') },
    { id: 'audio-vfx', label: t(state.language, 'audioVfx') },
    { id: 'review', label: t(state.language, 'review') },
    { id: 'export', label: t(state.language, 'export') },
  ];

  const handleSaveProjectJson = () => {
    const payload = {
      projectName: state.projectName,
      language: state.language,
      aspectRatio: state.aspectRatio,
      fps: state.fps,
      sequences: state.sequences,
      activeSequenceId: state.activeSequenceId,
      tracks: state.tracks,
      clips: state.clips,
      markers: state.markers,
      audioMixer: state.audioMixer,
      reviewComments: state.reviewComments,
      exportConfig: state.exportConfig,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.projectName || 'kinocut_project'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dispatch({ type: 'SHOW_TOAST', message: isAr ? 'تم حفظ ملف المشروع JSON' : 'Saved project JSON' });
  };

  const handleLoadProjectJson = async (file: File) => {
    await importProjectJsonFile(file);
  };

  return (
    <>
      <header className="h-12 shrink-0 bg-[#121216] border-b border-[#232329] px-3 flex items-center justify-between gap-2.5 select-none">
        {/* Zone 1: Brand + Project Switcher + Save Status + Undo/Redo + Aspect Ratio */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <div className="flex items-center gap-2 shrink-0">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#B4FF39] shrink-0" aria-hidden="true" />
            <span className="text-[13.5px] font-bold tracking-tight text-[#F4F4F6] whitespace-nowrap">
              KinoCut
            </span>
          </div>

          {/* Multi-Project Switcher Trigger */}
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_PROJECTS_MODAL', open: true })}
            title={isAr ? 'فتح مدير المشاريع' : 'Open Projects Hub (Switch / Create / Manage)'}
            aria-label="Open projects manager"
            data-testid="project-switcher-btn"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181820] hover:bg-[#23232E] border border-[#262632] text-[11.5px] font-medium text-[#E4E4EC] max-w-[140px] cursor-pointer transition-colors"
          >
            <span className="truncate">{state.projectName}</span>
            <ChevronDown className="w-3 h-3 text-[#8E8E9B] shrink-0" />
          </button>

          {/* Crisp Instant Auto-Save Indicator */}
          <span
            data-testid="save-status-indicator"
            title={
              state.lastSavedAt
                ? `Last saved to IndexedDB at ${new Date(state.lastSavedAt).toLocaleTimeString()}`
                : 'IndexedDB Auto-Save ready'
            }
            className="hidden lg:inline-flex items-center gap-1 text-[10.5px] text-[#8E8E9B] whitespace-nowrap"
          >
            {state.saveStatus === 'saving' ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-amber-300" />
                <span className="text-amber-300">{isAr ? 'جاري الحفظ...' : 'Saving...'}</span>
              </>
            ) : (
              <>
                <Check className="w-3 h-3 text-[#B4FF39]" />
                <span>{isAr ? 'محفوظ' : 'Saved'}</span>
              </>
            )}
          </span>

          <div className="h-4 w-px bg-[#232329] hidden xl:block" />

          {/* Undo / Redo */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={state.historyPast.length === 0}
              onClick={() => dispatch({ type: 'UNDO' })}
              title={isAr ? 'تراجع (Ctrl+Z)' : 'Undo (Ctrl+Z)'}
              aria-label="Undo"
              className="p-1.5 rounded text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#1C1C24] disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={state.historyFuture.length === 0}
              onClick={() => dispatch({ type: 'REDO' })}
              title={isAr ? 'إعادة (Ctrl+Y)' : 'Redo (Ctrl+Y)'}
              aria-label="Redo"
              className="p-1.5 rounded text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#1C1C24] disabled:opacity-35 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Aspect Ratio Selector */}
          <select
            dir="ltr"
            aria-label="Canvas aspect ratio"
            value={state.aspectRatio}
            onChange={(e) =>
              dispatch({ type: 'SET_ASPECT_RATIO', aspectRatio: e.target.value as AspectRatioKey })
            }
            className="bg-[#18181F] border border-[#282832] rounded px-1.5 py-1 text-[11px] font-mono text-[#D4D4DC] focus:outline-none focus:border-[#B4FF39] cursor-pointer"
          >
            {ASPECT_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          {/* Workspace Layout Presets */}
          <select
            aria-label="Workspace layout preset"
            value={state.layoutPreset}
            onChange={(e) =>
              dispatch({
                type: 'SET_LAYOUT_PRESET',
                preset: e.target.value as WorkspaceLayoutPreset,
              })
            }
            className="hidden 2xl:block bg-[#18181F] border border-[#282832] rounded px-2 py-1 text-[11px] text-[#B4B4C0] focus:outline-none focus:border-[#B4FF39] cursor-pointer"
          >
            {LAYOUT_PRESETS.map((lp) => (
              <option key={lp.id} value={lp.id}>
                {isAr ? lp.ar : lp.en}
              </option>
            ))}
          </select>
        </div>

        {/* Zone 2: 5 Workspace Navigation Tabs */}
        <nav aria-label="Workspaces" className="flex items-center gap-4 lg:gap-5 h-full shrink-0">
          {workspaceTabs.map((tab) => {
            const active = state.workspace === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => dispatch({ type: 'SET_WORKSPACE', workspace: tab.id })}
                className={`relative h-full px-1 text-[12.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:text-[#B4FF39] ${
                  active ? 'text-[#F4F4F6]' : 'text-[#8E8E9B] hover:text-[#D4D4DC]'
                }`}
              >
                {tab.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#B4FF39]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Storage/Cache + Utilities + Bilingual AR/EN + Export Primary CTA */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Lightweight RAM / IndexedDB Storage Cache Indicator */}
          <span
            dir="ltr"
            data-testid="storage-cache-indicator"
            title={`Active Project: ${formatBytes(storageStats.projectBytes)} · IndexedDB Usage: ${formatBytes(storageStats.usedBytes)} · Active Video Decoders: ${storageStats.activeVideoDecoders}/${storageStats.maxVideoDecoders}`}
            className="hidden xl:inline-flex items-center gap-1 px-1.5 py-1 text-[10.5px] font-mono tabular-nums text-[#8E8E9B] whitespace-nowrap"
          >
            <HardDrive className="w-3 h-3 text-[#6E6E7C]" />
            <span>{formatBytes(storageStats.projectBytes || storageStats.usedBytes)}</span>
            <span className="text-[#4B4B58]">·</span>
            <span>
              {storageStats.activeVideoDecoders}/{storageStats.maxVideoDecoders}
            </span>
          </span>

          {/* Command Palette Trigger */}
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_COMMAND_PALETTE', open: true })}
            title="Command Palette (Ctrl+K)"
            aria-label="Open command palette"
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#181820] hover:bg-[#23232E] border border-[#262632] text-[10.5px] font-mono text-[#9A9AA6] hover:text-[#F4F4F6] cursor-pointer transition-colors"
          >
            <Command className="w-3 h-3 text-[#B4FF39]" />
            <span dir="ltr" className="hidden md:inline">
              Ctrl+K
            </span>
          </button>

          {/* Bilingual AR / EN Toggle */}
          <button
            type="button"
            onClick={() =>
              dispatch({ type: 'SET_LANGUAGE', language: state.language === 'en' ? 'ar' : 'en' })
            }
            aria-label="Toggle Arabic and English language"
            className="px-2 py-1 rounded bg-[#181820] hover:bg-[#23232E] border border-[#262632] text-[11px] font-semibold text-[#D4D4DC] hover:text-[#B4FF39] cursor-pointer whitespace-nowrap transition-colors"
          >
            {state.language === 'en' ? 'AR' : 'EN'}
          </button>

          {/* Save / Load JSON */}
          <button
            type="button"
            onClick={handleSaveProjectJson}
            title={isAr ? 'حفظ المشروع (JSON)' : 'Save Project JSON'}
            aria-label="Save project JSON"
            className="p-1.5 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#1C1C24] cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
          </button>
          <input
            ref={loadJsonRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleLoadProjectJson(f);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => loadJsonRef.current?.click()}
            title={isAr ? 'فتح مشروع (JSON)' : 'Load Project JSON'}
            aria-label="Load project JSON"
            className="p-1.5 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#1C1C24] cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>

          {/* Keyboard Shortcuts */}
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_SHORTCUTS_MODAL', open: true })}
            title={t(state.language, 'shortcuts')}
            aria-label="Keyboard shortcuts"
            className="p-1.5 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#1C1C24] cursor-pointer"
          >
            <Keyboard className="w-3.5 h-3.5" />
          </button>

          {/* Clear Cache / Reset Workspace */}
          <button
            type="button"
            onClick={() => setConfirmResetOpen(true)}
            title={isAr ? 'مسح الذاكرة المؤقتة وإعادة التعيين' : 'Clear Cache / Reset Workspace'}
            aria-label="Clear cache and reset workspace"
            className="p-1.5 rounded text-[#8E8E9B] hover:text-rose-400 hover:bg-[#1C1C24] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          {/* PWA Install Button (renders only when installable) */}
          <PWAInstallButton lang={state.language} />

          {/* Export Primary CTA */}
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_WORKSPACE', workspace: 'export' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#B4FF39] text-[#0B0B0D] text-[12px] font-semibold hover:bg-[#c5ff66] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B4FF39]/60"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {t(state.language, 'export')}
          </button>
        </div>
      </header>

      {/* Inline Clear Cache / Reset Workspace Confirmation Modal */}
      {confirmResetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reset Workspace Confirmation"
          onClick={() => setConfirmResetOpen(false)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#121216] border border-[#2C2C38] rounded-lg shadow-2xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[13.5px] font-semibold text-[#F4F4F6]">
                {isAr ? 'مسح الكاش وإعادة تعيين مساحة العمل؟' : 'Clear Cache & Reset Workspace?'}
              </h3>
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="p-1 rounded text-[#8E8E9B] hover:text-[#F4F4F6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-[#9A9AA6] leading-relaxed">
              {isAr
                ? 'سيتم مسح جميع المشاريع المحفوظة والوسائط المخزنة في IndexedDB وإفراغ ذاكرة المتصفح.'
                : 'This clears all saved IndexedDB projects, cached waveforms, and media blobs, returning to the clean Project Launcher.'}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="px-3 py-1.5 rounded bg-[#1B1B22] hover:bg-[#262632] text-[12px] text-[#D4D4DC] cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  void clearAllWorkspaceData();
                  setConfirmResetOpen(false);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-rose-500 hover:bg-rose-400 text-white text-[12px] font-semibold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {isAr ? 'تأكيد المسح' : 'Clear & Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
