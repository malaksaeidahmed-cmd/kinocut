import type {
  ColorGrade,
  CurvePoint,
  EditorState,
  MediaAsset,
  ScopeViewType,
  TimelineClip,
} from '../types/editor';
import { getClipPropertyValue, sampleCurvePoints } from './editorMath';
import { getNearbyVideoAssetIds, LRUResourcePool } from './lruPool';

const MAX_ACTIVE_VIDEO_DECODERS = 6;
const imageCache = new Map<string, HTMLImageElement>();
const stillImageCache = new Map<string, HTMLImageElement>();
const lastValidVideoFrameCache = new Map<string, HTMLCanvasElement>();
const lastSeekTargetMap = new WeakMap<HTMLVideoElement, { target: number; ts: number }>();
const paintedCanvases = new WeakSet<HTMLCanvasElement>();
const mediaReadyListeners = new Set<() => void>();
let offscreenLayerCanvas: HTMLCanvasElement | null = null;
let offscreenRawCanvas: HTMLCanvasElement | null = null;
let mediaReadyNotifyScheduled = false;

function notifyMediaFrameReady(): void {
  if (mediaReadyNotifyScheduled) return;
  mediaReadyNotifyScheduled = true;
  const fire = () => {
    mediaReadyNotifyScheduled = false;
    mediaReadyListeners.forEach((cb) => {
      try {
        cb();
      } catch {}
    });
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(fire);
  } else {
    setTimeout(fire, 16);
  }
}

export function subscribeMediaFrameReady(cb: () => void): () => void {
  mediaReadyListeners.add(cb);
  return () => {
    mediaReadyListeners.delete(cb);
  };
}

function disposeVideoElement(vid: HTMLVideoElement): void {
  try {
    vid.pause();
    vid.removeAttribute('src');
    vid.load();
  } catch {}
}

const videoPool = new LRUResourcePool<HTMLVideoElement>(MAX_ACTIVE_VIDEO_DECODERS, (key, vid) => {
  disposeVideoElement(vid);
  lastValidVideoFrameCache.delete(key);
});

export function getVideoPoolStats(): { active: number; max: number } {
  return { active: videoPool.size, max: videoPool.capacity };
}

/**
 * Pure helper computing exact source media timestamp for a clip at timelineTime.
 */
export function computeClipMediaTime(
  clip: Pick<TimelineClip, 'startTime' | 'duration' | 'sourceOffset' | 'sourceDuration' | 'speed' | 'reversed' | 'frozenFrameTime'>,
  timelineTime: number,
  actualMediaDuration?: number
): number {
  const localTime = Math.max(0, timelineTime - clip.startTime);
  const effectiveLocal =
    clip.frozenFrameTime !== null
      ? clip.frozenFrameTime
      : clip.reversed
        ? Math.max(0, clip.duration - localTime)
        : localTime;
  const maxDur =
    actualMediaDuration && Number.isFinite(actualMediaDuration) && actualMediaDuration > 0
      ? actualMediaDuration
      : clip.sourceDuration || 10;
  return Math.max(
    0,
    Math.min(Math.max(0, maxDur - 0.04), clip.sourceOffset + effectiveLocal * clip.speed)
  );
}

/**
 * Returns whether a video element currently needs a hard seek given drift tolerance.
 * Avoids thrashing video.currentTime every animation frame during playback.
 */
export function shouldHardSeekVideo(
  currentVideoTime: number,
  targetMediaTime: number,
  isPlaying: boolean,
  isSeeking: boolean
): boolean {
  if (isSeeking) return false;
  const drift = Math.abs(currentVideoTime - targetMediaTime);
  return isPlaying ? drift > 0.18 : drift > 0.04;
}

/**
 * Keeps only video elements near the playhead warm in GPU/RAM; NEVER evicts clips
 * currently active under the playhead.
 */
export function syncActiveVideoPool(
  clips: TimelineClip[],
  currentTime: number,
  windowSec = 8.0
): void {
  const activeNow = getNearbyVideoAssetIds(clips, currentTime, 0.25);
  videoPool.setProtectedKeys(activeNow);
  if (videoPool.size <= MAX_ACTIVE_VIDEO_DECODERS) return;
  const keepIds = getNearbyVideoAssetIds(clips, currentTime, windowSec);
  activeNow.forEach((id) => keepIds.add(id));
  videoPool.pruneOutside(keepIds, MAX_ACTIVE_VIDEO_DECODERS);
}

/**
 * Synchronizes real <video> element play/pause state, playbackRate, and gentle drift correction
 * so videos decode smoothly at 60fps during playback without black seek-stalls.
 */
export function syncPlaybackVideos(
  state: EditorState,
  isPlaying: boolean,
  time: number,
  shuttleRate = 1
): void {
  const visibleTrackIds = new Set(
    state.tracks.filter((t) => t.type === 'video' && t.visible).map((t) => t.id)
  );
  const activeClips = state.clips.filter(
    (c) =>
      c.type === 'video' &&
      c.assetId &&
      visibleTrackIds.has(c.trackId) &&
      time >= c.startTime &&
      time < c.startTime + c.duration
  );

  const activeAssetIds = new Set<string>();
  for (const clip of activeClips) {
    if (clip.assetId) activeAssetIds.add(clip.assetId);
  }
  videoPool.setProtectedKeys(activeAssetIds);

  for (const clip of activeClips) {
    const asset = state.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.offline) continue;
    const mediaEl = getMediaElement(asset);
    if (!(mediaEl instanceof HTMLVideoElement)) continue;

    const targetTime = computeClipMediaTime(clip, time, mediaEl.duration || clip.sourceDuration);
    const shouldPlaySmoothly =
      isPlaying &&
      clip.frozenFrameTime === null &&
      !clip.reversed &&
      shuttleRate > 0;

    if (shouldPlaySmoothly) {
      const desiredRate = Math.max(0.25, Math.min(4, clip.speed * shuttleRate));
      if (Math.abs(mediaEl.playbackRate - desiredRate) > 0.02) {
        try {
          mediaEl.playbackRate = desiredRate;
        } catch {}
      }
      if (shouldHardSeekVideo(mediaEl.currentTime, targetTime, true, mediaEl.seeking)) {
        const lastSeek = lastSeekTargetMap.get(mediaEl);
        const now = performance.now();
        if (!lastSeek || now - lastSeek.ts > 220 || Math.abs(lastSeek.target - targetTime) > 0.35) {
          lastSeekTargetMap.set(mediaEl, { target: targetTime, ts: now });
          try {
            mediaEl.currentTime = targetTime;
          } catch {}
        }
      }
      if (mediaEl.paused) {
        mediaEl.play().catch(() => {});
      }
    } else {
      if (!mediaEl.paused) {
        try {
          mediaEl.pause();
        } catch {}
      }
      if (shouldHardSeekVideo(mediaEl.currentTime, targetTime, false, mediaEl.seeking)) {
        const lastSeek = lastSeekTargetMap.get(mediaEl);
        const now = performance.now();
        if (!lastSeek || Math.abs(lastSeek.target - targetTime) > 0.03 || now - lastSeek.ts > 160) {
          lastSeekTargetMap.set(mediaEl, { target: targetTime, ts: now });
          try {
            mediaEl.currentTime = targetTime;
          } catch {}
        }
      }
    }
  }

  // Pause any pooled video not currently active under the playhead (without destroying it!)
  for (const [assetId, vid] of videoPool.entries()) {
    if (!activeAssetIds.has(assetId) && !vid.paused) {
      try {
        vid.pause();
      } catch {}
    }
  }
}

export function pauseAllPooledVideos(): void {
  for (const [, vid] of videoPool.entries()) {
    if (!vid.paused) {
      try {
        vid.pause();
      } catch {}
    }
  }
}

export function clearAllMediaCaches(): void {
  videoPool.clear();
  imageCache.clear();
  stillImageCache.clear();
  lastValidVideoFrameCache.clear();
}

export function evictMediaAssetCache(assetId: string, src?: string): void {
  videoPool.delete(assetId);
  imageCache.delete(assetId);
  lastValidVideoFrameCache.delete(assetId);
  if (src && src.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(src);
    } catch {}
  }
}

