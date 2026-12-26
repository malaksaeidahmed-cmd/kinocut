import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Search, CornerDownLeft } from 'lucide-react';
import { useEditor } from '../store/editorStore';

interface PaletteAction {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  run: () => void;
}

export const CommandPalette: React.FC = () => {
  const { state, dispatch } = useEditor();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const isAr = state.language === 'ar';

  const actions = useMemo<PaletteAction[]>(
    () => [
      {
        id: 'projects-hub',
        label: isAr ? 'فتح مدير المشاريع (Projects Hub)' : 'Open Projects Hub (Create / Switch / Duplicate)',
        category: 'Projects',
        run: () => dispatch({ type: 'SET_PROJECTS_MODAL', open: true }),
      },
      {
        id: 'ws-edit',
        label: isAr ? 'مساحة المونتاج (Edit Workspace)' : 'Switch to Edit Workspace',
        category: 'Workspace',
        run: () => dispatch({ type: 'SET_WORKSPACE', workspace: 'edit' }),
      },
      {
        id: 'ws-color',
        label: isAr ? 'مساحة تصحيح الألوان (Color Workspace)' : 'Switch to Color Grading Workspace',
        category: 'Workspace',
        run: () => dispatch({ type: 'SET_WORKSPACE', workspace: 'color' }),
      },
      {
        id: 'ws-audio',
        label: isAr ? 'مساحة الصوت والمؤثرات (Audio/VFX)' : 'Switch to Audio Bus Mixer & VFX',
        category: 'Workspace',
        run: () => dispatch({ type: 'SET_WORKSPACE', workspace: 'audio-vfx' }),
      },
      {
        id: 'ws-review',
        label: isAr ? 'وضع المراجعة والتعليقات (Review Mode)' : 'Open Frame.io Review & Comment Mode',
        category: 'Workspace',
        run: () => dispatch({ type: 'SET_WORKSPACE', workspace: 'review' }),
      },
      {
        id: 'ws-export',
        label: isAr ? 'فتح لوحة التصدير الاحترافي (Export)' : 'Open Export & Render Queue',
        category: 'Workspace',
        run: () => dispatch({ type: 'SET_WORKSPACE', workspace: 'export' }),
      },
      {
        id: 'split-clip',
        label: isAr ? 'قص المقطع عند المؤشر' : 'Split Clip at Playhead',
        category: 'Timeline',
        shortcut: 'S / Ctrl+B',
        run: () => dispatch({ type: 'SPLIT_CLIP' }),
      },
      {
        id: 'add-marker',
        label: isAr ? 'إضافة علامة Marker عند المؤشر' : 'Add Timeline Marker at Playhead',
        category: 'Timeline',
        shortcut: 'M',
        run: () => dispatch({ type: 'ADD_MARKER' }),
      },
      {
        id: 'toggle-graph',
        label: isAr ? 'فتح/إغلاق محرر المنحنيات (Graph Editor)' : 'Toggle Curve & Speed Graph Editor Drawer',
        category: 'Timeline',
        run: () => dispatch({ type: 'TOGGLE_GRAPH_DRAWER' }),
      },
      {
        id: 'unlink-av',
        label: isAr ? 'فصل الصوت عن الفيديو (J-Cut / L-Cut)' : 'Detach / Unlink Audio for J-Cut / L-Cut',
        category: 'Timeline',
        run: () => dispatch({ type: 'UNLINK_AV_CLIP' }),
      },
      {
        id: 'add-seq',
        label: isAr ? 'إنشاء تسلسل جديد (New Sequence Tab)' : 'Create New Timeline Sequence Tab',
        category: 'Timeline',
        run: () => dispatch({ type: 'ADD_SEQUENCE' }),
      },
      {
        id: 'add-adj',
        label: isAr ? 'إضافة طبقة تعديل لونية (Adjustment Layer)' : 'Add Adjustment Layer',
        category: 'Generators',
        run: () => dispatch({ type: 'ADD_ADJUSTMENT_CLIP' }),
      },
      {
        id: 'add-bars',
        label: isAr ? 'إضافة أشرطة سينمائية 2.39:1' : 'Add Cinema Letterbox Bars (2.39:1)',
        category: 'Generators',
        run: () =>
          dispatch({
            type: 'ADD_GENERATOR_CLIP',
            name: 'Cinema Letterbox 2.39:1',
            generator: { kind: 'cinema-bars', colorA: '#000000', colorB: '#000000', speed: 1 },
          }),
      },
      {
        id: 'add-countdown',
        label: isAr ? 'إضافة عداد سينمائي SMPTE Leader' : 'Add SMPTE Countdown Leader Generator',
        category: 'Generators',
        run: () =>
          dispatch({
            type: 'ADD_GENERATOR_CLIP',
            name: 'SMPTE Countdown Leader',
            duration: 5,
            generator: { kind: 'countdown-leader', colorA: '#1F1F24', colorB: '#B4FF39', speed: 1 },
          }),
      },
      {
        id: 'auto-captions',
        label: isAr ? 'توليد ترجمة تلقائية (Auto-Captions)' : 'Generate Auto-Captions on Timeline',
        category: 'AI Tools',
        run: () => dispatch({ type: 'GENERATE_AUTO_CAPTIONS' }),
      },
      {
        id: 'auto-reframe',
        label: isAr ? 'إعادة تأطير تلقائي 9:16 Reels' : 'Auto-Reframe Sequence to 9:16 Reels',
        category: 'AI Tools',
        run: () => dispatch({ type: 'AUTO_REFRAME_REELS', targetRatio: '9:16' }),
      },
      {
        id: 'translate-ar',
        label: isAr ? 'ترجمة الترجمات إلى العربية' : 'Auto-Translate Captions to Arabic (AR)',
        category: 'AI Tools',
        run: () => dispatch({ type: 'TRANSLATE_CAPTIONS', targetLang: 'ar' }),
      },
      {
        id: 'translate-en',
        label: isAr ? 'ترجمة الترجمات إلى الإنجليزية' : 'Auto-Translate Captions to English (EN)',
        category: 'AI Tools',
        run: () => dispatch({ type: 'TRANSLATE_CAPTIONS', targetLang: 'en' }),
      },
      {
        id: 'multicam',
        label: isAr ? 'تفعيل/إيقاف وضع تعدد الكاميرات 2x2' : 'Toggle Multi-Cam 2x2 Sync Grid',
        category: 'Monitor',
        run: () => dispatch({ type: 'TOGGLE_MULTICAM' }),
      },
      {
        id: 'proxy',
        label: isAr ? 'تفعيل/إيقاف وضع البروكسي السريع' : 'Toggle Proxy Workflow (1/2 Res Playback)',
        category: 'Performance',
        run: () => dispatch({ type: 'TOGGLE_PROXY_MODE' }),
      },
      {
        id: 'lang-toggle',
        label: isAr ? 'تبديل اللغة إلى الإنجليزية (EN)' : 'Switch Language to Arabic (AR / RTL)',
        category: 'Studio',
        run: () => dispatch({ type: 'SET_LANGUAGE', language: state.language === 'en' ? 'ar' : 'en' }),
      },
      {
        id: 'shortcuts',
        label: isAr ? 'فتح إعدادات اختصارات لوحة المفاتيح' : 'Open Keyboard Shortcuts & Profiles',
        category: 'Studio',
        run: () => dispatch({ type: 'SET_SHORTCUTS_MODAL', open: true }),
      },
      {
        id: 'undo',
        label: isAr ? 'تراجع (Undo)' : 'Undo Last Action',
        category: 'Edit',
        shortcut: 'Ctrl+Z',
        run: () => dispatch({ type: 'UNDO' }),
      },
      {
        id: 'redo',
        label: isAr ? 'إعادة (Redo)' : 'Redo Action',
        category: 'Edit',
        shortcut: 'Ctrl+Y',
        run: () => dispatch({ type: 'REDO' }),
      },
    ],
    [dispatch, isAr, state.language]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.category.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    if (state.commandPaletteOpen) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [state.commandPaletteOpen]);

  if (!state.commandPaletteOpen) return null;

  const execute = (item: PaletteAction) => {
    item.run();
    dispatch({ type: 'SET_COMMAND_PALETTE', open: false });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      onClick={() => dispatch({ type: 'SET_COMMAND_PALETTE', open: false })}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-start justify-center pt-24 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[#121216] border border-[#2C2C38] rounded-lg shadow-2xl overflow-hidden"
      >
        <div className="px-3.5 py-2.5 border-b border-[#232329] flex items-center gap-2.5 bg-[#15151C]">
          <Search className="w-4 h-4 text-[#B4FF39] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[activeIdx]) {
                e.preventDefault();
                execute(filtered[activeIdx]);
              }
            }}
            placeholder={
              isAr
                ? 'ابحث عن أي أمر، أداة، مساحة عمل، أو فلتر...'
                : 'Type any command, tool, workspace, generator, or AI action...'
            }
            className="flex-1 bg-transparent text-[13px] text-[#F4F4F6] placeholder-[#6E6E7B] focus:outline-none"
          />
          <span
            dir="ltr"
            className="px-1.5 py-0.5 rounded bg-[#0B0B0D] border border-[#2A2A34] text-[10px] font-mono text-[#7C7C8A]"
          >
            ESC
          </span>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-[#7C7C8A]">
              {isAr ? 'لا توجد أوامر مطابقة.' : 'No matching commands.'}
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => execute(item)}
                className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-start cursor-pointer transition-colors ${
                  idx === activeIdx
                    ? 'bg-[#B4FF39]/15 text-[#F4F4F6]'
                    : 'text-[#C6C6D0] hover:bg-[#191922]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Command
                    className={`w-3.5 h-3.5 shrink-0 ${
                      idx === activeIdx ? 'text-[#B4FF39]' : 'text-[#6E6E7B]'
                    }`}
                  />
                  <span className="text-[12px] truncate">{item.label}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10px] text-[#7C7C8A] font-mono">{item.category}</span>
                  {item.shortcut && (
                    <span
                      dir="ltr"
                      className="px-1.5 py-0.5 rounded bg-[#0B0B0D] border border-[#232329] text-[10px] font-mono text-[#B4FF39]"
                    >
                      {item.shortcut}
                    </span>
                  )}
                  {idx === activeIdx && <CornerDownLeft className="w-3 h-3 text-[#B4FF39]" />}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
