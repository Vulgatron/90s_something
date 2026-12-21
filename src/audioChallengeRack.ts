import type { AudioClipId } from './types';

export interface VisualizerData {
  bars: number[];
  peaks: number[];
}

interface ActiveRackClip {
  id: AudioClipId;
  startTime: number;
  duration: number;
  clipGain: GainNode;
  reverbSend: GainNode;
  delaySend: GainNode;
  sources: Array<{ stop: (when?: number) => void }>;
  nodes: AudioNode[];
  timers: number[];
}

interface VoiceSendOpts {
  pan?: number;
  reverb?: number;
  delay?: number;
  destination?: AudioNode;
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function createReverbImpulse(ctx: AudioContext, durationSec = 2.1, decay = 2.8): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * durationSec);
  const buffer = ctx.createBuffer(2, length, rate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // Early reflection cluster in first 45ms + smooth damped tail
      const env = Math.pow(1 - t, decay);
      const white = Math.random() * 2 - 1;
      // Simple one-pole lowpass to warm the reverb tail
      const damp = 0.24 + (1 - t) * 0.35;
      lp = lp + damp * (white - lp);
      let sample = lp * env * 0.55;
      if (i < rate * 0.045 && i % (ch === 0 ? 431 : 509) < 8) {
        sample += white * 0.22;
      }
      data[i] = sample;
    }
  }
  return buffer;
}

function createOverdriveCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 2048;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const k = Math.max(1, drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    // Smooth asymmetric tube-like soft clipping
    curve[i] = Math.tanh(x * k) * (1 + 0.08 * x);
  }
  return curve;
}

function createWhiteNoiseBuffer(ctx: AudioContext, seconds = 2.0): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function createPinkNoiseBuffer(ctx: AudioContext, seconds = 2.0): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  return buffer;
}

export class AudioChallengeRack {
  private boundCtx: AudioContext | null = null;
  private busInput: GainNode | null = null;
  private reverbInput: GainNode | null = null;
  private delayInput: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;

  private whiteNoise: AudioBuffer | null = null;
  private pinkNoise: AudioBuffer | null = null;
  private overdriveCurve: Float32Array<ArrayBuffer> | null = null;
  private fuzzCurve: Float32Array<ArrayBuffer> | null = null;

  private activeClip: ActiveRackClip | null = null;
  private smoothBars: number[] = [];
  private peakCaps: number[] = [];

  private ensureRack(ctx: AudioContext, destination: AudioNode): void {
    if (this.boundCtx === ctx && this.busInput) return;

    this.boundCtx = ctx;
    this.whiteNoise = createWhiteNoiseBuffer(ctx, 2.2);
    this.pinkNoise = createPinkNoiseBuffer(ctx, 2.2);
    this.overdriveCurve = createOverdriveCurve(11);
    this.fuzzCurve = createOverdriveCurve(26);

    // Master Challenge Bus: Bus Input -> Warm Shelf EQ -> Studio Compressor -> Analyser -> sfxGain
    const busInput = ctx.createGain();
    busInput.gain.setValueAtTime(0.95, ctx.currentTime);

    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.setValueAtTime(120, ctx.currentTime);
    lowShelf.gain.setValueAtTime(2.6, ctx.currentTime);

    const highShelf = ctx.createBiquadFilter();
    highShelf.type = 'highshelf';
    highShelf.frequency.setValueAtTime(6200, ctx.currentTime);
    highShelf.gain.setValueAtTime(1.8, ctx.currentTime);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, ctx.currentTime);
    compressor.knee.setValueAtTime(14, ctx.currentTime);
    compressor.ratio.setValueAtTime(4.2, ctx.currentTime);
    compressor.attack.setValueAtTime(0.004, ctx.currentTime);
    compressor.release.setValueAtTime(0.14, ctx.currentTime);

    const makeup = ctx.createGain();
    makeup.gain.setValueAtTime(1.18, ctx.currentTime);

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;
    analyser.minDecibels = -88;
    analyser.maxDecibels = -18;

    busInput.connect(lowShelf);
    lowShelf.connect(highShelf);
    highShelf.connect(compressor);
    compressor.connect(makeup);
    makeup.connect(analyser);
    analyser.connect(destination);

    // Shared Stereo Algorithmic Reverb Return
    const reverbInput = ctx.createGain();
    reverbInput.gain.setValueAtTime(1.0, ctx.currentTime);
    const convolver = ctx.createConvolver();
    convolver.buffer = createReverbImpulse(ctx, 2.1, 2.7);
    const reverbTone = ctx.createBiquadFilter();
    reverbTone.type = 'lowpass';
    reverbTone.frequency.setValueAtTime(4800, ctx.currentTime);
    const reverbReturn = ctx.createGain();
    reverbReturn.gain.setValueAtTime(0.65, ctx.currentTime);

    reverbInput.connect(convolver);
    convolver.connect(reverbTone);
    reverbTone.connect(reverbReturn);
    reverbReturn.connect(busInput);

    // Shared Stereo Ping-Pong Tape Delay Return
    const delayInput = ctx.createGain();
    delayInput.gain.setValueAtTime(1.0, ctx.currentTime);
    const delayL = ctx.createDelay(1.5);
    const delayR = ctx.createDelay(1.5);
    delayL.delayTime.setValueAtTime(0.28, ctx.currentTime);
    delayR.delayTime.setValueAtTime(0.42, ctx.currentTime);

    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.setValueAtTime(2800, ctx.currentTime);

    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    fbL.gain.setValueAtTime(0.36, ctx.currentTime);
    fbR.gain.setValueAtTime(0.32, ctx.currentTime);

    const delayReturnL = ctx.createGain();
    const delayReturnR = ctx.createGain();
    delayReturnL.gain.setValueAtTime(0.5, ctx.currentTime);
    delayReturnR.gain.setValueAtTime(0.5, ctx.currentTime);

    delayInput.connect(delayFilter);
    delayFilter.connect(delayL);
    delayL.connect(fbL);
    fbL.connect(delayR);
    delayR.connect(fbR);
    fbR.connect(delayL);

    if (typeof ctx.createStereoPanner === 'function') {
      const panL = ctx.createStereoPanner();
      const panR = ctx.createStereoPanner();
      panL.pan.setValueAtTime(-0.68, ctx.currentTime);
      panR.pan.setValueAtTime(0.68, ctx.currentTime);
      delayL.connect(delayReturnL);
      delayReturnL.connect(panL);
      panL.connect(busInput);
      delayR.connect(delayReturnR);
      delayReturnR.connect(panR);
      panR.connect(busInput);
    } else {
      delayL.connect(delayReturnL);
      delayReturnL.connect(busInput);
      delayR.connect(delayReturnR);
      delayReturnR.connect(busInput);
    }