function captureLastValidVideoFrame(assetId: string, video: HTMLVideoElement): void {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const maxW = 720;
  const scale = vw > maxW ? maxW / vw : 1;
  const w = Math.max(2, Math.round(vw * scale));
  const h = Math.max(2, Math.round(vh * scale));
  let snap = lastValidVideoFrameCache.get(assetId);
  if (!snap) {
    snap = document.createElement('canvas');
    lastValidVideoFrameCache.set(assetId, snap);
  }
  if (snap.width !== w) snap.width = w;
  if (snap.height !== h) snap.height = h;
  const sCtx = snap.getContext('2d');
  if (sCtx) {
    try {
      sCtx.drawImage(video, 0, 0, w, h);
    } catch {}
  }
}

function getOffscreen(
  kind: 'layer' | 'raw',
  width: number,
  height: number
): HTMLCanvasElement {
  if (kind === 'layer') {
    if (!offscreenLayerCanvas) offscreenLayerCanvas = document.createElement('canvas');
    if (offscreenLayerCanvas.width !== width) offscreenLayerCanvas.width = width;
    if (offscreenLayerCanvas.height !== height) offscreenLayerCanvas.height = height;
    return offscreenLayerCanvas;
  }
  if (!offscreenRawCanvas) offscreenRawCanvas = document.createElement('canvas');
  if (offscreenRawCanvas.width !== width) offscreenRawCanvas.width = width;
  if (offscreenRawCanvas.height !== height) offscreenRawCanvas.height = height;
  return offscreenRawCanvas;
}

export function isRealVideoAsset(asset: MediaAsset): boolean {
  if (!asset.src || asset.src.startsWith('synth://') || asset.offline) return false;
  return (
    asset.type === 'video' &&
    (asset.src.startsWith('blob:') ||
      /\.(mp4|webm|mov|mkv|ogg)(\?|$)/i.test(asset.src))
  );
}

export function getMediaElement(
  asset: MediaAsset,
  videoOverrides?: Map<string, HTMLVideoElement>
): HTMLImageElement | HTMLVideoElement | null {
  if (!asset.src || asset.src.startsWith('synth://') || asset.offline) return null;

  if (isRealVideoAsset(asset)) {
    if (videoOverrides?.has(asset.id)) {
      return videoOverrides.get(asset.id)!;
    }
    let video = videoPool.get(asset.id);
    if (!video || video.src !== asset.src) {
      video = document.createElement('video');
      video.src = asset.src;
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.crossOrigin = 'anonymous';
      video.addEventListener('loadeddata', notifyMediaFrameReady);
      video.addEventListener('canplay', notifyMediaFrameReady);
      video.addEventListener('seeked', notifyMediaFrameReady);
      videoPool.set(asset.id, video);
    }
    return video;
  }

  let img = imageCache.get(asset.id);
  if (!img || img.src !== asset.src) {
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = notifyMediaFrameReady;
    img.src = asset.src;
    imageCache.set(asset.id, img);
  }
  return img;
}

