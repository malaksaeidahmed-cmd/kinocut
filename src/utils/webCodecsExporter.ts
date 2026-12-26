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

/** Max individual media file size we will decode in memory for offline audio mixing (512 MB). */
const MAX_AUDIO_DECODE_BYTES = 512 * 1024 * 1024;
/** Standard AAC-LC frame size (1024 samples per channel). */
export const AUDIO_CHUNK_FRAMES = 1024;

export interface ClipAudioSchedule {
  /** Timeline delay in seconds relative to rangeStart (OfflineAudioContext start time). */
  when: number;
  /** Offset into the decoded AudioBuffer in seconds. */
  offset: number;
  /** Playback duration in timeline seconds (output duration). */
  outputDuration: number;
  /** Source buffer duration in seconds (consumed by AudioBufferSourceNode). */
  sourceDuration: number;
  /** Clamped playbackRate [0.25 .. 4]. */
  playbackRate: number;
}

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
 * Builds ordered AudioEncoderConfig candidates for AAC-LC (MP4) or Opus (WebM).
 * Always tries 48kHz stereo 128kbps AAC (`mp4a.40.2`) first for universal MP4 compatibility.
 */
export function selectAudioEncoderConfigs(
  preferredSampleRate: number,
  isMp4: boolean
): AudioEncoderConfig[] {
  const primaryRate = preferredSampleRate === 44100 ? 44100 : 48000;
  const rates = primaryRate === 48000 ? [48000, 44100] : [48000, 44100];
  // Always prefer AAC-LC (`mp4a.40.2`) for MP4, with seamless Opus-in-MP4 fallback
  // on Chromium/Linux builds that omit proprietary OS AAC encoders.
  const codecs = isMp4 ? ['mp4a.40.2', 'opus'] : ['opus'];

  const configs: AudioEncoderConfig[] = [];
  for (const codec of codecs) {
    const codecRates = codec === 'opus' ? [48000] : rates;
    const bitrates = codec === 'opus' ? [128_000, 160_000] : [128_000, 192_000, 96_000];
    for (const sampleRate of codecRates) {
      for (const bitrate of bitrates) {
        configs.push({
          codec,
          sampleRate,
          numberOfChannels: 2,
          bitrate,
        });
      }
    }
  }
  return configs;
}

/**
 * Pure scheduler calculating exact OfflineAudioContext timing for a timeline clip
 * overlapping `[rangeStart, rangeEnd]`.
 */
export function computeClipAudioSchedule(
  clip: Pick<TimelineClip, 'startTime' | 'duration' | 'sourceOffset' | 'speed'>,
  rangeStart: number,
  rangeEnd: number,
  bufferDuration: number
): ClipAudioSchedule | null {
  if (bufferDuration <= 0.02 || rangeEnd <= rangeStart) return null;
  const clipEnd = clip.startTime + clip.duration;
  const visibleStart = Math.max(rangeStart, clip.startTime);
  const visibleEnd = Math.min(rangeEnd, clipEnd);
  const outputDuration = visibleEnd - visibleStart;
  if (outputDuration <= 0.01) return null;

  const playbackRate = Math.max(0.25, Math.min(4, clip.speed || 1));
  const when = Math.max(0, visibleStart - rangeStart);
  const clipLocalTrim = Math.max(0, visibleStart - clip.startTime);
  const rawOffset = Math.max(0, (clip.sourceOffset || 0) + clipLocalTrim * playbackRate);
  if (rawOffset >= bufferDuration - 0.01) return null;

  const remainingBuffer = Math.max(0, bufferDuration - rawOffset);
  const neededSource = outputDuration * playbackRate;
  const sourceDuration = Math.min(remainingBuffer, neededSource);
  if (sourceDuration <= 0.01) return null;

  return {
    when,
    offset: rawOffset,
    outputDuration: Math.min(outputDuration, sourceDuration / playbackRate),
    sourceDuration,
    playbackRate,
  };
}

/**
 * Packs stereo Float32 channel slices into a contiguous `f32-planar` buffer
 * (`[L0..L(count-1), R0..R(count-1)]`) expected by WebCodecs `AudioData`.
 */
