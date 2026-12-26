import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Grid,
  Maximize2,
  SplitSquareHorizontal,
  Grid2x2,
  Ruler,
  RotateCw,
  Video,
  Zap,
} from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import {
  formatTimecode,
  getAspectDimensions,
  getClipPropertyValue,
} from '../../utils/editorMath';
import {
  pauseAllPooledVideos,
  renderFrame,
  subscribeMediaFrameReady,
  syncActiveVideoPool,
  syncPlaybackVideos,
} from '../../utils/renderEngine';
import { audioEngine } from '../../utils/audioEngine';
import type { AspectRatioKey, PlaybackQuality } from '../../types/editor';

export interface PreviewMonitorHandle {
  captureAnnotation: () => string | undefined;
  clearAnnotation: () => void;
}

interface PreviewMonitorProps {
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
  onFrameRendered?: (canvas: HTMLCanvasElement, frameMs?: number) => void;
}

const ASPECT_OPTIONS: AspectRatioKey[] = ['16:9', '9:16', '1:1', '4:5', '2.39:1'];
const QUALITY_OPTIONS: { id: PlaybackQuality; label: string; height: number }[] = [
  { id: 'full', label: 'Full', height: 720 },
  { id: 'half', label: '1/2', height: 480 },
  { id: 'quarter', label: '1/4', height: 320 },
];

