export type WorkspaceTab = 'edit' | 'color' | 'audio-vfx' | 'review' | 'export';

export type WorkspaceLayoutPreset =
  | 'editing'
  | 'color-grading'
  | 'audio-mastering'
  | 'vertical-reels'
  | 'review';

export type MediaType =
  | 'video'
  | 'audio'
  | 'image'
  | 'text'
  | 'element'
  | 'adjustment'
  | 'generator';

export type MediaBinFolder =
  | 'all'
  | 'a-roll'
  | 'b-roll'
  | 'audio'
  | 'graphics'
  | 'smart-videos'
  | 'smart-audio'
  | 'smart-images'
  | 'smart-4k'
  | 'smart-unused';

export type AspectRatioKey = '16:9' | '9:16' | '1:1' | '4:5' | '2.39:1';

export type PlaybackQuality = 'full' | 'half' | 'quarter';

export type TimelineTool = 'select' | 'razor' | 'slip' | 'rate-stretch';

export type EasingType = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';

export type ExpressionPreset =
  | 'none'
  | 'wiggle'
  | 'pulse'
  | 'loop-out'
  | 'bounce'
  | 'beat-sync';

export type BlendModeType =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'soft-light'
  | 'hard-light'
  | 'lighter'
  | 'darken'
  | 'lighten';

export type MaskShapeType = 'none' | 'rectangle' | 'circle' | 'ellipse' | 'split-linear';

export type ScopeViewType = 'parade' | 'histogram' | 'waveform' | 'vectorscope';

export type LogTransformId = 'none' | 's-log3' | 'c-log' | 'd-log' | 'prores-log';

export type LutPresetId =
  | 'none'
  | 'log-rec709'
  | 'teal-orange'
  | 'kodak-2383'
  | 'noir-bw'
  | 'moody-warm'
  | 'cyberpunk'
  | 'custom-cube';

export type TransitionType =
  | 'none'
  | 'cross-dissolve'
  | 'dip-black'
  | 'dip-white'
  | 'whip-pan'
  | 'glitch'
  | 'zoom-in'
  | 'zoom-out'
  | 'slide'
  | 'luma-fade'
  | 'light-leak'
  | 'fade';

export type DynamicsPreset =
  | 'off'
  | 'podcast'
  | 'cinema-punch'
  | 'noise-gate'
  | 'normalize'
  | 'limiter';

export type SpeedRampPreset =
  | 'constant'
  | 'montage'
  | 'hero-moment'
  | 'bullet-time'
  | 'jump-cut';

export type AnimatableProperty =
  | 'x'
  | 'y'
  | 'scale'
  | 'rotation'
  | 'opacity'
  | 'anchorX'
  | 'anchorY'
  | 'blur'
  | 'volume'
  | 'exposure'
  | 'contrast'
  | 'saturation';

export interface Keyframe {
  id: string;
  time: number; // local time inside clip in seconds
  value: number;
  easing: EasingType;
}

export type KeyframeMap = Partial<Record<AnimatableProperty, Keyframe[]>>;

export interface ColorWheelValue {
  x: number; // -1 to 1
  y: number; // -1 to 1
  luma: number; // -1 to 1
}

export type CurveChannelId =
  | 'master'
  | 'red'
  | 'green'
  | 'blue'
  | 'hueVsSat'
  | 'hueVsLum';

export interface CurvePoint {
  x: number; // 0 to 1
  y: number; // 0 to 1
}

export interface RgbCurvePoints {
  shadows: number; // -50 to 50
  midtones: number; // -50 to 50
  highlights: number; // -50 to 50
  masterPts?: CurvePoint[];
  redPts?: CurvePoint[];
  greenPts?: CurvePoint[];
  bluePts?: CurvePoint[];
  hueVsSatPts?: CurvePoint[];
  hueVsLumPts?: CurvePoint[];
}

export interface HslQualifierConfig {
  enabled: boolean;
  targetHue: number; // 0 to 360
  hueRange: number; // 5 to 90
  satShift: number; // -100 to 100
  lumShift: number; // -100 to 100
  hueShift: number; // -60 to 60
}

