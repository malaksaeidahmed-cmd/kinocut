import React, { useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Download,
  FileJson,
  MessageSquarePlus,
  MoveUpRight,
  Paintbrush,
  Trash2,
} from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { formatTimecode } from '../utils/editorMath';

interface ReviewPanelProps {
  onCaptureAnnotation?: () => string | undefined;
  onClearAnnotation?: () => void;
}

export const ReviewPanel: React.FC<ReviewPanelProps> = ({
  onCaptureAnnotation,
  onClearAnnotation,
}) => {
  const { state, dispatch } = useEditor();
  const [author, setAuthor] = useState('Islam (Director)');
  const [commentText, setCommentText] = useState('');
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const isAr = state.language === 'ar';

  const handlePost = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    const annotationDataUrl = onCaptureAnnotation?.();
    dispatch({
      type: 'ADD_REVIEW_COMMENT',
      author,
      text: commentText,
      annotationDataUrl,
    });
    setCommentText('');
    onClearAnnotation?.();
  };

  const exportMarkdown = () => {
    const lines = [
      `# ${state.projectName} — Review Feedback`,
      '',
      ...state.reviewComments.map((c) => {
        const tc = formatTimecode(c.time, state.fps);
        const box = c.resolved ? '[x]' : '[ ]';
        return `- ${box} **${tc}** — *${c.author}*: ${c.text}`;
      }),
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.projectName}_review_notes.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dispatch({ type: 'SHOW_TOAST', message: 'Exported review checklist (.md)' });
  };

  const exportJson = () => {
    const payload = {
      project: state.projectName,
      exportedAt: new Date().toISOString(),
      comments: state.reviewComments,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.projectName}_review_notes.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dispatch({ type: 'SHOW_TOAST', message: 'Exported review feedback (.json)' });
  };

  const visibleComments = state.reviewComments.filter((c) => {
    if (filter === 'open') return !c.resolved;
    if (filter === 'resolved') return c.resolved;
    return true;
  });

  const openCount = state.reviewComments.filter((c) => !c.resolved).length;

  return (
    <aside className="w-[330px] shrink-0 bg-[#121216] border-l border-[#232329] flex flex-col min-h-0 select-none">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-[#232329] flex items-center justify-between gap-2">
        <div>
          <h2 className="text-[12.5px] font-semibold text-[#F4F4F6]">
            {isAr ? 'مراجعة وتعليقات العميل' : 'Frame Review & Notes'}
          </h2>
          <p className="text-[10.5px] text-[#7C7C8A]">
            {isAr
              ? `${openCount} ملاحظة مفتوحة · ارسم مباشرة على الشاشة`
              : `${openCount} open notes · Draw directly on preview`}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={exportMarkdown}
            title={isAr ? 'تصدير Markdown' : 'Export Markdown checklist'}
            className="p-1.5 rounded bg-[#1A1A22] hover:bg-[#262632] text-[#D4D4DC] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={exportJson}
            title={isAr ? 'تصدير JSON' : 'Export JSON feedback'}
            className="p-1.5 rounded bg-[#1A1A22] hover:bg-[#262632] text-[#D4D4DC] cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas Annotation Tools */}
      <div className="px-3 py-2 border-b border-[#232329] bg-[#101015] flex items-center justify-between gap-1.5">
        <span className="text-[10.5px] font-medium text-[#9A9AA6]">
          {isAr ? 'أداة الرسم:' : 'Annotate:'}
        </span>
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'brush', label: isAr ? 'فرشاة' : 'Brush', icon: Paintbrush },
              { id: 'arrow', label: isAr ? 'سهم' : 'Arrow', icon: MoveUpRight },
              { id: 'circle', label: isAr ? 'دائرة' : 'Circle', icon: Circle },
            ] as const
          ).map((tool) => {
            const Icon = tool.icon;
            const active = state.annotationTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'SET_ANNOTATION_TOOL',
                    tool: active ? 'none' : tool.id,
                  })
                }
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#B4FF39] text-[#0B0B0D]'
                    : 'bg-[#1A1A22] text-[#9A9AA6] hover:text-[#F4F4F6]'
                }`}
              >
                <Icon className="w-3 h-3" />
                {tool.label}
              </button>
            );
          })}
          {onClearAnnotation && (
            <button
              type="button"
              onClick={onClearAnnotation}
              className="px-2 py-1 rounded text-[10px] bg-[#1A1A22] text-[#8E8E9B] hover:text-rose-400 cursor-pointer"
            >
              {isAr ? 'مسح' : 'Clear'}
            </button>
          )}
        </div>
      </div>

      {/* New Comment Composer */}
      <form onSubmit={handlePost} className="p-3 border-b border-[#232329] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <input
            type="text"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            placeholder={isAr ? 'اسم المراجع' : 'Author name'}
            aria-label="Reviewer name"
            className="flex-1 bg-[#0B0B0D] border border-[#232329] rounded px-2 py-1 text-[11px] text-[#F4F4F6] focus:outline-none focus:border-[#B4FF39]"
          />
          <span
            dir="ltr"
            className="px-2 py-1 rounded bg-[#181820] border border-[#282834] font-mono text-[10.5px] text-[#B4FF39]"
          >
            {formatTimecode(state.currentTime, state.fps)}
          </span>
        </div>
        <textarea
          rows={2}
          value={commentText}
          onChange={(e) => setCommentText(e.target.value)}
          placeholder={
            isAr
              ? 'اكتب ملاحظة عند هذا الإطار... (يتم حفظ الرسم تلقائياً)'
              : 'Leave timestamped note at this frame... (canvas sketch attaches automatically)'
          }
          className="w-full bg-[#0B0B0D] border border-[#232329] rounded px-2.5 py-1.5 text-[11.5px] text-[#F4F4F6] placeholder-[#686875] resize-none focus:outline-none focus:border-[#B4FF39]"
        />
        <button
          type="submit"
          disabled={!commentText.trim()}
          className="w-full py-1.5 rounded bg-[#B4FF39] hover:bg-[#C6FF66] disabled:opacity-40 text-[#0B0B0D] text-[11.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          <MessageSquarePlus className="w-3.5 h-3.5" />
          {isAr ? 'إضافة تعليق عند الإطار الحالي' : 'Post Timestamped Note'}
        </button>
      </form>

      {/* Filter Bar */}
      <div className="px-3 py-1.5 border-b border-[#1E1E26] flex items-center gap-1">
        {(['all', 'open', 'resolved'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`px-2 py-0.5 rounded text-[10.5px] capitalize cursor-pointer ${
              filter === f
                ? 'bg-[#23232E] text-[#F4F4F6] font-medium'
                : 'text-[#7C7C8A] hover:text-[#D4D4DC]'
            }`}
          >
            {f}
          </button>
        ))}
      </div>

      {/* Comments Feed */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2 min-h-0">
        {visibleComments.length === 0 ? (
          <div className="py-10 text-center text-[11.5px] text-[#6F6F7D]">
            {isAr ? 'لا توجد ملاحظات في هذا الفلتر.' : 'No review comments in this filter.'}
          </div>
        ) : (
          visibleComments.map((comment) => (
            <div
              key={comment.id}
              onClick={() => {
                dispatch({ type: 'TOGGLE_PLAY', playing: false });
                dispatch({ type: 'SET_TIME', time: comment.time });
              }}
              className={`p-2.5 rounded-md border cursor-pointer transition-colors space-y-1.5 ${
                comment.resolved
                  ? 'bg-[#101015] border-[#1E1E26] opacity-70'
                  : 'bg-[#16161E] border-[#2A2A36] hover:border-[#B4FF39]/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    dir="ltr"
                    className="px-1.5 py-0.5 rounded bg-[#0B0B0D] font-mono text-[10px] text-[#B4FF39] shrink-0"
                  >
                    {formatTimecode(comment.time, state.fps)}
                  </span>
                  <span className="text-[11px] font-semibold text-[#F4F4F6] truncate">
                    {comment.author}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({ type: 'TOGGLE_REVIEW_RESOLVED', commentId: comment.id });
                    }}
                    title={comment.resolved ? 'Reopen note' : 'Mark resolved'}
                    className={`p-0.5 rounded cursor-pointer ${
                      comment.resolved ? 'text-[#B4FF39]' : 'text-[#7C7C8A] hover:text-[#B4FF39]'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({ type: 'DELETE_REVIEW_COMMENT', commentId: comment.id });
                    }}
                    title="Delete comment"
                    className="p-0.5 rounded text-[#7C7C8A] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <p className="text-[11.5px] text-[#D4D4DC] leading-relaxed">{comment.text}</p>
              {comment.annotationDataUrl && (
                <img
                  src={comment.annotationDataUrl}
                  alt="Frame annotation sketch"
                  className="w-full h-20 object-contain rounded bg-[#0B0B0D] border border-[#232329]"
                />
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
};