function getStillImage(stillId: string, dataUrl: string): HTMLImageElement {
  let img = stillImageCache.get(stillId);
  if (!img) {
    img = new Image();
    img.src = dataUrl;
    stillImageCache.set(stillId, img);
  }
  return img;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [0, 216, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHue(r: number, g: number, b: number): number {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (d === 0) return 0;
  let h = 0;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return (h * 60 + 360) % 360;
}

function isCurveModified(pts: CurvePoint[] | undefined, flatMid = false): boolean {
  if (!pts || pts.length === 0) return false;
  return pts.some((p) => Math.abs(p.y - (flatMid ? 0.5 : p.x)) > 0.025);
}

export function buildCssFilterForGrade(
  grade: ColorGrade,
  exposureAnim: number,
  contrastAnim: number,
  saturationAnim: number,
  blurPx: number,
  glowAmount: number,
  upscale: boolean
): string {
  const brightness = Math.max(
    0.15,
    1 +
      exposureAnim / 100 +
      grade.gain.luma * 0.35 +
      grade.offset.luma * 0.25 +
      grade.whites / 250 +
      grade.highlights / 300
  );
  const contrast = Math.max(
    0.2,
    1 +
      contrastAnim / 100 +
      grade.blacks / -260 +
      grade.sharpness / 300 +
      (upscale ? 0.08 : 0) +
      (grade.curves.highlights - grade.curves.shadows) / 220
  );
  const sat = Math.max(0, 1 + saturationAnim / 100 + grade.vibrance / 160);

  let logFilter = '';
  switch (grade.logTransform) {
    case 's-log3':
      logFilter = 'contrast(1.32) saturate(1.25) brightness(1.04)';
      break;
    case 'c-log':
      logFilter = 'contrast(1.22) saturate(1.16) brightness(1.02)';
      break;
    case 'd-log':
      logFilter = 'contrast(1.28) saturate(1.22) hue-rotate(-3deg)';
      break;
    case 'prores-log':
      logFilter = 'contrast(1.26) saturate(1.14) brightness(1.03)';
      break;
    default:
      break;
  }

  let lutFilter = '';
  switch (grade.lut) {
    case 'log-rec709':
      lutFilter = 'contrast(1.24) saturate(1.18) brightness(1.03)';
      break;
    case 'teal-orange':
      lutFilter = 'contrast(1.12) saturate(1.22) hue-rotate(-4deg)';
      break;
    case 'kodak-2383':
      lutFilter = 'contrast(1.16) saturate(1.08) sepia(0.14)';
      break;
    case 'noir-bw':
      lutFilter = 'grayscale(1) contrast(1.38) brightness(0.95)';
      break;
    case 'moody-warm':
      lutFilter = 'contrast(1.14) brightness(0.92) sepia(0.24) saturate(1.12)';
      break;
    case 'cyberpunk':
      lutFilter = 'contrast(1.22) saturate(1.48) hue-rotate(14deg)';
      break;
    case 'custom-cube':
      if (grade.customLut) {
        lutFilter = `contrast(${grade.customLut.contrast}) saturate(${grade.customLut.saturation})`;
      }
      break;
    default:
      break;
  }

  const parts: string[] = [
    `brightness(${brightness.toFixed(3)})`,
    `contrast(${contrast.toFixed(3)})`,
    `saturate(${sat.toFixed(3)})`,
  ];
  if (grade.tint !== 0) {
    parts.push(`hue-rotate(${(grade.tint * 0.45).toFixed(1)}deg)`);
  }
  if (blurPx > 0.1) {
    parts.push(`blur(${blurPx.toFixed(1)}px)`);
  }
  if (glowAmount > 0) {
    parts.push(`drop-shadow(0 0 ${(glowAmount * 0.18).toFixed(1)}px rgba(255,255,255,0.45))`);
  }
  if (logFilter) parts.push(logFilter);
  if (lutFilter) parts.push(lutFilter);
  return parts.join(' ');
}

function applyColorTintsAndPost(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  grade: ColorGrade,
  effects: TimelineClip['effects'],
  time: number
): void {
  // Temperature, Lift/Gamma/Gain/Offset & Color Warper wash
  const warmR =
    grade.temperature * 0.8 +
    grade.gain.x * 65 +
    grade.gamma.x * 45 +
    grade.lift.x * 35 +
    grade.offset.x * 45 +
    (grade.warperX ?? 0) * 58;
  const greenTint =
    -grade.tint * 0.55 +
    grade.gamma.y * 50 +
    grade.lift.y * 35 +
    grade.gain.y * 40 +
    (grade.warperY ?? 0) * 58;

  if (Math.abs(warmR) > 1.5 || Math.abs(greenTint) > 1.5) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    const r = Math.max(0, Math.min(255, Math.round(128 + warmR)));
    const g = Math.max(0, Math.min(255, Math.round(128 + greenTint)));
    const b = Math.max(0, Math.min(255, Math.round(128 - warmR * 0.85)));
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.34)`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Interactive RGB & HSL Curves pixel pass (only executed if user moved a curve point)
  const hasMasterCurve = isCurveModified(grade.curves.masterPts, false);
  const hasRedCurve = isCurveModified(grade.curves.redPts, false);
  const hasGreenCurve = isCurveModified(grade.curves.greenPts, false);
  const hasBlueCurve = isCurveModified(grade.curves.bluePts, false);
  const hasHueSatCurve = isCurveModified(grade.curves.hueVsSatPts, true);
  const hasHueLumCurve = isCurveModified(grade.curves.hueVsLumPts, true);

  if (
    hasMasterCurve ||
    hasRedCurve ||
    hasGreenCurve ||
    hasBlueCurve ||
    hasHueSatCurve ||
    hasHueLumCurve
  ) {
    ctx.save();
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    // Precompute 256-entry LUTs for instant 60fps curve mapping
    const rLut = new Uint8ClampedArray(256);
    const gLut = new Uint8ClampedArray(256);
    const bLut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const n = i / 255;
      const m = hasMasterCurve ? sampleCurvePoints(grade.curves.masterPts, n) : n;
      rLut[i] = Math.round((hasRedCurve ? sampleCurvePoints(grade.curves.redPts, m) : m) * 255);
      gLut[i] = Math.round((hasGreenCurve ? sampleCurvePoints(grade.curves.greenPts, m) : m) * 255);
      bLut[i] = Math.round((hasBlueCurve ? sampleCurvePoints(grade.curves.bluePts, m) : m) * 255);
    }

    for (let i = 0; i < data.length; i += 4) {
      let r = rLut[data[i]];
      let g = gLut[data[i + 1]];
      let b = bLut[data[i + 2]];

      if (hasHueSatCurve || hasHueLumCurve) {
        const hueNorm = rgbToHue(r, g, b) / 360;
        const avg = (r + g + b) / 3;
        const satDelta = hasHueSatCurve ? (sampleCurvePoints(grade.curves.hueVsSatPts, hueNorm) - 0.5) * 2 : 0;
        const lumDelta = hasHueLumCurve ? (sampleCurvePoints(grade.curves.hueVsLumPts, hueNorm) - 0.5) * 140 : 0;
        const satMult = Math.max(0, 1 + satDelta);
        r = Math.max(0, Math.min(255, avg + (r - avg) * satMult + lumDelta));
        g = Math.max(0, Math.min(255, avg + (g - avg) * satMult + lumDelta));
        b = Math.max(0, Math.min(255, avg + (b - avg) * satMult + lumDelta));
      }
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
    ctx.putImageData(imgData, 0, 0);
    ctx.restore();
  }

  // LUT split-toning overlay
  if (grade.lut === 'teal-orange') {
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, 'rgba(14, 116, 144, 0.22)');
    grad.addColorStop(1, 'rgba(234, 88, 12, 0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else if (grade.lut === 'cyberpunk') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
    grad.addColorStop(1, 'rgba(217, 70, 239, 0.16)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else if (grade.lut === 'custom-cube' && grade.customLut) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    const { rGain, gGain, bGain } = grade.customLut;
    ctx.fillStyle = `rgba(${Math.round(128 * rGain)}, ${Math.round(128 * gGain)}, ${Math.round(128 * bGain)}, 0.3)`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // HSL Qualifier live hue isolation shift
  if (
    grade.hslQualifier.enabled &&
    (Math.abs(grade.hslQualifier.satShift) > 2 || Math.abs(grade.hslQualifier.lumShift) > 2)
  ) {
    ctx.save();
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    const target = grade.hslQualifier.targetHue;
    const range = Math.max(5, grade.hslQualifier.hueRange);
    const satMult = 1 + grade.hslQualifier.satShift / 100;
    const lumDelta = grade.hslQualifier.lumShift * 1.1;
    for (let i = 0; i < data.length; i += 4) {
      const h = rgbToHue(data[i], data[i + 1], data[i + 2]);
      let diff = Math.abs(h - target);
      if (diff > 180) diff = 360 - diff;
      if (diff <= range) {
        const w = 1 - diff / range;
        const avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
        data[i] = Math.max(0, Math.min(255, avg + (data[i] - avg) * (1 + (satMult - 1) * w) + lumDelta * w));
        data[i + 1] = Math.max(0, Math.min(255, avg + (data[i + 1] - avg) * (1 + (satMult - 1) * w) + lumDelta * w));
        data[i + 2] = Math.max(0, Math.min(255, avg + (data[i + 2] - avg) * (1 + (satMult - 1) * w) + lumDelta * w));
      }
    }
    ctx.putImageData(imgData, 0, 0);
    ctx.restore();
  }

  // Cinema Halation (warm highlight red-orange bloom)
  if ((grade.halation ?? 0) > 0) {
    ctx.save();
    const hAmp = (grade.halation ?? 0) / 100;
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = hAmp * 0.34;
    ctx.filter = `blur(${(6 + hAmp * 14).toFixed(1)}px) brightness(1.1) sepia(0.75) hue-rotate(-28deg) saturate(2.2)`;
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.restore();
  }

  // Chromatic Aberration
  if (effects.chromaticAberration > 0) {
    const shift = Math.round(effects.chromaticAberration * 0.7);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 0.28;
    ctx.drawImage(ctx.canvas, shift, 0);
    ctx.drawImage(ctx.canvas, -shift, 0);
    ctx.restore();
  }

  // VHS / Retro scanlines
  if (effects.vhsRetro > 0) {
    ctx.save();
    const intensity = effects.vhsRetro / 100;
    ctx.fillStyle = `rgba(0, 0, 0, ${(0.28 * intensity).toFixed(2)})`;
    for (let y = 0; y < height; y += 4) {
      ctx.fillRect(0, y, width, 1.5);
    }
    const barY = (time * 90) % height;
    ctx.fillStyle = `rgba(255, 255, 255, ${(0.1 * intensity).toFixed(2)})`;
    ctx.fillRect(0, barY, width, 16);
    ctx.restore();
  }

  // Lens Flare
  if (effects.lensFlare > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const fx = width * (0.28 + Math.sin(time * 0.6) * 0.08);
    const fy = height * 0.24;
    const rad = width * 0.32;
    const g = ctx.createRadialGradient(fx, fy, 4, fx, fy, rad);
    g.addColorStop(0, `rgba(255, 240, 200, ${(effects.lensFlare / 100) * 0.65})`);
    g.addColorStop(0.35, `rgba(180, 255, 57, ${(effects.lensFlare / 100) * 0.14})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Film Grain
  if (effects.filmGrain > 0) {
    ctx.save();
    const count = Math.floor((effects.filmGrain / 100) * 950);
    const seed = Math.floor(time * 24);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    for (let i = 0; i < count; i++) {
      const gx = ((i * 7919 + seed * 104729) % 10000) / 10000;
      const gy = ((i * 3571 + seed * 65537) % 10000) / 10000;
      ctx.fillRect(gx * width, gy * height, 1.5, 1.5);
    }
    ctx.restore();
  }

  // Vignette with Softness & Roundness
  if (grade.vignette > 0) {
    ctx.save();
    const softness = Math.max(0.15, Math.min(0.85, (grade.vignetteSoftness ?? 65) / 100));
    const roundness = Math.max(0.5, Math.min(1.5, (grade.vignetteRoundness ?? 100) / 100));
    ctx.translate(width / 2, height / 2);
    ctx.scale(roundness, 1);
    const rad = Math.max(width, height) * 0.72;
    const vg = ctx.createRadialGradient(0, 0, rad * (1 - softness * 0.75), 0, 0, rad);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, `rgba(0,0,0,${((grade.vignette / 100) * 0.88).toFixed(2)})`);
    ctx.fillStyle = vg;
    ctx.fillRect(-width, -height, width * 2, height * 2);
    ctx.restore();
  }
}

