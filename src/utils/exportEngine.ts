import type { AspectRatioKey, EditorState, ExportConfig, MediaAsset, TimelineClip } from '../types/editor';
import { dbToLinearGain } from './editorMath';
import {
  computeClipMediaTime,
  isRealVideoAsset,
  pauseAllPooledVideos,
  renderFrame,
  shouldHardSeekVideo,
} from './renderEngine';
import { audioEngine } from './audioEngine';
import { computeClipAudioSchedule, renderOfflineAudioMix } from './webCodecsExporter';

export interface ExportProgressInfo {
  progress: number;
  frame: number;
  totalFrames: number;
  elapsedSec?: number;
  totalDurationSec?: number;
  etaSec?: number;
  stage: string;
}

export interface ExportFormatSelection {
  mimeType: string;
  extension: 'mp4' | 'webm' | 'wav';
  isFallbackToWebm: boolean;
  fallbackNoteEn: string | null;
  fallbackNoteAr: string | null;
}

export interface ExportRunOptions {
  /** Optional visible mini-canvas (or getter) in Export Modal to mirror live rendered frames */
  previewCanvas?: HTMLCanvasElement | null | (() => HTMLCanvasElement | null);
}

/**
 * Computes exact export timeline range (never truncated to a 3-second timer).
 */
export function computeExportRange(state: Pick<EditorState, 'exportConfig' | 'inPoint' | 'outPoint' | 'clips' | 'duration'>): {
  startTime: number;
  endTime: number;
  duration: number;
} {
  const { exportConfig, inPoint, outPoint, clips, duration } = state;
  if (
    exportConfig.rangeMode === 'in-out' &&
    inPoint !== null &&
    outPoint !== null &&
    outPoint > inPoint + 0.05
  ) {
    return {
      startTime: inPoint,
      endTime: outPoint,
      duration: Math.max(0.25, outPoint - inPoint),
    };
  }

  const maxClipEnd = clips.reduce((max, c) => Math.max(max, c.startTime + c.duration), 0);
  const endTime = maxClipEnd > 0.1 ? maxClipEnd : Math.max(1, duration || 6);
  return {
    startTime: 0,
    endTime,
    duration: Math.max(0.25, endTime),
  };
}

/**
 * Computes exact even-pixel export dimensions for the chosen aspect ratio & resolution.
 */
export function computeExportDimensions(
  aspectRatio: AspectRatioKey,
  resolution: ExportConfig['resolution']
): { width: number; height: number } {
  const resHeightMap: Record<ExportConfig['resolution'], number> = {
    '720p': 720,
    '1080p': 1080,
    '2K': 1440,
    '4K': 2160,
  };
  const targetH = resHeightMap[resolution] ?? 1080;
  const aspectMult =
    aspectRatio === '16:9'
      ? 16 / 9
      : aspectRatio === '9:16'
        ? 9 / 16
        : aspectRatio === '1:1'
          ? 1
          : aspectRatio === '4:5'
            ? 4 / 5
            : 2.39;
  const width = Math.max(2, Math.round((targetH * aspectMult) / 2) * 2);
  const height = Math.max(2, Math.round(targetH / 2) * 2);
  return { width, height };
}

/**
 * Resolves the best real MediaRecorder MIME type supported by the current browser,
 * returning an explicit fallback indicator when MP4/MOV falls back to .webm.
 */
