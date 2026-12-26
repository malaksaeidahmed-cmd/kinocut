/// <reference lib="webworker" />

export type MediaWorkerRequest =
  | {
      id: number;
      type: 'compute-waveform';
      samples: Float32Array;
      bins: number;
    }
  | {
      id: number;
      type: 'detect-silence';
      waveform: number[];
      clipDuration: number;
      thresholdDb: number;
      minSilenceSec: number;
    }
  | {
      id: number;
      type: 'detect-beats';
      waveform: number[];
      clipStartTime: number;
      clipDuration: number;
      sensitivity: number;
      minGapSec: number;
    }
  | {
      id: number;
      type: 'detect-scene-cuts';
      histograms: number[][];
      threshold: number;
    };

export type MediaWorkerResponse =
  | { id: number; type: 'progress'; progress: number }
  | { id: number; type: 'result'; data: unknown }
  | { id: number; type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<MediaWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === 'compute-waveform') {
      const { samples, bins } = msg;
      const safeBins = Math.max(8, Math.min(2048, Math.floor(bins)));
      const blockSize = Math.max(1, Math.floor(samples.length / safeBins));
      const peaks: number[] = new Array(safeBins);
      const reportEvery = Math.max(1, Math.floor(safeBins / 8));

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
        if ((i + 1) % reportEvery === 0) {
          ctx.postMessage({
            id: msg.id,
            type: 'progress',
            progress: Math.round(((i + 1) / safeBins) * 100),
          } satisfies MediaWorkerResponse);
        }
      }
      ctx.postMessage({
        id: msg.id,
        type: 'result',
        data: peaks,
      } satisfies MediaWorkerResponse);
      return;
    }

    if (msg.type === 'detect-silence') {
      const { waveform, clipDuration, thresholdDb, minSilenceSec } = msg;
      ctx.postMessage({ id: msg.id, type: 'progress', progress: 25 } satisfies MediaWorkerResponse);
      const segments: Array<{ start: number; end: number; duration: number }> = [];
      if (waveform.length > 0 && clipDuration > 0) {
        const linearThreshold = Math.pow(10, thresholdDb / 20);
        const binDur = clipDuration / waveform.length;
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
      }
      ctx.postMessage({ id: msg.id, type: 'progress', progress: 100 } satisfies MediaWorkerResponse);
      ctx.postMessage({ id: msg.id, type: 'result', data: segments } satisfies MediaWorkerResponse);
      return;
    }

    if (msg.type === 'detect-beats') {
      const { waveform, clipStartTime, clipDuration, sensitivity, minGapSec } = msg;
      ctx.postMessage({ id: msg.id, type: 'progress', progress: 30 } satisfies MediaWorkerResponse);
      const beats: number[] = [];
      if (waveform.length >= 4 && clipDuration > 0) {
        const binDur = clipDuration / waveform.length;
        let sum = 0;
        for (let i = 0; i < waveform.length; i++) sum += waveform[i];
        const avg = sum / waveform.length;
        const peakFloor = Math.max(0.25, avg * (1 + (1 - sensitivity) * 0.9));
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
      }
      ctx.postMessage({ id: msg.id, type: 'progress', progress: 100 } satisfies MediaWorkerResponse);
      ctx.postMessage({
        id: msg.id,
        type: 'result',
        data: beats.slice(0, 24),
      } satisfies MediaWorkerResponse);
      return;
    }

    if (msg.type === 'detect-scene-cuts') {
      const { histograms, threshold } = msg;
      ctx.postMessage({ id: msg.id, type: 'progress', progress: 35 } satisfies MediaWorkerResponse);
      const cuts: number[] = [];
      for (let i = 1; i < histograms.length; i++) {
        const prev = histograms[i - 1];
        const curr = histograms[i];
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
      ctx.postMessage({ id: msg.id, type: 'progress', progress: 100 } satisfies MediaWorkerResponse);
      ctx.postMessage({ id: msg.id, type: 'result', data: cuts } satisfies MediaWorkerResponse);
    }
  } catch (err) {
    ctx.postMessage({
      id: msg.id,
      type: 'error',
      message: (err as Error)?.message || 'Worker processing failed',
    } satisfies MediaWorkerResponse);
  }
};
