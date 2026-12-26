import type {
  AnimatableProperty,
  AspectRatioKey,
  AudioConfig,
  ColorGrade,
  CurvePoint,
  CustomCubeLut,
  EasingType,
  EffectsConfig,
  ExportConfig,
  ExpressionPreset,
  Keyframe,
  TimelineClip,
  TransformConfig,
} from '../types/editor';

export function createDefaultCurvePoints(flatMid = false): CurvePoint[] {
  if (flatMid) {
    return [
      { x: 0, y: 0.5 },
      { x: 0.25, y: 0.5 },
      { x: 0.5, y: 0.5 },
      { x: 0.75, y: 0.5 },
      { x: 1, y: 0.5 },
    ];
  }
  return [
    { x: 0, y: 0 },
    { x: 0.25, y: 0.25 },
    { x: 0.5, y: 0.5 },
    { x: 0.75, y: 0.75 },
    { x: 1, y: 1 },
  ];
}

export function createDefaultColorGrade(): ColorGrade {
  return {
    lift: { x: 0, y: 0, luma: 0 },
    gamma: { x: 0, y: 0, luma: 0 },
    gain: { x: 0, y: 0, luma: 0 },
    offset: { x: 0, y: 0, luma: 0 },
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temperature: 0,
    tint: 0,
    saturation: 0,
    vibrance: 0,
    sharpness: 0,
    vignette: 0,
    vignetteSoftness: 65,
    vignetteRoundness: 100,
    halation: 0,
    gateWeave: 0,
    warperX: 0,
    warperY: 0,
    logTransform: 'none',
    lut: 'none',
    curves: {
      shadows: 0,
      midtones: 0,
      highlights: 0,
      masterPts: createDefaultCurvePoints(false),
      redPts: createDefaultCurvePoints(false),
      greenPts: createDefaultCurvePoints(false),
      bluePts: createDefaultCurvePoints(false),
      hueVsSatPts: createDefaultCurvePoints(true),
      hueVsLumPts: createDefaultCurvePoints(true),
    },
    hslQualifier: {
      enabled: false,
      targetHue: 25,
      hueRange: 30,
      satShift: 0,
      lumShift: 0,
      hueShift: 0,
    },
  };
}

export function createDefaultEffects(): EffectsConfig {
  return {
    blur: 0,
    motionBlur: 0,
    chromaticAberration: 0,
    filmGrain: 0,
    vhsRetro: 0,
    glow: 0,
    cameraShake: 0,
    lensFlare: 0,
    flicker: 0,
    stabilizer: false,
    motionTrackLock: false,
    aiAutoCutout: false,
    aiUpscale: false,
    chromaKeyEnabled: false,
    chromaKeyColor: '#00d800',
    chromaKeyTolerance: 42,
    chromaKeySoftness: 12,
    chromaKeySpill: 25,
  };
}

export function createDefaultTransform(): TransformConfig {
  return {
    x: 0,
    y: 0,
    anchorX: 0,
    anchorY: 0,
    scale: 1,
    rotation: 0,
    opacity: 100,
    perspectiveX: 0,
    perspectiveY: 0,
    tilt: 0,
    bokehBlur: 0,
    blendMode: 'source-over',
    mask: {
      shape: 'none',
      offsetX: 0,
      offsetY: 0,
      sizeX: 75,
      sizeY: 75,
      feather: 0,
      cornerRadius: 12,
      invert: false,
    },
  };
}

export function createDefaultAudio(): AudioConfig {
  return {
    volumeDb: 0,
    pan: 0,
    fadeIn: 0,
    fadeOut: 0,
    eqBass: 0,
    eqMid: 0,
    eqTreble: 0,
    pitchShift: 0,
    reverb: 0,
    denoise: false,
    vocalIsolation: false,
    deEsser: false,
    limiterEnabled: true,
    compThreshold: -18,
    compRatio: 4,
    audioRole: 'music',
    autoDucking: false,
    dynamicsPreset: 'off',
  };
}

export function getAspectDimensions(
  aspect: AspectRatioKey,
  baseHeight = 720
): { width: number; height: number } {
  switch (aspect) {
    case '16:9':
      return { width: Math.round((baseHeight * 16) / 9), height: baseHeight };
    case '9:16':
      return { width: Math.round((baseHeight * 9) / 16), height: baseHeight };
    case '1:1':
      return { width: baseHeight, height: baseHeight };
    case '4:5':
      return { width: Math.round((baseHeight * 4) / 5), height: baseHeight };
    case '2.39:1':
      return { width: Math.round(baseHeight * 2.39), height: baseHeight };
  }
}