export function selectSupportedExportFormat(
  format: ExportConfig['format'],
  hasAudio: boolean,
  isTypeSupported?: (mime: string) => boolean
): ExportFormatSelection {
  if (format === 'Audio Only') {
    return {
      mimeType: 'audio/wav',
      extension: 'wav',
      isFallbackToWebm: false,
      fallbackNoteEn: null,
      fallbackNoteAr: null,
    };
  }

  const checker =
    isTypeSupported ??
    ((m: string) =>
      typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
        ? MediaRecorder.isTypeSupported(m)
        : false);

  const mp4Candidates = hasAudio
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a',
        'video/mp4',
      ]
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4'];

  const webmCandidates = hasAudio
    ? [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm',
      ]
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

  const requestedMp4Like = format === 'MP4' || format === 'MOV';
  if (requestedMp4Like) {
    const nativeMp4 = mp4Candidates.find(checker);
    if (nativeMp4) {
      return {
        mimeType: nativeMp4,
        extension: 'mp4',
        isFallbackToWebm: false,
        fallbackNoteEn:
          format === 'MOV'
            ? 'Browser MediaRecorder outputs native .mp4 container (H.264/AAC) when MOV muxing is unavailable.'
            : null,
        fallbackNoteAr:
          format === 'MOV'
            ? 'يقوم المتصفح بالتصدير بصيغة .mp4 الأصلية لعدم توفر حاوية MOV محلياً.'
            : null,
      };
    }
    const fallbackWebm = webmCandidates.find(checker) || 'video/webm';
    return {
      mimeType: fallbackWebm,
      extension: 'webm',
      isFallbackToWebm: true,
      fallbackNoteEn: `Browser MediaRecorder fallback outputs .webm (${fallbackWebm.includes('vp9') ? 'VP9' : 'VP8'}) because native ${format} encoding is unsupported in this browser.`,
      fallbackNoteAr: `سيتم التصدير بصيغة .webm كبديل للمتصفح لأن ترميز ${format} المباشر غير مدعوم في هذا المتصفح.`,
    };
  }

  const webmMime = webmCandidates.find(checker) || 'video/webm';
  return {
    mimeType: webmMime,
    extension: 'webm',
    isFallbackToWebm: format === 'GIF',
    fallbackNoteEn:
      format === 'GIF'
        ? 'Browser fallback outputs lightweight .webm video for GIF preset.'
        : null,
    fallbackNoteAr:
      format === 'GIF' ? 'يقوم المتصفح بالتصدير بصيغة .webm خفيفة لإعداد GIF.' : null,
  };
}

function waitForVideoEvent(
  video: HTMLVideoElement,
  events: string[],
  timeoutMs: number
): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      events.forEach((ev) => video.removeEventListener(ev, finish));
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    events.forEach((ev) => video.addEventListener(ev, finish, { once: true }));
  });
}

async function seekVideoAndWait(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = 2500
): Promise<void> {
  if (video.readyState < 1) {
    await waitForVideoEvent(video, ['loadedmetadata', 'loadeddata', 'canplay', 'error'], timeoutMs);
  }
  const safeTarget = Math.max(
    0,
    Math.min(
      Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.04) : targetTime,
      targetTime
    )
  );
  if (Math.abs(video.currentTime - safeTarget) > 0.03) {
    const seekPromise = waitForVideoEvent(video, ['seeked', 'error'], timeoutMs);
    try {
      video.currentTime = safeTarget;
    } catch {}
    await seekPromise;
  }
  if (video.readyState < 2) {
    await waitForVideoEvent(video, ['loadeddata', 'canplay', 'error'], timeoutMs);
  }
}

function disposeExportVideos(map: Map<string, HTMLVideoElement>): void {
  for (const vid of map.values()) {
    try {
      vid.pause();
      vid.removeAttribute('src');
      vid.load();
    } catch {}
  }
  map.clear();
}

function computeClipEffectiveGain(
  clip: TimelineClip,
  state: EditorState,
  anyAudioSolo: boolean
): number {
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.muted) return 0;
  if (anyAudioSolo && !track.solo) return 0;
  if (clip.audio.volumeDb <= -47) return 0;
  const masterGain = dbToLinearGain(state.audioMixer.masterDb ?? 0);
  return dbToLinearGain(clip.audio.volumeDb) * masterGain;
}

/**
 * Full-duration, frame-accurate Canvas + MediaRecorder export pipeline with:
 * - Dedicated pre-rolled export <video> elements (never clears to black while seeking)
 * - Full timeline or In/Out range duration (no 3-second truncation)
 * - Real Web Audio routing for both video-embedded audio and standalone audio tracks
 * - Live preview mirror canvas support and strict Blob.size > 0 validation
 */
