import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  evaluateEasing,
  interpolateKeyframes,
  evaluateExpressionDelta,
  sampleCurvePoints,
  splitClipAtTime,
  rippleDeleteClip,
  findSnapTime,
  estimateExportSizeMB,
  generateSrtFromClips,
  generateEdlFromClips,
  parseCubeLutText,
  createDefaultAudio,
  createDefaultColorGrade,
  createDefaultEffects,
  createDefaultTransform,
} from './editorMath';
import { parseSrtOrVtt } from './srtParser';
import {
  detectSilenceSegments,
  detectBeatTimestamps,
  detectSceneCutIndices,
  computeColorMatchPatch,
  translateCaptionFallback,
} from './audioAnalysis';
import { LRUResourcePool, getNearbyVideoAssetIds } from './lruPool';
import { serializeEditorProject, formatBytes } from './projectDB';
import { createEmptyProjectState } from './demoProject';
import { computeClipMediaTime, shouldHardSeekVideo } from './renderEngine';
import {
  computeExportDimensions,
  computeExportRange,
  selectSupportedExportFormat,
} from './exportEngine';
import {
  AUDIO_CHUNK_FRAMES,
  buildPlanarAudioChunk,
  computeClipAudioSchedule,
  formatEtaSeconds,
  resolveEffectiveExportEngine,
  selectAudioEncoderConfigs,
  selectH264CodecCandidates,
} from './webCodecsExporter';
import { computeWaveformPeaksSync, mediaWorkerPool } from './workerPool';
import type { TimelineClip, Keyframe } from '../types/editor';

function makeTestClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-1',
    trackId: 'track-v1',
    name: 'Test Clip',
    type: 'video',
    startTime: 2,
    duration: 6,
    sourceOffset: 0,
    sourceDuration: 10,
    speed: 1,
    speedRamp: 'constant',
    opticalFlow: false,
    reversed: false,
    frozenFrameTime: null,
    transform: createDefaultTransform(),
    color: createDefaultColorGrade(),
    effects: createDefaultEffects(),
    audio: createDefaultAudio(),
    transitionIn: { type: 'none', duration: 0 },
    transitionOut: { type: 'none', duration: 0 },
    keyframes: {},
    colorTag: '#38BDF8',
    ...overrides,
  };
}

test('formatTimecode formats hours, minutes, seconds, and frames accurately', () => {
  assert.equal(formatTimecode(0, 24), '00:00:00:00');
  assert.equal(formatTimecode(1.5, 24), '00:00:01:12');
  assert.equal(formatTimecode(65.25, 24), '00:01:05:06');
  assert.equal(formatTimecode(-4, 30), '00:00:00:00');
});

test('evaluateEasing handles linear and cubic bezier presets within [0, 1]', () => {
  assert.equal(evaluateEasing(0.5, 'linear'), 0.5);
  assert.equal(evaluateEasing(0.5, 'ease-in'), 0.125);
  assert.equal(evaluateEasing(0.5, 'ease-out'), 0.875);
  assert.equal(evaluateEasing(0.5, 'ease-in-out'), 0.5);
  assert.ok(evaluateEasing(0.25, 'ease-in-out') < 0.25);
  assert.ok(evaluateEasing(0.75, 'ease-in-out') > 0.75);
});

test('interpolateKeyframes clamps boundaries and interpolates smoothly', () => {
  const kfs: Keyframe[] = [
    { id: 'k1', time: 1, value: 100, easing: 'linear' },
    { id: 'k2', time: 3, value: 200, easing: 'linear' },
  ];
  assert.equal(interpolateKeyframes(kfs, 0, 50), 100);
  assert.equal(interpolateKeyframes(kfs, 2, 50), 150);
  assert.equal(interpolateKeyframes(kfs, 5, 50), 200);
  assert.equal(interpolateKeyframes(undefined, 2, 75), 75);
});

test('evaluateExpressionDelta computes procedural deltas for wiggle, pulse, and beat-sync', () => {
  assert.equal(evaluateExpressionDelta('none', 'scale', 1.2, 5), 0);
  assert.notEqual(evaluateExpressionDelta('wiggle', 'x', 0.4, 5), 0);
  assert.ok(evaluateExpressionDelta('beat-sync', 'scale', 0.01, 5) > 0);
});

