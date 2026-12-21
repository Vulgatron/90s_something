import { AudioChallengeRack, type VisualizerData } from './audioChallengeRack';
import { createAudio, type AudioManager } from './webKitCompat';
import type { AudioClipId } from './types';

export class RetroAudioEngine {
  private audio: AudioManager;
  private challengeRack = new AudioChallengeRack();
  private bgmLoaded = false;
  private bgmStarted = false;
  private bgmVolumeBase = 0.36;
  private bgmDucked = false;
  private noiseBuffer: AudioBuffer | null = null;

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
    return this.challengeRack.isPlaying(this.audio.context);
  }

  public getClipProgress(): number {
    return this.challengeRack.getProgress(this.audio.context);
  }

  public getVisualizerData(barCount: number, timeSec: number): VisualizerData {
    return this.challengeRack.getVisualizerData(
      barCount,
      timeSec,
      this.audio.context,
      this.isMuted(),
    );
  }

  public getVisualizerBars(barCount: number, timeSec: number): number[] {
    return this.getVisualizerData(barCount, timeSec).bars;
  }

  public stopActiveClip(): void {
    this.challengeRack.stop(this.audio.context);
    this.restoreBgmVolume();
  }

  private duckBgmVolume(): void {
    this.bgmDucked = true;
    this.audio.setBgmVolume(0.02, 300);
  }

  private restoreBgmVolume(): void {
    if (!this.bgmDucked) return;
    this.bgmDucked = false;
    this.audio.setBgmVolume(this.bgmVolumeBase, 650);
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
   * Plays one of the 10 studio-grade 1990s-inspired synthesized audio challenges.
   */
  public playAudioChallenge(clipId: AudioClipId): void {
    const env = this.ensureContext();
    if (!env) return;
    const { ctx, out } = env;

    this.duckBgmVolume();
    this.challengeRack.play(clipId, ctx, out, () => {
      this.restoreBgmVolume();
    });
  }

  public dispose(): void {
    this.stopActiveClip();
    this.audio.dispose();
  }
}