export function buildPlanarAudioChunk(
  left: Float32Array,
  right: Float32Array,
  offset: number,
  count: number
): Float32Array<ArrayBuffer> {
  const planar = new Float32Array(new ArrayBuffer(count * 2 * 4));
  planar.set(left.subarray(offset, offset + count), 0);
  planar.set(right.subarray(offset, offset + count), count);
  return planar;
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
  preferredSampleRate: number,
  isMp4: boolean
): Promise<AudioEncoderConfig | null> {
  if (
    typeof AudioEncoder === 'undefined' ||
    typeof AudioData === 'undefined' ||
    typeof AudioEncoder.isConfigSupported !== 'function'
  ) {
    return null;
  }
  const candidates = selectAudioEncoderConfigs(preferredSampleRate, isMp4);
  for (const cfg of candidates) {
    try {
      const res = await AudioEncoder.isConfigSupported(cfg);
      if (res.supported) return res.config || cfg;
    } catch {}
  }
  return null;
}

function createReversedAudioBuffer(ctx: BaseAudioContext, source: AudioBuffer): AudioBuffer {
  const reversed = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = reversed.getChannelData(ch);
    for (let i = 0, len = src.length; i < len; i++) {
      dst[i] = src[len - 1 - i];
    }
  }
  return reversed;
}

/**
 * Offline mixes ALL unmuted active timeline clips (both video clips with embedded audio
 * and dedicated audio / stock / TTS tracks) into an exact stereo `AudioBuffer` matching
 * `[startTime, endTime]` at `sampleRate`. Decoded buffers are cached by `assetId` so
 * split/repeated clips are only decoded once.
 */
