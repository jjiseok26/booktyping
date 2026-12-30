/**
 * Synthetic audio effects using the Web Audio API for typing feedback.
 * No external mp3/wav files required, zero latency, runs offline.
 */
import { SoundType, TypingSettings } from '../types';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

export function playKeySound(type: SoundType, volume: number = 0.5): void {
  if (type === 'off' || volume <= 0) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const gainNode = ctx.createGain();
  gainNode.gain.setValueAtTime(volume * 0.15, now);
  gainNode.connect(ctx.destination);

  if (type === 'typewriter') {
    // Typewriter: metallic clack + slight resonant ring
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const baseFreq = 800 + (Math.random() * 200 - 100);
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(120, now + 0.04);

    const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 0.03, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseBuffer.length; i++) {
      output[i] = Math.random() * 2 - 1;
    }
    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer;

    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 1800;

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(gainNode);

    osc.connect(gainNode);

    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

    osc.start(now);
    noiseSource.start(now);
    osc.stop(now + 0.06);
    noiseSource.stop(now + 0.04);

  } else if (type === 'mechanical') {
    // Mechanical click: crisp attack + sharp snap
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const pitch = 1400 + (Math.random() * 300 - 150);
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(200, now + 0.025);

    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);

    osc.connect(gainNode);
    osc.start(now);
    osc.stop(now + 0.03);

  } else if (type === 'soft') {
    // Soft low thud
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280 + Math.random() * 40, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + 0.05);

    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

    osc.connect(gainNode);
    osc.start(now);
    osc.stop(now + 0.05);
  }
}

/** 알림음: [주파수(Hz), 시작(초), 길이(초)] */
const EFFECTS = {
  sentence: [[783.99, 0, 0.12], [1046.5, 0.07, 0.18]],
  typo: [[196, 0, 0.12]],
  finish: [[523.25, 0, 0.35], [659.25, 0.08, 0.35], [783.99, 0.16, 0.35], [1046.5, 0.24, 0.35]],
  count: [[523.25, 0, 0.15]],
  start: [[1046.5, 0, 0.45]],
  hurry: [[880, 0, 0.08]],
  end: [[659.25, 0, 0.2], [523.25, 0.16, 0.2], [392, 0.32, 0.45]],
} as const;

export type SoundSettings = Pick<TypingSettings, 'soundType' | 'soundVolume' | 'soundEffects'>;

/** 음소거이거나 알림음을 꺼 두었으면 아무 소리도 내지 않습니다. */
export function playEffect(name: keyof typeof EFFECTS, settings: SoundSettings): void {
  if (settings.soundType === 'off' || !settings.soundEffects || settings.soundVolume <= 0) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  for (const [freq, delay, length] of EFFECTS[name]) {
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(settings.soundVolume * 0.2, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length + 0.01);
  }
}