function drawGeneratorLayer(
  ctx: CanvasRenderingContext2D,
  clip: TimelineClip,
  width: number,
  height: number,
  localTime: number,
  globalTime: number
): void {
  const gen = clip.generator;
  if (!gen) return;
  const s = height / 720;

  if (gen.kind === 'solid-color') {
    ctx.fillStyle = gen.colorA || '#121216';
    ctx.fillRect(-width / 2, -height / 2, width, height);
  } else if (gen.kind === 'animated-gradient') {
    const angle = localTime * (gen.speed || 0.8);
    const dx = Math.cos(angle) * (width * 0.55);
    const dy = Math.sin(angle) * (height * 0.55);
    const grad = ctx.createLinearGradient(-dx, -dy, dx, dy);
    grad.addColorStop(0, gen.colorA || '#0B0B0D');
    grad.addColorStop(0.55, gen.colorB || '#1D4ED8');
    grad.addColorStop(1, '#B4FF39');
    ctx.fillStyle = grad;
    ctx.fillRect(-width / 2, -height / 2, width, height);
  } else if (gen.kind === 'cinema-bars') {
    const barH = height * 0.125;
    ctx.fillStyle = '#000000';
    ctx.fillRect(-width / 2, -height / 2, width, barH);
    ctx.fillRect(-width / 2, height / 2 - barH, width, barH);
  } else if (gen.kind === 'countdown-leader') {
    // Classic SMPTE cinema countdown leader
    ctx.fillStyle = '#18181F';
    ctx.fillRect(-width / 2, -height / 2, width, height);
    const r = Math.min(width, height) * 0.36;
    const sweep = (localTime % 1) * Math.PI * 2;
    ctx.fillStyle = 'rgba(180, 255, 57, 0.14)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r * 1.15, -Math.PI / 2, -Math.PI / 2 + sweep);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(244,244,246,0.55)';
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-width / 2, 0);
    ctx.lineTo(width / 2, 0);
    ctx.moveTo(0, -height / 2);
    ctx.lineTo(0, height / 2);
    ctx.stroke();

    const count = Math.max(1, Math.ceil(clip.duration - localTime));
    ctx.fillStyle = '#B4FF39';
    ctx.font = `700 ${Math.round(132 * s)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(count), 0, 4 * s);
  } else if (gen.kind === 'noise-dirt') {
    const seed = Math.floor(globalTime * 24);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    for (let i = 0; i < 420; i++) {
      const gx = (((i * 7919 + seed * 104729) % 10000) / 10000 - 0.5) * width;
      const gy = (((i * 3571 + seed * 65537) % 10000) / 10000 - 0.5) * height;
      ctx.fillRect(gx, gy, 2 * s, 2 * s);
    }
    // Vertical vintage film scratches
    ctx.strokeStyle = 'rgba(255, 245, 220, 0.22)';
    ctx.lineWidth = 1.2 * s;
    for (let k = 0; k < 3; k++) {
      const sx = ((((seed * 19 + k * 211) % 1000) / 1000) - 0.5) * width;
      ctx.beginPath();
      ctx.moveTo(sx, -height / 2);
      ctx.lineTo(sx + Math.sin(seed + k) * 6, height / 2);
      ctx.stroke();
    }
  }
}

function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  clip: TimelineClip,
  width: number,
  height: number,
  localTime: number
): void {
  const txt = clip.text;
  if (!txt) return;
  const scaleFactor = height / 720;
  const fontSize = Math.max(12, Math.round(txt.fontSize * scaleFactor));
  ctx.font = `${txt.fontWeight} ${fontSize}px "${txt.fontFamily}", sans-serif`;
  ctx.textBaseline = 'middle';

  let displayStr = txt.content;
  let animOffsetY = 0;
  let animOffsetX = 0;
  let animScale = 1;

  if (txt.animation === 'typewriter') {
    const progress = Math.min(1, localTime / Math.max(0.4, Math.min(2.2, clip.duration * 0.6)));
    displayStr = txt.content.slice(0, Math.max(1, Math.floor(txt.content.length * progress)));
  } else if (txt.animation === 'fade-up') {
    const t = Math.min(1, localTime / 0.6);
    animOffsetY = (1 - t) * 28 * scaleFactor;
  } else if (txt.animation === 'slide-in') {
    const t = Math.min(1, localTime / 0.5);
    animOffsetX = -(1 - t) * 70 * scaleFactor;
  } else if (txt.animation === 'kinetic-pop') {
    const t = Math.min(1, localTime / 0.35);
    animScale = 0.75 + 0.25 * Math.sin(t * Math.PI * 0.65);
  }

  ctx.save();
  ctx.translate(animOffsetX, animOffsetY);
  ctx.scale(animScale, animScale);

  const hasArabic = /[\u0600-\u06FF]/.test(displayStr);
  ctx.direction = hasArabic ? 'rtl' : 'ltr';
  const align = txt.align || 'center';
  ctx.textAlign = align;

  const spaced =
    !hasArabic && txt.letterSpacing > 0
      ? displayStr.split('').join('\u200A'.repeat(Math.min(4, Math.round(txt.letterSpacing / 3))))
      : displayStr;

  const metrics = ctx.measureText(spaced);
  const padX = 24 * scaleFactor;
  const padY = 12 * scaleFactor;
  const boxW = Math.min(width * 0.94, metrics.width + padX * 2);
  const boxH = fontSize * txt.lineHeight + padY * 2;
  const boxRadius = (txt.boxRadius ?? 6) * scaleFactor;

  if (txt.backgroundOpacity > 0) {
    ctx.save();
    ctx.globalAlpha = txt.backgroundOpacity / 100;
    ctx.fillStyle = txt.backgroundColor;
    ctx.beginPath();
    ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, boxRadius);
    ctx.fill();
    if (txt.template === 'lower-third' || txt.template === 'callout-box') {
      ctx.fillStyle = '#B4FF39';
      ctx.fillRect(
        hasArabic ? boxW / 2 - 4 * scaleFactor : -boxW / 2,
        -boxH / 2,
        4 * scaleFactor,
        boxH
      );
    }
    ctx.restore();
  }

  if (txt.shadowBlur > 0) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = txt.shadowBlur * scaleFactor;
    ctx.shadowOffsetY = 3 * scaleFactor;
  }

  let fillStyle: string | CanvasGradient = txt.color;
  if (txt.gradientEnabled) {
    const grad = ctx.createLinearGradient(-boxW / 2, -boxH / 2, boxW / 2, boxH / 2);
    grad.addColorStop(0, txt.color);
    grad.addColorStop(1, txt.gradientEndColor || '#B4FF39');
    fillStyle = grad;
  }

  if (txt.strokeWidth > 0) {
    ctx.strokeStyle = txt.strokeColor;
    ctx.lineWidth = txt.strokeWidth * scaleFactor * 2;
    ctx.lineJoin = 'round';
    ctx.strokeText(spaced, 0, 0);
  }

  if (txt.animation === 'word-highlight' && !hasArabic) {
    const words = displayStr.split(' ');
    const activeIdx =
      Math.floor((localTime / Math.max(0.2, clip.duration)) * words.length) %
      Math.max(1, words.length);
    const totalW = ctx.measureText(displayStr).width;
    let cursorX = -totalW / 2;
    ctx.textAlign = 'left';
    words.forEach((word, i) => {
      const piece = i < words.length - 1 ? `${word} ` : word;
      ctx.fillStyle = i === activeIdx ? '#B4FF39' : fillStyle;
      ctx.fillText(piece, cursorX, 0);
      cursorX += ctx.measureText(piece).width;
    });
  } else {
    ctx.fillStyle = fillStyle;
    ctx.fillText(spaced, 0, 0);
  }
  ctx.direction = 'ltr';
  ctx.restore();
}

function drawElementLayer(
  ctx: CanvasRenderingContext2D,
  clip: TimelineClip,
  width: number,
  height: number,
  currentTime: number
): void {
  const el = clip.element;
  if (!el) return;
  const s = height / 720;

  if (el.shape === 'rec-frame') {
    const m = 42 * s;
    const corner = 28 * s;
    ctx.strokeStyle = el.secondaryColor;
    ctx.lineWidth = 2 * s;
    const drawCorner = (x: number, y: number, dx: number, dy: number) => {
      ctx.beginPath();
      ctx.moveTo(x + dx * corner, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * corner);
      ctx.stroke();
    };
    drawCorner(-width / 2 + m, -height / 2 + m, 1, 1);
    drawCorner(width / 2 - m, -height / 2 + m, -1, 1);
    drawCorner(-width / 2 + m, height / 2 - m, 1, -1);
    drawCorner(width / 2 - m, height / 2 - m, -1, -1);

    const blink = Math.floor(currentTime * 2) % 2 === 0;
    ctx.fillStyle = blink ? '#EF4444' : 'rgba(239,68,68,0.35)';
    ctx.beginPath();
    ctx.arc(-width / 2 + m + 16 * s, -height / 2 + m + 18 * s, 5 * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = el.secondaryColor;
    ctx.font = `600 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(el.label || 'REC · RAW 24FPS', -width / 2 + m + 28 * s, -height / 2 + m + 18 * s);
  } else if (el.shape === 'cinematic-bars') {
    const barH = height * 0.115;
    ctx.fillStyle = '#000000';
    ctx.fillRect(-width / 2, -height / 2, width, barH);
    ctx.fillRect(-width / 2, height / 2 - barH, width, barH);
  } else if (el.shape === 'arrow-callout') {
    ctx.strokeStyle = el.primaryColor;
    ctx.fillStyle = el.primaryColor;
    ctx.lineWidth = 4 * s;
    ctx.beginPath();
    ctx.moveTo(-70 * s, 40 * s);
    ctx.lineTo(40 * s, -20 * s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(52 * s, -26 * s);
    ctx.lineTo(28 * s, -26 * s);
    ctx.lineTo(40 * s, -6 * s);
    ctx.closePath();
    ctx.fill();
  } else if (el.shape === 'subscribe-cta') {
    const bw = 210 * s;
    const bh = 48 * s;
    ctx.fillStyle = el.primaryColor;
    ctx.beginPath();
    ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 8 * s);
    ctx.fill();
    ctx.fillStyle = '#0B0B0D';
    ctx.font = `700 ${Math.round(15 * s)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(el.label || 'SUBSCRIBE', 0, 1);
  } else if (el.shape === 'timecode-stamp') {
    ctx.fillStyle = 'rgba(11, 11, 13, 0.72)';
    ctx.beginPath();
    ctx.roundRect(-90 * s, -20 * s, 180 * s, 40 * s, 4 * s);
    ctx.fill();
    ctx.fillStyle = el.primaryColor;
    ctx.font = `600 ${Math.round(15 * s)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`TC ${currentTime.toFixed(2)}s`, 0, 1);
  }
}

