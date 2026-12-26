import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  Film,
  Info,
  ListPlus,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import {
  estimateExportSizeMB,
  generateEdlFromClips,
  generateSrtFromClips,
} from '../../utils/editorMath';
import {
  computeExportRange,
  runClientExport,
  selectSupportedExportFormat,
  type ExportProgressInfo,
} from '../../utils/exportEngine';
import {
  formatEtaSeconds,
  isWebCodecsSupported,
  resolveEffectiveExportEngine,
  runWebCodecsExport,
} from '../../utils/webCodecsExporter';
import type { ExportConfig, RenderJob } from '../../types/editor';

interface ExportPanelProps {
  isModal?: boolean;
  onClose?: () => void;
}

const DELIVERY_PRESETS: Array<{ label: string; patch: Partial<ExportConfig>; aspect?: '16:9' | '9:16' }> = [
  {
    label: 'YouTube 4K',
    aspect: '16:9',
    patch: { resolution: '4K', fps: 30, format: 'MP4', codec: 'H.264', bitrateMbps: 42, bitrateMode: 'VBR', colorTag: 'Rec.709' },
  },
  {
    label: 'Reels / TikTok 1080p',
    aspect: '9:16',
    patch: { resolution: '1080p', fps: 60, format: 'MP4', codec: 'H.264', bitrateMbps: 18, bitrateMode: 'VBR', colorTag: 'sRGB' },
  },
  {
    label: 'Low Size Draft',
    patch: { resolution: '720p', fps: 24, format: 'WEBM', codec: 'VP9', bitrateMbps: 6, bitrateMode: 'CBR', colorTag: 'sRGB' },
  },
  {
    label: 'Cinema Master ProRes',
    patch: { resolution: '4K', fps: 24, format: 'MOV', codec: 'ProRes', bitrateMbps: 60, bitrateMode: 'CBR', colorTag: 'HDR10 Sim' },
  },
];

