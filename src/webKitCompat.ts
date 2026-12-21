export interface CreateAudioOptions {
  bgmVolume?: number;
  sfxVolume?: number;
  muteStorageKey?: string;
  defaultSfxMinGapMs?: number;
}

export interface PlayBgmOptions {
  loop?: boolean;
  volume?: number;
  fadeMs?: number;
}

export interface AudioLoadResult {
  loaded: string[];
  failed: string[];
}

export interface AudioManager {
  readonly context: AudioContext | null;
  readonly sfxGain: GainNode | null;
  load(assets: Record<string, string>): Promise<AudioLoadResult>;
  unlock(): void;
  playBgm(id: string, opts?: PlayBgmOptions): void;
  setBgmVolume(volume: number, fadeMs?: number): void;
  isMuted(): boolean;
  toggleMute(): boolean;
  dispose(): void;
}

export async function loadState<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function saveState<T>(key: string, value: T): Promise<void> {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

export function createAudio(options: CreateAudioOptions = {}): AudioManager {
  const muteStorageKey = options.muteStorageKey ?? 'app_audio_muted';
  let bgmVolume = options.bgmVolume ?? 0.4;
  const sfxVolume = options.sfxVolume ?? 0.8;

  let muted = false;
  try {
    muted = window.localStorage.getItem(muteStorageKey) === '1';
  } catch {
    muted = false;
  }

  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let bgmGain: GainNode | null = null;
  let sfxGain: GainNode | null = null;

  const rawBuffers = new Map<string, ArrayBuffer>();
  const decodedBuffers = new Map<string, AudioBuffer>();
  let bgmSource: AudioBufferSourceNode | null = null;
  let pendingBgm: { id: string; opts?: PlayBgmOptions } | null = null;

  const ensureAudioGraph = (): AudioContext | null => {
    if (ctx) return ctx;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    ctx = new AudioCtx();
    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(muted ? 0 : 1, ctx.currentTime);
    masterGain.connect(ctx.destination);

    bgmGain = ctx.createGain();
    bgmGain.gain.setValueAtTime(bgmVolume, ctx.currentTime);
    bgmGain.connect(masterGain);

    sfxGain = ctx.createGain();
    sfxGain.gain.setValueAtTime(sfxVolume, ctx.currentTime);
    sfxGain.connect(masterGain);

    return ctx;
  };

  const stopBgm = (): void => {
    if (!bgmSource) return;
    try {
      bgmSource.stop();
      bgmSource.disconnect();
    } catch {
      // Ignore already-stopped source.
    }
    bgmSource = null;
  };

  const startDecodedBgm = (buffer: AudioBuffer, opts: PlayBgmOptions = {}): void => {
    const audioCtx = ensureAudioGraph();
    if (!audioCtx || !bgmGain) return;

    stopBgm();
    const targetVolume = opts.volume ?? bgmVolume;
    bgmVolume = targetVolume;

    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = opts.loop ?? true;
    source.connect(bgmGain);

    const now = audioCtx.currentTime;
    const fadeSec = Math.max(0, (opts.fadeMs ?? 0) / 1000);
    bgmGain.gain.cancelScheduledValues(now);
    if (fadeSec > 0) {
      bgmGain.gain.setValueAtTime(0.0001, now);
      bgmGain.gain.linearRampToValueAtTime(targetVolume, now + fadeSec);
    } else {
      bgmGain.gain.setValueAtTime(targetVolume, now);
    }

    source.start(now);
    bgmSource = source;
  };

  const decodeIfNeeded = async (id: string): Promise<AudioBuffer | null> => {
    const existing = decodedBuffers.get(id);
    if (existing) return existing;
    const raw = rawBuffers.get(id);
    const audioCtx = ensureAudioGraph();
    if (!raw || !audioCtx) return null;

    try {
      const buffer = await audioCtx.decodeAudioData(raw.slice(0));
      decodedBuffers.set(id, buffer);
      return buffer;
    } catch {
      return null;
    }
  };

  return {
    get context() {
      return ctx;
    },
    get sfxGain() {
      return sfxGain;
    },
    async load(assets: Record<string, string>): Promise<AudioLoadResult> {
      const loaded: string[] = [];
      const failed: string[] = [];

      await Promise.all(
        Object.entries(assets).map(async ([id, url]) => {
          try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.arrayBuffer();
            rawBuffers.set(id, data);
            loaded.push(id);

            if (pendingBgm && pendingBgm.id === id) {
              const req = pendingBgm;
              pendingBgm = null;
              const decoded = await decodeIfNeeded(req.id);
              if (decoded) startDecodedBgm(decoded, req.opts);
            }
          } catch {
            failed.push(id);
          }
        }),
      );

      return { loaded, failed };
    },
    unlock(): void {
      const audioCtx = ensureAudioGraph();
      if (audioCtx && audioCtx.state === 'suspended') {
        void audioCtx.resume();
      }
      if (pendingBgm) {
        const req = pendingBgm;
        pendingBgm = null;
        void decodeIfNeeded(req.id).then((decoded) => {
          if (decoded) startDecodedBgm(decoded, req.opts);
        });
      }
    },
    playBgm(id: string, opts?: PlayBgmOptions): void {
      const audioCtx = ensureAudioGraph();
      if (!audioCtx) {
        pendingBgm = { id, opts };
        return;
      }
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume();
      }

      const cached = decodedBuffers.get(id);
      if (cached) {
        startDecodedBgm(cached, opts);
        return;
      }

      if (!rawBuffers.has(id)) {
        pendingBgm = { id, opts };
        return;
      }

      void decodeIfNeeded(id).then((decoded) => {
        if (decoded) startDecodedBgm(decoded, opts);
      });
    },
    setBgmVolume(volume: number, fadeMs = 180): void {
      bgmVolume = Math.max(0, Math.min(1, volume));
      if (ctx && bgmGain) {
        const now = ctx.currentTime;
        const current = bgmGain.gain.value;
        const fadeSec = Math.max(0.02, fadeMs / 1000);
        bgmGain.gain.cancelScheduledValues(now);
        bgmGain.gain.setValueAtTime(current, now);
        bgmGain.gain.linearRampToValueAtTime(bgmVolume, now + fadeSec);
      }
    },
    isMuted(): boolean {
      return muted;
    },
    toggleMute(): boolean {
      muted = !muted;
      try {
        window.localStorage.setItem(muteStorageKey, muted ? '1' : '0');
      } catch {
        // Ignore storage write errors.
      }
      if (ctx && masterGain) {
        masterGain.gain.setValueAtTime(muted ? 0 : 1, ctx.currentTime);
      }
      return muted;
    },
    dispose(): void {
      stopBgm();
      if (ctx) {
        void ctx.close();
        ctx = null;
        masterGain = null;
        bgmGain = null;
        sfxGain = null;
      }
    },
  };
}