export interface RenderFrameOptions {
  /** Dedicated export <video> elements isolated from the preview LRU pool */
  videoOverrides?: Map<string, HTMLVideoElement>;
  /** Preserve last decoded video frame during seek/buffer transitions instead of flashing black */
  holdLastFrame?: boolean;
  /** True during continuous playback so renderPass does not fight video.play() with hard seeks */
  isPlaying?: boolean;
}

function renderPass(
  ctx: CanvasRenderingContext2D,
  state: EditorState,
  width: number,
  height: number,
  time: number,
  applyGradingAndFx: boolean,
  skipCaptions = false,
  options?: RenderFrameOptions
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#050507';
  ctx.fillRect(0, 0, width, height);

  const videoTracks = state.tracks
    .filter((t) => (t.type === 'video' || t.type === 'adjustment') && t.visible)
    .reverse();

  const anySolo = videoTracks.some((t) => t.solo);

  for (const track of videoTracks) {
    if (anySolo && !track.solo) continue;

    const activeClips = state.clips.filter(
      (c) =>
        c.trackId === track.id &&
        time >= c.startTime &&
        time < c.startTime + c.duration
    );

    for (const clip of activeClips) {
      if (
        skipCaptions &&
        clip.type === 'text' &&
        (clip.text?.template === 'reels-caption' || clip.text?.template === 'minimal-subtitle')
      ) {
        continue;
      }

      const localTime = Math.max(0, time - clip.startTime);

      if (clip.type === 'adjustment' && applyGradingAndFx) {
        applyColorTintsAndPost(ctx, width, height, clip.color, clip.effects, time);
        continue;
      }

      const tx = getClipPropertyValue(clip, 'x', localTime);
      const ty = getClipPropertyValue(clip, 'y', localTime);
      const anchorX = getClipPropertyValue(clip, 'anchorX', localTime);
      const anchorY = getClipPropertyValue(clip, 'anchorY', localTime);
      let scale = getClipPropertyValue(clip, 'scale', localTime);
      let rotation = getClipPropertyValue(clip, 'rotation', localTime);
      let opacity = getClipPropertyValue(clip, 'opacity', localTime) / 100;
      let blur =
        (applyGradingAndFx ? getClipPropertyValue(clip, 'blur', localTime) : 0) +
        (clip.transform.bokehBlur ?? 0);
      const exposure = applyGradingAndFx ? getClipPropertyValue(clip, 'exposure', localTime) : 0;
      const contrast = applyGradingAndFx ? getClipPropertyValue(clip, 'contrast', localTime) : 0;
      const saturation = applyGradingAndFx ? getClipPropertyValue(clip, 'saturation', localTime) : 0;

      // Transition In / Out calculations
      let transOffsetX = 0;
      let dipColor: string | null = null;
      let dipAlpha = 0;

      const applyTrans = (type: TimelineClip['transitionIn']['type'], progress: number) => {
        if (type === 'cross-dissolve' || type === 'fade' || type === 'luma-fade') {
          opacity *= progress;
        } else if (type === 'dip-black') {
          dipColor = '#000000';
          dipAlpha = Math.max(dipAlpha, 1 - progress);
        } else if (type === 'dip-white' || type === 'light-leak') {
          dipColor = type === 'light-leak' ? '#F59E0B' : '#FFFFFF';
          dipAlpha = Math.max(dipAlpha, (1 - progress) * (type === 'light-leak' ? 0.65 : 1));
        } else if (type === 'whip-pan' || type === 'slide') {
          transOffsetX += (1 - progress) * width * 0.45;
          if (type === 'whip-pan') blur += (1 - progress) * 14;
        } else if (type === 'zoom-in') {
          scale *= 1 + (1 - progress) * 0.45;
          opacity *= progress;
        } else if (type === 'zoom-out') {
          scale *= 0.65 + progress * 0.35;
          opacity *= progress;
        } else if (type === 'glitch') {
          transOffsetX += Math.sin(progress * 45) * (1 - progress) * 32;
        }
      };

      if (
        clip.transitionIn.type !== 'none' &&
        clip.transitionIn.duration > 0 &&
        localTime < clip.transitionIn.duration
      ) {
        applyTrans(clip.transitionIn.type, localTime / clip.transitionIn.duration);
      }
      const rem = clip.duration - localTime;
      if (
        clip.transitionOut.type !== 'none' &&
        clip.transitionOut.duration > 0 &&
        rem < clip.transitionOut.duration
      ) {
        applyTrans(clip.transitionOut.type, rem / clip.transitionOut.duration);
      }

      // Camera Shake, Film Gate Weave & Flicker
      let shakeX = 0;
      let shakeY = 0;
      if (applyGradingAndFx && clip.effects.cameraShake > 0) {
        const amp = (clip.effects.cameraShake / 100) * 18;
        shakeX += Math.sin(time * 27.3) * amp;
        shakeY += Math.cos(time * 31.1) * amp;
        rotation += Math.sin(time * 19.7) * (clip.effects.cameraShake / 100) * 2.2;
      }
      if (applyGradingAndFx && (clip.color.gateWeave ?? 0) > 0) {
        const gw = ((clip.color.gateWeave ?? 0) / 100) * 4.5;
        shakeX += Math.sin(time * 13.7) * gw;
        shakeY += Math.cos(time * 17.3) * gw;
        scale *= 1 + gw * 0.008;
      }
      if (applyGradingAndFx && clip.effects.stabilizer) {
        scale *= 1.08;
      }
      if (applyGradingAndFx && clip.effects.flicker > 0) {
        opacity *=
          1 - (Math.sin(time * 48) * 0.5 + 0.5) * (clip.effects.flicker / 100) * 0.35;
      }

      const needsPixelLayer =
        applyGradingAndFx &&
        (clip.effects.chromaKeyEnabled || clip.effects.aiAutoCutout);

      const targetCtx = needsPixelLayer
        ? getOffscreen('layer', width, height).getContext('2d')!
        : ctx;

      if (needsPixelLayer) {
        targetCtx.clearRect(0, 0, width, height);
      }

      targetCtx.save();
      targetCtx.globalAlpha = Math.max(0, Math.min(1, opacity));
      if (!needsPixelLayer) {
        targetCtx.globalCompositeOperation = clip.transform.blendMode || 'source-over';
      }

      // Clip mask shape
      if (clip.transform.mask.shape !== 'none') {
        const mw = (width * clip.transform.mask.sizeX) / 100;
        const mh = (height * clip.transform.mask.sizeY) / 100;
        const mcx = width / 2 + ((clip.transform.mask.offsetX || 0) / 100) * width;
        const mcy = height / 2 + ((clip.transform.mask.offsetY || 0) / 100) * height;
        const radius = ((clip.transform.mask.cornerRadius || 0) * height) / 720;

        targetCtx.beginPath();
        if (clip.transform.mask.invert) {
          targetCtx.rect(0, 0, width, height);
        }
        if (clip.transform.mask.shape === 'rectangle') {
          targetCtx.roundRect(mcx - mw / 2, mcy - mh / 2, mw, mh, radius);
        } else if (clip.transform.mask.shape === 'circle') {
          const r = Math.min(mw, mh) / 2;
          targetCtx.arc(mcx, mcy, r, 0, Math.PI * 2, clip.transform.mask.invert);
        } else if (clip.transform.mask.shape === 'ellipse') {
          targetCtx.ellipse(
            mcx,
            mcy,
            mw / 2,
            mh / 2,
            0,
            0,
            Math.PI * 2,
            clip.transform.mask.invert
          );
        } else if (clip.transform.mask.shape === 'split-linear') {
          const splitEdge = Math.max(0, Math.min(width, mcx));
          targetCtx.rect(0, 0, splitEdge, height);
        }
        targetCtx.clip(clip.transform.mask.invert ? 'evenodd' : 'nonzero');
      }

      const scaleToCanvas = height / 720;
      targetCtx.translate(
        width / 2 + (tx + transOffsetX + shakeX) * scaleToCanvas,
        height / 2 + (ty + shakeY) * scaleToCanvas
      );
      targetCtx.rotate((rotation * Math.PI) / 180);

      // 3D Perspective / Tilt simulation matrix
      const pX = ((clip.transform.perspectiveX ?? 0) * Math.PI) / 180;
      const pY = ((clip.transform.perspectiveY ?? 0) * Math.PI) / 180;
      const tiltRad = ((clip.transform.tilt ?? 0) * Math.PI) / 180;
      if (Math.abs(pX) > 0.001 || Math.abs(pY) > 0.001 || Math.abs(tiltRad) > 0.001) {
        const scaleX3d = Math.max(0.25, Math.cos(pY));
        const scaleY3d = Math.max(0.25, Math.cos(pX));
        const skewX = Math.tan(tiltRad) * 0.45 + Math.sin(pX) * 0.28;
        const skewY = Math.sin(pY) * 0.28;
        targetCtx.transform(scaleX3d, skewY, skewX, scaleY3d, 0, 0);
      }

      targetCtx.scale(scale, scale);
      targetCtx.translate(-anchorX * scaleToCanvas, -anchorY * scaleToCanvas);

      if (clip.type === 'text') {
        if (applyGradingAndFx && blur > 0) {
          targetCtx.filter = `blur(${blur.toFixed(1)}px)`;
        }
        drawTextLayer(targetCtx, clip, width, height, localTime);
      } else if (clip.type === 'element') {
        drawElementLayer(targetCtx, clip, width, height, time);
      } else if (clip.type === 'generator') {
        drawGeneratorLayer(targetCtx, clip, width, height, localTime, time);
      } else {
        const asset = state.assets.find((a) => a.id === clip.assetId);
        if (asset?.offline) {
          // Offline media slate indicator
          targetCtx.fillStyle = '#2A0F14';
          targetCtx.fillRect(-width / 2, -height / 2, width, height);
          targetCtx.fillStyle = '#F87171';
          targetCtx.font = `700 ${Math.round(28 * scaleToCanvas)}px "JetBrains Mono", monospace`;
          targetCtx.textAlign = 'center';
          targetCtx.textBaseline = 'middle';
          targetCtx.fillText('MEDIA OFFLINE — RELINK FILE', 0, 0);
        } else if (asset) {
          const mediaEl = getMediaElement(asset, options?.videoOverrides);
          if (applyGradingAndFx) {
            targetCtx.filter = buildCssFilterForGrade(
              clip.color,
              exposure,
              contrast,
              saturation,
              blur +
                (clip.effects.motionBlur > 0 && state.isPlaying
                  ? clip.effects.motionBlur * 0.05
                  : 0),
              clip.effects.glow,
              clip.effects.aiUpscale
            );
          }

          if (mediaEl instanceof HTMLVideoElement) {
            const mediaTime = computeClipMediaTime(clip, time, mediaEl.duration || clip.sourceDuration);
            const activePlayback = options?.isPlaying ?? state.isPlaying;
            // Only seek inside renderPass if not controlled externally by export overrides,
            // and respect gentle drift thresholds so we never stall active video playback.
            if (!options?.videoOverrides) {
              const needsSeek = shouldHardSeekVideo(
                mediaEl.currentTime,
                mediaTime,
                activePlayback && clip.frozenFrameTime === null && !clip.reversed,
                mediaEl.seeking
              );
              if (needsSeek) {
                const lastSeek = lastSeekTargetMap.get(mediaEl);
                const now = performance.now();
                const minInterval = activePlayback ? 240 : 120;
                if (!lastSeek || now - lastSeek.ts > minInterval || Math.abs(lastSeek.target - mediaTime) > 0.25) {
                  lastSeekTargetMap.set(mediaEl, { target: mediaTime, ts: now });
                  try {
                    mediaEl.currentTime = mediaTime;
                  } catch {}
                }
              }
            }

            const hasLiveFrame =
              mediaEl.readyState >= 2 &&
              !mediaEl.seeking &&
              mediaEl.videoWidth > 0 &&
              mediaEl.videoHeight > 0;

            if (hasLiveFrame) {
              const aspect = mediaEl.videoWidth / mediaEl.videoHeight;
              let drawW = width;
              let drawH = drawW / aspect;
              if (drawH < height) {
                drawH = height;
                drawW = drawH * aspect;
              }
              targetCtx.drawImage(mediaEl, -drawW / 2, -drawH / 2, drawW, drawH);
              captureLastValidVideoFrame(asset.id, mediaEl);
            } else {
              // Hold the last valid decoded frame (or thumbnail fallback) instead of flashing black
              const fallbackSnap = lastValidVideoFrameCache.get(asset.id);
              if (fallbackSnap && fallbackSnap.width > 0 && fallbackSnap.height > 0) {
                const aspect = fallbackSnap.width / fallbackSnap.height;
                let drawW = width;
                let drawH = drawW / aspect;
                if (drawH < height) {
                  drawH = height;
                  drawW = drawH * aspect;
                }
                targetCtx.drawImage(fallbackSnap, -drawW / 2, -drawH / 2, drawW, drawH);
              } else if (mediaEl.readyState >= 2 && mediaEl.videoWidth > 0 && mediaEl.videoHeight > 0) {
                // Even if video.seeking is true, browsers often still retain the previous decoded surface
                const aspect = mediaEl.videoWidth / mediaEl.videoHeight;
                let drawW = width;
                let drawH = drawW / aspect;
                if (drawH < height) {
                  drawH = height;
                  drawW = drawH * aspect;
                }
                targetCtx.drawImage(mediaEl, -drawW / 2, -drawH / 2, drawW, drawH);
              }
            }
          } else if (
            mediaEl instanceof HTMLImageElement &&
            mediaEl.complete &&
            mediaEl.naturalWidth > 0
          ) {
            const aspect = mediaEl.naturalWidth / mediaEl.naturalHeight;
            let drawW = width;
            let drawH = drawW / aspect;
            if (drawH < height) {
              drawH = height;
              drawW = drawH * aspect;
            }
            let kbScale = 1;
            let kbX = 0;
            let kbY = 0;
            if (asset.kenBurns) {
              const effLocal =
                clip.frozenFrameTime !== null
                  ? clip.frozenFrameTime
                  : clip.reversed
                    ? Math.max(0, clip.duration - localTime)
                    : localTime;
              const progress = Math.min(
                1,
                Math.max(0, (effLocal * clip.speed) / Math.max(0.1, clip.duration))
              );
              kbScale =
                asset.kenBurns.startScale +
                (asset.kenBurns.endScale - asset.kenBurns.startScale) * progress;
              kbX = asset.kenBurns.panX * progress * scaleToCanvas;
              kbY = asset.kenBurns.panY * progress * scaleToCanvas;
            }
            targetCtx.save();
            targetCtx.translate(kbX, kbY);
            targetCtx.scale(kbScale, kbScale);
            targetCtx.drawImage(mediaEl, -drawW / 2, -drawH / 2, drawW, drawH);
            targetCtx.restore();
          } else {
            const grad = targetCtx.createLinearGradient(-width / 2, -height / 2, width / 2, height / 2);
            grad.addColorStop(0, '#16161C');
            grad.addColorStop(1, '#23232D');
            targetCtx.fillStyle = grad;
            targetCtx.fillRect(-width / 2, -height / 2, width, height);
          }
        }
      }

      targetCtx.restore();

      // Pixel-level Chroma Key & AI Auto-Cutout compositing
      if (needsPixelLayer) {
        const layerCanvas = getOffscreen('layer', width, height);
        const imgData = targetCtx.getImageData(0, 0, width, height);
        const data = imgData.data;

        if (clip.effects.chromaKeyEnabled) {
          const [kr, kg, kb] = hexToRgb(clip.effects.chromaKeyColor);
          const tol = (clip.effects.chromaKeyTolerance / 100) * 210;
          const soft = Math.max(1, (clip.effects.chromaKeySoftness / 50) * 65);
          const spill = clip.effects.chromaKeySpill / 100;

          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            const dist = Math.sqrt((r - kr) ** 2 + (g - kg) ** 2 + (b - kb) ** 2);
            if (dist < tol) {
              data[i + 3] = 0;
            } else if (dist < tol + soft) {
              const alphaRatio = (dist - tol) / soft;
              data[i + 3] = Math.round(data[i + 3] * alphaRatio);
            }
            if (spill > 0 && kg > kr && kg > kb) {
              const avgRB = (r + b) / 2;
              if (g > avgRB) {
                data[i + 1] = Math.round(g - (g - avgRB) * spill);
              }
            }
          }
        }

        if (clip.effects.aiAutoCutout) {
          const cx = width / 2;
          const cy = height * 0.54;
          const rx = width * 0.27;
          const ry = height * 0.44;
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const norm = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
              if (norm > 1.0) {
                const idx = (y * width + x) * 4;
                const fade = Math.max(0, 1 - (norm - 1) * 4.5);
                data[idx + 3] = Math.round(data[idx + 3] * fade);
              }
            }
          }
        }

        targetCtx.putImageData(imgData, 0, 0);
        ctx.save();
        ctx.globalCompositeOperation = clip.transform.blendMode || 'source-over';
        ctx.drawImage(layerCanvas, 0, 0);
        ctx.restore();
      }

      if (
        applyGradingAndFx &&
        clip.type !== 'text' &&
        clip.type !== 'element' &&
        clip.type !== 'generator'
      ) {
        const activeNodes =
          clip.colorNodes && clip.colorNodes.length > 0
            ? clip.colorNodes.filter((n) => n.enabled).map((n) => n.grade)
            : [clip.color];
        activeNodes.forEach((nodeGrade, idx) => {
          applyColorTintsAndPost(
            ctx,
            width,
            height,
            nodeGrade,
            idx === 0
              ? clip.effects
              : {
                  ...clip.effects,
                  filmGrain: 0,
                  vhsRetro: 0,
                  chromaticAberration: 0,
                  lensFlare: 0,
                },
            time
          );
        });
      }

      if (dipColor && dipAlpha > 0.01) {
        ctx.save();
        ctx.fillStyle = dipColor;
        ctx.globalAlpha = Math.min(1, dipAlpha);
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }
  }
}