export function formatTimecode(seconds: number, fps = 24): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalFrames = Math.floor(safe * fps + 0.0001);
  const frames = totalFrames % fps;
  const totalSec = Math.floor(totalFrames / fps);
  const secs = totalSec % 60;
  const mins = Math.floor(totalSec / 60) % 60;
  const hours = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatShortDuration(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe % 1) * 1000);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)},${pad(ms, 3)}`;
}

export function generateSrtFromClips(clips: TimelineClip[]): string {
  const textClips = clips
    .filter((c) => c.type === 'text' && c.text?.content.trim())
    .sort((a, b) => a.startTime - b.startTime);

  return textClips
    .map((clip, idx) => {
      const start = formatSrtTime(clip.startTime);
      const end = formatSrtTime(clip.startTime + clip.duration);
      return `${idx + 1}\n${start} --> ${end}\n${clip.text?.content.trim()}\n`;
    })
    .join('\n');
}

export function generateEdlFromClips(projectName: string, clips: TimelineClip[], fps = 24): string {
  const sorted = [...clips]
    .filter((c) => c.type === 'video' || c.type === 'image' || c.type === 'audio')
    .sort((a, b) => a.startTime - b.startTime);
  const lines: string[] = [`TITLE: ${projectName}`, 'FCM: NON-DROP FRAME', ''];
  sorted.forEach((clip, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const channel = clip.type === 'audio' ? 'A' : 'V';
    const srcIn = formatTimecode(clip.sourceOffset, fps);
    const srcOut = formatTimecode(clip.sourceOffset + clip.duration, fps);
    const recIn = formatTimecode(clip.startTime, fps);
    const recOut = formatTimecode(clip.startTime + clip.duration, fps);
    lines.push(`${num}  AX       ${channel}     C        ${srcIn} ${srcOut} ${recIn} ${recOut}`);
    lines.push(`* FROM CLIP NAME: ${clip.name}`);
  });
  return lines.join('\n');
}

export function evaluateEasing(t: number, easing: EasingType): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'linear':
      return clamped;
    case 'ease-in':
      return clamped * clamped * clamped;
    case 'ease-out': {
      const inv = 1 - clamped;
      return 1 - inv * inv * inv;
    }
    case 'ease-in-out':
      return clamped < 0.5
        ? 4 * clamped * clamped * clamped
        : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
  }
}

export function sampleCurvePoints(points: CurvePoint[] | undefined, x: number): number {
  if (!points || points.length === 0) return x;
  const sorted = [...points].sort((a, b) => a.x - b.x);
  if (x <= sorted[0].x) return sorted[0].y;
  const last = sorted[sorted.length - 1];
  if (x >= last.x) return last.y;
  for (let i = 0; i < sorted.length - 1; i++) {
    const p0 = sorted[i];
    const p1 = sorted[i + 1];
    if (x >= p0.x && x <= p1.x) {
      const span = Math.max(0.0001, p1.x - p0.x);
      const t = (x - p0.x) / span;
      return Math.max(0, Math.min(1, p0.y + (p1.y - p0.y) * t));
    }
  }
  return x;
}

export function evaluateExpressionDelta(
  expression: ExpressionPreset | undefined,
  prop: AnimatableProperty,
  localTime: number,
  clipDuration: number
): number {
  if (!expression || expression === 'none') return 0;

  const ampMap: Record<AnimatableProperty, number> = {
    x: 18,
    y: 14,
    anchorX: 12,
    anchorY: 12,
    scale: 0.08,
    rotation: 6,
    opacity: 22,
    blur: 3,
    volume: 4,
    exposure: 15,
    contrast: 12,
    saturation: 18,
  };
  const amp = ampMap[prop] ?? 10;

  switch (expression) {
    case 'wiggle':
      return (
        (Math.sin(localTime * 11.3) * 0.55 + Math.cos(localTime * 19.7) * 0.45) * amp
      );
    case 'pulse':
      return Math.sin(localTime * Math.PI * 1.5) * amp;
    case 'loop-out': {
      const cycle = Math.max(0.5, clipDuration * 0.35);
      const phase = (localTime % cycle) / cycle;
      return (phase - 0.5) * 2 * amp;
    }
    case 'bounce': {
      const t = localTime % 1.2;
      return Math.abs(Math.sin(t * Math.PI * 2.5)) * Math.exp(-t * 1.8) * amp * 1.4;
    }
    case 'beat-sync': {
      // 118 BPM synced rhythmic pump
      const beatSec = 60 / 118;
      const phase = (localTime % beatSec) / beatSec;
      return Math.exp(-phase * 5.5) * amp * 1.2;
    }
    default:
      return 0;
  }
}

export function interpolateKeyframes(
  keyframes: Keyframe[] | undefined,
  localTime: number,
  fallbackValue: number
): number {
  if (!keyframes || keyframes.length === 0) {
    return fallbackValue;
  }
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) {
    return sorted[0].value;
  }
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) {
    return last.value;
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (localTime >= k0.time && localTime <= k1.time) {
      const span = k1.time - k0.time;
      if (span <= 0.00001) return k1.value;
      const rawT = (localTime - k0.time) / span;
      const easedT = evaluateEasing(rawT, k0.easing);
      return k0.value + (k1.value - k0.value) * easedT;
    }
  }
  return fallbackValue;
}

export function getClipPropertyValue(
  clip: TimelineClip,
  prop: AnimatableProperty,
  localTime: number
): number {
  let base = 0;
  switch (prop) {
    case 'x':
      base = clip.transform.x;
      break;
    case 'y':
      base = clip.transform.y;
      break;
    case 'anchorX':
      base = clip.transform.anchorX;
      break;
    case 'anchorY':
      base = clip.transform.anchorY;
      break;
    case 'scale':
      base = clip.transform.scale;
      break;
    case 'rotation':
      base = clip.transform.rotation;
      break;
    case 'opacity':
      base = clip.transform.opacity;
      break;
    case 'blur':
      base = clip.effects.blur;
      break;
    case 'volume':
      base = clip.audio.volumeDb;
      break;
    case 'exposure':
      base = clip.color.exposure;
      break;
    case 'contrast':
      base = clip.color.contrast;
      break;
    case 'saturation':
      base = clip.color.saturation;
      break;
  }
  const keyframed = interpolateKeyframes(clip.keyframes[prop], localTime, base);
  const exprDelta = evaluateExpressionDelta(
    clip.expressions?.[prop],
    prop,
    localTime,
    clip.duration
  );
  const combined = keyframed + exprDelta;
  if (prop === 'opacity') return Math.max(0, Math.min(100, combined));
  if (prop === 'scale') return Math.max(0.05, combined);
  if (prop === 'blur') return Math.max(0, combined);
  return combined;
}

export function splitClipAtTime(
  clip: TimelineClip,
  splitTime: number,
  newId: string
): [TimelineClip, TimelineClip] | null {
  const minPiece = 0.15;
  if (
    splitTime <= clip.startTime + minPiece ||
    splitTime >= clip.startTime + clip.duration - minPiece
  ) {
    return null;
  }
  const leftDuration = Number((splitTime - clip.startTime).toFixed(4));
  const rightDuration = Number((clip.duration - leftDuration).toFixed(4));

  const splitKeyframes = (isRight: boolean) => {
    const result: TimelineClip['keyframes'] = {};
    for (const [prop, list] of Object.entries(clip.keyframes) as [
      AnimatableProperty,
      Keyframe[] | undefined
    ][]) {
      if (!list || list.length === 0) continue;
      if (!isRight) {
        const filtered = list.filter((k) => k.time <= leftDuration);
        if (filtered.length > 0) result[prop] = filtered;
      } else {
        const shifted = list
          .filter((k) => k.time >= leftDuration)
          .map((k) => ({
            ...k,
            id: `${k.id}_r`,
            time: Number((k.time - leftDuration).toFixed(4)),
          }));
        if (shifted.length > 0) result[prop] = shifted;
      }
    }
    return result;
  };

  const leftClip: TimelineClip = {
    ...clip,
    duration: leftDuration,
    transitionOut: { type: 'none', duration: 0 },
    keyframes: splitKeyframes(false),
  };

  const rightClip: TimelineClip = {
    ...clip,
    id: newId,
    name: `${clip.name} (2)`,
    startTime: Number(splitTime.toFixed(4)),
    duration: rightDuration,
    sourceOffset: Number((clip.sourceOffset + leftDuration * clip.speed).toFixed(4)),
    transitionIn: { type: 'none', duration: 0 },
    keyframes: splitKeyframes(true),
  };

  return [leftClip, rightClip];
}

export function rippleDeleteClip(
  clips: TimelineClip[],
  clipId: string
): TimelineClip[] {
  const target = clips.find((c) => c.id === clipId);
  if (!target) return clips;
  const gap = target.duration;
  const cutPoint = target.startTime;
  return clips
    .filter((c) => c.id !== clipId)
    .map((c) => {
      if (c.trackId === target.trackId && c.startTime >= cutPoint) {
        return {
          ...c,
          startTime: Math.max(0, Number((c.startTime - gap).toFixed(4))),
        };
      }
      return c;
    });
}

export function findSnapTime(
  candidateTime: number,
  clips: TimelineClip[],
  ignoreClipId: string | null,
  playheadTime: number,
  thresholdSeconds: number
): number {
  const snapPoints: number[] = [0, playheadTime];
  for (const clip of clips) {
    if (clip.id === ignoreClipId) continue;
    snapPoints.push(clip.startTime, clip.startTime + clip.duration);
  }
  let closest = candidateTime;
  let minDiff = thresholdSeconds;
  for (const point of snapPoints) {
    const diff = Math.abs(point - candidateTime);
    if (diff < minDiff) {
      minDiff = diff;
      closest = point;
    }
  }
  return Math.max(0, Number(closest.toFixed(4)));
}

export function calculateTimelineDuration(clips: TimelineClip[], minDuration = 16): number {
  let maxEnd = minDuration;
  for (const clip of clips) {
    const end = clip.startTime + clip.duration;
    if (end > maxEnd) maxEnd = end;
  }
  return Number((maxEnd + 2).toFixed(2));
}

export function estimateExportSizeMB(config: ExportConfig, durationSeconds: number): number {
  const safeDuration = Math.max(1, durationSeconds);
  if (config.format === 'Audio Only') {
    const srMult = config.audioSampleRate === 48000 ? 1.09 : 1;
    return Number((safeDuration * 0.04 * srMult).toFixed(2));
  }
  const resMultiplier: Record<ExportConfig['resolution'], number> = {
    '720p': 0.65,
    '1080p': 1,
    '2K': 1.55,
    '4K': 2.6,
  };
  const codecMultiplier: Record<ExportConfig['codec'], number> = {
    'H.264': 1,
    'H.265/HEVC': 0.72,
    ProRes: 3.4,
    VP9: 0.82,
  };
  const fpsMultiplier = config.fps / 30;
  const formatMultiplier = config.format === 'GIF' ? 1.8 : config.format === 'WEBM' ? 0.85 : 1;
  const modeMultiplier = config.bitrateMode === 'CBR' ? 1.12 : 0.94;
  const effectiveMbps =
    config.bitrateMbps *
    resMultiplier[config.resolution] *
    codecMultiplier[config.codec] *
    Math.sqrt(fpsMultiplier) *
    formatMultiplier *
    modeMultiplier;
  const videoMB = (effectiveMbps * safeDuration) / 8;
  const audioMB = config.format === 'GIF' ? 0 : safeDuration * 0.025;
  return Number(Math.max(0.1, videoMB + audioMB).toFixed(2));
}

export function parseCubeLutText(name: string, text: string): CustomCubeLut {
  const lines = text.split(/\r?\n/);
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || /^[A-Z_]+/.test(line)) continue;
    const parts = line.split(/\s+/).map(Number);
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      rSum += parts[0];
      gSum += parts[1];
      bSum += parts[2];
      count++;
    }
  }
  if (count === 0) {
    return { name, rGain: 1.05, gGain: 1.0, bGain: 0.95, contrast: 1.08, saturation: 1.1 };
  }
  const rAvg = rSum / count;
  const gAvg = gSum / count;
  const bAvg = bSum / count;
  const mid = Math.max(0.1, (rAvg + gAvg + bAvg) / 3);
  return {
    name,
    rGain: Number(Math.max(0.6, Math.min(1.5, rAvg / mid)).toFixed(3)),
    gGain: Number(Math.max(0.6, Math.min(1.5, gAvg / mid)).toFixed(3)),
    bGain: Number(Math.max(0.6, Math.min(1.5, bAvg / mid)).toFixed(3)),
    contrast: 1.1,
    saturation: 1.08,
  };
}

export function dbToLinearGain(db: number): number {
  if (db <= -48) return 0;
  return Math.pow(10, db / 20);
}