export const ExportPanel: React.FC<ExportPanelProps> = ({ isModal = false, onClose }) => {
  const { state, dispatch } = useEditor();
  const cfg = state.exportConfig;
  const isAr = state.language === 'ar';

  const [rendering, setRendering] = useState(false);
  const [progressInfo, setProgressInfo] = useState<ExportProgressInfo | null>(null);
  const [downloadResult, setDownloadResult] = useState<{
    url: string;
    filename: string;
    sizeMB: string;
    mimeType: string;
    engineLabel: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const userManuallyPickedMediaRecorderRef = useRef(false);

  const webCodecsAvailable = useMemo(() => isWebCodecsSupported(), []);
  const effectiveEngine = useMemo(
    () => resolveEffectiveExportEngine(cfg, webCodecsAvailable),
    [cfg.engine, cfg.format, webCodecsAvailable]
  );

  // Auto-upgrade saved projects on MP4/MOV to WebCodecs Hardware MP4 unless user explicitly picked MediaRecorder
  useEffect(() => {
    if (
      webCodecsAvailable &&
      !userManuallyPickedMediaRecorderRef.current &&
      (cfg.format === 'MP4' || cfg.format === 'MOV') &&
      cfg.engine === 'browser-mediarecorder'
    ) {
      dispatch({ type: 'UPDATE_EXPORT_CONFIG', patch: { engine: 'webcodecs-mp4' } });
    }
  }, [cfg.format, cfg.engine, webCodecsAvailable, dispatch]);

  const exportRange = useMemo(
    () => computeExportRange(state),
    [state.exportConfig.rangeMode, state.inPoint, state.outPoint, state.clips, state.duration]
  );
  const exportDuration = exportRange.duration;
  const estSizeMB = estimateExportSizeMB(cfg, exportDuration);

  const formatSupport = useMemo(
    () => selectSupportedExportFormat(cfg.format, true),
    [cfg.format]
  );

  // Hide MediaRecorder .webm fallback notice whenever WebCodecs Hardware MP4 or FFmpeg.wasm is active
  const showMediaRecorderFallbackNote =
    effectiveEngine === 'browser-mediarecorder' &&
    cfg.format !== 'Audio Only' &&
    Boolean(formatSupport.fallbackNoteEn || formatSupport.fallbackNoteAr);

  const executeExportPipeline = async (
    targetState: typeof state,
    onProg: (info: ExportProgressInfo) => void,
    signal: AbortSignal
  ) => {
    const targetEngine = resolveEffectiveExportEngine(targetState.exportConfig, webCodecsAvailable);
    if (targetEngine === 'webcodecs-mp4' && targetState.exportConfig.format !== 'Audio Only') {
      try {
        const res = await runWebCodecsExport(targetState, onProg, signal, {
          previewCanvas: () => previewCanvasRef.current,
        });
        return {
          ...res,
          engineLabel: 'WebCodecs Hardware MP4',
        };
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err;
        // Graceful fallback to fixed Canvas + MediaRecorder pipeline
        onProg({
          progress: 2,
          frame: 0,
          totalFrames: Math.max(1, Math.round(exportDuration * targetState.exportConfig.fps)),
          stage: isAr
            ? 'الانتقال تلقائياً إلى MediaRecorder...'
            : 'WebCodecs unavailable for this profile — falling back to MediaRecorder...',
        });
      }
    }

    const res = await runClientExport(targetState, onProg, signal, {
      previewCanvas: () => previewCanvasRef.current,
    });
    return {
      ...res,
      engineLabel:
        targetState.exportConfig.format === 'Audio Only'
          ? 'PCM WAV Audio Bus'
          : 'Canvas MediaRecorder',
    };
  };

  const handleStartRender = async () => {
    setErrorMsg(null);
    if (downloadResult) {
      URL.revokeObjectURL(downloadResult.url);
      setDownloadResult(null);
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRendering(true);
    setProgressInfo({
      progress: 1,
      frame: 0,
      totalFrames: Math.max(1, Math.round(exportDuration * cfg.fps)),
      elapsedSec: 0,
      totalDurationSec: exportDuration,
      stage:
        effectiveEngine === 'webcodecs-mp4'
          ? isAr
            ? 'تهيئة مسرّع العتاد WebCodecs MP4...'
            : 'Initializing Hardware WebCodecs (MP4)...'
          : isAr
            ? 'جاري تجهيز مقاطع الفيديو...'
            : 'Preparing & pre-rolling video sources...',
    });

    try {
      const result = await executeExportPipeline(
        state,
        (info) => setProgressInfo(info),
        controller.signal
      );
      if (!result.blob || result.blob.size === 0) {
        throw new Error('Export produced an empty video blob (0 bytes).');
      }
      const url = URL.createObjectURL(result.blob);
      const sizeMB = Math.max(0.01, result.blob.size / (1024 * 1024)).toFixed(2);
      setDownloadResult({
        url,
        filename: result.filename,
        sizeMB,
        mimeType: result.mimeType,
        engineLabel: result.engineLabel,
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setErrorMsg((err as Error).message || 'Render failed in this browser.');
      }
    } finally {
      setRendering(false);
    }
  };

  const handleAddToQueue = () => {
    const job: RenderJob = {
      id: `job-${Date.now().toString(36)}`,
      name: `${state.projectName}_${cfg.resolution}_${cfg.fps}fps`,
      aspectRatio: state.aspectRatio,
      config: { ...cfg },
      status: 'queued',
      progress: 0,
    };
    dispatch({ type: 'ADD_RENDER_JOB', job });
  };

  const handleRunQueue = async () => {
    const pending = state.renderQueue.filter((j) => j.status === 'queued');
    if (pending.length === 0) return;
    setRendering(true);
    for (const job of pending) {
      dispatch({ type: 'UPDATE_RENDER_JOB', jobId: job.id, patch: { status: 'rendering', progress: 5 } });
      try {
        const jobController = new AbortController();
        const res = await executeExportPipeline(
          { ...state, aspectRatio: job.aspectRatio, exportConfig: job.config },
          (info) =>
            dispatch({
              type: 'UPDATE_RENDER_JOB',
              jobId: job.id,
              patch: { progress: info.progress },
            }),
          jobController.signal
        );
        const url = URL.createObjectURL(res.blob);
        dispatch({
          type: 'UPDATE_RENDER_JOB',
          jobId: job.id,
          patch: {
            status: 'done',
            progress: 100,
            downloadUrl: url,
            filename: res.filename,
            sizeMB: Math.max(0.01, res.blob.size / (1024 * 1024)).toFixed(2),
          },
        });
      } catch {
        dispatch({ type: 'UPDATE_RENDER_JOB', jobId: job.id, patch: { status: 'error' } });
      }
    }
    setRendering(false);
  };

  const handleExportSrt = () => {
    const srt = generateSrtFromClips(state.clips);
    const blob = new Blob([srt || '1\n00:00:00,000 --> 00:00:03,000\nNo captions on timeline\n'], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.projectName}.srt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportEdl = () => {
    const edl = generateEdlFromClips(state.projectName, state.clips, state.fps);
    const blob = new Blob([edl], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.projectName}.edl`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dispatch({ type: 'SHOW_TOAST', message: 'Exported CMX 3600 Edit Decision List (.edl)' });
  };

  const handleExportXmlJson = () => {
    const payload = {
      schema: 'kinocut-fcpxml-compatible/1.0',
      projectName: state.projectName,
      fps: state.fps,
      aspectRatio: state.aspectRatio,
      colorTag: cfg.colorTag,
      audioSampleRate: cfg.audioSampleRate,
      tracks: state.tracks,
      clips: state.clips,
      markers: state.markers,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.projectName}_timeline_xml.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    dispatch({ type: 'SHOW_TOAST', message: 'Exported NLE XML-compatible timeline JSON' });
  };

  const content = (
    <div
      className={`${
        isModal
          ? 'w-full max-w-2xl bg-[#121216] border border-[#2A2A34] rounded-lg shadow-2xl overflow-hidden'
          : 'w-full max-w-4xl mx-auto bg-[#121216] border border-[#232329] rounded-lg overflow-hidden'
      }`}
    >
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-[#232329] flex items-center justify-between bg-[#15151B]">
        <div className="flex items-center gap-2.5">
          <Film className="w-4 h-4 text-[#B4FF39]" />
          <h2 className="text-[14px] font-semibold text-[#F4F4F6]">
            {isAr ? 'التصدير وقائمة الرندر الاحترافية' : 'Export Pro & Batch Render Queue'}
          </h2>
        </div>
        {isModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="p-1 rounded text-[#8E8E9B] hover:text-[#F4F4F6] hover:bg-[#23232C] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="p-5 space-y-4">
        {/* One-Click Delivery Presets */}
        <div className="grid grid-cols-4 gap-2">
          {DELIVERY_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                const autoEngine =
                  webCodecsAvailable && (p.patch.format === 'MP4' || p.patch.format === 'MOV')
                    ? ('webcodecs-mp4' as const)
                    : cfg.engine;
                if (autoEngine === 'webcodecs-mp4') userManuallyPickedMediaRecorderRef.current = false;
                dispatch({ type: 'UPDATE_EXPORT_CONFIG', patch: { ...p.patch, engine: autoEngine } });
                if (p.aspect) dispatch({ type: 'SET_ASPECT_RATIO', aspectRatio: p.aspect });
              }}
              className="py-1.5 px-2.5 rounded bg-[#181820] hover:bg-[#232330] border border-[#262632] hover:border-[#B4FF39]/60 text-[11px] font-medium text-[#D4D4DC] cursor-pointer transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-4">
          {/* Resolution */}
          <div className="space-y-1.5">
            <label className="block text-[11.5px] font-medium text-[#9A9AA6]">Resolution</label>
            <div className="grid grid-cols-4 gap-1.5">
              {(['720p', '1080p', '2K', '4K'] as ExportConfig['resolution'][]).map((res) => (
                <button
                  key={res}
                  type="button"
                  onClick={() => dispatch({ type: 'UPDATE_EXPORT_CONFIG', patch: { resolution: res } })}
                  className={`py-1.5 rounded text-[11.5px] font-mono cursor-pointer transition-colors ${
                    cfg.resolution === res
                      ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                      : 'bg-[#1A1A22] text-[#D4D4DC] hover:bg-[#242430]'
                  }`}
                >
                  {res}
                </button>
              ))}
            </div>
          </div>

          {/* Frame Rate */}
          <div className="space-y-1.5">
            <label className="block text-[11.5px] font-medium text-[#9A9AA6]">Frame Rate (FPS)</label>
            <div className="grid grid-cols-5 gap-1">
              {([24, 25, 30, 50, 60] as ExportConfig['fps'][]).map((fps) => (
                <button
                  key={fps}
                  type="button"
                  onClick={() => dispatch({ type: 'UPDATE_EXPORT_CONFIG', patch: { fps } })}
                  className={`py-1.5 rounded text-[11.5px] font-mono cursor-pointer transition-colors ${
                    cfg.fps === fps
                      ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                      : 'bg-[#1A1A22] text-[#D4D4DC] hover:bg-[#242430]'
                  }`}
                >
                  {fps}
                </button>
              ))}
            </div>
          </div>

          {/* Container Format */}
          <div className="space-y-1.5">
            <label className="block text-[11.5px] font-medium text-[#9A9AA6]">Format</label>
            <div className="grid grid-cols-5 gap-1">
              {(['MP4', 'MOV', 'WEBM', 'GIF', 'Audio Only'] as ExportConfig['format'][]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    const patch: Partial<ExportConfig> = { format: fmt };
                    if ((fmt === 'MP4' || fmt === 'MOV') && webCodecsAvailable && cfg.engine !== 'ffmpeg-wasm-hook') {
                      userManuallyPickedMediaRecorderRef.current = false;
                      patch.engine = 'webcodecs-mp4';
                      if (cfg.codec === 'VP9') patch.codec = 'H.264';
                    }
                    dispatch({ type: 'UPDATE_EXPORT_CONFIG', patch });
                  }}
                  className={`py-1.5 px-1 rounded text-[10.5px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    cfg.format === fmt
                      ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                      : 'bg-[#1A1A22] text-[#D4D4DC] hover:bg-[#242430]'
                  }`}
                >
                  {fmt === 'Audio Only' ? 'Audio' : fmt}
                </button>
              ))}
            </div>
          </div>

          {/* Video Codec */}
          <div className="space-y-1.5">
            <label htmlFor="export-codec-select" className="block text-[11.5px] font-medium text-[#9A9AA6]">
              Encoder Codec
            </label>
            <select
              id="export-codec-select"
              value={cfg.codec}
              onChange={(e) =>
                dispatch({
                  type: 'UPDATE_EXPORT_CONFIG',
                  patch: { codec: e.target.value as ExportConfig['codec'] },
                })
              }
              className="w-full bg-[#1A1A22] border border-[#2A2A34] rounded px-2.5 py-1.5 text-[12px] text-[#F4F4F6]"
            >
              <option value="H.264">H.264 / AVC (Universal)</option>
              <option value="H.265/HEVC">H.265 / HEVC (10-bit High Efficiency)</option>
              <option value="ProRes">Apple ProRes 422 HQ (Mastering)</option>
              <option value="VP9">VP9 WebM (Native Browser)</option>
            </select>
          </div>
        </div>

        {/* Pro Mastering Settings: Bitrate Mode, Audio Sample Rate, Color Tag, Burn-in Captions */}
        <div className="grid grid-cols-4 gap-3 pt-2 border-t border-[#232329]">
          <div className="space-y-1">
            <label className="block text-[10.5px] text-[#9A9AA6]">Bitrate Mode</label>
            <div className="grid grid-cols-2 gap-1">
              {(['VBR', 'CBR'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => dispatch({ type: 'UPDATE_EXPORT_CONFIG', patch: { bitrateMode: m } })}
                  className={`py-1 rounded text-[11px] font-mono cursor-pointer ${
                    cfg.bitrateMode === m
                      ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                      : 'bg-[#1A1A22] text-[#D4D4DC]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[10.5px] text-[#9A9AA6]">Audio Sample Rate</label>
            <select
              value={cfg.audioSampleRate}
              onChange={(e) =>
                dispatch({
                  type: 'UPDATE_EXPORT_CONFIG',
                  patch: { audioSampleRate: Number(e.target.value) as 44100 | 48000 },
                })
              }
              className="w-full bg-[#1A1A22] border border-[#2A2A34] rounded px-2 py-1 text-[11px] font-mono text-[#F4F4F6]"
            >
              <option value={48000}>48.0 kHz (Video)</option>
              <option value={44100}>44.1 kHz (Music)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-[10.5px] text-[#9A9AA6]">Color Space Tag</label>
            <select
              value={cfg.colorTag}
              onChange={(e) =>
                dispatch({
                  type: 'UPDATE_EXPORT_CONFIG',
                  patch: { colorTag: e.target.value as ExportConfig['colorTag'] },
                })
              }
              className="w-full bg-[#1A1A22] border border-[#2A2A34] rounded px-2 py-1 text-[11px] text-[#F4F4F6]"
            >
              <option value="Rec.709">Rec.709</option>
              <option value="sRGB">sRGB Web</option>
              <option value="HDR10 Sim">HDR10 Sim</option>
            </select>
          </div>

          <div className="space-y-1 flex flex-col justify-between">
            <span className="text-[10.5px] text-[#9A9AA6]">Captions</span>
            <label className="flex items-center justify-between px-2 py-1 rounded bg-[#1A1A22] border border-[#2A2A34] text-[11px] text-[#F4F4F6] cursor-pointer">
              <span>Burn-in</span>
              <input
                type="checkbox"
                checked={cfg.burnInCaptions}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_EXPORT_CONFIG',
                    patch: { burnInCaptions: e.target.checked },
                  })
                }
                className="accent-[#B4FF39]"
              />
            </label>
          </div>
        </div>

        {/* Bitrate & Export Range */}
        <div className="grid grid-cols-2 gap-4 pt-2 border-t border-[#232329]">
          <div className="space-y-1.5">
            <div className="flex justify-between text-[11.5px]">
              <span className="text-[#9A9AA6]">Target Bitrate ({cfg.bitrateMode})</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#F4F4F6]">
                {cfg.bitrateMbps} Mbps
              </span>
            </div>
            <input
              type="range"
              min={4}
              max={60}
              step={2}
              value={cfg.bitrateMbps}
              aria-label="Target bitrate Mbps"
              onChange={(e) =>
                dispatch({
                  type: 'UPDATE_EXPORT_CONFIG',
                  patch: { bitrateMbps: Number(e.target.value) },
                })
              }
              className="w-full nle-slider"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11.5px] text-[#9A9AA6]">Export Range & Engine</label>
            <div className="flex items-center gap-2">
              <select
                value={cfg.rangeMode}
                onChange={(e) =>
                  dispatch({
                    type: 'UPDATE_EXPORT_CONFIG',
                    patch: { rangeMode: e.target.value as ExportConfig['rangeMode'] },
                  })
                }
                aria-label="Export range"
                className="flex-1 bg-[#1A1A22] border border-[#2A2A34] rounded px-2 py-1.5 text-[11.5px] text-[#F4F4F6]"
              >
                <option value="full">Entire Timeline ({exportDuration.toFixed(1)}s)</option>
                <option value="in-out">In / Out Range</option>
              </select>
              <select
                value={cfg.engine}
                data-testid="export-engine-select"
                onChange={(e) => {
                  const nextEngine = e.target.value as ExportConfig['engine'];
                  userManuallyPickedMediaRecorderRef.current =
                    nextEngine === 'browser-mediarecorder';
                  dispatch({
                    type: 'UPDATE_EXPORT_CONFIG',
                    patch: { engine: nextEngine },
                  });
                }}
                aria-label="Render engine pipeline"
                className="flex-1 bg-[#1A1A22] border border-[#2A2A34] rounded px-2 py-1.5 text-[11.5px] text-[#F4F4F6]"
              >
                <option value="webcodecs-mp4" disabled={!webCodecsAvailable}>
                  {webCodecsAvailable
                    ? 'WebCodecs (Hardware MP4)'
                    : 'WebCodecs (Unavailable)'}
                </option>
                <option value="browser-mediarecorder">MediaRecorder (.webm Fallback)</option>
                <option value="ffmpeg-wasm-hook">FFmpeg.wasm Hook</option>
              </select>
            </div>
          </div>
        </div>

        {/* Summary Metrics Row */}
        <div
          dir="ltr"
          className="flex items-center justify-between px-4 py-2.5 rounded-md bg-[#0E0E13] border border-[#232329] text-[11.5px]"
        >
          <div className="flex items-center gap-3 font-mono tabular-nums text-[#9A9AA6]">
            <span>{state.aspectRatio}</span>
            <span>·</span>
            <span>{cfg.resolution} @ {cfg.fps}fps</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 text-[#D4D4DC]">
              {effectiveEngine === 'webcodecs-mp4' && <Cpu className="w-3 h-3 text-[#B4FF39]" />}
              {effectiveEngine === 'webcodecs-mp4'
                ? 'WebCodecs MP4'
                : effectiveEngine === 'ffmpeg-wasm-hook'
                  ? 'FFmpeg.wasm'
                  : 'MediaRecorder'}
            </span>
            <span>·</span>
            <span>{cfg.audioSampleRate / 1000}kHz</span>
          </div>
          <div className="font-mono tabular-nums text-[#F4F4F6]">
            Est. Size:{' '}
            <span data-testid="export-est-size" className="text-[#B4FF39] font-semibold">
              {estSizeMB} MB
            </span>
          </div>
        </div>

        {/* Browser Format Fallback Notice (ONLY shown when MediaRecorder fallback is active, hidden for WebCodecs/FFmpeg) */}
        {showMediaRecorderFallbackNote && (
          <div
            data-testid="export-format-note"
            className="flex items-start gap-2 px-3 py-2 rounded-md bg-[#1A1812] border border-amber-400/30 text-[11px] text-[#E4DFD3]"
          >
            <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>{isAr ? formatSupport.fallbackNoteAr : formatSupport.fallbackNoteEn}</span>
          </div>
        )}

        {/* Progress Bar + Real-Time Export Frame Preview Canvas + ETA */}
        {progressInfo && (
          <div className="p-3 rounded-md bg-[#16161E] border border-[#2A2A34] flex items-center gap-3.5">
            {cfg.format !== 'Audio Only' && (
              <div className="w-[128px] aspect-video rounded overflow-hidden bg-black border border-[#2C2C38] shrink-0 flex items-center justify-center">
                <canvas
                  ref={previewCanvasRef}
                  width={320}
                  height={180}
                  data-testid="export-preview-canvas"
                  className="w-full h-full object-contain block"
                />
              </div>
            )}
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11.5px]">
                <span className="text-[#D4D4DC] truncate">{progressInfo.stage}</span>
                <span className="font-mono tabular-nums text-[#B4FF39] shrink-0">
                  {progressInfo.progress}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#0B0B0D] overflow-hidden">
                <div
                  style={{ width: `${progressInfo.progress}%` }}
                  className="h-full bg-[#B4FF39] transition-all duration-150"
                />
              </div>
              <div
                dir="ltr"
                className="flex items-center justify-between text-[10.5px] font-mono tabular-nums text-[#8E8E9B]"
              >
                <span>
                  Frame {progressInfo.frame} / {progressInfo.totalFrames}
                </span>
                <span>
                  {progressInfo.etaSec !== undefined && progressInfo.progress < 100
                    ? `ETA ${formatEtaSeconds(progressInfo.etaSec)}`
                    : progressInfo.totalDurationSec !== undefined
                      ? `${(progressInfo.elapsedSec ?? 0).toFixed(1)}s / ${progressInfo.totalDurationSec.toFixed(1)}s`
                      : ''}
                </span>
              </div>
            </div>
          </div>
        )}

        {errorMsg && <p className="text-[12px] text-rose-400">{errorMsg}</p>}

        {/* Download Ready Card */}
        {downloadResult && (
          <div
            data-testid="export-complete-card"
            className="flex items-center justify-between p-3 rounded-md bg-[#172113] border border-[#B4FF39]/40"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-[#B4FF39] shrink-0" />
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-[#F4F4F6] truncate">
                  {downloadResult.filename}
                </div>
                <div className="text-[10.5px] font-mono text-[#A6D65B]">
                  {downloadResult.engineLabel} · {downloadResult.sizeMB} MB · {downloadResult.mimeType}
                </div>
              </div>
            </div>
            <a
              href={downloadResult.url}
              download={downloadResult.filename}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#B4FF39] text-[#0B0B0D] text-[12px] font-semibold hover:bg-[#c5ff66] shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download File
            </a>
          </div>
        )}

        {/* Batch Render Queue */}
        {state.renderQueue.length > 0 && (
          <div className="p-3 rounded-md bg-[#0E0E13] border border-[#232329] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-[#F4F4F6]">
                Render Queue ({state.renderQueue.length})
              </span>
              <button
                type="button"
                disabled={rendering || !state.renderQueue.some((j) => j.status === 'queued')}
                onClick={() => void handleRunQueue()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#B4FF39] hover:bg-[#c5ff66] text-[#0B0B0D] text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
              >
                <Play className="w-3 h-3 fill-current" />
                Render All Queued
              </button>
            </div>
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {state.renderQueue.map((job) => (
                <div
                  key={job.id}
                  className="px-2.5 py-1.5 rounded bg-[#16161E] border border-[#232329] flex items-center justify-between gap-2 text-[11px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-[#F4F4F6] truncate">{job.name}</div>
                    <div className="text-[10px] font-mono text-[#8E8E9B]">
                      {job.aspectRatio} · {job.config.resolution} · {job.status} ({job.progress}%)
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {job.downloadUrl && (
                      <a
                        href={job.downloadUrl}
                        download={job.filename}
                        className="px-2 py-0.5 rounded bg-[#B4FF39] text-[#0B0B0D] font-semibold text-[10px]"
                      >
                        Download
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'REMOVE_RENDER_JOB', jobId: job.id })}
                      className="text-[#7C7C8A] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer Actions: SRT, EDL, XML JSON, Add to Queue, Render & Export */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#232329]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportSrt}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#1A1A22] hover:bg-[#242430] border border-[#2A2A34] text-[11px] font-medium text-[#D4D4DC] cursor-pointer"
            >
              <Captions className="w-3.5 h-3.5" />
              .SRT
            </button>
            <button
              type="button"
              onClick={handleExportEdl}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#1A1A22] hover:bg-[#242430] border border-[#2A2A34] text-[11px] font-medium text-[#D4D4DC] cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5 text-[#B4FF39]" />
              Export EDL
            </button>
            <button
              type="button"
              onClick={handleExportXmlJson}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#1A1A22] hover:bg-[#242430] border border-[#2A2A34] text-[11px] font-medium text-[#D4D4DC] cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5 text-[#38BDF8]" />
              XML JSON
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAddToQueue}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#1F1F29] hover:bg-[#2B2B38] border border-[#2F2F3D] text-[11.5px] font-medium text-[#F4F4F6] cursor-pointer"
            >
              <ListPlus className="w-3.5 h-3.5 text-[#B4FF39]" />
              Add to Queue
            </button>
            {rendering && (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="px-3 py-1.5 rounded bg-[#22222C] hover:bg-[#2D2D3A] text-[11.5px] font-medium text-[#D4D4DC] cursor-pointer"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={rendering}
              onClick={handleStartRender}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-[#B4FF39] hover:bg-[#c5ff66] text-[#0B0B0D] text-[12px] font-semibold disabled:opacity-50 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              {rendering ? 'Rendering...' : 'Render & Export'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (isModal) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export Video"
        className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      >
        {content}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 bg-[#0B0B0D] flex items-start justify-center">
      {content}
    </div>
  );
};