export interface CustomCubeLut {
  name: string;
  rGain: number;
  gGain: number;
  bGain: number;
  contrast: number;
  saturation: number;
}

export interface ColorGrade {
  lift: ColorWheelValue;
  gamma: ColorWheelValue;
  gain: ColorWheelValue;
  offset: ColorWheelValue;
  exposure: number; // -100 to 100
  contrast: number; // -100 to 100
  highlights: number; // -100 to 100
  shadows: number; // -100 to 100
  whites: number; // -100 to 100
  blacks: number; // -100 to 100
  temperature: number; // -100 to 100
  tint: number; // -100 to 100
  saturation: number; // -100 to 100
  vibrance: number; // -100 to 100
  sharpness: number; // 0 to 100
  vignette: number; // 0 to 100
  vignetteSoftness?: number; // 10 to 100
  vignetteRoundness?: number; // 50 to 150
  halation?: number; // 0 to 100
  gateWeave?: number; // 0 to 100
  warperX?: number; // -1 to 1
  warperY?: number; // -1 to 1
  logTransform?: LogTransformId;
  lut: LutPresetId;
  customLut?: CustomCubeLut;
  curves: RgbCurvePoints;
  hslQualifier: HslQualifierConfig;
}

export interface ColorNode {
  id: string;
  label: string;
  enabled: boolean;
  grade: ColorGrade;
}

export interface MaskConfig {
  shape: MaskShapeType;
  offsetX: number; // -50 to 50%
  offsetY: number; // -50 to 50%
  sizeX: number; // 10 to 100%
  sizeY: number; // 10 to 100%
  feather: number; // 0 to 60px
  cornerRadius: number; // 0 to 80px
  invert: boolean;
}

export interface EffectsConfig {
  blur: number; // 0 to 30
  motionBlur: number; // 0 to 100
  chromaticAberration: number; // 0 to 20
  filmGrain: number; // 0 to 100
  vhsRetro: number; // 0 to 100
  glow: number; // 0 to 100
  cameraShake: number; // 0 to 100
  lensFlare: number; // 0 to 100
  flicker: number; // 0 to 100
  stabilizer: boolean;
  motionTrackLock: boolean;
  aiAutoCutout: boolean;
  aiUpscale: boolean;
  chromaKeyEnabled: boolean;
  chromaKeyColor: string;
  chromaKeyTolerance: number; // 0 to 100
  chromaKeySoftness: number; // 0 to 50
  chromaKeySpill: number; // 0 to 100
}

export interface TransformConfig {
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  scale: number;
  rotation: number;
  opacity: number;
  perspectiveX?: number; // -45 to 45 deg
  perspectiveY?: number; // -45 to 45 deg
  tilt?: number; // -45 to 45 deg
  bokehBlur?: number; // 0 to 24 px
  blendMode: BlendModeType;
  mask: MaskConfig;
}

export interface AudioConfig {
  volumeDb: number; // -48 to +12 dB
  pan: number; // -1 to +1
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  eqBass: number; // -12 to +12 dB
  eqMid: number; // -12 to +12 dB
  eqTreble: number; // -12 to +12 dB
  pitchShift: number; // -12 to +12 semitones
  reverb: number; // 0 to 100%
  denoise: boolean;
  vocalIsolation: boolean;
  deEsser?: boolean;
  limiterEnabled?: boolean;
  compThreshold?: number; // -48 to 0 dB
  compRatio?: number; // 1 to 20
  audioRole: 'music' | 'dialogue' | 'sfx';
  autoDucking: boolean;
  dynamicsPreset: DynamicsPreset;
}

export interface AudioBusMixer {
  masterDb: number;
  dialogueDb: number;
  musicDb: number;
  sfxDb: number;
  masterLimiter: boolean;
  lufsTarget: -14 | -16 | -24;
}

export type TextAnimationType =
  | 'none'
  | 'fade-up'
  | 'typewriter'
  | 'kinetic-pop'
  | 'slide-in'
  | 'word-highlight';