export function renderFrame(
  canvas: HTMLCanvasElement,
  state: EditorState,
  overrideTime?: number,
  skipCaptions = false,
  options?: RenderFrameOptions
): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  const time = overrideTime !== undefined ? overrideTime : state.currentTime;
  const holdLastFrame = options?.holdLastFrame !== false;

  // Guard: never wipe an already-painted preview canvas to black when the active video clip
  // is still seeking/buffering its very first frame (readyState < 2 and no cached frame yet).
  if (holdLastFrame && paintedCanvases.has(canvas) && !options?.videoOverrides) {
    const visibleTrackIds = new Set(
      state.tracks.filter((t) => t.type === 'video' && t.visible).map((t) => t.id)
    );
    const activeVideoClips = state.clips.filter(
      (c) =>
        c.type === 'video' &&
        c.assetId &&
        visibleTrackIds.has(c.trackId) &&
        time >= c.startTime &&
        time < c.startTime + c.duration
    );
    let waitingForFirstDecode = false;
    for (const clip of activeVideoClips) {
      const asset = state.assets.find((a) => a.id === clip.assetId);
      if (!asset || !isRealVideoAsset(asset)) continue;
      const vid = getMediaElement(asset);
      if (vid instanceof HTMLVideoElement) {
        const hasFallback = lastValidVideoFrameCache.has(asset.id);
        const ready = vid.readyState >= 2 && !vid.seeking && vid.videoWidth > 0;
        if (!ready && !hasFallback) {
          // Ensure the video is seeking/loading toward the target frame without wiping canvas black
          const mediaTime = computeClipMediaTime(clip, time, vid.duration || clip.sourceDuration);
          if (!vid.seeking && Math.abs(vid.currentTime - mediaTime) > 0.05) {
            try {
              vid.currentTime = mediaTime;
            } catch {}
          }
          waitingForFirstDecode = true;
        }
      }
    }
    if (waitingForFirstDecode) {
      return;
    }
  }

  // 4-Way Still Comparison Mode
  if (state.compareMode === '4-way' && state.stills.length > 0 && overrideTime === undefined) {
    const rawCanvas = getOffscreen('raw', width, height);
    const rawCtx = rawCanvas.getContext('2d')!;
    renderPass(rawCtx, state, width, height, time, true, skipCaptions, options);

    const hw = Math.floor(width / 2);
    const hh = Math.floor(height / 2);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(rawCanvas, 0, 0, hw, hh);

    const selectedStills = state.compareStillIds.length > 0
      ? state.stills.filter((s) => state.compareStillIds.includes(s.id)).slice(0, 3)
      : state.stills.slice(0, 3);

    const slots: [number, number][] = [
      [hw, 0],
      [0, hh],
      [hw, hh],
    ];
    slots.forEach(([sx, sy], idx) => {
      const still = selectedStills[idx];
      if (still) {
        const img = getStillImage(still.id, still.dataUrl);
        if (img.complete && img.naturalWidth > 0) {
          ctx.drawImage(img, sx, sy, hw, hh);
        } else {
          ctx.fillStyle = '#121216';
          ctx.fillRect(sx, sy, hw, hh);
        }
        ctx.fillStyle = 'rgba(11,11,13,0.78)';
        ctx.fillRect(sx + 8, sy + 8, 128, 20);
        ctx.fillStyle = '#38BDF8';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(still.label.slice(0, 18), sx + 14, sy + 18);
      } else {
        ctx.fillStyle = '#0B0B0D';
        ctx.fillRect(sx, sy, hw, hh);
        ctx.fillStyle = '#565664';
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('GRAB STILL TO COMPARE', sx + hw / 2, sy + hh / 2);
      }
    });

    // Cross dividers + live label
    ctx.strokeStyle = '#B4FF39';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hw, 0);
    ctx.lineTo(hw, height);
    ctx.moveTo(0, hh);
    ctx.lineTo(width, hh);
    ctx.stroke();

    ctx.fillStyle = 'rgba(11,11,13,0.82)';
    ctx.fillRect(8, 8, 92, 20);
    ctx.fillStyle = '#B4FF39';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('LIVE GRADE', 14, 18);
    paintedCanvases.add(canvas);
    return;
  }

  // Split-screen comparison (Before/After or Reference Still)
  if ((state.beforeAfterSplit || state.compareMode === 'split') && overrideTime === undefined) {
    renderPass(ctx, state, width, height, time, true, skipCaptions, options);
    const splitX = Math.round(width * state.splitScreenPosition);

    const refStill =
      state.compareMode === 'split' && state.compareStillIds[0]
        ? state.stills.find((s) => s.id === state.compareStillIds[0])
        : null;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, height);
    ctx.clip();
    if (refStill) {
      const img = getStillImage(refStill.id, refStill.dataUrl);
      if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, 0, 0, width, height);
      }
    } else {
      const rawCanvas = getOffscreen('raw', width, height);
      const rawCtx = rawCanvas.getContext('2d')!;
      renderPass(rawCtx, state, width, height, time, false, skipCaptions, options);
      ctx.drawImage(rawCanvas, 0, 0);
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = '#B4FF39';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(splitX, 0);
    ctx.lineTo(splitX, height);
    ctx.stroke();

    ctx.fillStyle = 'rgba(11, 11, 13, 0.8)';
    ctx.fillRect(14, 14, refStill ? 104 : 68, 24);
    ctx.fillRect(width - 78, 14, 64, 24);
    ctx.fillStyle = '#F4F4F6';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(refStill ? 'REF STILL' : 'BEFORE', refStill ? 66 : 48, 26);
    ctx.fillStyle = '#B4FF39';
    ctx.fillText('AFTER', width - 46, 26);
    ctx.restore();
    paintedCanvases.add(canvas);
    return;
  }

  renderPass(ctx, state, width, height, time, true, skipCaptions, options);
  paintedCanvases.add(canvas);
}