export async function renderOfflineAudioMix(
  state: EditorState,
  startTime: number,
  endTime: number,
  sampleRate = 48000
): Promise<AudioBuffer | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;
  const duration = Math.max(0.25, endTime - startTime);
  const anyAudioTrackSolo = state.tracks.some((t) => t.type === 'audio' && t.solo);
  const anyVideoTrackSolo = state.tracks.some((t) => t.type === 'video' && t.solo);
  const masterDb = state.audioMixer?.masterDb ?? 0;

  // Collect all active video (with embedded audio) and dedicated audio clips in range
  const audioCandidates = state.clips.filter((c) => {
    if ((c.type !== 'audio' && c.type !== 'video') || !c.assetId) return false;
    if (c.startTime + c.duration <= startTime || c.startTime >= endTime) return false;
    const track = state.tracks.find((t) => t.id === c.trackId);
    if (!track || track.muted) return false;
    if (track.type === 'audio' && anyAudioTrackSolo && !track.solo) return false;
    if (track.type === 'video' && anyVideoTrackSolo && !track.solo) return false;
    if ((c.audio?.volumeDb ?? 0) <= -47) return false;
    return true;
  });

  if (audioCandidates.length === 0) return null;

  // Decode each unique media asset AT MOST ONCE (cached by assetId for multi-clip timelines)
  const decodedCache = new Map<string, AudioBuffer | null>();
  const AudioCtxCtor =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  let decodeCtx: AudioContext | null = null;
  const fallbackDecodeCtx = new OfflineAudioContext(2, Math.max(1, Math.round(sampleRate * 0.1)), sampleRate);

  const decodeAssetAudio = async (asset: MediaAsset): Promise<AudioBuffer | null> => {
    if (decodedCache.has(asset.id)) {
      return decodedCache.get(asset.id) ?? null;
    }

    if (asset.offline) {
      decodedCache.set(asset.id, null);
      return null;
    }

    // Support built-in synthesized / stock / TTS audio clips via audioEngine
    if (asset.audioSynthPreset) {
      try {
        const synthBuf = await audioEngine.loadBuffer(asset);
        decodedCache.set(asset.id, synthBuf);
        return synthBuf;
      } catch {
        decodedCache.set(asset.id, null);
        return null;
      }
    }

    if (!asset.src || asset.src.startsWith('synth://')) {
      decodedCache.set(asset.id, null);
      return null;
    }

    if ((asset.fileSizeBytes ?? 0) > MAX_AUDIO_DECODE_BYTES) {
      decodedCache.set(asset.id, null);
      return null;
    }

    try {
      const resp = await fetch(asset.src);
      if (!resp.ok) {
        decodedCache.set(asset.id, null);
        return null;
      }
      const ab = await resp.arrayBuffer();
      if (ab.byteLength === 0) {
        decodedCache.set(asset.id, null);
        return null;
      }

      if (!decodeCtx && AudioCtxCtor) {
        try {
          decodeCtx = new AudioCtxCtor({ sampleRate });
        } catch {
          decodeCtx = null;
        }
      }
      const ctxForDecode: BaseAudioContext = decodeCtx || fallbackDecodeCtx;
      // Copy buffer slice only if needed; decodeAudioData detaches `ab` cleanly after decoding
      const decoded = await ctxForDecode.decodeAudioData(ab);
      decodedCache.set(asset.id, decoded);
      return decoded;
    } catch {
      // Video container has no audio stream or unsupported audio codec — skip cleanly
      decodedCache.set(asset.id, null);
      return null;
    }
  };

  interface ScheduledEntry {
    clip: TimelineClip;
    buffer: AudioBuffer;
    gainLinear: number;
    pan: number;
    schedule: ClipAudioSchedule;
  }

  const entries: ScheduledEntry[] = [];
  try {
    for (const clip of audioCandidates) {
      const asset = state.assets.find((a) => a.id === clip.assetId);
      if (!asset) continue;
      const buf = await decodeAssetAudio(asset);
      if (!buf || buf.duration <= 0.02) continue;

      const schedule = computeClipAudioSchedule(clip, startTime, endTime, buf.duration);
      if (!schedule) continue;

      const track = state.tracks.find((t) => t.id === clip.trackId);
      const trackDb = track?.volumeDb ?? 0;
      const busDb =
        clip.type === 'audio' && state.audioMixer
          ? clip.audio.audioRole === 'dialogue'
            ? state.audioMixer.dialogueDb
            : clip.audio.audioRole === 'sfx'
              ? state.audioMixer.sfxDb
              : state.audioMixer.musicDb
          : 0;
      const totalDb = (clip.audio?.volumeDb ?? 0) + trackDb + busDb + masterDb;
      const gainLinear = dbToLinearGain(totalDb);
      if (gainLinear <= 0.0005) continue;

      const pan = Math.max(-1, Math.min(1, (clip.audio?.pan ?? 0) + (track?.pan ?? 0)));
      entries.push({ clip, buffer: buf, gainLinear, pan, schedule });
    }
  } finally {
    if (decodeCtx) {
      try {
        await (decodeCtx as AudioContext).close();
      } catch {}
    }
  }

  if (entries.length === 0) return null;

  const totalSamples = Math.max(1, Math.ceil(duration * sampleRate));
  const offline = new OfflineAudioContext(2, totalSamples, sampleRate);

  // Master safety limiter prevents clipping when multiple clips overlap
  const masterBus = offline.createGain();
  masterBus.gain.value = 1;
  if (state.audioMixer?.masterLimiter !== false && typeof offline.createDynamicsCompressor === 'function') {
    const limiter = offline.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 3;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.1;
    masterBus.connect(limiter);
    limiter.connect(offline.destination);
  } else {
    masterBus.connect(offline.destination);
  }

  for (const { clip, buffer, gainLinear, pan, schedule } of entries) {
    const src = offline.createBufferSource();
    src.buffer = clip.reversed ? createReversedAudioBuffer(offline, buffer) : buffer;
    src.playbackRate.value = schedule.playbackRate;

    const gainNode = offline.createGain();
    const fadeIn = Math.max(0, Math.min(clip.audio?.fadeIn ?? 0, schedule.outputDuration * 0.45));
    const fadeOut = Math.max(0, Math.min(clip.audio?.fadeOut ?? 0, schedule.outputDuration * 0.45));
    const clipStartAt = schedule.when;
    const clipEndAt = schedule.when + schedule.outputDuration;

    if (fadeIn > 0.01) {
      gainNode.gain.setValueAtTime(0.0001, clipStartAt);
      gainNode.gain.linearRampToValueAtTime(gainLinear, clipStartAt + fadeIn);
    } else {
      gainNode.gain.setValueAtTime(gainLinear, clipStartAt);
    }
    if (fadeOut > 0.01 && clipEndAt - fadeOut > clipStartAt + fadeIn) {
      gainNode.gain.setValueAtTime(gainLinear, clipEndAt - fadeOut);
      gainNode.gain.linearRampToValueAtTime(0.0001, clipEndAt);
    }

    if (Math.abs(pan) > 0.01 && typeof offline.createStereoPanner === 'function') {
      const panner = offline.createStereoPanner();
      panner.pan.value = pan;
      src.connect(panner);
      panner.connect(gainNode);
    } else {
      src.connect(gainNode);
    }
    gainNode.connect(masterBus);

    try {
      // Pass exact source offset; stop at exact output timeline end so playbackRate stays frame-accurate
      src.start(clipStartAt, schedule.offset);
      src.stop(Math.min(duration, clipEndAt));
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
 * Renders frame-by-frame at exact 1/fps steps, seeks active videos cleanly, mixes all active
 * video & audio tracks via OfflineAudioContext, encodes H.264 + AAC (`mp4a.40.2`) into a true
 * seekable .mp4 container, closes every VideoFrame & AudioData immediately, and reports live ETA.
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
  hasAudio: boolean;
}> {
  if (!isWebCodecsSupported()) {
    throw new Error('WebCodecs VideoEncoder API is not supported in this browser.');
  }

  const { width, height } = computeExportDimensions(state.aspectRatio, state.exportConfig.resolution);
  const { startTime, endTime, duration: exportDuration } = computeExportRange(state);
  const fps = state.exportConfig.fps;
  const totalFrames = Math.max(1, Math.round(exportDuration * fps));
  const isMp4 = state.exportConfig.format === 'MP4' || state.exportConfig.format === 'MOV';
  const requestedSampleRate = state.exportConfig.audioSampleRate || 48000;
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
      ? 'Mixing stereo audio & initializing Hardware WebCodecs (H.264/AAC MP4)...'
      : 'Mixing stereo audio & initializing Hardware WebCodecs (VP9/Opus WebM)...',
  });

  // 1. Probe AudioEncoder (AAC mp4a.40.2 @ 48kHz stereo 128kbps for MP4; Opus for WebM)
  const audioConfig = await probeSupportedAudioConfig(requestedSampleRate, isMp4);
  const effectiveSampleRate = audioConfig?.sampleRate || 48000;

  // 2. Render exact offline stereo audio mix matching [startTime, endTime]
  const mixedAudioBuffer = audioConfig
    ? await renderOfflineAudioMix(state, startTime, endTime, effectiveSampleRate)
    : null;
  const includeAudio = Boolean(audioConfig && mixedAudioBuffer && mixedAudioBuffer.length > 0);

  // 3. Configure mp4-muxer / webm-muxer (include audio track ONLY when audio is present)
  const mp4Target = isMp4 ? new Mp4ArrayBufferTarget() : null;
  const webmTarget = !isMp4 ? new WebmArrayBufferTarget() : null;
  const mp4AudioCodec: 'aac' | 'opus' = audioConfig?.codec.startsWith('mp4a') ? 'aac' : 'opus';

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
                  codec: mp4AudioCodec,
                  numberOfChannels: 2,
                  sampleRate: effectiveSampleRate,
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
                  sampleRate: effectiveSampleRate,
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

    // Offline frame-by-frame video loop (faster than real time, exact 1/fps cadence)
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
        const pct = Math.min(94, Math.max(1, Math.round((framesDone / totalFrames) * 94)));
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

    // 4. Encode mixed stereo PCM audio into AAC (`mp4a.40.2`) or Opus chunks (1024 samples per frame)
    if (audioEncoder && mixedAudioBuffer) {
      const audioCodecLabel = mp4AudioCodec === 'aac' && isMp4 ? 'AAC stereo' : 'Opus stereo';
      onProgress({
        progress: 96,
        frame: totalFrames,
        totalFrames,
        elapsedSec: exportDuration,
        totalDurationSec: exportDuration,
        etaSec: 1,
        stage: `Encoding ${audioCodecLabel} audio (${effectiveSampleRate / 1000}kHz)...`,
      });
      const left = mixedAudioBuffer.getChannelData(0);
      const right =
        mixedAudioBuffer.numberOfChannels > 1 ? mixedAudioBuffer.getChannelData(1) : left;
      const totalSamples = mixedAudioBuffer.length;
      const bufSampleRate = mixedAudioBuffer.sampleRate;

      for (let offset = 0; offset < totalSamples; offset += AUDIO_CHUNK_FRAMES) {
        if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
        if (encoderError) throw encoderError;

        while (audioEncoder.encodeQueueSize > 16) {
          if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
          if (encoderError) throw encoderError;
          await new Promise((r) => setTimeout(r, 4));
        }

        const count = Math.min(AUDIO_CHUNK_FRAMES, totalSamples - offset);
        const planar = buildPlanarAudioChunk(left, right, offset, count);
        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate: bufSampleRate,
          numberOfFrames: count,
          numberOfChannels: 2,
          timestamp: Math.round((offset / bufSampleRate) * 1_000_000),
          data: planar,
        });
        try {
          audioEncoder.encode(audioData);
        } finally {
          audioData.close();
        }
      }
      await audioEncoder.flush();
      if (encoderError) throw encoderError;
    }

    onProgress({
      progress: 99,
      frame: totalFrames,
      totalFrames,
      elapsedSec: exportDuration,
      totalDurationSec: exportDuration,
      etaSec: 0,
      stage: `Finalizing ${isMp4 ? '.mp4' : '.webm'} container${includeAudio ? ' (Video + Audio)' : ''}...`,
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
      stage: `Hardware ${ext.toUpperCase()} render complete${includeAudio ? ' (with Stereo Audio)' : ''}`,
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
      hasAudio: includeAudio,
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
