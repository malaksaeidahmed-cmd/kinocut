import React, { useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { ShortcutProfile } from '../types/editor';

const SHORTCUT_ITEMS = [
  { id: 'playPause', en: 'Play / Pause', ar: 'تشغيل / إيقاف مؤقت' },
  { id: 'split', en: 'Split Clip at Playhead', ar: 'قص المقطع عند المؤشر' },
  { id: 'selectTool', en: 'Select Tool', ar: 'أداة التحديد' },
  { id: 'razorTool', en: 'Razor Tool', ar: 'أداة الشفرة' },
  { id: 'rippleDelete', en: 'Ripple Delete Clip', ar: 'حذف مع سد الفراغ' },
  { id: 'marker', en: 'Add Timeline Marker', ar: 'إضافة علامة Marker' },
  { id: 'snap', en: 'Toggle Magnetic Snap', ar: 'تفعيل/إلغاء المغناطيس' },
  { id: 'markIn', en: 'Set Export In Point', ar: 'تحديد نقطة البداية In' },
  { id: 'markOut', en: 'Set Export Out Point', ar: 'تحديد نقطة النهاية Out' },
  { id: 'undo', en: 'Undo', ar: 'تراجع' },
  { id: 'redo', en: 'Redo', ar: 'إعادة' },
];

export const ShortcutsModal: React.FC = () => {
  const { state, dispatch } = useEditor();
  const [query, setQuery] = useState('');
  const [rebindingId, setRebindingId] = useState<string | null>(null);
  const isAr = state.language === 'ar';

  if (!state.shortcutsModalOpen) return null;

  const filtered = SHORTCUT_ITEMS.filter(
    (item) =>
      item.en.toLowerCase().includes(query.toLowerCase()) ||
      item.ar.includes(query) ||
      (state.customShortcuts[item.id] || '').toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard Shortcuts"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl bg-[#121216] border border-[#2A2A34] rounded-lg shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#232329] bg-[#15151B] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#B4FF39]" />
            <h2 className="text-[13.5px] font-semibold text-[#F4F4F6]">
              {isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard Shortcuts & Profiles'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_SHORTCUTS_MODAL', open: false })}
            aria-label="Close shortcuts dialog"
            className="p-1 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#23232C] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {/* Preset Profile Switcher */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] text-[#9A9AA6]">
              {isAr ? 'ملف الاختصارات:' : 'Preset Profile:'}
            </span>
            <div className="flex items-center gap-1.5">
              {([
                { id: 'premiere', label: 'Premiere Pro' },
                { id: 'davinci', label: 'DaVinci Resolve' },
                { id: 'capcut', label: 'CapCut' },
              ] as { id: ShortcutProfile; label: string }[]).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => dispatch({ type: 'SET_SHORTCUT_PROFILE', profile: p.id })}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                    state.shortcutProfile === p.id
                      ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                      : 'bg-[#1B1B22] text-[#D4D4DC] hover:bg-[#262632]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6F6F7D] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isAr ? 'ابحث في الاختصارات...' : 'Search shortcuts...'}
              className="w-full pl-8 pr-3 py-1.5 rounded bg-[#0B0B0D] border border-[#232329] text-[12px] text-[#F4F4F6] focus:outline-none focus:border-[#B4FF39]"
            />
          </div>

          {/* Shortcuts List */}
          <div className="max-h-72 overflow-y-auto divide-y divide-[#1E1E26] border border-[#232329] rounded">
            {filtered.map((item) => {
              const keyLabel = state.customShortcuts[item.id] || '—';
              const isRebinding = rebindingId === item.id;
              return (
                <div
                  key={item.id}
                  className="px-3 py-2 flex items-center justify-between gap-2 bg-[#14141A] hover:bg-[#191922]"
                >
                  <span className="text-[12px] text-[#D4D4DC]">
                    {isAr ? item.ar : item.en}
                  </span>
                  <button
                    type="button"
                    onClick={() => setRebindingId(item.id)}
                    onKeyDown={(e) => {
                      if (!isRebinding) return;
                      e.preventDefault();
                      const keyName = e.code === 'Space' ? 'Space' : e.key.toUpperCase();
                      dispatch({ type: 'REBIND_SHORTCUT', actionId: item.id, key: keyName });
                      setRebindingId(null);
                    }}
                    dir="ltr"
                    className={`px-2.5 py-1 rounded font-mono text-[11px] cursor-pointer transition-colors ${
                      isRebinding
                        ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                        : 'bg-[#0B0B0D] border border-[#2A2A34] text-[#B4FF39] hover:border-[#B4FF39]'
                    }`}
                  >
                    {isRebinding ? 'Press key...' : keyLabel}
                  </button>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-[#7C7C8A]">
            {isAr
              ? 'انقر على أي اختصار ثم اضغط على المفتاح الجديد لإعادة التعيين.'
              : 'Click any shortcut key badge and press a new key to rebind.'}
          </p>
        </div>
      </div>
    </div>
  );
};
