import {
  detectBeatTimestamps,
  detectSceneCutIndices,
  detectSilenceSegments,
  type SilenceSegment,
} from './audioAnalysis';
import type { MediaWorkerRequest, MediaWorkerResponse } from '../workers/waveformWorker';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type MediaWorkerPayload = DistributiveOmit<MediaWorkerRequest, 'id'>;

interface PendingJob {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  onProgress?: (pct: number) => void;
}

/**
 * Pure synchronous waveform peak downsampler used as fallback when Web Workers are unavailable
 * (e.g. Node.js unit tests or restricted browser sandboxes).
 */
export function computeWaveformPeaksSync(samples: Float32Array, bins = 96): number[] {
  const safeBins = Math.max(8, Math.min(2048, Math.floor(bins)));
  if (!samples || samples.length === 0) {
    return Array.from({ length: safeBins }, () => 0.05);
  }
  const blockSize = Math.max(1, Math.floor(samples.length / safeBins));
  const peaks: number[] = new Array(safeBins);
  for (let i = 0; i < safeBins; i++) {
    let peak = 0;
    const start = i * blockSize;
    const end = Math.min(samples.length, start + blockSize);
    const stride = Math.max(1, Math.floor(blockSize / 256));
    for (let j = start; j < end; j += stride) {
      const val = Math.abs(samples[j]);
      if (val > peak) peak = val;
    }
    peaks[i] = Number(Math.max(0.03, Math.min(1, peak)).toFixed(3));
  }
  return peaks;
}

class MediaWorkerPool {
  private worker: Worker | null = null;
  private workerFailed = false;
  private nextId = 1;
  private pending = new Map<number, PendingJob>();

  private ensureWorker(): Worker | null {
    if (this.workerFailed || typeof Worker === 'undefined' || typeof window === 'undefined') {
      return null;
    }
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL('../workers/waveformWorker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (event: MessageEvent<MediaWorkerResponse>) => {
        const msg = event.data;
        const job = this.pending.get(msg.id);
        if (!job) return;
        if (msg.type === 'progress') {
          job.onProgress?.(msg.progress);
          return;
        }
        this.pending.delete(msg.id);
        if (msg.type === 'result') {
          job.resolve(msg.data);
        } else {
          job.reject(new Error(msg.message));
        }
      };
      w.onerror = () => {
        this.workerFailed = true;
        this.worker = null;
        for (const [, job] of this.pending.entries()) {
          job.reject(new Error('Worker crashed'));
        }
        this.pending.clear();
      };
      this.worker = w;
      return w;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private runJob<T>(
    payload: MediaWorkerPayload,
    transfer: Transferable[] = [],
    onProgress?: (pct: number) => void
  ): Promise<T> | null {
    const worker = this.ensureWorker();
    if (!worker) return null;
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
        onProgress,
      });
      worker.postMessage({ ...payload, id } as MediaWorkerRequest, transfer);
    });
  }

  public async computeWaveformPeaks(
    samples: Float32Array,
    bins = 96,
    onProgress?: (pct: number) => void
  ): Promise<number[]> {
    // Copy into standalone buffer so transferring never detaches caller's AudioBuffer backing store
    const copy = new Float32Array(samples.length);
    copy.set(samples);

    const workerPromise = this.runJob<number[]>(
      { type: 'compute-waveform', samples: copy, bins },
      [copy.buffer],
      onProgress
    );
    if (workerPromise) {
      try {
        return await workerPromise;
      } catch {
        // Fall through to safe synchronous fallback
      }
    }
    onProgress?.(50);
    const peaks = computeWaveformPeaksSync(samples, bins);
    onProgress?.(100);
    return peaks;
  }

  public async detectSilence(
    waveform: number[],
    clipDuration: number,
    thresholdDb = -24,
    minSilenceSec = 0.45,
    onProgress?: (pct: number) => void
  ): Promise<SilenceSegment[]> {
    const workerPromise = this.runJob<SilenceSegment[]>(
      { type: 'detect-silence', waveform, clipDuration, thresholdDb, minSilenceSec },
      [],
      onProgress
    );
    if (workerPromise) {
      try {
        return await workerPromise;
      } catch {}
    }
    onProgress?.(50);
    const res = detectSilenceSegments(waveform, clipDuration, thresholdDb, minSilenceSec);
    onProgress?.(100);
    return res;
  }

  public async detectBeats(
    waveform: number[],
    clipStartTime: number,
    clipDuration: number,
    sensitivity = 0.72,
    minGapSec = 0.45,
    onProgress?: (pct: number) => void
  ): Promise<number[]> {
    const workerPromise = this.runJob<number[]>(
      { type: 'detect-beats', waveform, clipStartTime, clipDuration, sensitivity, minGapSec },
      [],
      onProgress
    );
    if (workerPromise) {
      try {
        return await workerPromise;
      } catch {}
    }
    onProgress?.(50);
    const res = detectBeatTimestamps(waveform, clipStartTime, clipDuration, sensitivity, minGapSec);
    onProgress?.(100);
    return res;
  }

  public async detectSceneCuts(
    histograms: number[][],
    threshold = 0.36,
    onProgress?: (pct: number) => void
  ): Promise<number[]> {
    const workerPromise = this.runJob<number[]>(
      { type: 'detect-scene-cuts', histograms, threshold },
      [],
      onProgress
    );
    if (workerPromise) {
      try {
        return await workerPromise;
      } catch {}
    }
    onProgress?.(50);
    const res = detectSceneCutIndices(histograms, threshold);
    onProgress?.(100);
    return res;
  }

  public dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pending.clear();
  }
}

export const mediaWorkerPool = new MediaWorkerPool();