test('sampleCurvePoints interpolates piecewise RGB curve points cleanly', () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 0.5, y: 0.75 },
    { x: 1, y: 1 },
  ];
  assert.equal(sampleCurvePoints(pts, 0.25), 0.375);
  assert.equal(sampleCurvePoints(pts, 0.5), 0.75);
  assert.equal(sampleCurvePoints(pts, 0.75), 0.875);
});

test('splitClipAtTime splits duration, offsets, and partitions keyframes', () => {
  const clip = makeTestClip({
    startTime: 2,
    duration: 6,
    sourceOffset: 1,
    keyframes: {
      opacity: [
        { id: 'a', time: 1, value: 50, easing: 'linear' },
        { id: 'b', time: 4, value: 100, easing: 'linear' },
      ],
    },
  });
  const res = splitClipAtTime(clip, 5, 'clip-2');
  assert.ok(res !== null);
  const [left, right] = res!;
  assert.equal(left.startTime, 2);
  assert.equal(left.duration, 3);
  assert.equal(right.id, 'clip-2');
  assert.equal(right.startTime, 5);
  assert.equal(right.duration, 3);
  assert.equal(right.sourceOffset, 4);
  assert.equal(left.keyframes.opacity?.length, 1);
  assert.equal(right.keyframes.opacity?.[0].time, 1);
});

test('splitClipAtTime rejects splits outside clip bounds', () => {
  const clip = makeTestClip({ startTime: 2, duration: 4 });
  assert.equal(splitClipAtTime(clip, 2.05, 'x'), null);
  assert.equal(splitClipAtTime(clip, 6.5, 'x'), null);
});

test('rippleDeleteClip removes target and shifts subsequent clips on same track only', () => {
  const c1 = makeTestClip({ id: 'c1', trackId: 'v1', startTime: 0, duration: 4 });
  const c2 = makeTestClip({ id: 'c2', trackId: 'v1', startTime: 4, duration: 3 });
  const c3 = makeTestClip({ id: 'c3', trackId: 'v2', startTime: 4, duration: 3 });
  const next = rippleDeleteClip([c1, c2, c3], 'c1');
  assert.equal(next.length, 2);
  assert.equal(next.find((c) => c.id === 'c2')?.startTime, 0);
  assert.equal(next.find((c) => c.id === 'c3')?.startTime, 4);
});

test('findSnapTime magnetically snaps to nearby playhead and clip edges', () => {
  const c1 = makeTestClip({ id: 'c1', startTime: 0, duration: 5 });
  assert.equal(findSnapTime(5.12, [c1], 'moving', 10, 0.25), 5);
  assert.equal(findSnapTime(9.88, [c1], 'moving', 10, 0.25), 10);
  assert.equal(findSnapTime(7.2, [c1], 'moving', 10, 0.25), 7.2);
});

test('estimateExportSizeMB scales with resolution, codec, bitrateMode, and format', () => {
  const base = {
    resolution: '1080p' as const,
    fps: 30 as const,
    format: 'MP4' as const,
    codec: 'H.264' as const,
    bitrateMbps: 16,
    bitrateMode: 'VBR' as const,
    audioSampleRate: 48000 as const,
    colorTag: 'Rec.709' as const,
    burnInCaptions: true,
    rangeMode: 'full' as const,
    engine: 'browser-mediarecorder' as const,
  };
  const size1080 = estimateExportSizeMB(base, 10);
  const size4kProRes = estimateExportSizeMB({ ...base, resolution: '4K', format: 'MOV', codec: 'ProRes', bitrateMode: 'CBR' }, 10);
  const sizeAudio = estimateExportSizeMB({ ...base, format: 'Audio Only' }, 10);
  assert.ok(size4kProRes > size1080);
  assert.ok(sizeAudio < size1080);
});

