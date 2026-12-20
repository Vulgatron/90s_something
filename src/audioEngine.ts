import { createAudio, type AudioManager } from '@pillowfort/web-kit/audio';
import type { AudioClipId } from './types';

interface ActiveClip {
  id: AudioClipId;
  startTime: number;
  duration: number;
  nodes: AudioNode[];
  timers: number[];
}

export class RetroAudioEngine {
  private audio: AudioManager;
  private bgmLoaded = false;
  private bgmStarted = false;
  private bgmVolumeBase = 0.36;
  private activeClip: ActiveClip | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private clipEnergyPhase = 0;

  constructor() {
    this.audio = createAudio({
      bgmVolume: this.bgmVolumeBase,
      sfxVolume: 0.78,
      muteStorageKey: 'nineties_something_muted',
      defaultSfxMinGapMs: 30,
    });
  }

  public async preload(): Promise<void> {
    const res = await this.audio.load({
      bgm: 'assets/audio/bgm_90s.mp3',
    });
    this.bgmLoaded = res.loaded.includes('bgm');
  }

  public unlockAndStartBgm(): void {
    this.audio.unlock();
    if (this.bgmLoaded && !this.bgmStarted) {
      this.bgmStarted = true;
      this.audio.playBgm('bgm', { loop: true, volume: this.bgmVolumeBase, fadeMs: 350 });
    }
  }

  public isMuted(): boolean {
    return this.audio.isMuted();
  }

  public toggleMute(): boolean {
    this.audio.unlock();
    const muted = this.audio.toggleMute();
    if (!muted && this.bgmLoaded && !this.bgmStarted) {
      this.bgmStarted = true;
      this.audio.playBgm('bgm', { loop: true, volume: this.bgmVolumeBase, fadeMs: 250 });
    }
    return muted;
  }

  public isClipPlaying(): boolean {
    if (!this.activeClip || !this.audio.context) return false;
    return this.audio.context.currentTime < this.activeClip.startTime + this.activeClip.duration;
  }

  public getClipProgress(): number {
    if (!this.activeClip || !this.audio.context) return 0;
    const elapsed = this.audio.context.currentTime - this.activeClip.startTime;
    return Math.max(0, Math.min(1, elapsed / this.activeClip.duration));
  }

  public getVisualizerBars(barCount: number, timeSec: number): number[] {
    const bars: number[] = [];
    const playing = this.isClipPlaying();
    this.clipEnergyPhase = timeSec;
    for (let i = 0; i < barCount; i++) {
      if (playing && !this.isMuted()) {
        const wave1 = Math.sin(timeSec * 14 + i * 0.75) * 0.35 + 0.45;
        const wave2 = Math.cos(timeSec * 23 - i * 1.15) * 0.25 + 0.25;
        const centerBoost = 1 - Math.abs(i - (barCount - 1) / 2) / (barCount * 0.75);
        bars.push(Math.max(0.14, Math.min(1, (wave1 + wave2) * (0.65 + centerBoost * 0.45))));
      } else {
        const idle = 0.1 + 0.06 * Math.sin(timeSec * 3.5 + i * 0.6);
        bars.push(idle);
      }
    }
    return bars;
  }

