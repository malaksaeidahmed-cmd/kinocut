import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bookmark,
  Copy,
  Eye,
  EyeOff,
  Gauge,
  Layers,
  Lock,
  Magnet,
  MousePointer2,
  MoveHorizontal,
  Plus,
  Scissors,
  Trash2,
  Unlink2,
  Unlock,
  Video,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
  X,
} from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { findSnapTime, formatTimecode } from '../../utils/editorMath';
import { audioEngine } from '../../utils/audioEngine';
import type { TimelineClip, TransitionType } from '../../types/editor';

export const Timeline: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { state, dispatch, selectedClip } = useEditor();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [vu, setVu] = useState({ left: 0.08, right: 0.08 });
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clip: TimelineClip;
  } | null>(null);

  const [clipInteraction, setClipInteraction] = useState<{
    clipId: string;
    mode: 'move' | 'trim-left' | 'trim-right' | 'slip' | 'rate-stretch';
    startX: number;
    origStart: number;
    origDur: number;
    origOffset: number;
    origSpeed: number;
    origTrackId: string;
  } | null>(null);

  const [scrubbing, setScrubbing] = useState(false);

  const HEADER_WIDTH = 152;
  const pxPerSec = state.zoom;
  const lanesWidth = Math.max(960, Math.ceil(state.duration * pxPerSec) + 180);

  const currentTimeRef = useRef(state.currentTime);
  currentTimeRef.current = state.currentTime;

  // Compact live stereo VU meter in toolbar (depends only on isPlaying, never re-runs every frame)
  useEffect(() => {
    if (!state.isPlaying) {
      setVu((prev) => (prev.left === 0.06 && prev.right === 0.06 ? prev : { left: 0.06, right: 0.06 }));
      return;
    }
    const id = setInterval(() => {
      const lv = audioEngine.getVuLevels(true, currentTimeRef.current);
      setVu({ left: lv.left, right: lv.right });
    }, 90);
    return () => clearInterval(id);
  }, [state.isPlaying]);

  // Dismiss context menu on global click
  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [contextMenu]);

  const getTimeFromClientX = (clientX: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft - HEADER_WIDTH;
    return Math.max(0, Math.min(state.duration, x / pxPerSec));
  };

  const handleRulerPointerDown = (e: React.PointerEvent) => {
    setScrubbing(true);
    dispatch({ type: 'SET_TIME', time: getTimeFromClientX(e.clientX) });
  };

  useEffect(() => {
    if (!scrubbing) return;
    const onMove = (e: PointerEvent) => {
      dispatch({ type: 'SET_TIME', time: getTimeFromClientX(e.clientX) });
    };
    const onUp = () => setScrubbing(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [scrubbing, pxPerSec, state.duration]);

  useEffect(() => {
    if (!clipInteraction) return;
    const onMove = (e: PointerEvent) => {
      const dt = (e.clientX - clipInteraction.startX) / pxPerSec;
      const snapThreshold = 10 / pxPerSec;

      if (clipInteraction.mode === 'move') {
        let nextStart = Math.max(0, clipInteraction.origStart + dt);
        if (state.snapEnabled) {
          nextStart = findSnapTime(
            nextStart,
            state.clips,
            clipInteraction.clipId,
            state.currentTime,
            snapThreshold
          );
        }
        dispatch({
          type: 'UPDATE_CLIP',
          clipId: clipInteraction.clipId,
          patch: { startTime: Number(nextStart.toFixed(3)) },
        });
      } else if (clipInteraction.mode === 'trim-left') {
        const clampedDt = Math.max(
          -clipInteraction.origStart,
          Math.min(clipInteraction.origDur - 0.25, dt)
        );
        dispatch({
          type: 'UPDATE_CLIP',
          clipId: clipInteraction.clipId,
          patch: {
            startTime: Number((clipInteraction.origStart + clampedDt).toFixed(3)),
            duration: Number((clipInteraction.origDur - clampedDt).toFixed(3)),
            sourceOffset: Math.max(0, Number((clipInteraction.origOffset + clampedDt).toFixed(3))),
          },
        });
      } else if (clipInteraction.mode === 'trim-right') {
        let nextEnd = clipInteraction.origStart + Math.max(0.25, clipInteraction.origDur + dt);
        if (state.snapEnabled) {
          nextEnd = findSnapTime(
            nextEnd,
            state.clips,
            clipInteraction.clipId,
            state.currentTime,
            snapThreshold
          );
        }
        const nextDur = Math.max(0.25, nextEnd - clipInteraction.origStart);
        dispatch({
          type: 'UPDATE_CLIP',
          clipId: clipInteraction.clipId,
          patch: { duration: Number(nextDur.toFixed(3)) },
        });
      } else if (clipInteraction.mode === 'slip') {
        const nextOffset = Math.max(0, clipInteraction.origOffset - dt);
        dispatch({
          type: 'UPDATE_CLIP',
          clipId: clipInteraction.clipId,
          patch: { sourceOffset: Number(nextOffset.toFixed(3)) },
        });
      } else if (clipInteraction.mode === 'rate-stretch') {
        const nextDur = Math.max(0.3, clipInteraction.origDur + dt);
        const ratio = clipInteraction.origDur / nextDur;
        const nextSpeed = Math.max(0.1, Math.min(10, Number((clipInteraction.origSpeed * ratio).toFixed(2))));
        dispatch({
          type: 'UPDATE_CLIP',
          clipId: clipInteraction.clipId,
          patch: { duration: Number(nextDur.toFixed(3)), speed: nextSpeed },
        });
      }
    };
    const onUp = () => setClipInteraction(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [clipInteraction, pxPerSec, state.snapEnabled, state.clips, state.currentTime, dispatch]);

  const handleTrackDrop = (e: React.DragEvent, trackId: string) => {
    e.preventDefault();
    const assetId = e.dataTransfer.getData('application/x-kinocut-asset');
    if (assetId) {
      const asset = state.assets.find((a) => a.id === assetId);
      if (asset) {
        const dropTime = getTimeFromClientX(e.clientX);
        dispatch({
          type: 'ADD_CLIP_FROM_ASSET',
          asset,
          trackId,
          startTime: dropTime,
        });
      }
    }
  };

  const handleClipDrop = (e: React.DragEvent, clip: TimelineClip) => {
    const transId = e.dataTransfer.getData('application/x-kinocut-transition') as TransitionType;
    if (transId) {
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const edge = e.clientX - rect.left < rect.width / 2 ? 'in' : 'out';
      dispatch({
        type: 'APPLY_TRANSITION',
        clipId: clip.id,
        edge,
        transitionType: transId,
      });
    }
  };

  const tickStep = pxPerSec < 36 ? 2 : 1;
  const ticks: number[] = [];
  for (let t = 0; t <= Math.ceil(state.duration); t += tickStep) {
    ticks.push(t);
  }

  return (
    <section
      aria-label="Multi-Track Timeline"
      dir="ltr"
      className={`${compact ? 'h-[222px]' : 'h-[312px]'} shrink-0 bg-[#121216] border-t border-[#232329] flex flex-col select-none relative`}
    >
      {/* Multi-Sequence Tabs Bar */}
      <div className="h-7 shrink-0 px-2.5 bg-[#0F0F14] border-b border-[#1E1E26] flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1">
          {state.sequences.map((seq) => {
            const active = seq.id === state.activeSequenceId;
            return (
              <div
                key={seq.id}
                onClick={() => dispatch({ type: 'SWITCH_SEQUENCE', sequenceId: seq.id })}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-t text-[10.5px] font-medium cursor-pointer border-b-2 transition-colors ${
                  active
                    ? 'bg-[#171720] text-[#F4F4F6] border-[#B4FF39]'
                    : 'text-[#8E8E9B] border-transparent hover:text-[#D4D4DC]'
                }`}
              >
                <span>{seq.name}</span>
                <span className="text-[9px] font-mono text-[#7C7C8A]">{seq.aspectRatio}</span>
                {active && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({ type: 'DUPLICATE_SEQUENCE', sequenceId: seq.id });
                    }}
                    title="Duplicate sequence"
                    className="text-[#7C7C8A] hover:text-[#B4FF39] cursor-pointer"
                  >
                    <Copy className="w-2.5 h-2.5" />
                  </button>
                )}
                {state.sequences.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      dispatch({ type: 'DELETE_SEQUENCE', sequenceId: seq.id });
                    }}
                    title="Close sequence tab"
                    className="text-[#7C7C8A] hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => dispatch({ type: 'ADD_SEQUENCE' })}
            title="New Timeline Sequence"
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] text-[#8E8E9B] hover:text-[#B4FF39] hover:bg-[#1A1A24] cursor-pointer"
          >
            <Plus className="w-3 h-3" />
            New Seq
          </button>
        </div>

        {/* Compact Live Stereo VU Meter */}
        <div className="flex items-center gap-1.5 shrink-0 pr-1" title="Live Master Stereo Output">
          <span className="text-[9px] font-mono text-[#7C7C8A]">VU</span>
          <div className="flex flex-col gap-0.5 w-16">
            <div className="h-1.5 bg-[#1B1B24] rounded-xs overflow-hidden">
              <div
                style={{ width: `${Math.round(vu.left * 100)}%` }}
                className="h-full bg-gradient-to-r from-[#22C55E] via-[#B4FF39] to-rose-500 transition-all duration-75"
              />
            </div>
            <div className="h-1.5 bg-[#1B1B24] rounded-xs overflow-hidden">
              <div
                style={{ width: `${Math.round(vu.right * 100)}%` }}
                className="h-full bg-gradient-to-r from-[#22C55E] via-[#B4FF39] to-rose-500 transition-all duration-75"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Timeline Editing Toolbar */}
      <div className="h-9 shrink-0 px-3 bg-[#15151B] border-b border-[#232329] flex items-center justify-between gap-2 overflow-x-auto">
        {/* Left: Core NLE Editing Tools */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_TOOL', tool: 'select' })}
            aria-label="Select tool (V)"
            title="Select Tool (V)"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              state.activeTool === 'select'
                ? 'bg-[#B4FF39] text-[#0B0B0D]'
                : 'text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B]'
            }`}
          >
            <MousePointer2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_TOOL', tool: 'razor' })}
            aria-label="Razor split tool (C)"
            title="Razor Tool (C)"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              state.activeTool === 'razor'
                ? 'bg-[#B4FF39] text-[#0B0B0D]'
                : 'text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B]'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_TOOL', tool: 'slip' })}
            aria-label="Slip tool (Y)"
            title="Slip Tool (Y) — shift media in-point"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              state.activeTool === 'slip'
                ? 'bg-[#B4FF39] text-[#0B0B0D]'
                : 'text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B]'
            }`}
          >
            <MoveHorizontal className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_TOOL', tool: 'rate-stretch' })}
            aria-label="Rate stretch tool (R)"
            title="Rate Stretch Tool (R)"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              state.activeTool === 'rate-stretch'
                ? 'bg-[#B4FF39] text-[#0B0B0D]'
                : 'text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B]'
            }`}
          >
            <Gauge className="w-3.5 h-3.5" />
          </button>

          <span aria-hidden="true" className="w-px h-4 bg-[#262630] mx-1" />

          <button
            type="button"
            onClick={() => dispatch({ type: 'SPLIT_CLIP' })}
            title="Split clip at playhead (S or Ctrl+B)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[#D4D4DC] hover:bg-[#22222B] cursor-pointer whitespace-nowrap"
          >
            <Scissors className="w-3 h-3 text-[#B4FF39]" />
            Split
          </button>
          <button
            type="button"
            disabled={!selectedClip}
            onClick={() => dispatch({ type: 'DELETE_CLIP', ripple: true })}
            title="Ripple Delete selected clip (Delete)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[#D4D4DC] hover:bg-[#22222B] disabled:opacity-35 cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3 text-rose-400" />
            Ripple Del
          </button>
          <button
            type="button"
            disabled={!selectedClip}
            onClick={() => dispatch({ type: 'UNLINK_AV_CLIP' })}
            title="Detach / Unlink Audio for J-Cut / L-Cut"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B] disabled:opacity-35 cursor-pointer whitespace-nowrap"
          >
            <Unlink2 className="w-3 h-3 text-[#14B8A6]" />
            J/L-Cut
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'TOGGLE_SNAP' })}
            aria-pressed={state.snapEnabled}
            title="Magnetic Snap (N)"
            className={`p-1.5 rounded cursor-pointer transition-colors ${
              state.snapEnabled
                ? 'bg-[#B4FF39]/15 text-[#B4FF39]'
                : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'ADD_MARKER' })}
            aria-label="Add timeline marker (M)"
            title="Add Marker (M)"
            className="p-1.5 rounded text-[#9A9AA6] hover:text-[#B4FF39] hover:bg-[#22222B] cursor-pointer"
          >
            <Bookmark className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'TOGGLE_GRAPH_DRAWER' })}
            aria-pressed={state.graphDrawerOpen}
            title="Toggle Curve & Speed Graph Editor"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
              state.graphDrawerOpen
                ? 'bg-[#B4FF39] text-[#0B0B0D]'
                : 'text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B]'
            }`}
          >
            <Activity className="w-3 h-3" />
            Graph
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'NEST_SELECTED_TRACK' })}
            title="Nest track clips into Compound Clip"
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B] cursor-pointer whitespace-nowrap"
          >
            <Layers className="w-3 h-3" />
            Nest
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'TOGGLE_MULTICAM' })}
            aria-pressed={state.multiCamMode}
            title="Multi-Cam 2x2 Sync Switcher"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
              state.multiCamMode
                ? 'bg-[#B4FF39]/15 text-[#B4FF39]'
                : 'text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B]'
            }`}
          >
            <Video className="w-3 h-3" />
            Multi-Cam
          </button>
        </div>

        {/* Right: Add Tracks + Zoom */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => dispatch({ type: 'ADD_ADJUSTMENT_CLIP' })}
            title="Add Adjustment Layer"
            className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[10.5px] font-medium text-[#A855F7] hover:bg-[#22222B] cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3 h-3" />
            ADJ
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'ADD_TRACK', trackType: 'video' })}
            className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[10.5px] font-medium text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B] cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3 h-3" />
            V
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'ADD_TRACK', trackType: 'audio' })}
            className="inline-flex items-center gap-0.5 px-2 py-1 rounded text-[10.5px] font-medium text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#22222B] cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3 h-3" />
            A
          </button>

          <span aria-hidden="true" className="w-px h-4 bg-[#262630] mx-0.5" />

          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_ZOOM', zoom: state.zoom - 16 })}
            aria-label="Zoom out timeline"
            className="p-1 rounded text-[#9A9AA6] hover:text-[#F4F4F6] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={20}
            max={200}
            value={state.zoom}
            onChange={(e) => dispatch({ type: 'SET_ZOOM', zoom: Number(e.target.value) })}
            aria-label="Timeline zoom level"
            className="w-20 nle-slider"
          />
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_ZOOM', zoom: state.zoom + 16 })}
            aria-label="Zoom in timeline"
            className="p-1 rounded text-[#9A9AA6] hover:text-[#F4F4F6] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Unified Scroll Container (Single Y-scroll with Sticky Left Headers & Sticky Top Ruler) */}
      <div ref={scrollRef} className="flex-1 overflow-auto relative bg-[#0D0D11]">
        <div style={{ width: HEADER_WIDTH + lanesWidth }} className="relative min-h-full">
          {/* Sticky Top Row: Corner Header + Time Ruler */}
          <div className="sticky top-0 z-30 flex h-7 bg-[#14141A] border-b border-[#232329]">
            <div
              style={{ width: HEADER_WIDTH }}
              className="sticky left-0 z-40 shrink-0 bg-[#121216] border-r border-[#232329] px-3 flex items-center text-[10px] font-mono tabular-nums text-[#6F6F7D]"
            >
              TRACKS ({state.tracks.length})
            </div>

            <div
              onPointerDown={handleRulerPointerDown}
              style={{ width: lanesWidth }}
              className="relative h-full cursor-pointer"
            >
              {/* Performance / Cache Status Bar along bottom of ruler */}
              <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#22C55E]/70 pointer-events-none" />
              {state.clips
                .filter((c) => c.effects.blur > 0 || c.effects.filmGrain > 20 || c.effects.chromaKeyEnabled)
                .map((hc) => (
                  <div
                    key={`cache-${hc.id}`}
                    style={{ left: hc.startTime * pxPerSec, width: hc.duration * pxPerSec }}
                    className="absolute bottom-0 h-[2px] bg-[#F59E0B] pointer-events-none"
                  />
                ))}

              {/* Export In/Out Highlight Bar */}
              {state.inPoint !== null && state.outPoint !== null && state.outPoint > state.inPoint && (
                <div
                  style={{
                    left: state.inPoint * pxPerSec,
                    width: (state.outPoint - state.inPoint) * pxPerSec,
                  }}
                  className="absolute top-0 bottom-0 bg-[#B4FF39]/15 border-x border-[#B4FF39]/70 pointer-events-none"
                />
              )}

              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: sec * pxPerSec }}
                  className="absolute top-0 bottom-0 border-l border-[#2D2D38] pl-1 pt-0.5 text-[10px] font-mono tabular-nums text-[#7C7C8A] pointer-events-none"
                >
                  {formatTimecode(sec, state.fps).slice(3, 8)}
                </div>
              ))}

              {/* Timeline Markers (Standard / Beat / Scene / Review) */}
              {state.markers.map((marker) => (
                <button
                  key={marker.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    dispatch({ type: 'SET_TIME', time: marker.time });
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    dispatch({ type: 'REMOVE_MARKER', markerId: marker.id });
                  }}
                  style={{ left: marker.time * pxPerSec }}
                  title={`${marker.label} (${marker.time.toFixed(2)}s · double-click to remove)`}
                  className="absolute bottom-0.5 -ml-1.5 w-3 h-3.5 flex items-center justify-center cursor-pointer z-10"
                >
                  <span
                    className="w-2.5 h-2.5 rotate-45 block border border-[#0B0B0D]"
                    style={{ backgroundColor: marker.color }}
                  />
                </button>
              ))}
            </div>
          </div>

          {/* Track Rows (Header sticky-left + Lane) */}
          {state.tracks.map((track) => {
            const laneClips = state.clips.filter((c) => c.trackId === track.id);
            return (
              <div key={track.id} style={{ height: track.height }} className="flex border-b border-[#1E1E26]">
                {/* Sticky Track Header */}
                <div
                  style={{ width: HEADER_WIDTH }}
                  className="sticky left-0 z-20 shrink-0 px-2.5 border-r border-[#232329] flex items-center justify-between gap-1 bg-[#14141A] relative"
                >
                  <span
                    className={`text-[11px] font-mono font-semibold ${
                      track.type === 'audio'
                        ? 'text-[#14B8A6]'
                        : track.type === 'adjustment'
                          ? 'text-[#A855F7]'
                          : 'text-[#38BDF8]'
                    }`}
                  >
                    {track.name}
                  </span>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'UPDATE_TRACK', trackId: track.id, patch: { muted: !track.muted } })}
                      aria-label={`Mute track ${track.name}`}
                      title="Mute"
                      className={`w-5 h-5 rounded text-[10px] font-mono flex items-center justify-center cursor-pointer ${
                        track.muted ? 'bg-rose-500/20 text-rose-400' : 'text-[#7C7C8A] hover:text-[#F4F4F6]'
                      }`}
                    >
                      {track.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'UPDATE_TRACK', trackId: track.id, patch: { solo: !track.solo } })}
                      aria-label={`Solo track ${track.name}`}
                      title="Solo"
                      className={`w-5 h-5 rounded text-[10px] font-mono font-semibold flex items-center justify-center cursor-pointer ${
                        track.solo ? 'bg-[#F59E0B]/20 text-[#F59E0B]' : 'text-[#7C7C8A] hover:text-[#F4F4F6]'
                      }`}
                    >
                      S
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'UPDATE_TRACK', trackId: track.id, patch: { locked: !track.locked } })}
                      aria-label={`Lock track ${track.name}`}
                      title="Lock Track"
                      className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                        track.locked ? 'bg-[#B4FF39]/15 text-[#B4FF39]' : 'text-[#7C7C8A] hover:text-[#F4F4F6]'
                      }`}
                    >
                      {track.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                    {track.type !== 'audio' && (
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'UPDATE_TRACK', trackId: track.id, patch: { visible: !track.visible } })}
                        aria-label={`Toggle visibility for track ${track.name}`}
                        title="Visibility"
                        className={`w-5 h-5 rounded flex items-center justify-center cursor-pointer ${
                          !track.visible ? 'text-rose-400' : 'text-[#7C7C8A] hover:text-[#F4F4F6]'
                        }`}
                      >
                        {track.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                    )}
                  </div>

                  {/* Track Height Resize Handle */}
                  <div
                    onPointerDown={(e) => {
                      const startY = e.clientY;
                      const origH = track.height;
                      const onMove = (ev: PointerEvent) => {
                        const nextH = Math.max(38, Math.min(110, origH + (ev.clientY - startY)));
                        dispatch({ type: 'UPDATE_TRACK', trackId: track.id, patch: { height: nextH } });
                      };
                      const onUp = () => {
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                    }}
                    title="Drag to resize track height"
                    className="absolute bottom-0 left-0 right-0 h-1 cursor-ns-resize hover:bg-[#B4FF39]/40"
                  />
                </div>

                {/* Track Lane */}
                <div
                  style={{ width: lanesWidth }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleTrackDrop(e, track.id)}
                  className={`relative ${track.locked ? 'opacity-65' : ''}`}
                >
                  {laneClips.map((clip) => {
                    const isSelected = state.selectedClipId === clip.id;
                    const asset = state.assets.find((a) => a.id === clip.assetId);
                    const isOffline = Boolean(asset?.offline);
                    const leftPx = clip.startTime * pxPerSec;
                    const widthPx = Math.max(24, clip.duration * pxPerSec);
                    const allKeyframes = Object.values(clip.keyframes).flat().filter(Boolean);
                    const fadeInPct = Math.min(45, (clip.audio.fadeIn / Math.max(0.1, clip.duration)) * 100);
                    const fadeOutPct = Math.min(45, (clip.audio.fadeOut / Math.max(0.1, clip.duration)) * 100);

                    return (
                      <div
                        key={clip.id}
                        data-testid={`timeline-clip-${clip.id}`}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => handleClipDrop(e, clip)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          dispatch({ type: 'SELECT_CLIP', clipId: clip.id });
                          setContextMenu({ x: e.clientX, y: e.clientY, clip });
                        }}
                        onPointerDown={(e) => {
                          if (e.button === 2) return;
                          e.stopPropagation();
                          if (track.locked) return;
                          if (state.activeTool === 'razor') {
                            const clickTime = getTimeFromClientX(e.clientX);
                            dispatch({ type: 'SPLIT_CLIP', clipId: clip.id, splitTime: clickTime });
                            return;
                          }
                          dispatch({ type: 'SELECT_CLIP', clipId: clip.id });
                          setClipInteraction({
                            clipId: clip.id,
                            mode:
                              state.activeTool === 'slip'
                                ? 'slip'
                                : state.activeTool === 'rate-stretch'
                                  ? 'rate-stretch'
                                  : 'move',
                            startX: e.clientX,
                            origStart: clip.startTime,
                            origDur: clip.duration,
                            origOffset: clip.sourceOffset,
                            origSpeed: clip.speed,
                            origTrackId: clip.trackId,
                          });
                        }}
                        style={{ left: leftPx, width: widthPx }}
                        className={`absolute top-1 bottom-1 rounded overflow-hidden border transition-shadow ${
                          state.activeTool === 'razor' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
                        } ${
                          isOffline
                            ? 'border-rose-500 ring-1 ring-rose-500/60'
                            : isSelected
                              ? 'border-[#B4FF39] ring-1 ring-[#B4FF39]/40 z-10'
                              : 'border-[#2E2E3A] hover:border-[#4A4A5A]'
                        }`}
                      >
                        <div
                          className="absolute inset-0"
                          style={{
                            backgroundColor: isOffline
                              ? '#3A1118'
                              : clip.type === 'audio'
                                ? '#0F2526'
                                : clip.type === 'text'
                                  ? '#1F2614'
                                  : clip.type === 'adjustment'
                                    ? '#241830'
                                    : clip.type === 'generator'
                                      ? '#152538'
                                      : '#172230',
                          }}
                        />

                        {asset?.thumbnail && !isOffline && clip.type !== 'audio' && (
                          <div
                            className="absolute inset-0 opacity-30 bg-repeat-x bg-contain pointer-events-none"
                            style={{ backgroundImage: `url(${asset.thumbnail})` }}
                          />
                        )}

                        {/* Audio Waveform + Visual Fade In/Out Ramp Lines */}
                        {clip.type === 'audio' && (
                          <>
                            {asset?.waveform && (
                              <svg
                                viewBox={`0 0 ${asset.waveform.length} 32`}
                                preserveAspectRatio="none"
                                className="absolute inset-0 w-full h-full opacity-65 pointer-events-none"
                              >
                                {asset.waveform.map((amp, i) => {
                                  const h = Math.max(2, amp * 28);
                                  return (
                                    <rect
                                      key={i}
                                      x={i}
                                      y={16 - h / 2}
                                      width={0.68}
                                      height={h}
                                      fill="#2DD4BF"
                                    />
                                  );
                                })}
                              </svg>
                            )}
                            {(fadeInPct > 0 || fadeOutPct > 0) && (
                              <svg
                                viewBox="0 0 100 100"
                                preserveAspectRatio="none"
                                className="absolute inset-0 w-full h-full pointer-events-none"
                              >
                                {fadeInPct > 0 && (
                                  <line
                                    x1="0"
                                    y1="100"
                                    x2={fadeInPct}
                                    y2="4"
                                    stroke="#B4FF39"
                                    strokeWidth="2"
                                    vectorEffect="non-scaling-stroke"
                                  />
                                )}
                                {fadeOutPct > 0 && (
                                  <line
                                    x1={100 - fadeOutPct}
                                    y1="4"
                                    x2="100"
                                    y2="100"
                                    stroke="#B4FF39"
                                    strokeWidth="2"
                                    vectorEffect="non-scaling-stroke"
                                  />
                                )}
                              </svg>
                            )}
                          </>
                        )}

                        <div
                          className="absolute top-0 left-0 right-0 h-[2px]"
                          style={{ backgroundColor: isOffline ? '#F43F5E' : clip.colorTag }}
                        />

                        <div className="relative z-10 px-2 pt-1 flex items-center justify-between gap-1 pointer-events-none">
                          <span className="text-[11px] font-medium text-[#F4F4F6] truncate drop-shadow">
                            {isOffline ? `[OFFLINE] ${clip.name}` : clip.name}
                          </span>
                          {clip.speed !== 1 && (
                            <span className="text-[9.5px] font-mono text-[#B4FF39] shrink-0">
                              {clip.speed}x
                            </span>
                          )}
                        </div>

                        {clip.transitionIn.type !== 'none' && (
                          <div
                            title={`In: ${clip.transitionIn.type}`}
                            className="absolute top-0 left-0 w-3.5 h-3.5 bg-[#F59E0B]/75 pointer-events-none"
                            style={{ clipPath: 'polygon(0 0, 100% 0, 0 100%)' }}
                          />
                        )}
                        {clip.transitionOut.type !== 'none' && (
                          <div
                            title={`Out: ${clip.transitionOut.type}`}
                            className="absolute top-0 right-0 w-3.5 h-3.5 bg-[#F59E0B]/75 pointer-events-none"
                            style={{ clipPath: 'polygon(0 0, 100% 0, 100% 100%)' }}
                          />
                        )}

                        {/* Clickable Keyframe Diamonds */}
                        {allKeyframes.map((kf) =>
                          kf ? (
                            <button
                              key={kf.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                dispatch({ type: 'SET_TIME', time: clip.startTime + kf.time });
                              }}
                              title={`Jump to keyframe (${kf.time.toFixed(2)}s)`}
                              style={{ left: `${Math.min(98, (kf.time / Math.max(0.1, clip.duration)) * 100)}%` }}
                              className="absolute bottom-1 -ml-1 w-2.5 h-2.5 rotate-45 bg-[#B4FF39] border border-[#0B0B0D] cursor-pointer z-20"
                            />
                          ) : null
                        )}

                        {/* Left Trim Handle */}
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (track.locked) return;
                            dispatch({ type: 'SELECT_CLIP', clipId: clip.id });
                            setClipInteraction({
                              clipId: clip.id,
                              mode: 'trim-left',
                              startX: e.clientX,
                              origStart: clip.startTime,
                              origDur: clip.duration,
                              origOffset: clip.sourceOffset,
                              origSpeed: clip.speed,
                              origTrackId: clip.trackId,
                            });
                          }}
                          className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#B4FF39]/60 z-20"
                        />

                        {/* Right Trim / Rate Stretch Handle */}
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (track.locked) return;
                            dispatch({ type: 'SELECT_CLIP', clipId: clip.id });
                            setClipInteraction({
                              clipId: clip.id,
                              mode: state.activeTool === 'rate-stretch' ? 'rate-stretch' : 'trim-right',
                              startX: e.clientX,
                              origStart: clip.startTime,
                              origDur: clip.duration,
                              origOffset: clip.sourceOffset,
                              origSpeed: clip.speed,
                              origTrackId: clip.trackId,
                            });
                          }}
                          className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-[#B4FF39]/60 z-20"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Neon Lime Playhead Line across all lanes */}
          <div
            style={{ left: HEADER_WIDTH + state.currentTime * pxPerSec }}
            className="absolute top-0 bottom-0 w-[1.5px] bg-[#B4FF39] z-35 pointer-events-none"
          >
            <div className="w-3 h-3 -ml-[5.25px] bg-[#B4FF39] rounded-b-sm" />
          </div>
        </div>
      </div>

      {/* Right-Click Clip Context Menu */}
      {contextMenu && (
        <div
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 220), top: Math.min(contextMenu.y, window.innerHeight - 250) }}
          className="fixed z-50 w-52 bg-[#16161E] border border-[#2E2E3B] rounded-md shadow-2xl py-1 text-[11.5px] text-[#E4E4EC]"
        >
          <button
            type="button"
            onClick={() => dispatch({ type: 'COPY_CLIP_ATTRIBUTES', clipId: contextMenu.clip.id })}
            className="w-full px-3 py-1.5 text-left hover:bg-[#242432] cursor-pointer"
          >
            Copy Attributes (Color, FX, Motion)
          </button>
          <button
            type="button"
            disabled={!state.copiedAttributes}
            onClick={() => dispatch({ type: 'PASTE_CLIP_ATTRIBUTES', clipId: contextMenu.clip.id })}
            className="w-full px-3 py-1.5 text-left hover:bg-[#242432] disabled:opacity-35 cursor-pointer"
          >
            Paste Attributes
          </button>
          <div className="my-1 border-t border-[#262632]" />
          <button
            type="button"
            onClick={() => dispatch({ type: 'UNLINK_AV_CLIP', clipId: contextMenu.clip.id })}
            className="w-full px-3 py-1.5 text-left hover:bg-[#242432] cursor-pointer"
          >
            Detach / Unlink Audio (J/L-Cut)
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SPLIT_CLIP', clipId: contextMenu.clip.id })}
            className="w-full px-3 py-1.5 text-left hover:bg-[#242432] cursor-pointer"
          >
            Split at Playhead
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'FREEZE_FRAME', clipId: contextMenu.clip.id })}
            className="w-full px-3 py-1.5 text-left hover:bg-[#242432] cursor-pointer"
          >
            Toggle Freeze Frame
          </button>
          {contextMenu.clip.compoundSourceClips ? (
            <button
              type="button"
              onClick={() => dispatch({ type: 'UNNEST_COMPOUND_CLIP', clipId: contextMenu.clip.id })}
              className="w-full px-3 py-1.5 text-left hover:bg-[#242432] text-[#B4FF39] cursor-pointer"
            >
              Un-nest Compound Clip
            </button>
          ) : (
            <button
              type="button"
              onClick={() => dispatch({ type: 'NEST_SELECTED_TRACK' })}
              className="w-full px-3 py-1.5 text-left hover:bg-[#242432] cursor-pointer"
            >
              Nest Track into Compound Clip
            </button>
          )}
          <div className="my-1 border-t border-[#262632]" />
          <button
            type="button"
            onClick={() => dispatch({ type: 'DELETE_CLIP', clipId: contextMenu.clip.id, ripple: true })}
            className="w-full px-3 py-1.5 text-left hover:bg-rose-500/20 text-rose-400 cursor-pointer"
          >
            Ripple Delete Clip
          </button>
        </div>
      )}
    </section>
  );
};
