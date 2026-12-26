import React, { useRef, useState } from 'react';
import {
  Check,
  Clapperboard,
  Copy,
  Edit3,
  FileJson,
  FolderOpen,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { formatBytes } from '../utils/projectDB';
import type { AspectRatioKey } from '../types/editor';

export const ProjectManagerModal: React.FC = () => {
  const {
    state,
    dispatch,
    projects,
    createNewProject,
    openProject,
    renameProject,
    duplicateProject,
    deleteProject,
    loadDemoProject,
    importProjectJsonFile,
  } = useEditor();

  const [newName, setNewName] = useState('');
  const [newAspect, setNewAspect] = useState<AspectRatioKey>('16:9');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const jsonInputRef = useRef<HTMLInputElement>(null);

  if (!state.projectsModalOpen) return null;

  const isAr = state.language === 'ar';

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await createNewProject(newName.trim() || `Project_${projects.length + 1}`, newAspect, 24);
    setNewName('');
    dispatch({ type: 'SET_PROJECTS_MODAL', open: false });
  };

  const commitRename = async (id: string) => {
    if (editingName.trim()) {
      await renameProject(id, editingName.trim());
    }
    setEditingId(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Projects Manager"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4 select-none"
      onClick={() => dispatch({ type: 'SET_PROJECTS_MODAL', open: false })}
    >
      <div
        className="w-full max-w-[660px] max-h-[82vh] rounded-xl bg-[#121216] border border-[#2A2A34] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#232329] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[#B4FF39]" />
            <h2 className="text-[14px] font-semibold text-[#F4F4F6]">
              {isAr ? 'مدير المشاريع (IndexedDB)' : 'Projects Hub'}
            </h2>
            <span className="text-[11.5px] text-[#7C7C8A] font-mono tabular-nums">
              · {projects.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_PROJECTS_MODAL', open: false })}
            aria-label="Close projects manager"
            className="p-1 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#1E1E26] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Create Project Row */}
        <form
          onSubmit={handleCreate}
          className="px-5 py-3 border-b border-[#232329] bg-[#101014] flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={isAr ? 'اسم المشروع الجديد...' : 'New project name...'}
            className="flex-1 min-w-[180px] px-3 py-1.5 rounded bg-[#0B0B0D] border border-[#282834] text-[12px] text-[#F4F4F6] placeholder-[#686875] focus:outline-none focus:border-[#B4FF39]"
          />
          <select
            dir="ltr"
            value={newAspect}
            onChange={(e) => setNewAspect(e.target.value as AspectRatioKey)}
            aria-label="New project aspect ratio"
            className="px-2 py-1.5 rounded bg-[#0B0B0D] border border-[#282834] text-[11.5px] font-mono text-[#D4D4DC]"
          >
            <option value="16:9">16:9</option>
            <option value="9:16">9:16</option>
            <option value="1:1">1:1</option>
            <option value="4:5">4:5</option>
            <option value="2.39:1">2.39:1</option>
          </select>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#B4FF39] hover:bg-[#C6FF66] text-[#0B0B0D] text-[12px] font-semibold whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {isAr ? 'مشروع جديد' : 'Create Project'}
          </button>
        </form>

        {/* Saved Projects List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#1D1D25] min-h-[200px]">
          {projects.length === 0 ? (
            <div className="py-12 px-6 text-center text-[12.5px] text-[#7C7C8A]">
              {isAr
                ? 'لا توجد مشاريع محفوظة بعد. أنشئ مشروعاً جديداً بالأعلى.'
                : 'No saved projects yet. Create a new project above to get started.'}
            </div>
          ) : (
            projects.map((proj) => {
              const isCurrent = proj.id === state.projectId;
              const isEditing = editingId === proj.id;
              return (
                <div
                  key={proj.id}
                  className={`px-5 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isCurrent ? 'bg-[#191F14]/70' : 'hover:bg-[#17171E]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          autoFocus
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void commitRename(proj.id);
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          className="flex-1 px-2 py-0.5 rounded bg-[#0B0B0D] border border-[#B4FF39] text-[12.5px] text-[#F4F4F6] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void commitRename(proj.id)}
                          aria-label="Confirm rename"
                          className="p-1 rounded bg-[#B4FF39] text-[#0B0B0D] cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          void openProject(proj.id);
                          dispatch({ type: 'SET_PROJECTS_MODAL', open: false });
                        }}
                        className="text-start group cursor-pointer max-w-full"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-medium text-[#F4F4F6] group-hover:text-[#B4FF39] truncate">
                            {proj.name}
                          </span>
                          {isCurrent && (
                            <span className="text-[10.5px] font-medium text-[#B4FF39]">
                              {isAr ? '· نشط' : '· Active'}
                            </span>
                          )}
                        </div>
                        <div
                          dir="ltr"
                          className="text-[11px] font-mono tabular-nums text-[#7C7C8A] mt-0.5"
                        >
                          {proj.aspectRatio} · {proj.fps}fps · {proj.clipCount} clips ·{' '}
                          {proj.assetCount} media · {formatBytes(proj.estimatedBytes)} ·{' '}
                          {new Date(proj.updatedAt).toLocaleString()}
                        </div>
                      </button>
                    )}
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    {!isCurrent && (
                      <button
                        type="button"
                        onClick={() => {
                          void openProject(proj.id);
                          dispatch({ type: 'SET_PROJECTS_MODAL', open: false });
                        }}
                        className="px-2.5 py-1 rounded bg-[#1E1E28] hover:bg-[#2A2A38] text-[11px] font-medium text-[#F4F4F6] cursor-pointer"
                      >
                        {isAr ? 'فتح' : 'Open'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(proj.id);
                        setEditingName(proj.name);
                      }}
                      title={isAr ? 'إعادة تسمية' : 'Rename project'}
                      aria-label={`Rename ${proj.name}`}
                      className="p-1.5 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#23232E] cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void duplicateProject(proj.id)}
                      title={isAr ? 'تكرار المشروع' : 'Duplicate project'}
                      aria-label={`Duplicate ${proj.name}`}
                      className="p-1.5 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#23232E] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteProject(proj.id)}
                      title={isAr ? 'حذف المشروع' : 'Delete project'}
                      aria-label={`Delete ${proj.name}`}
                      className="p-1.5 rounded text-[#8E8E9B] hover:text-rose-400 hover:bg-[#23232E] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer: Optional JSON Import & Demo Project */}
        <div className="px-5 py-3 border-t border-[#232329] bg-[#101014] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  void importProjectJsonFile(f);
                  dispatch({ type: 'SET_PROJECTS_MODAL', open: false });
                }
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#1A1A22] hover:bg-[#252532] text-[11.5px] text-[#D4D4DC] cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5 text-[#38BDF8]" />
              {isAr ? 'استيراد JSON' : 'Import JSON'}
            </button>
            <button
              type="button"
              onClick={() => {
                void loadDemoProject();
                dispatch({ type: 'SET_PROJECTS_MODAL', open: false });
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-[#1A1A22] hover:bg-[#252532] text-[11.5px] text-[#D4D4DC] cursor-pointer"
            >
              <Clapperboard className="w-3.5 h-3.5 text-[#B4FF39]" />
              {isAr ? 'تحميل المشروع التجريبي' : 'Load Demo Project'}
            </button>
          </div>
          <span className="text-[11px] text-[#6E6E7C]">
            {isAr ? 'حفظ تلقائي فوري في IndexedDB' : 'Auto-saved to browser IndexedDB'}
          </span>
        </div>
      </div>
    </div>
  );
};
