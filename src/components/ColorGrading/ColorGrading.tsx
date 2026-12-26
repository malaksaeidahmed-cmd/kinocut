import React, { useEffect, useRef, useState } from 'react';
import { Camera, Columns2, Grid2x2, RotateCcw, Sparkles, Trash2, Upload } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { createDefaultColorGrade, parseCubeLutText } from '../../utils/editorMath';
import { computeColorMatchPatch, sampleCanvasAverageRgb } from '../../utils/audioAnalysis';
import { renderScopeCanvas } from '../../utils/renderEngine';
import { NodeGraph } from '../NodeGraph';
import { InteractiveCurves } from './InteractiveCurves';
import type { ColorWheelValue, LogTransformId, LutPresetId, ScopeViewType } from '../../types/editor';

interface ColorGradingProps {
  monitorCanvas: HTMLCanvasElement | null;
  renderTick: number;
  lastFrameMs?: number;
}

const LUT_PRESETS: { id: LutPresetId; label: string; gradient: string }[] = [
  { id: 'none', label: 'Original', gradient: 'from-neutral-700 to-neutral-900' },
  { id: 'log-rec709', label: 'Log → Rec.709', gradient: 'from-slate-500 to-zinc-800' },
  { id: 'teal-orange', label: 'Teal & Orange', gradient: 'from-cyan-700 to-orange-600' },
  { id: 'kodak-2383', label: 'Kodak 2383', gradient: 'from-amber-700 to-stone-800' },
  { id: 'noir-bw', label: 'Noir B&W', gradient: 'from-zinc-300 to-zinc-950' },
  { id: 'moody-warm', label: 'Moody Warm', gradient: 'from-orange-900 to-stone-900' },
  { id: 'cyberpunk', label: 'Cyberpunk', gradient: 'from-sky-500 to-fuchsia-700' },
];

const LOG_TRANSFORMS: { id: LogTransformId; label: string }[] = [
  { id: 'none', label: 'None (Rec.709)' },
  { id: 's-log3', label: 'Sony S-Log3' },
  { id: 'c-log', label: 'Canon C-Log' },
  { id: 'd-log', label: 'DJI D-Log' },
  { id: 'prores-log', label: 'Apple ProRes Log' },
];

const SCOPE_MODES: { id: ScopeViewType; label: string }[] = [
  { id: 'parade', label: 'Parade' },
  { id: 'histogram', label: 'Hist' },
  { id: 'waveform', label: 'Wave' },
  { id: 'vectorscope', label: 'Vector' },
];

const ColorWheel: React.FC<{
  label: string;
  value: ColorWheelValue;
  onChange: (next: ColorWheelValue) => void;
}> = ({ label, value, onChange }) => {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const r = rect.width / 2;
    let dx = (clientX - cx) / r;
    let dy = (clientY - cy) / r;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }
    onChange({ ...value, x: Number(dx.toFixed(2)), y: Number(dy.toFixed(2)) });
  };

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => updateFromPointer(e.clientX, e.clientY);
    const onUp = () => setDragging(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragging, value]);

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="flex items-center justify-between w-full px-1">
        <span className="text-[11px] font-semibold text-[#D4D4DC]">{label}</span>
        <button
          type="button"
          onClick={() => onChange({ x: 0, y: 0, luma: 0 })}
          aria-label={`Reset ${label} wheel`}
          className="text-[10px] text-[#7C7C8A] hover:text-[#B4FF39] cursor-pointer"
        >
          Reset
        </button>
      </div>
      <div
        ref={wheelRef}
        onPointerDown={(e) => {
          setDragging(true);
          updateFromPointer(e.clientX, e.clientY);
        }}
        className="relative w-[76px] h-[76px] rounded-full border border-[#2E2E3A] cursor-crosshair shrink-0"
        style={{
          background:
            'radial-gradient(circle, rgba(24,24,30,0.88) 12%, rgba(24,24,30,0.15) 68%), conic-gradient(#ef4444, #eab308, #22c55e, #06b6d4, #3b82f6, #d946ef, #ef4444)',
        }}
      >
        <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-white/30 pointer-events-none" />
        <span
          style={{
            left: `${50 + value.x * 42}%`,
            top: `${50 + value.y * 42}%`,
          }}
          className="absolute -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-[#F4F4F6] border-2 border-[#0B0B0D] shadow pointer-events-none"
        />
      </div>
      <div className="flex items-center gap-1.5 w-full px-1">
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05}
          value={value.luma}
          onChange={(e) => onChange({ ...value, luma: Number(e.target.value) })}
          aria-label={`${label} master luminance`}
          className="flex-1 nle-slider"
        />
        <span dir="ltr" className="text-[9.5px] font-mono tabular-nums text-[#7C7C8A] w-8 text-right">
          {value.luma >= 0 ? `+${value.luma.toFixed(1)}` : value.luma.toFixed(1)}
        </span>
      </div>
    </div>
  );
};