export interface TextConfig {
  content: string;
  template:
    | 'cinematic-title'
    | 'lower-third'
    | 'reels-caption'
    | 'callout-box'
    | 'minimal-subtitle';
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  gradientEnabled?: boolean;
  gradientEndColor?: string;
  align?: 'left' | 'center' | 'right';
  strokeColor: string;
  strokeWidth: number;
  shadowBlur: number;
  backgroundColor: string;
  backgroundOpacity: number;
  boxRadius?: number;
  letterSpacing: number;
  lineHeight: number;
  animation: TextAnimationType;
}

export interface ElementConfig {
  shape:
    | 'rec-frame'
    | 'arrow-callout'
    | 'cinematic-bars'
    | 'timecode-stamp'
    | 'subscribe-cta';
  primaryColor: string;
  secondaryColor: string;
  label?: string;
}

export type GeneratorKind =
  | 'solid-color'
  | 'animated-gradient'
  | 'cinema-bars'
  | 'countdown-leader'
  | 'noise-dirt';

export interface GeneratorConfig {
  kind: GeneratorKind;
  colorA: string;
  colorB: string;
  speed: number;
  label?: string;
}

export interface MediaAsset {
  id: string;
  name: string;
  type: MediaType;
  folder: 'a-roll' | 'b-roll' | 'audio' | 'graphics';
  colorLabel: string;
  tags: string[];
  src: string;
  thumbnail?: string;
  offline?: boolean;
  duration: number;
  width: number;
  height: number;
  fps: number;
  bitrateMbps: number;
  codec: string;
  format: string;
  audioChannels: string;
  proxyReady?: boolean;
  storageKind?: 'blob' | 'opfs' | 'fs-handle' | 'builtin';
  fileSizeBytes?: number;
  needsPermission?: boolean;
  waveform?: number[];
  audioSynthPreset?:
    | 'cinematic-pulse'
    | 'rain-ambience'
    | 'whoosh-riser'
    | 'lofi-beat'
    | 'voiceover-synth';
  kenBurns?: {
    startScale: number;
    endScale: number;
    panX: number;
    panY: number;
  };
}

export interface TimelineClip {
  id: string;
  assetId?: string;
  trackId: string;
  name: string;
  type: MediaType;
  startTime: number;
  duration: number;
  sourceOffset: number;
  sourceDuration: number;
  speed: number; // 0.1 to 100
  speedRamp: SpeedRampPreset;
  opticalFlow: boolean;
  reversed: boolean;
  frozenFrameTime: number | null;
  compoundClipIds?: string[];
  compoundSourceClips?: TimelineClip[];
  linkedClipId?: string;
  multiCamAngle?: number;
  transform: TransformConfig;
  color: ColorGrade;
  colorNodes?: ColorNode[];
  activeColorNodeId?: string;
  effects: EffectsConfig;
  audio: AudioConfig;
  text?: TextConfig;
  element?: ElementConfig;
  generator?: GeneratorConfig;
  transitionIn: {
    type: TransitionType;
    duration: number;
  };
  transitionOut: {
    type: TransitionType;
    duration: number;
  };
  keyframes: KeyframeMap;
  expressions?: Partial<Record<AnimatableProperty, ExpressionPreset>>;
  colorTag: string;
}

export interface TimelineTrack {
  id: string;
  name: string;
  type: 'video' | 'audio' | 'adjustment';
  muted: boolean;
  solo: boolean;
  locked: boolean;
  visible: boolean;
  height: number;
  volumeDb: number;
  pan: number;
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color: string;
  kind?: 'standard' | 'beat' | 'scene' | 'review';
}

export interface ReviewComment {
  id: string;
  time: number;
  author: string;
  text: string;
  resolved: boolean;
  createdAt: number;
  annotationDataUrl?: string;
}

export interface StillItem {
  id: string;
  label: string;
  time: number;
  dataUrl: string;
  grade: ColorGrade;
  avgRgb: [number, number, number];
}