  public stopActiveClip(): void {
    if (!this.activeClip) return;
    for (const timer of this.activeClip.timers) {
      window.clearTimeout(timer);
    }
    for (const node of this.activeClip.nodes) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Ignore already-stopped nodes.
      }
    }
    this.activeClip = null;
    this.restoreBgmVolume();
  }

  private duckBgmVolume(): void {
    this.audio.setBgmVolume(0.08);
  }

  private restoreBgmVolume(): void {
    this.audio.setBgmVolume(this.bgmVolumeBase);
  }

  private ensureContext(): { ctx: AudioContext; out: GainNode } | null {
    this.audio.unlock();
    const ctx = this.audio.context;
    const out = this.audio.sfxGain;
    if (!ctx || !out) return null;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    return { ctx, out };
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 1.2);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  public playClick(): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.055);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  public playTick(urgent: boolean): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = urgent ? 'square' : 'triangle';
    osc.frequency.setValueAtTime(urgent ? 980 : 660, now);
    gain.gain.setValueAtTime(urgent ? 0.14 : 0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playCorrect(multiplier: number): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    // Crunchy 90s arcade synth arpeggio scaling up with streak multiplier
    const pitchBoost = 1 + (Math.min(multiplier, 4) - 1) * 0.09;
    const notes = [523.25, 659.25, 783.99, 1046.5];

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.065;
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc2.type = 'square';
      osc.frequency.setValueAtTime(freq * pitchBoost, t);
      osc2.frequency.setValueAtTime(freq * pitchBoost * 1.006, t);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2800, t);

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(out);

      osc.start(t);
      osc2.start(t);
      osc.stop(t + 0.24);
      osc2.stop(t + 0.24);
    });
  }

  public playWrong(): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    // Detuned game-show buzzer
    const freqs = [155, 146];
    freqs.forEach((f) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.linearRampToValueAtTime(f * 0.72, now + 0.38);

      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.44);
    });

    // CRT static burst
    const noise = ctx.createBufferSource();
    noise.buffer = this.getNoiseBuffer(ctx);
    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.setValueAtTime(1800, now);
    bandpass.Q.setValueAtTime(0.9, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.22, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    noise.connect(bandpass);
    bandpass.connect(nGain);
    nGain.connect(out);
    noise.start(now);
    noise.stop(now + 0.34);
  }

  public playVictory(newHighScore: boolean): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    const seq = newHighScore
      ? [523.25, 659.25, 783.99, 1046.5, 987.77, 1046.5, 1318.5]
      : [440, 554.37, 659.25, 880];

    seq.forEach((freq, idx) => {
      const t = now + idx * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'square' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  }

  public playLightningStart(): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    // Electric rising power-up sweep + 3-note neon alert
    const sweep = ctx.createOscillator();
    const sGain = ctx.createGain();
    sweep.type = 'sawtooth';
    sweep.frequency.setValueAtTime(220, now);
    sweep.frequency.exponentialRampToValueAtTime(1180, now + 0.28);
    sGain.gain.setValueAtTime(0.14, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    sweep.connect(sGain);
    sGain.connect(out);
    sweep.start(now);
    sweep.stop(now + 0.34);

    const notes = [659.25, 880, 1318.5];
    notes.forEach((freq, i) => {
      const t = now + 0.14 + i * 0.07;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  public playLightningHit(hitCount: number): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    // Snappy rising synth blip that climbs with each correct hit (1/3, 2/3, 3/3)
    const base = 587.33 * (1 + (Math.max(1, hitCount) - 1) * 0.22);
    [base, base * 1.5].forEach((freq, idx) => {
      const t = now + idx * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.11);
    });
  }

  public playLightningMiss(): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    // Quick punchy low buzz so rapid-fire flow stays snappy
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.linearRampToValueAtTime(125, now + 0.14);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  public playLightningWin(): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    // 2X SCORE DOUBLED celebratory arcade synth fanfare
    const seq = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0];
    seq.forEach((freq, idx) => {
      const t = now + idx * 0.07;
      const osc = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc2.type = 'square';
      osc.frequency.setValueAtTime(freq, t);
      osc2.frequency.setValueAtTime(freq * 1.005, t);
      const isLast = idx === seq.length - 1;
      const dur = isLast ? 0.55 : 0.22;
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.16, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      osc2.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc2.start(t);
      osc.stop(t + dur + 0.02);
      osc2.stop(t + dur + 0.02);
    });
  }

  public playLightningTimeout(): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime;

    // Descending arcade buzzer for time's up
    const notes = [440, 349.23, 261.63, 196];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.085;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.15, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(out);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  /**
   * Plays one of the 6 original 1990s-inspired synthesized audio clips.
   */
  public playAudioChallenge(clipId: AudioClipId): void {
    this.stopActiveClip();
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;
    const now = ctx.currentTime + 0.03;
    const nodes: AudioNode[] = [];
    const timers: number[] = [];

    this.duckBgmVolume();

    const scheduleNote = (
      type: OscillatorType,
      freq: number,
      startOffset: number,
      dur: number,
      vol: number,
      freqEnd?: number,
      cutoff = 3600,
    ) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      if (freqEnd !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(freqEnd, now + startOffset + dur);
      }
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoff, now + startOffset);

      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.linearRampToValueAtTime(vol, now + startOffset + Math.min(0.015, dur * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
      nodes.push(osc, filter, gain);
    };

    const scheduleNoiseHit = (startOffset: number, dur: number, freq: number, vol: number) => {
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(freq, now + startOffset);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);
      src.connect(filt);
      filt.connect(gain);
      gain.connect(out);
      src.start(now + startOffset);
      src.stop(now + startOffset + dur + 0.02);
      nodes.push(src, filt, gain);
    };

    let duration = 3.6;

    switch (clipId) {
      case 'sitcom_slap_bass': {
        // Funky 90s FM slap-bass groove + snappy brass stabs
        duration = 3.5;
        const bass: Array<[number, number, number]> = [
          [0.0, 110, 0.16],
          [0.2, 110, 0.12],
          [0.36, 220, 0.14],
          [0.54, 164.8, 0.16],
          [0.74, 196, 0.16],
          [0.95, 220, 0.22],
          [1.25, 130.8, 0.16],
          [1.45, 261.6, 0.14],
          [1.65, 196, 0.16],
          [1.85, 146.8, 0.16],
          [2.05, 164.8, 0.2],
          [2.32, 110, 0.16],
          [2.52, 220, 0.15],
          [2.72, 196, 0.18],
          [2.95, 220, 0.35],
        ];
        bass.forEach(([t, f, d]) => {
          scheduleNote('sawtooth', f, t, d, 0.24, undefined, 1600);
          scheduleNote('square', f * 2, t, d * 0.45, 0.1, undefined, 2600);
        });
        // Brass stabs
        [0.95, 2.05, 2.95].forEach((t) => {
          [440, 554.37, 659.25].forEach((f) => scheduleNote('sawtooth', f, t, 0.28, 0.08, undefined, 2400));
        });
        // Crisp snare pops
        [0.45, 1.35, 2.25, 3.1].forEach((t) => scheduleNoiseHit(t, 0.1, 2400, 0.16));
        break;
      }

      case 'platformer_16bit': {
        // Upbeat 16-bit chiptune green-hills style adventure melody
        duration = 3.4;
        const step = 0.16;
        const melody = [
          523.25, 659.25, 783.99, 1046.5, 987.77, 783.99, 659.25, 587.33,
          659.25, 783.99, 880, 1046.5, 1174.66, 1046.5, 783.99, 659.25,
          783.99, 880, 987.77, 1046.5,
        ];
        melody.forEach((f, i) => {
          scheduleNote('square', f, i * step, step * 0.85, 0.15, undefined, 4200);
          if (i % 2 === 0) {
            scheduleNote('triangle', f * 0.25, i * step, step * 1.6, 0.22, undefined, 1400);
          }
          if (i % 4 === 2) {
            scheduleNoiseHit(i * step, 0.07, 4500, 0.11);
          }
        });
        break;
      }

      case 'paranormal_mystery': {
        // Eerie late-night whistling sine motif + dark minor pad
        duration = 3.8;
        // Moody Am pad
        [220, 261.63, 329.63].forEach((f) => {
          scheduleNote('triangle', f, 0, 3.6, 0.09, undefined, 900);
        });
        // Echoing eerie whistle
        const whistle: Array<[number, number, number]> = [
          [0.15, 659.25, 0.45],
          [0.65, 987.77, 0.45],
          [1.15, 880.0, 0.45],
          [1.65, 987.77, 0.45],
          [2.15, 1318.5, 0.55],
          [2.75, 987.77, 0.85],
        ];
        whistle.forEach(([t, f, d]) => {
          scheduleNote('sine', f, t, d, 0.22, f * 1.008, 4800);
          // Subtle ghost echo
          scheduleNote('sine', f, t + 0.18, d * 0.7, 0.08, undefined, 2400);
        });
        break;
      }

      case 'dialup_handshake': {
        // Iconic 56K modem dial tone, DTMF beeps, carrier screech & static handshake
        duration = 3.6;
        // Dial tone (350 + 440 Hz)
        scheduleNote('sine', 350, 0.0, 0.45, 0.14);
        scheduleNote('sine', 440, 0.0, 0.45, 0.14);
        // Quick DTMF tones
        const dtmf: Array<[number, number, number]> = [
          [0.52, 697, 1209],
          [0.68, 770, 1336],
          [0.84, 852, 1477],
          [1.0, 697, 1336],
        ];
        dtmf.forEach(([t, f1, f2]) => {
          scheduleNote('sine', f1, t, 0.11, 0.13);
          scheduleNote('sine', f2, t, 0.11, 0.13);
        });
        // Carrier answer tone + pitch chirp
        scheduleNote('sine', 2100, 1.25, 0.45, 0.14);
        scheduleNote('square', 980, 1.75, 0.28, 0.12, 1850, 3800);
        scheduleNote('square', 1650, 2.05, 0.25, 0.12, 1100, 3800);
        // Classic modem static bursts
        scheduleNoiseHit(2.35, 0.45, 1900, 0.22);
        scheduleNote('sawtooth', 1240, 2.38, 0.35, 0.1, 1480, 3200);
        scheduleNoiseHit(2.85, 0.65, 2700, 0.24);
        break;
      }

      case 'saturday_cartoon': {
        // Driving heroic Saturday morning synth-rock action riff
        duration = 3.5;
        const riff: Array<[number, number, number]> = [
          [0.0, 293.66, 0.18],
          [0.2, 293.66, 0.16],
          [0.38, 349.23, 0.2],
          [0.6, 392.0, 0.22],
          [0.86, 440.0, 0.32],
          [1.24, 392.0, 0.18],
          [1.46, 349.23, 0.18],
          [1.68, 440.0, 0.22],
          [1.94, 523.25, 0.28],
          [2.28, 587.33, 0.45],
          [2.8, 523.25, 0.2],
          [3.02, 587.33, 0.42],
        ];
        riff.forEach(([t, f, d]) => {
          scheduleNote('sawtooth', f, t, d, 0.18, undefined, 3200);
          scheduleNote('sawtooth', f * 1.498, t, d, 0.11, undefined, 2600); // power fifth
          scheduleNote('square', f * 0.5, t, d, 0.12, undefined, 1200);
        });
        for (let k = 0; k < 8; k++) {
          scheduleNote('sine', 130, k * 0.42, 0.14, 0.26, 42, 600);
          if (k % 2 === 1) scheduleNoiseHit(k * 0.42, 0.12, 2200, 0.18);
        }
        break;
      }

      case 'arcade_eurodance': {
        // 138 BPM pulsing four-on-the-floor arcade racer Eurodance synth
        duration = 3.5;
        const beat = 0.43;
        for (let b = 0; b < 8; b++) {
          const bt = b * beat;
          // Punchy kick
          scheduleNote('sine', 150, bt, 0.16, 0.28, 44, 500);
          // Offbeat hi-hat
          scheduleNoiseHit(bt + beat * 0.5, 0.06, 6500, 0.13);
          // Pumping octave synth bass
          const root = b < 4 ? 130.81 : b < 6 ? 146.83 : 164.81;
          scheduleNote('sawtooth', root, bt, beat * 0.42, 0.16, undefined, 1400);
          scheduleNote('sawtooth', root * 2, bt + beat * 0.5, beat * 0.42, 0.16, undefined, 1800);
        }
        // Euphoric arcade lead hook
        const hook: Array<[number, number, number]> = [
          [0.0, 523.25, 0.2],
          [0.22, 659.25, 0.2],
          [0.44, 783.99, 0.35],
          [0.86, 659.25, 0.2],
          [1.08, 783.99, 0.2],
          [1.3, 1046.5, 0.4],
          [1.72, 880.0, 0.22],
          [1.96, 783.99, 0.22],
          [2.2, 659.25, 0.35],
          [2.6, 783.99, 0.22],
          [2.84, 987.77, 0.22],
          [3.08, 1046.5, 0.38],
        ];
        hook.forEach(([t, f, d]) => {
          scheduleNote('sawtooth', f, t, d, 0.14, undefined, 4500);
          scheduleNote('square', f * 1.005, t, d, 0.08, undefined, 4500);
        });
        break;
      }
    }

    const restoreTimer = window.setTimeout(() => {
      if (this.activeClip && this.activeClip.id === clipId) {
        this.activeClip = null;
        this.restoreBgmVolume();
      }
    }, Math.ceil(duration * 1000) + 120);
    timers.push(restoreTimer);

    this.activeClip = {
      id: clipId,
      startTime: now,
      duration,
      nodes,
      timers,
    };
  }

  public dispose(): void {
    this.stopActiveClip();
    this.audio.dispose();
  }
}
