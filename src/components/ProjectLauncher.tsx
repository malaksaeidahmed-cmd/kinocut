import React, { useRef, useState } from 'react';
import { Clapperboard, FileJson, Film, FolderPlus, Plus } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { AspectRatioKey } from '../types/editor';

const ASPECT_PRESETS: Array<{ id: AspectRatioKey; label: string; descEn: string; descAr: string }> = [
  { id: '16:9', label: '16:9', descEn: 'Cinema & YouTube', descAr: 'سينما ويوتيوب' },
  { id: '9:16', label: '9:16', descEn: 'Reels & TikTok', descAr: 'ريلز وتيك توك' },
  { id: '1:1', label: '1:1', descEn: 'Square Feed', descAr: 'مربع اجتماعي' },
  { id: '4:5', label: '4:5', descEn: 'Portrait Ad', descAr: 'إعلان عمودي' },
  { id: '2.39:1', label: '2.39:1', descEn: 'Anamorphic Scope', descAr: 'أنامورفيك عريض' },
];

const FPS_OPTIONS = [24, 30, 60] as const;

export const ProjectLauncher: React.FC = () => {
  const {
    state,
    dispatch,
    createNewProject,
    loadDemoProject,
    importProjectJsonFile,
  } = useEditor();

  const [projectName, setProjectName] = useState('Commercial_Cut_01');
  const [aspectRatio, setAspectRatio] = useState<AspectRatioKey>('16:9');
  const [fps, setFps] = useState<number>(24);
  const [busy, setBusy] = useState(false);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const isAr = state.language === 'ar';

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await createNewProject(projectName.trim() || 'Untitled_Project', aspectRatio, fps);
    } finally {
      setBusy(false);
    }
  };

  const handleDemo = async () => {
    setBusy(true);
    try {
      await loadDemoProject();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      data-testid="project-launcher"
      className="h-screen w-screen bg-[#0B0B0D] text-[#F4F4F6] flex flex-col overflow-y-auto select-none"
    >
      {/* Minimal Studio Header */}
      <header className="h-14 shrink-0 px-6 border-b border-[#232329] bg-[#121216] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="w-2.5 h-2.5 rounded-xs bg-[#B4FF39]" aria-hidden="true" />
          <span className="text-[15px] font-bold tracking-tight text-[#F4F4F6] whitespace-nowrap">
            KinoCut Studio
          </span>
        </div>

        <button
          type="button"
          onClick={() =>
            dispatch({ type: 'SET_LANGUAGE', language: state.language === 'en' ? 'ar' : 'en' })
          }
          className="px-2.5 py-1 rounded bg-[#181820] hover:bg-[#23232E] border border-[#282834] text-[11.5px] font-semibold text-[#D4D4DC] hover:text-[#B4FF39] cursor-pointer transition-colors"
        >
          {state.language === 'en' ? 'العربية (AR)' : 'English (EN)'}
        </button>
      </header>

      {/* Main Launcher Content */}
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-[780px] bg-[#121216] border border-[#232329] rounded-xl overflow-hidden">
          <div className="grid grid-cols-1 md:grid-cols-5">
            {/* Left Primary Action: Create New Production Project */}
            <form
              onSubmit={handleCreate}
              className="md:col-span-3 p-7 space-y-5 border-b md:border-b-0 md:border-r border-[#232329]"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-[12px] text-[#9A9AA6]">
                  <FolderPlus className="w-4 h-4 text-[#B4FF39]" />
                  <span>{isAr ? 'مشروع جديد محفوظ محلياً' : 'New Local Studio Project'}</span>
                </div>
                <h1 className="text-[22px] font-bold tracking-tight text-[#F4F4F6] text-balance">
                  {isAr ? 'ابدأ مونتاجك السينمائي' : 'Start a Clean Timeline'}
                </h1>
                <p className="text-[12.5px] text-[#8E8E9B] leading-relaxed">
                  {isAr
                    ? 'يتم حفظ مشاريعك وملفاتك تلقائياً في IndexedDB على جهازك بدون إعادة تعيين عند التحديث.'
                    : 'Projects and imported media persist locally in IndexedDB with zero-copy playback and automatic 2-second saves.'}
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="launcher-project-name"
                  className="block text-[11.5px] font-medium text-[#B4B4C0]"
                >
                  {isAr ? 'اسم المشروع' : 'Project Name'}
                </label>
                <input
                  id="launcher-project-name"
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={isAr ? 'مثال: إعلان_رمضان_2026' : 'e.g. Brand_Film_2026'}
                  className="w-full px-3 py-2 rounded-md bg-[#0B0B0D] border border-[#2A2A34] text-[13px] text-[#F4F4F6] placeholder-[#686875] focus:outline-none focus:border-[#B4FF39]"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11.5px] font-medium text-[#B4B4C0]">
                  {isAr ? 'أبعاد الفيديو ومعدل الإطارات' : 'Canvas Aspect Ratio & Frame Rate'}
                </span>
                <div dir="ltr" className="grid grid-cols-5 gap-1.5">
                  {ASPECT_PRESETS.map((ar) => {
                    const active = aspectRatio === ar.id;
                    return (
                      <button
                        key={ar.id}
                        type="button"
                        onClick={() => setAspectRatio(ar.id)}
                        title={isAr ? ar.descAr : ar.descEn}
                        className={`py-2 px-1.5 rounded-md border text-[11.5px] font-mono tabular-nums cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#B4FF39]/12 border-[#B4FF39] text-[#B4FF39] font-semibold'
                            : 'bg-[#0B0B0D] border-[#232329] text-[#9A9AA6] hover:text-[#F4F4F6]'
                        }`}
                      >
                        {ar.label}
                      </button>
                    );
                  })}
                </div>
                <div dir="ltr" className="flex items-center gap-1.5 pt-1">
                  {FPS_OPTIONS.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setFps(rate)}
                      className={`px-3 py-1 rounded text-[11px] font-mono tabular-nums cursor-pointer transition-colors ${
                        fps === rate
                          ? 'bg-[#23232E] text-[#F4F4F6] border border-[#3A3A48]'
                          : 'bg-[#0B0B0D] text-[#7C7C8A] border border-[#202028] hover:text-[#D4D4DC]'
                      }`}
                    >
                      {rate} fps
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 px-4 rounded-md bg-[#B4FF39] hover:bg-[#C6FF66] disabled:opacity-50 text-[#0B0B0D] text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Plus className="w-4 h-4" />
                {isAr ? 'إنشاء مشروع جديد' : 'Create New Project'}
              </button>
            </form>

            {/* Right Secondary Options: Import JSON or Optional Demo Project */}
            <div className="md:col-span-2 p-7 flex flex-col justify-between gap-6 bg-[#101014]">
              <div className="space-y-4">
                <h2 className="text-[12.5px] font-semibold text-[#D4D4DC]">
                  {isAr ? 'خيارات إضافية' : 'Other Ways to Start'}
                </h2>

                <input
                  ref={jsonInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void importProjectJsonFile(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => jsonInputRef.current?.click()}
                  className="w-full p-3.5 rounded-lg bg-[#16161C] hover:bg-[#1D1D26] border border-[#232329] text-start space-y-1 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#F4F4F6]">
                    <FileJson className="w-4 h-4 text-[#38BDF8]" />
                    <span>{isAr ? 'استيراد مشروع JSON' : 'Import Project JSON'}</span>
                  </div>
                  <p className="text-[11px] text-[#8E8E9B]">
                    {isAr
                      ? 'افتح نسخة احتياطية محفوظة مسبقاً.'
                      : 'Restore a previously exported KinoCut project file.'}
                  </p>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDemo()}
                  className="w-full p-3.5 rounded-lg bg-[#16161C] hover:bg-[#1D1D26] border border-[#232329] text-start space-y-1 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#F4F4F6]">
                    <Clapperboard className="w-4 h-4 text-[#B4FF39]" />
                    <span>{isAr ? 'تجربة مشروع تجريبي' : 'Try Demo Project'}</span>
                  </div>
                  <p className="text-[11px] text-[#8E8E9B]">
                    {isAr
                      ? 'استكشف التايم لاين والألوان والمؤثرات بمشروع جاهز اختياري.'
                      : 'Load the optional Nocturne showreel to explore grading, keyframes, and scopes.'}
                  </p>
                </button>
              </div>

              <div className="pt-4 border-t border-[#202028] flex items-center gap-2 text-[11px] text-[#7C7C8A]">
                <Film className="w-3.5 h-3.5 text-[#7C7C8A] shrink-0" />
                <span>
                  {isAr
                    ? 'معالجة 100% محلية داخل المتصفح · دعم 4K وبث مباشر بدون نسخ للذاكرة'
                    : '100% client-side · Zero-copy 4K streaming · IndexedDB persistence'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
