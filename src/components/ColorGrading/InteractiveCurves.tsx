import React, { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { ColorGrade, CurveChannelId, CurvePoint } from '../../types/editor';
import { createDefaultCurvePoints, sampleCurvePoints } from '../../utils/editorMath';

interface InteractiveCurvesProps {
  color: ColorGrade;
  onChange: (patch: Partial<ColorGrade>) => void;
  isAr?: boolean;
}

const CHANNEL_META: Array<{
  id: CurveChannelId;
  key: keyof ColorGrade['curves'];
  label: string;
  stroke: string;
  isHsl?: boolean;
}> = [
  { id: 'master', key: 'masterPts', label: 'RGB', stroke: '#F4F4F6' },
  { id: 'red', key: 'redPts', label: 'R', stroke: '#F87171' },
  { id: 'green', key: 'greenPts', label: 'G', stroke: '#4ADE80' },
  { id: 'blue', key: 'bluePts', label: 'B', stroke: '#60A5FA' },
  { id: 'hueVsSat', key: 'hueVsSatPts', label: 'Hue/Sat', stroke: '#B4FF39', isHsl: true },
  { id: 'hueVsLum', key: 'hueVsLumPts', label: 'Hue/Lum', stroke: '#38BDF8', isHsl: true },
];

export const InteractiveCurves: React.FC<InteractiveCurvesProps> = ({
  color,
  onChange,
  isAr = false,
}) => {
  const [channel, setChannel] = useState<CurveChannelId>('master');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const warperRef = useRef<HTMLDivElement>(null);

  const meta = CHANNEL_META.find((m) => m.id === channel)!;
  const isHsl = Boolean(meta.isHsl);

  const rawPoints = color.curves[meta.key] as CurvePoint[] | undefined;
  const points: CurvePoint[] =
    rawPoints && rawPoints.length >= 2
      ? rawPoints
      : isHsl
        ? [
            { x: 0, y: 0.5 },
            { x: 0.33, y: 0.5 },
            { x: 0.66, y: 0.5 },
            { x: 1, y: 0.5 },
          ]
        : createDefaultCurvePoints();

  const commitPoints = (nextPts: CurvePoint[]) => {
    const sorted = [...nextPts].sort((a, b) => a.x - b.x);
    onChange({
      curves: {
        ...color.curves,
        [meta.key]: sorted,
      },
    });
  };

  const getNormalizedCoords = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    return { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const pos = getNormalizedCoords(e);
    // Check if near an existing control point
    const nearIdx = points.findIndex(
      (p) => Math.hypot(p.x - pos.x, p.y - pos.y) < 0.08
    );
    if (nearIdx >= 0) {
      setDragIdx(nearIdx);
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      return;
    }
    // Otherwise add a new control point (up to 7 points)
    if (points.length < 7) {
      const next = [...points, pos].sort((a, b) => a.x - b.x);
      const insertedIdx = next.findIndex((p) => p.x === pos.x && p.y === pos.y);
      commitPoints(next);
      setDragIdx(insertedIdx);
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx === null) return;
    const pos = getNormalizedCoords(e);
    const next = points.map((p, idx) => {
      if (idx !== dragIdx) return p;
      // Pin first and last X to 0 and 1
      if (idx === 0) return { x: 0, y: pos.y };
      if (idx === points.length - 1) return { x: 1, y: pos.y };
      const minX = points[idx - 1].x + 0.04;
      const maxX = points[idx + 1].x - 0.04;
      return { x: Math.max(minX, Math.min(maxX, pos.x)), y: pos.y };
    });
    commitPoints(next);
  };

  const handleResetChannel = () => {
    commitPoints(
      isHsl
        ? [
            { x: 0, y: 0.5 },
            { x: 0.33, y: 0.5 },
            { x: 0.66, y: 0.5 },
            { x: 1, y: 0.5 },
          ]
        : createDefaultCurvePoints()
    );
  };

  // Sample smooth curve polyline
  const polyPts: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const v = sampleCurvePoints(points, t);
    polyPts.push(`${(t * 220).toFixed(1)},${((1 - v) * 140).toFixed(1)}`);
  }

  // Color Warper 2D pad drag
  const handleWarperDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1 && e.type !== 'pointerdown') return;
    const rect = warperRef.current!.getBoundingClientRect();
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, -(((e.clientY - rect.top) / rect.height) * 2 - 1)));
    onChange({ warperX: Number(nx.toFixed(2)), warperY: Number(ny.toFixed(2)) });
  };

  const wx = color.warperX ?? 0;
  const wy = color.warperY ?? 0;

  return (
    <div className="space-y-3">
      {/* Curves Channel Switcher */}
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 flex-wrap">
          {CHANNEL_META.map((ch) => (
            <button
              key={ch.id}
              type="button"
              onClick={() => setChannel(ch.id)}
              className={`px-2 py-0.5 rounded text-[10.5px] font-mono cursor-pointer transition-colors ${
                channel === ch.id
                  ? 'bg-[#23232E] text-[#F4F4F6] border border-[#B4FF39]'
                  : 'bg-[#17171F] text-[#8E8E9B] border border-transparent hover:text-[#F4F4F6]'
              }`}
            >
              {ch.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleResetChannel}
          title={isAr ? 'إعادة تعيين المنحنى' : 'Reset curve channel'}
          className="p-1 rounded bg-[#17171F] hover:bg-[#23232E] text-[#8E8E9B] hover:text-[#F4F4F6] cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>

      {/* Interactive SVG Curve Canvas */}
      <div dir="ltr" className="relative rounded-md overflow-hidden border border-[#232329] bg-[#0B0B0D]">
        {isHsl && (
          <div
            className="absolute inset-0 opacity-20 pointer-events-none"
            style={{
              background:
                'linear-gradient(90deg, #ff3b30, #ffcc00, #34c759, #00c7be, #007aff, #af52de, #ff3b30)',
            }}
          />
        )}
        <svg
          ref={svgRef}
          viewBox="0 0 220 140"
          preserveAspectRatio="none"
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={() => setDragIdx(null)}
          onPointerCancel={() => setDragIdx(null)}
          className="w-full h-[148px] block cursor-crosshair touch-none relative z-10"
        >
          {/* Grid lines */}
          {[0.25, 0.5, 0.75].map((g) => (
            <React.Fragment key={g}>
              <line x1={g * 220} y1={0} x2={g * 220} y2={140} stroke="#1F1F28" strokeWidth="1" />
              <line x1={0} y1={g * 140} x2={220} y2={g * 140} stroke="#1F1F28" strokeWidth="1" />
            </React.Fragment>
          ))}
          {/* Reference baseline */}
          {isHsl ? (
            <line x1={0} y1={70} x2={220} y2={70} stroke="#363646" strokeWidth="1" strokeDasharray="3 3" />
          ) : (
            <line x1={0} y1={140} x2={220} y2={0} stroke="#363646" strokeWidth="1" strokeDasharray="3 3" />
          )}

          {/* Curve polyline */}
          <polyline
            fill="none"
            stroke={meta.stroke}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyPts.join(' ')}
          />

          {/* Control handles */}
          {points.map((pt, idx) => (
            <circle
              key={`${idx}-${pt.x}`}
              cx={pt.x * 220}
              cy={(1 - pt.y) * 140}
              r={dragIdx === idx ? 5.5 : 4.2}
              fill={dragIdx === idx ? '#B4FF39' : '#0B0B0D'}
              stroke={meta.stroke}
              strokeWidth="2"
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (idx > 0 && idx < points.length - 1) {
                  commitPoints(points.filter((_, i) => i !== idx));
                }
              }}
            />
          ))}
        </svg>
      </div>
      <p className="text-[10px] text-[#7C7C8A]">
        {isAr
          ? 'انقر لإضافة نقطة واسحب لتعديل المنحنى · نقر مزدوج لحذف نقطة'
          : 'Click to add point & drag to sculpt · Double-click interior node to remove'}
      </p>

      {/* Color Warper 2D Spider Grid */}
      <div className="pt-2 border-t border-[#1E1E26] space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[#F4F4F6]">
            {isAr ? 'مُحوّل الألوان (Color Warper 2D)' : 'Color Warper (2D Hue/Sat Vector)'}
          </span>
          <button
            type="button"
            onClick={() => onChange({ warperX: 0, warperY: 0 })}
            className="text-[10px] text-[#8E8E9B] hover:text-[#B4FF39] cursor-pointer"
          >
            {isAr ? 'إعادة' : 'Reset'}
          </button>
        </div>
        <div
          ref={warperRef}
          dir="ltr"
          onPointerDown={handleWarperDrag}
          onPointerMove={handleWarperDrag}
          className="relative h-24 rounded-md border border-[#232329] overflow-hidden cursor-crosshair touch-none"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, #17171F 10%, transparent 65%), conic-gradient(from 0deg, rgba(239,68,68,0.28), rgba(234,179,8,0.28), rgba(34,197,94,0.28), rgba(6,182,212,0.28), rgba(59,130,246,0.28), rgba(168,85,247,0.28), rgba(239,68,68,0.28))',
          }}
        >
          <div className="absolute inset-x-0 top-1/2 h-px bg-[#2C2C38]" />
          <div className="absolute inset-y-0 left-1/2 w-px bg-[#2C2C38]" />
          <div
            className="absolute w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full bg-[#B4FF39] border-2 border-[#0B0B0D] shadow-md pointer-events-none"
            style={{
              left: `${((wx + 1) / 2) * 100}%`,
              top: `${((1 - wy) / 2) * 100}%`,
            }}
          />
          <span className="absolute bottom-1 right-1.5 font-mono text-[9.5px] text-[#9A9AA6]">
            X:{wx.toFixed(2)} Y:{wy.toFixed(2)}
          </span>
        </div>
      </div>
    </div>
  );
};