    this.busInput = busInput;
    this.reverbInput = reverbInput;
    this.delayInput = delayInput;
    this.analyser = analyser;
    this.freqBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
  }

  public isPlaying(ctx: AudioContext | null): boolean {
    if (!this.activeClip || !ctx) return false;
    return ctx.currentTime < this.activeClip.startTime + this.activeClip.duration;
  }

  public getProgress(ctx: AudioContext | null): number {
    if (!this.activeClip || !ctx) return 0;
    const elapsed = ctx.currentTime - this.activeClip.startTime;
    return Math.max(0, Math.min(1, elapsed / this.activeClip.duration));
  }

  public getVisualizerData(
    barCount: number,
    timeSec: number,
    ctx: AudioContext | null,
    muted: boolean,
  ): VisualizerData {
    if (this.smoothBars.length !== barCount) {
      this.smoothBars = new Array<number>(barCount).fill(0.08);
      this.peakCaps = new Array<number>(barCount).fill(0.1);
    }

    const playing = this.isPlaying(ctx);
    if (playing && !muted && this.analyser && this.freqBins) {
      this.analyser.getByteFrequencyData(this.freqBins);
      const binCount = this.freqBins.length;
      const minBin = 1;
      const maxBin = Math.min(binCount - 1, 96);

      for (let i = 0; i < barCount; i++) {
        const ratio0 = i / barCount;
        const ratio1 = (i + 1) / barCount;
        // Logarithmic frequency distribution across the 18 neon bars
        const lo = Math.floor(minBin * Math.pow(maxBin / minBin, ratio0));
        const hi = Math.max(lo + 1, Math.floor(minBin * Math.pow(maxBin / minBin, ratio1)));

        let sum = 0;
        let peak = 0;
        for (let b = lo; b < hi && b < binCount; b++) {
          const v = this.freqBins[b] / 255;
          sum += v;
          if (v > peak) peak = v;
        }
        const avg = sum / Math.max(1, hi - lo);
        const target = Math.min(1, Math.max(0.06, avg * 0.55 + peak * 0.62));

        // Fast attack, smooth musical release
        const prev = this.smoothBars[i];
        const next = target > prev ? prev + (target - prev) * 0.65 : prev + (target - prev) * 0.24;
        this.smoothBars[i] = next;

        if (next >= this.peakCaps[i]) {
          this.peakCaps[i] = next;
        } else {
          this.peakCaps[i] = Math.max(next, this.peakCaps[i] - 0.018);
        }
      }
    } else {
      for (let i = 0; i < barCount; i++) {
        const idle = 0.08 + 0.045 * Math.sin(timeSec * 3.2 + i * 0.55);
        this.smoothBars[i] = this.smoothBars[i] * 0.86 + idle * 0.14;
        this.peakCaps[i] = Math.max(this.smoothBars[i], this.peakCaps[i] - 0.016);
      }
    }

    return {
      bars: this.smoothBars,
      peaks: this.peakCaps,
    };
  }

  public stop(ctx: AudioContext | null): void {
    const clip = this.activeClip;
    if (!clip) return;
    this.activeClip = null;

    for (const timer of clip.timers) {
      window.clearTimeout(timer);
    }

    const fadeMs = 28;
    if (ctx) {
      const now = ctx.currentTime;
      for (const g of [clip.clipGain, clip.reverbSend, clip.delaySend]) {
        try {
          g.gain.cancelScheduledValues(now);
          g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
          g.gain.linearRampToValueAtTime(0.0001, now + fadeMs / 1000);
        } catch {
          // Ignore already disconnected gain nodes
        }
      }
    }

    window.setTimeout(() => {
      for (const src of clip.sources) {
        try {
          src.stop();
        } catch {
          // Ignore already-stopped nodes
        }
      }
      for (const node of clip.nodes) {
        try {
          node.disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
      }
    }, fadeMs + 14);
  }

  public play(
    clipId: AudioClipId,
    ctx: AudioContext,
    destination: AudioNode,
    onEnded: () => void,
  ): void {
    this.stop(ctx);
    this.ensureRack(ctx, destination);

    const now = ctx.currentTime + 0.04;
    const sources: Array<{ stop: (when?: number) => void }> = [];
    const nodes: AudioNode[] = [];
    const timers: number[] = [];

    const clipGain = ctx.createGain();
    clipGain.gain.setValueAtTime(0.0001, now);
    clipGain.gain.linearRampToValueAtTime(1.0, now + 0.015);
    clipGain.connect(this.busInput!);

    const reverbSend = ctx.createGain();
    reverbSend.gain.setValueAtTime(1.0, now);
    reverbSend.connect(this.reverbInput!);

    const delaySend = ctx.createGain();
    delaySend.gain.setValueAtTime(1.0, now);
    delaySend.connect(this.delayInput!);

    nodes.push(clipGain, reverbSend, delaySend);

    const routeVoice = (voiceOut: AudioNode, opts: VoiceSendOpts = {}): void => {
      const target = opts.destination ?? clipGain;
      let tail: AudioNode = voiceOut;

      if (opts.pan !== undefined && opts.pan !== 0 && typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-1, Math.min(1, opts.pan)), now);
        voiceOut.connect(panner);
        nodes.push(panner);
        tail = panner;
      }

      tail.connect(target);

      if (opts.reverb && opts.reverb > 0) {
        const rGain = ctx.createGain();
        rGain.gain.setValueAtTime(opts.reverb, now);
        tail.connect(rGain);
        rGain.connect(reverbSend);
        nodes.push(rGain);
      }

      if (opts.delay && opts.delay > 0) {
        const dGain = ctx.createGain();
        dGain.gain.setValueAtTime(opts.delay, now);
        tail.connect(dGain);
        dGain.connect(delaySend);
        nodes.push(dGain);
      }
    };

    // ==================== STUDIO INSTRUMENT BUILDERS ====================

    const playFmVoice = (params: {
      freq: number;
      start: number;
      dur: number;
      vol: number;
      carrierType?: OscillatorType;
      modType?: OscillatorType;
      modRatio: number;
      modIndex: number;
      modDecay?: number;
      attack?: number;
      cutoff?: number;
      cutoffPeak?: number;
      pitchSlideFrom?: number;
      pitchSlideSec?: number;
      vibratoHz?: number;
      vibratoCents?: number;
      pan?: number;
      reverb?: number;
      delay?: number;
      destination?: AudioNode;
    }) => {
      const t0 = now + params.start;
      const tEnd = t0 + params.dur;
      const carrier = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const modGain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      carrier.type = params.carrierType ?? 'sine';
      mod.type = params.modType ?? 'sine';

      const baseFreq = params.freq;
      if (params.pitchSlideFrom !== undefined) {
        carrier.frequency.setValueAtTime(params.pitchSlideFrom, t0);
        carrier.frequency.exponentialRampToValueAtTime(
          baseFreq,
          t0 + (params.pitchSlideSec ?? 0.045),
        );
      } else {
        carrier.frequency.setValueAtTime(baseFreq, t0);
      }

      mod.frequency.setValueAtTime(baseFreq * params.modRatio, t0);
      const peakMod = baseFreq * params.modIndex;
      modGain.gain.setValueAtTime(Math.max(0.01, peakMod), t0);
      modGain.gain.exponentialRampToValueAtTime(
        Math.max(0.01, peakMod * 0.08),
        t0 + (params.modDecay ?? Math.min(0.25, params.dur * 0.7)),
      );

      if (params.vibratoHz && params.vibratoCents) {
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.setValueAtTime(params.vibratoHz, t0);
        lfoGain.gain.setValueAtTime(params.vibratoCents, t0);
        lfo.connect(lfoGain);
        lfoGain.connect(carrier.detune);
        lfo.start(t0);
        lfo.stop(tEnd + 0.06);
        sources.push(lfo);
        nodes.push(lfo, lfoGain);
      }

      filter.type = 'lowpass';
      const cutBase = params.cutoff ?? 4200;
      const cutPeak = params.cutoffPeak ?? cutBase;
      filter.frequency.setValueAtTime(cutPeak, t0);
      if (cutPeak !== cutBase) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(120, cutBase),
          t0 + Math.min(0.28, params.dur * 0.65),
        );
      }

      const atk = params.attack ?? 0.008;
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(params.vol, t0 + Math.min(atk, params.dur * 0.35));
      env.gain.exponentialRampToValueAtTime(0.0008, tEnd);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);
      carrier.connect(filter);
      filter.connect(env);
      routeVoice(env, params);

      carrier.start(t0);
      mod.start(t0);
      carrier.stop(tEnd + 0.05);
      mod.stop(tEnd + 0.05);
      sources.push(carrier, mod);
      nodes.push(carrier, mod, modGain, filter, env);
    };

    const playSupersaw = (params: {
      freq: number;
      start: number;
      dur: number;
      vol: number;
      wave?: OscillatorType;
      detuneCents?: number;
      attack?: number;
      release?: number;
      cutoffStart?: number;
      cutoffPeak?: number;
      cutoffEnd?: number;
      q?: number;
      pan?: number;
      reverb?: number;
      delay?: number;
      destination?: AudioNode;
    }) => {
      const t0 = now + params.start;
      const rel = params.release ?? 0.08;
      const tEnd = t0 + params.dur + rel;
      const spread = params.detuneCents ?? 12;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.setValueAtTime(params.q ?? 2.2, t0);
      const cStart = params.cutoffStart ?? 1200;
      const cPeak = params.cutoffPeak ?? 4200;
      const cEnd = params.cutoffEnd ?? 1600;
      filter.frequency.setValueAtTime(cStart, t0);
      filter.frequency.exponentialRampToValueAtTime(cPeak, t0 + Math.min(0.14, params.dur * 0.35));
      filter.frequency.exponentialRampToValueAtTime(Math.max(150, cEnd), tEnd);

      const env = ctx.createGain();
      const atk = params.attack ?? 0.015;
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(params.vol, t0 + Math.min(atk, params.dur * 0.45));
      env.gain.setValueAtTime(params.vol * 0.85, Math.max(t0 + atk, t0 + params.dur - 0.03));
      env.gain.exponentialRampToValueAtTime(0.0008, tEnd);

      const detunes = [-spread, 0, spread];
      const pans = [-0.45, 0, 0.45];

      detunes.forEach((dt, idx) => {
        const osc = ctx.createOscillator();
        osc.type = params.wave ?? 'sawtooth';
        osc.frequency.setValueAtTime(params.freq, t0);
        osc.detune.setValueAtTime(dt, t0);

        if (typeof ctx.createStereoPanner === 'function') {
          const p = ctx.createStereoPanner();
          p.pan.setValueAtTime(Math.max(-1, Math.min(1, pans[idx] + (params.pan ?? 0) * 0.5)), t0);
          osc.connect(p);
          p.connect(filter);
          nodes.push(p);
        } else {
          osc.connect(filter);
        }
        osc.start(t0);
        osc.stop(tEnd + 0.04);
        sources.push(osc);
        nodes.push(osc);
      });

      filter.connect(env);
      routeVoice(env, { reverb: params.reverb, delay: params.delay, destination: params.destination });
      nodes.push(filter, env);
    };

    const playGuitarPowerChord = (params: {
      rootFreq: number;
      start: number;
      dur: number;
      vol: number;
      fuzzy?: boolean;
      reverb?: number;
      palmMute?: boolean;
    }) => {
      const t0 = now + params.start;
      const tEnd = t0 + params.dur;
      const notes = [params.rootFreq, params.rootFreq * 1.4983, params.rootFreq * 2];

      // Double-tracked L and R guitar channels
      const sides: Array<{ pan: number; detune: number; delayOffset: number }> = [
        { pan: -0.62, detune: -6, delayOffset: 0 },
        { pan: 0.62, detune: 7, delayOffset: 0.011 },
      ];

      for (const side of sides) {
        const st = t0 + side.delayOffset;
        const preGain = ctx.createGain();
        preGain.gain.setValueAtTime(params.fuzzy ? 1.55 : 1.1, st);

        const shaper = ctx.createWaveShaper();
        shaper.curve = params.fuzzy ? this.fuzzCurve : this.overdriveCurve;
        shaper.oversample = '2x';

        // 4x12 Guitar Cabinet EQ (warm lows + midrange crunch + rolloff above 3.6kHz)
        const cabHp = ctx.createBiquadFilter();
        cabHp.type = 'highpass';
        cabHp.frequency.setValueAtTime(110, st);

        const cabMid = ctx.createBiquadFilter();
        cabMid.type = 'peaking';
        cabMid.frequency.setValueAtTime(params.fuzzy ? 950 : 1450, st);
        cabMid.Q.setValueAtTime(1.2, st);
        cabMid.gain.setValueAtTime(params.fuzzy ? 5.5 : 4.2, st);

        const cabLp = ctx.createBiquadFilter();
        cabLp.type = 'lowpass';
        cabLp.frequency.setValueAtTime(params.palmMute ? 1350 : params.fuzzy ? 3100 : 3800, st);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, st);
        env.gain.linearRampToValueAtTime(params.vol * 0.42, st + 0.012);
        env.gain.exponentialRampToValueAtTime(
          Math.max(0.001, params.vol * (params.palmMute ? 0.02 : 0.2)),
          tEnd,
        );
        env.gain.exponentialRampToValueAtTime(0.0006, tEnd + 0.06);

        for (const f of notes) {
          const osc = ctx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(f, st);
          osc.detune.setValueAtTime(side.detune, st);
          osc.connect(preGain);
          osc.start(st);
          osc.stop(tEnd + 0.08);
          sources.push(osc);
          nodes.push(osc);
        }

        preGain.connect(shaper);
        shaper.connect(cabHp);
        cabHp.connect(cabMid);
        cabMid.connect(cabLp);
        cabLp.connect(env);
        routeVoice(env, { pan: side.pan, reverb: params.reverb ?? 0.24 });
        nodes.push(preGain, shaper, cabHp, cabMid, cabLp, env);
      }
    };

    const playCleanChorusGuitar = (params: {
      freq: number;
      start: number;
      dur: number;
      vol: number;
      pan?: number;
      reverb?: number;
    }) => {
      const t0 = now + params.start;
      const tEnd = t0 + params.dur;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(4200, t0);
      filter.frequency.exponentialRampToValueAtTime(1150, tEnd);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(params.vol, t0 + 0.007);
      env.gain.exponentialRampToValueAtTime(0.0008, tEnd);

      // Two slightly detuned voices with gentle chorus LFO
      const chorusLfo = ctx.createOscillator();
      const chorusDepth = ctx.createGain();
      chorusLfo.frequency.setValueAtTime(1.8, t0);
      chorusDepth.gain.setValueAtTime(9, t0);
      chorusLfo.connect(chorusDepth);
      chorusLfo.start(t0);
      chorusLfo.stop(tEnd + 0.04);
      sources.push(chorusLfo);
      nodes.push(chorusLfo, chorusDepth);

      [-7, 7].forEach((dt, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx === 0 ? 'triangle' : 'sawtooth';
        osc.frequency.setValueAtTime(params.freq, t0);
        osc.detune.setValueAtTime(dt, t0);
        if (idx === 1) {
          chorusDepth.connect(osc.detune);
        }
        const g = ctx.createGain();
        g.gain.setValueAtTime(idx === 0 ? 0.72 : 0.38, t0);
        osc.connect(g);
        g.connect(filter);
        osc.start(t0);
        osc.stop(tEnd + 0.04);
        sources.push(osc);
        nodes.push(osc, g);
      });

      filter.connect(env);
      routeVoice(env, { pan: params.pan ?? 0, reverb: params.reverb ?? 0.38, delay: 0.14 });
      nodes.push(filter, env);
    };

    const playKick = (start: number, vol = 0.42, punchHz = 155, tailSec = 0.24) => {
      const t0 = now + start;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(punchHz, t0);
      osc.frequency.exponentialRampToValueAtTime(46, t0 + 0.065);
      osc.frequency.exponentialRampToValueAtTime(34, t0 + tailSec);

      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(vol, t0 + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + tailSec);

      // Subtle beater click
      const click = ctx.createOscillator();
      const cGain = ctx.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(1600, t0);
      click.frequency.exponentialRampToValueAtTime(220, t0 + 0.018);
      cGain.gain.setValueAtTime(vol * 0.22, t0);
      cGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.02);

      osc.connect(gain);
      click.connect(cGain);
      cGain.connect(gain);
      routeVoice(gain);

      osc.start(t0);
      click.start(t0);
      osc.stop(t0 + tailSec + 0.02);
      click.stop(t0 + 0.025);
      sources.push(osc, click);
      nodes.push(osc, gain, click, cGain);
    };

    const playSnare = (start: number, vol = 0.28, reverb = 0.22, tight = false) => {
      const t0 = now + start;
      const dur = tight ? 0.13 : 0.22;

      // Snare drum body tone
      const body = ctx.createOscillator();
      const bGain = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(215, t0);
      body.frequency.exponentialRampToValueAtTime(122, t0 + 0.08);
      bGain.gain.setValueAtTime(vol * 0.65, t0);
      bGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.11);
      body.connect(bGain);
      routeVoice(bGain, { reverb: reverb * 0.5 });

      // Crisp snare wires noise
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1100, t0);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, t0);
      bp.Q.setValueAtTime(0.75, t0);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(vol * 0.9, t0);
      nGain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      noise.connect(hp);
      hp.connect(bp);
      bp.connect(nGain);
      routeVoice(nGain, { reverb });

      body.start(t0);
      noise.start(t0);
      body.stop(t0 + 0.13);
      noise.stop(t0 + dur + 0.02);
      sources.push(body, noise);
      nodes.push(body, bGain, noise, hp, bp, nGain);
    };

    const playHat = (start: number, vol = 0.11, open = false, pan = 0.22) => {
      const t0 = now + start;
      const dur = open ? 0.24 : 0.055;
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(open ? 6400 : 7600, t0);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

      noise.connect(hp);
      hp.connect(gain);
      routeVoice(gain, { pan, reverb: open ? 0.16 : 0.04 });

      noise.start(t0);
      noise.stop(t0 + dur + 0.02);
      sources.push(noise);
      nodes.push(noise, hp, gain);
    };

    const playClap = (start: number, vol = 0.22, reverb = 0.28) => {
      const t0 = now + start;
      // 3 micro-flammed bursts for authentic 909 clap
      [0, 0.011, 0.023].forEach((offset, idx) => {
        const noise = ctx.createBufferSource();
        noise.buffer = this.whiteNoise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1650, t0 + offset);
        bp.Q.setValueAtTime(1.1, t0 + offset);
        const gain = ctx.createGain();
        const d = idx === 2 ? 0.16 : 0.025;
        gain.gain.setValueAtTime(vol * (idx === 2 ? 0.9 : 0.6), t0 + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + offset + d);
        noise.connect(bp);
        bp.connect(gain);
        routeVoice(gain, { pan: idx === 0 ? -0.18 : 0.18, reverb });
        noise.start(t0 + offset);
        noise.stop(t0 + offset + d + 0.02);
        sources.push(noise);
        nodes.push(noise, bp, gain);
      });
    };

    const playTom = (start: number, freq: number, vol = 0.28, pan = 0) => {
      const t0 = now + start;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * 1.45, t0);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t0 + 0.18);
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
      osc.connect(gain);
      routeVoice(gain, { pan, reverb: 0.24 });
      osc.start(t0);
      osc.stop(t0 + 0.24);
      sources.push(osc);
      nodes.push(osc, gain);
    };

    const playCrash = (start: number, vol = 0.18, dur = 1.15) => {
      const t0 = now + start;
      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(4200, t0);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      noise.connect(hp);
      hp.connect(gain);
      routeVoice(gain, { pan: -0.25, reverb: 0.45 });
      noise.start(t0);
      noise.stop(t0 + dur + 0.04);
      sources.push(noise);
      nodes.push(noise, hp, gain);
    };

    // ==================== 10 STUDIO 90s ARRANGEMENTS ====================

    let duration = 5.5;

    switch (clipId) {
      case 'sitcom_slap_bass': {
        // 118 BPM Prime-Time 90s Sitcom Funk — DX7 FM Slap Bass + Stereo Synth Brass + Funk Drums
        duration = 5.5;
        const step = 60 / 118 / 4; // 16th note (~0.127s)

        // Authentic 2-op FM slap & pop bass groove in E Dorian funk
        const bassLine: Array<[number, number, number, boolean]> = [
          // [stepIdx, midiNote, stepsDur, isPop]
          [0, 40, 2, false],
          [3, 40, 1, false],
          [4, 52, 1.5, true],
          [6, 47, 1.5, false],
          [8, 50, 1.5, true],
          [10, 45, 2, false],
          [13, 47, 1.5, false],
          [15, 50, 1, true],
          [16, 40, 2, false],
          [19, 43, 1.2, false],
          [20, 55, 1.5, true],
          [22, 52, 1.5, true],
          [24, 47, 2, false],
          [27, 45, 1.5, false],
          [29, 43, 1.5, false],
          [31, 47, 1, true],
          // Second phrase turnaround
          [32, 40, 2, false],
          [35, 52, 1.5, true],
          [37, 50, 1.5, true],
          [39, 47, 1.5, false],
          [41, 45, 1.5, false],
          [42, 47, 1.5, false],
        ];
        for (const [s, midi, len, isPop] of bassLine) {
          playFmVoice({
            freq: midiToFreq(midi),
            start: s * step,
            dur: len * step * 0.95,
            vol: isPop ? 0.3 : 0.34,
            carrierType: 'triangle',
            modType: 'sine',
            modRatio: isPop ? 3.0 : 2.0,
            modIndex: isPop ? 5.8 : 3.6,
            modDecay: isPop ? 0.08 : 0.12,
            cutoff: isPop ? 4200 : 2400,
            cutoffPeak: isPop ? 6200 : 3800,
            pitchSlideFrom: isPop ? midiToFreq(midi + 1.5) : midiToFreq(midi - 0.8),
            pitchSlideSec: 0.025,
            reverb: 0.14,
          });
        }

        // Stereo 90s Synth Brass stabs (Em7 -> A9 -> Em7 -> B7#9 -> E9!)
        const brassChords: Array<[number, number[], number]> = [
          [8, [59, 62, 67, 71], 0.38],
          [22, [61, 64, 67, 71], 0.36],
          [30, [59, 62, 67, 71], 0.25],
          [36, [61, 66, 69, 74], 0.38],
          [40, [64, 68, 71, 76], 0.62],
        ];
        for (const [s, chord, d] of brassChords) {
          chord.forEach((m, i) => {
            playSupersaw({
              freq: midiToFreq(m),
              start: s * step,
              dur: d,
              vol: 0.09,
              detuneCents: 10,
              attack: 0.025,
              cutoffStart: 700,
              cutoffPeak: 3800,
              cutoffEnd: 1800,
              pan: (i - 1.5) * 0.28,
              reverb: 0.35,
            });
          });
        }

        // Funky 90s sitcom drums (42 steps)
        for (let s = 0; s < 42; s++) {
          const swing = s % 2 === 1 ? 0.012 : 0;
          const t = s * step + swing;
          const m16 = s % 16;
          if (m16 === 0 || m16 === 6 || m16 === 10) playKick(t, 0.38, 145, 0.2);
          if (m16 === 4 || m16 === 12) {
            playSnare(t, 0.25, 0.2, true);
            if (m16 === 12) playClap(t, 0.14, 0.22);
          }
          if (s % 2 === 0 || m16 === 15) playHat(t, m16 === 14 ? 0.12 : 0.08, m16 === 14, 0.25);
        }
        playCrash(40 * step, 0.14, 0.9);
        break;
      }

      case 'platformer_16bit': {
        // 148 BPM 16-Bit Side-Scrolling Adventure — Dual FM/Pulse Leads + Panned 16th Arps + Tom Fills
        duration = 5.6;
        const step = 60 / 148 / 4; // ~0.101s

        // Bright heroic C-major melody (two 2-bar phrases)
        const lead: Array<[number, number, number]> = [
          [0, 72, 2], [2, 76, 2], [4, 79, 2], [6, 84, 3],
          [9, 83, 1.5], [10.5, 79, 1.5], [12, 76, 2], [14, 74, 2],
          [16, 76, 2], [18, 79, 2], [20, 81, 2], [22, 84, 2],
          [24, 86, 3], [27, 84, 1.5], [28.5, 79, 2], [31, 76, 1.5],
          // Second energetic climbing phrase
          [32, 79, 2], [34, 81, 2], [36, 83, 2], [38, 84, 2.5],
          [41, 86, 1.5], [42.5, 88, 2], [45, 86, 1.5], [47, 84, 5],
        ];
        for (const [s, m, len] of lead) {
          const f = midiToFreq(m);
          playFmVoice({
            freq: f,
            start: s * step,
            dur: len * step * 0.94,
            vol: 0.18,
            carrierType: 'square',
            modType: 'sine',
            modRatio: 2,
            modIndex: 1.4,
            modDecay: 0.1,
            cutoff: 4800,
            vibratoHz: len >= 2.5 ? 6.2 : 0,
            vibratoCents: len >= 2.5 ? 16 : 0,
            pan: -0.14,
            reverb: 0.22,
            delay: 0.12,
          });
          // Harmony sparkle third/octave companion
          playFmVoice({
            freq: f * 0.5,
            start: s * step,
            dur: len * step * 0.9,
            vol: 0.08,
            carrierType: 'triangle',
            modRatio: 1,
            modIndex: 0.4,
            pan: 0.18,
            reverb: 0.18,
          });
        }

        // Bouncy walking 16-bit Genesis bass + rapid stereo chord arpeggios
        const prog = [
          { root: 48, arp: [60, 64, 67, 72] }, // C
          { root: 43, arp: [59, 62, 67, 71] }, // G
          { root: 45, arp: [60, 64, 69, 72] }, // Am
          { root: 41, arp: [60, 65, 69, 72] }, // F
          { root: 43, arp: [59, 62, 67, 74] }, // G
          { root: 48, arp: [60, 64, 67, 72] }, // C
        ];
        for (let bar = 0; bar < 6; bar++) {
          const p = prog[bar];
          const bStep = bar * 8;
          for (let sub = 0; sub < 8; sub++) {
            const gs = bStep + sub;
            if (gs > 50) break;
            // Sparkling panned 16th arp
            const arpNote = p.arp[sub % p.arp.length];
            playFmVoice({
              freq: midiToFreq(arpNote),
              start: gs * step,
              dur: step * 0.85,
              vol: 0.075,
              carrierType: 'square',
              modRatio: 2,
              modIndex: 0.6,
              cutoff: 3200,
              pan: sub % 2 === 0 ? -0.55 : 0.55,
              reverb: 0.16,
            });
            // Walking FM bass on 8ths
            if (sub % 2 === 0) {
              const bassMidi = sub === 2 ? p.root + 7 : sub === 6 ? p.root + 12 : p.root;
              playFmVoice({
                freq: midiToFreq(bassMidi),
                start: gs * step,
                dur: step * 1.7,
                vol: 0.24,
                carrierType: 'triangle',
                modRatio: 2,
                modIndex: 2.2,
                modDecay: 0.07,
                cutoff: 1800,
              });
            }
          }
        }

        // Crisp 16-bit drums + tom turnaround fill
        for (let s = 0; s < 48; s++) {
          const m8 = s % 8;
          if (s >= 42 && s <= 46) {
            // Iconic 16-bit cascading tom fill!
            const tomFreqs = [340, 290, 240, 195, 155];
            playTom(s * step, tomFreqs[s - 42], 0.25, ((s - 44) / 2) * 0.55);
            continue;
          }
          if (m8 === 0 || m8 === 5) playKick(s * step, 0.34, 150, 0.16);
          if (m8 === 4) playSnare(s * step, 0.22, 0.16, true);
          if (s % 2 === 1) playHat(s * step, 0.075, false, 0.3);
        }
        playKick(47 * step, 0.4, 155, 0.25);
        playCrash(47 * step, 0.16, 0.85);
        break;
      }

      case 'paranormal_mystery': {
        // 5.8s Late-Night Sci-Fi Conspiracy — Sweeping Dark Minor Pad + Breathy Vibrato Whistle + Stereo Tape Delay
        duration = 5.8;

        // Lush evolving dark minor pad (Am -> Fmaj7 -> Dm9 -> Em)
        const pads: Array<[number, number[], number]> = [
          [0.0, [45, 52, 57, 60, 64], 2.9],
          [2.75, [41, 48, 53, 57, 64], 2.9],
        ];
        for (const [st, chord, d] of pads) {
          chord.forEach((m, idx) => {
            playSupersaw({
              freq: midiToFreq(m),
              start: st,
              dur: d,
              vol: 0.068,
              wave: idx === 0 ? 'triangle' : 'sawtooth',
              detuneCents: 14,
              attack: 0.45,
              release: 0.4,
              cutoffStart: 420,
              cutoffPeak: 1450,
              cutoffEnd: 520,
              q: 3.4,
              pan: (idx - 2) * 0.32,
              reverb: 0.72,
            });
          });
        }

        // Haunting breathy whistle motif feeding stereo ping-pong tape delay!
        const whistleNotes: Array<[number, number, number]> = [
          [0.25, 76, 0.48], // E5
          [0.78, 83, 0.48], // B5
          [1.31, 81, 0.48], // A5
          [1.84, 83, 0.48], // B5
          [2.37, 88, 0.65], // E6
          [3.08, 83, 0.95], // B5
          [4.12, 81, 0.55], // A5
          [4.72, 76, 0.92], // E5
        ];
        for (const [st, m, d] of whistleNotes) {
          const f = midiToFreq(m);
          playFmVoice({
            freq: f,
            start: st,
            dur: d,
            vol: 0.22,
            carrierType: 'sine',
            modType: 'sine',
            modRatio: 2,
            modIndex: 0.14,
            attack: 0.045,
            vibratoHz: 5.4,
            vibratoCents: 22,
            cutoff: 5200,
            pan: -0.08,
            reverb: 0.62,
            delay: 0.52,
          });
          // Subtle breathy air puff on whistle attack
          const puff = ctx.createBufferSource();
          puff.buffer = this.pinkNoise;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(f * 1.5, now + st);
          bp.Q.setValueAtTime(6, now + st);
          const pGain = ctx.createGain();
          pGain.gain.setValueAtTime(0.0001, now + st);
          pGain.gain.linearRampToValueAtTime(0.05, now + st + 0.03);
          pGain.gain.exponentialRampToValueAtTime(0.0005, now + st + 0.18);
          puff.connect(bp);
          bp.connect(pGain);
          routeVoice(pGain, { reverb: 0.5, delay: 0.35 });
          puff.start(now + st);
          puff.stop(now + st + 0.22);
          sources.push(puff);
          nodes.push(puff, bp, pGain);
        }

        // Deep eerie sub-pulse + distant metallic clock ticks
        for (let b = 0; b < 10; b++) {
          const t = b * 0.53;
          if (b % 2 === 0) playKick(t, 0.24, 92, 0.38);
          playHat(t + 0.265, 0.045, false, b % 2 === 0 ? -0.45 : 0.45);
        }
        break;
      }

      case 'dialup_handshake': {
        // 5.6s Authentic 56K V.90 Dial-Up Modem through PSTN Telephone Bandpass (300Hz-3400Hz)!
        duration = 5.6;

        // Authentic telephone speaker bandpass + gentle analog grit
        const phoneHp = ctx.createBiquadFilter();
        phoneHp.type = 'highpass';
        phoneHp.frequency.setValueAtTime(320, now);
        const phoneLp = ctx.createBiquadFilter();
        phoneLp.type = 'lowpass';
        phoneLp.frequency.setValueAtTime(3450, now);
        const phonePeak = ctx.createBiquadFilter();
        phonePeak.type = 'peaking';
        phonePeak.frequency.setValueAtTime(1650, now);
        phonePeak.Q.setValueAtTime(1.4, now);
        phonePeak.gain.setValueAtTime(4.5, now);

        phoneHp.connect(phoneLp);
        phoneLp.connect(phonePeak);
        routeVoice(phonePeak, { reverb: 0.08 });
        nodes.push(phoneHp, phoneLp, phonePeak);

        const addPhoneTone = (
          type: OscillatorType,
          freq: number,
          st: number,
          d: number,
          vol: number,
          freqEnd?: number,
        ) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = type;
          osc.frequency.setValueAtTime(freq, now + st);
          if (freqEnd !== undefined) {
            osc.frequency.exponentialRampToValueAtTime(freqEnd, now + st + d);
          }
          g.gain.setValueAtTime(0.0001, now + st);
          g.gain.linearRampToValueAtTime(vol, now + st + 0.006);
          g.gain.setValueAtTime(vol, now + st + Math.max(0.008, d - 0.008));
          g.gain.linearRampToValueAtTime(0.0001, now + st + d);
          osc.connect(g);
          g.connect(phoneHp);
          osc.start(now + st);
          osc.stop(now + st + d + 0.02);
          sources.push(osc);
          nodes.push(osc, g);
        };

        // 1. North American Dial Tone (350 + 440 Hz)
        addPhoneTone('sine', 350, 0.0, 0.58, 0.18);
        addPhoneTone('sine', 440, 0.0, 0.58, 0.18);

        // 2. Crisp 7-digit DTMF dialing sequence
        const dtmfDigits: Array<[number, number]> = [
          [770, 1336], // 5
          [770, 1336], // 5
          [770, 1336], // 5
          [941, 1336], // 0
          [697, 1209], // 1
          [852, 1477], // 9
          [770, 1477], // 6
        ];
        dtmfDigits.forEach(([f1, f2], idx) => {
          const st = 0.66 + idx * 0.115;
          addPhoneTone('sine', f1, st, 0.078, 0.16);
          addPhoneTone('sine', f2, st, 0.078, 0.16);
        });

        // 3. Distant ring tone + relay click pickup
        addPhoneTone('sine', 440, 1.58, 0.34, 0.1);
        addPhoneTone('sine', 480, 1.58, 0.34, 0.1);

        // 4. 2100 Hz CED Answer Tone with 180-degree phase-reversal clicks!
        addPhoneTone('sine', 2100, 2.02, 0.85, 0.2);
        [2.32, 2.66].forEach((clickT) => {
          addPhoneTone('square', 900, clickT, 0.014, 0.18);
        });

        // 5. V.34 / V.90 FSK dual-tone modulation chirps & carrier handshake
        const chirps: Array<[number, number, number, number]> = [
          [2.92, 980, 1650, 0.14],
          [3.07, 1850, 1180, 0.14],
          [3.22, 1200, 2400, 0.18],
          [3.41, 2225, 1070, 0.16],
          [3.58, 1650, 2400, 0.18],
        ];
        for (const [st, f1, f2, d] of chirps) {
          playFmVoice({
            freq: f1,
            start: st,
            dur: d,
            vol: 0.2,
            carrierType: 'square',
            modType: 'sine',
            modRatio: 1.5,
            modIndex: 2.8,
            pitchSlideFrom: f2,
            pitchSlideSec: d * 0.85,
            destination: phoneHp,
          });
        }

        // 6. Iconic wideband QAM screech + modulated static training bursts ("BONG-BONG-KSHHHHH!")
        // Two famous "bong" carrier probes
        [3.82, 4.02].forEach((t) => {
          addPhoneTone('sine', 1200, t, 0.12, 0.16);
          addPhoneTone('sine', 2400, t, 0.12, 0.14);
          addPhoneTone('sawtooth', 600, t, 0.12, 0.12);
        });

        // Metallic FM screech + harsh pink/white static handshake
        playFmVoice({
          freq: 1420,
          start: 4.18,
          dur: 1.12,
          vol: 0.2,
          carrierType: 'sawtooth',
          modType: 'square',
          modRatio: 1.73,
          modIndex: 4.6,
          modDecay: 1.0,
          destination: phoneHp,
        });
        const qamNoise = ctx.createBufferSource();
        qamNoise.buffer = this.pinkNoise;
        const qamGain = ctx.createGain();
        qamGain.gain.setValueAtTime(0.0001, now + 4.16);
        qamGain.gain.linearRampToValueAtTime(0.45, now + 4.24);
        qamGain.gain.setValueAtTime(0.36, now + 4.72);
        qamGain.gain.linearRampToValueAtTime(0.5, now + 4.95);
        qamGain.gain.exponentialRampToValueAtTime(0.001, now + 5.38);
        qamNoise.connect(qamGain);
        qamGain.connect(phoneHp);
        qamNoise.start(now + 4.16);
        qamNoise.stop(now + 5.42);
        sources.push(qamNoise);
        nodes.push(qamNoise, qamGain);
        break;
      }

      case 'saturday_cartoon': {
        // 152 BPM Saturday Morning Action Cartoon — Overdriven Rock Power Chords + Heroic Brass/Synth Lead + Stadium Drums
        duration = 5.6;
        const step = 60 / 152 / 4; // ~0.0987s

        // Driving double-tracked electric guitar power chords (Dm -> Bb -> C -> Dm -> Bb -> C -> A5 -> D5!)
        const guitarHits: Array<[number, number, number, boolean]> = [
          [0, 50, 0.36, false],
          [4, 50, 0.22, true],
          [6, 50, 0.22, true],
          [8, 46, 0.42, false],
          [12, 48, 0.38, false],
          [16, 50, 0.42, false],
          [20, 50, 0.22, true],
          [22, 50, 0.22, true],
          [24, 46, 0.42, false],
          [28, 48, 0.42, false],
          [32, 46, 0.38, false],
          [36, 48, 0.38, false],
          [40, 45, 0.52, false],
          [46, 50, 0.92, false],
        ];
        for (const [s, midi, d, mute] of guitarHits) {
          playGuitarPowerChord({
            rootFreq: midiToFreq(midi),
            start: s * step,
            dur: d,
            vol: 0.26,
            fuzzy: false,
            palmMute: mute,
            reverb: 0.28,
          });
        }

        // Soaring heroic action-cartoon synth/brass lead melody
        const heroLead: Array<[number, number, number]> = [
          [0, 62, 2], [2, 62, 1.8], [4, 65, 2], [6, 67, 2],
          [8, 69, 3.5], [12, 67, 2], [14, 65, 2],
          [16, 69, 2], [18, 72, 2.5], [21, 74, 3.5],
          [25, 72, 2], [27, 74, 2.5], [30, 72, 2],
          [32, 70, 2.5], [35, 72, 2.5], [38, 74, 2.5],
          [41, 76, 4.5], [46, 74, 8.5],
        ];
        for (const [s, m, len] of heroLead) {
          playSupersaw({
            freq: midiToFreq(m),
            start: s * step,
            dur: len * step * 0.94,
            vol: 0.16,
            detuneCents: 11,
            attack: 0.015,
            cutoffStart: 1600,
            cutoffPeak: 5400,
            cutoffEnd: 2600,
            reverb: 0.36,
            delay: 0.16,
          });
        }

        // Driving 90s action rock drums + stadium tom fill into finale crash!
        for (let s = 0; s < 46; s++) {
          if (s >= 42) {
            playTom(s * step, 320 - (s - 42) * 45, 0.28, ((s - 43.5) / 2) * 0.6);
            continue;
          }
          const m8 = s % 8;
          if (m8 === 0 || m8 === 3 || m8 === 6) playKick(s * step, 0.42, 160, 0.2);
          if (m8 === 4) playSnare(s * step, 0.32, 0.36, false);
          if (s % 2 === 0) playHat(s * step, 0.1, m8 === 6, 0.28);
        }
        playCrash(0, 0.18, 1.0);
        playCrash(16 * step, 0.16, 0.9);
        playKick(46 * step, 0.46, 165, 0.3);
        playCrash(46 * step, 0.24, 1.1);
        break;
      }

      case 'arcade_eurodance': {
        // 138 BPM 90s Arcade Racing Eurodance — 909 Four-on-the-Floor + Sidechain Octave Bass + M1 Organ Chords + Stereo Supersaw Lead
        duration = 5.6;
        const beat = 60 / 138; // ~0.4348s
        const step = beat / 4; // ~0.1087s

        // 12 beats of pumping 909 four-on-the-floor + offbeat open hats + claps
        for (let b = 0; b < 12; b++) {
          const bt = b * beat;
          playKick(bt, 0.45, 165, 0.21);
          playHat(bt + beat * 0.5, 0.13, true, 0.24);
          playHat(bt + beat * 0.25, 0.06, false, -0.2);
          playHat(bt + beat * 0.75, 0.06, false, 0.2);
          if (b % 2 === 1) {
            playClap(bt, 0.24, 0.32);
            playSnare(bt, 0.16, 0.22, true);
          }

          // Sidechain-pumped octave Eurodance saw bass (Cm -> Ab -> Bb -> G)
          const bassRoot = b < 4 ? 36 : b < 8 ? 44 : b < 10 ? 46 : 43;
          // Duck beat 1 slightly for that signature pumping club groove!
          playFmVoice({
            freq: midiToFreq(bassRoot),
            start: bt + 0.05,
            dur: beat * 0.36,
            vol: 0.22,
            carrierType: 'sawtooth',
            modRatio: 1,
            modIndex: 0.9,
            cutoff: 1200,
            cutoffPeak: 2400,
          });
          playFmVoice({
            freq: midiToFreq(bassRoot + 12),
            start: bt + beat * 0.5,
            dur: beat * 0.42,
            vol: 0.27,
            carrierType: 'sawtooth',
            modRatio: 1,
            modIndex: 1.2,
            cutoff: 1650,
            cutoffPeak: 3200,
          });
        }

        // Iconic 90s M1-style punchy house organ chord stabs
        const stabChords: Array<[number, number[]]> = [
          [0, [60, 63, 67, 72]],
          [3, [60, 63, 67, 72]],
          [6, [60, 63, 67, 72]],
          [12, [60, 63, 67, 72]],
          [16, [56, 60, 63, 68]],
          [19, [56, 60, 63, 68]],
          [22, [56, 60, 63, 68]],
          [28, [56, 60, 63, 68]],
          [32, [58, 62, 65, 70]],
          [35, [58, 62, 65, 70]],
          [40, [55, 59, 62, 67]],
          [43, [55, 59, 62, 67]],
          [46, [60, 63, 67, 72]],
        ];
        for (const [s, notes] of stabChords) {
          notes.forEach((m, i) => {
            playFmVoice({
              freq: midiToFreq(m),
              start: s * step,
              dur: step * 1.65,
              vol: 0.075,
              carrierType: 'triangle',
              modRatio: 3,
              modIndex: 2.2,
              modDecay: 0.06,
              cutoff: 3600,
              pan: (i - 1.5) * 0.3,
              reverb: 0.28,
            });
          });
        }

        // Wide 3-voice stereo supersaw euphoric arcade lead hook!
        const euroHook: Array<[number, number, number]> = [
          [0, 72, 2], [2, 75, 2], [4, 79, 3], [8, 75, 2],
          [10, 79, 2], [12, 84, 3.5], [16, 80, 2], [18, 79, 2],
          [20, 75, 3], [24, 79, 2], [26, 80, 2], [28, 79, 3.5],
          [32, 77, 2], [34, 79, 2], [36, 82, 3], [40, 79, 2],
          [42, 83, 2], [44, 84, 6],
        ];
        for (const [s, m, len] of euroHook) {
          playSupersaw({
            freq: midiToFreq(m),
            start: s * step,
            dur: len * step * 0.92,
            vol: 0.145,
            detuneCents: 16,
            attack: 0.012,
            cutoffStart: 1800,
            cutoffPeak: 6200,
            cutoffEnd: 3200,
            reverb: 0.34,
            delay: 0.22,
          });
        }
        playCrash(0, 0.16, 0.95);
        playCrash(44 * step, 0.18, 0.95);
        break;
      }

      case 'grunge_garage_rock': {
        // 116 BPM Seattle Grunge Anthem — Quiet Chorus-Drenched Clean Verse -> EXPLOSIVE Fuzzy Power-Chord Chorus!
        duration = 5.6;
        const step = 60 / 116 / 4; // ~0.1293s

        // Bars 1-2 (steps 0..19): Moody chorus-drenched clean guitar arpeggio (F#m -> A -> D -> C#)
        const cleanArp: Array<[number, number, number]> = [
          [0, 54, 0.45], [2, 61, 0.42], [4, 66, 0.42], [6, 61, 0.38],
          [8, 57, 0.45], [10, 64, 0.42], [12, 69, 0.42], [14, 64, 0.38],
          [16, 50, 0.32], [17, 57, 0.28], [18, 62, 0.25],
        ];
        for (const [s, m, d] of cleanArp) {
          playCleanChorusGuitar({
            freq: midiToFreq(m),
            start: s * step,
            dur: d,
            vol: 0.22,
            pan: s % 4 === 0 ? -0.22 : 0.22,
            reverb: 0.42,
          });
        }
        // Subtle moody clean verse hi-hat & soft kick
        for (let s = 0; s < 16; s += 2) {
          playHat(s * step, 0.06, false, 0.22);
          if (s % 8 === 0) playKick(s * step, 0.24, 125, 0.2);
        }

        // Explosive grunge transition fill! (steps 18..20: heavy snare-snare-CRASH!)
        playSnare(18 * step, 0.34, 0.38, false);
        playSnare(19 * step, 0.38, 0.42, false);
        playTom(19.5 * step, 145, 0.32, -0.35);

        // Bars 3-4 (steps 20..42): MASSIVE fuzzy distorted Seattle power chords!
        const chorusChords: Array<[number, number, number, boolean]> = [
          [20, 42, 0.44, false], // F#5
          [23, 42, 0.24, true],
          [24, 45, 0.44, false], // A5
          [28, 50, 0.44, false], // D5
          [31, 49, 0.24, false], // C#5
          [32, 42, 0.44, false], // F#5
          [35, 42, 0.24, true],
          [36, 45, 0.44, false], // A5
          [40, 50, 0.56, false], // D5 sustained!
        ];
        for (const [s, m, d, mute] of chorusChords) {
          playGuitarPowerChord({
            rootFreq: midiToFreq(m),
            start: s * step,
            dur: d,
            vol: 0.32,
            fuzzy: true,
            palmMute: mute,
            reverb: 0.3,
          });
          // Heavy fuzz bass doubling the root
          playFmVoice({
            freq: midiToFreq(m - 12),
            start: s * step,
            dur: d,
            vol: 0.26,
            carrierType: 'sawtooth',
            modRatio: 1,
            modIndex: 1.8,
            cutoff: 950,
          });
        }

        // Heavy slamming grunge rock drums (steps 20..42)
        playCrash(20 * step, 0.24, 1.15);
        playCrash(32 * step, 0.22, 1.1);
        for (let s = 20; s < 42; s++) {
          const rel = (s - 20) % 8;
          if (rel === 0 || rel === 3 || rel === 6) playKick(s * step, 0.45, 140, 0.24);
          if (rel === 4) playSnare(s * step, 0.36, 0.38, false);
          if (s % 2 === 0) playHat(s * step, 0.13, true, 0.22);
        }
        break;
      }

      case 'boombap_hiphop': {
        // 92 BPM Golden-Era 90s Boom-Bap — Vinyl Dust + Swung Kick/Snare + Warm FM Rhodes Jazz Chords + Smooth Lead
        duration = 5.6;
        const beat = 60 / 92; // ~0.652s
        const step = beat / 4; // ~0.163s

        // Subtle warm vinyl crackle/dust bed
        const dust = ctx.createBufferSource();
        dust.buffer = this.pinkNoise;
        const dustHp = ctx.createBiquadFilter();
        dustHp.type = 'bandpass';
        dustHp.frequency.setValueAtTime(2800, now);
        dustHp.Q.setValueAtTime(0.9, now);
        const dustGain = ctx.createGain();
        dustGain.gain.setValueAtTime(0.025, now);
        dustGain.gain.setValueAtTime(0.025, now + 5.1);
        dustGain.gain.exponentialRampToValueAtTime(0.0005, now + 5.5);
        dust.connect(dustHp);
        dustHp.connect(dustGain);
        routeVoice(dustGain);
        dust.start(now);
        dust.stop(now + 5.55);
        sources.push(dust);
        nodes.push(dust, dustHp, dustGain);

        // Warm Rhodes FM Electric Piano jazz chords (Dm9 -> Gm9 -> Bbmaj7 -> A7alt)
        const rhodes: Array<[number, number[], number]> = [
          [0, [50, 57, 60, 64, 65], 1.15],
          [7, [50, 57, 60, 64, 65], 0.42],
          [10, [55, 58, 62, 65, 69], 1.05],
          [16, [46, 53, 57, 62, 65], 1.15],
          [23, [46, 53, 57, 62, 65], 0.42],
          [26, [45, 52, 55, 61, 64], 1.15],
        ];
        for (const [s, chord, d] of rhodes) {
          chord.forEach((m, i) => {
            playFmVoice({
              freq: midiToFreq(m),
              start: s * step,
              dur: d,
              vol: 0.095,
              carrierType: 'sine',
              modType: 'sine',
              modRatio: 14, // Iconic Rhodes bell tine shimmer!
              modIndex: 0.45,
              modDecay: 0.08,
              attack: 0.01,
              cutoff: 3200,
              pan: (i - 2) * 0.22,
              reverb: 0.36,
            });
          });
        }

        // Deep warm upright-style sub-bassline
        const subBass: Array<[number, number, number]> = [
          [0, 38, 0.55], [6, 41, 0.32], [10, 43, 0.55], [14, 45, 0.28],
          [16, 34, 0.55], [22, 38, 0.32], [26, 33, 0.65], [30, 38, 0.45],
        ];
        for (const [s, m, d] of subBass) {
          playFmVoice({
            freq: midiToFreq(m),
            start: s * step,
            dur: d,
            vol: 0.35,
            carrierType: 'sine',
            modRatio: 2,
            modIndex: 0.35,
            cutoff: 450,
          });
        }

        // Classic laid-back 90s hip-hop smooth sine/triangle lead counter-melody
        const smoothLead: Array<[number, number, number]> = [
          [4, 74, 0.42], [6.5, 72, 0.3], [8, 69, 0.52],
          [12, 72, 0.35], [14, 74, 0.45],
          [20, 77, 0.48], [22.5, 76, 0.3], [24, 74, 0.45],
          [28, 73, 0.55], [30.5, 74, 0.65],
        ];
        for (const [s, m, d] of smoothLead) {
          playFmVoice({
            freq: midiToFreq(m),
            start: s * step,
            dur: d,
            vol: 0.14,
            carrierType: 'sine',
            modRatio: 2,
            modIndex: 0.2,
            vibratoHz: 5.2,
            vibratoCents: 18,
            pitchSlideFrom: midiToFreq(m - 1.5),
            pitchSlideSec: 0.055,
            pan: 0.16,
            reverb: 0.34,
            delay: 0.24,
          });
        }

        // Classic swung 92 BPM Boom-Bap drum groove (32 steps)
        for (let s = 0; s < 32; s++) {
          const swing = s % 2 === 1 ? 0.024 : 0; // Heavy authentic MPC swing!
          const t = s * step + swing;
          const m16 = s % 16;
          if (m16 === 0 || m16 === 7 || m16 === 10) playKick(t, 0.44, 130, 0.26);
          if (m16 === 4 || m16 === 12) playSnare(t, 0.32, 0.24, true);
          if (s % 2 === 0 || m16 === 15) playHat(t, m16 % 4 === 0 ? 0.095 : 0.06, m16 === 14, -0.22);
        }
        break;
      }

      case 'pc_startup_chime': {
        // 5.4s Iconic Mid-90s Desktop PC Startup Chime — Shimmering Crystalline Major-9th FM/Chorus Swell!
        duration = 5.4;

        // Stage 1: Gentle warm opening fifth bloom (Eb major)
        const stage1 = [51, 58, 63, 67, 74]; // Eb3, Bb3, Eb4, G4, D5
        stage1.forEach((m, i) => {
          playSupersaw({
            freq: midiToFreq(m),
            start: i * 0.09,
            dur: 1.9,
            vol: 0.078,
            wave: i < 2 ? 'triangle' : 'sine',
            detuneCents: 11,
            attack: 0.28,
            release: 0.6,
            cutoffStart: 900,
            cutoffPeak: 3400,
            cutoffEnd: 1600,
            pan: (i - 2) * 0.34,
            reverb: 0.82,
            delay: 0.25,
          });
        });

        // Stage 2: Rising crystalline chime arpeggio (iconic shimmering sparkle)
        const chimes: Array<[number, number, number]> = [
          [0.45, 75, 1.3], // Eb5
          [0.72, 79, 1.3], // G5
          [0.98, 82, 1.4], // Bb5
          [1.26, 86, 1.5], // D6
          [1.62, 84, 1.6], // C6
          [1.96, 82, 1.8], // Bb5
          [2.32, 79, 2.2], // G5
        ];
        chimes.forEach(([st, m, d], idx) => {
          playFmVoice({
            freq: midiToFreq(m),
            start: st,
            dur: d,
            vol: 0.15,
            carrierType: 'sine',
            modType: 'sine',
            modRatio: 3.0,
            modIndex: 1.6,
            modDecay: 0.35,
            attack: 0.015,
            cutoff: 6400,
            pan: (idx % 2 === 0 ? -1 : 1) * (0.25 + idx * 0.07),
            reverb: 0.85,
            delay: 0.38,
          });
        });

        // Stage 3: Lush resolving Eb major-9th cathedral chord swell (warm, hopeful 1995 welcome!)
        const resolveChord = [39, 51, 58, 62, 65, 67, 74, 79]; // Eb2..G5 EbMaj9/add2
        resolveChord.forEach((m, i) => {
          playSupersaw({
            freq: midiToFreq(m),
            start: 1.85 + i * 0.045,
            dur: 2.6,
            vol: i === 0 ? 0.14 : 0.072,
            wave: i <= 2 ? 'triangle' : 'sawtooth',
            detuneCents: 14,
            attack: 0.42,
            release: 0.85,
            cutoffStart: 700,
            cutoffPeak: 3800,
            cutoffEnd: 1100,
            pan: ((i % 5) - 2) * 0.32,
            reverb: 0.9,
            delay: 0.28,
          });
        });
        break;
      }

      case 'fighting_arcade_select': {
        // 134 BPM 90s Arcade Fighting Game Character Select — Punchy FM Synth Brass + Slap Bass + Rapid Tom Roll!
        duration = 5.5;
        const step = 60 / 134 / 4; // ~0.1119s

        // High-energy FM brass fanfare stabs (E minor heroic arcade fusion)
        const brassRiff: Array<[number, number[], number]> = [
          [0, [64, 67, 71, 76], 0.26],
          [3, [64, 67, 71, 76], 0.18],
          [6, [66, 69, 74, 78], 0.24],
          [10, [67, 71, 74, 79], 0.34],
          [16, [64, 67, 71, 76], 0.24],
          [19, [62, 66, 69, 74], 0.2],
          [22, [60, 64, 67, 72], 0.28],
          [26, [62, 66, 69, 74], 0.32],
          [32, [64, 67, 71, 76], 0.26],
          [35, [67, 71, 74, 79], 0.24],
          [38, [69, 72, 76, 81], 0.28],
          [44, [64, 68, 71, 76], 0.62], // Dramatic triumphant E major fighter-locked hit!
        ];
        for (const [s, chord, d] of brassRiff) {
          chord.forEach((m, i) => {
            playFmVoice({
              freq: midiToFreq(m),
              start: s * step,
              dur: d,
              vol: 0.11,
              carrierType: 'sawtooth',
              modType: 'sine',
              modRatio: 2,
              modIndex: 2.8,
              modDecay: 0.09,
              attack: 0.012,
              cutoff: 3200,
              cutoffPeak: 5800,
              pan: (i - 1.5) * 0.26,
              reverb: 0.3,
              delay: 0.12,
            });
          });
        }

        // Syncopated 16-bit FM arcade slap-synth bassline
        const bassSteps: Array<[number, number]> = [
          [0, 40], [2, 52], [3, 40], [5, 43], [6, 45], [8, 47], [10, 43], [12, 45], [14, 47],
          [16, 40], [18, 52], [19, 40], [21, 38], [22, 36], [24, 48], [26, 38], [28, 50], [30, 47],
          [32, 40], [34, 52], [35, 43], [37, 45], [38, 45], [40, 47], [44, 40],
        ];
        for (const [s, m] of bassSteps) {
          playFmVoice({
            freq: midiToFreq(m),
            start: s * step,
            dur: s === 44 ? 0.65 : step * 1.45,
            vol: 0.3,
            carrierType: 'triangle',
            modRatio: 2,
            modIndex: 3.4,
            modDecay: 0.07,
            cutoff: 2600,
          });
        }

        // Crisp arcade fighter drum groove + rapid-fire 8-hit dramatic tom roll!
        for (let s = 0; s < 44; s++) {
          if (s >= 40) {
            // Double-speed 32nd-note arcade tom roll into fighter lock-in!
            const idx = (s - 40) * 2;
            playTom(s * step, 360 - idx * 28, 0.27, ((idx - 3.5) / 4) * 0.65);
            playTom((s + 0.5) * step, 360 - (idx + 1) * 28, 0.27, (((idx + 1) - 3.5) / 4) * 0.65);
            continue;
          }
          const m8 = s % 8;
          if (m8 === 0 || m8 === 3 || m8 === 6) playKick(s * step, 0.4, 160, 0.19);
          if (m8 === 4) {
            playSnare(s * step, 0.3, 0.32, false);
            playClap(s * step, 0.14, 0.25);
          }
          playHat(s * step, s % 2 === 0 ? 0.095 : 0.055, m8 === 7, 0.28);
        }
        playKick(44 * step, 0.46, 170, 0.3);
        playCrash(44 * step, 0.22, 1.0);
        break;
      }
    }

    const endTimer = window.setTimeout(() => {
      if (this.activeClip && this.activeClip.id === clipId) {
        this.activeClip = null;
        onEnded();
      }
    }, Math.ceil(duration * 1000) + 120);
    timers.push(endTimer);

    this.activeClip = {
      id: clipId,
      startTime: now,
      duration,
      clipGain,
      reverbSend,
      delaySend,
      sources,
      nodes,
      timers,
    };
  }
}