test('generateSrtFromClips and generateEdlFromClips produce valid broadcast outputs', () => {
  const txt = makeTestClip({
    id: 't1',
    type: 'text',
    startTime: 1.5,
    duration: 2.5,
    text: {
      content: 'NIGHT IN TOKYO',
      template: 'cinematic-title',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 48,
      fontWeight: 700,
      color: '#FFFFFF',
      strokeColor: '#000000',
      strokeWidth: 0,
      shadowBlur: 12,
      backgroundColor: '#000000',
      backgroundOpacity: 0,
      letterSpacing: 6,
      lineHeight: 1.2,
      animation: 'fade-up',
    },
  });
  const srt = generateSrtFromClips([txt]);
  assert.match(srt, /00:00:01,500 --> 00:00:04,000/);
  assert.match(srt, /NIGHT IN TOKYO/);

  const vid = makeTestClip({ id: 'v1', name: 'Shot_01.mp4', startTime: 0, duration: 4 });
  const edl = generateEdlFromClips('Nocturne', [vid], 24);
  assert.match(edl, /TITLE: Nocturne/);
  assert.match(edl, /FROM CLIP NAME: Shot_01\.mp4/);
});

test('parseCubeLutText parses valid RGB triplets into balanced channel gains', () => {
  const cube = `TITLE "Warm Film"\nLUT_3D_SIZE 2\n0.1 0.05 0.02\n0.9 0.7 0.5\n`;
  const parsed = parseCubeLutText('Warm Film.cube', cube);
  assert.equal(parsed.name, 'Warm Film.cube');
  assert.ok(parsed.rGain > parsed.bGain);
});

test('parseSrtOrVtt parses Arabic and English SRT and WebVTT captions accurately', () => {
  const srt = `1\n00:00:00,500 --> 00:00:02,750\nأهلاً بكم في كينو كات\n\n2\n00:00:03,000 --> 00:00:05,200\nShot on 4K Anamorphic\n`;
  const parsed = parseSrtOrVtt(srt);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].startTime, 0.5);
  assert.equal(parsed[0].endTime, 2.75);
  assert.equal(parsed[0].text, 'أهلاً بكم في كينو كات');
  assert.equal(parsed[1].startTime, 3);
});

test('audioAnalysis detects silence, beats, scene cuts, color match, and translates captions', () => {
  const wave = [0.6, 0.7, 0.02, 0.01, 0.02, 0.01, 0.85, 0.2, 0.9, 0.1];
  const silences = detectSilenceSegments(wave, 5, -24, 0.5);
  assert.equal(silences.length, 1);
  assert.ok(silences[0].duration >= 1.5);

  const beats = detectBeatTimestamps(wave, 0, 5, 0.7, 0.4);
  assert.ok(beats.length >= 2);

  const cuts = detectSceneCutIndices([
    [0.8, 0.1, 0.1],
    [0.78, 0.12, 0.1],
    [0.1, 0.2, 0.7],
  ], 0.5);
  assert.deepEqual(cuts, [2]);

  const match = computeColorMatchPatch([200, 150, 100], [100, 120, 180]);
  assert.ok((match.exposure ?? 0) > 0);
  assert.ok((match.temperature ?? 0) > 0);

  assert.equal(translateCaptionFallback('MIDNIGHT RAIN IN TOKYO STREETS', 'ar'), 'مطر منتصف الليل في شوارع طوكيو');
});

test('LRUResourcePool enforces max capacity, refreshes recency, and prunes inactive keys', () => {
  const evicted: string[] = [];
  const pool = new LRUResourcePool<string>(3, (key) => evicted.push(key));
  pool.set('a', 'video-a');
  pool.set('b', 'video-b');
  pool.set('c', 'video-c');
  // Touch 'a' so 'b' becomes least-recently-used
  assert.equal(pool.get('a'), 'video-a');
  pool.set('d', 'video-d');
  assert.deepEqual(evicted, ['b']);
  assert.equal(pool.size, 3);
  assert.deepEqual(pool.keys(), ['c', 'a', 'd']);

  const pruned = pool.pruneOutside(new Set(['d']));
  assert.equal(pruned, 2);
  assert.deepEqual(pool.keys(), ['d']);
  assert.deepEqual(evicted, ['b', 'c', 'a']);
});

