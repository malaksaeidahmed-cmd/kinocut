import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useEditor } from '../store/editorStore';
import { evaluateEasing } from '../utils/editorMath';
import type { AnimatableProperty, EasingType, SpeedRampPreset } from '../types/editor';

export const GraphEditorDrawer: React.FC = () => {
  const { state, dispatch, selectedClip } = useEditor();
  const [mode, setMode] = useState<'keyframe' | 'speed'>('keyframe');
  const [prop, setProp] = useState<AnimatableProperty>('scale');
  const [ctrl1Y, setCtrl1Y] = useState(0.15);
  const [ctrl2Y, setCtrl2Y] = useState(0.85);
  const isAr = state.language === 'ar';

  if (!state.graphDrawerOpen) return null;

  const activeEasing: EasingType =
    selectedClip?.keyframes[prop]?.[0]?.easing || 'ease-in-out';

  const curvePts: string[] = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    let yVal: number;
    if (mode === 'keyframe') {
      // Cubic bezier blend with draggable control handles
      const base = evaluateEasing(t, activeEasing);
      const custom = 3 * (1 - t) * (1 - t) * t * ctrl1Y + 3 * (1 - t) * t * t * ctrl2Y + t * t * t;
      yVal = (base + custom) / 2;
    } else {
      // Speed ramp bell/valley curve
      const ramp = selectedClip?.speedRamp || 'constant';
      if (ramp === 'hero-moment') yVal = 0.75 - Math.sin(t * Math.PI) * 0.55;
      else if (ramp === 'bullet-time') yVal = 0.85 - Math.sin(t * Math.PI) * 0.7;
      else if (ramp === 'montage') yVal = 0.35 + Math.sin(t * Math.PI * 2) * 0.3;
      else if (ramp === 'jump-cut') yVal = t < 0.5 ? 0.85 : 0.35;
      else yVal = 0.5;
    }
    const x = 16 + t * 448;
    const y = 92 - yVal * 76;
    curvePts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  return (
    <div className="h-[148px] shrink-0 bg-[#101015] border-t border-[#232329] px-4 py-2 flex flex-col gap-2 select-none">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[11.5px] font-semibold text-[#F4F4F6]">
            {isAr ? 'محرر المنحنيات (Graph Editor)' : 'Curve & Speed Graph Editor'}
          </span>
          <div className="flex items-center gap-1 bg-[#191922] p-0.5 rounded">
            <button
              type="button"
              onClick={() => setMode('keyframe')}
              className={`px-2 py-0.5 rounded text-[10.5px] cursor-pointer ${
                mode === 'keyframe' ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold' : 'text-[#9A9AA6]'
              }`}
            >
              {isAr ? 'الكي فريمز' : 'Keyframe Curve'}
            </button>
            <button
              type="button"
              onClick={() => setMode('speed')}
              className={`px-2 py-0.5 rounded text-[10.5px] cursor-pointer ${
                mode === 'speed' ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold' : 'text-[#9A9AA6]'
              }`}
            >
              {isAr ? 'منحنى السرعة' : 'Speed Ramping'}
            </button>
          </div>
          {mode === 'keyframe' ? (
            <select
              value={prop}
              onChange={(e) => setProp(e.target.value as AnimatableProperty)}
              className="bg-[#191922] border border-[#2A2A34] rounded px-2 py-0.5 text-[10.5px] font-mono text-[#D4D4DC]"
            >
              <option value="scale">Scale</option>
              <option value="opacity">Opacity</option>
              <option value="x">Position X</option>
              <option value="y">Position Y</option>
              <option value="rotation">Rotation</option>
              <option value="blur">Blur</option>
            </select>
          ) : (
            <div className="flex items-center gap-1">
              {(['constant', 'montage', 'hero-moment', 'bullet-time', 'jump-cut'] as SpeedRampPreset[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={!selectedClip}
                  onClick={() =>
                    selectedClip &&
                    dispatch({
                      type: 'UPDATE_CLIP',
                      clipId: selectedClip.id,
                      patch: {
                        speedRamp: r,
                        speed: r === 'hero-moment' ? 0.5 : r === 'bullet-time' ? 0.25 : r === 'montage' ? 1.5 : r === 'jump-cut' ? 2.5 : 1,
                      },
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[10px] capitalize cursor-pointer ${
                    selectedClip?.speedRamp === r
                      ? 'bg-[#38BDF8] text-[#0B0B0D] font-semibold'
                      : 'bg-[#191922] text-[#9A9AA6]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => dispatch({ type: 'TOGGLE_GRAPH_DRAWER' })}
          aria-label="Close graph editor drawer"
          className="p-1 rounded text-[#8E8E9B] hover:text-[#F4F4F6] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 flex items-center gap-4 min-h-0">
        <svg viewBox="0 0 480 100" className="flex-1 h-full bg-[#0B0B0D] rounded border border-[#232329]">
          <line x1="16" y1="54" x2="464" y2="54" stroke="#1E1E28" strokeWidth="1" strokeDasharray="3 3" />
          <line x1="16" y1="92" x2="464" y2="92" stroke="#252532" strokeWidth="1" />
          <line x1="16" y1="16" x2="464" y2="16" stroke="#252532" strokeWidth="1" />
          <polyline
            fill="none"
            stroke={mode === 'speed' ? '#38BDF8' : '#B4FF39'}
            strokeWidth="2.2"
            points={curvePts.join(' ')}
          />
          <circle cx="16" cy="92" r="4" fill="#B4FF39" />
          <circle cx="464" cy="16" r="4" fill="#B4FF39" />
        </svg>

        {mode === 'keyframe' && (
          <div className="w-44 shrink-0 space-y-2">
            <div className="space-y-0.5">
              <div className="flex justify-between text-[10px] font-mono text-[#9A9AA6]">
                <span>Ease In Tension</span>
                <span>{Math.round(ctrl1Y * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={ctrl1Y}
                onChange={(e) => setCtrl1Y(Number(e.target.value))}
                className="w-full nle-slider"
              />
            </div>
            <div className="space-y-0.5">
              <div className="flex justify-between text-[10px] font-mono text-[#9A9AA6]">
                <span>Ease Out Tension</span>
                <span>{Math.round(ctrl2Y * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={ctrl2Y}
                onChange={(e) => setCtrl2Y(Number(e.target.value))}
                className="w-full nle-slider"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
