import { Muxer as Mp4Muxer, ArrayBufferTarget as Mp4ArrayBufferTarget } from 'mp4-muxer';
import { Muxer as WebmMuxer, ArrayBufferTarget as WebmArrayBufferTarget } from 'webm-muxer';
import type { EditorState, ExportConfig, MediaAsset, TimelineClip } from '../types/editor';
import { dbToLinearGain } from './editorMath';
import {
  computeClipMediaTime,
  isRealVideoAsset,
  pauseAllPooledVideos,
  renderFrame,
} from './renderEngine';
import {
  computeExportDimensions,
  computeExportRange,
  selectSupportedExportFormat,
  type ExportFormatSelection,
  type ExportProgressInfo,
  type ExportRunOptions,
} from './exportEngine';
import { audioEngine } from './audioEngine';

/**
 * Checks whether browser hardware-accelerated WebCodecs video encoding is available.
 */
export function isWebCodecsSupported(): boolean {
  return (
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof VideoEncoder.isConfigSupported === 'function'
  );
}

/**
 * Selects ordered H.264 AVC codec profile/level candidates matched to output resolution
 * (avc1.42001f for <=720p, avc1.4d002a for 1080p, avc1.640033 / 640034 for 2K/4K).
 */
export function selectH264CodecCandidates(width: number, height: number): string[] {
  const pixels = width * height;
  if (pixels <= 1280 * 720) {
    return ['avc1.42001f', 'avc1.4d001f', 'avc1.4d002a', 'avc1.640028'];
  }
  if (pixels <= 1920 * 1080) {
    return ['avc1.4d002a', 'avc1.64002a', 'avc1.42002a', 'avc1.640033'];
  }
  return ['avc1.640033', 'avc1.640034', 'avc1.4d0033', 'avc1.4d002a'];
}

/**
 * Formats estimated remaining export time cleanly for progress UI.
 */