export function renderScopeCanvas(
  sourceCanvas: HTMLCanvasElement,
  scopeCanvas: HTMLCanvasElement,
  mode: ScopeViewType
): void {
  const sCtx = scopeCanvas.getContext('2d');
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx || !srcCtx || sourceCanvas.width === 0 || sourceCanvas.height === 0) return;

  const sw = scopeCanvas.width;
  const sh = scopeCanvas.height;
  sCtx.clearRect(0, 0, sw, sh);
  sCtx.fillStyle = '#0B0B0D';
  sCtx.fillRect(0, 0, sw, sh);

  // IRE graticule lines
  sCtx.strokeStyle = 'rgba(255,255,255,0.08)';
  sCtx.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    const y = (sh * i) / 4;
    sCtx.beginPath();
    sCtx.moveTo(0, y);
    sCtx.lineTo(sw, y);
    sCtx.stroke();
  }

  const sampleW = 96;
  const sampleH = 54;
  const mini = getOffscreen('raw', sampleW, sampleH);
  const mCtx = mini.getContext('2d', { willReadFrequently: true })!;
  mCtx.drawImage(sourceCanvas, 0, 0, sampleW, sampleH);
  const { data } = mCtx.getImageData(0, 0, sampleW, sampleH);

  if (mode === 'histogram') {
    const rHist = new Uint32Array(64);
    const gHist = new Uint32Array(64);
    const bHist = new Uint32Array(64);
    let maxVal = 1;
    for (let i = 0; i < data.length; i += 4) {
      const rb = data[i] >> 2;
      const gb = data[i + 1] >> 2;
      const bb = data[i + 2] >> 2;
      rHist[rb]++;
      gHist[gb]++;
      bHist[bb]++;
      maxVal = Math.max(maxVal, rHist[rb], gHist[gb], bHist[bb]);
    }
    const drawChannel = (hist: Uint32Array, color: string) => {
      sCtx.fillStyle = color;
      const barW = sw / 64;
      for (let i = 0; i < 64; i++) {
        const h = (hist[i] / maxVal) * (sh - 8);
        sCtx.fillRect(i * barW, sh - h, barW, h);
      }
    };
    sCtx.globalCompositeOperation = 'screen';
    drawChannel(rHist, 'rgba(239, 68, 68, 0.72)');
    drawChannel(gHist, 'rgba(34, 197, 94, 0.72)');
    drawChannel(bHist, 'rgba(59, 130, 246, 0.72)');
    sCtx.globalCompositeOperation = 'source-over';
  } else if (mode === 'parade') {
    const thirdW = sw / 3;
    const drawParadeCol = (channelOffset: number, startX: number, color: string) => {
      sCtx.fillStyle = color;
      for (let x = 0; x < sampleW; x += 2) {
        const px = startX + (x / sampleW) * (thirdW - 4);
        for (let y = 0; y < sampleH; y += 2) {
          const val = data[(y * sampleW + x) * 4 + channelOffset];
          const py = sh - 4 - (val / 255) * (sh - 8);
          sCtx.fillRect(px, py, 1.5, 1.5);
        }
      }
    };
    drawParadeCol(0, 2, 'rgba(248, 113, 113, 0.55)');
    drawParadeCol(1, thirdW + 2, 'rgba(74, 222, 128, 0.55)');
    drawParadeCol(2, thirdW * 2 + 2, 'rgba(96, 165, 250, 0.55)');
  } else if (mode === 'waveform') {
    sCtx.fillStyle = 'rgba(180, 255, 57, 0.45)';
    for (let x = 0; x < sampleW; x++) {
      const px = (x / sampleW) * sw;
      for (let y = 0; y < sampleH; y += 2) {
        const idx = (y * sampleW + x) * 4;
        const luma = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        const py = sh - 4 - (luma / 255) * (sh - 8);
        sCtx.fillRect(px, py, 2, 1.5);
      }
    }
  } else if (mode === 'vectorscope') {
    const cx = sw / 2;
    const cy = sh / 2;
    const radius = Math.min(sw, sh) * 0.44;
    sCtx.strokeStyle = 'rgba(255,255,255,0.14)';
    sCtx.beginPath();
    sCtx.arc(cx, cy, radius, 0, Math.PI * 2);
    sCtx.stroke();
    sCtx.beginPath();
    sCtx.arc(cx, cy, radius * 0.5, 0, Math.PI * 2);
    sCtx.stroke();

    // Broadcast Skin Tone Indicator Line (I-Line ~123 deg in Cb/Cr plane)
    const skinAngle = (-123 * Math.PI) / 180;
    sCtx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
    sCtx.lineWidth = 1.25;
    sCtx.beginPath();
    sCtx.moveTo(cx, cy);
    sCtx.lineTo(cx + Math.cos(skinAngle) * radius, cy + Math.sin(skinAngle) * radius);
    sCtx.stroke();
    sCtx.fillStyle = 'rgba(245, 158, 11, 0.85)';
    sCtx.font = '600 8px "JetBrains Mono", monospace';
    sCtx.fillText('SKIN', cx + Math.cos(skinAngle) * (radius + 6) - 18, cy + Math.sin(skinAngle) * (radius + 4) + 2);

    for (let i = 0; i < data.length; i += 8) {
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const cb = -0.1687 * r - 0.3313 * g + 0.5 * b;
      const cr = 0.5 * r - 0.4187 * g - 0.0813 * b;
      const px = cx + cb * radius * 2.1;
      const py = cy - cr * radius * 2.1;
      sCtx.fillStyle = `rgba(${data[i]}, ${data[i + 1]}, ${data[i + 2]}, 0.55)`;
      sCtx.fillRect(px, py, 2, 2);
    }
  }
}