test('getNearbyVideoAssetIds selects only video clips within lookahead window on large timelines', () => {
  const clips = Array.from({ length: 60 }, (_, i) => ({
    assetId: `asset-${i}`,
    type: i % 5 === 0 ? 'audio' : 'video',
    startTime: i * 4,
    duration: 4,
  }));
  const nearby = getNearbyVideoAssetIds(clips, 40, 4.5);
  assert.ok(nearby.has('asset-9')); // 36..40
  assert.ok(!nearby.has('asset-10')); // audio clip (index 10 % 5 === 0)
  assert.ok(nearby.has('asset-11')); // 44..48 overlaps 44.5
  assert.ok(!nearby.has('asset-0'));
  assert.ok(!nearby.has('asset-50'));
});

test('serializeEditorProject strips ephemeral blob URLs and preserves builtin assets cleanly', () => {
  const state = createEmptyProjectState({ name: 'Feature_Edit', aspectRatio: '16:9', fps: 24 });
  state.assets = [
    {
      id: 'local-1',
      name: 'A001_C001.mp4',
      type: 'video',
      folder: 'a-roll',
      colorLabel: '#38BDF8',
      tags: ['4k'],
      src: 'blob:http://localhost:3000/abc-123',
      duration: 120,
      width: 3840,
      height: 2160,
      fps: 24,
      bitrateMbps: 45,
      codec: 'H.265',
      format: 'MP4',
      audioChannels: 'Stereo',
      storageKind: 'blob',
      fileSizeBytes: 500_000_000,
      needsPermission: true,
    },
    {
      id: 'builtin-1',
      name: 'Synth Plate',
      type: 'video',
      folder: 'b-roll',
      colorLabel: '#B4FF39',
      tags: ['synth'],
      src: 'synth:neon',
      duration: 10,
      width: 1920,
      height: 1080,
      fps: 24,
      bitrateMbps: 18,
      codec: 'ProRes',
      format: 'MOV',
      audioChannels: 'None',
      storageKind: 'builtin',
    },
  ];
  const serialized = serializeEditorProject(state);
  assert.equal(serialized.name, 'Feature_Edit');
  assert.equal(serialized.assets[0].src, '');
  assert.equal(serialized.assets[0].needsPermission, false);
  assert.equal(serialized.assets[1].src, 'synth:neon');
  assert.ok(serialized.estimatedBytes >= 500_000_000);
  assert.equal(formatBytes(0), '0 KB');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB');
});

test('LRUResourcePool never evicts protected active playhead keys', () => {
  const evicted: string[] = [];
  const pool = new LRUResourcePool<string>(2, (key) => evicted.push(key));
  pool.set('active-clip', 'vid-active');
  pool.setProtectedKeys(new Set(['active-clip']));
  pool.set('bg-1', 'vid-1');
  pool.set('bg-2', 'vid-2');
  assert.deepEqual(evicted, ['bg-1']);
  assert.equal(pool.get('active-clip'), 'vid-active');
  pool.pruneOutside(new Set(['bg-2']));
  assert.equal(pool.get('active-clip'), 'vid-active');
});

test('shouldHardSeekVideo avoids thrashing video.currentTime during active playback', () => {
  // Small drift during playback (<= 0.18s) must NOT hard-seek
  assert.equal(shouldHardSeekVideo(10.0, 10.12, true, false), false);
  // Larger drift during playback (> 0.18s) triggers gentle correction
  assert.equal(shouldHardSeekVideo(10.0, 10.25, true, false), true);
  // Never re-seek while video is already seeking
  assert.equal(shouldHardSeekVideo(10.0, 15.0, true, true), false);
  assert.equal(shouldHardSeekVideo(10.0, 15.0, false, true), false);
  // Paused scrubbing uses tighter accuracy threshold (> 0.04s)
  assert.equal(shouldHardSeekVideo(10.0, 10.08, false, false), true);

  const clip = makeTestClip({ startTime: 5, duration: 20, sourceOffset: 2, sourceDuration: 60, speed: 1 });
  assert.equal(computeClipMediaTime(clip, 15, 60), 12);
});

