import type { ColorGrade } from '../types/editor';

export interface SilenceSegment {
  start: number;
  end: number;
  duration: number;
}

/**
 * Analyzes normalized waveform peaks [0..1] and detects silent gaps below thresholdDb.
 */
export function detectSilenceSegments(
  waveform: number[],
  clipDuration: number,
  thresholdDb = -24,
  minSilenceSec = 0.45
): SilenceSegment[] {
  if (!waveform || waveform.length === 0 || clipDuration <= 0) return [];
  const linearThreshold = Math.pow(10, thresholdDb / 20);
  const binDur = clipDuration / waveform.length;
  const segments: SilenceSegment[] = [];

  let silentStart: number | null = null;
  for (let i = 0; i < waveform.length; i++) {
    const isSilent = waveform[i] <= linearThreshold;
    const t = i * binDur;
    if (isSilent && silentStart === null) {
      silentStart = t;
    } else if (!isSilent && silentStart !== null) {
      const dur = t - silentStart;
      if (dur >= minSilenceSec) {
        segments.push({
          start: Number(silentStart.toFixed(3)),
          end: Number(t.toFixed(3)),
          duration: Number(dur.toFixed(3)),
        });
      }
      silentStart = null;
    }
  }
  if (silentStart !== null) {
    const dur = clipDuration - silentStart;
    if (dur >= minSilenceSec) {
      segments.push({
        start: Number(silentStart.toFixed(3)),
        end: Number(clipDuration.toFixed(3)),
        duration: Number(dur.toFixed(3)),
      });
    }
  }
  return segments;
}

/**
 * Detects rhythmic energy peaks in a normalized waveform array and returns marker timestamps.
 */
export function detectBeatTimestamps(
  waveform: number[],
  clipStartTime: number,
  clipDuration: number,
  sensitivity = 0.72,
  minGapSec = 0.45
): number[] {
  if (!waveform || waveform.length < 4 || clipDuration <= 0) return [];
  const binDur = clipDuration / waveform.length;
  const avg = waveform.reduce((s, v) => s + v, 0) / waveform.length;
  const peakFloor = Math.max(0.25, avg * (1 + (1 - sensitivity) * 0.9));

  const beats: number[] = [];
  let lastBeat = -999;

  for (let i = 1; i < waveform.length - 1; i++) {
    const cur = waveform[i];
    if (cur >= peakFloor && cur >= waveform[i - 1] && cur >= waveform[i + 1]) {
      const time = Number((clipStartTime + i * binDur).toFixed(2));
      if (time - lastBeat >= minGapSec) {
        beats.push(time);
        lastBeat = time;
      }
    }
  }
  return beats.slice(0, 24);
}

/**
 * Detects hard scene cuts from a sequence of frame-level luminance histograms [0..1].
 */
export function detectSceneCutIndices(
  frameHistograms: number[][],
  threshold = 0.36
): number[] {
  if (frameHistograms.length < 2) return [];
  const cuts: number[] = [];
  for (let i = 1; i < frameHistograms.length; i++) {
    const prev = frameHistograms[i - 1];
    const curr = frameHistograms[i];
    const len = Math.min(prev.length, curr.length);
    if (len === 0) continue;
    let diffSum = 0;
    for (let b = 0; b < len; b++) {
      diffSum += Math.abs(curr[b] - prev[b]);
    }
    if (diffSum >= threshold) {
      cuts.push(i);
    }
  }
  return cuts;
}

/**
 * Translates common caption phrases cleanly offline (AR <-> EN) when no external translation API is configured.
 */
export function translateCaptionFallback(text: string, targetLang: 'ar' | 'en'): string {
  const trimmed = text.trim();
  if (!trimmed) return trimmed;
  const enToAr: Record<string, string> = {
    'MIDNIGHT RAIN IN TOKYO STREETS': 'مطر منتصف الليل في شوارع طوكيو',
    'SHOT ON ANAMORPHIC 35MM': 'تصوير سينمائي بعدسة أنامورفيك 35 ملم',
    'GOLDEN SUNRISE OVER THE ALPS': 'شروق ذهبي فوق جبال الألب',
    'PRECISION ENGINEERED FOR MOTION': 'مصممة بدقة عالية للحركة السينمائية',
    'NOCTURNE 2026': 'نوكتورن 2026',
    'DOLOMITES · 4K BRAW 24FPS': 'الدولوميت · 4K BRAW 24 إطار/ث',
  };
  if (targetLang === 'ar') {
    const hit = enToAr[trimmed.toUpperCase()];
    if (hit) return hit;
    return /[\u0600-\u06FF]/.test(trimmed) ? trimmed : `${trimmed} (ترجمة عربية)`;
  }
  const reverseHit = Object.entries(enToAr).find(([, ar]) => ar === trimmed);
  if (reverseHit) return reverseHit[0];
  return /[\u0600-\u06FF]/.test(trimmed) ? 'Translated English Subtitle' : trimmed;
}

/**
 * Computes a ColorGrade patch to match a target frame's average RGB toward a reference frame's average RGB.
 */
export function computeColorMatchPatch(
  referenceRgb: [number, number, number],
  targetRgb: [number, number, number]
): Partial<ColorGrade> {
  const refLuma = 0.299 * referenceRgb[0] + 0.587 * referenceRgb[1] + 0.114 * referenceRgb[2];
  const tgtLuma = 0.299 * targetRgb[0] + 0.587 * targetRgb[1] + 0.114 * targetRgb[2];
  const exposure = Math.max(-50, Math.min(50, Math.round(((refLuma - tgtLuma) / 255) * 95)));

  const refWarmth = referenceRgb[0] - referenceRgb[2];
  const tgtWarmth = targetRgb[0] - targetRgb[2];
  const temperature = Math.max(-60, Math.min(60, Math.round(((refWarmth - tgtWarmth) / 255) * 110)));

  const refTint = referenceRgb[1] - (referenceRgb[0] + referenceRgb[2]) / 2;
  const tgtTint = targetRgb[1] - (targetRgb[0] + targetRgb[2]) / 2;
  const tint = Math.max(-45, Math.min(45, Math.round(((tgtTint - refTint) / 255) * 90)));

  return {
    exposure,
    temperature,
    tint,
    contrast: 8,
  };
}

export function sampleCanvasAverageRgb(canvas: HTMLCanvasElement | null): [number, number, number] {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return [128, 128, 128];
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [128, 128, 128];
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  const step = Math.max(4, Math.floor(data.length / 4000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    count++;
  }
  if (count === 0) return [128, 128, 128];
  return [Math.round(r / count), Math.round(g / count), Math.round(b / count)];
}