export const ColorGrading: React.FC<ColorGradingProps> = ({
  monitorCanvas,
  renderTick,
  lastFrameMs = 0,
}) => {
  const { state, dispatch, selectedClip } = useEditor();
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastScopeDrawRef = useRef(0);
  const cubeInputRef = useRef<HTMLInputElement | null>(null);
  const [subPanel, setSubPanel] = useState<'wheels' | 'sliders' | 'curves' | 'stills'>('wheels');
  const [showNodes, setShowNodes] = useState(true);
  const isAr = state.language === 'ar';

  const activeClip =
    (selectedClip && selectedClip.type !== 'audio' ? selectedClip : null) ||
    state.clips.find(
      (c) =>
        c.type !== 'audio' &&
        state.currentTime >= c.startTime &&
        state.currentTime < c.startTime + c.duration
    ) ||
    state.clips.find((c) => c.type !== 'audio') ||
    null;

  // Adaptive scope throttling: skip heavy histogram/vectorscope redraws during rapid scrubbing or >16ms frames
  useEffect(() => {
    if (!monitorCanvas || !scopeCanvasRef.current) return;
    const now = performance.now();
    const minInterval = state.isPlaying || lastFrameMs > 16 ? 140 : 45;
    const elapsed = now - lastScopeDrawRef.current;

    if (elapsed >= minInterval) {
      lastScopeDrawRef.current = now;
      renderScopeCanvas(monitorCanvas, scopeCanvasRef.current, state.scopeView);
      return;
    }

    const timer = setTimeout(() => {
      if (monitorCanvas && scopeCanvasRef.current) {
        lastScopeDrawRef.current = performance.now();
        renderScopeCanvas(monitorCanvas, scopeCanvasRef.current, state.scopeView);
      }
    }, minInterval - elapsed);
    return () => clearTimeout(timer);
  }, [monitorCanvas, state.scopeView, state.isPlaying, lastFrameMs, renderTick, state.currentTime, activeClip?.color]);

  const handleCubeUpload = async (file: File) => {
    if (!activeClip) return;
    const text = await file.text();
    const parsed = parseCubeLutText(file.name, text);
    dispatch({ type: 'APPLY_CUSTOM_LUT', clipId: activeClip.id, lut: parsed });
  };

  const handleGrabStill = () => {
    if (!monitorCanvas || !activeClip) return;
    const dataUrl = monitorCanvas.toDataURL('image/jpeg', 0.72);
    const avgRgb = sampleCanvasAverageRgb(monitorCanvas);
    dispatch({
      type: 'GRAB_STILL',
      still: {
        id: `still-${Date.now().toString(36)}`,
        label: `Still ${state.stills.length + 1} (${state.currentTime.toFixed(1)}s)`,
        time: state.currentTime,
        dataUrl,
        grade: { ...activeClip.color },
        avgRgb,
      },
    });
  };

  const handleMatchStill = (still: (typeof state.stills)[number]) => {
    if (!monitorCanvas || !activeClip) return;
    const currentAvg = sampleCanvasAverageRgb(monitorCanvas);
    const patch = computeColorMatchPatch(currentAvg, still.avgRgb);
    dispatch({
      type: 'APPLY_COLOR_MATCH',
      clipId: activeClip.id,
      patch,
      label: still.label,
    });
  };

  if (!activeClip) {
    return (
      <aside className="w-[480px] shrink-0 bg-[#121216] border-l border-[#232329] p-6 flex items-center justify-center text-[12px] text-[#8E8E9B]">
        Add a video or image clip to begin color grading.
      </aside>
    );
  }

  const grade = activeClip.color;

  return (
    <aside
      aria-label="DaVinci Color Grading Console"
      className="w-[480px] shrink-0 bg-[#121216] border-l border-[#232329] flex flex-col min-h-0 select-none"
    >
      {/* Top Color Header & Sub-tabs */}
      <div className="px-3 py-2 border-b border-[#232329] bg-[#0F0F13] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {[
            { id: 'wheels' as const, label: isAr ? 'العجلات' : 'Wheels' },
            { id: 'sliders' as const, label: isAr ? 'الأساسية' : 'Primaries' },
            { id: 'curves' as const, label: isAr ? 'منحنيات' : 'Curves' },
            { id: 'stills' as const, label: isAr ? 'اللقطات' : 'Stills' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubPanel(tab.id)}
              className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                subPanel === tab.id
                  ? 'bg-[#22222C] text-[#B4FF39]'
                  : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowNodes((s) => !s)}
            className={`px-2 py-0.5 rounded text-[10.5px] cursor-pointer ${
              showNodes ? 'bg-[#B4FF39]/15 text-[#B4FF39]' : 'bg-[#1A1A22] text-[#8E8E9B]'
            }`}
          >
            Nodes
          </button>
          <button
            type="button"
            onClick={() =>
              dispatch({
                type: 'UPDATE_CLIP_COLOR',
                clipId: activeClip.id,
                patch: createDefaultColorGrade(),
              })
            }
            className="inline-flex items-center gap-1 text-[10.5px] text-[#8E8E9B] hover:text-[#B4FF39] cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Main Scrollable Color Grading Controls */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">
        {/* Serial Node Graph */}
        {showNodes && <NodeGraph clip={activeClip} />}

        {/* Log Transform + LUTs + .cube Loader */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-[#F4F4F6]">Color Space & LUTs</span>
              <select
                aria-label="Log to Rec.709 color transform"
                value={grade.logTransform || 'none'}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_CLIP_COLOR',
                    clipId: activeClip.id,
                    patch: { logTransform: e.target.value as LogTransformId },
                  })
                }
                className="bg-[#181820] border border-[#2A2A34] rounded px-1.5 py-0.5 text-[10.5px] text-[#D4D4DC]"
              >
                {LOG_TRANSFORMS.map((lt) => (
                  <option key={lt.id} value={lt.id}>
                    {lt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <input
                ref={cubeInputRef}
                type="file"
                accept=".cube,.txt"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleCubeUpload(f);
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => cubeInputRef.current?.click()}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1D1D26] hover:bg-[#292936] text-[10.5px] text-[#D4D4DC] cursor-pointer"
              >
                <Upload className="w-3 h-3 text-[#B4FF39]" />
                .cube
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {LUT_PRESETS.map((lut) => {
              const active = grade.lut === lut.id;
              return (
                <button
                  key={lut.id}
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_CLIP_COLOR',
                      clipId: activeClip.id,
                      patch: { lut: lut.id },
                    })
                  }
                  className={`p-1 rounded border text-start cursor-pointer transition-colors ${
                    active
                      ? 'border-[#B4FF39] bg-[#1B1F16]'
                      : 'border-[#232329] bg-[#16161C] hover:border-[#3A3A47]'
                  }`}
                >
                  <div className={`h-2.5 rounded-xs bg-gradient-to-r ${lut.gradient} mb-1`} />
                  <div className="text-[10px] font-medium text-[#F4F4F6] truncate">{lut.label}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-Panel: 4 Primary Color Wheels */}
        {subPanel === 'wheels' && (
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2 border-t border-[#232329]">
            <ColorWheel
              label="Lift (Shadows)"
              value={grade.lift}
              onChange={(lift) =>
                dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: activeClip.id, patch: { lift } })
              }
            />
            <ColorWheel
              label="Gamma (Midtones)"
              value={grade.gamma}
              onChange={(gamma) =>
                dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: activeClip.id, patch: { gamma } })
              }
            />
            <ColorWheel
              label="Gain (Highlights)"
              value={grade.gain}
              onChange={(gain) =>
                dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: activeClip.id, patch: { gain } })
              }
            />
            <ColorWheel
              label="Offset"
              value={grade.offset}
              onChange={(offset) =>
                dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: activeClip.id, patch: { offset } })
              }
            />
          </div>
        )}

        {/* Sub-Panel: 12 Primary Sliders + Cinema Film Finishing */}
        {subPanel === 'sliders' && (
          <div className="space-y-3 pt-2 border-t border-[#232329]">
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {[
                { label: 'Exposure', key: 'exposure' as const, min: -100, max: 100 },
                { label: 'Contrast', key: 'contrast' as const, min: -100, max: 100 },
                { label: 'Highlights', key: 'highlights' as const, min: -100, max: 100 },
                { label: 'Shadows', key: 'shadows' as const, min: -100, max: 100 },
                { label: 'Whites', key: 'whites' as const, min: -100, max: 100 },
                { label: 'Blacks', key: 'blacks' as const, min: -100, max: 100 },
                { label: 'Temperature', key: 'temperature' as const, min: -100, max: 100 },
                { label: 'Tint', key: 'tint' as const, min: -100, max: 100 },
                { label: 'Saturation', key: 'saturation' as const, min: -100, max: 100 },
                { label: 'Vibrance', key: 'vibrance' as const, min: -100, max: 100 },
                { label: 'Sharpness', key: 'sharpness' as const, min: 0, max: 100 },
                { label: 'Vignette', key: 'vignette' as const, min: 0, max: 100 },
              ].map((s) => (
                <div key={s.key} className="space-y-0.5">
                  <div className="flex justify-between text-[10.5px]">
                    <span className="text-[#D4D4DC]">{s.label}</span>
                    <span className="font-mono tabular-nums text-[#9A9AA6]">{grade[s.key]}</span>
                  </div>
                  <input
                    type="range"
                    min={s.min}
                    max={s.max}
                    value={grade[s.key]}
                    aria-label={s.label}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_COLOR',
                        clipId: activeClip.id,
                        patch: { [s.key]: Number(e.target.value) },
                      })
                    }
                    className="w-full nle-slider"
                  />
                </div>
              ))}
            </div>

            {/* Cinema Film Emulation Finishing */}
            <div className="pt-2 border-t border-[#1F1F28] space-y-2">
              <span className="text-[11px] font-semibold text-[#B4FF39]">
                Cinema Finishing (Halation · Gate Weave · Vignette Optics)
              </span>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                {[
                  { label: 'Halation Bloom', key: 'halation' as const, min: 0, max: 100, def: 0 },
                  { label: 'Film Gate Weave', key: 'gateWeave' as const, min: 0, max: 100, def: 0 },
                  { label: 'Vignette Softness', key: 'vignetteSoftness' as const, min: 10, max: 100, def: 65 },
                  { label: 'Vignette Roundness', key: 'vignetteRoundness' as const, min: 50, max: 150, def: 100 },
                ].map((fin) => (
                  <div key={fin.key} className="space-y-0.5">
                    <div className="flex justify-between text-[10.5px]">
                      <span className="text-[#D4D4DC]">{fin.label}</span>
                      <span className="font-mono text-[#9A9AA6]">{grade[fin.key] ?? fin.def}</span>
                    </div>
                    <input
                      type="range"
                      min={fin.min}
                      max={fin.max}
                      value={grade[fin.key] ?? fin.def}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP_COLOR',
                          clipId: activeClip.id,
                          patch: { [fin.key]: Number(e.target.value) },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Sub-Panel: Interactive RGB/HSL Curves + Color Warper + HSL Qualifier */}
        {subPanel === 'curves' && (
          <div className="space-y-3 pt-2 border-t border-[#232329]">
            <InteractiveCurves
              color={grade}
              isAr={isAr}
              onChange={(patch) =>
                dispatch({ type: 'UPDATE_CLIP_COLOR', clipId: activeClip.id, patch })
              }
            />

            <div className="pt-2.5 border-t border-[#232329] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[#F4F4F6]">HSL Secondary Qualifier</span>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_CLIP_COLOR',
                      clipId: activeClip.id,
                      patch: {
                        hslQualifier: {
                          ...grade.hslQualifier,
                          enabled: !grade.hslQualifier.enabled,
                        },
                      },
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer ${
                    grade.hslQualifier.enabled
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#1D1D26] text-[#9A9AA6]'
                  }`}
                >
                  {grade.hslQualifier.enabled ? 'Enabled' : 'Off'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-[#9A9AA6]">Target Hue</span>
                    <span className="font-mono text-[#D4D4DC]">{grade.hslQualifier.targetHue}°</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={grade.hslQualifier.targetHue}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_COLOR',
                        clipId: activeClip.id,
                        patch: {
                          hslQualifier: { ...grade.hslQualifier, targetHue: Number(e.target.value) },
                        },
                      })
                    }
                    className="w-full nle-slider"
                  />
                </div>
                <div className="space-y-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-[#9A9AA6]">Sat Shift</span>
                    <span className="font-mono text-[#D4D4DC]">{grade.hslQualifier.satShift}%</span>
                  </div>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    value={grade.hslQualifier.satShift}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_COLOR',
                        clipId: activeClip.id,
                        patch: {
                          hslQualifier: { ...grade.hslQualifier, satShift: Number(e.target.value) },
                        },
                      })
                    }
                    className="w-full nle-slider"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sub-Panel: Grab Stills, 4-Way Compare & Shot Match */}
        {subPanel === 'stills' && (
          <div className="space-y-3 pt-2 border-t border-[#232329]">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleGrabStill}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded bg-[#B4FF39] hover:bg-[#c5ff66] text-[#0B0B0D] text-[11.5px] font-semibold cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                {isAr ? 'التقاط لقطة مرجعية (Grab Still)' : 'Grab Reference Still'}
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'SET_COMPARE_MODE',
                      mode: state.compareMode === 'split' ? 'off' : 'split',
                    })
                  }
                  title="Split-Screen Wipe Compare"
                  className={`p-1.5 rounded cursor-pointer ${
                    state.compareMode === 'split'
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#1B1B24] text-[#9A9AA6] hover:text-[#F4F4F6]'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'SET_COMPARE_MODE',
                      mode: state.compareMode === '4-way' ? 'off' : '4-way',
                    })
                  }
                  title="4-Way Split Comparison Grid"
                  className={`p-1.5 rounded cursor-pointer ${
                    state.compareMode === '4-way'
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#1B1B24] text-[#9A9AA6] hover:text-[#F4F4F6]'
                  }`}
                >
                  <Grid2x2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {state.stills.length === 0 ? (
              <div className="py-6 text-center text-[11.5px] text-[#7C7C8A] border border-dashed border-[#232329] rounded">
                Grab stills to compare grades in Split / 4-Way view or run Shot Color Match.
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {state.stills.map((still) => {
                  const isComparing = state.compareStillIds.includes(still.id);
                  return (
                    <div
                      key={still.id}
                      className={`rounded border overflow-hidden bg-[#16161E] ${
                        isComparing ? 'border-[#B4FF39]' : 'border-[#232329]'
                      }`}
                    >
                      <img
                        src={still.dataUrl}
                        alt={still.label}
                        className="w-full h-20 object-cover bg-[#0B0B0D]"
                      />
                      <div className="p-1.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-medium text-[#F4F4F6] truncate">
                            {still.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'DELETE_STILL', stillId: still.id })}
                            className="text-[#7C7C8A] hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              dispatch({
                                type: 'UPDATE_CLIP_COLOR',
                                clipId: activeClip.id,
                                patch: { ...still.grade },
                              })
                            }
                            className="py-0.5 rounded bg-[#22222C] hover:bg-[#B4FF39] hover:text-[#0B0B0D] text-[9.5px] text-[#D4D4DC] cursor-pointer"
                          >
                            Apply
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMatchStill(still)}
                            title="Shot Match: balance exposure & temperature to this reference still"
                            className="py-0.5 rounded bg-[#22222C] hover:bg-[#38BDF8] hover:text-[#0B0B0D] text-[9.5px] text-[#38BDF8] inline-flex items-center justify-center gap-0.5 cursor-pointer"
                          >
                            <Sparkles className="w-2.5 h-2.5" />
                            Match
                          </button>
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'TOGGLE_COMPARE_STILL', stillId: still.id })}
                            className={`py-0.5 rounded text-[9.5px] cursor-pointer ${
                              isComparing
                                ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                                : 'bg-[#22222C] text-[#9A9AA6]'
                            }`}
                          >
                            Cmp
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Live Scopes (RGB Parade / Histogram / Waveform / Vectorscope with Skin Tone line) */}
        <div className="pt-2 border-t border-[#232329] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#F4F4F6]">Live Video Scopes</span>
            <div className="flex items-center gap-1">
              {SCOPE_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => dispatch({ type: 'SET_SCOPE_VIEW', scope: m.id })}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-colors ${
                    state.scopeView === m.id
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#191920] text-[#8E8E9B] hover:text-[#F4F4F6]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <canvas
            ref={scopeCanvasRef}
            width={420}
            height={96}
            data-testid="color-scope-canvas"
            className="w-full h-[96px] rounded border border-[#232329] bg-[#0B0B0D] block"
          />
        </div>
      </div>
    </aside>
  );
};