test('computeExportRange preserves full 60s timeline duration and respects In/Out bounds', () => {
  const state = createEmptyProjectState({ name: 'Long_Cut' });
  state.clips = [makeTestClip({ startTime: 0, duration: 62.5, sourceDuration: 62.5 })];
  state.duration = 62.5;

  const fullRange = computeExportRange(state);
  assert.equal(fullRange.startTime, 0);
  assert.equal(fullRange.endTime, 62.5);
  assert.equal(fullRange.duration, 62.5);

  const ioState = {
    ...state,
    inPoint: 10,
    outPoint: 25,
    exportConfig: { ...state.exportConfig, rangeMode: 'in-out' as const },
  };
  const ioRange = computeExportRange(ioState);
  assert.equal(ioRange.startTime, 10);
  assert.equal(ioRange.endTime, 25);
  assert.equal(ioRange.duration, 15);
});

test('computeExportDimensions and selectSupportedExportFormat handle 4K and MOV/MP4 fallbacks', () => {
  assert.deepEqual(computeExportDimensions('16:9', '4K'), { width: 3840, height: 2160 });
  assert.deepEqual(computeExportDimensions('9:16', '1080p'), { width: 608, height: 1080 });

  const movFallback = selectSupportedExportFormat('MOV', true, (m) => m.startsWith('video/webm'));
  assert.equal(movFallback.extension, 'webm');
  assert.equal(movFallback.isFallbackToWebm, true);
  assert.ok(movFallback.fallbackNoteEn && movFallback.fallbackNoteEn.includes('.webm'));

  const mp4Native = selectSupportedExportFormat('MP4', true, (m) => m.startsWith('video/mp4'));
  assert.equal(mp4Native.extension, 'mp4');
  assert.equal(mp4Native.isFallbackToWebm, false);
  assert.equal(mp4Native.fallbackNoteEn, null);

  const wavFmt = selectSupportedExportFormat('Audio Only', true);
  assert.equal(wavFmt.extension, 'wav');
});

test('WebCodecs H.264 codec selector, ETA formatter, and default engine routing work accurately', () => {
  // 4K prefers High Profile Level 5.1 (avc1.640033)
  assert.equal(selectH264CodecCandidates(3840, 2160)[0], 'avc1.640033');
  // 1080p prefers Main Profile Level 4.2 (avc1.4d002a)
  assert.equal(selectH264CodecCandidates(1920, 1080)[0], 'avc1.4d002a');
  // 720p prefers Baseline/Constrained Level 3.1 (avc1.42001f)
  assert.equal(selectH264CodecCandidates(1280, 720)[0], 'avc1.42001f');

  assert.equal(formatEtaSeconds(0), '0s');
  assert.equal(formatEtaSeconds(12.4), '13s');
  assert.equal(formatEtaSeconds(125), '2m 05s');

  // When WebCodecs is supported and engine is webcodecs-mp4, keep hardware path for MP4/MOV
  assert.equal(
    resolveEffectiveExportEngine({ engine: 'webcodecs-mp4', format: 'MP4' }, true),
    'webcodecs-mp4'
  );
  assert.equal(
    resolveEffectiveExportEngine({ engine: 'webcodecs-mp4', format: 'MOV' }, true),
    'webcodecs-mp4'
  );
  assert.equal(
    resolveEffectiveExportEngine({ engine: 'ffmpeg-wasm-hook', format: 'MP4' }, true),
    'ffmpeg-wasm-hook'
  );
  // Audio Only always uses direct WAV encoder path
  assert.equal(
    resolveEffectiveExportEngine({ engine: 'webcodecs-mp4', format: 'Audio Only' }, true),
    'browser-mediarecorder'
  );
  // When WebCodecs is unsupported, gracefully fall back to MediaRecorder
  assert.equal(
    resolveEffectiveExportEngine({ engine: 'webcodecs-mp4', format: 'MP4' }, false),
    'browser-mediarecorder'
  );
  // Respect explicit MediaRecorder choice
  assert.equal(
    resolveEffectiveExportEngine({ engine: 'browser-mediarecorder', format: 'MP4' }, true),
    'browser-mediarecorder'
  );
});

