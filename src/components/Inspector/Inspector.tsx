import React, { useState } from 'react';
import { Diamond, RotateCcw, Snowflake, ArrowLeftRight, Sparkles } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import {
  createDefaultColorGrade,
  createDefaultEffects,
  createDefaultTransform,
  evaluateEasing,
  getClipPropertyValue,
} from '../../utils/editorMath';
import type {
  AnimatableProperty,
  BlendModeType,
  DynamicsPreset,
  EasingType,
  ExpressionPreset,
  MaskShapeType,
  SpeedRampPreset,
  TextAnimationType,
} from '../../types/editor';

const EASING_OPTIONS: { id: EasingType; label: string }[] = [
  { id: 'linear', label: 'Linear' },
  { id: 'ease-in', label: 'Ease In' },
  { id: 'ease-out', label: 'Ease Out' },
  { id: 'ease-in-out', label: 'Ease In-Out' },
];

const EXPRESSION_OPTIONS: { id: ExpressionPreset; label: string }[] = [
  { id: 'none', label: 'None (Manual)' },
  { id: 'wiggle', label: 'Wiggle (Handheld)' },
  { id: 'pulse', label: 'Pulse / Breathe' },
  { id: 'loop-out', label: 'Loop Out' },
  { id: 'bounce', label: 'Bounce Spring' },
  { id: 'beat-sync', label: 'Beat Sync (118 BPM)' },
];

const BLEND_MODES: { id: BlendModeType; label: string }[] = [
  { id: 'source-over', label: 'Normal' },
  { id: 'multiply', label: 'Multiply' },
  { id: 'screen', label: 'Screen' },
  { id: 'overlay', label: 'Overlay' },
  { id: 'soft-light', label: 'Soft Light' },
  { id: 'hard-light', label: 'Hard Light' },
  { id: 'lighter', label: 'Add (Linear Dodge)' },
  { id: 'darken', label: 'Darken' },
  { id: 'lighten', label: 'Lighten' },
];

const FONT_FAMILIES = [
  'Plus Jakarta Sans',
  'Cairo',
  'Tajawal',
  'IBM Plex Sans Arabic',
  'Montserrat',
  'Bebas Neue',
  'JetBrains Mono',
];

const SPEED_RAMPS: { id: SpeedRampPreset; label: string; speed: number }[] = [
  { id: 'constant', label: 'Constant', speed: 1 },
  { id: 'montage', label: 'Montage', speed: 1.5 },
  { id: 'hero-moment', label: 'Hero Slow', speed: 0.5 },
  { id: 'bullet-time', label: 'Bullet Time', speed: 0.25 },
  { id: 'jump-cut', label: 'Timelapse', speed: 3 },
];