export interface SequenceItem {
  id: string;
  name: string;
  aspectRatio: AspectRatioKey;
  fps: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  duration: number;
}

export interface ExportConfig {
  resolution: '720p' | '1080p' | '2K' | '4K';
  fps: 24 | 25 | 30 | 50 | 60;
  format: 'MP4' | 'MOV' | 'WEBM' | 'GIF' | 'Audio Only';
  codec: 'H.264' | 'H.265/HEVC' | 'ProRes' | 'VP9';
  bitrateMbps: number;
  bitrateMode: 'CBR' | 'VBR';
  audioSampleRate: 44100 | 48000;
  colorTag: 'Rec.709' | 'sRGB' | 'HDR10 Sim';
  burnInCaptions: boolean;
  rangeMode: 'full' | 'in-out';
  engine: 'webcodecs-mp4' | 'browser-mediarecorder' | 'ffmpeg-wasm-hook';
}

export interface ProjectSnapshot {
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
}

export type ShortcutProfile = 'premiere' | 'davinci' | 'capcut';

export interface RenderJob {
  id: string;
  name: string;
  aspectRatio: AspectRatioKey;
  config: ExportConfig;
  status: 'queued' | 'rendering' | 'done' | 'error';
  progress: number;
  downloadUrl?: string;
  filename?: string;
  sizeMB?: string;
}

export interface CopiedClipAttributes {
  color: ColorGrade;
  transform: TransformConfig;
  effects: EffectsConfig;
  speed: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  aspectRatio: AspectRatioKey;
  fps: number;
  clipCount: number;
  assetCount: number;
  estimatedBytes: number;
  createdAt: number;
  updatedAt: number;
}

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface StorageStats {
  usedBytes: number;
  quotaBytes: number;
  projectBytes: number;
  activeVideoDecoders: number;
  maxVideoDecoders: number;
}

export interface EditorState {
  projectId: string;
  language: 'en' | 'ar';
  projectName: string;
  workspace: WorkspaceTab;
  layoutPreset: WorkspaceLayoutPreset;
  sequences: SequenceItem[];
  activeSequenceId: string;
  assets: MediaAsset[];
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  selectedClipId: string | null;
  copiedAttributes: CopiedClipAttributes | null;
  currentTime: number;
  duration: number;
  inPoint: number | null;
  outPoint: number | null;
  fps: number;
  isPlaying: boolean;
  shuttleRate: number;
  aspectRatio: AspectRatioKey;
  playbackQuality: PlaybackQuality;
  proxyMode: boolean;
  showSafeMargins: boolean;
  showGrid: boolean;
  showRulers: boolean;
  beforeAfterSplit: boolean;
  splitScreenPosition: number;
  compareMode: 'off' | 'split' | '4-way';
  compareStillIds: string[];
  scopeView: ScopeViewType;
  multiCamMode: boolean;
  activeMultiCamAngle: number;
  activeTool: TimelineTool;
  snapEnabled: boolean;
  zoom: number;
  graphDrawerOpen: boolean;
  commandPaletteOpen: boolean;
  projectsModalOpen: boolean;
  audioMixer: AudioBusMixer;
  reviewComments: ReviewComment[];
  annotationTool: 'none' | 'brush' | 'arrow' | 'circle';
  stills: StillItem[];
  exportModalOpen: boolean;
  exportConfig: ExportConfig;
  renderQueue: RenderJob[];
  shortcutsModalOpen: boolean;
  shortcutProfile: ShortcutProfile;
  customShortcuts: Record<string, string>;
  lastSavedAt: number | null;
  saveStatus: SaveStatus;
  inspectorTab: 'transform' | 'color' | 'effects' | 'speed' | 'audio' | 'text';
  mediaBinTab:
    | 'media'
    | 'transitions'
    | 'effects'
    | 'elements'
    | 'text'
    | 'audio'
    | 'generators'
    | 'presets'
    | 'ai-tools';
  historyPast: ProjectSnapshot[];
  historyFuture: ProjectSnapshot[];
  toastMessage: string | null;
}