test('mediaWorkerPool computes waveform peaks, silences, beats, and scene cuts asynchronously', async () => {
  const samples = new Float32Array(2048);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.sin((i / samples.length) * Math.PI * 16) * (i > 1024 ? 0.9 : 0.2);
  }
  const peaks = computeWaveformPeaksSync(samples, 32);
  assert.equal(peaks.length, 32);
  assert.ok(peaks[24] > peaks[4]);

  const progressSeen: number[] = [];
  const asyncPeaks = await mediaWorkerPool.computeWaveformPeaks(samples, 16, (p) =>
    progressSeen.push(p)
  );
  assert.equal(asyncPeaks.length, 16);
  assert.ok(progressSeen.includes(100));

  const wave = [0.7, 0.8, 0.01, 0.01, 0.01, 0.01, 0.9, 0.2, 0.88, 0.1];
  const silences = await mediaWorkerPool.detectSilence(wave, 5, -24, 0.5);
  assert.equal(silences.length, 1);

  const beats = await mediaWorkerPool.detectBeats(wave, 2, 5, 0.7, 0.4);
  assert.ok(beats.length >= 2);
  assert.ok(beats[0] >= 2);

  const cuts = await mediaWorkerPool.detectSceneCuts(
    [
      [0.85, 0.1, 0.05],
      [0.8, 0.15, 0.05],
      [0.1, 0.15, 0.75],
    ],
    0.5
  );
  assert.deepEqual(cuts, [2]);
});

test('WebCodecs audio encoder config, OfflineAudioContext clip scheduler, and f32-planar packing', () => {
  assert.equal(AUDIO_CHUNK_FRAMES, 1024);

  const mp4AudioCfgs = selectAudioEncoderConfigs(48000, true);
  assert.equal(mp4AudioCfgs[0].codec, 'mp4a.40.2');
  assert.equal(mp4AudioCfgs[0].sampleRate, 48000);
  assert.equal(mp4AudioCfgs[0].numberOfChannels, 2);
  assert.equal(mp4AudioCfgs[0].bitrate, 128_000);
  assert.ok(mp4AudioCfgs.some((c) => c.codec === 'opus' && c.sampleRate === 48000));

  const webmAudioCfgs = selectAudioEncoderConfigs(48000, false);
  assert.equal(webmAudioCfgs[0].codec, 'opus');

  // Clip overlapping In/Out range [2, 8]: clip starts at 1, duration 10, sourceOffset 0.5, speed 2x
  const sched = computeClipAudioSchedule(
    { startTime: 1, duration: 10, sourceOffset: 0.5, speed: 2 },
    2,
    8,
    30
  );
  assert.ok(sched !== null);
  assert.equal(sched!.when, 0);
  assert.equal(sched!.offset, 2.5); // 0.5 + (2 - 1) * 2
  assert.equal(sched!.outputDuration, 6);
  assert.equal(sched!.playbackRate, 2);

  // Clip starting after rangeStart
  const delayed = computeClipAudioSchedule(
    { startTime: 4, duration: 5, sourceOffset: 1, speed: 1 },
    1,
    10,
    20
  );
  assert.ok(delayed !== null);
  assert.equal(delayed!.when, 3);
  assert.equal(delayed!.offset, 1);
  assert.equal(delayed!.outputDuration, 5);

  // Non-overlapping clip returns null
  assert.equal(
    computeClipAudioSchedule({ startTime: 10, duration: 4, sourceOffset: 0, speed: 1 }, 0, 5, 10),
    null
  );

  // Planar packing: [L0, L1, L2, R0, R1, R2]
  const left = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5]);
  const right = new Float32Array([-0.1, -0.2, -0.3, -0.4, -0.5]);
  const packed = buildPlanarAudioChunk(left, right, 1, 3);
  assert.equal(packed.length, 6);
  assert.ok(Math.abs(packed[0] - 0.2) < 1e-6);
  assert.ok(Math.abs(packed[2] - 0.4) < 1e-6);
  assert.ok(Math.abs(packed[3] - -0.2) < 1e-6);
  assert.ok(Math.abs(packed[5] - -0.4) < 1e-6);
});