export function formatEtaSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  const rounded = Math.ceil(seconds);
  if (rounded < 60) return `${rounded}s`;
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}m ${secs.toString().padStart(2, '0')}s`;
}

/**
 * Resolves the effective export engine given user config and browser WebCodecs capability.
 */
export function resolveEffectiveExportEngine(
  cfg: Pick<ExportConfig, 'engine' | 'format'>,
  webCodecsAvailable = isWebCodecsSupported()
): ExportConfig['engine'] {
  if (cfg.format === 'Audio Only') return 'browser-mediarecorder';
  if (cfg.engine === 'webcodecs-mp4') {
    return webCodecsAvailable ? 'webcodecs-mp4' : 'browser-mediarecorder';
  }
  if (cfg.engine === 'ffmpeg-wasm-hook') {
    return 'ffmpeg-wasm-hook';
  }
  return 'browser-mediarecorder';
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

async function seekExactVideoFrame(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = 1500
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
  if (Math.abs(video.currentTime - safeTarget) > 0.015) {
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

async function probeSupportedVideoConfig(
  width: number,
  height: number,
  fps: number,
  bitrateBps: number,
  isMp4: boolean
): Promise<VideoEncoderConfig | null> {
  const codecs = isMp4
    ? selectH264CodecCandidates(width, height)
    : ['vp09.00.10.08', 'vp8'];

  const accelModes: HardwareAcceleration[] = ['prefer-hardware', 'no-preference', 'prefer-software'];
  for (const hardwareAcceleration of accelModes) {
    for (const codec of codecs) {
      const candidate: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: bitrateBps,
        framerate: fps,
        hardwareAcceleration,
        ...(isMp4 ? { avc: { format: 'avc' as const } } : {}),
      };
      try {
        const res = await VideoEncoder.isConfigSupported(candidate);
        if (res.supported) {
          return res.config || candidate;
        }
      } catch {}
    }
  }
  return null;
}

async function probeSupportedAudioConfig(
  sampleRate: number,
  isMp4: boolean
): Promise<AudioEncoderConfig | null> {
  if (
    typeof AudioEncoder === 'undefined' ||
    typeof AudioData === 'undefined' ||
    typeof AudioEncoder.isConfigSupported !== 'function'
  ) {
    return null;
  }
  const codecs = isMp4 ? ['mp4a.40.2'] : ['opus'];
  for (const codec of codecs) {
    const cfg: AudioEncoderConfig = {
      codec,
      sampleRate,
      numberOfChannels: 2,
      bitrate: 192_000,
    };
    try {
      const res = await AudioEncoder.isConfigSupported(cfg);
      if (res.supported) return res.config || cfg;
    } catch {}
  }
  return null;
}

/**
 * Offline mixes timeline audio clips into a stereo AudioBuffer for WebCodecs AudioEncoder muxing.
 */
async function renderOfflineAudioMix(
  state: EditorState,
  startTime: number,
  endTime: number,
  sampleRate: number
): Promise<AudioBuffer | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;
  const duration = Math.max(0.25, endTime - startTime);
  const anySolo = state.tracks.some((t) => t.solo);
  const masterGainLinear = dbToLinearGain(state.audioMixer.masterDb ?? 0);

  const audioCandidates = state.clips.filter(
    (c) =>
      (c.type === 'audio' || c.type === 'video') &&
      c.assetId &&
      c.startTime + c.duration > startTime &&
      c.startTime < endTime
  );
  if (audioCandidates.length === 0) return null;

  const decodedEntries: Array<{ clip: TimelineClip; buffer: AudioBuffer; gain: number }> = [];
  const tempCtx = new OfflineAudioContext(2, Math.max(1, Math.round(sampleRate * 0.1)), sampleRate);

  for (const clip of audioCandidates) {
    const track = state.tracks.find((t) => t.id === clip.trackId);
    if (!track || track.muted) continue;
    if (anySolo && !track.solo) continue;
    if (clip.audio.volumeDb <= -47) continue;

    const asset = state.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.offline || !asset.src || asset.src.startsWith('synth://')) continue;
    // Guard memory: never read >48MB video containers into full JS ArrayBuffer
    if ((asset.fileSizeBytes ?? 0) > 48 * 1024 * 1024) continue;

    try {
      const resp = await fetch(asset.src);
      const ab = await resp.arrayBuffer();
      const buf = await tempCtx.decodeAudioData(ab);
      const gain = dbToLinearGain(clip.audio.volumeDb) * masterGainLinear;
      if (gain > 0.001) {
        decodedEntries.push({ clip, buffer: buf, gain });
      }
    } catch {
      // Video may have no audio stream — skip cleanly
    }
  }

  if (decodedEntries.length === 0) return null;

  const totalSamples = Math.max(1, Math.ceil(duration * sampleRate));
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);

  for (const { clip, buffer, gain } of decodedEntries) {
    const src = offline.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = Math.max(0.25, Math.min(4, clip.speed));
    const g = offline.createGain();
    g.gain.value = gain;
    src.connect(g);
    g.connect(offline.destination);

    const delayFromStart = Math.max(0, clip.startTime - startTime);
    const clipLocalOffset = Math.max(0, startTime - clip.startTime);
    const mediaOffset = Math.max(
      0,
      Math.min(buffer.duration - 0.05, clip.sourceOffset + clipLocalOffset * clip.speed)
    );
    const playDur = Math.max(
      0.05,
      Math.min(clip.duration - clipLocalOffset, endTime - Math.max(startTime, clip.startTime))
    );
    try {
      src.start(delayFromStart, mediaOffset, playDur);
    } catch {}
  }

  try {
    return await offline.startRendering();
  } catch {
    return null;
  }
}

/**
 * Hardware-accelerated offline WebCodecs + mp4-muxer (and webm-muxer) exporter.
 * Renders frame-by-frame at exact 1/fps steps, seeks active videos cleanly, encodes H.264/AAC
 * into a true seekable .mp4 container, closes every VideoFrame immediately, and reports live ETA.
 */
export async function runWebCodecsExport(
  state: EditorState,
  onProgress: (info: ExportProgressInfo) => void,
  signal: AbortSignal,
  options?: ExportRunOptions
): Promise<{
  blob: Blob;
  filename: string;
  mimeType: string;
  formatSelection: ExportFormatSelection;
  engineUsed: 'webcodecs-mp4';
}> {
  if (!isWebCodecsSupported()) {
    throw new Error('WebCodecs VideoEncoder API is not supported in this browser.');
  }

  const { width, height } = computeExportDimensions(state.aspectRatio, state.exportConfig.resolution);
  const { startTime, endTime, duration: exportDuration } = computeExportRange(state);
  const fps = state.exportConfig.fps;
  const totalFrames = Math.max(1, Math.round(exportDuration * fps));
  const isMp4 = state.exportConfig.format === 'MP4' || state.exportConfig.format === 'MOV';
  const sampleRate = state.exportConfig.audioSampleRate || 48000;
  const bitrateBps = Math.max(2_000_000, state.exportConfig.bitrateMbps * 1_000_000);

  pauseAllPooledVideos();
  audioEngine.stopAll();

  const videoConfig = await probeSupportedVideoConfig(width, height, fps, bitrateBps, isMp4);
  if (!videoConfig) {
    throw new Error(`Hardware WebCodecs encoder does not support ${width}×${height} ${isMp4 ? 'H.264' : 'VP9'}.`);
  }

  onProgress({
    progress: 1,
    frame: 0,
    totalFrames,
    elapsedSec: 0,
    totalDurationSec: exportDuration,
    stage: isMp4
      ? 'Initializing Hardware WebCodecs (H.264 MP4)...'
      : 'Initializing Hardware WebCodecs (VP9 WebM)...',
  });

  // Check if offline audio mix + AudioEncoder is available
  const audioConfig = await probeSupportedAudioConfig(sampleRate, isMp4);
  const mixedAudioBuffer = audioConfig
    ? await renderOfflineAudioMix(state, startTime, endTime, sampleRate)
    : null;
  const includeAudio = Boolean(audioConfig && mixedAudioBuffer);

  // Set up mp4-muxer or webm-muxer
  const mp4Target = isMp4 ? new Mp4ArrayBufferTarget() : null;
  const webmTarget = !isMp4 ? new WebmArrayBufferTarget() : null;

  const mp4Muxer =
    isMp4 && mp4Target
      ? new Mp4Muxer({
          target: mp4Target,
          video: {
            codec: 'avc',
            width,
            height,
          },
          ...(includeAudio
            ? {
                audio: {
                  codec: 'aac',
                  numberOfChannels: 2,
                  sampleRate,
                },
              }
            : {}),
          fastStart: 'in-memory',
          firstTimestampBehavior: 'offset',
        })
      : null;

  const webmMuxer =
    !isMp4 && webmTarget
      ? new WebmMuxer({
          target: webmTarget,
          video: {
            codec: videoConfig.codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8',
            width,
            height,
            frameRate: fps,
          },
          ...(includeAudio
            ? {
                audio: {
                  codec: 'A_OPUS',
                  numberOfChannels: 2,
                  sampleRate,
                },
              }
            : {}),
          firstTimestampBehavior: 'offset',
        })
      : null;

  let encoderError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (mp4Muxer) {
        mp4Muxer.addVideoChunk(chunk, meta);
      } else if (webmMuxer) {
        webmMuxer.addVideoChunk(chunk, meta);
      }
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });
  videoEncoder.configure(videoConfig);

  let audioEncoder: AudioEncoder | null = null;
  if (includeAudio && audioConfig) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        if (mp4Muxer) {
          mp4Muxer.addAudioChunk(chunk, meta);
        } else if (webmMuxer) {
          webmMuxer.addAudioChunk(chunk, meta);
        }
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure(audioConfig);
  }

  // Create dedicated export <video> decoders for all real videos in range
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
  const exportVideoMap = new Map<string, HTMLVideoElement>();
  const seenAssets = new Map<string, MediaAsset>();
  for (const clip of rangeVideoClips) {
    const asset = state.assets.find((a) => a.id === clip.assetId);
    if (asset && isRealVideoAsset(asset)) {
      seenAssets.set(asset.id, asset);
    }
  }

  const renderCanvas = document.createElement('canvas');
  renderCanvas.width = width;
  renderCanvas.height = height;

  const exportState: EditorState = {
    ...state,
    isPlaying: false,
    beforeAfterSplit: false,
    compareMode: 'off',
    proxyMode: false,
  };

  const mirrorToPreview = () => {
    const opt = options?.previewCanvas;
    const preview = typeof opt === 'function' ? opt() : opt;
    if (!preview) return;
    const pCtx = preview.getContext('2d');
    if (!pCtx) return;
    pCtx.clearRect(0, 0, preview.width, preview.height);
    pCtx.drawImage(renderCanvas, 0, 0, preview.width, preview.height);
  };

  try {
    for (const [assetId, asset] of seenAssets.entries()) {
      if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const vid = document.createElement('video');
      vid.src = asset.src;
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';
      vid.crossOrigin = 'anonymous';
      vid.load();
      exportVideoMap.set(assetId, vid);
      await waitForVideoEvent(vid, ['loadeddata', 'canplay', 'error'], 3000);
    }

    const encodeStartWall = performance.now();
    const frameDurationUs = Math.round(1_000_000 / fps);
    const renderSafeEnd = Math.max(startTime, endTime - 0.015);
    const keyFrameInterval = Math.max(1, fps * 2);

    // Offline frame-by-frame loop (faster than real time, exact 1/fps cadence)
    for (let f = 0; f < totalFrames; f++) {
      if (signal.aborted) {
        throw new DOMException('Export cancelled', 'AbortError');
      }
      if (encoderError) throw encoderError;

      const rawTime = startTime + f / fps;
      const frameTime = Math.min(renderSafeEnd, rawTime);

      // Seek every active video clip at frameTime and await exact decoded frame
      const activeClips = rangeVideoClips.filter(
        (c) => frameTime >= c.startTime && frameTime < c.startTime + c.duration
      );
      for (const clip of activeClips) {
        if (!clip.assetId) continue;
        const vid = exportVideoMap.get(clip.assetId);
        if (!vid) continue;
        const mediaTime = computeClipMediaTime(clip, frameTime, vid.duration || clip.sourceDuration);
        await seekExactVideoFrame(vid, mediaTime, 1200);
      }

      // Render complete composite frame (Color Grading, LUTs, Curves, Masks, Keyframes, Transitions, RTL Captions)
      renderFrame(renderCanvas, exportState, frameTime, !state.exportConfig.burnInCaptions, {
        videoOverrides: exportVideoMap,
        holdLastFrame: true,
        isPlaying: false,
      });
      mirrorToPreview();

      // Backpressure guard to keep GPU/RAM flat on long 4K timelines
      while (videoEncoder.encodeQueueSize > 8) {
        if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
        if (encoderError) throw encoderError;
        await new Promise((r) => setTimeout(r, 8));
      }

      const timestampUs = Math.round((f / fps) * 1_000_000);
      const frame = new VideoFrame(renderCanvas, {
        timestamp: timestampUs,
        duration: frameDurationUs,
      });
      try {
        videoEncoder.encode(frame, { keyFrame: f % keyFrameInterval === 0 });
      } finally {
        frame.close();
      }

      // Yield & report accurate progress + ETA cleanly
      if (f === 0 || f % 2 === 0 || f === totalFrames - 1) {
        const wallElapsedSec = (performance.now() - encodeStartWall) / 1000;
        const framesDone = f + 1;
        const fpsThroughput = framesDone / Math.max(0.05, wallElapsedSec);
        const remainingFrames = Math.max(0, totalFrames - framesDone);
        const etaSec = remainingFrames / Math.max(0.5, fpsThroughput);
        const pct = Math.min(96, Math.max(1, Math.round((framesDone / totalFrames) * 95)));
        onProgress({
          progress: pct,
          frame: framesDone,
          totalFrames,
          elapsedSec: Math.min(exportDuration, framesDone / fps),
          totalDurationSec: exportDuration,
          etaSec,
          stage: `WebCodecs Hardware ${isMp4 ? 'MP4' : 'WEBM'} (${width}×${height}) · Frame ${framesDone}/${totalFrames} · ETA ${formatEtaSeconds(etaSec)}`,
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    // Encode mixed stereo audio buffer into the same MP4/WebM container
    if (audioEncoder && mixedAudioBuffer) {
      onProgress({
        progress: 97,
        frame: totalFrames,
        totalFrames,
        elapsedSec: exportDuration,
        totalDurationSec: exportDuration,
        etaSec: 1,
        stage: `Encoding ${isMp4 ? 'AAC' : 'Opus'} stereo audio stream...`,
      });
      const left = mixedAudioBuffer.getChannelData(0);
      const right =
        mixedAudioBuffer.numberOfChannels > 1 ? mixedAudioBuffer.getChannelData(1) : left;
      const chunkFrames = 2048;
      const totalSamples = mixedAudioBuffer.length;
      for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
        if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
        const count = Math.min(chunkFrames, totalSamples - offset);
        const planar = new Float32Array(count * 2);
        planar.set(left.subarray(offset, offset + count), 0);
        planar.set(right.subarray(offset, offset + count), count);
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data: planar,
        });
        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
      }
      await audioEncoder.flush();
    }

    onProgress({
      progress: 99,
      frame: totalFrames,
      totalFrames,
      elapsedSec: exportDuration,
      totalDurationSec: exportDuration,
      etaSec: 0,
      stage: `Finalizing ${isMp4 ? '.mp4' : '.webm'} container...`,
    });

    await videoEncoder.flush();
    if (encoderError) throw encoderError;

    let buffer: ArrayBuffer;
    if (mp4Muxer && mp4Target) {
      mp4Muxer.finalize();
      buffer = mp4Target.buffer;
    } else if (webmMuxer && webmTarget) {
      webmMuxer.finalize();
      buffer = webmTarget.buffer;
    } else {
      throw new Error('Muxer target failed to finalize.');
    }

    const mimeType = isMp4 ? 'video/mp4' : 'video/webm';
    const ext = isMp4 ? 'mp4' : 'webm';
    const blob = new Blob([buffer], { type: mimeType });

    if (blob.size === 0) {
      throw new Error('WebCodecs muxer produced an empty 0-byte file.');
    }

    onProgress({
      progress: 100,
      frame: totalFrames,
      totalFrames,
      elapsedSec: exportDuration,
      totalDurationSec: exportDuration,
      etaSec: 0,
      stage: `Hardware ${ext.toUpperCase()} render complete`,
    });

    const formatSelection: ExportFormatSelection = isMp4
      ? {
          mimeType: 'video/mp4',
          extension: 'mp4',
          isFallbackToWebm: false,
          fallbackNoteEn: null,
          fallbackNoteAr: null,
        }
      : selectSupportedExportFormat(state.exportConfig.format, includeAudio);

    return {
      blob,
      filename: `${state.projectName}_${state.exportConfig.resolution}_${fps}fps.${ext}`,
      mimeType,
      formatSelection,
      engineUsed: 'webcodecs-mp4',
    };
  } finally {
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {}
    try {
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {}
    for (const vid of exportVideoMap.values()) {
      try {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      } catch {}
    }
    exportVideoMap.clear();
  }
}