export const PreviewMonitor = React.forwardRef<PreviewMonitorHandle, PreviewMonitorProps>(
  ({ onCanvasReady, onFrameRendered }, ref) => {
    const { state, dispatch, selectedClip } = useEditor();
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const annotCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const stateRef = useRef(state);
    stateRef.current = state;

    const [hasAnnotationInk, setHasAnnotationInk] = useState(false);
    const drawStartRef = useRef<{ x: number; y: number } | null>(null);
    const snapshotBeforeShapeRef = useRef<ImageData | null>(null);

    const [gizmoDrag, setGizmoDrag] = useState<{
      mode: 'move' | 'scale' | 'rotate' | 'split';
      startX: number;
      startY: number;
      origX: number;
      origY: number;
      origScale: number;
      origRot: number;
    } | null>(null);

    const baseQualityHeight =
      QUALITY_OPTIONS.find((q) => q.id === state.playbackQuality)?.height ?? 720;
    // Smart Auto-Proxy: drop internal canvas resolution during playback in Smooth Scrub mode,
    // and automatically restore 1:1 Full Resolution the moment playback pauses (and always on export).
    const isAutoProxyActive = state.proxyMode && state.isPlaying;
    const effectiveHeight = isAutoProxyActive
      ? Math.max(360, Math.round(baseQualityHeight * 0.5))
      : baseQualityHeight;
    const dims = getAspectDimensions(state.aspectRatio, effectiveHeight);
    const isAr = state.language === 'ar';

    useImperativeHandle(ref, () => ({
      captureAnnotation: () => {
        if (!annotCanvasRef.current || !hasAnnotationInk) return undefined;
        return annotCanvasRef.current.toDataURL('image/png');
      },
      clearAnnotation: () => {
        const c = annotCanvasRef.current;
        if (c) {
          c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
        }
        setHasAnnotationInk(false);
      },
    }));

    useEffect(() => {
      onCanvasReady?.(canvasRef.current);
    }, [onCanvasReady]);

    // Pause playback automatically when browser tab is hidden to save battery/GPU
    useEffect(() => {
      const onVis = () => {
        if (document.hidden && stateRef.current.isPlaying) {
          dispatch({ type: 'TOGGLE_PLAY', playing: false });
          audioEngine.stopAll();
          pauseAllPooledVideos();
        }
      };
      document.addEventListener('visibilitychange', onVis);
      return () => document.removeEventListener('visibilitychange', onVis);
    }, [dispatch]);

    // Repaint Preview Monitor immediately whenever any <video> or <img> finishes decoding or seeking
    useEffect(() => {
      return subscribeMediaFrameReady(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const t0 = performance.now();
        renderFrame(canvas, stateRef.current, undefined, false, {
          isPlaying: stateRef.current.isPlaying,
          holdLastFrame: true,
        });
        const frameMs = performance.now() - t0;
        onFrameRendered?.(canvas, frameMs);
      });
    }, [onFrameRendered]);

    // Playback RAF loop (zero idle CPU when paused; plays real <video> elements cleanly without black seeks)
    useEffect(() => {
      if (!state.isPlaying) {
        pauseAllPooledVideos();
        syncPlaybackVideos(stateRef.current, false, stateRef.current.currentTime, 1);
        audioEngine.syncPlayback(
          false,
          state.currentTime,
          1,
          state.tracks,
          state.clips,
          state.assets,
          state.audioMixer
        );
        return;
      }

      // Immediately start active <video> playback synchronously upon Play
      syncActiveVideoPool(stateRef.current.clips, stateRef.current.currentTime);
      syncPlaybackVideos(stateRef.current, true, stateRef.current.currentTime, stateRef.current.shuttleRate);

      let rafId = 0;
      let lastTs = performance.now();

      const tick = (now: number) => {
        if (document.hidden) return;
        const dt = Math.max(0, Math.min(0.1, (now - lastTs) / 1000));
        lastTs = now;
        const s = stateRef.current;
        const nextTime = s.currentTime + dt * s.shuttleRate;

        if (nextTime >= s.duration || nextTime < 0) {
          dispatch({ type: 'SET_TIME', time: nextTime < 0 ? 0 : s.duration });
          dispatch({ type: 'TOGGLE_PLAY', playing: false });
          audioEngine.stopAll();
          pauseAllPooledVideos();
          return;
        }

        syncActiveVideoPool(s.clips, nextTime);
        syncPlaybackVideos(s, true, nextTime, s.shuttleRate);
        dispatch({ type: 'SET_TIME', time: nextTime });
        audioEngine.syncPlayback(
          true,
          nextTime,
          s.shuttleRate,
          s.tracks,
          s.clips,
          s.assets,
          s.audioMixer
        );
        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
      return () => {
        cancelAnimationFrame(rafId);
        audioEngine.stopAll();
        pauseAllPooledVideos();
      };
    }, [state.isPlaying, state.shuttleRate, dispatch]);

    // Render frame ONLY when visual timeline/grading/canvas inputs change (skips idle & UI-only repaints)
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const s = stateRef.current;
      const t0 = performance.now();
      syncActiveVideoPool(s.clips, s.currentTime);
      if (!s.isPlaying) {
        syncPlaybackVideos(s, false, s.currentTime, s.shuttleRate);
      }
      renderFrame(canvas, s, undefined, false, {
        isPlaying: s.isPlaying,
        holdLastFrame: true,
      });
      const frameMs = performance.now() - t0;
      onFrameRendered?.(canvas, frameMs);
    }, [
      state.projectId,
      state.currentTime,
      state.isPlaying,
      state.clips,
      state.tracks,
      state.assets,
      state.aspectRatio,
      state.playbackQuality,
      state.proxyMode,
      state.beforeAfterSplit,
      state.splitScreenPosition,
      state.compareMode,
      state.compareStillIds,
      state.stills,
      dims.width,
      dims.height,
      onFrameRendered,
    ]);

    // Re-render once newly hydrated images/videos finish decoding on project change
    useEffect(() => {
      const t1 = setTimeout(() => {
        if (canvasRef.current) {
          renderFrame(canvasRef.current, stateRef.current, undefined, false, {
            isPlaying: stateRef.current.isPlaying,
            holdLastFrame: true,
          });
          onFrameRendered?.(canvasRef.current, 0);
        }
      }, 350);
      const t2 = setTimeout(() => {
        if (canvasRef.current) {
          renderFrame(canvasRef.current, stateRef.current, undefined, false, {
            isPlaying: stateRef.current.isPlaying,
            holdLastFrame: true,
          });
          onFrameRendered?.(canvasRef.current, 0);
        }
      }, 1100);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }, [state.projectId, state.assets.length, onFrameRendered]);

    // On-Canvas Transform Gizmo & Split Screen pointer dragging
    useEffect(() => {
      if (!gizmoDrag) return;
      const onMove = (e: PointerEvent) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        if (gizmoDrag.mode === 'split') {
          const pos = (e.clientX - rect.left) / rect.width;
          dispatch({ type: 'SET_SPLIT_POS', position: pos });
          return;
        }
        if (!selectedClip) return;
        const dx = ((e.clientX - gizmoDrag.startX) / rect.height) * 720;
        const dy = ((e.clientY - gizmoDrag.startY) / rect.height) * 720;

        if (gizmoDrag.mode === 'move') {
          dispatch({
            type: 'UPDATE_CLIP',
            clipId: selectedClip.id,
            patch: {
              transform: {
                ...selectedClip.transform,
                x: Math.round(gizmoDrag.origX + dx),
                y: Math.round(gizmoDrag.origY + dy),
              },
            },
          });
        } else if (gizmoDrag.mode === 'scale') {
          const nextScale = Math.max(0.1, Math.min(4, Number((gizmoDrag.origScale + dx / 220).toFixed(2))));
          dispatch({
            type: 'UPDATE_CLIP',
            clipId: selectedClip.id,
            patch: {
              transform: { ...selectedClip.transform, scale: nextScale },
            },
          });
        } else if (gizmoDrag.mode === 'rotate') {
          const nextRot = Math.round(gizmoDrag.origRot + dx * 0.45);
          dispatch({
            type: 'UPDATE_CLIP',
            clipId: selectedClip.id,
            patch: {
              transform: { ...selectedClip.transform, rotation: nextRot },
            },
          });
        }
      };
      const onUp = () => setGizmoDrag(null);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
    }, [gizmoDrag, selectedClip, dispatch]);

    // Freehand Review Canvas Drawing Handlers
    const getAnnotCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const c = annotCanvasRef.current!;
      const rect = c.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * c.width,
        y: ((e.clientY - rect.top) / rect.height) * c.height,
      };
    };

    const handleAnnotDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (state.workspace !== 'review' || state.annotationTool === 'none') return;
      const c = annotCanvasRef.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const pt = getAnnotCoords(e);
      drawStartRef.current = pt;
      ctx.strokeStyle = '#B4FF39';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (state.annotationTool === 'brush') {
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
      } else {
        snapshotBeforeShapeRef.current = ctx.getImageData(0, 0, c.width, c.height);
      }
      setHasAnnotationInk(true);
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    };

    const handleAnnotMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!drawStartRef.current) return;
      const c = annotCanvasRef.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const pt = getAnnotCoords(e);

      if (state.annotationTool === 'brush') {
        ctx.lineTo(pt.x, pt.y);
        ctx.stroke();
      } else if (snapshotBeforeShapeRef.current) {
        ctx.putImageData(snapshotBeforeShapeRef.current, 0, 0);
        const start = drawStartRef.current;
        ctx.strokeStyle = '#B4FF39';
        ctx.lineWidth = 4;
        if (state.annotationTool === 'circle') {
          const rx = Math.abs(pt.x - start.x) / 2;
          const ry = Math.abs(pt.y - start.y) / 2;
          ctx.beginPath();
          ctx.ellipse((start.x + pt.x) / 2, (start.y + pt.y) / 2, Math.max(4, rx), Math.max(4, ry), 0, 0, Math.PI * 2);
          ctx.stroke();
        } else if (state.annotationTool === 'arrow') {
          ctx.beginPath();
          ctx.moveTo(start.x, start.y);
          ctx.lineTo(pt.x, pt.y);
          const angle = Math.atan2(pt.y - start.y, pt.x - start.x);
          const headLen = 18;
          ctx.lineTo(pt.x - headLen * Math.cos(angle - Math.PI / 6), pt.y - headLen * Math.sin(angle - Math.PI / 6));
          ctx.moveTo(pt.x, pt.y);
          ctx.lineTo(pt.x - headLen * Math.cos(angle + Math.PI / 6), pt.y - headLen * Math.sin(angle + Math.PI / 6));
          ctx.stroke();
        }
      }
    };

    const handleAnnotUp = () => {
      drawStartRef.current = null;
      snapshotBeforeShapeRef.current = null;
    };

    const activeSelectedVisual =
      selectedClip &&
      selectedClip.type !== 'audio' &&
      selectedClip.type !== 'adjustment' &&
      state.currentTime >= selectedClip.startTime &&
      state.currentTime < selectedClip.startTime + selectedClip.duration
        ? selectedClip
        : null;

    const activeLocalTime = activeSelectedVisual
      ? Math.max(0, state.currentTime - activeSelectedVisual.startTime)
      : 0;
    const gizmoX = activeSelectedVisual ? getClipPropertyValue(activeSelectedVisual, 'x', activeLocalTime) : 0;
    const gizmoY = activeSelectedVisual ? getClipPropertyValue(activeSelectedVisual, 'y', activeLocalTime) : 0;
    const gizmoScale = activeSelectedVisual ? getClipPropertyValue(activeSelectedVisual, 'scale', activeLocalTime) : 1;
    const gizmoRot = activeSelectedVisual ? getClipPropertyValue(activeSelectedVisual, 'rotation', activeLocalTime) : 0;

    const multiCamAngles = state.assets.filter((a) => a.type === 'video').slice(0, 4);

    return (
      <section
        aria-label="Program Preview Monitor"
        className="flex-1 min-w-0 bg-[#0B0B0D] flex flex-col min-h-0 select-none"
      >
        {/* Monitor Control Bar */}
        <div className="h-9 shrink-0 px-3 bg-[#121216] border-b border-[#232329] flex items-center justify-between gap-2 overflow-x-auto">
          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="aspect-select" className="sr-only">Aspect Ratio</label>
            <select
              id="aspect-select"
              dir="ltr"
              value={state.aspectRatio}
              onChange={(e) => dispatch({ type: 'SET_ASPECT_RATIO', aspectRatio: e.target.value as AspectRatioKey })}
              className="bg-[#19191F] border border-[#2A2A34] rounded px-2 py-1 text-[11px] font-mono text-[#F4F4F6] focus:outline-none focus:border-[#B4FF39]"
            >
              {ASPECT_OPTIONS.map((ar) => (
                <option key={ar} value={ar}>
                  {ar}
                </option>
              ))}
            </select>

            <label htmlFor="quality-select" className="sr-only">Playback Quality</label>
            <select
              id="quality-select"
              dir="ltr"
              value={state.playbackQuality}
              onChange={(e) => dispatch({ type: 'SET_PLAYBACK_QUALITY', quality: e.target.value as PlaybackQuality })}
              className="bg-[#19191F] border border-[#2A2A34] rounded px-2 py-1 text-[11px] font-mono text-[#D4D4DC] focus:outline-none focus:border-[#B4FF39]"
            >
              {QUALITY_OPTIONS.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              data-testid="auto-proxy-toggle"
              aria-pressed={state.proxyMode}
              onClick={() => dispatch({ type: 'TOGGLE_PROXY_MODE' })}
              title={
                isAr
                  ? 'تمرير سلس: يخفض الدقة أثناء التشغيل ويعيد الدقة الكاملة 1:1 عند الإيقاف والتصدير'
                  : 'Smart Auto-Proxy: lowers preview resolution during playback and restores 1:1 Full Quality when paused or exporting'
              }
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors border ${
                state.proxyMode
                  ? 'bg-[#B4FF39]/15 text-[#B4FF39] border-[#B4FF39]/45'
                  : 'bg-[#19191F] text-[#A8A8B6] border-[#2A2A34] hover:text-[#F4F4F6]'
              }`}
            >
              <Zap className="w-3 h-3 shrink-0" />
              <span>
                {state.proxyMode
                  ? isAr
                    ? 'تمرير سلس'
                    : 'Smooth Scrub'
                  : isAr
                    ? 'جودة كاملة'
                    : 'Full Quality'}
              </span>
            </button>
          </div>

          {/* Visual Guides & Comparison Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => dispatch({ type: 'TOGGLE_GRID' })}
              aria-label="Toggle composition grid"
              aria-pressed={state.showGrid}
              title="Rule of Thirds Grid"
              className={`p-1.5 rounded cursor-pointer transition-colors ${
                state.showGrid ? 'bg-[#B4FF39]/15 text-[#B4FF39]' : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'TOGGLE_SAFE_MARGINS' })}
              aria-label="Toggle broadcast safe margins"
              aria-pressed={state.showSafeMargins}
              title="Title & Action Safe Margins"
              className={`p-1.5 rounded cursor-pointer transition-colors ${
                state.showSafeMargins ? 'bg-[#B4FF39]/15 text-[#B4FF39]' : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
              }`}
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'TOGGLE_RULERS' })}
              aria-label="Toggle monitor rulers"
              aria-pressed={state.showRulers}
              title="Canvas Rulers & Center Guides"
              className={`p-1.5 rounded cursor-pointer transition-colors ${
                state.showRulers ? 'bg-[#B4FF39]/15 text-[#B4FF39]' : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
              }`}
            >
              <Ruler className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'TOGGLE_BEFORE_AFTER' })}
              aria-label="Toggle Before After split screen comparison"
              aria-pressed={state.beforeAfterSplit}
              title="Before / After Wipe"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                state.beforeAfterSplit
                  ? 'bg-[#B4FF39] text-[#0B0B0D]'
                  : 'bg-[#19191F] text-[#9A9AA6] hover:text-[#F4F4F6]'
              }`}
            >
              <SplitSquareHorizontal className="w-3.5 h-3.5" />
              Split
            </button>
            <button
              type="button"
              onClick={() =>
                dispatch({
                  type: 'SET_COMPARE_MODE',
                  mode: state.compareMode === '4-way' ? 'off' : '4-way',
                })
              }
              title="4-Way Still Comparison Grid"
              className={`p-1.5 rounded cursor-pointer transition-colors ${
                state.compareMode === '4-way'
                  ? 'bg-[#B4FF39] text-[#0B0B0D]'
                  : 'bg-[#19191F] text-[#9A9AA6] hover:text-[#F4F4F6]'
              }`}
            >
              <Grid2x2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Multi-Cam 2x2 Live Angle Bar */}
        {state.multiCamMode && (
          <div className="px-3 py-1.5 bg-[#16161E] border-b border-[#232329] flex items-center justify-between gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#B4FF39]">
              <Video className="w-3.5 h-3.5" />
              Multi-Cam 2×2 Sync Switcher (Keys 1–4)
            </span>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4].map((angle) => (
                <button
                  key={angle}
                  type="button"
                  onClick={() => dispatch({ type: 'SWITCH_MULTICAM_ANGLE', angle })}
                  className={`px-2 py-0.5 rounded font-mono cursor-pointer transition-colors ${
                    state.activeMultiCamAngle === angle
                      ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                      : 'bg-[#23232D] text-[#D4D4DC] hover:bg-[#323240]'
                  }`}
                >
                  Cam {angle}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Viewport Stage */}
        <div
          ref={stageRef}
          className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-hidden relative bg-[#08080A]"
        >
          {state.multiCamMode ? (
            <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-2 max-w-[960px]">
              {[0, 1, 2, 3].map((idx) => {
                const angle = idx + 1;
                const asset = multiCamAngles[idx % Math.max(1, multiCamAngles.length)];
                const active = state.activeMultiCamAngle === angle;
                return (
                  <button
                    key={angle}
                    type="button"
                    onClick={() => dispatch({ type: 'SWITCH_MULTICAM_ANGLE', angle })}
                    className={`relative rounded overflow-hidden border-2 bg-black cursor-pointer transition-all ${
                      active ? 'border-[#B4FF39]' : 'border-[#232329] hover:border-[#4A4A5A]'
                    }`}
                  >
                    {asset?.thumbnail && (
                      <img
                        src={asset.thumbnail}
                        alt={`Camera angle ${angle}`}
                        className="w-full h-full object-cover"
                      />
                    )}
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded font-mono text-[10.5px] font-semibold ${
                        active ? 'bg-[#B4FF39] text-[#0B0B0D]' : 'bg-black/75 text-[#F4F4F6]'
                      }`}
                    >
                      CAM {angle} {active ? '· LIVE' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div
              className="relative max-w-full max-h-full shadow-[0_12px_40px_rgba(0,0,0,0.65)] border border-[#232329] overflow-hidden bg-black flex items-center justify-center"
              style={{
                aspectRatio: `${dims.width} / ${dims.height}`,
                height: state.aspectRatio === '9:16' || state.aspectRatio === '4:5' ? '100%' : undefined,
                width: state.aspectRatio === '9:16' || state.aspectRatio === '4:5' ? undefined : '100%',
              }}
            >
              <canvas
                ref={canvasRef}
                width={dims.width}
                height={dims.height}
                data-testid="preview-canvas"
                className="w-full h-full block object-contain"
              />

              {/* Freehand Review Annotation Canvas Overlay */}
              {state.workspace === 'review' && (
                <canvas
                  ref={annotCanvasRef}
                  width={dims.width}
                  height={dims.height}
                  onPointerDown={handleAnnotDown}
                  onPointerMove={handleAnnotMove}
                  onPointerUp={handleAnnotUp}
                  onPointerCancel={handleAnnotUp}
                  className={`absolute inset-0 w-full h-full z-30 touch-none ${
                    state.annotationTool !== 'none' ? 'cursor-crosshair' : 'pointer-events-none'
                  }`}
                />
              )}

              {/* Dashed Shape Mask Preview Outline */}
              {activeSelectedVisual && activeSelectedVisual.transform.mask.shape !== 'none' && (
                <div
                  aria-hidden="true"
                  style={{
                    left: `${50 + activeSelectedVisual.transform.mask.offsetX}%`,
                    top: `${50 + activeSelectedVisual.transform.mask.offsetY}%`,
                    width: `${activeSelectedVisual.transform.mask.sizeX}%`,
                    height: `${activeSelectedVisual.transform.mask.sizeY}%`,
                    transform: 'translate(-50%, -50%)',
                    borderRadius:
                      activeSelectedVisual.transform.mask.shape === 'circle' ||
                      activeSelectedVisual.transform.mask.shape === 'ellipse'
                        ? '9999px'
                        : `${activeSelectedVisual.transform.mask.cornerRadius}px`,
                  }}
                  className="absolute border-2 border-dashed border-[#38BDF8] pointer-events-none z-15"
                />
              )}

              {/* Composition Grid Overlay */}
              {state.showGrid && (
                <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
                  <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
                  <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
                  <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
                  <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
                </div>
              )}

              {/* Broadcast Safe Margins */}
              {state.showSafeMargins && (
                <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
                  <div className="absolute inset-[5%] border border-dashed border-[#38BDF8]/55" />
                  <div className="absolute inset-[10%] border border-dashed border-[#B4FF39]/60" />
                </div>
              )}

              {/* Rulers & Crosshair Guides */}
              {state.showRulers && (
                <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[#B4FF39]/40" />
                  <div className="absolute top-1/2 left-0 right-0 h-px bg-[#B4FF39]/40" />
                  <div className="absolute top-0 left-0 right-0 h-3.5 bg-black/55 border-b border-white/15 flex justify-between px-2 text-[9px] font-mono text-[#9A9AA6]">
                    <span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span>
                  </div>
                </div>
              )}

              {/* Interactive Before / After Split Slider Handle */}
              {(state.beforeAfterSplit || state.compareMode === 'split') && (
                <div
                  role="slider"
                  aria-label="Before and after split divider"
                  aria-valuemin={5}
                  aria-valuemax={95}
                  aria-valuenow={Math.round(state.splitScreenPosition * 100)}
                  tabIndex={0}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setGizmoDrag({
                      mode: 'split',
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: 0,
                      origY: 0,
                      origScale: 1,
                      origRot: 0,
                    });
                  }}
                  style={{ left: `${state.splitScreenPosition * 100}%` }}
                  className="absolute top-0 bottom-0 -ml-3 w-6 cursor-ew-resize flex items-center justify-center z-20"
                >
                  <div className="w-6 h-6 rounded-full bg-[#B4FF39] text-[#0B0B0D] flex items-center justify-center shadow-md">
                    <SplitSquareHorizontal className="w-3.5 h-3.5" />
                  </div>
                </div>
              )}

              {/* On-Canvas Interactive Transform Gizmo */}
              {activeSelectedVisual &&
                !state.beforeAfterSplit &&
                state.compareMode === 'off' &&
                state.workspace !== 'review' && (
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setGizmoDrag({
                        mode: 'move',
                        startX: e.clientX,
                        startY: e.clientY,
                        origX: activeSelectedVisual.transform.x,
                        origY: activeSelectedVisual.transform.y,
                        origScale: activeSelectedVisual.transform.scale,
                        origRot: activeSelectedVisual.transform.rotation,
                      });
                    }}
                    style={{
                      left: `calc(50% + ${(gizmoX / 720) * 100 * (dims.height / dims.width)}%)`,
                      top: `calc(50% + ${(gizmoY / 720) * 100}%)`,
                      transform: `translate(-50%, -50%) rotate(${gizmoRot}deg) scale(${Math.min(1.4, Math.max(0.35, gizmoScale))})`,
                    }}
                    className={`absolute border border-[#B4FF39]/80 cursor-move z-10 ${
                      activeSelectedVisual.type === 'text'
                        ? 'w-[52%] h-[18%]'
                        : 'w-[78%] h-[78%]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-label="Scale layer handle"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setGizmoDrag({
                          mode: 'scale',
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: activeSelectedVisual.transform.x,
                          origY: activeSelectedVisual.transform.y,
                          origScale: activeSelectedVisual.transform.scale,
                          origRot: activeSelectedVisual.transform.rotation,
                        });
                      }}
                      className="absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-xs bg-[#B4FF39] border border-[#0B0B0D] cursor-nwse-resize"
                    />
                    <span className="absolute -left-1.5 -top-1.5 w-2.5 h-2.5 rounded-xs bg-[#B4FF39] border border-[#0B0B0D] pointer-events-none" />
                    <span className="absolute -right-1.5 -top-1.5 w-2.5 h-2.5 rounded-xs bg-[#B4FF39] border border-[#0B0B0D] pointer-events-none" />
                    <span className="absolute -left-1.5 -bottom-1.5 w-2.5 h-2.5 rounded-xs bg-[#B4FF39] border border-[#0B0B0D] pointer-events-none" />

                    <button
                      type="button"
                      aria-label="Rotate layer handle"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setGizmoDrag({
                          mode: 'rotate',
                          startX: e.clientX,
                          startY: e.clientY,
                          origX: activeSelectedVisual.transform.x,
                          origY: activeSelectedVisual.transform.y,
                          origScale: activeSelectedVisual.transform.scale,
                          origRot: activeSelectedVisual.transform.rotation,
                        });
                      }}
                      className="absolute left-1/2 -translate-x-1/2 -top-6 w-4.5 h-4.5 rounded-full bg-[#121216] border border-[#B4FF39] text-[#B4FF39] flex items-center justify-center cursor-grab"
                    >
                      <RotateCw className="w-2.5 h-2.5" />
                    </button>
                  </div>
                )}
            </div>
          )}
        </div>

        {/* Transport & Timecode Bar */}
        <div
          dir="ltr"
          className="h-11 shrink-0 px-4 bg-[#121216] border-t border-[#232329] flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-2 font-mono tabular-nums text-[12px] shrink-0">
            <span data-testid="playhead-timecode" className="text-[#B4FF39] font-semibold">
              {formatTimecode(state.currentTime, state.fps)}
            </span>
            <span className="text-[#565664]">/</span>
            <span className="text-[#8E8E9B]">{formatTimecode(state.duration, state.fps)}</span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_TIME', time: 0 })}
              aria-label="Jump to start"
              className="p-1.5 rounded text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#1E1E26] cursor-pointer transition-colors"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'STEP_FRAME', delta: -1 })}
              aria-label="Step back 1 frame"
              title="Previous Frame (Left Arrow)"
              className="p-1.5 rounded text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#1E1E26] cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'TOGGLE_PLAY' })}
              aria-label={state.isPlaying ? 'Pause playback' : 'Start playback'}
              title="Play / Pause (Space)"
              className="w-8 h-8 rounded-full bg-[#F4F4F6] hover:bg-[#B4FF39] text-[#0B0B0D] flex items-center justify-center mx-1 cursor-pointer transition-colors"
            >
              {state.isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'STEP_FRAME', delta: 1 })}
              aria-label="Step forward 1 frame"
              title="Next Frame (Right Arrow)"
              className="p-1.5 rounded text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#1E1E26] cursor-pointer transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_TIME', time: state.duration })}
              aria-label="Jump to end"
              className="p-1.5 rounded text-[#9A9AA6] hover:text-[#F4F4F6] hover:bg-[#1E1E26] cursor-pointer transition-colors"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_IN_POINT', time: state.currentTime })}
              title="Mark In (I)"
              className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer transition-colors ${
                state.inPoint !== null
                  ? 'bg-[#B4FF39]/15 text-[#B4FF39]'
                  : 'bg-[#19191F] text-[#8E8E9B] hover:text-[#F4F4F6]'
              }`}
            >
              I
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_OUT_POINT', time: state.currentTime })}
              title="Mark Out (O)"
              className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer transition-colors ${
                state.outPoint !== null
                  ? 'bg-[#B4FF39]/15 text-[#B4FF39]'
                  : 'bg-[#19191F] text-[#8E8E9B] hover:text-[#F4F4F6]'
              }`}
            >
              O
            </button>
            <span className="text-[11px] font-mono tabular-nums text-[#8E8E9B] ml-1">
              {state.shuttleRate !== 1 ? `${state.shuttleRate}x` : `${state.fps}fps`}
            </span>
          </div>
        </div>
      </section>
    );
  }
);
PreviewMonitor.displayName = 'PreviewMonitor';