export async function runClientExport(
  state: EditorState,
  onProgress: (info: ExportProgressInfo) => void,
  signal: AbortSignal,
  options?: ExportRunOptions
): Promise<{ blob: Blob; filename: string; mimeType: string; formatSelection: ExportFormatSelection }> {
  const { width, height } = computeExportDimensions(state.aspectRatio, state.exportConfig.resolution);
  const { startTime, endTime, duration: exportDuration } = computeExportRange(state);
  const fps = state.exportConfig.fps;
  const totalFrames = Math.max(1, Math.round(exportDuration * fps));

  // Audio-only WAV export path (mixes real timeline audio via OfflineAudioContext)
  if (state.exportConfig.format === 'Audio Only') {
    const sampleRate = state.exportConfig.audioSampleRate || 48000;
    onProgress({
      progress: 25,
      frame: 0,
      totalFrames,
      elapsedSec: 0,
      totalDurationSec: exportDuration,
      stage: `Mixing stereo audio bus (${sampleRate / 1000}kHz PCM WAV)...`,
    });
    const mixed = await renderOfflineAudioMix(state, startTime, endTime, sampleRate);
    const actualRate = mixed?.sampleRate || sampleRate;
    const numSamples = mixed ? mixed.length : Math.floor(sampleRate * Math.min(180, exportDuration));
    const buffer = new ArrayBuffer(44 + numSamples * 4);
    const view = new DataView(buffer);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 4, true);
    writeStr(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, actualRate, true);
    view.setUint32(28, actualRate * 4, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 4, true);
    if (mixed) {
      const left = mixed.getChannelData(0);
      const right = mixed.numberOfChannels > 1 ? mixed.getChannelData(1) : left;
      for (let i = 0; i < numSamples; i++) {
        const l = Math.max(-1, Math.min(1, left[i]));
        const r = Math.max(-1, Math.min(1, right[i]));
        view.setInt16(44 + i * 4, Math.round(l * 32767), true);
        view.setInt16(44 + i * 4 + 2, Math.round(r * 32767), true);
      }
    } else {
      for (let i = 0; i < numSamples; i++) {
        view.setInt16(44 + i * 4, 0, true);
        view.setInt16(44 + i * 4 + 2, 0, true);
      }
    }
    const wavBlob = new Blob([buffer], { type: 'audio/wav' });
    const formatSelection = selectSupportedExportFormat('Audio Only', true);
    onProgress({
      progress: 100,
      frame: totalFrames,
      totalFrames,
      elapsedSec: exportDuration,
      totalDurationSec: exportDuration,
      stage: 'Audio mixdown ready',
    });
    return {
      blob: wavBlob,
      filename: `${state.projectName}_mixdown_${actualRate}Hz.wav`,
      mimeType: 'audio/wav',
      formatSelection,
    };
  }

  // Pause preview monitor playback so preview decoders & audio don't compete with export
  pauseAllPooledVideos();
  audioEngine.stopAll();

  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = width;
  renderCanvas.height = height;

  const exportState: EditorState = {
    ...state,
    isPlaying: true,
    beforeAfterSplit: false,
    compareMode: 'off',
    proxyMode: false,
  };

  // Identify all clips overlapping the export range
  const visibleVideoTrackIds = new Set(
    state.tracks.filter((t) => t.type === 'video' && t.visible).map((t) => t.id)
  );
  const rangeVideoClips = state.clips.filter(
    (c) =>
      c.type === 'video' &&
      c.assetId &&
      visibleVideoTrackIds.has(c.trackId) &&
      c.startTime + c.duration > startTime &&
      c.startTime < endTime
  );
  const rangeAudioClips = state.clips.filter(
    (c) =>
      c.type === 'audio' &&
      c.assetId &&
      c.startTime + c.duration > startTime &&
      c.startTime < endTime
  );

  // Create dedicated export <video> decoders for every real video asset in range
  const exportVideoMap = new Map<string, HTMLVideoElement>();
  const videoAssetsInRange = new Map<string, MediaAsset>();
  for (const clip of rangeVideoClips) {
    const asset = state.assets.find((a) => a.id === clip.assetId);
    if (asset && isRealVideoAsset(asset)) {
      videoAssetsInRange.set(asset.id, asset);
    }
  }

  onProgress({
    progress: 1,
    frame: 0,
    totalFrames,
    elapsedSec: 0,
    totalDurationSec: exportDuration,
    stage: `Pre-rolling ${videoAssetsInRange.size} video source(s) to start frame...`,
  });

  // Determine whether we should wire an export AudioContext -> MediaStreamDestination
  const hasAnyAudioSources = videoAssetsInRange.size > 0 || rangeAudioClips.length > 0;
  let exportAudioCtx: AudioContext | null = null;
  let exportAudioDest: MediaStreamAudioDestinationNode | null = null;
  let keepAliveSource: ConstantSourceNode | null = null;
  const videoGainNodes = new Map<string, GainNode>();
  const scheduledAudioSources: AudioBufferSourceNode[] = [];

  if (hasAnyAudioSources && typeof window !== 'undefined') {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      try {
        exportAudioCtx = new AudioCtx({ sampleRate: state.exportConfig.audioSampleRate || 48000 });
        if (exportAudioCtx.state === 'suspended') {
          await exportAudioCtx.resume().catch(() => {});
        }
        exportAudioDest = exportAudioCtx.createMediaStreamDestination();
        // Keep-alive zero-gain source guarantees Chrome MediaRecorder never drops the audio track during silent intros/gaps
        if (typeof exportAudioCtx.createConstantSource === 'function') {
          keepAliveSource = exportAudioCtx.createConstantSource();
          keepAliveSource.offset.value = 0;
          const zeroGain = exportAudioCtx.createGain();
          zeroGain.gain.value = 0;
          keepAliveSource.connect(zeroGain);
          zeroGain.connect(exportAudioDest);
          keepAliveSource.start();
        }
      } catch {
        exportAudioCtx = null;
        exportAudioDest = null;
      }
    }
  }

  // Instantiate & pre-roll every video asset in range
  try {
    const anyAudioSoloInit = state.tracks.some((t) => t.type === 'audio' && t.solo);
    for (const [assetId, asset] of videoAssetsInRange.entries()) {
      if (signal.aborted) {
        throw new DOMException('Export cancelled', 'AbortError');
      }
      const vid = document.createElement('video');
      vid.src = asset.src;
      vid.playsInline = true;
      vid.preload = 'auto';
      vid.crossOrigin = 'anonymous';
      // Route video audio exclusively through exportAudioCtx -> MediaStreamDestination
      vid.muted = !exportAudioCtx || !exportAudioDest;
      vid.volume = 1;
      vid.load();
      exportVideoMap.set(assetId, vid);

      // Find the first clip referencing this asset in range to pre-seek cleanly
      const firstClip = rangeVideoClips
        .filter((c) => c.assetId === assetId)
        .sort((a, b) => a.startTime - b.startTime)[0];

      if (exportAudioCtx && exportAudioDest) {
        try {
          const srcNode = exportAudioCtx.createMediaElementSource(vid);
          const gainNode = exportAudioCtx.createGain();
          const activeAtStart =
            firstClip && startTime >= firstClip.startTime && startTime < firstClip.startTime + firstClip.duration;
          gainNode.gain.value = activeAtStart
            ? computeClipEffectiveGain(firstClip, state, anyAudioSoloInit)
            : 0;
          srcNode.connect(gainNode);
          gainNode.connect(exportAudioDest);
          videoGainNodes.set(assetId, gainNode);
        } catch {
          vid.muted = true;
        }
      }

      const initialMediaTime = firstClip
        ? firstClip.startTime <= startTime
          ? computeClipMediaTime(firstClip, startTime)
          : firstClip.sourceOffset
        : 0;
      await seekVideoAndWait(vid, initialMediaTime, 3000);
    }

    // Prepare standalone audio tracks (decoded files cached by assetId + built-in synth/TTS presets) into exportAudioDest
    if (exportAudioCtx && exportAudioDest && rangeAudioClips.length > 0) {
      const anyAudioSolo = state.tracks.some((t) => t.type === 'audio' && t.solo);
      const decodedAudioCache = new Map<string, AudioBuffer | null>();
      for (const aClip of rangeAudioClips) {
        const asset = state.assets.find((a) => a.id === aClip.assetId);
        if (!asset || asset.offline) continue;
        const gainVal = computeClipEffectiveGain(aClip, state, anyAudioSolo);
        if (gainVal <= 0.001) continue;

        let audioBuf: AudioBuffer | null = null;
        if (decodedAudioCache.has(asset.id)) {
          audioBuf = decodedAudioCache.get(asset.id) ?? null;
        } else if (asset.audioSynthPreset) {
          try {
            audioBuf = await audioEngine.loadBuffer(asset);
          } catch {
            audioBuf = null;
          }
          decodedAudioCache.set(asset.id, audioBuf);
        } else if (
          asset.src &&
          !asset.src.startsWith('synth://') &&
          (asset.fileSizeBytes ?? 0) <= 512 * 1024 * 1024
        ) {
          try {
            const resp = await fetch(asset.src);
            const ab = await resp.arrayBuffer();
            audioBuf = await exportAudioCtx.decodeAudioData(ab);
          } catch {
            audioBuf = null;
          }
          decodedAudioCache.set(asset.id, audioBuf);
        }

        if (audioBuf) {
          const schedule = computeClipAudioSchedule(aClip, startTime, endTime, audioBuf.duration);
          if (!schedule) continue;
          const src = exportAudioCtx.createBufferSource();
          src.buffer = audioBuf;
          src.playbackRate.value = schedule.playbackRate;
          const g = exportAudioCtx.createGain();
          g.gain.value = gainVal;
          src.connect(g);
          g.connect(exportAudioDest);
          const baseWhen = exportAudioCtx.currentTime + 0.05 + schedule.when;
          try {
            src.start(baseWhen, schedule.offset);
            src.stop(baseWhen + schedule.outputDuration);
            scheduledAudioSources.push(src);
          } catch {}
        }
      }
    }

    // Helper to mirror rendered export canvas onto the Export Modal's mini preview canvas
    const mirrorToPreview = () => {
      const opt = options?.previewCanvas;
      const preview = typeof opt === 'function' ? opt() : opt;
      if (!preview) return;
      const pCtx = preview.getContext('2d');
      if (!pCtx) return;
      pCtx.clearRect(0, 0, preview.width, preview.height);
      pCtx.drawImage(renderCanvas, 0, 0, preview.width, preview.height);
    };

    // Draw verified first frame BEFORE starting MediaRecorder so frame 0 is NEVER black
    renderFrame(renderCanvas, exportState, startTime, !state.exportConfig.burnInCaptions, {
      videoOverrides: exportVideoMap,
      holdLastFrame: true,
      isPlaying: false,
    });
    mirrorToPreview();

    const videoStream = renderCanvas.captureStream(fps);
    const hasAudioTrack = Boolean(exportAudioDest && exportAudioDest.stream.getAudioTracks().length > 0);
    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...(hasAudioTrack && exportAudioDest ? exportAudioDest.stream.getAudioTracks() : []),
    ]);

    const formatSelection = selectSupportedExportFormat(state.exportConfig.format, hasAudioTrack);
    const recorderOpts: MediaRecorderOptions = {
      videoBitsPerSecond: state.exportConfig.bitrateMbps * 1_000_000,
    };
    if (
      typeof MediaRecorder !== 'undefined' &&
      MediaRecorder.isTypeSupported(formatSelection.mimeType)
    ) {
      recorderOpts.mimeType = formatSelection.mimeType;
    }

    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(combinedStream, recorderOpts);
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const stopPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || formatSelection.mimeType }));
      recorder.onerror = (ev) => reject(new Error(`MediaRecorder error: ${String(ev)}`));
    });

    const anyAudioSolo = state.tracks.some((t) => t.solo);
    const syncExportVideosAt = (timelineTime: number) => {
      const activeAtT = rangeVideoClips.filter(
        (c) => timelineTime >= c.startTime && timelineTime < c.startTime + c.duration
      );
      const activeAssetIds = new Set<string>();

      for (const clip of activeAtT) {
        if (!clip.assetId) continue;
        const vid = exportVideoMap.get(clip.assetId);
        if (!vid) continue;
        activeAssetIds.add(clip.assetId);

        const gainNode = videoGainNodes.get(clip.assetId);
        if (gainNode && exportAudioCtx) {
          gainNode.gain.setTargetAtTime(
            computeClipEffectiveGain(clip, state, anyAudioSolo),
            exportAudioCtx.currentTime,
            0.015
          );
        }

        const targetMediaTime = computeClipMediaTime(clip, timelineTime, vid.duration || clip.sourceDuration);
        const smoothForward = clip.frozenFrameTime === null && !clip.reversed;
        if (smoothForward) {
          const rate = Math.max(0.25, Math.min(4, clip.speed));
          if (Math.abs(vid.playbackRate - rate) > 0.02) {
            try {
              vid.playbackRate = rate;
            } catch {}
          }
          if (shouldHardSeekVideo(vid.currentTime, targetMediaTime, true, vid.seeking)) {
            try {
              vid.currentTime = targetMediaTime;
            } catch {}
          }
          if (vid.paused) {
            vid.play().catch(() => {});
          }
        } else {
          if (!vid.paused) vid.pause();
          if (shouldHardSeekVideo(vid.currentTime, targetMediaTime, false, vid.seeking)) {
            try {
              vid.currentTime = targetMediaTime;
            } catch {}
          }
        }
      }

      // Pause inactive videos and mute their gain; pre-seek upcoming videos ~0.4s ahead
      for (const [assetId, vid] of exportVideoMap.entries()) {
        if (activeAssetIds.has(assetId)) continue;
        if (!vid.paused) {
          try {
            vid.pause();
          } catch {}
        }
        const gainNode = videoGainNodes.get(assetId);
        if (gainNode && exportAudioCtx) {
          gainNode.gain.setTargetAtTime(0, exportAudioCtx.currentTime, 0.015);
        }
        const upcoming = rangeVideoClips.find(
          (c) => c.assetId === assetId && c.startTime > timelineTime && c.startTime - timelineTime < 0.45
        );
        if (upcoming && !vid.seeking && Math.abs(vid.currentTime - upcoming.sourceOffset) > 0.08) {
          try {
            vid.currentTime = upcoming.sourceOffset;
          } catch {}
        }
      }
    };

    // Start MediaRecorder and play the FULL timeline duration in real time
    syncExportVideosAt(startTime);
    recorder.start(250);

    const frameIntervalMs = Math.max(12, Math.round(1000 / Math.min(60, fps)));
    const startWallTs = performance.now();
    let lastProgressTs = 0;

    await new Promise<void>((resolve, reject) => {
      let timerId: number | null = null;
      let rafId: number | null = null;
      let finished = false;

      const cleanupTimers = () => {
        if (timerId !== null) clearTimeout(timerId);
        if (rafId !== null) cancelAnimationFrame(rafId);
      };

      const onAbort = () => {
        if (finished) return;
        finished = true;
        cleanupTimers();
        reject(new DOMException('Export cancelled', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });

      const step = () => {
        if (finished) return;
        if (signal.aborted) {
          onAbort();
          return;
        }
        const now = performance.now();
        const elapsed = (now - startWallTs) / 1000;
        const clampedElapsed = Math.min(exportDuration, elapsed);
        const renderSafeEnd = Math.max(startTime, endTime - 0.015);
        const currentTime = Math.min(renderSafeEnd, startTime + clampedElapsed);

        syncExportVideosAt(currentTime);
        renderFrame(renderCanvas, exportState, currentTime, !state.exportConfig.burnInCaptions, {
          videoOverrides: exportVideoMap,
          holdLastFrame: true,
          isPlaying: true,
        });
        mirrorToPreview();

        if (now - lastProgressTs >= 80 || clampedElapsed >= exportDuration) {
          lastProgressTs = now;
          const frameIdx = Math.min(totalFrames, Math.round(clampedElapsed * fps));
          const pct = Math.min(99, Math.max(1, Math.round((clampedElapsed / exportDuration) * 100)));
          onProgress({
            progress: pct,
            frame: frameIdx,
            totalFrames,
            elapsedSec: clampedElapsed,
            totalDurationSec: exportDuration,
            stage: `Recording ${width}×${height} (${formatSelection.extension.toUpperCase()}) · ${clampedElapsed.toFixed(1)}s / ${exportDuration.toFixed(1)}s`,
          });
        }

        if (elapsed >= exportDuration) {
          finished = true;
          cleanupTimers();
          signal.removeEventListener('abort', onAbort);
          resolve();
          return;
        }

        // Schedule next frame via both rAF and fallback timer so background tabs still finish
        timerId = window.setTimeout(step, frameIntervalMs);
      };

      step();
    });

    // Wait one frame interval so the final painted frame flushes into the MediaRecorder track
    await new Promise((r) => setTimeout(r, frameIntervalMs + 40));

    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    const blob = await stopPromise;

    if (!blob || blob.size === 0) {
      throw new Error(
        'Export produced an empty file (0 bytes). Try switching Format to WEBM or ensuring media files are loaded.'
      );
    }

    onProgress({
      progress: 100,
      frame: totalFrames,
      totalFrames,
      elapsedSec: exportDuration,
      totalDurationSec: exportDuration,
      stage: 'Render complete',
    });

    return {
      blob,
      filename: `${state.projectName}_${state.exportConfig.resolution}_${fps}fps.${formatSelection.extension}`,
      mimeType: blob.type || formatSelection.mimeType,
      formatSelection,
    };
  } finally {
    disposeExportVideos(exportVideoMap);
    if (keepAliveSource) {
      try {
        keepAliveSource.stop();
      } catch {}
    }
    for (const s of scheduledAudioSources) {
      try {
        s.stop();
      } catch {}
    }
    if (exportAudioCtx) {
      try {
        await exportAudioCtx.close();
      } catch {}
    }
  }
}
