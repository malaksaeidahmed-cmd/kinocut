import React, { useEffect, useState } from 'react';
import { ShieldCheck, Sliders, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { useEditor } from '../../store/editorStore';
import { audioEngine } from '../../utils/audioEngine';
import type { DynamicsPreset } from '../../types/editor';

export const AudioVFXPanel: React.FC = () => {
  const { state, dispatch, selectedClip } = useEditor();
  const [vu, setVu] = useState({ left: 0.08, right: 0.08, lufs: -38.0 });
  const [activeDeck, setActiveDeck] = useState<'mixer' | 'vfx'>('mixer');
  const isAr = state.language === 'ar';

  useEffect(() => {
    if (!state.isPlaying) {
      setVu({ left: 0.06, right: 0.06, lufs: -42.0 });
      return;
    }
    const interval = setInterval(() => {
      setVu(audioEngine.getVuLevels(true, state.currentTime));
    }, 80);
    return () => clearInterval(interval);
  }, [state.isPlaying, state.currentTime]);

  const audioTracks = state.tracks.filter((t) => t.type === 'audio');
  const activeVisualClip =
    (selectedClip && selectedClip.type !== 'audio' ? selectedClip : null) ||
    state.clips.find((c) => c.type !== 'audio') ||
    null;
  const activeAudioClip =
    (selectedClip && selectedClip.type === 'audio' ? selectedClip : null) ||
    state.clips.find((c) => c.type === 'audio') ||
    null;

  const mixer = state.audioMixer;
  const lufsDelta = vu.lufs - mixer.lufsTarget;

  return (
    <aside
      aria-label="Audio Bus Mixer and VFX Console"
      className="w-[480px] shrink-0 bg-[#121216] border-l border-[#232329] flex flex-col min-h-0 select-none"
    >
      {/* Deck Switcher */}
      <div className="px-3.5 py-2 border-b border-[#232329] bg-[#0F0F13] flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveDeck('mixer')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium cursor-pointer transition-colors ${
              activeDeck === 'mixer'
                ? 'bg-[#22222C] text-[#B4FF39]'
                : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            {isAr ? 'ميكسر الصوت والـ Bus' : 'Pro Bus Mixer & EQ'}
          </button>
          <button
            type="button"
            onClick={() => setActiveDeck('vfx')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11.5px] font-medium cursor-pointer transition-colors ${
              activeDeck === 'vfx'
                ? 'bg-[#22222C] text-[#B4FF39]'
                : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {isAr ? 'المؤثرات والكروما' : 'VFX & Chroma Key'}
          </button>
        </div>
        <span dir="ltr" className="text-[10.5px] font-mono text-[#7C7C8A]">
          48kHz · 32-bit float
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 min-h-0">
        {activeDeck === 'mixer' && (
          <>
            {/* Pro Audio Bus Console (Master, Dialogue, Music, SFX + LUFS + Limiter) */}
            <div className="p-3 rounded-md bg-[#15151C] border border-[#252530] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#F4F4F6]">
                  {isAr ? 'وحدة التحكم بالمسارات (Audio Buses)' : 'Master & Stem Buses'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'UPDATE_AUDIO_MIXER',
                        patch: { masterLimiter: !mixer.masterLimiter },
                      })
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                      mixer.masterLimiter
                        ? 'bg-[#B4FF39] text-[#0B0B0D] font-semibold'
                        : 'bg-[#1F1F2A] text-[#8E8E9B]'
                    }`}
                  >
                    <ShieldCheck className="w-3 h-3" />
                    Limiter 0dB
                  </button>
                  <select
                    aria-label="LUFS Loudness Target"
                    value={mixer.lufsTarget}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_AUDIO_MIXER',
                        patch: { lufsTarget: Number(e.target.value) as -14 | -16 | -24 },
                      })
                    }
                    className="bg-[#0B0B0D] border border-[#2A2A34] rounded px-1.5 py-0.5 text-[10px] font-mono text-[#38BDF8]"
                  >
                    <option value={-14}>-14 LUFS (YouTube)</option>
                    <option value={-16}>-16 LUFS (Reels)</option>
                    <option value={-24}>-24 LUFS (Broadcast)</option>
                  </select>
                </div>
              </div>

              <div dir="ltr" className="grid grid-cols-4 gap-2">
                {(
                  [
                    { label: 'MASTER', key: 'masterDb' as const, accent: 'text-[#B4FF39]' },
                    { label: 'DIALOGUE', key: 'dialogueDb' as const, accent: 'text-[#38BDF8]' },
                    { label: 'MUSIC', key: 'musicDb' as const, accent: 'text-[#A855F7]' },
                    { label: 'SFX', key: 'sfxDb' as const, accent: 'text-[#F59E0B]' },
                  ] as const
                ).map((bus) => (
                  <div
                    key={bus.key}
                    className="p-2 rounded bg-[#0E0E13] border border-[#232329] space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[9.5px] font-mono">
                      <span className={`font-semibold ${bus.accent}`}>{bus.label}</span>
                      <span className="text-[#D4D4DC]">
                        {mixer[bus.key] > 0 ? `+${mixer[bus.key]}` : mixer[bus.key]}dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-36}
                      max={12}
                      step={0.5}
                      value={mixer[bus.key]}
                      aria-label={`${bus.label} bus level`}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_AUDIO_MIXER',
                          patch: { [bus.key]: Number(e.target.value) },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                ))}
              </div>

              {/* Live LUFS Loudness Bar */}
              <div dir="ltr" className="flex items-center justify-between gap-3 pt-1 text-[10.5px] font-mono">
                <span className="text-[#8E8E9B]">
                  Integrated Loudness:{' '}
                  <strong className={lufsDelta > 1.5 ? 'text-rose-400' : 'text-[#B4FF39]'}>
                    {vu.lufs.toFixed(1)} LUFS
                  </strong>
                </span>
                <span className="text-[#7C7C8A]">Target {mixer.lufsTarget} LUFS</span>
              </div>
            </div>

            {/* Track Mixer Channel Strips + Live Stereo VU Meter */}
            <div className="grid grid-cols-3 gap-2.5">
              {audioTracks.map((track) => (
                <div
                  key={track.id}
                  className="p-2.5 rounded-md bg-[#16161D] border border-[#232329] flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-mono font-semibold text-[#14B8A6]">
                      {track.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: 'UPDATE_TRACK',
                          trackId: track.id,
                          patch: { muted: !track.muted },
                        })
                      }
                      aria-label={`Mute ${track.name}`}
                      className={`p-1 rounded cursor-pointer ${
                        track.muted ? 'bg-rose-500/20 text-rose-400' : 'text-[#8E8E9B] hover:text-[#F4F4F6]'
                      }`}
                    >
                      {track.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                    </button>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono text-[#8E8E9B]">
                      <span>Gain</span>
                      <span>{track.volumeDb >= 0 ? `+${track.volumeDb}` : track.volumeDb}dB</span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={12}
                      step={1}
                      value={track.volumeDb}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_TRACK',
                          trackId: track.id,
                          patch: { volumeDb: Number(e.target.value) },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono text-[#8E8E9B]">
                      <span>Pan</span>
                      <span>{track.pan === 0 ? 'C' : track.pan < 0 ? 'L' : 'R'}</span>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.1}
                      value={track.pan}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_TRACK',
                          trackId: track.id,
                          patch: { pan: Number(e.target.value) },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                </div>
              ))}

              {/* Master Stereo VU Meter */}
              <div className="p-2.5 rounded-md bg-[#0E0E13] border border-[#232329] flex flex-col justify-between">
                <span className="text-[11px] font-mono font-semibold text-[#B4FF39]">MASTER VU</span>
                <div className="flex items-end justify-center gap-2 h-20 pt-2">
                  {[
                    { ch: 'L', level: vu.left },
                    { ch: 'R', level: vu.right },
                  ].map((m) => (
                    <div key={m.ch} className="flex flex-col items-center gap-1 h-full">
                      <div className="w-4 flex-1 bg-[#1B1B22] rounded-xs overflow-hidden flex flex-col justify-end">
                        <div
                          style={{ height: `${Math.round(m.level * 100)}%` }}
                          className="w-full bg-gradient-to-t from-[#22C55E] via-[#B4FF39] to-[#EF4444] transition-all duration-75"
                        />
                      </div>
                      <span className="text-[9.5px] font-mono text-[#7C7C8A]">{m.ch}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Selected Audio Clip DSP Rack: 3-Band EQ, Compressor Threshold/Ratio, De-Esser, Pitch, Reverb */}
            {activeAudioClip && (
              <div className="p-3 rounded-md bg-[#16161C] border border-[#232329] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[#F4F4F6] truncate">
                    DSP Rack · {activeAudioClip.name}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: 'Bass', key: 'eqBass' as const },
                    { label: 'Mid', key: 'eqMid' as const },
                    { label: 'Treble', key: 'eqTreble' as const },
                  ].map((band) => (
                    <div key={band.key} className="space-y-1">
                      <div className="flex justify-between text-[10.5px]">
                        <span className="text-[#9A9AA6]">{band.label}</span>
                        <span className="font-mono text-[#D4D4DC]">
                          {activeAudioClip.audio[band.key]}dB
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        value={activeAudioClip.audio[band.key]}
                        onChange={(e) =>
                          dispatch({
                            type: 'UPDATE_CLIP',
                            clipId: activeAudioClip.id,
                            patch: {
                              audio: { ...activeAudioClip.audio, [band.key]: Number(e.target.value) },
                            },
                          })
                        }
                        className="w-full nle-slider"
                      />
                    </div>
                  ))}
                </div>

                {/* Compressor Threshold & Ratio + Pitch + Reverb */}
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10.5px]">
                      <span className="text-[#9A9AA6]">Comp Threshold</span>
                      <span className="font-mono text-[#D4D4DC]">
                        {activeAudioClip.audio.compThreshold ?? -18} dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-48}
                      max={0}
                      value={activeAudioClip.audio.compThreshold ?? -18}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP',
                          clipId: activeAudioClip.id,
                          patch: {
                            audio: { ...activeAudioClip.audio, compThreshold: Number(e.target.value) },
                          },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10.5px]">
                      <span className="text-[#9A9AA6]">Comp Ratio</span>
                      <span className="font-mono text-[#D4D4DC]">
                        {activeAudioClip.audio.compRatio ?? 4}:1
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      value={activeAudioClip.audio.compRatio ?? 4}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP',
                          clipId: activeAudioClip.id,
                          patch: {
                            audio: { ...activeAudioClip.audio, compRatio: Number(e.target.value) },
                          },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10.5px]">
                      <span className="text-[#9A9AA6]">Pitch Shift</span>
                      <span className="font-mono text-[#D4D4DC]">{activeAudioClip.audio.pitchShift} st</span>
                    </div>
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      value={activeAudioClip.audio.pitchShift}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP',
                          clipId: activeAudioClip.id,
                          patch: {
                            audio: { ...activeAudioClip.audio, pitchShift: Number(e.target.value) },
                          },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[10.5px]">
                      <span className="text-[#9A9AA6]">Reverb / Echo</span>
                      <span className="font-mono text-[#D4D4DC]">{activeAudioClip.audio.reverb}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={activeAudioClip.audio.reverb}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP',
                          clipId: activeAudioClip.id,
                          patch: {
                            audio: { ...activeAudioClip.audio, reverb: Number(e.target.value) },
                          },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'UPDATE_CLIP',
                        clipId: activeAudioClip.id,
                        patch: {
                          audio: { ...activeAudioClip.audio, denoise: !activeAudioClip.audio.denoise },
                        },
                      })
                    }
                    className={`py-1.5 px-2 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                      activeAudioClip.audio.denoise
                        ? 'bg-[#B4FF39] text-[#0B0B0D]'
                        : 'bg-[#22222C] text-[#D4D4DC]'
                    }`}
                  >
                    Denoise
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'UPDATE_CLIP',
                        clipId: activeAudioClip.id,
                        patch: {
                          audio: {
                            ...activeAudioClip.audio,
                            vocalIsolation: !activeAudioClip.audio.vocalIsolation,
                          },
                        },
                      })
                    }
                    className={`py-1.5 px-2 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                      activeAudioClip.audio.vocalIsolation
                        ? 'bg-[#38BDF8] text-[#0B0B0D]'
                        : 'bg-[#22222C] text-[#D4D4DC]'
                    }`}
                  >
                    Vocal Iso
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: 'UPDATE_CLIP',
                        clipId: activeAudioClip.id,
                        patch: {
                          audio: {
                            ...activeAudioClip.audio,
                            deEsser: !activeAudioClip.audio.deEsser,
                          },
                        },
                      })
                    }
                    className={`py-1.5 px-2 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                      activeAudioClip.audio.deEsser
                        ? 'bg-[#F59E0B] text-[#0B0B0D]'
                        : 'bg-[#22222C] text-[#D4D4DC]'
                    }`}
                  >
                    De-Esser
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] text-[#9A9AA6] mb-1">Dynamics / Loudness</label>
                  <select
                    value={activeAudioClip.audio.dynamicsPreset}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP',
                        clipId: activeAudioClip.id,
                        patch: {
                          audio: {
                            ...activeAudioClip.audio,
                            dynamicsPreset: e.target.value as DynamicsPreset,
                          },
                        },
                      })
                    }
                    className="w-full bg-[#0F0F14] border border-[#2A2A34] rounded px-2 py-1.5 text-[11.5px] text-[#F4F4F6]"
                  >
                    <option value="off">Off</option>
                    <option value="podcast">Podcast Compressor</option>
                    <option value="cinema-punch">Cinema Punch</option>
                    <option value="noise-gate">Noise Gate</option>
                    <option value="normalize">Auto Normalize (-14 LUFS)</option>
                    <option value="limiter">Peak Limiter (-1 dBFS)</option>
                  </select>
                </div>
              </div>
            )}
          </>
        )}

        {activeDeck === 'vfx' && activeVisualClip && (
          <div className="space-y-4">
            <div className="p-3 rounded-md bg-[#16161C] border border-[#232329] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[#F4F4F6]">
                  Chroma Keyer · {activeVisualClip.name}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: activeVisualClip.id,
                      patch: { chromaKeyEnabled: !activeVisualClip.effects.chromaKeyEnabled },
                    })
                  }
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                    activeVisualClip.effects.chromaKeyEnabled
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#22222C] text-[#9A9AA6]'
                  }`}
                >
                  {activeVisualClip.effects.chromaKeyEnabled ? 'Key Active' : 'Enable Key'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#9A9AA6]">Screen Color</span>
                  <input
                    type="color"
                    value={activeVisualClip.effects.chromaKeyColor}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_EFFECTS',
                        clipId: activeVisualClip.id,
                        patch: { chromaKeyColor: e.target.value },
                      })
                    }
                    className="w-10 h-6 rounded border border-[#2A2A34] bg-[#0B0B0D] cursor-pointer"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#9A9AA6]">Tolerance</span>
                    <span className="font-mono text-[#D4D4DC]">{activeVisualClip.effects.chromaKeyTolerance}%</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={100}
                    value={activeVisualClip.effects.chromaKeyTolerance}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_EFFECTS',
                        clipId: activeVisualClip.id,
                        patch: { chromaKeyTolerance: Number(e.target.value) },
                      })
                    }
                    className="w-full nle-slider"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#9A9AA6]">Edge Feather</span>
                    <span className="font-mono text-[#D4D4DC]">{activeVisualClip.effects.chromaKeySoftness}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={50}
                    value={activeVisualClip.effects.chromaKeySoftness}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_EFFECTS',
                        clipId: activeVisualClip.id,
                        patch: { chromaKeySoftness: Number(e.target.value) },
                      })
                    }
                    className="w-full nle-slider"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#9A9AA6]">Spill Suppression</span>
                    <span className="font-mono text-[#D4D4DC]">{activeVisualClip.effects.chromaKeySpill}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={activeVisualClip.effects.chromaKeySpill}
                    onChange={(e) =>
                      dispatch({
                        type: 'UPDATE_CLIP_EFFECTS',
                        clipId: activeVisualClip.id,
                        patch: { chromaKeySpill: Number(e.target.value) },
                      })
                    }
                    className="w-full nle-slider"
                  />
                </div>
              </div>
            </div>

            <div className="p-3 rounded-md bg-[#16161C] border border-[#232329] space-y-2.5">
              <div className="text-[12px] font-semibold text-[#F4F4F6]">Optical FX & Tracking</div>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: 'Gaussian Blur', key: 'blur' as const, max: 24 },
                  { label: 'Motion Blur', key: 'motionBlur' as const, max: 100 },
                  { label: 'Chromatic Split', key: 'chromaticAberration' as const, max: 20 },
                  { label: 'Film Grain', key: 'filmGrain' as const, max: 100 },
                  { label: 'VHS / Retro', key: 'vhsRetro' as const, max: 100 },
                  { label: 'Halation Glow', key: 'glow' as const, max: 100 },
                  { label: 'Camera Shake', key: 'cameraShake' as const, max: 100 },
                  { label: 'Lens Flare', key: 'lensFlare' as const, max: 100 },
                  { label: 'Film Flicker', key: 'flicker' as const, max: 100 },
                ].map((fx) => (
                  <div key={fx.key} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[#D4D4DC]">{fx.label}</span>
                      <span className="font-mono text-[#9A9AA6]">{activeVisualClip.effects[fx.key]}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={fx.max}
                      value={activeVisualClip.effects[fx.key]}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_CLIP_EFFECTS',
                          clipId: activeVisualClip.id,
                          patch: { [fx.key]: Number(e.target.value) },
                        })
                      }
                      className="w-full nle-slider"
                    />
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#232329]">
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: activeVisualClip.id,
                      patch: { stabilizer: !activeVisualClip.effects.stabilizer },
                    })
                  }
                  className={`py-1.5 px-2.5 rounded text-[11px] font-medium cursor-pointer ${
                    activeVisualClip.effects.stabilizer
                      ? 'bg-[#B4FF39] text-[#0B0B0D]'
                      : 'bg-[#22222C] text-[#D4D4DC]'
                  }`}
                >
                  Warp Stabilizer: {activeVisualClip.effects.stabilizer ? 'On' : 'Off'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: 'UPDATE_CLIP_EFFECTS',
                      clipId: activeVisualClip.id,
                      patch: { motionTrackLock: !activeVisualClip.effects.motionTrackLock },
                    })
                  }
                  className={`py-1.5 px-2.5 rounded text-[11px] font-medium cursor-pointer ${
                    activeVisualClip.effects.motionTrackLock
                      ? 'bg-[#38BDF8] text-[#0B0B0D]'
                      : 'bg-[#22222C] text-[#D4D4DC]'
                  }`}
                >
                  Motion Track: {activeVisualClip.effects.motionTrackLock ? 'Locked' : 'Off'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