const MiniCurveGraph: React.FC<{ easing: EasingType }> = ({ easing }) => {
  const pts: string[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const x = 6 + t * 108;
    const y = 44 - evaluateEasing(t, easing) * 36;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return (
    <svg viewBox="0 0 120 50" className="w-full h-12 bg-[#0B0B0D] rounded border border-[#232329]">
      <line x1="6" y1="44" x2="114" y2="44" stroke="#232329" strokeWidth="1" />
      <line x1="6" y1="8" x2="114" y2="8" stroke="#232329" strokeWidth="1" strokeDasharray="2 2" />
      <polyline fill="none" stroke="#B4FF39" strokeWidth="2" points={pts.join(' ')} />
      <circle cx="6" cy="44" r="3" fill="#B4FF39" />
      <circle cx="114" cy="8" r="3" fill="#B4FF39" />
    </svg>
  );
};

export const Inspector: React.FC = () => {
  const { state, dispatch, selectedClip } = useEditor();
  const [selectedEasingProp, setSelectedEasingProp] = useState<AnimatableProperty>('scale');
  const [activeEasing, setActiveEasing] = useState<EasingType>('ease-in-out');
  const isAr = state.language === 'ar';

  const tabs: { id: typeof state.inspectorTab; label: string }[] = [
    { id: 'transform', label: isAr ? 'تحويل' : 'Transform' },
    { id: 'color', label: isAr ? 'ألوان' : 'Color' },
    { id: 'effects', label: isAr ? 'مؤثرات' : 'Effects' },
    { id: 'speed', label: isAr ? 'سرعة' : 'Speed' },
    { id: 'audio', label: isAr ? 'صوت' : 'Audio' },
  ];
  if (selectedClip?.type === 'text') {
    tabs.unshift({ id: 'text', label: isAr ? 'نص' : 'Text' });
  }

  if (!selectedClip) {
    return (
      <aside
        aria-label="Property Inspector"
        className="w-[310px] shrink-0 bg-[#121216] border-l border-[#232329] flex flex-col items-center justify-center p-6 text-center select-none"
      >
        <p className="text-[13px] font-medium text-[#D4D4DC]">
          {isAr ? 'لم يتم تحديد مقطع' : 'No Clip Selected'}
        </p>
        <p className="text-[11.5px] text-[#7C7C8A] mt-1">
          {isAr
            ? 'اختر أي مقطع على التايم لاين لتعديل الحركة، 3D، الأقنعة، الألوان، أو الصوت.'
            : 'Click any clip on the timeline to inspect transforms, 3D perspective, masks, expressions, color, or audio.'}
        </p>
      </aside>
    );
  }

  const localTime = Math.max(0, Math.min(selectedClip.duration, state.currentTime - selectedClip.startTime));

  const renderKeyframeRow = (
    label: string,
    prop: AnimatableProperty,
    min: number,
    max: number,
    step: number,
    unit: string,
    onDirectChange: (val: number) => void
  ) => {
    const val = getClipPropertyValue(selectedClip, prop, localTime);
    const list = selectedClip.keyframes[prop] || [];
    const hasAtPlayhead = list.some((k) => Math.abs(k.time - localTime) < 0.08);
    const hasAny = list.length > 0;
    const expr = selectedClip.expressions?.[prop] || 'none';

    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-1.5 text-[11.5px]">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => {
                setSelectedEasingProp(prop);
                dispatch({
                  type: 'TOGGLE_KEYFRAME',
                  clipId: selectedClip.id,
                  prop,
                  value: Number(val.toFixed(2)),
                  easing: activeEasing,
                });
              }}
              aria-label={`Toggle keyframe for ${label}`}
              title={hasAtPlayhead ? 'Remove keyframe at playhead' : 'Add keyframe at playhead'}
              className={`p-0.5 rounded cursor-pointer transition-colors ${
                hasAtPlayhead
                  ? 'text-[#B4FF39]'
                  : hasAny
                    ? 'text-[#F59E0B]'
                    : 'text-[#6F6F7D] hover:text-[#D4D4DC]'
              }`}
            >
              <Diamond className={`w-3 h-3 ${hasAtPlayhead || hasAny ? 'fill-current' : ''}`} />
            </button>
            <span className="text-[#D4D4DC] truncate">{label}</span>
            {expr !== 'none' && (
              <span className="px-1 rounded bg-[#B4FF39]/15 text-[#B4FF39] font-mono text-[9px]">
                {expr}
              </span>
            )}
          </div>
          <span dir="ltr" className="font-mono tabular-nums text-[11px] text-[#9A9AA6] shrink-0">
            {step < 1 ? val.toFixed(2) : Math.round(val)}
            {unit}
          </span>
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={val}
          aria-label={label}
          onChange={(e) => {
            const next = Number(e.target.value);
            onDirectChange(next);
            if (hasAny) {
              const nearIdx = list.findIndex((k) => Math.abs(k.time - localTime) < 0.08);
              const nextList =
                nearIdx >= 0
                  ? list.map((k, idx) => (idx === nearIdx ? { ...k, value: next } : k))
                  : [
                      ...list,
                      { id: `kf-${Date.now()}`, time: Number(localTime.toFixed(3)), value: next, easing: activeEasing },
                    ].sort((a, b) => a.time - b.time);
              dispatch({
                type: 'UPDATE_CLIP',
                clipId: selectedClip.id,
                patch: { keyframes: { ...selectedClip.keyframes, [prop]: nextList } },
              });
            }
          }}
          className="w-full nle-slider"
        />
      </div>
    );
  };

  return (
    <aside
      aria-label="Property Inspector"
      className="w-[310px] shrink-0 bg-[#121216] border-l border-[#232329] flex flex-col min-h-0 select-none"
    >
      {/* Selected Clip Title */}
      <div className="px-3 py-2 border-b border-[#232329] flex items-center justify-between gap-2 bg-[#0F0F13]">
        <div className="min-w-0">
          <div className="text-[12px] font-semibold text-[#F4F4F6] truncate">{selectedClip.name}</div>
          <div dir="ltr" className="text-[10.5px] font-mono tabular-nums text-[#7C7C8A]">
            In {selectedClip.startTime.toFixed(2)}s · Dur {selectedClip.duration.toFixed(2)}s
          </div>
        </div>
        <span className="text-[10px] font-mono uppercase text-[#B4FF39] shrink-0">{selectedClip.type}</span>
      </div>

      {/* Inspector Tabs */}
      <div className="flex items-center border-b border-[#232329] bg-[#14141A] px-1 overflow-x-auto">
        {tabs.map((t) => {
          const active = state.inspectorTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => dispatch({ type: 'SET_INSPECTOR_TAB', tab: t.id })}
              className={`px-2.5 py-2 text-[11px] font-medium whitespace-nowrap cursor-pointer border-b-2 transition-colors ${
                active
                  ? 'border-[#B4FF39] text-[#F4F4F6]'
                  : 'border-transparent text-[#8E8E9B] hover:text-[#D4D4DC]'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Inspector Controls */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4 min-h-0">
        {state.inspectorTab === 'text' && selectedClip.text && (
          <div className="space-y-3">
            <div>
              <label htmlFor="text-content-edit" className="block text-[11px] text-[#9A9AA6] mb-1">
                {isAr ? 'نص العنوان / الترجمة (يدعم العربية RTL)' : 'Caption / Title Content (RTL BiDi Ready)'}
              </label>
              <textarea
                id="text-content-edit"
                dir="auto"
                rows={2}
                value={selectedClip.text.content}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP_TEXT',
                    clipId: selectedClip.id,
                    patch: { content: e.target.value },
                  })
                }
                className="w-full p-2 rounded bg-[#0B0B0D] border border-[#232329] text-[12px] text-[#F4F4F6] focus:outline-none focus:border-[#B4FF39]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#9A9AA6] mb-1">Font Family</label>
                <select
                  value={selectedClip.text.fontFamily}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP_TEXT',
                      clipId: selectedClip.id,
                      patch: { fontFamily: e.target.value },
                    })
                  }
                  className="w-full bg-[#19191F] border border-[#2A2A34] rounded px-1.5 py-1 text-[11px] text-[#F4F4F6]"
                >
                  {FONT_FAMILIES.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#9A9AA6] mb-1">Animation</label>
                <select
                  value={selectedClip.text.animation}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP_TEXT',
                      clipId: selectedClip.id,
                      patch: { animation: e.target.value as TextAnimationType },
                    })
                  }
                  className="w-full bg-[#19191F] border border-[#2A2A34] rounded px-1.5 py-1 text-[11px] text-[#F4F4F6]"
                >
                  <option value="none">None</option>
                  <option value="fade-up">Fade Up</option>
                  <option value="slide-in">Slide In</option>
                  <option value="typewriter">Typewriter</option>
                  <option value="kinetic-pop">Kinetic Pop</option>
                  <option value="word-highlight">Word Highlight</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#9A9AA6] mb-1">Text Color</label>
                <input
                  type="color"
                  value={selectedClip.text.color}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP_TEXT',
                      clipId: selectedClip.id,
                      patch: { color: e.target.value },
                    })
                  }
                  className="w-full h-7 rounded bg-[#19191F] border border-[#2A2A34] cursor-pointer"
                />
              </div>
              <div>
                <label className="flex items-center justify-between text-[11px] text-[#9A9AA6] mb-1">
                  <span>Gradient Fill</span>
                  <input
                    type="checkbox"
                    checked={Boolean(selectedClip.text.gradientEnabled)}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_TEXT',
                        clipId: selectedClip.id,
                        patch: {
                          gradientEnabled: e.target.checked,
                          gradientEndColor: selectedClip.text?.gradientEndColor || '#B4FF39',
                        },
                      })
                    }
                    className="accent-[#B4FF39]"
                  />
                </label>
                <input
                  type="color"
                  disabled={!selectedClip.text.gradientEnabled}
                  value={selectedClip.text.gradientEndColor || '#B4FF39'}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP_TEXT',
                      clipId: selectedClip.id,
                      patch: { gradientEndColor: e.target.value },
                    })
                  }
                  className="w-full h-7 rounded bg-[#19191F] border border-[#2A2A34] cursor-pointer disabled:opacity-35"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#D4D4DC]">Font Size</span>
                <span className="font-mono text-[#9A9AA6]">{selectedClip.text.fontSize}px</span>
              </div>
              <input
                type="range"
                min={14}
                max={120}
                value={selectedClip.text.fontSize}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP_TEXT',
                    clipId: selectedClip.id,
                    patch: { fontSize: Number(e.target.value) },
                  })
                }
                className="w-full nle-slider"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <div className="flex justify-between text-[10.5px]">
                  <span className="text-[#9A9AA6]">Stroke</span>
                  <span className="font-mono text-[#D4D4DC]">{selectedClip.text.strokeWidth}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={10}
                  value={selectedClip.text.strokeWidth}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP_TEXT',
                      clipId: selectedClip.id,
                      patch: { strokeWidth: Number(e.target.value) },
                    })
                  }
                  className="w-full nle-slider"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[10.5px]">
                  <span className="text-[#9A9AA6]">Box Radius</span>
                  <span className="font-mono text-[#D4D4DC]">{selectedClip.text.boxRadius ?? 6}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={28}
                  value={selectedClip.text.boxRadius ?? 6}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP_TEXT',
                      clipId: selectedClip.id,
                      patch: { boxRadius: Number(e.target.value) },
                    })
                  }
                  className="w-full nle-slider"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#D4D4DC]">Background Box Opacity</span>
                <span className="font-mono text-[#9A9AA6]">{selectedClip.text.backgroundOpacity}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={selectedClip.text.backgroundOpacity}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP_TEXT',
                    clipId: selectedClip.id,
                    patch: { backgroundOpacity: Number(e.target.value) },
                  })
                }
                className="w-full nle-slider"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px]">
                <span className="text-[#D4D4DC]">Letter Spacing (Latin)</span>
                <span className="font-mono text-[#9A9AA6]">{selectedClip.text.letterSpacing}px</span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                value={selectedClip.text.letterSpacing}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP_TEXT',
                    clipId: selectedClip.id,
                    patch: { letterSpacing: Number(e.target.value) },
                  })
                }
                className="w-full nle-slider"
              />
            </div>
          </div>
        )}

        {state.inspectorTab === 'transform' && (
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-[#F4F4F6]">
                {isAr ? 'الحركة والكي فريمز' : 'Motion & Keyframes'}
              </span>
              <button
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'UPDATE_CLIP',
                    clipId: selectedClip.id,
                    patch: { transform: createDefaultTransform() },
                    recordHistory: true,
                  })
                }
                className="inline-flex items-center gap-1 text-[11px] text-[#8E8E9B] hover:text-[#B4FF39] cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>

            {renderKeyframeRow('Position X', 'x', -640, 640, 1, 'px', (v) =>
              dispatch({
                type: 'UPDATE_CLIP',
                clipId: selectedClip.id,
                patch: { transform: { ...selectedClip.transform, x: v } },
              })
            )}
            {renderKeyframeRow('Position Y', 'y', -400, 400, 1, 'px', (v) =>
              dispatch({
                type: 'UPDATE_CLIP',
                clipId: selectedClip.id,
                patch: { transform: { ...selectedClip.transform, y: v } },
              })
            )}
            {renderKeyframeRow('Scale', 'scale', 0.1, 3, 0.02, 'x', (v) =>
              dispatch({
                type: 'UPDATE_CLIP',
                clipId: selectedClip.id,
                patch: { transform: { ...selectedClip.transform, scale: v } },
              })
            )}
            {renderKeyframeRow('Rotation', 'rotation', -180, 180, 1, '°', (v) =>
              dispatch({
                type: 'UPDATE_CLIP',
                clipId: selectedClip.id,
                patch: { transform: { ...selectedClip.transform, rotation: v } },
              })
            )}
            {renderKeyframeRow('Opacity', 'opacity', 0, 100, 1, '%', (v) =>
              dispatch({
                type: 'UPDATE_CLIP',
                clipId: selectedClip.id,
                patch: { transform: { ...selectedClip.transform, opacity: v } },
              })
            )}

            {/* 3D Perspective Transform & Bokeh DOF */}
            <div className="pt-3 border-t border-[#232329] space-y-2">
              <span className="text-[11.5px] font-semibold text-[#F4F4F6]">
                {isAr ? 'تحويل ثلاثي الأبعاد وعمق الميدان (3D / DOF)' : '3D Perspective & Depth of Field'}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: 'Persp X', key: 'perspectiveX' as const, min: -45, max: 45, unit: '°' },
                  { label: 'Persp Y', key: 'perspectiveY' as const, min: -45, max: 45, unit: '°' },
                  { label: 'Tilt Skew', key: 'tilt' as const, min: -45, max: 45, unit: '°' },
                  { label: 'Bokeh DOF', key: 'bokehBlur' as const, min: 0, max: 24, unit: 'px' },
                ].map((item) => (
                  <div key={item.key} className="space-y-1">
                    <div className="flex justify-between text-[10.5px]">
                      <span className="text-[#9A9AA6]">{item.label}</span>
                      <span className="font-mono text-[#D4D4DC]">
                        {selectedClip.transform[item.key] ?? 0}
                        {item.unit}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={item.min}
                      max={item.max}
                      value={selectedClip.transform[item.key] ?? 0}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP',
                          clipId: selectedClip.id,
                          patch: {
                            transform: {
                              ...selectedClip.transform,
                              [item.key]: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Keyframe Easing & Procedural Expressions */}
            <div className="pt-3 border-t border-[#232329] space-y-2">
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="font-semibold text-[#F4F4F6] inline-flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-[#B4FF39]" />
                  Curve & Expression
                </span>
                <select
                  value={selectedEasingProp}
                  onChange={(e) => setSelectedEasingProp(e.target.value as AnimatableProperty)}
                  className="bg-[#181820] border border-[#282834] rounded px-1.5 py-0.5 text-[10px] font-mono text-[#B4FF39]"
                >
                  <option value="scale">scale</option>
                  <option value="x">x</option>
                  <option value="y">y</option>
                  <option value="rotation">rotation</option>
                  <option value="opacity">opacity</option>
                </select>
              </div>
              <MiniCurveGraph easing={activeEasing} />
              <div className="grid grid-cols-2 gap-1.5">
                {EASING_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setActiveEasing(opt.id);
                      dispatch({
                        type: 'SET_KEYFRAME_EASING',
                        clipId: selectedClip.id,
                        prop: selectedEasingProp,
                        easing: opt.id,
                      });
                    }}
                    className={`py-1 px-2 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                      activeEasing === opt.id
                        ? 'bg-[#B4FF39] text-[#0B0B0D]'
                        : 'bg-[#1B1B22] text-[#9A9AA6] hover:text-[#F4F4F6]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="space-y-1">
                <label className="block text-[10.5px] text-[#9A9AA6]">
                  AE-Style Expression ({selectedEasingProp})
                </label>
                <select
                  value={selectedClip.expressions?.[selectedEasingProp] || 'none'}
                  onChange={(e) =>
                    dispatch({
                      type: 'SET_CLIP_EXPRESSION',
                      clipId: selectedClip.id,
                      prop: selectedEasingProp,
                      expression: e.target.value as ExpressionPreset,
                    })
                  }
                  className="w-full bg-[#19191F] border border-[#2A2A34] rounded px-2 py-1 text-[11px] text-[#F4F4F6]"
                >
                  {EXPRESSION_OPTIONS.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Blend Mode & Complete Shape Mask */}
            <div className="pt-3 border-t border-[#232329] space-y-2.5">
              <div>
                <label htmlFor="blend-mode-select" className="block text-[11px] text-[#9A9AA6] mb-1">
                  Composite Blend Mode
                </label>
                <select
                  id="blend-mode-select"
                  value={selectedClip.transform.blendMode}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP',
                      clipId: selectedClip.id,
                      patch: {
                        transform: {
                          ...selectedClip.transform,
                          blendMode: e.target.value as BlendModeType,
                        },
                      },
                    })
                  }
                  className="w-full bg-[#19191F] border border-[#2A2A34] rounded px-2 py-1.5 text-[11.5px] text-[#F4F4F6]"
                >
                  {BLEND_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#9A9AA6]">Shape Mask</span>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'UPDATE_CLIP',
                        clipId: selectedClip.id,
                        patch: {
                          transform: {
                            ...selectedClip.transform,
                            mask: {
                              ...selectedClip.transform.mask,
                              invert: !selectedClip.transform.mask.invert,
                            },
                          },
                        },
                      })
                    }
                    className={`px-2 py-0.5 rounded text-[10.5px] cursor-pointer ${
                      selectedClip.transform.mask.invert
                        ? 'bg-[#B4FF39]/20 text-[#B4FF39]'
                        : 'bg-[#1D1D25] text-[#8E8E9B]'
                    }`}
                  >
                    Invert
                  </button>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {(
                    [
                      { id: 'none', label: 'Off' },
                      { id: 'rectangle', label: 'Rect' },
                      { id: 'circle', label: 'Circle' },
                      { id: 'ellipse', label: 'Oval' },
                      { id: 'split-linear', label: 'Split' },
                    ] as { id: MaskShapeType; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: 'UPDATE_CLIP',
                          clipId: selectedClip.id,
                          patch: {
                            transform: {
                              ...selectedClip.transform,
                              mask: { ...selectedClip.transform.mask, shape: m.id },
                            },
                          },
                        })
                      }
                      className={`py-1 rounded text-[10px] cursor-pointer ${
                        selectedClip.transform.mask.shape === m.id
                          ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                          : 'bg-[#1B1B22] text-[#9A9AA6] hover:text-[#F4F4F6]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {selectedClip.transform.mask.shape !== 'none' && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {[
                      { label: 'Pos X', key: 'offsetX' as const, min: -50, max: 50, unit: '%' },
                      { label: 'Pos Y', key: 'offsetY' as const, min: -50, max: 50, unit: '%' },
                      { label: 'Width', key: 'sizeX' as const, min: 10, max: 100, unit: '%' },
                      { label: 'Height', key: 'sizeY' as const, min: 10, max: 100, unit: '%' },
                      { label: 'Feather', key: 'feather' as const, min: 0, max: 60, unit: 'px' },
                      { label: 'Radius', key: 'cornerRadius' as const, min: 0, max: 80, unit: 'px' },
                    ].map((mk) => (
                      <div key={mk.key} className="space-y-0.5">
                        <div className="flex justify-between text-[10px]">
                          <span className="text-[#9A9AA6]">{mk.label}</span>
                          <span className="font-mono text-[#D4D4DC]">
                            {selectedClip.transform.mask[mk.key]}
                            {mk.unit}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={mk.min}
                          max={mk.max}
                          value={selectedClip.transform.mask[mk.key]}
                          onChange={(e) =>
                            dispatch({
                              type: 'UPDATE_CLIP',
                              clipId: selectedClip.id,
                              patch: {
                                transform: {
                                  ...selectedClip.transform,
                                  mask: { ...selectedClip.transform.mask, [mk.key]: Number(e.target.value) },
                                },
                              },
                            })
                          }
                          className="w-full nle-slider"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {state.inspectorTab === 'color' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-[#F4F4F6]">Quick Color Grade</span>
              <button
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'UPDATE_CLIP_COLOR',
                    clipId: selectedClip.id,
                    patch: createDefaultColorGrade(),
                  })
                }
                className="text-[11px] text-[#8E8E9B] hover:text-[#B4FF39] cursor-pointer"
              >
                Reset
              </button>
            </div>
            {renderKeyframeRow('Exposure', 'exposure', -100, 100, 1, '', (v) =>
              dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: selectedClip.id, patch: { exposure: v } })
            )}
            {renderKeyframeRow('Contrast', 'contrast', -100, 100, 1, '', (v) =>
              dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: selectedClip.id, patch: { contrast: v } })
            )}
            {renderKeyframeRow('Saturation', 'saturation', -100, 100, 1, '', (v) =>
              dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: selectedClip.id, patch: { saturation: v } })
            )}

            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_WORKSPACE', workspace: 'color' })}
              className="w-full py-2 px-3 rounded bg-[#1E1E28] hover:bg-[#282836] border border-[#2D2D3B] text-[11.5px] font-medium text-[#B4FF39] cursor-pointer transition-colors"
            >
              Open Full Color Wheels, Curves & Nodes
            </button>
          </div>
        )}

        {state.inspectorTab === 'effects' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-[#F4F4F6]">Visual Effects</span>
              <button
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'UPDATE_CLIP_EFFECTS',
                    clipId: selectedClip.id,
                    patch: createDefaultEffects(),
                  })
                }
                className="text-[11px] text-[#8E8E9B] hover:text-[#B4FF39] cursor-pointer"
              >
                Reset
              </button>
            </div>

            {renderKeyframeRow('Gaussian Blur', 'blur', 0, 24, 0.5, 'px', (v) =>
              dispatch({ type: 'UPDATE_CLIP_EFFECTS', clipId: selectedClip.id, patch: { blur: v } })
            )}

            {[
              { label: 'Chromatic Aberration', key: 'chromaticAberration' as const, max: 20 },
              { label: 'Film Grain', key: 'filmGrain' as const, max: 100 },
              { label: 'VHS / Retro', key: 'vhsRetro' as const, max: 100 },
              { label: 'Glow / Halation', key: 'glow' as const, max: 100 },
              { label: 'Camera Shake', key: 'cameraShake' as const, max: 100 },
              { label: 'Lens Flare', key: 'lensFlare' as const, max: 100 },
            ].map((fx) => (
              <div key={fx.key} className="space-y-1">
                <div className="flex justify-between text-[11.5px]">
                  <span className="text-[#D4D4DC]">{fx.label}</span>
                  <span className="font-mono text-[#9A9AA6]">{selectedClip.effects[fx.key]}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={fx.max}
                  value={selectedClip.effects[fx.key]}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: selectedClip.id,
                      patch: { [fx.key]: Number(e.target.value) },
                    })
                  }
                  className="w-full nle-slider"
                />
              </div>
            ))}

            <div className="pt-2.5 border-t border-[#232329] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[#F4F4F6]">Chroma Key</span>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: selectedClip.id,
                      patch: { chromaKeyEnabled: !selectedClip.effects.chromaKeyEnabled },
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[10.5px] font-medium cursor-pointer ${
                    selectedClip.effects.chromaKeyEnabled
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#1D1D26] text-[#9A9AA6]'
                  }`}
                >
                  {selectedClip.effects.chromaKeyEnabled ? 'Active' : 'Off'}
                </button>
              </div>
              {selectedClip.effects.chromaKeyEnabled && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#9A9AA6]">Key Color</span>
                    <input
                      type="color"
                      value={selectedClip.effects.chromaKeyColor}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP_EFFECTS',
                          clipId: selectedClip.id,
                          patch: { chromaKeyColor: e.target.value },
                        })
                      }
                      className="w-10 h-6 rounded bg-[#0B0B0D] border border-[#2A2A34] cursor-pointer"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#9A9AA6]">Tolerance</span>
                      <span className="font-mono text-[#D4D4DC]">{selectedClip.effects.chromaKeyTolerance}%</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      value={selectedClip.effects.chromaKeyTolerance}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP_EFFECTS',
                          clipId: selectedClip.id,
                          patch: { chromaKeyTolerance: Number(e.target.value) },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {state.inspectorTab === 'speed' && (
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[#D4D4DC]">Playback Speed</span>
                <span className="font-mono tabular-nums text-[#B4FF39]">{selectedClip.speed.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={10}
                step={0.05}
                value={selectedClip.speed}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP',
                    clipId: selectedClip.id,
                    patch: { speed: Number(e.target.value) },
                  })
                }
                className="w-full nle-slider"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] text-[#9A9AA6]">Speed Ramping Presets</span>
              <div className="grid grid-cols-2 gap-1.5">
                {SPEED_RAMPS.map((ramp) => (
                  <button
                    key={ramp.id}
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'UPDATE_CLIP',
                        clipId: selectedClip.id,
                        patch: { speedRamp: ramp.id, speed: ramp.speed },
                        recordHistory: true,
                      })
                    }
                    className={`py-1.5 px-2 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                      selectedClip.speedRamp === ramp.id
                        ? 'bg-[#B4FF39] text-[#0B0B0D]'
                        : 'bg-[#1B1B22] text-[#D4D4DC] hover:bg-[#252530]'
                    }`}
                  >
                    {ramp.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#232329]">
              <button
                type="button"
                onClick={() =>
                  dispatch({
                    type: 'UPDATE_CLIP',
                    clipId: selectedClip.id,
                    patch: { reversed: !selectedClip.reversed },
                    recordHistory: true,
                  })
                }
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded text-[11.5px] font-medium cursor-pointer transition-colors ${
                  selectedClip.reversed
                    ? 'bg-[#B4FF39] text-[#0B0B0D]'
                    : 'bg-[#1D1D25] text-[#D4D4DC] hover:bg-[#272733]'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Reverse
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: 'FREEZE_FRAME', clipId: selectedClip.id })}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded text-[11.5px] font-medium cursor-pointer transition-colors ${
                  selectedClip.frozenFrameTime !== null
                    ? 'bg-[#38BDF8] text-[#0B0B0D]'
                    : 'bg-[#1D1D25] text-[#D4D4DC] hover:bg-[#272733]'
                }`}
              >
                <Snowflake className="w-3.5 h-3.5" />
                Freeze Frame
              </button>
            </div>

            <label className="flex items-center justify-between pt-2 text-[11.5px] text-[#D4D4DC] cursor-pointer">
              <span>Optical Flow Slow-Mo Blending</span>
              <input
                type="checkbox"
                checked={selectedClip.opticalFlow}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP',
                    clipId: selectedClip.id,
                    patch: { opticalFlow: e.target.checked },
                  })
                }
                className="accent-[#B4FF39]"
              />
            </label>
          </div>
        )}

        {state.inspectorTab === 'audio' && (
          <div className="space-y-3">
            {renderKeyframeRow('Volume', 'volume', -48, 12, 0.5, ' dB', (v) =>
              dispatch({
                type: 'UPDATE_CLIP',
                clipId: selectedClip.id,
                patch: { audio: { ...selectedClip.audio, volumeDb: v } },
              })
            )}

            <div className="space-y-1">
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[#D4D4DC]">Stereo Pan</span>
                <span className="font-mono text-[#9A9AA6]">
                  {selectedClip.audio.pan === 0
                    ? 'Center'
                    : selectedClip.audio.pan < 0
                      ? `L ${Math.abs(Math.round(selectedClip.audio.pan * 100))}%`
                      : `R ${Math.round(selectedClip.audio.pan * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={selectedClip.audio.pan}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP',
                    clipId: selectedClip.id,
                    patch: { audio: { ...selectedClip.audio, pan: Number(e.target.value) } },
                  })
                }
                className="w-full nle-slider"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <span className="text-[11px] text-[#9A9AA6]">Fade In ({selectedClip.audio.fadeIn}s)</span>
                <input
                  type="range"
                  min={0}
                  max={4}
                  step={0.1}
                  value={selectedClip.audio.fadeIn}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP',
                      clipId: selectedClip.id,
                      patch: { audio: { ...selectedClip.audio, fadeIn: Number(e.target.value) } },
                    })
                  }
                  className="w-full nle-slider"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-[#9A9AA6]">Fade Out ({selectedClip.audio.fadeOut}s)</span>
                <input
                  type="range"
                  min={0}
                  max={4}
                  step={0.1}
                  value={selectedClip.audio.fadeOut}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP',
                      clipId: selectedClip.id,
                      patch: { audio: { ...selectedClip.audio, fadeOut: Number(e.target.value) } },
                    })
                  }
                  className="w-full nle-slider"
                />
              </div>
            </div>

            {/* 3-Band EQ */}
            <div className="pt-2 border-t border-[#232329] space-y-1.5">
              <span className="text-[11px] font-semibold text-[#F4F4F6]">3-Band Equalizer (EQ)</span>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'Low', key: 'eqBass' as const },
                  { label: 'Mid', key: 'eqMid' as const },
                  { label: 'High', key: 'eqTreble' as const },
                ].map((eq) => (
                  <div key={eq.key} className="space-y-0.5">
                    <div className="flex justify-between text-[10px]">
                      <span className="text-[#9A9AA6]">{eq.label}</span>
                      <span className="font-mono text-[#D4D4DC]">{selectedClip.audio[eq.key]}dB</span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      value={selectedClip.audio[eq.key]}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP',
                          clipId: selectedClip.id,
                          patch: { audio: { ...selectedClip.audio, [eq.key]: Number(e.target.value) } },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Audio Role & Auto-Ducking */}
            <div className="pt-2 border-t border-[#232329] space-y-2">
              <div className="grid grid-cols-3 gap-1">
                {(['dialogue', 'music', 'sfx'] as const).map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'UPDATE_CLIP',
                        clipId: selectedClip.id,
                        patch: { audio: { ...selectedClip.audio, audioRole: role } },
                      })
                    }
                    className={`py-1 rounded text-[10.5px] capitalize cursor-pointer ${
                      selectedClip.audio.audioRole === role
                        ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                        : 'bg-[#1B1B22] text-[#9A9AA6]'
                    }`}
                  >
                    {role}
                  </button>
                ))}
              </div>
              <label className="flex items-center justify-between text-[11px] text-[#D4D4DC] cursor-pointer">
                <span>Auto-Ducking (duck under Dialogue)</span>
                <input
                  type="checkbox"
                  checked={selectedClip.audio.autoDucking}
                  onChange={(e) =>
                    dispatch({
                      type: 'UPDATE_CLIP',
                      clipId: selectedClip.id,
                      patch: { audio: { ...selectedClip.audio, autoDucking: e.target.checked } },
                    })
                  }
                  className="accent-[#B4FF39]"
                />
              </label>
              <label className="block text-[11px] text-[#9A9AA6]">Dynamics / Compressor</label>
              <select
                value={selectedClip.audio.dynamicsPreset}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP',
                    clipId: selectedClip.id,
                    patch: {
                      audio: { ...selectedClip.audio, dynamicsPreset: e.target.value as DynamicsPreset },
                    },
                  })
                }
                className="w-full bg-[#19191F] border border-[#2A2A34] rounded px-2 py-1.5 text-[11.5px] text-[#F4F4F6]"
              >
                <option value="off">Bypass</option>
                <option value="podcast">Podcast Voice Clarity</option>
                <option value="cinema-punch">Cinema Punch</option>
                <option value="noise-gate">Noise Gate (-32dB)</option>
                <option value="normalize">Loudness Normalize (-14 LUFS)</option>
                <option value="limiter">Broadcast Limiter</option>
              </select>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
