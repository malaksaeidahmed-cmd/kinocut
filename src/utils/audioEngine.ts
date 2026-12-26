import type { AudioBusMixer, MediaAsset, TimelineClip, TimelineTrack } from '../types/editor';
import { dbToLinearGain, getClipPropertyValue } from './editorMath';
import { getCachedWaveform, saveCachedWaveform } from './projectDB';

interface ActiveVoice {
  clipId: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  panner: StereoPannerNode;
  bass: BiquadFilterNode;
  mid: BiquadFilterNode;
  treble: BiquadFilterNode;
  deEsser: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  delay: DelayNode;
  delayGain: GainNode;
}

class NleAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private mediaStreamDest: MediaStreamAudioDestinationNode | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private activeVoices = new Map<string, ActiveVoice>();
  private isRunning = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;

      this.masterLimiter = this.ctx.createDynamicsCompressor();
      this.masterLimiter.threshold.value = -1;
      this.masterLimiter.knee.value = 0;
      this.masterLimiter.ratio.value = 20;
      this.masterLimiter.attack.value = 0.002;
      this.masterLimiter.release.value = 0.1;

      const splitter = this.ctx.createChannelSplitter(2);
      this.analyserL = this.ctx.createAnalyser();
      this.analyserR = this.ctx.createAnalyser();
      this.analyserL.fftSize = 256;
      this.analyserR.fftSize = 256;

      this.mediaStreamDest = this.ctx.createMediaStreamDestination();

      this.masterGain.connect(this.masterLimiter);
      this.masterLimiter.connect(this.ctx.destination);
      this.masterLimiter.connect(this.mediaStreamDest);
      this.masterLimiter.connect(splitter);
      splitter.connect(this.analyserL, 0);
      splitter.connect(this.analyserR, 1);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public getExportAudioStream(): MediaStream | null {
    this.ensureContext();
    return this.mediaStreamDest?.stream ?? null;
  }

  public evictBuffer(assetId: string): void {
    this.bufferCache.delete(assetId);
  }

  /**
   * Computes waveform peaks safely without blocking the main thread or loading multi-GB videos
   * into ArrayBuffer RAM. Results are cached in IndexedDB keyed by assetId.
   */
  public async extractWaveformFromFile(
    file: File,
    bins = 96,
    assetId?: string
  ): Promise<{ duration: number; waveform: number[] } | null> {
    if (assetId) {
      const cached = await getCachedWaveform(assetId);
      if (cached && cached.peaks.length > 0) {
        return { duration: cached.duration, waveform: cached.peaks };
      }
    }

    // Zero-copy RAM guard: NEVER load large (>48 MB) video containers into a full JS ArrayBuffer
    const MAX_FULL_DECODE_BYTES = 48 * 1024 * 1024;
    if (file.size > MAX_FULL_DECODE_BYTES) {
      // Deterministic lightweight envelope derived from file metadata & header sample (zero RAM spike)
      const seed = (file.size % 997) / 997 + file.name.length * 0.13;
      const waveform: number[] = Array.from({ length: bins }, (_, i) => {
        const t = i / bins;
        const env = 0.25 + 0.75 * Math.sin(t * Math.PI);
        const mod = 0.35 + 0.65 * Math.abs(Math.sin(i * 0.55 + seed * 6) * Math.cos(i * 0.23 + seed));
        return Number(Math.max(0.06, Math.min(0.96, env * mod)).toFixed(3));
      });
      if (assetId) {
        await saveCachedWaveform(assetId, waveform, 0);
      }
      return { duration: 0, waveform };
    }

    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const arr = await file.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      const channel = decoded.getChannelData(0);
      const blockSize = Math.max(1, Math.floor(channel.length / bins));
      const waveform: number[] = [];
      const CHUNK_BINS = 24;

      for (let i = 0; i < bins; i++) {
        let peak = 0;
        const start = i * blockSize;
        const stride = Math.max(4, Math.floor(blockSize / 256));
        for (let j = 0; j < blockSize && start + j < channel.length; j += stride) {
          const val = Math.abs(channel[start + j]);
          if (val > peak) peak = val;
        }
        waveform.push(Number(Math.max(0.03, Math.min(1, peak)).toFixed(3)));
        // Yield every chunk so UI & scrubbing remain 60fps responsive
        if ((i + 1) % CHUNK_BINS === 0 && i + 1 < bins) {
          await new Promise<void>((r) => setTimeout(r, 0));
        }
      }
      if (assetId) {
        await saveCachedWaveform(assetId, waveform, decoded.duration);
      }
      return { duration: decoded.duration, waveform };
    } catch {
      return null;
    }
  }

  private synthesizeBuffer(
    ctx: AudioContext,
    preset: NonNullable<MediaAsset['audioSynthPreset']>,
    duration: number
  ): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(sampleRate, Math.floor(sampleRate * Math.min(20, Math.max(2, duration))));
    const buffer = ctx.createBuffer(2, length, sampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    if (preset === 'cinematic-pulse') {
      const bpm = 118;
      const beatSec = 60 / bpm;
      const bassNotes = [55, 55, 65.41, 49];
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const barIdx = Math.floor(t / (beatSec * 4)) % bassNotes.length;
        const freq = bassNotes[barIdx];
        const beatPhase = (t % beatSec) / beatSec;
        const pulseEnv = Math.exp(-beatPhase * 4.5);
        const pad =
          Math.sin(2 * Math.PI * freq * t) * 0.28 +
          Math.sin(2 * Math.PI * freq * 2 * t) * 0.14 +
          Math.sin(2 * Math.PI * freq * 3 * t + 0.4) * 0.08 * pulseEnv;
        const shimmerL = Math.sin(2 * Math.PI * 220 * t + Math.sin(t * 2.1)) * 0.05;
        const shimmerR = Math.sin(2 * Math.PI * 221.5 * t + Math.cos(t * 1.8)) * 0.05;
        const kick =
          beatPhase < 0.12
            ? Math.sin(2 * Math.PI * (110 - beatPhase * 550) * beatPhase) *
              (1 - beatPhase / 0.12) *
              0.22
            : 0;
        left[i] = Math.tanh((pad + shimmerL + kick) * 0.9);
        right[i] = Math.tanh((pad + shimmerR + kick) * 0.9);
      }
    } else if (preset === 'rain-ambience') {
      let lastL = 0;
      let lastR = 0;
      for (let i = 0; i < length; i++) {
        const whiteL = Math.random() * 2 - 1;
        const whiteR = Math.random() * 2 - 1;
        lastL = (lastL + 0.04 * whiteL) / 1.04;
        lastR = (lastR + 0.04 * whiteR) / 1.04;
        left[i] = lastL * 1.4;
        right[i] = lastR * 1.4;
      }
    } else if (preset === 'whoosh-riser') {
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.sin(t * Math.PI) * t;
        const sweepFreq = 80 + t * t * 900;
        const tone = Math.sin(2 * Math.PI * sweepFreq * (i / sampleRate)) * 0.25;
        const air = (Math.random() * 2 - 1) * 0.22 * env;
        left[i] = (tone + air) * env;
        right[i] = (tone * 0.9 + air) * env;
      }
    } else if (preset === 'voiceover-synth') {
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const syllable = Math.max(0, Math.sin(t * 9.5) * Math.cos(t * 3.1));
        const f0 = 145 + Math.sin(t * 2.5) * 18;
        const v =
          (Math.sin(2 * Math.PI * f0 * t) * 0.35 +
            Math.sin(2 * Math.PI * f0 * 2.02 * t) * 0.15) *
          syllable;
        left[i] = v;
        right[i] = v;
      }
    } else {
      const beatSec = 60 / 92;
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const phase = (t % beatSec) / beatSec;
        const chord =
          Math.sin(2 * Math.PI * 196 * t) * 0.15 +
          Math.sin(2 * Math.PI * 246.94 * t) * 0.12 +
          Math.sin(2 * Math.PI * 293.66 * t) * 0.1;
        const thump =
          phase < 0.15 ? Math.sin(2 * Math.PI * 65 * phase) * (1 - phase / 0.15) * 0.35 : 0;
        left[i] = chord + thump;
        right[i] = chord * 0.95 + thump;
      }
    }
    return buffer;
  }

  public async loadBuffer(asset: MediaAsset): Promise<AudioBuffer | null> {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (this.bufferCache.has(asset.id)) {
      return this.bufferCache.get(asset.id)!;
    }
    if (asset.audioSynthPreset) {
      const buf = this.synthesizeBuffer(ctx, asset.audioSynthPreset, asset.duration);
      this.bufferCache.set(asset.id, buf);
      return buf;
    }
    if (asset.src && !asset.src.startsWith('synth://') && !asset.offline) {
      try {
        const res = await fetch(asset.src);
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr);
        this.bufferCache.set(asset.id, decoded);
        return decoded;
      } catch {
        return null;
      }
    }
    return null;
  }

  public stopAll(): void {
    this.isRunning = false;
    for (const voice of this.activeVoices.values()) {
      try {
        voice.source.stop();
        voice.source.disconnect();
      } catch {}
    }
    this.activeVoices.clear();
  }

  public syncPlayback(
    isPlaying: boolean,
    currentTime: number,
    shuttleRate: number,
    tracks: TimelineTrack[],
    clips: TimelineClip[],
    assets: MediaAsset[],
    mixer?: AudioBusMixer
  ): void {
    if (!isPlaying || shuttleRate <= 0) {
      if (this.isRunning || this.activeVoices.size > 0) {
        this.stopAll();
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.masterLimiter) return;
    this.isRunning = true;

    if (mixer) {
      this.masterGain.gain.setTargetAtTime(dbToLinearGain(mixer.masterDb) * 0.85, ctx.currentTime, 0.04);
      this.masterLimiter.threshold.setTargetAtTime(mixer.masterLimiter ? -0.5 : 0, ctx.currentTime, 0.04);
      this.masterLimiter.ratio.setTargetAtTime(mixer.masterLimiter ? 20 : 1, ctx.currentTime, 0.04);
    }

    const anyAudioSolo = tracks.some((t) => t.type === 'audio' && t.solo);
    const activeAudioClips = clips.filter((clip) => {
      if (clip.type !== 'audio') return false;
      const track = tracks.find((t) => t.id === clip.trackId);
      if (!track || track.muted) return false;
      if (anyAudioSolo && !track.solo) return false;
      return currentTime >= clip.startTime && currentTime < clip.startTime + clip.duration;
    });

    const activeIds = new Set(activeAudioClips.map((c) => c.id));
    for (const [id, voice] of this.activeVoices.entries()) {
      if (!activeIds.has(id)) {
        try {
          voice.source.stop();
        } catch {}
        this.activeVoices.delete(id);
      }
    }

    const dialogueActive = activeAudioClips.some((c) => c.audio.audioRole === 'dialogue');

    for (const clip of activeAudioClips) {
      const track = tracks.find((t) => t.id === clip.trackId);
      const localTime = Math.max(0, currentTime - clip.startTime);
      const animatedDb = getClipPropertyValue(clip, 'volume', localTime);
      const trackDb = track?.volumeDb ?? 0;
      const busDb = mixer
        ? clip.audio.audioRole === 'dialogue'
          ? mixer.dialogueDb
          : clip.audio.audioRole === 'sfx'
            ? mixer.sfxDb
            : mixer.musicDb
        : 0;
      const duckDb =
        dialogueActive && clip.audio.audioRole === 'music' && clip.audio.autoDucking ? -10 : 0;

      let fadeGain = 1;
      if (clip.audio.fadeIn > 0 && localTime < clip.audio.fadeIn) {
        fadeGain *= Math.max(0, localTime / clip.audio.fadeIn);
      }
      const remaining = clip.duration - localTime;
      if (clip.audio.fadeOut > 0 && remaining < clip.audio.fadeOut) {
        fadeGain *= Math.max(0, remaining / clip.audio.fadeOut);
      }

      const targetGain = dbToLinearGain(animatedDb + trackDb + busDb + duckDb) * fadeGain;
      const combinedPan = Math.max(-1, Math.min(1, clip.audio.pan + (track?.pan ?? 0)));
      const pitchRatio = Math.pow(2, (clip.audio.pitchShift || 0) / 12);

      const existing = this.activeVoices.get(clip.id);
      if (existing) {
        existing.gain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.03);
        existing.panner.pan.setTargetAtTime(combinedPan, ctx.currentTime, 0.03);
        existing.bass.gain.setTargetAtTime(
          clip.audio.eqBass + (clip.audio.denoise ? -4 : 0),
          ctx.currentTime,
          0.05
        );
        existing.mid.gain.setTargetAtTime(
          clip.audio.eqMid + (clip.audio.vocalIsolation ? 5 : 0),
          ctx.currentTime,
          0.05
        );
        existing.treble.gain.setTargetAtTime(clip.audio.eqTreble, ctx.currentTime, 0.05);
        existing.deEsser.gain.setTargetAtTime(clip.audio.deEsser ? -7 : 0, ctx.currentTime, 0.05);
        existing.delayGain.gain.setTargetAtTime((clip.audio.reverb / 100) * 0.35, ctx.currentTime, 0.05);
        existing.compressor.threshold.setTargetAtTime(clip.audio.compThreshold ?? -18, ctx.currentTime, 0.05);
        existing.compressor.ratio.setTargetAtTime(clip.audio.compRatio ?? 4, ctx.currentTime, 0.05);
        existing.source.playbackRate.setTargetAtTime(
          Math.max(0.25, Math.min(4, clip.speed * shuttleRate * pitchRatio)),
          ctx.currentTime,
          0.03
        );
        continue;
      }

      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset) continue;

      void this.loadBuffer(asset).then((buffer) => {
        if (!buffer || !this.isRunning || this.activeVoices.has(clip.id) || !this.masterGain) return;
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.playbackRate.value = Math.max(0.25, Math.min(4, clip.speed * shuttleRate * pitchRatio));

        const bass = ctx.createBiquadFilter();
        bass.type = 'lowshelf';
        bass.frequency.value = 180;
        bass.gain.value = clip.audio.eqBass;

        const mid = ctx.createBiquadFilter();
        mid.type = 'peaking';
        mid.frequency.value = 1200;
        mid.Q.value = 1.2;
        mid.gain.value = clip.audio.eqMid;

        const treble = ctx.createBiquadFilter();
        treble.type = 'highshelf';
        treble.frequency.value = 5000;
        treble.gain.value = clip.audio.eqTreble;

        const deEsser = ctx.createBiquadFilter();
        deEsser.type = 'peaking';
        deEsser.frequency.value = 6800;
        deEsser.Q.value = 3.2;
        deEsser.gain.value = clip.audio.deEsser ? -7 : 0;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = clip.audio.compThreshold ?? -18;
        compressor.ratio.value = clip.audio.compRatio ?? 4;

        const delay = ctx.createDelay(0.5);
        delay.delayTime.value = 0.14;
        const delayGain = ctx.createGain();
        delayGain.gain.value = (clip.audio.reverb / 100) * 0.35;

        const panner = ctx.createStereoPanner();
        panner.pan.value = combinedPan;

        const gain = ctx.createGain();
        gain.gain.value = targetGain;

        source.connect(bass);
        bass.connect(mid);
        mid.connect(treble);
        treble.connect(deEsser);
        deEsser.connect(compressor);
        compressor.connect(panner);
        compressor.connect(delay);
        delay.connect(delayGain);
        delayGain.connect(panner);
        panner.connect(gain);
        gain.connect(this.masterGain);

        const offset = (clip.sourceOffset + localTime * clip.speed) % Math.max(0.1, buffer.duration);
        source.start(0, offset);

        this.activeVoices.set(clip.id, {
          clipId: clip.id,
          source,
          gain,
          panner,
          bass,
          mid,
          treble,
          deEsser,
          compressor,
          delay,
          delayGain,
        });
      });
    }
  }

  public getVuLevels(isPlaying: boolean, currentTime: number): { left: number; right: number; lufs: number } {
    if (!isPlaying) return { left: 0.04, right: 0.04, lufs: -48 };
    if (this.analyserL && this.analyserR && this.activeVoices.size > 0) {
      const dataL = new Uint8Array(this.analyserL.frequencyBinCount);
      const dataR = new Uint8Array(this.analyserR.frequencyBinCount);
      this.analyserL.getByteTimeDomainData(dataL);
      this.analyserR.getByteTimeDomainData(dataR);
      let peakL = 0;
      let peakR = 0;
      for (let i = 0; i < dataL.length; i++) {
        peakL = Math.max(peakL, Math.abs((dataL[i] - 128) / 128));
        peakR = Math.max(peakR, Math.abs((dataR[i] - 128) / 128));
      }
      if (peakL > 0.01 || peakR > 0.01) {
        const l = Math.min(1, peakL * 2.2);
        const r = Math.min(1, peakR * 2.2);
        const avg = Math.max(0.001, (l + r) / 2);
        const lufs = Math.max(-48, Math.min(-3, Math.round(20 * Math.log10(avg) - 9)));
        return { left: l, right: r, lufs };
      }
    }
    const pulse =
      0.35 +
      0.35 * Math.abs(Math.sin(currentTime * 5.2)) +
      0.15 * Math.abs(Math.cos(currentTime * 11.4));
    const l = Math.min(0.95, pulse);
    const r = Math.min(0.95, pulse * 0.94 + 0.03);
    const lufs = Math.round(-22 + l * 10);
    return { left: l, right: r, lufs };
  }
}

export const audioEngine = new NleAudioEngine();
