import React from 'react';
import { Plus, Trash2, Power } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import type { TimelineClip } from '../types/editor';

interface NodeGraphProps {
  clip: TimelineClip;
}

export const NodeGraph: React.FC<NodeGraphProps> = ({ clip }) => {
  const { state, dispatch } = useEditor();
  const isAr = state.language === 'ar';

  const nodes =
    clip.colorNodes && clip.colorNodes.length > 0
      ? clip.colorNodes
      : [
          {
            id: 'node-base',
            label: isAr ? 'تصحيح أساسي' : '01 Primary',
            enabled: true,
            grade: clip.color,
          },
        ];
  const activeId = clip.activeColorNodeId || nodes[0].id;

  return (
    <div className="p-2.5 rounded-md bg-[#0E0E13] border border-[#232329] space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#F4F4F6]">
          {isAr ? 'مخطط العقد اللونية (Serial Nodes)' : 'Serial Node Graph'}
        </span>
        <button
          type="button"
          onClick={() => dispatch({ type: 'ADD_COLOR_NODE', clipId: clip.id })}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1E1E28] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[10.5px] font-medium text-[#D4D4DC] cursor-pointer transition-colors"
        >
          <Plus className="w-3 h-3" />
          {isAr ? 'عقدة جديدة' : 'Add Serial Node'}
        </button>
      </div>

      {/* Connected Node Pipeline */}
      <div dir="ltr" className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <div className="px-2 py-2 rounded bg-[#16161D] border border-[#2C2C38] text-[9.5px] font-mono text-[#8E8E9B] shrink-0">
          SRC IN
        </div>

        {nodes.map((node, index) => {
          const isSelected = node.id === activeId;
          return (
            <React.Fragment key={node.id}>
              <div className="w-4 h-[2px] bg-[#B4FF39]/60 shrink-0" />
              <div
                onClick={() =>
                  dispatch({
                    type: 'SELECT_COLOR_NODE',
                    clipId: clip.id,
                    nodeId: node.id,
                  })
                }
                className={`min-w-[106px] p-1.5 rounded border cursor-pointer shrink-0 transition-colors ${
                  isSelected
                    ? 'border-[#B4FF39] bg-[#1C2115]'
                    : 'border-[#2A2A36] bg-[#16161D] hover:border-[#424254]'
                } ${!node.enabled ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="text-[9.5px] font-mono text-[#8E8E9B]">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        dispatch({
                          type: 'TOGGLE_COLOR_NODE',
                          clipId: clip.id,
                          nodeId: node.id,
                        });
                      }}
                      title="Bypass / Enable Node (D)"
                      aria-label={`Toggle node ${node.label}`}
                      className={`p-0.5 rounded cursor-pointer ${
                        node.enabled ? 'text-[#B4FF39]' : 'text-[#6F6F7D]'
                      }`}
                    >
                      <Power className="w-2.5 h-2.5" />
                    </button>
                    {nodes.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          dispatch({
                            type: 'DELETE_COLOR_NODE',
                            clipId: clip.id,
                            nodeId: node.id,
                          });
                        }}
                        aria-label={`Delete node ${node.label}`}
                        className="p-0.5 rounded text-[#7C7C8A] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="text"
                  value={node.label}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) =>
                    dispatch({
                      type: 'RENAME_COLOR_NODE',
                      clipId: clip.id,
                      nodeId: node.id,
                      label: e.target.value,
                    })
                  }
                  aria-label="Node label"
                  className="w-full bg-transparent text-[10.5px] font-medium text-[#F4F4F6] focus:outline-none focus:bg-[#0B0B0D] rounded px-0.5"
                />
                <div className="text-[9px] font-mono text-[#7C7C8A] mt-0.5 truncate">
                  {node.grade.lut !== 'none' ? `LUT: ${node.grade.lut}` : `Exp ${node.grade.exposure}`}
                </div>
              </div>
            </React.Fragment>
          );
        })}

        <div className="w-4 h-[2px] bg-[#B4FF39]/60 shrink-0" />
        <div className="px-2 py-2 rounded bg-[#16161D] border border-[#2C2C38] text-[9.5px] font-mono text-[#B4FF39] shrink-0">
          OUT
        </div>
      </div>
    </div>
  );
};
