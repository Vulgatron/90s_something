(() => {
  // ../opt/pillowfort/web-kit/platform.ts
  var HOST_STORAGE_TIMEOUT_MS = 2e3;
  var timedOutStorages = /* @__PURE__ */ new WeakSet();
  function getPillowfort() {
    return globalThis.pillowfort;
  }
  function callHostStorage(storage, fn) {
    if (timedOutStorages.has(storage)) {
      return Promise.reject(new Error("Host storage timed out"));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        timedOutStorages.add(storage);
        console.warn(
          "[web-kit] host storage timed out; falling back to localStorage for this session."
        );
        reject(new Error("Host storage timed out"));
      }, HOST_STORAGE_TIMEOUT_MS);
      Promise.resolve().then(fn).then(
        (value) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve(value);
          }
        },
        (err) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(err);
          }
        }
      );
    });
  }
  function readLocalStorage(key, defaultValue) {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      if (raw === null || raw === void 0) return defaultValue;
      return JSON.parse(raw);
    } catch {
      return defaultValue;
    }
  }
  function writeLocalStorage(key, value) {
    try {
      if (value === void 0) {
        globalThis.localStorage?.removeItem(key);
        return;
      }
      const serialized = JSON.stringify(value);
      if (serialized !== void 0) {
        globalThis.localStorage?.setItem(key, serialized);
      }
    } catch {
    }
  }
  async function loadState(key, defaultValue) {
    const storage = getPillowfort()?.storage;
    if (storage?.get) {
      try {
        const value = await callHostStorage(
          storage,
          () => storage.get(key, defaultValue)
        );
        return value === null || value === void 0 ? defaultValue : value;
      } catch {
      }
    }
    return readLocalStorage(key, defaultValue);
  }
  async function saveState(key, value) {
    const storage = getPillowfort()?.storage;
    if (storage?.set) {
      try {
        return await callHostStorage(storage, () => storage.set(key, value));
      } catch {
      }
    }
    writeLocalStorage(key, value);
    return value;
  }

  // ../opt/pillowfort/web-kit/audio.ts
  function clamp01(v) {
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  }
  async function readSavedMute(key) {
    const val = await loadState(key, null);
    return typeof val === "boolean" ? val : null;
  }
  function writeSavedMute(key, muted) {
    void saveState(key, muted);
  }
  function createAudio(options = {}) {
    let bgmVolume = clamp01(options.bgmVolume ?? 0.5);
    let sfxVolume = clamp01(options.sfxVolume ?? 0.8);
    let muted = Boolean(options.muted ?? false);
    const muteStorageKey = options.muteStorageKey;
    const defaultSfxMinGapMs = Math.max(0, options.defaultSfxMinGapMs ?? 40);
    const now = options.now ?? (() => performance.now());
    let ctx = null;
    let masterGain = null;
    let bgmGain = null;
    let sfxGain = null;
    let disposed = false;
    let muteExplicitlySet = false;
    const rawBytes = /* @__PURE__ */ new Map();
    const decoded = /* @__PURE__ */ new Map();
    const pendingLoads = /* @__PURE__ */ new Map();
    const registeredKeys = /* @__PURE__ */ new Set();
    const pendingDecodes = /* @__PURE__ */ new Map();
    const lastSfxAt = /* @__PURE__ */ new Map();
    let currentBgm = null;
    let pendingBgm = null;
    let loadingBgmKey = null;
    let bgmGeneration = 0;
    if (muteStorageKey) {
      void readSavedMute(muteStorageKey).then((saved) => {
        if (!disposed && !muteExplicitlySet && saved !== null) {
          muted = saved;
          syncGains();
        }
      });
    }
    function syncGains() {
      if (masterGain) masterGain.gain.value = muted ? 0 : 1;
      if (bgmGain) bgmGain.gain.value = bgmVolume;
      if (sfxGain) sfxGain.gain.value = sfxVolume;
    }
    function ensureContext() {
      if (disposed) return null;
      if (ctx) return ctx;
      const ctor = options.createContext ?? (() => {
        const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!AudioCtx) throw new Error("AudioContext unavailable");
        return new AudioCtx();
      });
      try {
        ctx = ctor();
        masterGain = ctx.createGain();
        bgmGain = ctx.createGain();
        sfxGain = ctx.createGain();
        bgmGain.connect(masterGain);
        sfxGain.connect(masterGain);
        masterGain.connect(ctx.destination);
        syncGains();
        return ctx;
      } catch {
        ctx = null;
        return null;
      }
    }
    async function fetchBytes(url) {
      try {
        const res = await fetch(String(url));
        if (!res.ok) return null;
        return await res.arrayBuffer();
      } catch {
        return null;
      }
    }
    async function resolveBuffer(keyOrUrl) {
      if (disposed) return null;
      const cached = decoded.get(keyOrUrl);
      if (cached) return cached;
      const inflight = pendingDecodes.get(keyOrUrl);
      if (inflight) return inflight;
      const task = (async () => {
        try {
          const pendingLoad = pendingLoads.get(keyOrUrl);
          if (pendingLoad) {
            await pendingLoad;
            if (disposed) return null;
            const afterLoad = decoded.get(keyOrUrl);
            if (afterLoad) return afterLoad;
          }
          const audioCtx = ensureContext();
          if (!audioCtx) return null;
          let bytes = rawBytes.get(keyOrUrl);
          if (!bytes) {
            if (registeredKeys.has(keyOrUrl)) return null;
            const fetched = await fetchBytes(keyOrUrl);
            if (!fetched || disposed) return null;
            bytes = fetched;
          }
          const buf = await audioCtx.decodeAudioData(bytes.slice(0));
          if (disposed) return null;
          rawBytes.delete(keyOrUrl);
          decoded.set(keyOrUrl, buf);
          return buf;
        } catch {
          rawBytes.delete(keyOrUrl);
          return null;
        } finally {
          pendingDecodes.delete(keyOrUrl);
        }
      })();
      pendingDecodes.set(keyOrUrl, task);
      return task;
    }
    function stopBgm(fadeMs = 0) {
      bgmGeneration++;
      pendingBgm = null;
      loadingBgmKey = null;
      if (!currentBgm) return;
      const active = currentBgm;
      currentBgm = null;
      try {
        if (fadeMs > 0 && ctx && active.gain.gain.linearRampToValueAtTime) {
          const t = ctx.currentTime;
          active.gain.gain.cancelScheduledValues?.(t);
          active.gain.gain.setValueAtTime?.(active.gain.gain.value, t);
          active.gain.gain.linearRampToValueAtTime(0, t + fadeMs / 1e3);
          active.source.stop(t + fadeMs / 1e3);
        } else {
          active.source.stop();
        }
      } catch {
      }
    }
    function startBgmNow(key, opts, gen) {
      loadingBgmKey = key;
      void resolveBuffer(key).then((buffer) => {
        if (gen === bgmGeneration && loadingBgmKey === key) {
          loadingBgmKey = null;
        }
        if (disposed || gen !== bgmGeneration || !buffer || !ctx || !bgmGain) {
          return;
        }
        if (ctx.state === "suspended") {
          pendingBgm = { key, opts };
          return;
        }
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        const targetVol = clamp01(opts.volume ?? 1);
        source.buffer = buffer;
        source.loop = opts.loop ?? true;
        source.connect(gain);
        gain.connect(bgmGain);
        const fadeMs = Math.max(0, opts.fadeMs ?? 0);
        if (fadeMs > 0 && gain.gain.linearRampToValueAtTime) {
          const t = ctx.currentTime;
          gain.gain.setValueAtTime?.(0, t);
          gain.gain.linearRampToValueAtTime(targetVol, t + fadeMs / 1e3);
        } else {
          gain.gain.value = targetVol;
        }
        source.onended = () => {
          if (currentBgm?.source === source) {
            currentBgm = null;
          }
        };
        source.start();
        currentBgm = { key, source, gain };
      });
    }
    function playBgm(keyOrUrl, opts = {}) {
      if (disposed) return;
      if (currentBgm?.key === keyOrUrl || loadingBgmKey === keyOrUrl) return;
      stopBgm(opts.fadeMs ?? 0);
      const gen = ++bgmGeneration;
      const audioCtx = ensureContext();
      if (!audioCtx || audioCtx.state === "suspended") {
        pendingBgm = { key: keyOrUrl, opts };
        return;
      }
      startBgmNow(keyOrUrl, opts, gen);
    }
    async function unlock() {
      if (disposed) return;
      const audioCtx = ensureContext();
      if (!audioCtx) return;
      if (audioCtx.state === "suspended") {
        try {
          await audioCtx.resume();
        } catch {
          return;
        }
      }
      if (audioCtx.state === "running") {
        abort.abort();
        if (pendingBgm && !disposed) {
          const { key, opts } = pendingBgm;
          pendingBgm = null;
          startBgmNow(key, opts, bgmGeneration);
        }
      }
    }
    const abort = new AbortController();
    const win = globalThis.window;
    if (win?.addEventListener) {
      const onGesture = () => {
        void unlock();
      };
      win.addEventListener("pointerdown", onGesture, { signal: abort.signal });
      win.addEventListener("keydown", onGesture, { signal: abort.signal });
    }
    return {
      get context() {
        return ctx;
      },
      get bgmGain() {
        return bgmGain;
      },
      get sfxGain() {
        return sfxGain;
      },
      unlock,
      async load(tracks) {
        if (disposed) return { loaded: [], failed: Object.keys(tracks) };
        const loaded = [];
        const failed = [];
        await Promise.all(
          Object.entries(tracks).map(([key, url]) => {
            registeredKeys.add(key);
            const task = (async () => {
              const bytes = await fetchBytes(url);
              if (!bytes || disposed) {
                failed.push(key);
                return;
              }
              if (ctx) {
                try {
                  const buf = await ctx.decodeAudioData(bytes.slice(0));
                  if (disposed) {
                    failed.push(key);
                    return;
                  }
                  decoded.set(key, buf);
                  loaded.push(key);
                  return;
                } catch {
                  failed.push(key);
                  return;
                }
              }
              rawBytes.set(key, bytes);
              loaded.push(key);
            })();
            const tracked = task.finally(() => {
              if (pendingLoads.get(key) === tracked) {
                pendingLoads.delete(key);
              }
            });
            pendingLoads.set(key, tracked);
            return tracked;
          })
        );
        return { loaded, failed };
      },
      playBgm,
      stopBgm,
      playSfx(keyOrUrl, opts = {}) {
        if (disposed || muted) return;
        const audioCtx = ensureContext();
        if (!audioCtx || audioCtx.state === "suspended" || !sfxGain) return;
        const minGap = opts.minGapMs ?? defaultSfxMinGapMs;
        const t = now();
        const prev = lastSfxAt.get(keyOrUrl);
        if (minGap > 0 && prev !== void 0 && t - prev < minGap) return;
        lastSfxAt.set(keyOrUrl, t);
        void resolveBuffer(keyOrUrl).then((buffer) => {
          if (disposed || muted || !buffer || !ctx || !sfxGain) return;
          const source = ctx.createBufferSource();
          const gain = ctx.createGain();
          source.buffer = buffer;
          const baseRate = opts.rate ?? 1;
          const jitter = opts.jitter ?? 0;
          if (source.playbackRate) {
            source.playbackRate.value = jitter > 0 ? Math.max(0.25, baseRate + (Math.random() * 2 - 1) * jitter) : baseRate;
          }
          gain.gain.value = clamp01(opts.volume ?? 1);
          source.connect(gain);
          gain.connect(sfxGain);
          source.start();
        });
      },
      setMuted(next) {
        muteExplicitlySet = true;
        muted = Boolean(next);
        syncGains();
        if (muteStorageKey) writeSavedMute(muteStorageKey, muted);
      },
      toggleMute() {
        muteExplicitlySet = true;
        muted = !muted;
        syncGains();
        if (muteStorageKey) writeSavedMute(muteStorageKey, muted);
        return muted;
      },
      isMuted: () => muted,
      setBgmVolume(volume) {
        bgmVolume = clamp01(volume);
        syncGains();
      },
      setSfxVolume(volume) {
        sfxVolume = clamp01(volume);
        syncGains();
      },
      dispose() {
        disposed = true;
        stopBgm();
        abort.abort();
        const toClose = ctx;
        ctx = null;
        masterGain = null;
        bgmGain = null;
        sfxGain = null;
        void toClose?.close?.().catch(() => {
        });
      }
    };
  }

  // src/audioEngine.ts
  var RetroAudioEngine = class {
    audio;
    bgmLoaded = false;
    bgmStarted = false;
    bgmVolumeBase = 0.36;
    activeClip = null;
    noiseBuffer = null;
    clipEnergyPhase = 0;
    constructor() {
      this.audio = createAudio({
        bgmVolume: this.bgmVolumeBase,
        sfxVolume: 0.78,
        muteStorageKey: "nineties_something_muted",
        defaultSfxMinGapMs: 30
      });
    }
    async preload() {
      const res = await this.audio.load({
        bgm: "assets/audio/bgm_90s.mp3"
      });
      this.bgmLoaded = res.loaded.includes("bgm");
    }
    unlockAndStartBgm() {
      this.audio.unlock();
      if (this.bgmLoaded && !this.bgmStarted) {
        this.bgmStarted = true;
        this.audio.playBgm("bgm", { loop: true, volume: this.bgmVolumeBase, fadeMs: 350 });
      }
    }
    isMuted() {
      return this.audio.isMuted();
    }
    toggleMute() {
      this.audio.unlock();
      const muted = this.audio.toggleMute();
      if (!muted && this.bgmLoaded && !this.bgmStarted) {
        this.bgmStarted = true;
        this.audio.playBgm("bgm", { loop: true, volume: this.bgmVolumeBase, fadeMs: 250 });
      }
      return muted;
    }
    isClipPlaying() {
      if (!this.activeClip || !this.audio.context) return false;
      return this.audio.context.currentTime < this.activeClip.startTime + this.activeClip.duration;
    }
    getClipProgress() {
      if (!this.activeClip || !this.audio.context) return 0;
      const elapsed = this.audio.context.currentTime - this.activeClip.startTime;
      return Math.max(0, Math.min(1, elapsed / this.activeClip.duration));
    }
    getVisualizerBars(barCount, timeSec) {
      const bars = [];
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
    stopActiveClip() {
      if (!this.activeClip) return;
      for (const timer of this.activeClip.timers) {
        window.clearTimeout(timer);
      }
      for (const node of this.activeClip.nodes) {
        try {
          if ("stop" in node && typeof node.stop === "function") {
            node.stop();
          }
          node.disconnect();
        } catch {
        }
      }
      this.activeClip = null;
      this.restoreBgmVolume();
    }
    duckBgmVolume() {
      this.audio.setBgmVolume(0.08);
    }
    restoreBgmVolume() {
      this.audio.setBgmVolume(this.bgmVolumeBase);
    }
    ensureContext() {
      this.audio.unlock();
      const ctx = this.audio.context;
      const out = this.audio.sfxGain;
      if (!ctx || !out) return null;
      if (ctx.state === "suspended") {
        void ctx.resume();
      }
      return { ctx, out };
    }
    getNoiseBuffer(ctx) {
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
    playClick() {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.055);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(1e-3, now + 0.07);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.075);
    }
    playTick(urgent) {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = urgent ? "square" : "triangle";
      osc.frequency.setValueAtTime(urgent ? 980 : 660, now);
      gain.gain.setValueAtTime(urgent ? 0.14 : 0.07, now);
      gain.gain.exponentialRampToValueAtTime(1e-3, now + 0.06);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.065);
    }
    playCorrect(multiplier) {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const pitchBoost = 1 + (Math.min(multiplier, 4) - 1) * 0.09;
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        const t = now + idx * 0.065;
        const osc = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc2.type = "square";
        osc.frequency.setValueAtTime(freq * pitchBoost, t);
        osc2.frequency.setValueAtTime(freq * pitchBoost * 1.006, t);
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(2800, t);
        gain.gain.setValueAtTime(1e-3, t);
        gain.gain.linearRampToValueAtTime(0.16, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(1e-3, t + 0.22);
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
    playWrong() {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const freqs = [155, 146];
      freqs.forEach((f) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.linearRampToValueAtTime(f * 0.72, now + 0.38);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(1e-3, now + 0.42);
        osc.connect(gain);
        gain.connect(out);
        osc.start(now);
        osc.stop(now + 0.44);
      });
      const noise = ctx.createBufferSource();
      noise.buffer = this.getNoiseBuffer(ctx);
      const bandpass = ctx.createBiquadFilter();
      bandpass.type = "bandpass";
      bandpass.frequency.setValueAtTime(1800, now);
      bandpass.Q.setValueAtTime(0.9, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.22, now);
      nGain.gain.exponentialRampToValueAtTime(1e-3, now + 0.32);
      noise.connect(bandpass);
      bandpass.connect(nGain);
      nGain.connect(out);
      noise.start(now);
      noise.stop(now + 0.34);
    }
    playVictory(newHighScore) {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const seq = newHighScore ? [523.25, 659.25, 783.99, 1046.5, 987.77, 1046.5, 1318.5] : [440, 554.37, 659.25, 880];
      seq.forEach((freq, idx) => {
        const t = now + idx * 0.095;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx % 2 === 0 ? "square" : "sawtooth";
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.14, t);
        gain.gain.exponentialRampToValueAtTime(1e-3, t + 0.28);
        osc.connect(gain);
        gain.connect(out);
        osc.start(t);
        osc.stop(t + 0.3);
      });
    }
    playLightningStart() {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const sweep = ctx.createOscillator();
      const sGain = ctx.createGain();
      sweep.type = "sawtooth";
      sweep.frequency.setValueAtTime(220, now);
      sweep.frequency.exponentialRampToValueAtTime(1180, now + 0.28);
      sGain.gain.setValueAtTime(0.14, now);
      sGain.gain.exponentialRampToValueAtTime(1e-3, now + 0.32);
      sweep.connect(sGain);
      sGain.connect(out);
      sweep.start(now);
      sweep.stop(now + 0.34);
      const notes = [659.25, 880, 1318.5];
      notes.forEach((freq, i) => {
        const t = now + 0.14 + i * 0.07;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.15, t);
        gain.gain.exponentialRampToValueAtTime(1e-3, t + 0.16);
        osc.connect(gain);
        gain.connect(out);
        osc.start(t);
        osc.stop(t + 0.18);
      });
    }
    playLightningHit(hitCount) {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const base = 587.33 * (1 + (Math.max(1, hitCount) - 1) * 0.22);
      [base, base * 1.5].forEach((freq, idx) => {
        const t = now + idx * 0.045;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.16, t);
        gain.gain.exponentialRampToValueAtTime(1e-3, t + 0.095);
        osc.connect(gain);
        gain.connect(out);
        osc.start(t);
        osc.stop(t + 0.11);
      });
    }
    playLightningMiss() {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.linearRampToValueAtTime(125, now + 0.14);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(1e-3, now + 0.16);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + 0.18);
    }
    playLightningWin() {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const seq = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093];
      seq.forEach((freq, idx) => {
        const t = now + idx * 0.07;
        const osc = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc2.type = "square";
        osc.frequency.setValueAtTime(freq, t);
        osc2.frequency.setValueAtTime(freq * 1.005, t);
        const isLast = idx === seq.length - 1;
        const dur = isLast ? 0.55 : 0.22;
        gain.gain.setValueAtTime(1e-3, t);
        gain.gain.linearRampToValueAtTime(0.16, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(1e-3, t + dur);
        osc.connect(gain);
        osc2.connect(gain);
        gain.connect(out);
        osc.start(t);
        osc2.start(t);
        osc.stop(t + dur + 0.02);
        osc2.stop(t + dur + 0.02);
      });
    }
    playLightningTimeout() {
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime;
      const notes = [440, 349.23, 261.63, 196];
      notes.forEach((freq, idx) => {
        const t = now + idx * 0.085;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.15, t);
        gain.gain.exponentialRampToValueAtTime(1e-3, t + 0.16);
        osc.connect(gain);
        gain.connect(out);
        osc.start(t);
        osc.stop(t + 0.18);
      });
    }
    /**
     * Plays one of the 6 original 1990s-inspired synthesized audio clips.
     */
    playAudioChallenge(clipId) {
      this.stopActiveClip();
      const env = this.ensureContext();
      if (!env) return;
      const { ctx, out } = env;
      const now = ctx.currentTime + 0.03;
      const nodes = [];
      const timers = [];
      this.duckBgmVolume();
      const scheduleNote = (type, freq, startOffset, dur, vol, freqEnd, cutoff = 3600) => {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        if (freqEnd !== void 0) {
          osc.frequency.exponentialRampToValueAtTime(freqEnd, now + startOffset + dur);
        }
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(cutoff, now + startOffset);
        gain.gain.setValueAtTime(1e-3, now + startOffset);
        gain.gain.linearRampToValueAtTime(vol, now + startOffset + Math.min(0.015, dur * 0.2));
        gain.gain.exponentialRampToValueAtTime(1e-3, now + startOffset + dur);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(out);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + dur + 0.02);
        nodes.push(osc, filter, gain);
      };
      const scheduleNoiseHit = (startOffset, dur, freq, vol) => {
        const src = ctx.createBufferSource();
        src.buffer = this.getNoiseBuffer(ctx);
        const filt = ctx.createBiquadFilter();
        filt.type = "bandpass";
        filt.frequency.setValueAtTime(freq, now + startOffset);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(vol, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(1e-3, now + startOffset + dur);
        src.connect(filt);
        filt.connect(gain);
        gain.connect(out);
        src.start(now + startOffset);
        src.stop(now + startOffset + dur + 0.02);
        nodes.push(src, filt, gain);
      };
      let duration = 3.6;
      switch (clipId) {
        case "sitcom_slap_bass": {
          duration = 3.5;
          const bass = [
            [0, 110, 0.16],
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
            [2.95, 220, 0.35]
          ];
          bass.forEach(([t, f, d]) => {
            scheduleNote("sawtooth", f, t, d, 0.24, void 0, 1600);
            scheduleNote("square", f * 2, t, d * 0.45, 0.1, void 0, 2600);
          });
          [0.95, 2.05, 2.95].forEach((t) => {
            [440, 554.37, 659.25].forEach((f) => scheduleNote("sawtooth", f, t, 0.28, 0.08, void 0, 2400));
          });
          [0.45, 1.35, 2.25, 3.1].forEach((t) => scheduleNoiseHit(t, 0.1, 2400, 0.16));
          break;
        }
        case "platformer_16bit": {
          duration = 3.4;
          const step = 0.16;
          const melody = [
            523.25,
            659.25,
            783.99,
            1046.5,
            987.77,
            783.99,
            659.25,
            587.33,
            659.25,
            783.99,
            880,
            1046.5,
            1174.66,
            1046.5,
            783.99,
            659.25,
            783.99,
            880,
            987.77,
            1046.5
          ];
          melody.forEach((f, i) => {
            scheduleNote("square", f, i * step, step * 0.85, 0.15, void 0, 4200);
            if (i % 2 === 0) {
              scheduleNote("triangle", f * 0.25, i * step, step * 1.6, 0.22, void 0, 1400);
            }
            if (i % 4 === 2) {
              scheduleNoiseHit(i * step, 0.07, 4500, 0.11);
            }
          });
          break;
        }
        case "paranormal_mystery": {
          duration = 3.8;
          [220, 261.63, 329.63].forEach((f) => {
            scheduleNote("triangle", f, 0, 3.6, 0.09, void 0, 900);
          });
          const whistle = [
            [0.15, 659.25, 0.45],
            [0.65, 987.77, 0.45],
            [1.15, 880, 0.45],
            [1.65, 987.77, 0.45],
            [2.15, 1318.5, 0.55],
            [2.75, 987.77, 0.85]
          ];
          whistle.forEach(([t, f, d]) => {
            scheduleNote("sine", f, t, d, 0.22, f * 1.008, 4800);
            scheduleNote("sine", f, t + 0.18, d * 0.7, 0.08, void 0, 2400);
          });
          break;
        }
        case "dialup_handshake": {
          duration = 3.6;
          scheduleNote("sine", 350, 0, 0.45, 0.14);
          scheduleNote("sine", 440, 0, 0.45, 0.14);
          const dtmf = [
            [0.52, 697, 1209],
            [0.68, 770, 1336],
            [0.84, 852, 1477],
            [1, 697, 1336]
          ];
          dtmf.forEach(([t, f1, f2]) => {
            scheduleNote("sine", f1, t, 0.11, 0.13);
            scheduleNote("sine", f2, t, 0.11, 0.13);
          });
          scheduleNote("sine", 2100, 1.25, 0.45, 0.14);
          scheduleNote("square", 980, 1.75, 0.28, 0.12, 1850, 3800);
          scheduleNote("square", 1650, 2.05, 0.25, 0.12, 1100, 3800);
          scheduleNoiseHit(2.35, 0.45, 1900, 0.22);
          scheduleNote("sawtooth", 1240, 2.38, 0.35, 0.1, 1480, 3200);
          scheduleNoiseHit(2.85, 0.65, 2700, 0.24);
          break;
        }
        case "saturday_cartoon": {
          duration = 3.5;
          const riff = [
            [0, 293.66, 0.18],
            [0.2, 293.66, 0.16],
            [0.38, 349.23, 0.2],
            [0.6, 392, 0.22],
            [0.86, 440, 0.32],
            [1.24, 392, 0.18],
            [1.46, 349.23, 0.18],
            [1.68, 440, 0.22],
            [1.94, 523.25, 0.28],
            [2.28, 587.33, 0.45],
            [2.8, 523.25, 0.2],
            [3.02, 587.33, 0.42]
          ];
          riff.forEach(([t, f, d]) => {
            scheduleNote("sawtooth", f, t, d, 0.18, void 0, 3200);
            scheduleNote("sawtooth", f * 1.498, t, d, 0.11, void 0, 2600);
            scheduleNote("square", f * 0.5, t, d, 0.12, void 0, 1200);
          });
          for (let k = 0; k < 8; k++) {
            scheduleNote("sine", 130, k * 0.42, 0.14, 0.26, 42, 600);
            if (k % 2 === 1) scheduleNoiseHit(k * 0.42, 0.12, 2200, 0.18);
          }
          break;
        }
        case "arcade_eurodance": {
          duration = 3.5;
          const beat = 0.43;
          for (let b = 0; b < 8; b++) {
            const bt = b * beat;
            scheduleNote("sine", 150, bt, 0.16, 0.28, 44, 500);
            scheduleNoiseHit(bt + beat * 0.5, 0.06, 6500, 0.13);
            const root = b < 4 ? 130.81 : b < 6 ? 146.83 : 164.81;
            scheduleNote("sawtooth", root, bt, beat * 0.42, 0.16, void 0, 1400);
            scheduleNote("sawtooth", root * 2, bt + beat * 0.5, beat * 0.42, 0.16, void 0, 1800);
          }
          const hook = [
            [0, 523.25, 0.2],
            [0.22, 659.25, 0.2],
            [0.44, 783.99, 0.35],
            [0.86, 659.25, 0.2],
            [1.08, 783.99, 0.2],
            [1.3, 1046.5, 0.4],
            [1.72, 880, 0.22],
            [1.96, 783.99, 0.22],
            [2.2, 659.25, 0.35],
            [2.6, 783.99, 0.22],
            [2.84, 987.77, 0.22],
            [3.08, 1046.5, 0.38]
          ];
          hook.forEach(([t, f, d]) => {
            scheduleNote("sawtooth", f, t, d, 0.14, void 0, 4500);
            scheduleNote("square", f * 1.005, t, d, 0.08, void 0, 4500);
          });
          break;
        }
      }
      const restoreTimer = window.setTimeout(() => {
        if (this.activeClip && this.activeClip.id === clipId) {
          this.activeClip = null;
          this.restoreBgmVolume();
        }
      }, Math.ceil(duration * 1e3) + 120);
      timers.push(restoreTimer);
      this.activeClip = {
        id: clipId,
        startTime: now,
        duration,
        nodes,
        timers
      };
    }
    dispose() {
      this.stopActiveClip();
      this.audio.dispose();
    }
  };

  // src/canvasFx.ts
  var NEON_COLORS = ["#ff2a85", "#00f0ff", "#b8ff00", "#ffe600", "#c44dff"];
  var ArcadeCanvasFx = class {
    canvas;
    ctx;
    backdropImg;
    backdropReady = false;
    hostImg;
    hostReady = false;
    width = 1280;
    height = 720;
    dpr = 1;
    time = 0;
    confetti = [];
    sparks = [];
    glitchTimer = 0;
    flashTimer = 0;
    flashColor = "#00f0ff";
    hostCanvas = null;
    hostCtx = null;
    hostMood = "cool";
    hostBounce = 0;
    constructor(canvas, hostCanvas) {
      this.canvas = canvas;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Unable to acquire 2D canvas context");
      this.ctx = ctx;
      this.hostCanvas = hostCanvas;
      this.hostCtx = hostCanvas ? hostCanvas.getContext("2d") : null;
      this.backdropImg = new Image();
      this.backdropImg.onload = () => {
        this.backdropReady = true;
      };
      this.backdropImg.src = "assets/backgrounds/arcade_backdrop.png";
      this.hostImg = new Image();
      this.hostImg.onload = () => {
        this.hostReady = true;
        this.renderHostSprite();
      };
      this.hostImg.src = "assets/sprites/tv_host_sheet_4x1.png";
      this.resize();
      this.initSparks();
    }
    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.max(320, window.innerWidth);
      this.height = Math.max(240, window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
    initSparks() {
      this.sparks = [];
      for (let i = 0; i < 28; i++) {
        this.sparks.push({
          x: Math.random() * this.width,
          y: Math.random() * this.height,
          size: 3 + Math.floor(Math.random() * 4),
          speedY: 12 + Math.random() * 24,
          color: NEON_COLORS[i % NEON_COLORS.length],
          phase: Math.random() * Math.PI * 2
        });
      }
    }
    setHostMood(mood) {
      this.hostMood = mood;
      this.hostBounce = 1;
      this.renderHostSprite();
    }
    triggerConfetti(intensity = 1) {
      const count = Math.min(110, Math.floor(55 * intensity));
      const origins = [
        { x: this.width * 0.25, y: this.height * 0.45 },
        { x: this.width * 0.75, y: this.height * 0.45 },
        { x: this.width * 0.5, y: this.height * 0.35 }
      ];
      for (let i = 0; i < count; i++) {
        const origin = origins[i % origins.length];
        const angle = -Math.PI * 0.5 + (Math.random() - 0.5) * Math.PI * 1.35;
        const speed = 220 + Math.random() * 440;
        this.confetti.push({
          x: origin.x + (Math.random() - 0.5) * 80,
          y: origin.y + (Math.random() - 0.5) * 40,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 120,
          w: 7 + Math.random() * 8,
          h: 5 + Math.random() * 6,
          color: NEON_COLORS[Math.floor(Math.random() * NEON_COLORS.length)],
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 14,
          life: 0,
          maxLife: 1.3 + Math.random() * 0.9,
          flashPhase: Math.random() * Math.PI * 2
        });
      }
      this.flashColor = "#b8ff00";
      this.flashTimer = 0.22;
    }
    triggerGlitch() {
      this.glitchTimer = 0.48;
      this.flashColor = "#ff2a85";
      this.flashTimer = 0.24;
    }
    triggerFlash(color, duration = 0.22) {
      this.flashColor = color;
      this.flashTimer = Math.max(this.flashTimer, duration);
    }
    step(dt) {
      const clamped = Math.min(0.1, Math.max(0, dt));
      this.time += clamped;
      if (this.glitchTimer > 0) this.glitchTimer = Math.max(0, this.glitchTimer - clamped);
      if (this.flashTimer > 0) this.flashTimer = Math.max(0, this.flashTimer - clamped);
      if (this.hostBounce > 0) this.hostBounce = Math.max(0, this.hostBounce - clamped * 3.2);
      for (const s of this.sparks) {
        s.y -= s.speedY * clamped;
        if (s.y < -12) {
          s.y = this.height + 12;
          s.x = Math.random() * this.width;
        }
      }
      for (let i = this.confetti.length - 1; i >= 0; i--) {
        const p = this.confetti[i];
        p.life += clamped;
        if (p.life >= p.maxLife) {
          this.confetti.splice(i, 1);
          continue;
        }
        p.vy += 680 * clamped;
        p.vx *= 0.985;
        p.x += p.vx * clamped;
        p.y += p.vy * clamped;
        p.rot += p.vrot * clamped;
      }
      this.render();
      this.renderHostSprite();
    }
    renderHostSprite() {
      if (!this.hostCanvas || !this.hostCtx) return;
      const ctx = this.hostCtx;
      const w = this.hostCanvas.width;
      const h = this.hostCanvas.height;
      ctx.clearRect(0, 0, w, h);
      if (!this.hostReady) return;
      const frameIndex = this.hostMood === "happy" ? 1 : this.hostMood === "shocked" ? 2 : 0;
      const sx = frameIndex * 512;
      const bob = Math.sin(this.time * 4.2) * 3;
      const jump = Math.sin(this.hostBounce * Math.PI) * -9;
      const shakeX = this.hostMood === "shocked" && this.hostBounce > 0 ? Math.sin(this.time * 55) * 5 : 0;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.hostImg, sx + 96, 240, 320, 272, 4 + shakeX, 6 + bob + jump, w - 8, h - 10);
      ctx.restore();
    }
    render() {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      ctx.fillStyle = "#090314";
      ctx.fillRect(0, 0, w, h);
      if (this.backdropReady) {
        const imgRatio = this.backdropImg.width / this.backdropImg.height;
        const viewRatio = w / h;
        let dw = w;
        let dh = h;
        let dx = 0;
        let dy = 0;
        if (viewRatio > imgRatio) {
          dh = w / imgRatio;
          dy = (h - dh) * 0.5;
        } else {
          dw = h * imgRatio;
          dx = (w - dw) * 0.5;
        }
        ctx.save();
        ctx.globalAlpha = 0.86;
        ctx.drawImage(this.backdropImg, dx, dy, dw, dh);
        ctx.restore();
      }
      for (const s of this.sparks) {
        const twinkle = 0.35 + 0.55 * Math.abs(Math.sin(this.time * 2.8 + s.phase));
        ctx.fillStyle = s.color;
        ctx.globalAlpha = twinkle * 0.65;
        ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
      }
      ctx.globalAlpha = 1;
      if (this.flashTimer > 0) {
        ctx.save();
        ctx.fillStyle = this.flashColor;
        ctx.globalAlpha = this.flashTimer / 0.24 * 0.16;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      for (const p of this.confetti) {
        const alpha = Math.max(0, 1 - p.life / p.maxLife);
        const strobe = Math.sin(this.time * 28 + p.flashPhase) > 0 ? 1 : 0.45;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = alpha * strobe;
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.fillStyle = "#ffffff";
        ctx.globalAlpha = alpha * strobe * 0.4;
        ctx.fillRect(-p.w * 0.25, -p.h * 0.25, p.w * 0.5, p.h * 0.5);
        ctx.restore();
      }
      if (this.glitchTimer > 0) {
        const strength = this.glitchTimer / 0.48;
        ctx.save();
        const slices = 14;
        for (let i = 0; i < slices; i++) {
          const sy = Math.random() * h;
          const sh = 3 + Math.random() * 14;
          ctx.fillStyle = i % 3 === 0 ? "#ff2a85" : i % 3 === 1 ? "#00f0ff" : "#ffffff";
          ctx.globalAlpha = (0.12 + Math.random() * 0.28) * strength;
          ctx.fillRect(0, sy, w, sh);
        }
        ctx.fillStyle = "#ffffff";
        for (let i = 0; i < 90; i++) {
          ctx.globalAlpha = Math.random() * 0.55 * strength;
          ctx.fillRect(Math.random() * w, Math.random() * h, 4, 3);
        }
        ctx.restore();
      }
    }
  };

  // src/hostAnimator.ts
  var SHEET_PATH = "assets/sprites/gameshow_host_sheet_4x4.png";
  var CELL_SIZE = 512;
  var CROP_X = 120;
  var CROP_Y = 236;
  var CROP_SIZE = 272;
  var SPARKLE_COLORS = ["#b8ff00", "#ffe600", "#00f0ff", "#ff2a85", "#ffffff"];
  var IDLE_SEQ = [0, 1, 2, 1, 0, 3, 2, 3];
  var CELEBRATE_SEQ = [0, 1, 2, 1, 2, 3, 2, 1];
  var WINCE_SEQ = [0, 1, 2, 2, 3, 3, 2, 3];
  var GameShowHostAnimator = class {
    canvas;
    ctx;
    img;
    imgReady = false;
    state = "idle";
    stateTime = 0;
    totalTime = 0;
    currentFrame = 0;
    impactPulse = 0;
    sparkles = [];
    sparkleSpawnAccum = 0;
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext("2d") : null;
      this.img = new Image();
      this.img.onload = () => {
        this.imgReady = true;
        this.render();
      };
      this.img.src = SHEET_PATH;
    }
    getState() {
      return this.state;
    }
    getCurrentFrame() {
      return this.currentFrame;
    }
    isLoaded() {
      return this.imgReady;
    }
    setState(next) {
      this.state = next;
      this.stateTime = 0;
      this.impactPulse = 1;
      this.sparkleSpawnAccum = 0;
      if (next === "celebrate") {
        this.spawnSparkleBurst(10);
      } else if (next === "idle") {
        this.sparkles = [];
      }
      this.updateFrameIndex();
      this.render();
    }
    spawnSparkleBurst(count) {
      if (!this.canvas) return;
      const w = this.canvas.width;
      const h = this.canvas.height;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 22 + Math.random() * 48;
        this.sparkles.push({
          x: w * (0.2 + Math.random() * 0.6),
          y: h * (0.18 + Math.random() * 0.55),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 18,
          size: 3 + Math.floor(Math.random() * 4),
          color: SPARKLE_COLORS[i % SPARKLE_COLORS.length],
          life: 0,
          maxLife: 0.55 + Math.random() * 0.45
        });
      }
    }
    updateFrameIndex() {
      if (this.state === "celebrate") {
        const idx = Math.floor(this.stateTime * 7.5) % CELEBRATE_SEQ.length;
        this.currentFrame = 4 + CELEBRATE_SEQ[idx];
      } else if (this.state === "wince") {
        const step = Math.floor(this.stateTime * 5.2);
        const col = step < WINCE_SEQ.length ? WINCE_SEQ[step] : WINCE_SEQ[4 + step % 4];
        this.currentFrame = 8 + col;
      } else {
        const idx = Math.floor(this.stateTime * 5) % IDLE_SEQ.length;
        this.currentFrame = IDLE_SEQ[idx];
      }
    }
    step(dt) {
      const clamped = Math.min(0.1, Math.max(0, dt));
      this.totalTime += clamped;
      this.stateTime += clamped;
      if (this.impactPulse > 0) {
        this.impactPulse = Math.max(0, this.impactPulse - clamped * 3);
      }
      this.updateFrameIndex();
      if (this.state === "celebrate") {
        this.sparkleSpawnAccum += clamped;
        if (this.sparkleSpawnAccum >= 0.22) {
          this.sparkleSpawnAccum = 0;
          this.spawnSparkleBurst(3);
        }
      }
      for (let i = this.sparkles.length - 1; i >= 0; i--) {
        const s = this.sparkles[i];
        s.life += clamped;
        if (s.life >= s.maxLife) {
          this.sparkles.splice(i, 1);
          continue;
        }
        s.x += s.vx * clamped;
        s.y += s.vy * clamped;
        s.vy += 32 * clamped;
      }
      this.render();
    }
    render() {
      if (!this.canvas || !this.ctx) return;
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      if (this.state === "celebrate") {
        bgGrad.addColorStop(0, "#2c105e");
        bgGrad.addColorStop(0.65, "#190b42");
        bgGrad.addColorStop(1, "#1b3a12");
      } else if (this.state === "wince") {
        bgGrad.addColorStop(0, "#360c2e");
        bgGrad.addColorStop(0.7, "#1a0724");
        bgGrad.addColorStop(1, "#12041a");
      } else {
        bgGrad.addColorStop(0, "#261054");
        bgGrad.addColorStop(0.65, "#140833");
        bgGrad.addColorStop(1, "#0b0520");
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w * 0.5, h * 0.92);
      const rayColor = this.state === "celebrate" ? "rgba(184, 255, 0, 0.14)" : this.state === "wince" ? "rgba(255, 42, 133, 0.12)" : "rgba(0, 240, 255, 0.11)";
      ctx.fillStyle = rayColor;
      const sweep = Math.sin(this.totalTime * 1.4) * 0.14;
      for (let i = -2; i <= 2; i++) {
        ctx.save();
        ctx.rotate(i * 0.34 + sweep);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-14, -h * 1.35);
        ctx.lineTo(14, -h * 1.35);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      ctx.strokeStyle = this.state === "celebrate" ? "rgba(184, 255, 0, 0.25)" : this.state === "wince" ? "rgba(255, 42, 133, 0.22)" : "rgba(0, 240, 255, 0.2)";
      ctx.lineWidth = 1;
      for (let y = Math.floor(h * 0.72); y < h; y += 10) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(w, y + 0.5);
        ctx.stroke();
      }
      if (this.imgReady) {
        const row = Math.floor(this.currentFrame / 4);
        const col = this.currentFrame % 4;
        const sx = col * CELL_SIZE + CROP_X;
        const sy = row * CELL_SIZE + CROP_Y;
        let offsetX = 0;
        let offsetY = 0;
        if (this.state === "celebrate") {
          offsetY = -Math.abs(Math.sin(this.stateTime * 11)) * 5 - Math.sin(this.impactPulse * Math.PI) * 7;
        } else if (this.state === "wince") {
          offsetX = this.impactPulse > 0 ? Math.sin(this.totalTime * 60) * 4 * this.impactPulse : 0;
          offsetY = 3 + Math.sin(this.stateTime * 3.2) * 1.2;
        } else {
          offsetY = Math.sin(this.totalTime * 4.2) * 1.5;
        }
        const drawSize = Math.round(Math.min(w, h) * 0.96);
        const dx = Math.round((w - drawSize) * 0.5 + offsetX);
        const dy = Math.round(h - drawSize + 2 + offsetY);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(this.img, sx, sy, CROP_SIZE, CROP_SIZE, dx, dy, drawSize, drawSize);
        ctx.restore();
      }
      if (this.state === "celebrate" || this.sparkles.length > 0) {
        for (const s of this.sparkles) {
          const alpha = Math.max(0, 1 - s.life / s.maxLife);
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = s.color;
          const px = Math.round(s.x);
          const py = Math.round(s.y);
          const r = s.size;
          ctx.fillRect(px - r, py - 1, r * 2 + 1, 2);
          ctx.fillRect(px - 1, py - r, 2, r * 2 + 1);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(px - 1, py - 1, 2, 2);
          ctx.restore();
        }
      }
      if (this.state === "wince") {
        const dropCycle = this.stateTime * 1.4 % 1;
        const dropX = Math.round(w * 0.72);
        const dropY = Math.round(h * 0.22 + dropCycle * 18);
        const dropAlpha = dropCycle < 0.8 ? 0.95 : (1 - dropCycle) * 4.5;
        ctx.save();
        ctx.globalAlpha = Math.max(0, dropAlpha);
        ctx.fillStyle = "#00f0ff";
        ctx.fillRect(dropX + 2, dropY, 2, 2);
        ctx.fillRect(dropX + 1, dropY + 2, 4, 3);
        ctx.fillRect(dropX, dropY + 5, 6, 4);
        ctx.fillRect(dropX + 1, dropY + 9, 4, 2);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(dropX + 1, dropY + 5, 2, 2);
        ctx.restore();
        if (this.impactPulse > 0.15) {
          ctx.save();
          ctx.globalAlpha = this.impactPulse * 0.35;
          ctx.fillStyle = "#ff2a85";
          const tearY = Math.floor((Math.sin(this.totalTime * 45) * 0.5 + 0.5) * h);
          ctx.fillRect(0, tearY, w, 4);
          ctx.fillStyle = "#00f0ff";
          ctx.fillRect(0, (tearY + 24) % h, w, 2);
          ctx.restore();
        }
      }
    }
  };

  // src/questionPacks/moviesAndActors.ts
  function buildPack(items) {
    return items.map(([id, category, prompt, options, fact]) => ({
      id,
      category,
      prompt,
      options,
      correctIndex: 0,
      fact,
      timeLimitSec: 15
    }));
  }
  var MOVIES_AND_ACTORS_PACK = buildPack([
    // =========================================================================
    // 90s MOVIES (36 new questions)
    // =========================================================================
    [
      "movie_lion_king",
      "90s MOVIES",
      'Which 1994 animated Disney blockbuster features Simba, Mufasa, and the song "Circle of Life"?',
      ["The Lion King", "Aladdin", "Tarzan", "Mulan"],
      "The Lion King (1994) became the highest-grossing hand-drawn animated film of all time."
    ],
    [
      "movie_saving_private_ryan",
      "90s MOVIES",
      "Which 1998 Steven Spielberg World War II epic opens with an unforgettable D-Day landing on Omaha Beach?",
      ["Saving Private Ryan", "The Thin Red Line", "Braveheart", "Schindler's List"],
      "Saving Private Ryan won five Oscars, including Best Director for Steven Spielberg."
    ],
    [
      "movie_sixth_sense",
      "90s MOVIES",
      `Which 1999 M. Night Shyamalan thriller made "I see dead people" one of cinema's most famous lines?`,
      ["The Sixth Sense", "The Blair Witch Project", "Stir of Echoes", "Sleepy Hollow"],
      "The Sixth Sense earned six Academy Award nominations, including Best Picture."
    ],
    [
      "movie_independence_day",
      "90s MOVIES",
      `In the 1996 sci-fi smash "Independence Day", what date do massive alien spacecraft arrive over Earth's major cities?`,
      ["July 2", "July 4", "June 30", "July 1"],
      "The alien invasion begins on July 2, building up to humanity's counterattack on July 4."
    ],
    [
      "movie_men_in_black",
      "90s MOVIES",
      `In 1997's "Men in Black", what handheld flashy device erases witnesses' memories of alien encounters?`,
      ["A Neuralyzer", "A Memory Phaser", "A Chrono Flash", "An Omni-Wiper"],
      "Agents K and J always put on dark sunglasses before flashing the Neuralyzer."
    ],
    [
      "movie_terminator_2",
      "90s MOVIES",
      `In 1991's "Terminator 2: Judgment Day", what shape-shifting liquid-metal assassin pursues John Connor?`,
      ["The T-1000", "The T-800", "The TX-900", "The Cyberdyne X"],
      "Robert Patrick's liquid-metal T-1000 was a landmark leap for CGI visual effects in 1991."
    ],
    [
      "movie_scream",
      "90s MOVIES",
      `Wes Craven's 1996 meta-slasher "Scream" revived teen horror with a killer wearing what iconic disguise?`,
      ["Ghostface mask", "Hockey goalie mask", "Porcelain clown mask", "Silver skull mask"],
      "Written by Kevin Williamson, Scream spawned a huge wave of late-90s slasher films."
    ],
    [
      "movie_groundhog_day",
      "90s MOVIES",
      `In 1993's "Groundhog Day", weatherman Phil Connors is trapped reliving February 2 in which Pennsylvania town?`,
      ["Punxsutawney", "Scranton", "Gettysburg", "Hershey"],
      `Bill Murray's Phil Connors wakes up to Sonny & Cher's "I Got You Babe" morning after morning.`
    ],
    [
      "movie_truman_show",
      "90s MOVIES",
      "Which 1998 satire stars Jim Carrey as a man who slowly realizes his entire life is a 24/7 television broadcast?",
      ["The Truman Show", "EDtv", "Pleasantville", "Being John Malkovich"],
      "Directed by Peter Weir, The Truman Show earned three Academy Award nominations."
    ],
    [
      "movie_fight_club",
      "90s MOVIES",
      'Which 1999 David Fincher cult classic opens with the famous rule: "You do not talk about..."?',
      ["Fight Club", "The Game", "Se7en", "American Beauty"],
      "Based on Chuck Palahniuk's novel, Fight Club became a massive DVD cult phenomenon."
    ],
    [
      "movie_big_lebowski",
      "90s MOVIES",
      `In the Coen brothers' 1998 comedy "The Big Lebowski", what item "really tied the room together" for The Dude?`,
      ["His rug", "His bowling ball", "His neon lamp", "His leather recliner"],
      `Jeff Bridges played Jeffrey "The Dude" Lebowski in one of the 1990s' most quotable comedies.`
    ],
    [
      "movie_braveheart",
      "90s MOVIES",
      "Which 1995 historical epic directed by and starring Mel Gibson depicts Scottish warrior William Wallace?",
      ["Braveheart", "Rob Roy", "Gladiator", "The Patriot"],
      "Braveheart won five Academy Awards, including Best Picture and Best Director."
    ],
    [
      "movie_schindlers_list",
      "90s MOVIES",
      "Shot primarily in black and white, which 1993 Steven Spielberg drama won seven Oscars including Best Picture?",
      ["Schindler's List", "Amistad", "The English Patient", "Apollo 13"],
      "Schindler's List was also selected for preservation in the US National Film Registry."
    ],
    [
      "movie_apollo_13",
      "90s MOVIES",
      'Which 1995 Ron Howard space drama popularized the misquoted line "Houston, we have a problem"?',
      ["Apollo 13", "Contact", "Armageddon", "Deep Impact"],
      `The real-life 1970 crew actually said "Houston, we've had a problem," tweaked slightly for dramatic tension.`
    ],
    [
      "movie_twister",
      "90s MOVIES",
      `In 1996's storm-chasing hit "Twister", what is the nickname of the weather-sensor pack Jo and Bill try to launch into a tornado?`,
      ["Dorothy", "Toto", "Cyclone", "Vortex"],
      "Named after The Wizard of Oz, Dorothy released hundreds of tiny flying sensor pods into a funnel cloud."
    ],
    [
      "movie_armageddon",
      "90s MOVIES",
      `In 1998's "Armageddon", NASA recruits a crew of what blue-collar specialists to drill into a giant asteroid?`,
      ["Deep-core oil drillers", "Coal miners", "Submarine welders", "Demolition divers"],
      "Bruce Willis led the roughneck crew in 1998's highest-grossing film worldwide."
    ],
    [
      "movie_space_jam",
      "90s MOVIES",
      `In 1996's "Space Jam", Michael Jordan teams up with animated characters to defeat which alien basketball squad?`,
      ["The Monstars", "The Astro-Dunks", "The Tune-Breakers", "The Galactix"],
      'Space Jam blended live action and animation and featured the hit soundtrack anthem "I Believe I Can Fly."'
    ],
    [
      "movie_mrs_doubtfire",
      "90s MOVIES",
      `In 1993's "Mrs. Doubtfire", Daniel Hillard disguises himself as an elderly nanny from which country?`,
      ["Scotland", "Ireland", "Australia", "France"],
      "Mrs. Doubtfire won the Academy Award for Best Makeup for Robin Williams's transformation."
    ],
    [
      "movie_jumanji",
      "90s MOVIES",
      'In the 1995 adventure film "Jumanji", rolling the dice of a mysterious wooden board game unleashes hazards from where?',
      ["A wild jungle", "Outer space", "Ancient Rome", "The ocean floor"],
      "Based on Chris Van Allsburg's 1981 picture book, Jumanji starred Robin Williams and Kirsten Dunst."
    ],
    [
      "movie_beauty_beast",
      "90s MOVIES",
      "Which 1991 Disney fairy tale became the first animated film ever nominated for the Best Picture Oscar?",
      ["Beauty and the Beast", "Aladdin", "The Little Mermaid", "Pocahontas"],
      "Beauty and the Beast also won Oscars for Best Original Score and Best Original Song."
    ],
    [
      "movie_aladdin",
      "90s MOVIES",
      `In 1992's "Aladdin", what is the name of the fictional Arabian city where Princess Jasmine lives?`,
      ["Agrabah", "Zanzibar", "Samarkand", "Xanadu"],
      "Aladdin was the highest-grossing movie of 1992 worldwide."
    ],
    [
      "movie_nightmare_xmas",
      "90s MOVIES",
      `In 1993's stop-motion classic "The Nightmare Before Christmas", who is the Pumpkin King of Halloween Town?`,
      ["Jack Skellington", "Victor Van Dort", "Oogie Boogie", "Zero Bones"],
      "Directed by Henry Selick and produced by Tim Burton, it featured music by Danny Elfman."
    ],
    [
      "movie_sandlot",
      "90s MOVIES",
      `In the 1993 baseball coming-of-age classic "The Sandlot", what famous slugger's autographed ball gets hit over the fence?`,
      ["Babe Ruth", "Mickey Mantle", "Lou Gehrig", "Jackie Robinson"],
      `Small's stepdad's prized Babe Ruth ball lands right in the yard guarded by "The Beast."`
    ],
    [
      "movie_mighty_ducks",
      "90s MOVIES",
      "Which 1992 Disney sports comedy stars Emilio Estevez as lawyer Gordon Bombay coaching a youth hockey team?",
      ["The Mighty Ducks", "Rookie of the Year", "Little Giants", "Cool Runnings"],
      "The movie's success even inspired a real NHL expansion franchise in Anaheim in 1993!"
    ],
    [
      "movie_cool_runnings",
      "90s MOVIES",
      "Which 1993 Disney comedy was loosely inspired by the debut of Jamaica's Olympic bobsled team?",
      ["Cool Runnings", "Miracle", "Cutting Edge", "Heavyweights"],
      "John Candy starred as Coach Irv Blitzer in one of the 90s' most beloved sports comedies."
    ],
    [
      "movie_wayne_world",
      "90s MOVIES",
      `In 1992's "Wayne's World", Wayne and Garth famously headbang in a Pacer to which Queen rock anthem?`,
      ["Bohemian Rhapsody", "We Will Rock You", "Another One Bites the Dust", "Under Pressure"],
      'The scene rocketed "Bohemian Rhapsody" back to #2 on the Billboard Hot 100 in 1992!'
    ],
    [
      "movie_austin_powers",
      "90s MOVIES",
      `In 1997's "Austin Powers: International Man of Mystery", how much ransom does Dr. Evil initially demand before realizing it's outdated?`,
      ["One million dollars", "One thousand dollars", "Ten million dollars", "Fifty million dollars"],
      `Frozen since 1967, Dr. Evil didn't account for 30 years of inflation and quickly pivots to "100 billion dollars."`
    ],
    [
      "movie_blair_witch",
      "90s MOVIES",
      "Which 1999 micro-budget found-footage horror movie followed three film students hiking in the Maryland woods?",
      ["The Blair Witch Project", "Paranormal Activity", "Event Horizon", "I Know What You Did Last Summer"],
      "Made on a tiny budget, The Blair Witch Project grossed nearly $250 million worldwide."
    ],
    [
      "movie_se7en",
      "90s MOVIES",
      `In David Fincher's 1995 neo-noir thriller "Se7en", detectives Somerset and Mills hunt a killer themed around what?`,
      ["The seven deadly sins", "The seven wonders", "Seven tarot cards", "Seven zodiac signs"],
      "Morgan Freeman and Brad Pitt starred in the rain-soaked thriller that shocked 1995 audiences."
    ],
    [
      "movie_usual_suspects",
      "90s MOVIES",
      "Which 1995 neo-noir mystery centers on the legendary, shadowy crime boss Keyser Soze?",
      ["The Usual Suspects", "L.A. Confidential", "Casino", "Donnie Brasco"],
      "Christopher McQuarrie won the Best Original Screenplay Oscar for its twist-packed script."
    ],
    [
      "movie_good_will_hunting",
      "90s MOVIES",
      `In 1997's "Good Will Hunting", math genius Will Hunting works as a janitor at which famous Boston-area university?`,
      ["MIT", "Harvard", "Boston College", "Yale"],
      "Matt Damon and Ben Affleck won the Academy Award for Best Original Screenplay for the film."
    ],
    [
      "movie_10_things",
      "90s MOVIES",
      `Which 1999 teen rom-com starring Heath Ledger and Julia Stiles adapts Shakespeare's "The Taming of the Shrew"?`,
      ["10 Things I Hate About You", "Cruel Intentions", "Never Been Kissed", "Drive Me Crazy"],
      `Heath Ledger serenaded Julia Stiles with "Can't Take My Eyes Off You" on the stadium bleachers.`
    ],
    [
      "movie_friday",
      "90s MOVIES",
      "Co-written by and starring Ice Cube, which 1995 comedy unfolds over a single day on a South Central L.A. porch?",
      ["Friday", "House Party", "Boyz n the Hood", "Bad Boys"],
      `Friday launched Chris Tucker's breakout role as Smokey and coined "Bye, Felicia!"`
    ],
    [
      "movie_office_space",
      "90s MOVIES",
      `In Mike Judge's 1999 workplace comedy "Office Space", what red desk item is Milton obsessively protective of?`,
      ["His Swingline stapler", "His coffee mug", "His Rolodex", "His desk fan"],
      `Office Space's printer-smashing scene and "TPS reports" became timeless office-culture icons.`
    ],
    [
      "movie_fifth_element",
      "90s MOVIES",
      `In Luc Besson's 1997 sci-fi spectacle "The Fifth Element", Bruce Willis plays Korben Dallas, who works what futuristic job?`,
      ["Flying cab driver", "Asteroid miner", "Starship chef", "Galactic DJ"],
      `Milla Jovovich's "Multipass!" line became one of 1990s sci-fi's most quoted moments.`
    ],
    [
      "movie_iron_giant",
      "90s MOVIES",
      "Directed by Brad Bird, which acclaimed 1999 animated film follows a boy named Hogarth who befriends a giant metal robot?",
      ["The Iron Giant", "Titan A.E.", "Anastasia", "Antz"],
      "Set during the 1957 Cold War, The Iron Giant is widely hailed as an animated masterpiece."
    ],
    // =========================================================================
    // 90s ACTORS (36 new questions)
    // =========================================================================
    [
      "actor_bruce_willis",
      "90s ACTORS",
      'Which action star headlined 1990s blockbusters "Pulp Fiction", "12 Monkeys", "The Fifth Element", "Armageddon", and "The Sixth Sense"?',
      ["Bruce Willis", "Mel Gibson", "Harrison Ford", "Kurt Russell"],
      "Bruce Willis closed out the decade with back-to-back megahits Armageddon (1998) and The Sixth Sense (1999)."
    ],
    [
      "actor_brad_pitt",
      "90s ACTORS",
      `Which actor broke out in 1991's "Thelma & Louise" before starring in "Se7en", "12 Monkeys", and "Fight Club"?`,
      ["Brad Pitt", "Johnny Depp", "Ethan Hawke", "Val Kilmer"],
      "Brad Pitt earned his first Oscar nomination for his wild turn as Jeffrey Goines in 12 Monkeys (1995)."
    ],
    [
      "actor_johnny_depp",
      "90s ACTORS",
      'Which actor teamed up with director Tim Burton in the 1990s for "Edward Scissorhands", "Ed Wood", and "Sleepy Hollow"?',
      ["Johnny Depp", "Christian Bale", "Robert Downey Jr.", "Edward Norton"],
      "Edward Scissorhands (1990) began one of Hollywood's most recognizable actor-director partnerships."
    ],
    [
      "actor_morgan_freeman",
      "90s ACTORS",
      `Which actor narrated and starred as Ellis "Red" Redding in 1994's "The Shawshank Redemption"?`,
      ["Morgan Freeman", "Danny Glover", "Sidney Poitier", "James Earl Jones"],
      "Morgan Freeman received a Best Actor Oscar nomination for Shawshank and also starred in Unforgiven and Se7en."
    ],
    [
      "actor_tom_cruise",
      "90s ACTORS",
      'Which actor starred in "A Few Good Men", "Mission: Impossible", and "Jerry Maguire" during the 1990s?',
      ["Tom Cruise", "Kevin Bacon", "Alec Baldwin", "John Travolta"],
      'Jerry Maguire (1996) gave Tom Cruise an Oscar nomination and the line "Show me the money!"'
    ],
    [
      "actor_meg_ryan",
      "90s ACTORS",
      `Which actress teamed up with Tom Hanks in three 1990s romantic comedies, including "Sleepless in Seattle" and "You've Got Mail"?`,
      ["Meg Ryan", "Sandra Bullock", "Helen Hunt", "Renee Zellweger"],
      "Meg Ryan and Tom Hanks first paired up in 1990's Joe Versus the Volcano before their Nora Ephron classics."
    ],
    [
      "actor_anthony_hopkins",
      "90s ACTORS",
      `Which Welsh actor won Best Actor for just ~16 minutes of screen time as Dr. Hannibal Lecter in 1991's "The Silence of the Lambs"?`,
      ["Anthony Hopkins", "Gary Oldman", "Jeremy Irons", "Liam Neeson"],
      "Anthony Hopkins delivered one of the shortest lead-actor performances ever to win an Academy Award."
    ],
    [
      "actor_whoopi_goldberg",
      "90s ACTORS",
      `Which actress won a Best Supporting Actor/Actress Oscar as psychic Oda Mae Brown in 1990's "Ghost" and starred in "Sister Act"?`,
      ["Whoopi Goldberg", "Angela Bassett", "Oprah Winfrey", "Queen Latifah"],
      "Whoopi Goldberg also hosted the Academy Awards three times during the 1990s."
    ],
    [
      "actor_john_travolta",
      "90s ACTORS",
      'Which star made a legendary 1994 career comeback playing hitman Vincent Vega in "Pulp Fiction"?',
      ["John Travolta", "Michael Keaton", "Ray Liotta", "Al Pacino"],
      "Travolta followed Pulp Fiction with 90s hits Get Shorty, Phenomenon, and Face/Off."
    ],
    [
      "actor_uma_thurman",
      "90s ACTORS",
      `Which actress danced the twist with John Travolta at Jack Rabbit Slim's as Mia Wallace in 1994's "Pulp Fiction"?`,
      ["Uma Thurman", "Cameron Diaz", "Gwyneth Paltrow", "Salma Hayek"],
      "Uma Thurman earned a Best Supporting Actress Oscar nomination for Pulp Fiction and later starred in Gattaca."
    ],
    [
      "actor_nicolas_cage",
      "90s ACTORS",
      'Which actor won Best Actor for "Leaving Las Vegas" (1995) before ruling late-90s action with "The Rock", "Con Air", and "Face/Off"?',
      ["Nicolas Cage", "John Cusack", "Sean Penn", "Charlie Sheen"],
      "Nicolas Cage's 1996-1997 action trilogy remains peak 90s popcorn cinema."
    ],
    [
      "actor_harrison_ford",
      "90s ACTORS",
      'Which actor played wrongfully accused Dr. Richard Kimble in "The Fugitive" (1993) and President James Marshall in "Air Force One" (1997)?',
      ["Harrison Ford", "Michael Douglas", "Kevin Costner", "Dennis Quaid"],
      `Harrison Ford's "Get off my plane!" in Air Force One was one of 1997's biggest action-movie cheers.`
    ],
    [
      "actor_tommy_lee_jones",
      "90s ACTORS",
      'Which actor won Best Supporting Actor as U.S. Marshal Sam Gerard in "The Fugitive" (1993) and played Agent K in "Men in Black"?',
      ["Tommy Lee Jones", "Gene Hackman", "Robert Duvall", "Harvey Keitel"],
      `His deadpan "I don't care!" reply to Harrison Ford in The Fugitive became an instant classic.`
    ],
    [
      "actor_eddie_murphy",
      "90s ACTORS",
      `Which comedy legend played seven Klump family roles in 1996's "The Nutty Professor" and voiced Mushu in 1998's "Mulan"?`,
      ["Eddie Murphy", "Martin Lawrence", "Chris Rock", "Damon Wayans"],
      "The Nutty Professor won the Oscar for Best Makeup and was a massive 1996 box-office hit."
    ],
    [
      "actor_adam_sandler",
      "90s ACTORS",
      'After leaving Saturday Night Live, which comic starred in 1990s hits "Billy Madison", "Happy Gilmore", "The Wedding Singer", and "The Waterboy"?',
      ["Adam Sandler", "David Spade", "Chris Farley", "Ben Stiller"],
      "Happy Gilmore (1996) and The Waterboy (1998) turned Adam Sandler into a 90s box-office juggernaut."
    ],
    [
      "actor_chris_farley",
      "90s ACTORS",
      `Which beloved SNL comedian starred alongside David Spade in 1995's road-trip comedy "Tommy Boy"?`,
      ["Chris Farley", "John Candy", "Dan Aykroyd", "Norm Macdonald"],
      `Chris Farley's "Fat guy in a little coat" scene in Tommy Boy remains a 90s comedy treasure.`
    ],
    [
      "actor_cameron_diaz",
      "90s ACTORS",
      `Which actress made her film debut opposite Jim Carrey in 1994's "The Mask" and starred in 1998's "There's Something About Mary"?`,
      ["Cameron Diaz", "Drew Barrymore", "Reese Witherspoon", "Heather Graham"],
      "There's Something About Mary was the highest-grossing comedy of 1998 in North America."
    ],
    [
      "actor_winona_ryder",
      "90s ACTORS",
      `Which 1990s indie and drama icon starred in "Edward Scissorhands", "Bram Stoker's Dracula", "Reality Bites", and "Little Women"?`,
      ["Winona Ryder", "Christina Ricci", "Claire Danes", "Neve Campbell"],
      "Winona Ryder earned back-to-back Oscar nominations for The Age of Innocence (1993) and Little Women (1994)."
    ],
    [
      "actor_al_pacino",
      "90s ACTORS",
      'Which screen legend finally won his first Academy Award in 1993 for playing Lt. Col. Frank Slade in "Scent of a Woman"?',
      ["Al Pacino", "Robert De Niro", "Dustin Hoffman", "Jack Nicholson"],
      "Pacino also delivered iconic 90s performances in Glengarry Glen Ross, Carlito's Way, and Heat."
    ],
    [
      "actor_robert_de_niro",
      "90s ACTORS",
      'Which actor starred in "Goodfellas" (1990), "Cape Fear" (1991), "Casino" (1995), and faced off against Al Pacino in "Heat" (1995)?',
      ["Robert De Niro", "Joe Pesci", "Harvey Keitel", "Christopher Walken"],
      "Heat (1995) marked the first time Robert De Niro and Al Pacino shared a scene on screen."
    ],
    [
      "actor_joe_pesci",
      "90s ACTORS",
      'Which actor won Best Supporting Actor for "Goodfellas" (1990) and starred in "Home Alone" and "My Cousin Vinny"?',
      ["Joe Pesci", "Danny DeVito", "Ray Liotta", "Paul Sorvino"],
      `Joe Pesci delivered one of the shortest Oscar acceptance speeches ever: "It's my privilege. Thank you."`
    ],
    [
      "actor_marisa_tomei",
      "90s ACTORS",
      `Which actress won the Best Supporting Actress Oscar for her scene-stealing turn as Mona Lisa Vito in 1992's "My Cousin Vinny"?`,
      ["Marisa Tomei", "Geena Davis", "Holly Hunter", "Rosie Perez"],
      "Mona Lisa Vito's courtroom testimony on 1964 Buick Skylarks is one of the funniest scenes of the 90s."
    ],
    [
      "actor_arnold_schwarzenegger",
      "90s ACTORS",
      'Which action icon starred in "Total Recall" (1990), "Terminator 2" (1991), and "True Lies" (1994)?',
      ["Arnold Schwarzenegger", "Sylvester Stallone", "Jean-Claude Van Damme", "Steven Seagal"],
      `Terminator 2's "Hasta la vista, baby" became one of the decade's most famous catchphrases.`
    ],
    [
      "actor_macaulay_culkin",
      "90s ACTORS",
      `Which child star became a worldwide sensation playing 8-year-old Kevin McCallister in 1990's "Home Alone"?`,
      ["Macaulay Culkin", "Elijah Wood", "Haley Joel Osment", "Jonathan Taylor Thomas"],
      "Macaulay Culkin also starred in My Girl (1991), Home Alone 2 (1992), and Richie Rich (1994)."
    ],
    [
      "actor_drew_barrymore",
      "90s ACTORS",
      `Which actress opened 1996's "Scream" in a shocking cameo and starred in "The Wedding Singer" and "Ever After" in 1998?`,
      ["Drew Barrymore", "Sarah Michelle Gellar", "Courteney Cox", "Jennifer Love Hewitt"],
      "Drew Barrymore chose the smaller opening role in Scream specifically to surprise audiences."
    ],
    [
      "actor_gwyneth_paltrow",
      "90s ACTORS",
      'Which actress won Best Actress at the 1999 Oscars for playing Viola de Lesseps in "Shakespeare in Love"?',
      ["Gwyneth Paltrow", "Cate Blanchett", "Emily Watson", "Meryl Streep"],
      "Gwyneth Paltrow also appeared in 90s films Se7en, Emma, Sliding Doors, and The Talented Mr. Ripley."
    ],
    [
      "actor_matt_damon",
      "90s ACTORS",
      `Which actor broke out in 1997 with "Good Will Hunting" and played the title soldier in 1998's "Saving Private Ryan"?`,
      ["Matt Damon", "Ben Affleck", "Edward Norton", "Jude Law"],
      "Matt Damon also closed out the 1990s starring in Dogma and The Talented Mr. Ripley."
    ],
    [
      "actor_edward_norton",
      "90s ACTORS",
      'Which actor earned two 1990s Oscar nominations\u2014for his debut "Primal Fear" (1996) and "American History X" (1998)\u2014before "Fight Club"?',
      ["Edward Norton", "Christian Bale", "Joaquin Phoenix", "Ryan Phillippe"],
      "Edward Norton had one of the fastest critical rises of any young actor in the late 1990s."
    ],
    [
      "actor_liam_neeson",
      "90s ACTORS",
      `Which Irish actor starred as Oskar Schindler in 1993's "Schindler's List" and Jedi Master Qui-Gon Jinn in 1999's "The Phantom Menace"?`,
      ["Liam Neeson", "Ewan McGregor", "Ralph Fiennes", "Daniel Day-Lewis"],
      "Liam Neeson received a Best Actor Oscar nomination for Schindler's List."
    ],
    [
      "actor_mike_myers",
      "90s ACTORS",
      `Which SNL alumnus created and starred in both 1990s comedy franchises "Wayne's World" and "Austin Powers"?`,
      ["Mike Myers", "Dana Carvey", "Phil Hartman", "Will Ferrell"],
      "In Austin Powers, Mike Myers famously played both the title spy and his nemesis Dr. Evil."
    ],
    [
      "actor_jackie_chan",
      "90s ACTORS",
      'Which martial-arts superstar broke into mainstream US box offices with "Rumble in the Bronx" (1995) and "Rush Hour" (1998)?',
      ["Jackie Chan", "Jet Li", "Chow Yun-fat", "Donnie Yen"],
      "Jackie Chan's pairing with Chris Tucker in Rush Hour grossed over $244 million worldwide."
    ],
    [
      "actor_jeff_goldblum",
      "90s ACTORS",
      'Which charismatic actor played chaos-theorist Ian Malcolm in "Jurassic Park" (1993) and scientist David Levinson in "Independence Day" (1996)?',
      ["Jeff Goldblum", "Sam Neill", "Bill Pullman", "Dennis Quaid"],
      `Jeff Goldblum's line "Life, uh, finds a way" became an enduring 90s sci-fi quote.`
    ],
    [
      "actor_sigourney_weaver",
      "90s ACTORS",
      `Which sci-fi icon reprised Ellen Ripley in "Alien 3" (1992) and parodied sci-fi fandom in 1999's "Galaxy Quest"?`,
      ["Sigourney Weaver", "Linda Hamilton", "Jamie Lee Curtis", "Geena Davis"],
      "Galaxy Quest (1999) also starred Tim Allen and Alan Rickman as washed-up TV space actors."
    ],
    [
      "actor_wesley_snipes",
      "90s ACTORS",
      `Which actor starred in "White Men Can't Jump" (1992), "Demolition Man" (1993), and Marvel's 1998 vampire hit "Blade"?`,
      ["Wesley Snipes", "Laurence Fishburne", "Cuba Gooding Jr.", "Taye Diggs"],
      "Blade (1998) helped kick off the modern wave of Marvel theatrical superhero movies."
    ],
    [
      "actor_salma_hayek",
      "90s ACTORS",
      `Which actress broke into Hollywood in Robert Rodriguez's 1995 action film "Desperado" and co-starred in "From Dusk Till Dawn" (1996)?`,
      ["Salma Hayek", "Jennifer Lopez", "Penelope Cruz", "Catherine Zeta-Jones"],
      "Salma Hayek followed those breakout roles with Fools Rush In (1997) and Dogma (1999)."
    ],
    [
      "actor_kevin_costner",
      "90s ACTORS",
      `Which actor directed and starred in 1990's Best Picture winner "Dances with Wolves" and co-starred in 1992's "The Bodyguard"?`,
      ["Kevin Costner", "Mel Gibson", "Clint Eastwood", "Kurt Russell"],
      "The Bodyguard soundtrack, led by Whitney Houston, became the best-selling movie soundtrack of all time."
    ]
  ]);

  // src/questionPacks/musicAndSports.ts
  function buildPack2(items) {
    return items.map(([id, category, prompt, options, fact]) => ({
      id,
      category,
      prompt,
      options,
      correctIndex: 0,
      fact,
      timeLimitSec: 15
    }));
  }
  var MUSIC_AND_SPORTS_PACK = buildPack2([
    // =========================================================================
    // 90s BANDS (24 new questions)
    // =========================================================================
    [
      "band_soundgarden",
      "90s BANDS",
      'Led by Chris Cornell, which Seattle grunge band released the 1994 album "Superunknown" featuring "Black Hole Sun"?',
      ["Soundgarden", "Alice in Chains", "Temple of the Dog", "Screaming Trees"],
      "Superunknown debuted at #1 on the Billboard 200 and won two Grammy Awards."
    ],
    [
      "band_smashing_pumpkins",
      "90s BANDS",
      'Fronted by Billy Corgan, which Chicago alt-rock band released "Siamese Dream" (1993) and "Mellon Collie and the Infinite Sadness" (1995)?',
      ["The Smashing Pumpkins", "Nine Inch Nails", "Jane's Addiction", "Pixies"],
      "Mellon Collie was a sprawling double album that went Diamond in the United States."
    ],
    [
      "band_red_hot_chili",
      "90s BANDS",
      'Which California funk-rock band scored massive 1990s hits with "Under the Bridge" (1992) and "Californication" (1999)?',
      ["Red Hot Chili Peppers", "Faith No More", "Sublime", "311"],
      "Blood Sugar Sex Magik (1991) and Californication (1999) bookended their decade of dominance."
    ],
    [
      "band_rem",
      "90s BANDS",
      'Which Athens, Georgia rock band topped 1991 charts with the mandolin-driven anthem "Losing My Religion"?',
      ["R.E.M.", "The Smiths", "U2", "Talking Heads"],
      "Out of Time (1991) won three Grammys and made R.E.M. one of the biggest bands on Earth."
    ],
    [
      "band_metallica",
      "90s BANDS",
      `Which heavy metal band's 1991 self-titled "Black Album" spawned "Enter Sandman" and "Nothing Else Matters"?`,
      ["Metallica", "Megadeth", "Slayer", "Pantera"],
      "Metallica's Black Album became one of the best-selling albums in SoundScan era history."
    ],
    [
      "band_nsync",
      "90s BANDS",
      `Featuring Justin Timberlake and JC Chasez, which pop group broke big in 1998 with "Tearin' Up My Heart" and "I Want You Back"?`,
      ["*NSYNC", "Backstreet Boys", "98 Degrees", "O-Town"],
      "*NSYNC's 1998 self-titled US debut went Diamond, setting up their record-breaking 2000 follow-up."
    ],
    [
      "band_foo_fighters",
      "90s BANDS",
      'Which rock band was founded by former Nirvana drummer Dave Grohl in 1994 and released "Everlong" in 1997?',
      ["Foo Fighters", "Queens of the Stone Age", "Bush", "Silverchair"],
      "Dave Grohl recorded nearly every instrument himself on the 1995 Foo Fighters debut album."
    ],
    [
      "band_cranberries",
      "90s BANDS",
      `Fronted by Dolores O'Riordan, which Irish rock band scored 1990s hits with "Linger" and "Zombie"?`,
      ["The Cranberries", "U2", "The Corrs", "Sinead O'Connor"],
      "No Need to Argue (1994) sold over 17 million copies worldwide."
    ],
    [
      "band_blink182",
      "90s BANDS",
      `Which San Diego pop-punk trio closed out the 1990s with 1999's "Enema of the State" and "All the Small Things"?`,
      ["Blink-182", "Sum 41", "Good Charlotte", "MxPx"],
      "Enema of the State brought drummer Travis Barker into the lineup and went 5x Platinum."
    ],
    [
      "band_offspring",
      "90s BANDS",
      `Which California punk band's 1994 indie album "Smash" became the best-selling independent-label album of all time?`,
      ["The Offspring", "Bad Religion", "NOFX", "Pennywise"],
      'Led by "Come Out and Play" and "Self Esteem", Smash sold over 11 million copies on Epitaph Records.'
    ],
    [
      "band_blur",
      "90s BANDS",
      `Oasis's chief Britpop rivals, which English band released "Parklife" (1994) and the shouting garage-rock hit "Song 2" (1997)?`,
      ["Blur", "Pulp", "The Verve", "Coldplay"],
      '"Song 2" lasts just 2 minutes and 2 seconds and became an instant sports-stadium staple.'
    ],
    [
      "band_sublime",
      "90s BANDS",
      'Which Long Beach ska-punk band released their self-titled 1996 album featuring "Santeria" and "What I Got"?',
      ["Sublime", "Reel Big Fish", "Goldfinger", "The Mighty Mighty Bosstones"],
      "Sublime's 1996 album went 5x Platinum in the US and became a defining soundtrack of late-90s summers."
    ],
    [
      "band_destinys_child",
      "90s BANDS",
      'Which Houston R&B girl group featuring Beyonce Knowles scored late-90s hits with "Bills, Bills, Bills" and "Say My Name"?',
      ["Destiny's Child", "En Vogue", "3LW", "Xscape"],
      "Their 1999 album The Writing's on the Wall sold over 8 million copies in the US."
    ],
    [
      "band_ace_of_base",
      "90s BANDS",
      'Which Swedish pop quartet dominated 1993-1994 radio with "All That She Wants" and "The Sign"?',
      ["Ace of Base", "Aqua", "Roxette", "The Cardigans"],
      `"The Sign" was Billboard's #1 song of the entire year in 1994.`
    ],
    [
      "band_outkast",
      "90s BANDS",
      'Which Atlanta hip-hop duo of Andre 3000 and Big Boi debuted in 1994 with "Southernplayalisticadillacmuzik" and released "Aquemini" in 1998?',
      ["OutKast", "Mobb Deep", "UGK", "Goodie Mob"],
      "OutKast put Southern hip-hop on the mainstream map and won Best New Rap Group at the 1995 Source Awards."
    ],
    [
      "band_tribe_called_quest",
      "90s BANDS",
      `Which Queens hip-hop group pioneered jazz-rap with 1991's "The Low End Theory" and "Scenario"?`,
      ["A Tribe Called Quest", "De La Soul", "Run-DMC", "Cypress Hill"],
      "Q-Tip, Phife Dawg, Ali Shaheed Muhammad, and Jarobi shaped the golden age of 90s hip-hop."
    ],
    [
      "band_daft_punk",
      "90s BANDS",
      'Which French electronic duo debuted in 1997 with "Homework", featuring club anthems "Around the World" and "Da Funk"?',
      ["Daft Punk", "The Chemical Brothers", "The Prodigy", "Moby"],
      "Homework helped spark the late-90s French house explosion worldwide."
    ],
    [
      "band_u2_achtung",
      "90s BANDS",
      'Which Irish rock band reinvented its sound in 1991 with "Achtung Baby", featuring "One" and "Mysterious Ways"?',
      ["U2", "INXS", "Depeche Mode", "Simple Minds"],
      "Recorded partly in Berlin, Achtung Baby won the Grammy for Best Rock Performance by a Duo or Group."
    ],
    [
      "band_third_eye_blind",
      "90s BANDS",
      `Which San Francisco alt-rock band's 1997 self-titled debut delivered "Semi-Charmed Life" and "Jumper"?`,
      ["Third Eye Blind", "Matchbox Twenty", "Goo Goo Dolls", "Counting Crows"],
      "Third Eye Blind's debut album spent over 100 weeks on the Billboard 200."
    ],
    [
      "band_matchbox_twenty",
      "90s BANDS",
      'Fronted by Rob Thomas, which Florida rock band scored 1997-1998 smashes with "Push" and "3AM"?',
      ["Matchbox Twenty", "Creed", "Everclear", "Live"],
      "Their debut album Yourself or Someone Like You was certified Diamond (12x Platinum) in the US."
    ],
    [
      "band_goo_goo_dolls",
      "90s BANDS",
      'Which Buffalo rock band topped 1998 charts with the soaring ballad "Iris", written for the movie "City of Angels"?',
      ["Goo Goo Dolls", "Train", "Gin Blossoms", "Vertical Horizon"],
      `"Iris" spent a record-setting 18 consecutive weeks at #1 on Billboard's Hot 100 Airplay chart.`
    ],
    [
      "band_alice_in_chains",
      "90s BANDS",
      `Which Seattle band's 1992 album "Dirt" featured dark grunge anthems "Rooster" and "Would?"?`,
      ["Alice in Chains", "Stone Temple Pilots", "Candlebox", "Silverchair"],
      "Alice in Chains also made history in 1994 when their EP Jar of Flies debuted at #1 on the Billboard 200."
    ],
    [
      "band_rage_against",
      "90s BANDS",
      'Which rap-metal quartet released their explosive 1992 self-titled debut featuring "Killing in the Name"?',
      ["Rage Against the Machine", "Korn", "Limp Bizkit", "Tool"],
      "Guitarist Tom Morello's turntable-like effects revolutionized 90s rock guitar."
    ],
    [
      "band_nine_inch_nails",
      "90s BANDS",
      `Trent Reznor's industrial rock project released the landmark 1994 album "The Downward Spiral" featuring "Closer" and "Hurt"?`,
      ["Nine Inch Nails", "Ministry", "Marilyn Manson", "White Zombie"],
      "Nine Inch Nails delivered a famous mud-drenched performance at Woodstock '94."
    ],
    // =========================================================================
    // MUSIC & VIBES (12 new questions)
    // =========================================================================
    [
      "music_alanis_jagged",
      "MUSIC & VIBES",
      'Which Canadian singer-songwriter won Album of the Year at the 1996 Grammys for her 33-million-selling smash "Jagged Little Pill"?',
      ["Alanis Morissette", "Sheryl Crow", "Fiona Apple", "Sarah McLachlan"],
      'Jagged Little Pill spawned hits "You Oughta Know", "Hand in My Pocket", and "Ironic."'
    ],
    [
      "music_whitney_bodyguard",
      "MUSIC & VIBES",
      `Whose powerhouse 1992 cover of Dolly Parton's "I Will Always Love You" spent 14 weeks at #1 on the Billboard Hot 100?`,
      ["Whitney Houston", "Mariah Carey", "Celine Dion", "Toni Braxton"],
      "Recorded for The Bodyguard, Whitney Houston's single won Record of the Year at the 1994 Grammys."
    ],
    [
      "music_mariah_xmas",
      "MUSIC & VIBES",
      'Which pop powerhouse released the holiday classic "All I Want for Christmas Is You" in 1994 and scored 14 #1 hits in the 90s?',
      ["Mariah Carey", "Janet Jackson", "Madonna", "Celine Dion"],
      "Mariah Carey had at least one #1 Billboard Hot 100 hit in every single year of the 1990s!"
    ],
    [
      "music_celine_titanic",
      "MUSIC & VIBES",
      `Which Canadian vocalist sang "My Heart Will Go On", the Oscar-winning love theme from 1997's "Titanic"?`,
      ["Celine Dion", "Shania Twain", "Sarah Brightman", "Barbra Streisand"],
      "Celine Dion recorded the iconic vocal in a single demo take that ended up on the final release."
    ],
    [
      "music_britney_1998",
      "MUSIC & VIBES",
      'Which teen pop star debuted at #1 in late 1998 with "...Baby One More Time"?',
      ["Britney Spears", "Christina Aguilera", "Mandy Moore", "Jessica Simpson"],
      "Britney Spears's debut album went 14x Platinum in the US and ushered in the Y2K pop era."
    ],
    [
      "music_tupac_california",
      "MUSIC & VIBES",
      'Which West Coast hip-hop icon teamed up with Dr. Dre for the 1995-1996 anthem "California Love"?',
      ["Tupac Shakur", "Snoop Dogg", "Ice Cube", "Warren G"],
      "Tupac's 1996 double album All Eyez on Me became one of hip-hop's first Diamond-certified albums."
    ],
    [
      "music_biggie_juicy",
      "MUSIC & VIBES",
      `Which Brooklyn rapper debuted with 1994's "Ready to Die", featuring classics "Juicy" and "Big Poppa"?`,
      ["The Notorious B.I.G.", "Nas", "Jay-Z", "LL Cool J"],
      "Biggie Smalls's storytelling helped restore East Coast hip-hop to the top of the 90s charts."
    ],
    [
      "music_lauryn_hill",
      "MUSIC & VIBES",
      'After starring with the Fugees, whose 1998 solo masterpiece "The Miseducation of Lauryn Hill" became the first hip-hop Album of the Year?',
      ["Lauryn Hill", "Missy Elliott", "Mary J. Blige", "Erykah Badu"],
      "Lauryn Hill won five Grammy Awards in a single night at the 1999 ceremony."
    ],
    [
      "music_shania_twain",
      "MUSIC & VIBES",
      `Which Canadian country-pop superstar released 1997's "Come On Over", the best-selling studio album by a female artist ever?`,
      ["Shania Twain", "Faith Hill", "Reba McEntire", "LeAnn Rimes"],
      `Come On Over featured crossover smashes "Man! I Feel Like a Woman!" and "You're Still the One."`
    ],
    [
      "music_mtv_unplugged",
      "MUSIC & VIBES",
      "Which 1990s cable television concert series stripped rock bands down to acoustic guitars and intimate studio sets?",
      ["MTV Unplugged", "VH1 Storytellers", "Total Request Live", "Pop-Up Video"],
      "Nirvana, Eric Clapton, Pearl Jam, and Mariah Carey all delivered legendary MTV Unplugged sets."
    ],
    [
      "music_dr_dre_chronic",
      "MUSIC & VIBES",
      "Which 1992 Dr. Dre solo album popularized G-funk and introduced a young Snoop Dogg to the world?",
      ["The Chronic", "Doggystyle", "2001", "Illmatic"],
      "The Chronic's synth-heavy West Coast production reshaped 1990s hip-hop."
    ],
    [
      "music_santana_smooth",
      "MUSIC & VIBES",
      "Which 1999 comeback collaboration between Carlos Santana and Rob Thomas spent 12 weeks at #1 on the Billboard Hot 100?",
      ["Smooth", "Livin' la Vida Loca", "Mambo No. 5", "Maria Maria"],
      "Santana's Supernatural swept 9 Grammy Awards, including Album and Record of the Year."
    ],
    // =========================================================================
    // 90s SPORTS (36 new questions)
    // =========================================================================
    [
      "sport_barry_sanders",
      "90s SPORTS",
      "Which elusive Detroit Lions running back rushed for 2,053 yards in 1997 and won NFL MVP before retiring in 1999?",
      ["Barry Sanders", "Emmitt Smith", "Terrell Davis", "Marshall Faulk"],
      "Barry Sanders made the Pro Bowl in all 10 of his NFL seasons (1989-1998)."
    ],
    [
      "sport_brett_favre",
      "90s SPORTS",
      "Which Green Bay Packers quarterback won an unprecedented three consecutive NFL MVP awards from 1995 to 1997?",
      ["Brett Favre", "Steve Young", "John Elway", "Dan Marino"],
      "Brett Favre also led Green Bay to victory in Super Bowl XXXI in January 1997."
    ],
    [
      "sport_john_elway",
      "90s SPORTS",
      "Which Denver Broncos quarterback retired on top after winning back-to-back Super Bowls XXXII and XXXIII in 1998 and 1999?",
      ["John Elway", "Troy Aikman", "Jim Kelly", "Warren Moon"],
      "Elway was named Super Bowl XXXIII MVP in his final NFL game."
    ],
    [
      "sport_bills_four",
      "90s SPORTS",
      "Which AFC team made NFL history by reaching four consecutive Super Bowls from the 1990 to 1993 seasons?",
      ["Buffalo Bills", "Miami Dolphins", "Pittsburgh Steelers", "Kansas City Chiefs"],
      "Led by Jim Kelly, Thurman Thomas, and Bruce Smith, Buffalo's four straight AFC titles remains unmatched."
    ],
    [
      "sport_yankees_dynasty",
      "90s SPORTS",
      "Managed by Joe Torre, which MLB franchise won three World Series titles in four years (1996, 1998, 1999)?",
      ["New York Yankees", "Atlanta Braves", "Toronto Blue Jays", "Florida Marlins"],
      "The 1998 Yankees won 114 regular-season games and swept the Padres in the World Series."
    ],
    [
      "sport_blue_jays",
      "90s SPORTS",
      "Joe Carter's dramatic 1993 walk-off home run gave which Canadian MLB team back-to-back World Series titles?",
      ["Toronto Blue Jays", "Montreal Expos", "Seattle Mariners", "Minnesota Twins"],
      `"Touch 'em all, Joe!" clinched Toronto's 1992-1993 championship repeat.`
    ],
    [
      "sport_mcgwire_sosa",
      "90s SPORTS",
      "In the summer of 1998, Mark McGwire and which Chicago Cubs slugger captivated baseball by chasing Roger Maris's 61 home run record?",
      ["Sammy Sosa", "Barry Bonds", "Ken Griffey Jr.", "Frank Thomas"],
      "McGwire finished 1998 with 70 home runs while Sammy Sosa hit 66 and won NL MVP."
    ],
    [
      "sport_hakeem_rockets",
      "90s SPORTS",
      "During Michael Jordan's baseball hiatus, Hakeem Olajuwon led which NBA team to back-to-back championships in 1994 and 1995?",
      ["Houston Rockets", "New York Knicks", "Orlando Magic", "Utah Jazz"],
      'Hakeem "The Dream" Olajuwon won Finals MVP in both 1994 and 1995.'
    ],
    [
      "sport_shaq_draft",
      "90s SPORTS",
      "In 1992, which NBA franchise drafted towering LSU center Shaquille O'Neal #1 overall?",
      ["Orlando Magic", "Los Angeles Lakers", "Miami Heat", "Charlotte Hornets"],
      "Shaq won 1993 Rookie of the Year and led Orlando to the 1995 NBA Finals before joining the Lakers in 1996."
    ],
    [
      "sport_spurs_1999",
      "90s SPORTS",
      "Twin Towers Tim Duncan and David Robinson led which NBA team to its first championship in the lockout-shortened 1999 season?",
      ["San Antonio Spurs", "Indiana Pacers", "Portland Trail Blazers", "Miami Heat"],
      "Second-year forward Tim Duncan was named 1999 NBA Finals MVP."
    ],
    [
      "sport_wnba_debut",
      "90s SPORTS",
      "In 1997, which new professional women's sports league tipped off its inaugural season, with the Houston Comets winning the first title?",
      ["WNBA", "NWSL", "WTA", "LPGA"],
      "Cynthia Cooper, Sheryl Swoopes, and Tina Thompson powered Houston to four straight early WNBA titles."
    ],
    [
      "sport_pete_sampras",
      "90s SPORTS",
      "Which American tennis star won six Wimbledon men's singles titles during the 1990s and finished year-end #1 six straight times?",
      ["Pete Sampras", "Andre Agassi", "Jim Courier", "Boris Becker"],
      "Sampras's rivalries with Andre Agassi defined 1990s men's tennis."
    ],
    [
      "sport_andre_agassi",
      "90s SPORTS",
      "Known early in the decade for his neon shorts and flowing hair, which tennis star completed the Career Grand Slam at the 1999 French Open?",
      ["Andre Agassi", "Pete Sampras", "Michael Chang", "Stefan Edberg"],
      "Agassi also won Olympic gold in men's singles at the 1996 Atlanta Games."
    ],
    [
      "sport_mario_lemieux",
      "90s SPORTS",
      "Captain Mario Lemieux and young star Jaromir Jagr led which NHL team to back-to-back Stanley Cups in 1991 and 1992?",
      ["Pittsburgh Penguins", "Detroit Red Wings", "Colorado Avalanche", "Montreal Canadiens"],
      "Lemieux won the Conn Smythe Trophy as playoff MVP in both 1991 and 1992."
    ],
    [
      "sport_rangers_1994",
      "90s SPORTS",
      "In June 1994, Mark Messier guaranteed victory and ended a 54-year Stanley Cup drought for which NHL franchise?",
      ["New York Rangers", "Chicago Blackhawks", "Boston Bruins", "Toronto Maple Leafs"],
      "The Rangers defeated the Vancouver Canucks in a thrilling seven-game 1994 Stanley Cup Final."
    ],
    [
      "sport_red_wings_97_98",
      "90s SPORTS",
      "Coached by Scotty Bowman and captained by Steve Yzerman, which NHL team won back-to-back Stanley Cups in 1997 and 1998?",
      ["Detroit Red Wings", "New Jersey Devils", "Dallas Stars", "Philadelphia Flyers"],
      "Detroit's 1997 title snapped a 42-year championship drought in Hockeytown."
    ],
    [
      "sport_buster_douglas",
      "90s SPORTS",
      "In February 1990 in Tokyo, which 42-to-1 underdog pulled off boxing's biggest upset by knocking out unbeaten Mike Tyson?",
      ['James "Buster" Douglas', "Evander Holyfield", "Lennox Lewis", "Riddick Bowe"],
      "Buster Douglas's 10th-round knockout of Mike Tyson shocked the sports world."
    ],
    [
      "sport_george_foreman",
      "90s SPORTS",
      "In November 1994, who became the oldest heavyweight boxing champion in history at age 45 by knocking out Michael Moorer?",
      ["George Foreman", "Larry Holmes", "Evander Holyfield", "Mike Tyson"],
      "Foreman regained the heavyweight title 20 years after losing it to Muhammad Ali in 1974."
    ],
    [
      "sport_france_1998",
      "90s SPORTS",
      "Led by Zinedine Zidane's two headed goals in the final, which host nation won the 1998 FIFA World Cup?",
      ["France", "Brazil", "Croatia", "Netherlands"],
      "France defeated defending champions Brazil 3-0 at the Stade de France in Paris."
    ],
    [
      "sport_man_utd_treble",
      "90s SPORTS",
      "In May 1999, which English soccer club completed an iconic Treble by scoring two stoppage-time goals to win the UEFA Champions League?",
      ["Manchester United", "Arsenal", "Liverpool", "Chelsea"],
      "Teddy Sheringham and Ole Gunnar Solskjaer stunned Bayern Munich in Barcelona under Sir Alex Ferguson."
    ],
    [
      "sport_michael_johnson",
      "90s SPORTS",
      "Wearing flashy golden spikes at the 1996 Atlanta Olympics, Michael Johnson became the first man to win gold in both the 400m and what sprint?",
      ["The 200m", "The 100m", "The 800m", "The 110m hurdles"],
      "Johnson's 19.32-second 200m world record stood for 12 years."
    ],
    [
      "sport_kerri_strug",
      "90s SPORTS",
      'At the 1996 Olympics, which US gymnast landed a clutch vault on an injured ankle to seal gold for the "Magnificent Seven"?',
      ["Kerri Strug", "Shannon Miller", "Dominique Dawes", "Dominique Moceanu"],
      "Coach Bela Karolyi famously carried Kerri Strug to the medal podium afterward."
    ],
    [
      "sport_lillehammer_1994",
      "90s SPORTS",
      "Because the IOC staggered Summer and Winter Games, which Norwegian town hosted the 1994 Winter Olympics just two years after Albertville?",
      ["Lillehammer", "Nagano", "Calgary", "Oslo"],
      "Lillehammer 1994 was widely praised as one of the most picturesque Winter Olympics ever."
    ],
    [
      "sport_nagano_1998",
      "90s SPORTS",
      "Which Japanese city hosted the 1998 Winter Olympics, where snowboarding made its official Olympic debut?",
      ["Nagano", "Sapporo", "Tokyo", "Osaka"],
      "1998 was also the first Winter Olympics to include women's ice hockey, won by Team USA."
    ],
    [
      "sport_tony_hawk_900",
      "90s SPORTS",
      "At the 1999 X Games in San Francisco, skateboarding legend Tony Hawk became the first person to land what dizzying vert trick?",
      ["The 900", "The 1080", "The Double Backflip", "The Kickflip 720"],
      "Hawk spun two-and-a-half full rotations in midair on his 11th attempt to wild crowd cheers."
    ],
    [
      "sport_x_games_1995",
      "90s SPORTS",
      'Launched by ESPN in Rhode Island in 1995 as the "Extreme Games", what annual action-sports showcase became a 90s phenomenon?',
      ["The X Games", "The Gravity Cup", "The Radical Open", "The Nitro Games"],
      "Skateboarding, BMX, bungee jumping, and inline skating took center stage at the first X Games."
    ],
    [
      "sport_jeff_gordon",
      "90s SPORTS",
      "Driving the rainbow-striped #24 Chevrolet, which young NASCAR star won three Cup Series titles in 1995, 1997, and 1998?",
      ["Jeff Gordon", "Dale Earnhardt", "Rusty Wallace", "Terry Labonte"],
      "Jeff Gordon helped propel NASCAR into mainstream 1990s pop culture."
    ],
    [
      "sport_dale_earnhardt_98",
      "90s SPORTS",
      "In February 1998, NASCAR legend Dale Earnhardt finally won which crown-jewel race on his 20th attempt?",
      ["The Daytona 500", "The Indianapolis 500", "The Brickyard 400", "The Coca-Cola 600"],
      "Every crew member along pit road lined up to high-five Earnhardt after his long-awaited Daytona 500 win."
    ],
    [
      "sport_michael_schumacher",
      "90s SPORTS",
      "Driving for Benetton, which German Formula 1 driver won his first two World Championships in 1994 and 1995?",
      ["Michael Schumacher", "Ayrton Senna", "Damon Hill", "Mika Hakkinen"],
      "Schumacher later moved to Ferrari in 1996, laying the groundwork for his 2000s dynasty."
    ],
    [
      "sport_braves_1995",
      "90s SPORTS",
      "Powered by Hall of Fame pitchers Greg Maddux, Tom Glavine, and John Smoltz, which team won the 1995 World Series?",
      ["Atlanta Braves", "Cleveland Indians", "Cincinnati Reds", "San Diego Padres"],
      "The Braves won an astonishing 14 consecutive division titles starting in 1991."
    ],
    [
      "sport_christian_laettner",
      "90s SPORTS",
      'In the 1992 NCAA Tournament East Regional Final, which Duke star hit "The Shot" at the buzzer to beat Kentucky in overtime?',
      ["Christian Laettner", "Grant Hill", "Bobby Hurley", "Chris Webber"],
      "Laettner was also the sole college player selected for the 1992 USA Olympic Dream Team."
    ],
    [
      "sport_fab_five",
      "90s SPORTS",
      'Wearing baggy shorts and black socks, Chris Webber, Jalen Rose, and Juwan Howard led which college basketball team known as the "Fab Five"?',
      ["Michigan Wolverines", "UNLV Runnin' Rebels", "North Carolina Tar Heels", "Kentucky Wildcats"],
      "Michigan's all-freshman starting lineup reached back-to-back NCAA Championship games in 1992 and 1993."
    ],
    [
      "sport_deion_sanders",
      "90s SPORTS",
      'Which electrifying two-sport 90s star nicknamed "Prime Time" played in both a World Series (1992) and two Super Bowls?',
      ["Deion Sanders", "Bo Jackson", "Brian Jordan", "Danny Ainge"],
      "Deion Sanders won back-to-back Super Bowls with the 49ers (XXIX) and Cowboys (XXX)."
    ],
    [
      "sport_steve_young",
      "90s SPORTS",
      "In Super Bowl XXIX (January 1995), which 49ers quarterback threw a Super Bowl record six touchdown passes?",
      ["Steve Young", "Joe Montana", "Troy Aikman", "Drew Bledsoe"],
      'Steve Young famously shouted "Get the monkey off my back!" after leading San Francisco to a 49-26 win.'
    ],
    [
      "sport_tara_lipinski",
      "90s SPORTS",
      "At age 15, who became the youngest individual Winter Olympic gold medalist in figure skating at the 1998 Nagano Games?",
      ["Tara Lipinski", "Michelle Kwan", "Kristi Yamaguchi", "Oksana Baiul"],
      "Lipinski edged teammate Michelle Kwan in a thrilling 1998 free skate."
    ],
    [
      "sport_reggie_miller",
      "90s SPORTS",
      "During the 1995 NBA Playoffs at Madison Square Garden, which Indiana Pacers sharpshooter stunned the Knicks with 8 points in 8.9 seconds?",
      ["Reggie Miller", "Ray Allen", "John Starks", "Scottie Pippen"],
      "Reggie Miller's rapid-fire 8-point burst in Game 1 remains one of NBA playoff history's wildest finishes."
    ]
  ]);

  // src/questionPacks/tvGamesTechPop.ts
  function buildPack3(items) {
    return items.map(([id, category, prompt, options, fact]) => ({
      id,
      category,
      prompt,
      options,
      correctIndex: 0,
      fact,
      timeLimitSec: 15
    }));
  }
  var TV_GAMES_TECH_POP_PACK = buildPack3([
    // =========================================================================
    // MOVIES & TV — 90s Television (20 new questions)
    // =========================================================================
    [
      "tv_friends_cafe",
      "MOVIES & TV",
      'In the hit 1990s sitcom "Friends", what is the name of the Manhattan coffeehouse where the six pals hang out?',
      ["Central Perk", "Monk's Cafe", "The Peach Pit", "The Max"],
      "Central Perk's orange velvet sofa became one of the most recognizable sets in TV history."
    ],
    [
      "tv_seinfeld_nothing",
      "MOVIES & TV",
      'Which NBC sitcom starring Jerry, George, Elaine, and Kramer famously pitched itself as a "show about nothing"?',
      ["Seinfeld", "Frasier", "Mad About You", "NewsRadio"],
      "Over 76 million US viewers tuned in to watch the Seinfeld series finale in May 1998."
    ],
    [
      "tv_x_files",
      "MOVIES & TV",
      "FBI agents Fox Mulder and Dana Scully investigated paranormal mysteries on which iconic 1990s sci-fi series?",
      ["The X-Files", "Twin Peaks", "Sliders", "Millennium"],
      `"The Truth Is Out There" was the signature tagline of Chris Carter's hit Fox drama.`
    ],
    [
      "tv_simpsons_town",
      "MOVIES & TV",
      'In the 1990s animated juggernaut "The Simpsons", what is the name of the town where Homer and his family live?',
      ["Springfield", "Shelbyville", "Quahog", "South Park"],
      "The Simpsons became the defining animated comedy of the 1990s, winning dozens of Emmy Awards."
    ],
    [
      "tv_saved_by_bell",
      "MOVIES & TV",
      'Zack Morris, Kelly Kapowski, and A.C. Slater attended which California high school on "Saved by the Bell"?',
      ["Bayside High", "West Beverly High", "Sunnydale High", "John Adams High"],
      `Zack Morris's giant brick cell phone and "Time Out!" freezes were pure early-90s TV magic.`
    ],
    [
      "tv_buffy_town",
      "MOVIES & TV",
      `On 1997's "Buffy the Vampire Slayer", Sarah Michelle Gellar fought the forces of darkness in which California town?`,
      ["Sunnydale", "Capeside", "Twin Peaks", "Mystic Falls"],
      "Sunnydale High sat right on top of a supernatural portal known as the Hellmouth."
    ],
    [
      "tv_rugrats",
      "MOVIES & TV",
      "Which beloved 1990s Nickelodeon cartoon followed talking babies Tommy Pickles, Chuckie Finster, and Angelica?",
      ["Rugrats", "Hey Arnold!", "Doug", "Rocko's Modern Life"],
      "Rugrats debuted in 1991 and even spawned a $100M+ theatrical movie in 1998."
    ],
    [
      "tv_power_rangers",
      "MOVIES & TV",
      'Debuting in 1993, "Mighty Morphin Power Rangers" featured five teens piloting giant robotic vehicles called what?',
      ["Zords", "Mechs", "Gundams", "Titans"],
      "When combined together, the Dinozords formed the towering Megazord."
    ],
    [
      "tv_family_matters",
      "MOVIES & TV",
      'Which suspender-wearing neighbor on 90s TGIF sitcom "Family Matters" became famous for asking "Did I do that?"?',
      ["Steve Urkel", "Carlton Banks", "Joey Gladstone", "Cory Matthews"],
      "Originally written as a one-episode guest, Jaleel White's Steve Urkel became the breakout star of the show."
    ],
    [
      "tv_full_house",
      "MOVIES & TV",
      'On the San Francisco sitcom "Full House", which character was famous for the catchphrase "Have mercy!"?',
      ["Uncle Jesse", "Danny Tanner", "Joey Gladstone", "Kimmy Gibbler"],
      "John Stamos played Elvis-loving musician Jesse Katsopolis across all eight seasons."
    ],
    [
      "tv_boy_meets_world",
      "MOVIES & TV",
      'On "Boy Meets World" (1993-2000), who was the wise next-door neighbor and teacher who followed Cory and Shawn all the way to college?',
      ["Mr. Feeny", "Mr. Belding", "Mr. Turner", "Principal Skinner"],
      "William Daniels's Mr. Feeny delivered timeless life lessons every Friday night on ABC's TGIF."
    ],
    [
      "tv_er_chicago",
      "MOVIES & TV",
      "Which groundbreaking 1994 NBC medical drama set in Chicago launched George Clooney to stardom as Dr. Doug Ross?",
      ["ER", "Chicago Hope", "St. Elsewhere", "House"],
      "Created by Jurassic Park author Michael Crichton, ER won 23 Primetime Emmy Awards."
    ],
    [
      "tv_frasier_city",
      "MOVIES & TV",
      'In the 1993 "Cheers" spin-off "Frasier", Dr. Frasier Crane hosts a call-in psychiatry radio show in which city?',
      ["Seattle", "Boston", "San Francisco", "Portland"],
      "Frasier won five consecutive Emmy Awards for Outstanding Comedy Series from 1994 to 1998."
    ],
    [
      "tv_beverly_hills_90210",
      "MOVIES & TV",
      'What was the name of the retro diner where Brandon, Brenda, Dylan, and Kelly hung out on "Beverly Hills, 90210"?',
      ["The Peach Pit", "Central Perk", "Arnold's", "Luke's Diner"],
      "Beverly Hills, 90210 ran for 10 seasons from 1990 to 2000 and invented the modern teen prime-time soap."
    ],
    [
      "tv_animaniacs",
      "MOVIES & TV",
      "Which zany 1993 Steven Spielberg-produced animated series starred Yakko, Wakko, and Dot living in the Warner Bros. water tower?",
      ["Animaniacs", "Tiny Toon Adventures", "Freakazoid!", "Pinky and the Brain"],
      "Animaniacs also spun off fan-favorite lab mice Pinky and the Brain into their own show."
    ],
    [
      "tv_twin_peaks",
      "MOVIES & TV",
      `David Lynch's surreal 1990 mystery series "Twin Peaks" centered on FBI Agent Dale Cooper investigating whose murder?`,
      ["Laura Palmer", "Audrey Horne", "Donna Hayward", "Shelly Johnson"],
      `Twin Peaks's cherry pie, "damn fine coffee," and eerie mystery transformed prestige television.`
    ],
    [
      "tv_batman_tas",
      "MOVIES & TV",
      "Debuting in 1992 with a dark art-deco look, which animated series introduced fan-favorite character Harley Quinn?",
      ["Batman: The Animated Series", "X-Men: The Animated Series", "Spider-Man", "Gargoyles"],
      "Kevin Conroy and Mark Hamill voiced Batman and the Joker in the Emmy-winning classic."
    ],
    [
      "tv_bill_nye",
      "MOVIES & TV",
      "Wearing a lab coat and bow tie, who hosted the beloved 1993-1998 educational show that classrooms cheered whenever the TV cart rolled in?",
      ["Bill Nye the Science Guy", "Beakman", "Mr. Wizard", "Carl Sagan"],
      "Bill Nye the Science Guy won 19 Emmy Awards during its five-season run."
    ],
    [
      "tv_dawsons_creek",
      "MOVIES & TV",
      `Premiering in 1998 with Paula Cole's "I Don't Want to Wait", which WB teen drama was set in the fictional town of Capeside?`,
      ["Dawson's Creek", "Felicity", "Party of Five", "My So-Called Life"],
      "Dawson's Creek starred James Van Der Beek, Katie Holmes, Joshua Jackson, and Michelle Williams."
    ],
    [
      "tv_sopranos_1999",
      "MOVIES & TV",
      "Premiering on HBO in January 1999, which crime drama starred James Gandolfini as New Jersey mob boss Tony Soprano?",
      ["The Sopranos", "Oz", "The Wire", "NYPD Blue"],
      "The Sopranos kicked off television's modern golden age right at the close of the 1990s."
    ],
    // =========================================================================
    // GAMES & ARCADE (16 new questions)
    // =========================================================================
    [
      "game_snes_1991",
      "GAMES & ARCADE",
      'Which 16-bit Nintendo home console launched in North America in August 1991 bundled with "Super Mario World"?',
      ["Super Nintendo (SNES)", "Nintendo 64", "Game Boy Color", "Virtual Boy"],
      "The SNES featured Mode 7 scaling and legendary titles like A Link to the Past and Chrono Trigger."
    ],
    [
      "game_sonic_1991",
      "GAMES & ARCADE",
      "Debuting in June 1991 on the Sega Genesis, which supersonic blue mascot raced through Green Hill Zone?",
      ["Sonic the Hedgehog", "Crash Bandicoot", "Spyro the Dragon", "Mega Man"],
      `Sonic's "blast processing" speed made Sega a fierce rival to Nintendo throughout the early 90s.`
    ],
    [
      "game_street_fighter_2",
      "GAMES & ARCADE",
      "Released in arcades in 1991, which Capcom classic ignited the 1990s fighting-game boom with Ryu, Ken, and Chun-Li?",
      ["Street Fighter II", "Tekken", "Virtua Fighter", "Fatal Fury"],
      "Street Fighter II introduced combo chains and six-button arcade cabinets everywhere."
    ],
    [
      "game_mortal_kombat",
      "GAMES & ARCADE",
      'Debuting in 1992 with digitized actors and "Finish Him!" moves, which fighting game helped spark the creation of the ESRB rating system?',
      ["Mortal Kombat", "Killer Instinct", "Primal Rage", "Darkstalkers"],
      "Sub-Zero and Scorpion became instant 1990s gaming icons alongside the ESRB's launch in 1994."
    ],
    [
      "game_doom_1993",
      "GAMES & ARCADE",
      "Released as shareware in December 1993 by id Software, which Mars-set first-person shooter revolutionized PC gaming?",
      ["DOOM", "Quake", "Half-Life", "Duke Nukem 3D"],
      'DOOM popularized "deathmatch" multiplayer and custom fan-made WAD levels.'
    ],
    [
      "game_ps1_launch",
      "GAMES & ARCADE",
      "In September 1995, Sony entered the North American console market with which gray CD-ROM system?",
      ["PlayStation", "Dreamcast", "Saturn", "3DO"],
      "The original PlayStation became the first home console to ship over 100 million units."
    ],
    [
      "game_mario_64",
      "GAMES & ARCADE",
      "Launching alongside the Nintendo 64 in 1996, which groundbreaking 3D platformer let players leap into paintings inside Peach's Castle?",
      ["Super Mario 64", "Banjo-Kazooie", "Super Mario Sunshine", "Donkey Kong 64"],
      "Super Mario 64 established the template for 3D analog-stick movement and camera controls."
    ],
    [
      "game_goldeneye_007",
      "GAMES & ARCADE",
      "Which 1997 Nintendo 64 spy shooter became the undisputed king of 4-player split-screen dorm-room multiplayer?",
      ["GoldenEye 007", "Perfect Dark", "Turok", "Star Fox 64"],
      "Picking Oddjob or enabling Big Head Mode in GoldenEye 007 was peak late-90s multiplayer."
    ],
    [
      "game_ff7",
      "GAMES & ARCADE",
      "Spanning three PlayStation CDs in 1997, which RPG starred Cloud Strife, Aerith, and villain Sephiroth?",
      ["Final Fantasy VII", "Chrono Trigger", "Final Fantasy VIII", "Xenogears"],
      "Final Fantasy VII brought cinematic JRPG storytelling to millions of Western console players."
    ],
    [
      "game_ocarina_time",
      "GAMES & ARCADE",
      "Released in November 1998 for the Nintendo 64, which Legend of Zelda adventure introduced Z-targeting and Hyrule Field in 3D?",
      ["Ocarina of Time", "Majora's Mask", "A Link to the Past", "Link's Awakening"],
      "Ocarina of Time remains one of the highest-rated video games in history."
    ],
    [
      "game_pokemon_1998",
      "GAMES & ARCADE",
      "Arriving in North America on Game Boy in September 1998, which two monster-catching versions kicked off a global craze?",
      ["Pokemon Red and Blue", "Pokemon Gold and Silver", "Pokemon Ruby and Sapphire", "Pokemon Black and White"],
      "Players connected Game Boys with a physical Link Cable to trade all 151 original Pokemon."
    ],
    [
      "game_starcraft",
      "GAMES & ARCADE",
      "Released by Blizzard in 1998, which sci-fi real-time strategy hit pitted Terrans, Zerg, and Protoss against each other?",
      ["StarCraft", "Command & Conquer", "Age of Empires", "Warcraft II"],
      "StarCraft launched modern professional esports, especially in South Korea's PC bangs."
    ],
    [
      "game_half_life",
      "GAMES & ARCADE",
      "Valve's 1998 debut PC shooter starred crowbar-wielding physicist Gordon Freeman surviving a resonance cascade at Black Mesa?",
      ["Half-Life", "Unreal", "System Shock 2", "Quake II"],
      "Half-Life told its entire story seamlessly from first-person perspective with zero cutscenes."
    ],
    [
      "game_metal_gear_solid",
      "GAMES & ARCADE",
      "Directed by Hideo Kojima in 1998, which PlayStation stealth classic starred Solid Snake infiltrating Shadow Moses Island?",
      ["Metal Gear Solid", "Syphon Filter", "Tenchu", "Resident Evil 2"],
      'Boss Psycho Mantis famously "read" your PlayStation Memory Card unless you plugged your controller into Port 2!'
    ],
    [
      "game_tomb_raider",
      "GAMES & ARCADE",
      "Debuting in 1996, which 3D action-adventure series introduced archaeologist adventurer Lara Croft?",
      ["Tomb Raider", "Resident Evil", "Silent Hill", "Dino Crisis"],
      "Lara Croft became one of the most recognizable video game icons of the late 1990s."
    ],
    [
      "game_dreamcast_9999",
      "GAMES & ARCADE",
      "On the memorable date 9/9/99, Sega launched which pioneering 128-bit console with a built-in dial-up modem?",
      ["Sega Dreamcast", "Sega Saturn", "Sega Nomad", "Sega CD"],
      "Dreamcast launched with arcade-perfect Soulcalibur, Sonic Adventure, and NFL 2K."
    ],
    // =========================================================================
    // TECH & WEB (14 new questions)
    // =========================================================================
    [
      "tech_windows_95",
      "TECH & WEB",
      `Launching in August 1995 to the Rolling Stones' "Start Me Up", which operating system introduced the Start button and Taskbar?`,
      ["Windows 95", "Windows 3.1", "OS/2 Warp", "Mac OS 8"],
      "Midnight software store lines formed around the world just to buy boxed copies of Windows 95."
    ],
    [
      "tech_aol_mail",
      "TECH & WEB",
      "What cheerful three-word voice greeting welcomed millions of 1990s America Online users whenever an email arrived?",
      [`"You've got mail!"`, '"Inbox ready now!"', '"New letter here!"', '"Message unlocked!"'],
      "Voice actor Elwood Edwards recorded the phrase in 1989 on a cassette deck in his living room."
    ],
    [
      "tech_netscape",
      "TECH & WEB",
      `Released in late 1994, which dominant early web browser featured a ship's wheel icon and sparked the first "browser wars"?`,
      ["Netscape Navigator", "Mozilla Firefox", "Safari", "Opera Mini"],
      "Netscape also created JavaScript in 1995\u2014originally in just 10 days!"
    ],
    [
      "tech_google_1998",
      "TECH & WEB",
      "Founded in a Menlo Park garage in September 1998 by Larry Page and Sergey Brin, which search engine took its name from a huge number?",
      ["Google", "Yahoo!", "AltaVista", "Ask Jeeves"],
      'The name was a playful misspelling of "googol" (1 followed by 100 zeros).'
    ],
    [
      "tech_imac_g3",
      "TECH & WEB",
      "Unveiled by Apple in 1998, which all-in-one translucent Bondi Blue desktop computer ditched the floppy drive for USB?",
      ["iMac G3", "PowerBook G4", "Apple IIgs", "Mac Classic"],
      "The colorful candy-shell iMac G3 later arrived in Strawberry, Blueberry, Lime, Grape, and Tangerine."
    ],
    [
      "tech_aim_1997",
      "TECH & WEB",
      'Launched in 1997, what teen chat staple featured custom buddy-list "Away Messages" and creaking door sounds when friends signed on?',
      ["AOL Instant Messenger (AIM)", "ICQ Mail", "MSN Spaces", "Skype"],
      "Crafting a cryptic song-lyric AIM Away Message was peak late-90s digital culture."
    ],
    [
      "tech_napster_1999",
      "TECH & WEB",
      "Created by college student Shawn Fanning in 1999, which peer-to-peer MP3 sharing service shook the music industry?",
      ["Napster", "LimeWire", "Kazaa", "iTunes"],
      "At its peak, Napster had tens of millions of users trading MP3s over dorm Ethernet and dial-up."
    ],
    [
      "tech_palm_pilot",
      "TECH & WEB",
      'What 1990s pocket touchscreen organizer used a plastic stylus and "Graffiti" handwriting strokes to track contacts and calendars?',
      ["PalmPilot", "BlackBerry Curve", "iPod Touch", "Sidekick"],
      "Before smartphones, a PalmPilot clipped to your belt was the ultimate 90s business gadget."
    ],
    [
      "tech_geocities",
      "TECH & WEB",
      'Which late-90s web-hosting service let fans build free homepages packed with spinning GIFs, visitor counters, and "Under Construction" signs?',
      ["GeoCities", "MySpace", "Tumblr", "WordPress"],
      'GeoCities organized personal sites into themed "neighborhoods" like Area51, SiliconValley, and Hollywood.'
    ],
    [
      "tech_ebay_1995",
      "TECH & WEB",
      "Founded in 1995 as AuctionWeb, which online marketplace famously sold a broken laser pointer as its very first item?",
      ["eBay", "Amazon", "Craigslist", "Etsy"],
      "Pierre Omidyar's site was renamed eBay in 1997 and fueled the late-90s Beanie Baby auction boom."
    ],
    [
      "tech_amazon_books",
      "TECH & WEB",
      "When Amazon.com launched online in July 1995, what was the only product category it originally sold?",
      ["Books", "Music CDs", "VHS tapes", "Computer parts"],
      `Amazon billed itself as "Earth's Biggest Bookstore" before expanding to music and videos in 1998.`
    ],
    [
      "tech_nokia_5110",
      "TECH & WEB",
      'Which indestructible late-90s Finnish cell phone came with swappable colored faceplates and the addictive monochrome game "Snake"?',
      ["Nokia 5110", "Motorola RAZR", "Sony Walkman Phone", "BlackBerry Pearl"],
      "Nokia's classic Snake game on monochrome LCD screens ate up millions of hours in the late 90s."
    ],
    [
      "tech_zip_drive",
      "TECH & WEB",
      "Introduced by Iomega in 1994, what thick blue 100 MB removable disk bridged the gap between floppy disks and CD burners?",
      ["The Zip Disk", "The Jazz Card", "The MiniDisc", "The SD Card"],
      "A single 100 MB Zip Disk held as much data as roughly 70 standard 3.5-inch floppy disks!"
    ],
    [
      "tech_linux_1991",
      "TECH & WEB",
      "In 1991, Finnish student Linus Torvalds released the first version of which free, open-source operating system kernel?",
      ["Linux", "FreeBSD", "Solaris", "BeOS"],
      "Today, Linux powers most web servers, supercomputers, and Android devices around the world."
    ],
    // =========================================================================
    // POP CULTURE & TOYS & FADS (10 new questions)
    // =========================================================================
    [
      "pop_furby_1998",
      "TOYS & FADS",
      'Which owl-like robotic plush toy spoke "Furbish" and triggered frenzied holiday shopping lines in late 1998?',
      ["Furby", "Tickle Me Elmo", "Tamagotchi", "Giga Pet"],
      'Over 40 million Furbies were sold in their first three years, and some offices even banned them as "listening devices"!'
    ],
    [
      "pop_tickle_elmo",
      "TOYS & FADS",
      "Which giggling red plush toy sparked the biggest toy-store craze of Christmas 1996?",
      ["Tickle Me Elmo", "Teddy Ruxpin", "Cabbage Patch Kid", "Beanie Baby"],
      "Pressing Elmo's tummy three times sent him into a shaking fit of laughter."
    ],
    [
      "pop_super_soaker",
      "TOYS & FADS",
      "What iconic 1990s foam-dart blaster brand became synonymous with indoor living-room battles and bright neon darts?",
      ["Nerf", "Bop It", "Koosh", "Crossfire"],
      "The Nerf Bow 'n' Arrow (1991) and Sharpshooter (1992) kicked off the foam-dart blaster era."
    ],
    [
      "pop_lisa_frank",
      "TOYS & FADS",
      "Which artist's brand covered 1990s school folders, Trapper Keepers, and stickers with neon rainbow dolphins, unicorns, and leopards?",
      ["Lisa Frank", "Sanrio", "Keith Haring", "Paul Frank"],
      "Lisa Frank binders were the ultimate elementary-school status symbol all decade long."
    ],
    [
      "pop_dunkaroos",
      "POP CULTURE",
      "Which beloved 1990s lunchbox snack paired tiny kangaroo-shaped graham cookies with a tub of vanilla frosting and rainbow sprinkles?",
      ["Dunkaroos", "Gushers", "Fruit by the Foot", "Lunchables"],
      "Introduced in 1990, Dunkaroos were so fondly remembered that they were relaunched 30 years later."
    ],
    [
      "pop_butterfly_clips",
      "POP CULTURE",
      "What tiny colorful plastic hair accessories were clipped in rows across millions of late-90s hairstyles?",
      ["Butterfly clips", "Banana combs", "Crimping pins", "Velvet ribbons"],
      "Paired with platform sneakers and tattoo chokers, mini butterfly clips ruled 1998-1999 style."
    ],
    [
      "pop_jnco_jeans",
      "POP CULTURE",
      "Which late-90s streetwear brand was famous for ultra-wide-leg denim jeans with cuffs wide enough to swallow your sneakers?",
      ["JNCO", "FUBU", "Starter", "Cross Colours"],
      "Some JNCO styles had leg openings measuring over 40 inches around!"
    ],
    [
      "pop_starter_jacket",
      "POP CULTURE",
      "Which puffy half-zip pullover sports jacket with a giant front pouch pocket was a must-have 1990s winter fashion icon?",
      ["A Starter jacket", "A Members Only jacket", "A bomber trench", "A fleece vest"],
      "Charlotte Hornets teal-and-purple Starter jackets were everywhere in the early 90s\u2014even far from North Carolina."
    ],
    [
      "pop_magic_eye",
      "TOYS & FADS",
      "Which 1990s book series challenged people to cross their eyes at swirling patterns until a hidden 3D image popped out?",
      ["Magic Eye", "Where's Waldo?", "Goosebumps", "I Spy"],
      "Magic Eye autostereogram posters hung in malls and doctor waiting rooms throughout 1993-1995."
    ],
    [
      "pop_goosebumps",
      "POP CULTURE",
      "Written by R.L. Stine starting in 1992, which spooky children's book series had bumpy neon covers and twists on every page?",
      ["Goosebumps", "Animorphs", "Fear Street", "Scary Stories"],
      "Titles like Say Cheese and Die! and Night of the Living Dummy sold hundreds of millions of copies."
    ],
    // =========================================================================
    // SCIENCE & WORLD (6 new questions)
    // =========================================================================
    [
      "sci_euro_1999",
      "SCIENCE & WORLD",
      "Introduced as an electronic accounting currency in January 1999, what unified European currency replaced francs, marks, and lire?",
      ["The Euro", "The Sterling", "The Krone", "The ECU Note"],
      "Euro banknotes and coins entered everyday circulation three years later on January 1, 2002."
    ],
    [
      "sci_iss_1998",
      "SCIENCE & WORLD",
      "In November 1998, the launch of the Russian Zarya module began orbital assembly of what historic space outpost?",
      ["The International Space Station", "Mir", "Skylab", "Lunar Gateway"],
      "The ISS has been continuously inhabited by astronauts since November 2000."
    ],
    [
      "sci_deep_blue",
      "SCIENCE & WORLD",
      "In May 1997, IBM's chess supercomputer Deep Blue defeated which reigning World Chess Champion in a six-game match?",
      ["Garry Kasparov", "Bobby Fischer", "Anatoly Karpov", "Magnus Carlsen"],
      "Deep Blue could evaluate 200 million chess positions per second."
    ],
    [
      "sci_comet_sl9",
      "SCIENCE & WORLD",
      "In July 1994, astronomers watched in awe as fragments of Comet Shoemaker-Levy 9 slammed into which giant planet?",
      ["Jupiter", "Saturn", "Mars", "Neptune"],
      "It was the first direct observation of an extraterrestrial collision in our solar system."
    ],
    [
      "sci_exoplanet_1995",
      "SCIENCE & WORLD",
      "In 1995, astronomers Michel Mayor and Didier Queloz discovered 51 Pegasi b\u2014the first confirmed planet orbiting what?",
      ["A Sun-like star outside our solar system", "A black hole", "Halley's Comet", "The Moon"],
      "Their groundbreaking exoplanet discovery later earned the 2019 Nobel Prize in Physics."
    ],
    [
      "sci_harry_potter_1997",
      "SCIENCE & WORLD",
      "Published in the UK in June 1997, what debut fantasy novel by J.K. Rowling kicked off a global reading phenomenon?",
      ["Harry Potter and the Philosopher's Stone", "The Golden Compass", "Eragon", "The Lightning Thief"],
      `Released in the US in 1998 as "Sorcerer's Stone", it launched one of the best-selling book series ever.`
    ]
  ]);

  // src/questions.ts
  var STANDARD_QUESTIONS = [
    // TECH & WEB
    {
      id: "tech_www",
      category: "TECH & WEB",
      prompt: "In 1991, which groundbreaking global information system opened publicly to internet users?",
      options: [
        "The World Wide Web",
        "Bluetooth Wireless",
        "Fiber-Optic Satellite TV",
        "Cloud Streaming Video"
      ],
      correctIndex: 0,
      fact: "Tim Berners-Lee published the first public website in August 1991.",
      timeLimitSec: 15
    },
    {
      id: "tech_sms",
      category: "TECH & WEB",
      prompt: "What festive two-word phrase was sent in the very first SMS text message in December 1992?",
      options: ["Happy New Year", "Hello World", "Merry Christmas", "Testing 123"],
      correctIndex: 2,
      fact: 'Engineer Neil Papworth sent "Merry Christmas" over a UK cellular network in 1992.',
      timeLimitSec: 15
    },
    {
      id: "tech_dvd",
      category: "TECH & WEB",
      prompt: "Which shiny optical disc format debuted in 1996-1997 and gradually replaced VHS tapes?",
      options: ["Blu-ray Disc", "DVD", "MiniDisc", "LaserTape"],
      correctIndex: 1,
      fact: "DVDs launched in Japan in late 1996 and hit North American shelves in 1997.",
      timeLimitSec: 15
    },
    {
      id: "tech_usb",
      category: "TECH & WEB",
      prompt: 'Introduced in 1996, what does the computer port acronym "USB" stand for?',
      options: [
        "Unified Signal Bridge",
        "Universal Serial Bus",
        "Ultra Speed Bandwidth",
        "User System Bay"
      ],
      correctIndex: 1,
      fact: "USB 1.0 arrived in January 1996 to replace a tangle of serial and parallel cables.",
      timeLimitSec: 15
    },
    {
      id: "tech_mp3",
      category: "TECH & WEB",
      prompt: "Which compressed digital audio file format exploded in popularity across late-90s home PCs?",
      options: ["FLAC", "MP3", "OGG", "MIDI-X"],
      correctIndex: 1,
      fact: "MP3 shrank CD-quality tracks to roughly one-tenth their original file size.",
      timeLimitSec: 15
    },
    {
      id: "tech_y2k",
      category: "TECH & WEB",
      prompt: 'Why did the "Y2K Bug" worry computer programmers as the 1990s came to a close?',
      options: [
        "Modems could not dial 4-digit years",
        'Two-digit years might roll "99" to "00"',
        "CRT monitors would lose color sync",
        "Floppy disks expired after 1999"
      ],
      correctIndex: 1,
      fact: "Legacy software stored years as two digits, risking 2000 being misread as 1900.",
      timeLimitSec: 15
    },
    // POP CULTURE
    {
      id: "pop_vhs_rewind",
      category: "POP CULTURE",
      prompt: "What classic 3-word reminder sticker was plastered on nearly every 1990s rental VHS tape?",
      options: [
        "Keep It Reel",
        "Be Kind, Rewind",
        "Fast Forward Only",
        "Return By Midnight"
      ],
      correctIndex: 1,
      fact: "Many video stores even charged a small fee if you returned a tape un-rewound!",
      timeLimitSec: 15
    },
    {
      id: "pop_pogs",
      category: "POP CULTURE",
      prompt: "In the mid-90s schoolyard milk-cap game, what was the heavy disc used to flip a stack called?",
      options: ["A Slammer", "A Striker", "A Spinner", "A Bouncer"],
      correctIndex: 0,
      fact: "Players tossed thick plastic or metal slammers onto stacks of cardboard caps.",
      timeLimitSec: 15
    },
    {
      id: "pop_keychain_pet",
      category: "POP CULTURE",
      prompt: "What pocket-sized 1996 electronic fad had kids frantically feeding and cleaning a pixelated pet?",
      options: [
        "Digital keychain virtual pets",
        "Voice-activated robot watches",
        "Infrared trading pagers",
        "Solar pocket synthesizers"
      ],
      correctIndex: 0,
      fact: "Millions of LCD keychain virtual pets chirped inside backpacks during the late 90s.",
      timeLimitSec: 15
    },
    {
      id: "pop_slang_all_that",
      category: "POP CULTURE",
      prompt: 'In classic 1990s slang, completing the phrase "All that and a..." meant something was awesome. What finished it?',
      options: ["Bucket of fries", "Bag of chips", "Can of soda", "Stack of tapes"],
      correctIndex: 1,
      fact: '"All that and a bag of chips" was peak mid-90s praise for anything extra cool.',
      timeLimitSec: 15
    },
    {
      id: "pop_mood_rings",
      category: "POP CULTURE",
      prompt: "Which iconic 90s fashion trend paired oversized plaid flannel shirts with combat boots and ripped denim?",
      options: ["Disco Glam", "Grunge", "Vaporwave", "Synth-Goth"],
      correctIndex: 1,
      fact: "Born in the Pacific Northwest music scene, grunge dominated early-90s fashion.",
      timeLimitSec: 15
    },
    {
      id: "pop_disposable_cam",
      category: "POP CULTURE",
      prompt: "Before camera phones, what single-use 90s party staple had to be wound with a thumbwheel after every shot?",
      options: [
        "A disposable film camera",
        "A thermal sticker printer",
        "A magnetic photo floppy",
        "A pocket camcorder"
      ],
      correctIndex: 0,
      fact: "You had to drop the whole plastic camera at a 1-hour photo counter to see your pics!",
      timeLimitSec: 15
    },
    // MUSIC & VIBES
    {
      id: "music_cd_boom",
      category: "MUSIC & VIBES",
      prompt: 'During the 1990s, what portable music player featured "Anti-Skip Protection" for bumpy bus rides?',
      options: [
        "Portable CD player",
        "Reel-to-reel deck",
        "Pocket vinyl spinner",
        "Cassette boombox"
      ],
      correctIndex: 0,
      fact: "Electronic shock buffers pre-read audio into memory so footsteps would not skip tracks.",
      timeLimitSec: 15
    },
    {
      id: "music_macarena",
      category: "MUSIC & VIBES",
      prompt: "Which infectious 1996 dance craze had everyone extending arms out, flipping palms, and hopping 90 degrees?",
      options: ["The Hustle", "The Macarena", "The Charleston", "The Electric Slide"],
      correctIndex: 1,
      fact: "The Macarena spent 14 straight weeks at #1 on the US singles chart in 1996.",
      timeLimitSec: 15
    },
    {
      id: "music_grunge_city",
      category: "MUSIC & VIBES",
      prompt: "Which US city became the world capital of early-1990s alternative grunge rock?",
      options: ["Austin", "Seattle", "Miami", "Chicago"],
      correctIndex: 1,
      fact: "Seattle clubs and indie labels launched the global grunge wave in 1991.",
      timeLimitSec: 15
    },
    {
      id: "music_mixtape",
      category: "MUSIC & VIBES",
      prompt: "How did 90s teens commonly record their favorite radio hits onto a blank cassette mixtape?",
      options: [
        "Pressing Record + Play when the DJ stopped talking",
        "Downloading tracks via 3G mobile data",
        "Dragging files onto a USB flash drive",
        "Beaming songs through infrared TV remotes"
      ],
      correctIndex: 0,
      fact: "Timing the pause button right before a radio DJ spoke was a true 90s art form.",
      timeLimitSec: 15
    },
    // MOVIES & TV
    {
      id: "movie_cgi_first",
      category: "MOVIES & TV",
      prompt: "In 1995, cinema history was made with the release of the first feature-length film created entirely with what?",
      options: [
        "3D Computer Animation (CGI)",
        "Stop-motion clay",
        "Holographic projection",
        "Hand-painted glass cels"
      ],
      correctIndex: 0,
      fact: "1995 ushered in the era of full-length computer-animated feature films.",
      timeLimitSec: 15
    },
    {
      id: "movie_dinosaurs",
      category: "MOVIES & TV",
      prompt: "A 1993 blockbuster about a prehistoric theme park revolutionized visual effects by blending animatronics with what?",
      options: [
        "Photorealistic CGI creatures",
        "Infrared night-vision film",
        "Miniature paper cutouts",
        "Silent-era double exposure"
      ],
      correctIndex: 0,
      fact: "That 1993 hit broke box-office records and redefined modern visual effects.",
      timeLimitSec: 15
    },
    {
      id: "tv_channel_guide",
      category: "MOVIES & TV",
      prompt: "In the 1990s, if you missed your show listing on the scrolling cable TV Guide channel, what did you have to do?",
      options: [
        "Wait for the slow grid to scroll all the way back around",
        "Voice-search it on your smart remote",
        "Check the show on your smartwatch",
        "Press rewind on live broadcast TV"
      ],
      correctIndex: 0,
      fact: "Looking away for 5 seconds meant waiting another full 2-minute scroll loop!",
      timeLimitSec: 15
    },
    {
      id: "movie_bullet_time",
      category: "MOVIES & TV",
      prompt: 'Which iconic 1999 sci-fi film popularized "bullet time" slow-motion 360-degree camera sweeps?',
      options: [
        "A cyberpunk virtual-reality thriller",
        "A deep-sea submarine drama",
        "A medieval sword-and-sorcery epic",
        "A silent black-and-white comedy"
      ],
      correctIndex: 0,
      fact: "A ring of still cameras fired in rapid sequence created the famous frozen-time camera swirl.",
      timeLimitSec: 15
    },
    // GAMES & ARCADE
    {
      id: "games_3d_leap",
      category: "GAMES & ARCADE",
      prompt: "The mid-1990s fifth console generation marked gaming's massive leap from 2D sprites into what?",
      options: [
        "Real-time 3D polygonal graphics",
        "Virtual reality contact lenses",
        "Cloud-only server rendering",
        "Black-and-white vector oscilloscopes"
      ],
      correctIndex: 0,
      fact: "Mid-90s 32-bit and 64-bit consoles brought CD-ROM audio and real-time 3D worlds home.",
      timeLimitSec: 15
    },
    {
      id: "games_memory_card",
      category: "GAMES & ARCADE",
      prompt: "Before consoles had internal hard drives, where did late-90s players save their RPG progress?",
      options: [
        "Plug-in plastic Memory Cards",
        "Printed barcode receipts",
        "Audio cassette tapes",
        "Cloud accounts over Wi-Fi"
      ],
      correctIndex: 0,
      fact: "Managing 15 precious save blocks on a tiny plug-in memory card was serious business.",
      timeLimitSec: 15
    },
    {
      id: "games_lan_party",
      category: "GAMES & ARCADE",
      prompt: `What did late-90s PC gamers haul over to a friend's basement for an all-night "LAN Party"?`,
      options: [
        "Heavy beige tower PCs and giant CRT monitors",
        "Pocket smartphones and power banks",
        "Satellite dishes and car batteries",
        "Typewriters and fax machines"
      ],
      correctIndex: 0,
      fact: "Lugging a 40-pound CRT monitor up a flight of stairs was a rite of passage for 90s PC gaming.",
      timeLimitSec: 15
    },
    {
      id: "games_cheat_book",
      category: "GAMES & ARCADE",
      prompt: "Before online wikis, where did most 90s kids discover secret cheat codes and boss strategies?",
      options: [
        "Printed gaming magazines and cheat-code books",
        "Voice assistants on smart speakers",
        "Live video streams on mobile apps",
        "QR codes printed on cereal boxes"
      ],
      correctIndex: 0,
      fact: "Monthly strategy magazines and dog-eared cheat books were prized playground treasures.",
      timeLimitSec: 15
    },
    // SCIENCE & WORLD
    {
      id: "sci_hubble",
      category: "SCIENCE & WORLD",
      prompt: "Launched into low Earth orbit in April 1990, what famous space telescope transformed our view of the cosmos?",
      options: [
        "The Hubble Space Telescope",
        "The Voyager Probe",
        "The Kepler Observatory",
        "The Apollo Lunar Telescope"
      ],
      correctIndex: 0,
      fact: "After its 1993 mirror servicing mission, Hubble delivered iconic deep-space images.",
      timeLimitSec: 15
    },
    {
      id: "sci_dolly",
      category: "SCIENCE & WORLD",
      prompt: "Born in Scotland in 1996, what kind of animal was Dolly, the first mammal cloned from an adult cell?",
      options: ["A rabbit", "A sheep", "A golden retriever", "A dolphin"],
      correctIndex: 1,
      fact: "Dolly the sheep was born at the Roslin Institute in July 1996.",
      timeLimitSec: 15
    },
    {
      id: "sci_chunnel",
      category: "SCIENCE & WORLD",
      prompt: 'Opened in 1994, the Channel Tunnel ("Chunnel") connected Britain to which country beneath the sea?',
      options: ["Spain", "France", "Norway", "Ireland"],
      correctIndex: 1,
      fact: "At 50.45 km long, the Channel Tunnel has the longest undersea rail section in the world.",
      timeLimitSec: 15
    },
    {
      id: "sci_gps",
      category: "SCIENCE & WORLD",
      prompt: "Which global satellite navigation network reached full operational capability in the mid-1990s?",
      options: ["GPS", "5G Cellular", "RadarNet", "HyperLink"],
      correctIndex: 0,
      fact: "The 24-satellite GPS constellation reached full operational capability in 1995.",
      timeLimitSec: 15
    },
    // TOYS & FADS
    {
      id: "toys_slap_bracelet",
      category: "TOYS & FADS",
      prompt: "Which early-90s wrist accessory snapped straight into a coiled bracelet when smacked against your arm?",
      options: [
        "A slap bracelet",
        "A neon pager clip",
        "A jelly watch strap",
        "A holographic cuff"
      ],
      correctIndex: 0,
      fact: "Built around a flexible steel tape-measure strip, slap bracelets became a huge 1990 school fad.",
      timeLimitSec: 15
    },
    {
      id: "toys_plush_tags",
      category: "TOYS & FADS",
      prompt: "During the late-90s plush pellet-animal craze, what tiny cardboard detail did collectors obsessively protect in plastic cases?",
      options: [
        "The heart-shaped hang tag",
        "The stitched barcode ribbon",
        "The metallic ear bell",
        "The glow-in-the-dark nose"
      ],
      correctIndex: 0,
      fact: "Collectors bought snap-on plastic tag protectors believing mint tags would fund college tuition!",
      timeLimitSec: 15
    },
    {
      id: "toys_skip_ankle",
      category: "TOYS & FADS",
      prompt: "What 90s playground toy looped around one ankle with a tethered wheel that counted how many times you hopped over it?",
      options: [
        "An ankle skip-counter hoop",
        "A spring-loaded pogo ring",
        "A glow-rope boomerang",
        "A magnetic hopscotch disc"
      ],
      correctIndex: 0,
      fact: "Mechanical counters on the spinning wheel turned driveway skipping into fierce neighborhood high-score battles.",
      timeLimitSec: 15
    },
    {
      id: "toys_water_blaster",
      category: "TOYS & FADS",
      prompt: "Introduced in 1990, what pressurized backyard summer toy replaced tiny trigger squirt guns with pump-action streams?",
      options: [
        "Air-pressure water blasters",
        "Solar mist cannons",
        "Battery-powered foam hoses",
        "CO2 balloon launchers"
      ],
      correctIndex: 0,
      fact: "Invented by aerospace engineer Lonnie Johnson, pressurized water blasters dominated 1990s summers.",
      timeLimitSec: 15
    },
    {
      id: "toys_inflatable_chair",
      category: "TOYS & FADS",
      prompt: "What squeaky, translucent neon piece of furniture was the ultimate late-90s bedroom status symbol?",
      options: [
        "An inflatable clear vinyl chair",
        "A chrome folding hammock",
        "A velvet beanbag sofa",
        "A magnetic floating stool"
      ],
      correctIndex: 0,
      fact: "Translucent pink, lime, and blue blow-up chairs looked ultra-futuristic\u2014until they met a sharp zipper!",
      timeLimitSec: 15
    },
    {
      id: "toys_glow_stars",
      category: "TOYS & FADS",
      prompt: "What inexpensive 1990s bedroom decor turned kids' ceilings into a glowing green galaxy as soon as the lights went off?",
      options: [
        "Glow-in-the-dark plastic stars",
        "Fiber-optic ceiling tiles",
        "Laser constellation bulbs",
        "Neon chalk paint murals"
      ],
      correctIndex: 0,
      fact: "Phosphorescent plastic stars stuck up with poster putty were a fixture of 90s bedrooms everywhere.",
      timeLimitSec: 15
    },
    // MORE TECH & WEB
    {
      id: "tech_floppy_35",
      category: "TECH & WEB",
      prompt: "What was the standard storage capacity of a high-density 3.5-inch floppy disk used throughout the 1990s?",
      options: ["1.44 MB", "64 MB", "512 KB", "128 MB"],
      correctIndex: 0,
      fact: '1.44 megabytes could hold dozens of school essays\u2014and today its icon still means "Save"!',
      timeLimitSec: 15
    },
    {
      id: "tech_screensaver",
      category: "TECH & WEB",
      prompt: 'Why did 1990s desktop computers run animated "screensavers" like flying toasters or 3D pipes when left idle?',
      options: [
        "To prevent static images from burning into CRT phosphor",
        "To cool down the floppy disk drive",
        "To keep dial-up modems connected overnight",
        "To defragment the mouse trackball"
      ],
      correctIndex: 0,
      fact: "Early CRT monitors could suffer permanent ghost burn-in if a bright static screen sat too long.",
      timeLimitSec: 15
    },
    {
      id: "tech_trackball_mouse",
      category: "TECH & WEB",
      prompt: "Before optical laser mice took over, what maintenance chore kept a 1990s computer mouse rolling smoothly?",
      options: [
        "Popping out the rubber ball to clean lint off the rollers",
        "Refilling its ink-tracking cartridge",
        "Polishing the underside mirror lens",
        "Re-winding the coiled cursor spring"
      ],
      correctIndex: 0,
      fact: "Twisting open the bottom hatch to scrape dust rings off the tiny rollers was pure 90s PC care.",
      timeLimitSec: 15
    },
    {
      id: "tech_pager_code",
      category: "TECH & WEB",
      prompt: 'In 1990s belt-clip pager slang, what did sending the numeric code "143" to a friend mean?',
      options: ["I Love You", "Call Me Back", "Meet At Mall", "Running Late"],
      correctIndex: 0,
      fact: '1-4-3 matched the letter counts in "I" (1), "Love" (4), and "You" (3) on numeric pagers.',
      timeLimitSec: 15
    },
    // MORE MUSIC & VIBES
    {
      id: "music_cd_binder",
      category: "MUSIC & VIBES",
      prompt: "How did 90s drivers keep 50+ albums organized on the passenger seat without hauling bulky plastic jewel cases?",
      options: [
        "A zippered fabric CD binder",
        "A dashboard cassette carousel",
        "A magnetic glovebox rack",
        "A stack of mini-vinyl sleeves"
      ],
      correctIndex: 0,
      fact: "Flipping through a giant zippered CD wallet at a red light was the original road-trip playlist.",
      timeLimitSec: 15
    },
    {
      id: "music_hidden_track",
      category: "MUSIC & VIBES",
      prompt: "What sneaky audio surprise did many 1990s bands tuck after several minutes of silence at the end of a CD?",
      options: [
        "A secret hidden bonus track",
        "A dial-up modem wallpaper file",
        "A backward cassette rewind tone",
        "A spoken liner-notes quiz"
      ],
      correctIndex: 0,
      fact: "Leaving a CD playing past track 12 often rewarded listeners with an unlisted studio jam!",
      timeLimitSec: 15
    },
    {
      id: "music_boyband_pop",
      category: "MUSIC & VIBES",
      prompt: "Late-1990s teen pop exploded worldwide with synchronized choreography, matching outfits, and what kind of vocal groups?",
      options: [
        "Harmony boy bands and girl groups",
        "A cappella barbershop octets",
        "Solo acoustic folk trios",
        "Big-band swing orchestras"
      ],
      correctIndex: 0,
      fact: "Tight multi-part harmonies and slick music video dance routines ruled late-90s pop radio.",
      timeLimitSec: 15
    },
    {
      id: "music_boombox_pencil",
      category: "MUSIC & VIBES",
      prompt: "When a cassette player chewed up your favorite tape in the 90s, what desk tool was famously used to wind the ribbon back in?",
      options: [
        "A hexagonal #2 pencil",
        "A plastic ruler edge",
        "A bent paperclip hook",
        "A rubber pink eraser"
      ],
      correctIndex: 0,
      fact: "A standard pencil fit right into the cassette spool teeth so you could spin loose tape tight again.",
      timeLimitSec: 15
    },
    // MORE MOVIES & TV
    {
      id: "tv_vcr_clock",
      category: "MOVIES & TV",
      prompt: "What eternally blinking green display on 1990s living-room VCRs became a running joke in almost every household?",
      options: ["12:00", "00:00", "99:99", "88:88"],
      correctIndex: 0,
      fact: 'After any brief power flicker, setting the VCR clock was so tedious most families let "12:00" blink forever.',
      timeLimitSec: 15
    },
    {
      id: "tv_after_school",
      category: "MOVIES & TV",
      prompt: "In the 1990s, how did fans make sure they didn't miss their favorite weekly sitcom while away from home?",
      options: [
        "Programming a blank VHS tape on a timer VCR",
        "Streaming the episode on a tablet later",
        "Downloading a podcast recap",
        "Pausing live broadcast cable for 3 hours"
      ],
      correctIndex: 0,
      fact: "Setting the VCR timer to the right channel and speed (SP vs. SLP) was high-stakes 90s engineering.",
      timeLimitSec: 15
    },
    {
      id: "movie_disaster_boom",
      category: "MOVIES & TV",
      prompt: "The late 1990s saw a massive wave of summer blockbuster spectacles centered on tornadoes, asteroids, and what?",
      options: [
        "High-budget disaster epics",
        "Silent slapstick shorts",
        "Black-and-white courtroom plays",
        "3D claymation musicals"
      ],
      correctIndex: 0,
      fact: "Advancing digital effects made 1996-1998 the golden age of big-screen disaster blockbusters.",
      timeLimitSec: 15
    },
    {
      id: "tv_infomercial",
      category: "MOVIES & TV",
      prompt: "Late-night 1990s cable television was packed with 30-minute product pitches famous for what classic catchphrase?",
      options: [
        `"But wait \u2014 there's more!"`,
        '"Swipe up to subscribe!"',
        '"Tap the link in bio!"',
        '"Scan this QR code now!"'
      ],
      correctIndex: 0,
      fact: 'Toll-free 1-800 hotlines and "Set it and forget it!" kitchen gadgets defined 2 AM 90s TV.',
      timeLimitSec: 15
    },
    // MORE GAMES & ARCADE
    {
      id: "games_split_screen",
      category: "GAMES & ARCADE",
      prompt: "During a 4-player 1990s couch multiplayer match on one CRT TV, what unwritten rule did everyone accuse their friends of breaking?",
      options: [
        "Screen-peeking at another player's quadrant",
        "Using voice chat on a wireless headset",
        "Lag-switching the fiber router",
        "Downloading patch notes mid-match"
      ],
      correctIndex: 0,
      fact: 'Four tiny corners on a 20-inch CRT meant "No screen-looking!" echoed across every 90s living room.',
      timeLimitSec: 15
    },
    {
      id: "games_quarter_line",
      category: "GAMES & ARCADE",
      prompt: 'In a bustling 1990s arcade, how did you silently call "next game" on a crowded fighting-game cabinet?',
      options: [
        "Placing your quarter on the monitor bezel",
        "Scanning your arcade app QR badge",
        "Signing a digital waitlist tablet",
        "Tapping the coin return three times"
      ],
      correctIndex: 0,
      fact: "A row of quarters lined up along the glass bezel was the universal arcade queue system.",
      timeLimitSec: 15
    },
    {
      id: "games_demo_disc",
      category: "GAMES & ARCADE",
      prompt: "How did many late-90s console players test-drive upcoming games before buying them at the store?",
      options: [
        "Playable CD demo discs packed inside magazines",
        "Free weekend cloud-streaming trials",
        "Instant digital storefront downloads",
        "QR codes printed on soda cans"
      ],
      correctIndex: 0,
      fact: "Kids replayed the same single level on a magazine demo disc dozens of times!",
      timeLimitSec: 15
    },
    // MORE POP CULTURE & SCIENCE
    {
      id: "pop_clear_beverages",
      category: "POP CULTURE",
      prompt: "In the early 1990s, a quirky marketing craze briefly turned colas, dish soaps, and even electronics what visual style?",
      options: [
        "Crystal-clear and transparent",
        "Matte chalkboard black",
        "Brushed copper steampunk",
        "Camouflage velvet"
      ],
      correctIndex: 0,
      fact: 'From clear cola to see-through landline phones, "transparent" meant ultra-modern in 1992-1993.',
      timeLimitSec: 15
    },
    {
      id: "pop_slang_talk_hand",
      category: "POP CULTURE",
      prompt: "Which sassy 1990s comeback came with an outstretched palm held up to stop an argument?",
      options: [
        '"Talk to the hand!"',
        '"Check the feed!"',
        '"Mute the mic!"',
        '"Drop the pin!"'
      ],
      correctIndex: 0,
      fact: `"Talk to the hand, 'cause the face ain't listenin'!" was peak mid-90s playground sass.`,
      timeLimitSec: 15
    },
    {
      id: "sci_mars_rover",
      category: "SCIENCE & WORLD",
      prompt: "In July 1997, what shoebox-sized robotic rover became the first wheeled vehicle to rove across the surface of Mars?",
      options: ["Sojourner", "Curiosity", "Perseverance", "Voyager"],
      correctIndex: 0,
      fact: "Carried by Mars Pathfinder, Sojourner rolled onto Martian soil in 1997 and operated for 83 sols!",
      timeLimitSec: 15
    },
    // 90s MOVIES
    {
      id: "movie_jurassic_park",
      category: "90s MOVIES",
      prompt: `In Steven Spielberg's 1993 blockbuster "Jurassic Park", what is the name of the fictional island where the dinosaur park is built?`,
      options: ["Isla Nublar", "Skull Island", "Isla Sorna", "Amity Island"],
      correctIndex: 0,
      fact: "Isla Nublar hosted the original park in Jurassic Park (1993), while Isla Sorna appeared in the 1997 sequel.",
      timeLimitSec: 15
    },
    {
      id: "movie_pulp_fiction",
      category: "90s MOVIES",
      prompt: "Which 1994 Quentin Tarantino crime film weaves together stories of hitmen, a boxer, and a mysterious glowing briefcase?",
      options: ["Pulp Fiction", "Reservoir Dogs", "Goodfellas", "Heat"],
      correctIndex: 0,
      fact: "Pulp Fiction won the Palme d'Or at Cannes and the Academy Award for Best Original Screenplay.",
      timeLimitSec: 15
    },
    {
      id: "movie_the_matrix",
      category: "90s MOVIES",
      prompt: 'In the 1999 sci-fi hit "The Matrix", which colored pill does Morpheus offer Neo to learn the truth about reality?',
      options: ["The Red Pill", "The Blue Pill", "The Green Pill", "The Silver Pill"],
      correctIndex: 0,
      fact: "Taking the blue pill returns Neo to his old life, while the red pill shows how deep the rabbit hole goes.",
      timeLimitSec: 15
    },
    {
      id: "movie_toy_story",
      category: "90s MOVIES",
      prompt: 'Released in 1995, "Toy Story" follows Woody the cowboy and which newly arrived space-ranger action figure?',
      options: ["Buzz Lightyear", "Captain Comet", "Rex Ranger", "Astro Boy"],
      correctIndex: 0,
      fact: "Toy Story (1995) was Pixar's debut feature and the first entirely computer-animated feature film.",
      timeLimitSec: 15
    },
    {
      id: "movie_titanic",
      category: "90s MOVIES",
      prompt: `James Cameron's 1997 epic "Titanic" won how many Academy Awards, tying the all-time Oscar record?`,
      options: ["11 Oscars", "7 Oscars", "9 Oscars", "14 Oscars"],
      correctIndex: 0,
      fact: "Titanic swept 11 Oscars including Best Picture and Best Director, tying Ben-Hur's 1959 record.",
      timeLimitSec: 15
    },
    {
      id: "movie_clueless",
      category: "90s MOVIES",
      prompt: `Which 1995 teen comedy starring Alicia Silverstone as Beverly Hills matchmaker Cher Horowitz is loosely based on Jane Austen's "Emma"?`,
      options: ["Clueless", "10 Things I Hate About You", "She's All That", "Can't Hardly Wait"],
      correctIndex: 0,
      fact: 'Written and directed by Amy Heckerling, Clueless popularized "As if!" and 90s plaid fashion.',
      timeLimitSec: 15
    },
    {
      id: "movie_fargo",
      category: "90s MOVIES",
      prompt: `The Coen brothers' 1996 dark comedy crime thriller "Fargo" features a pregnant police chief from which snowy state?`,
      options: ["Minnesota", "Montana", "Wisconsin", "Michigan"],
      correctIndex: 0,
      fact: "Frances McDormand won the Best Actress Oscar for playing Brainerd, Minnesota police chief Marge Gunderson.",
      timeLimitSec: 15
    },
    {
      id: "movie_goodfellas",
      category: "90s MOVIES",
      prompt: `Martin Scorsese's 1990 mob classic "Goodfellas" chronicles the rise and fall of which real-life mafia associate?`,
      options: ["Henry Hill", "Tony Montana", "Michael Corleone", "Frank Costello"],
      correctIndex: 0,
      fact: "Ray Liotta portrayed Henry Hill alongside Robert De Niro and Joe Pesci, who won Best Supporting Actor.",
      timeLimitSec: 15
    },
    {
      id: "movie_shawshank",
      category: "90s MOVIES",
      prompt: "Which 1994 prison drama based on a Stephen King novella stars Tim Robbins as banker Andy Dufresne?",
      options: ["The Shawshank Redemption", "The Green Mile", "Con Air", "The Fugitive"],
      correctIndex: 0,
      fact: "Though modest at the box office in 1994, The Shawshank Redemption became a massive VHS rental phenomenon.",
      timeLimitSec: 15
    },
    {
      id: "movie_forrest_gump",
      category: "90s MOVIES",
      prompt: "Which 1994 Best Picture winner opens with a white feather floating through the air onto a bus-stop bench in Savannah, Georgia?",
      options: ["Forrest Gump", "Saving Private Ryan", "Apollo 13", "Big"],
      correctIndex: 0,
      fact: "Forrest Gump won six Academy Awards, including Best Picture, Best Director, and Best Actor.",
      timeLimitSec: 15
    },
    {
      id: "movie_home_alone",
      category: "90s MOVIES",
      prompt: 'In the 1990 holiday comedy "Home Alone", what nickname do burglars Harry and Marv give themselves?',
      options: ["The Wet Bandits", "The Frosty Crooks", "The Midnight Burglars", "The Chimney Gang"],
      correctIndex: 0,
      fact: 'Marv insists on leaving the water running in every house they rob\u2014making them the "Wet Bandits."',
      timeLimitSec: 15
    },
    {
      id: "movie_silence_lambs",
      category: "90s MOVIES",
      prompt: 'Which 1991 psychological thriller became only the third film ever to sweep all five major "Big Five" Oscars?',
      options: ["The Silence of the Lambs", "Se7en", "Misery", "Cape Fear"],
      correctIndex: 0,
      fact: "The Silence of the Lambs won Best Picture, Director, Actor, Actress, and Adapted Screenplay in 1992.",
      timeLimitSec: 15
    },
    // 90s ACTORS
    {
      id: "actor_tom_hanks",
      category: "90s ACTORS",
      prompt: 'Which actor won back-to-back Best Actor Oscars in the 1990s for "Philadelphia" (1993) and "Forrest Gump" (1994)?',
      options: ["Tom Hanks", "Kevin Costner", "Denzel Washington", "Robin Williams"],
      correctIndex: 0,
      fact: "Tom Hanks joined Spencer Tracy as only the second actor in history to win consecutive Best Actor Oscars.",
      timeLimitSec: 15
    },
    {
      id: "actor_sandra_bullock",
      category: "90s ACTORS",
      prompt: 'Which actress broke out in 1994 playing Annie Porter, the passenger who keeps a booby-trapped bus above 50 mph in "Speed"?',
      options: ["Sandra Bullock", "Meg Ryan", "Cameron Diaz", "Drew Barrymore"],
      correctIndex: 0,
      fact: "Speed propelled Sandra Bullock into 90s A-list stardom alongside hits like While You Were Sleeping.",
      timeLimitSec: 15
    },
    {
      id: "actor_will_smith",
      category: "90s ACTORS",
      prompt: 'Before saving Earth in "Independence Day" (1996) and "Men in Black" (1997), Will Smith starred in which iconic 90s sitcom?',
      options: ["The Fresh Prince of Bel-Air", "Family Matters", "Martin", "Living Single"],
      correctIndex: 0,
      fact: "The Fresh Prince of Bel-Air ran for six seasons from 1990 to 1996 and launched Will Smith's film career.",
      timeLimitSec: 15
    },
    {
      id: "actor_julia_roberts",
      category: "90s ACTORS",
      prompt: `Which actress became a top 1990s rom-com box-office star with "Pretty Woman", "My Best Friend's Wedding", and "Notting Hill"?`,
      options: ["Julia Roberts", "Nicole Kidman", "Michelle Pfeiffer", "Winona Ryder"],
      correctIndex: 0,
      fact: "Pretty Woman (1990) earned Julia Roberts an Oscar nomination and cemented her as a decade-defining star.",
      timeLimitSec: 15
    },
    {
      id: "actor_keanu_reeves",
      category: "90s ACTORS",
      prompt: 'Which 1990s action star played FBI agent Johnny Utah in "Point Break", Jack Traven in "Speed", and Neo in "The Matrix"?',
      options: ["Keanu Reeves", "Nicolas Cage", "Brad Pitt", "Christian Slater"],
      correctIndex: 0,
      fact: "Keanu Reeves anchored three of the 1990s' most influential action classics across the whole decade.",
      timeLimitSec: 15
    },
    {
      id: "actor_leo_dicaprio",
      category: "90s ACTORS",
      prompt: 'Before "Titanic" (1997), Leonardo DiCaprio earned his first Oscar nomination for which 1993 drama opposite Johnny Depp?',
      options: ["What's Eating Gilbert Grape", "The Basketball Diaries", "Romeo + Juliet", "The Quick and the Dead"],
      correctIndex: 0,
      fact: "At age 19, DiCaprio received a Best Supporting Actor nomination for playing Arnie Grape.",
      timeLimitSec: 15
    },
    {
      id: "actor_jim_carrey",
      category: "90s ACTORS",
      prompt: 'In a historic 1994 comedy streak, Jim Carrey starred in "Ace Ventura", "Dumb and Dumber", and which green-faced comedy?',
      options: ["The Mask", "Liar Liar", "The Cable Guy", "Batman Forever"],
      correctIndex: 0,
      fact: "All three 1994 Jim Carrey comedies became massive box-office smashes in a single calendar year.",
      timeLimitSec: 15
    },
    {
      id: "actor_denzel_washington",
      category: "90s ACTORS",
      prompt: 'Which acclaimed actor earned 1990s Oscar nominations for playing "Malcolm X" (1992) and boxer Rubin Carter in "The Hurricane" (1999)?',
      options: ["Denzel Washington", "Morgan Freeman", "Samuel L. Jackson", "Laurence Fishburne"],
      correctIndex: 0,
      fact: "Denzel Washington also headlined 90s hits like Philadelphia, Crimson Tide, and The Pelican Brief.",
      timeLimitSec: 15
    },
    {
      id: "actor_robin_williams",
      category: "90s ACTORS",
      prompt: `Which beloved actor voiced the Genie in 1992's "Aladdin" and won a 1998 Best Supporting Actor Oscar for "Good Will Hunting"?`,
      options: ["Robin Williams", "Steve Martin", "Bill Murray", "Eddie Murphy"],
      correctIndex: 0,
      fact: "Robin Williams also starred in 90s favorites Hook, Mrs. Doubtfire, and Jumanji.",
      timeLimitSec: 15
    },
    {
      id: "actor_jodie_foster",
      category: "90s ACTORS",
      prompt: `Which actress won her second Academy Award for portraying FBI trainee Clarice Starling in 1991's "The Silence of the Lambs"?`,
      options: ["Jodie Foster", "Sigourney Weaver", "Meryl Streep", "Demi Moore"],
      correctIndex: 0,
      fact: "Jodie Foster won Best Actress at age 29, following her earlier win for The Accused.",
      timeLimitSec: 15
    },
    {
      id: "actor_samuel_l_jackson",
      category: "90s ACTORS",
      prompt: `Which actor delivered the unforgettable Ezekiel 25:17 speech as hitman Jules Winnfield in 1994's "Pulp Fiction"?`,
      options: ["Samuel L. Jackson", "Ving Rhames", "Wesley Snipes", "Danny Glover"],
      correctIndex: 0,
      fact: "Samuel L. Jackson earned a Best Supporting Actor Oscar nomination and became one of cinema's top stars.",
      timeLimitSec: 15
    },
    {
      id: "actor_kate_winslet",
      category: "90s ACTORS",
      prompt: `Which British actress starred opposite Leonardo DiCaprio as Rose DeWitt Bukater in 1997's "Titanic"?`,
      options: ["Kate Winslet", "Gwyneth Paltrow", "Claire Danes", "Rachel Weisz"],
      correctIndex: 0,
      fact: "At 22, Kate Winslet became the youngest person at the time to receive two Oscar nominations.",
      timeLimitSec: 15
    },
    // 90s BANDS
    {
      id: "band_nirvana",
      category: "90s BANDS",
      prompt: `Which Seattle grunge trio's 1991 album "Nevermind" featured "Smells Like Teen Spirit" and reshaped rock radio?`,
      options: ["Nirvana", "Soundgarden", "Alice in Chains", "Mudhoney"],
      correctIndex: 0,
      fact: "Kurt Cobain, Krist Novoselic, and Dave Grohl catapulted alternative rock into the 1990s mainstream.",
      timeLimitSec: 15
    },
    {
      id: "band_pearl_jam",
      category: "90s BANDS",
      prompt: 'Led by frontman Eddie Vedder, which Seattle band released the landmark 1991 debut album "Ten" featuring "Alive" and "Jeremy"?',
      options: ["Pearl Jam", "Stone Temple Pilots", "Foo Fighters", "Smashing Pumpkins"],
      correctIndex: 0,
      fact: "Ten stayed on the Billboard 200 for nearly five years and went 13x Platinum in the United States.",
      timeLimitSec: 15
    },
    {
      id: "band_tlc",
      category: "90s BANDS",
      prompt: 'Which iconic 1990s R&B and hip-hop trio scored massive #1 hits with "Waterfalls", "Creep", and "No Scrubs"?',
      options: ["TLC", "En Vogue", "SWV", "Salt-N-Pepa"],
      correctIndex: 0,
      fact: "T-Boz, Left Eye, and Chilli's 1994 album CrazySexyCool became the first girl-group album certified Diamond in the US.",
      timeLimitSec: 15
    },
    {
      id: "band_spice_girls",
      category: "90s BANDS",
      prompt: 'Which British pop quintet championed "Girl Power" and topped charts in over 30 countries with their 1996 debut single "Wannabe"?',
      options: ["Spice Girls", "All Saints", "B*Witched", "Ace of Base"],
      correctIndex: 0,
      fact: "Scary, Sporty, Baby, Ginger, and Posh became the best-selling girl group of all time.",
      timeLimitSec: 15
    },
    {
      id: "band_backstreet_boys",
      category: "90s BANDS",
      prompt: 'Which Orlando-formed vocal group released the 1999 blockbuster album "Millennium", led by the smash "I Want It That Way"?',
      options: ["Backstreet Boys", "*NSYNC", "98 Degrees", "Boyz II Men"],
      correctIndex: 0,
      fact: "Millennium sold over 1.13 million copies in its first US week\u2014a record at the time.",
      timeLimitSec: 15
    },
    {
      id: "band_green_day",
      category: "90s BANDS",
      prompt: 'Which California punk-rock trio broke into the mainstream in 1994 with the Diamond-selling album "Dookie" and "Basket Case"?',
      options: ["Green Day", "Blink-182", "The Offspring", "Rancid"],
      correctIndex: 0,
      fact: "Dookie won the Grammy for Best Alternative Music Performance and revived pop-punk worldwide.",
      timeLimitSec: 15
    },
    {
      id: "band_no_doubt",
      category: "90s BANDS",
      prompt: `Fronted by Gwen Stefani, which ska-punk band topped charts worldwide with the 1996 breakup ballad "Don't Speak"?`,
      options: ["No Doubt", "Sublime", "Garbage", "The Cranberries"],
      correctIndex: 0,
      fact: "No Doubt's 1995 album Tragic Kingdom sold over 16 million copies globally.",
      timeLimitSec: 15
    },
    {
      id: "band_radiohead",
      category: "90s BANDS",
      prompt: 'Which English rock band followed up their hit "Creep" with the critically acclaimed 1997 album "OK Computer"?',
      options: ["Radiohead", "Blur", "Pulp", "The Verve"],
      correctIndex: 0,
      fact: "OK Computer was later inducted into the US Library of Congress National Recording Registry.",
      timeLimitSec: 15
    },
    {
      id: "band_oasis",
      category: "90s BANDS",
      prompt: 'Led by brothers Noel and Liam Gallagher, which Manchester Britpop band released the 1995 anthem "Wonderwall"?',
      options: ["Oasis", "Blur", "Suede", "Supergrass"],
      correctIndex: 0,
      fact: "(What's the Story) Morning Glory? became one of the best-selling albums in UK chart history.",
      timeLimitSec: 15
    },
    {
      id: "band_boyz_ii_men",
      category: "90s BANDS",
      prompt: `Which Philadelphia R&B vocal quartet dominated 1990s charts with "End of the Road" and "I'll Make Love to You"?`,
      options: ["Boyz II Men", "Jodeci", "New Edition", "Blackstreet"],
      correctIndex: 0,
      fact: "Boyz II Men spent a combined 50 weeks at #1 on the Billboard Hot 100 during the 1990s.",
      timeLimitSec: 15
    },
    {
      id: "band_wu_tang",
      category: "90s BANDS",
      prompt: 'Which Staten Island hip-hop collective shook up 1993 rap with "Enter the Wu-Tang (36 Chambers)" and "C.R.E.A.M."?',
      options: ["Wu-Tang Clan", "A Tribe Called Quest", "OutKast", "Public Enemy"],
      correctIndex: 0,
      fact: "The nine-member crew launched solo careers for RZA, Method Man, Ghostface Killah, Raekwon, and more.",
      timeLimitSec: 15
    },
    {
      id: "band_weezer",
      category: "90s BANDS",
      prompt: `Which alt-rock band debuted in 1994 with the self-titled "Blue Album", featuring "Buddy Holly" and "Say It Ain't So"?`,
      options: ["Weezer", "Pavement", "Third Eye Blind", "Beck"],
      correctIndex: 0,
      fact: `Spike Jonze's retro music video for "Buddy Holly" was even bundled on the Windows 95 CD-ROM!`,
      timeLimitSec: 15
    },
    // 90s SPORTS
    {
      id: "sport_jordan_bulls",
      category: "90s SPORTS",
      prompt: "How many NBA championships did Michael Jordan and the Chicago Bulls win during the 1990s?",
      options: ["6 championships", "4 championships", "5 championships", "8 championships"],
      correctIndex: 0,
      fact: "The Bulls completed two iconic three-peats (1991-1993 and 1996-1998), with Jordan winning all 6 Finals MVPs.",
      timeLimitSec: 15
    },
    {
      id: "sport_dream_team",
      category: "90s SPORTS",
      prompt: "At the 1992 Barcelona Olympics, what nickname was given to the star-studded USA Men's Basketball team featuring Jordan, Magic, and Bird?",
      options: ["The Dream Team", "The Gold Squad", "The Fab Five", "The All-Star Express"],
      correctIndex: 0,
      fact: "The 1992 Dream Team was the first US Olympic roster with active NBA players and won by an average of 43.8 points.",
      timeLimitSec: 15
    },
    {
      id: "sport_wayne_gretzky",
      category: "90s SPORTS",
      prompt: "In 1994, hockey legend Wayne Gretzky broke Gordie Howe's NHL record for career goals while playing for which team?",
      options: ["Los Angeles Kings", "Edmonton Oilers", "New York Rangers", "St. Louis Blues"],
      correctIndex: 0,
      fact: "Gretzky scored goal #802 as a King in March 1994 and retired in 1999 with 894 regular-season goals.",
      timeLimitSec: 15
    },
    {
      id: "sport_1996_olympics",
      category: "90s SPORTS",
      prompt: "Which US city hosted the Centennial 1996 Summer Olympic Games, where Kerri Strug vaulted on an injured ankle and Michael Johnson won double gold?",
      options: ["Atlanta", "Los Angeles", "Chicago", "Miami"],
      correctIndex: 0,
      fact: "Muhammad Ali lit the Olympic cauldron in Atlanta, and Michael Johnson shattered the 200m world record in 19.32s.",
      timeLimitSec: 15
    },
    {
      id: "sport_1999_wwc",
      category: "90s SPORTS",
      prompt: "Which US soccer star famously celebrated after scoring the winning penalty kick in the 1999 Women's World Cup Final?",
      options: ["Brandi Chastain", "Mia Hamm", "Abby Wambach", "Kristine Lilly"],
      correctIndex: 0,
      fact: "Over 90,000 fans packed the Rose Bowl in Pasadena as the USWNT defeated China in a dramatic shootout.",
      timeLimitSec: 15
    },
    {
      id: "sport_ken_griffey",
      category: "90s SPORTS",
      prompt: "Famous for his sweet left-handed swing and backwards cap, Ken Griffey Jr. spent the 1990s starring in center field for which MLB team?",
      options: ["Seattle Mariners", "Cincinnati Reds", "New York Yankees", "Atlanta Braves"],
      correctIndex: 0,
      fact: "Griffey Jr. won 10 straight Gold Gloves in the 1990s and was the unanimous 1997 AL MVP.",
      timeLimitSec: 15
    },
    {
      id: "sport_cowboys_90s",
      category: "90s SPORTS",
      prompt: "Led by Troy Aikman, Emmitt Smith, and Michael Irvin, which NFL franchise won three Super Bowls in four seasons during the 1990s?",
      options: ["Dallas Cowboys", "San Francisco 49ers", "Green Bay Packers", "Denver Broncos"],
      correctIndex: 0,
      fact: "The Cowboys captured Super Bowls XXVII, XXVIII, and XXX between January 1993 and January 1996.",
      timeLimitSec: 15
    },
    {
      id: "sport_bulls_72",
      category: "90s SPORTS",
      prompt: "During the 1995-96 NBA season, the Chicago Bulls set a then-NBA record with how many regular-season wins?",
      options: ["72 wins", "69 wins", "70 wins", "66 wins"],
      correctIndex: 0,
      fact: "The 72-10 Bulls record stood for 20 years until the 2015-16 Golden State Warriors won 73 games.",
      timeLimitSec: 15
    },
    {
      id: "sport_tiger_masters",
      category: "90s SPORTS",
      prompt: "In April 1997, a 21-year-old Tiger Woods won his first Masters Tournament at Augusta National by a record margin of how many strokes?",
      options: ["12 strokes", "5 strokes", "8 strokes", "15 strokes"],
      correctIndex: 0,
      fact: "Tiger Woods finished at 18-under 270, becoming the youngest Masters champion in history.",
      timeLimitSec: 15
    },
    {
      id: "sport_cal_ripken",
      category: "90s SPORTS",
      prompt: "In September 1995, Baltimore Orioles shortstop Cal Ripken Jr. broke Lou Gehrig's record by playing in his 2,131st consecutive what?",
      options: ["MLB game", "Inning pitched", "Hit streak", "Home run derby"],
      correctIndex: 0,
      fact: `Ripken's "Iron Man" streak eventually reached 2,632 consecutive games before he sat out in 1998.`,
      timeLimitSec: 15
    },
    {
      id: "sport_1994_world_cup",
      category: "90s SPORTS",
      prompt: "Which country won the 1994 FIFA World Cup hosted in the United States, defeating Italy in the final's first-ever penalty shootout?",
      options: ["Brazil", "Germany", "Argentina", "France"],
      correctIndex: 0,
      fact: "Brazil claimed their fourth World Cup trophy at the Rose Bowl in Pasadena, California.",
      timeLimitSec: 15
    },
    {
      id: "sport_steffi_graf",
      category: "90s SPORTS",
      prompt: "Which tennis superstar won 14 of her 22 Grand Slam singles titles during the 1990s, including three straight Wimbledons from 1991 to 1993?",
      options: ["Steffi Graf", "Monica Seles", "Martina Hingis", "Venus Williams"],
      correctIndex: 0,
      fact: "Steffi Graf spent a record 377 total weeks ranked World No. 1 before retiring in 1999.",
      timeLimitSec: 15
    },
    ...MOVIES_AND_ACTORS_PACK,
    ...MUSIC_AND_SPORTS_PACK,
    ...TV_GAMES_TECH_POP_PACK
  ];
  var AUDIO_CHALLENGE_QUESTIONS = [
    {
      id: "audio_sitcom",
      category: "AUDIO CHALLENGE",
      prompt: "LISTEN UP! Which iconic 1990s TV archetype does this funky slap-bass jingle belong to?",
      options: [
        "A Prime-Time Family Sitcom Intro",
        "A Late-Night Weather Forecast",
        "A Midnight Horror Anthology",
        "A 16-Bit Space Shooter Boss"
      ],
      correctIndex: 0,
      fact: "Bouncy FM slap bass and brass stabs were the signature sound of 90s network sitcoms!",
      audioClip: "sitcom_slap_bass",
      timeLimitSec: 20
    },
    {
      id: "audio_platformer",
      category: "AUDIO CHALLENGE",
      prompt: "NAME THAT 90s VIBE! Where would you hear this upbeat 16-bit chiptune groove?",
      options: [
        "A 16-Bit Side-Scrolling Platformer",
        "A Courtroom Drama Closing Theme",
        "A Slow-Dance Prom Ballad",
        "A Morning News Traffic Report"
      ],
      correctIndex: 0,
      fact: "Bright pulse-wave leads and brisk triangle basslines defined golden-era 16-bit stages.",
      audioClip: "platformer_16bit",
      timeLimitSec: 20
    },
    {
      id: "audio_paranormal",
      category: "AUDIO CHALLENGE",
      prompt: "TUNE IN! This eerie whistling synth motif fits which classic 1990s television genre?",
      options: [
        "A Saturday Morning Cooking Show",
        "A Late-Night Sci-Fi Conspiracy Show",
        "An Extreme Skateboarding Commercial",
        "A Daytime Quiz Show Bonus Round"
      ],
      correctIndex: 1,
      fact: "Echoing sine whistles and minor pads set the spooky tone for 90s paranormal TV.",
      audioClip: "paranormal_mystery",
      timeLimitSec: 20
    },
    {
      id: "audio_dialup",
      category: "AUDIO CHALLENGE",
      prompt: "RETRO SOUND CHECK! What unforgettable 1990s tech ritual made a screechy handshake like this?",
      options: [
        "A 56K Dial-Up Internet Modem",
        "A Microwave Popcorn Timer",
        "A Cassette Tape Auto-Reverse",
        "A Pinball Tilt Alarm"
      ],
      correctIndex: 0,
      fact: "Those chirps and static bursts negotiated data rates over standard home phone lines!",
      audioClip: "dialup_handshake",
      timeLimitSec: 20
    },
    {
      id: "audio_cartoon",
      category: "AUDIO CHALLENGE",
      prompt: "CRANK THE VOLUME! This heroic synth-rock fanfare screams which 1990s staple?",
      options: [
        "A Saturday Morning Action Cartoon",
        "A Botanical Gardening Documentary",
        "A Silent Elevator Muzak Loop",
        "A Late-Night Infomercial Hotline"
      ],
      correctIndex: 0,
      fact: "Driving power-chord synth riffs got kids glued to the living room rug every Saturday at 9 AM.",
      audioClip: "saturday_cartoon",
      timeLimitSec: 20
    },
    {
      id: "audio_arcade_racer",
      category: "AUDIO CHALLENGE",
      prompt: "FEEL THE BEAT! Which 1990s neon experience matches this pulsing Eurodance synth track?",
      options: [
        "A 90s Arcade Racing Cabinet",
        "A Library Microfilm Reader",
        "A Classical Acoustic Guitar Recital",
        "A Historical Battlefield Documentary"
      ],
      correctIndex: 0,
      fact: "Pumping four-on-the-floor beats and octave bass fueled 90s coin-op arcade racers.",
      audioClip: "arcade_eurodance",
      timeLimitSec: 20
    }
  ];
  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  function pickBalancedStandardQuestions(count) {
    const byCat = /* @__PURE__ */ new Map();
    for (const q of shuffle(STANDARD_QUESTIONS)) {
      const list = byCat.get(q.category) ?? [];
      list.push(q);
      byCat.set(q.category, list);
    }
    const picked = [];
    const categories = shuffle(Array.from(byCat.keys()));
    while (picked.length < count) {
      let addedAny = false;
      for (const cat of categories) {
        if (picked.length >= count) break;
        const bucket = byCat.get(cat);
        if (bucket && bucket.length > 0) {
          picked.push(bucket.pop());
          addedAny = true;
        }
      }
      if (!addedAny) break;
    }
    return shuffle(picked);
  }
  function buildRunDeck() {
    const standard = pickBalancedStandardQuestions(9);
    const audio = shuffle(AUDIO_CHALLENGE_QUESTIONS).slice(0, 3);
    const deck = [
      standard[0],
      standard[1],
      standard[2],
      audio[0],
      standard[3],
      standard[4],
      standard[5],
      audio[1],
      standard[6],
      standard[7],
      audio[2],
      standard[8]
    ];
    return deck.map((q) => {
      const indexed = q.options.map((text, idx) => ({ text, isCorrect: idx === q.correctIndex }));
      const mixed = shuffle(indexed);
      const newCorrect = mixed.findIndex((item) => item.isCorrect);
      return {
        ...q,
        options: [mixed[0].text, mixed[1].text, mixed[2].text, mixed[3].text],
        correctIndex: newCorrect
      };
    });
  }
  var LIGHTNING_QUESTIONS = [
    {
      id: "lt_start_year",
      prompt: "What year did the 1990s begin?",
      options: ["1990", "1989", "1991", "1992"],
      correctIndex: 0
    },
    {
      id: "lt_be_kind",
      prompt: 'VHS sticker: "Be Kind, ..."',
      options: ["Rewind", "Eject", "Pause", "Record"],
      correctIndex: 0
    },
    {
      id: "lt_first_sms",
      prompt: "First 1992 SMS text message said?",
      options: ["Merry Christmas", "Hello World", "Happy New Year", "Good Morning"],
      correctIndex: 0
    },
    {
      id: "lt_slammer",
      prompt: "Heavy disc in 90s milk-cap games?",
      options: ["Slammer", "Spinner", "Bouncer", "Striker"],
      correctIndex: 0
    },
    {
      id: "lt_grunge_city",
      prompt: "US capital of 1990s grunge rock?",
      options: ["Seattle", "Miami", "Boston", "Austin"],
      correctIndex: 0
    },
    {
      id: "lt_dolly",
      prompt: "Cloned 1996 mammal Dolly was a...?",
      options: ["Sheep", "Rabbit", "Goat", "Dolphin"],
      correctIndex: 0
    },
    {
      id: "lt_dvd",
      prompt: "Shiny 90s disc that replaced VHS?",
      options: ["DVD", "Floppy", "Vinyl", "Cassette"],
      correctIndex: 0
    },
    {
      id: "lt_dialup",
      prompt: "56K modems dialed over what line?",
      options: ["Phone line", "TV antenna", "Power cord", "Fiber cable"],
      correctIndex: 0
    },
    {
      id: "lt_macarena",
      prompt: "1996 dance craze with palm flips?",
      options: ["Macarena", "Tango", "Waltz", "Salsa"],
      correctIndex: 0
    },
    {
      id: "lt_bag_of_chips",
      prompt: '90s slang: "All that and a bag of..."?',
      options: ["Chips", "Fries", "Candy", "Coins"],
      correctIndex: 0
    },
    {
      id: "lt_hubble",
      prompt: "Space telescope launched in 1990?",
      options: ["Hubble", "Voyager", "Kepler", "Apollo"],
      correctIndex: 0
    },
    {
      id: "lt_mp3",
      prompt: "Hit compressed audio file of late 90s?",
      options: ["MP3", "VHS", "CRT", "DOS"],
      correctIndex: 0
    },
    {
      id: "lt_chunnel",
      prompt: "1994 Chunnel linked Britain and...?",
      options: ["France", "Spain", "Norway", "Ireland"],
      correctIndex: 0
    },
    {
      id: "lt_antiskip",
      prompt: '90s portable CD feature: "Anti-..."?',
      options: ["Skip", "Static", "Glitch", "Freeze"],
      correctIndex: 0
    },
    {
      id: "lt_y2k",
      prompt: '"99" rolling to "00" computer scare?',
      options: ["Y2K Bug", "Z99 Glitch", "M2K Virus", "X90 Crash"],
      correctIndex: 0
    },
    {
      id: "lt_usb",
      prompt: "USB stands for Universal Serial...?",
      options: ["Bus", "Byte", "Band", "Bridge"],
      correctIndex: 0
    },
    {
      id: "lt_flannel",
      prompt: "Plaid flannel & combat boots style?",
      options: ["Grunge", "Disco", "Baroque", "Preppy"],
      correctIndex: 0
    },
    {
      id: "lt_lan_party",
      prompt: "90s PC gamers hauled CRTs to a...?",
      options: ["LAN Party", "Cloud Hub", "Wi-Fi Cafe", "Fax Club"],
      correctIndex: 0
    },
    {
      id: "lt_floppy_size",
      prompt: "3.5-inch floppy disk capacity?",
      options: ["1.44 MB", "64 MB", "1 GB", "256 MB"],
      correctIndex: 0
    },
    {
      id: "lt_vcr_blink",
      prompt: "Unset 90s VCR clock blinked...?",
      options: ["12:00", "99:99", "06:00", "24:00"],
      correctIndex: 0
    },
    {
      id: "lt_pager_143",
      prompt: '90s pager code "143" meant?',
      options: ["I Love You", "Call Home", "See Ya", "Good Luck"],
      correctIndex: 0
    },
    {
      id: "lt_pencil_tape",
      prompt: "Desk tool used to rewind cassettes?",
      options: ["Pencil", "Stapler", "Ruler", "Eraser"],
      correctIndex: 0
    },
    {
      id: "lt_slap_wrist",
      prompt: "Coiled wrist toy snapped on arm?",
      options: ["Slap bracelet", "Yo-yo strap", "Snap watch", "Ring pop"],
      correctIndex: 0
    },
    {
      id: "lt_arcade_next",
      prompt: 'Placed on arcade bezel for "next"?',
      options: ["A quarter", "A ticket", "A sticker", "A pencil"],
      correctIndex: 0
    },
    {
      id: "lt_talk_hand",
      prompt: '90s comeback: "Talk to the ...!"',
      options: ["Hand", "Wall", "Phone", "Screen"],
      correctIndex: 0
    },
    {
      id: "lt_sojourner",
      prompt: "First Mars rover landed in 1997?",
      options: ["Sojourner", "Apollo", "Pioneer", "Mariner"],
      correctIndex: 0
    },
    {
      id: "lt_glow_ceiling",
      prompt: "90s bedroom ceiling night decor?",
      options: ["Glow stars", "Neon tubes", "Disco balls", "LED strips"],
      correctIndex: 0
    },
    {
      id: "lt_cd_wallet",
      prompt: "90s car storage for 50+ discs?",
      options: ["CD binder", "USB stick", "Vinyl crate", "SD tray"],
      correctIndex: 0
    },
    {
      id: "lt_screen_peek",
      prompt: "4-player split-screen foul play?",
      options: ["Screen-peeking", "Stream-sniping", "Mod-hacking", "Lag-spiking"],
      correctIndex: 0
    },
    {
      id: "lt_infomercial",
      prompt: 'Late-night TV line: "But wait, ...!"',
      options: ["There's more", "Tap below", "Order twice", "Swipe right"],
      correctIndex: 0
    },
    // 90s MOVIES (LIGHTNING)
    {
      id: "lt_jurassic_island",
      prompt: `Island in 1993's "Jurassic Park"?`,
      options: ["Isla Nublar", "Skull Island", "Amity Island", "Bikini Atoll"],
      correctIndex: 0
    },
    {
      id: "lt_matrix_pill",
      prompt: 'Truth pill color in "The Matrix"?',
      options: ["Red", "Blue", "Green", "Yellow"],
      correctIndex: 0
    },
    {
      id: "lt_toy_story_ranger",
      prompt: `Space ranger in 1995's "Toy Story"?`,
      options: ["Buzz Lightyear", "Astro Boy", "Flash Gordon", "Captain Rex"],
      correctIndex: 0
    },
    {
      id: "lt_clueless_lead",
      prompt: 'Beverly Hills lead in "Clueless"?',
      options: ["Cher Horowitz", "Regina George", "Elle Woods", "Kat Stratford"],
      correctIndex: 0
    },
    {
      id: "lt_home_alone_thieves",
      prompt: 'Burglar duo in "Home Alone"?',
      options: ["Wet Bandits", "Snow Crooks", "Night Owls", "Ice Gang"],
      correctIndex: 0
    },
    {
      id: "lt_titanic_oscars",
      prompt: 'How many Oscars did "Titanic" win?',
      options: ["11", "7", "9", "14"],
      correctIndex: 0
    },
    // 90s ACTORS (LIGHTNING)
    {
      id: "lt_hanks_gump",
      prompt: `Star of 1994's "Forrest Gump"?`,
      options: ["Tom Hanks", "Brad Pitt", "Tom Cruise", "Mel Gibson"],
      correctIndex: 0
    },
    {
      id: "lt_bullock_speed",
      prompt: 'Actress who drove the bus in "Speed"?',
      options: ["Sandra Bullock", "Julia Roberts", "Meg Ryan", "Cameron Diaz"],
      correctIndex: 0
    },
    {
      id: "lt_smith_belair",
      prompt: 'Star of "Fresh Prince of Bel-Air"?',
      options: ["Will Smith", "Eddie Murphy", "Chris Rock", "Martin Lawrence"],
      correctIndex: 0
    },
    {
      id: "lt_carrey_mask",
      prompt: `Star of 1994's "The Mask"?`,
      options: ["Jim Carrey", "Adam Sandler", "Mike Myers", "Ben Stiller"],
      correctIndex: 0
    },
    {
      id: "lt_keanu_neo",
      prompt: 'Actor who played Neo in "The Matrix"?',
      options: ["Keanu Reeves", "Johnny Depp", "Nicolas Cage", "Matt Damon"],
      correctIndex: 0
    },
    {
      id: "lt_roberts_pretty",
      prompt: `Star of 1990's "Pretty Woman"?`,
      options: ["Julia Roberts", "Nicole Kidman", "Demi Moore", "Winona Ryder"],
      correctIndex: 0
    },
    // 90s BANDS (LIGHTNING)
    {
      id: "lt_nirvana_album",
      prompt: "Nirvana's 1991 breakthrough album?",
      options: ["Nevermind", "Ten", "Dookie", "Superunknown"],
      correctIndex: 0
    },
    {
      id: "lt_spice_debut",
      prompt: "Spice Girls' 1996 smash debut?",
      options: ["Wannabe", "Waterfalls", "Wonderwall", "Macarena"],
      correctIndex: 0
    },
    {
      id: "lt_tlc_hit",
      prompt: '90s trio behind "Waterfalls"?',
      options: ["TLC", "SWV", "En Vogue", "Destiny's Child"],
      correctIndex: 0
    },
    {
      id: "lt_oasis_hit",
      prompt: "Oasis's 1995 Britpop anthem?",
      options: ["Wonderwall", "Creep", "Basket Case", "Black Hole Sun"],
      correctIndex: 0
    },
    {
      id: "lt_green_day_1994",
      prompt: "Green Day's 1994 punk-rock album?",
      options: ["Dookie", "Bleach", "OK Computer", "Tragic Kingdom"],
      correctIndex: 0
    },
    {
      id: "lt_no_doubt_singer",
      prompt: "Lead singer of 90s band No Doubt?",
      options: ["Gwen Stefani", "Alanis Morissette", "Sheryl Crow", "Shirley Manson"],
      correctIndex: 0
    },
    // 90s SPORTS (LIGHTNING)
    {
      id: "lt_jordan_rings",
      prompt: "90s NBA titles won by Michael Jordan?",
      options: ["6", "4", "5", "8"],
      correctIndex: 0
    },
    {
      id: "lt_1996_olympics",
      prompt: "Host city of the 1996 Olympics?",
      options: ["Atlanta", "Sydney", "Barcelona", "Seoul"],
      correctIndex: 0
    },
    {
      id: "lt_gretzky_nickname",
      prompt: "Wayne Gretzky's famous nickname?",
      options: ["The Great One", "Mr. Hockey", "The Rocket", "Captain Clutch"],
      correctIndex: 0
    },
    {
      id: "lt_1999_wwc",
      prompt: "Won the 1999 Women's World Cup?",
      options: ["USA", "China", "Brazil", "Norway"],
      correctIndex: 0
    },
    {
      id: "lt_griffey_team",
      prompt: "Ken Griffey Jr.'s 90s MLB team?",
      options: ["Mariners", "Yankees", "Cubs", "Dodgers"],
      correctIndex: 0
    },
    {
      id: "lt_dream_team_year",
      prompt: 'Year the NBA "Dream Team" won gold?',
      options: ["1992", "1996", "1990", "1994"],
      correctIndex: 0
    }
  ];
  function buildLightningDeck() {
    return shuffle(LIGHTNING_QUESTIONS).map((q) => {
      const indexed = q.options.map((text, idx) => ({ text, isCorrect: idx === q.correctIndex }));
      const mixed = shuffle(indexed);
      const newCorrect = mixed.findIndex((item) => item.isCorrect);
      return {
        ...q,
        options: [mixed[0].text, mixed[1].text, mixed[2].text, mixed[3].text],
        correctIndex: newCorrect
      };
    });
  }

  // src/storage.ts
  var STORAGE_KEY = "nineties_something_records_v1";
  var MAX_LEADERBOARD_ENTRIES = 5;
  var DEFAULT_LEADERBOARD = [
    { initials: "RAD", score: 4200, doubled: true },
    { initials: "VHS", score: 3e3 },
    { initials: "90S", score: 2100 },
    { initials: "ZAP", score: 1400 },
    { initials: "CRT", score: 800 }
  ];
  var DEFAULT_RECORDS = {
    schemaVersion: 2,
    highScore: DEFAULT_LEADERBOARD[0].score,
    bestStreak: 0,
    gamesPlayed: 0,
    leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e }))
  };
  function sanitizeInitials(raw) {
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
  }
  function normalizeLeaderboard(raw) {
    if (!Array.isArray(raw) || raw.length === 0) {
      return DEFAULT_LEADERBOARD.map((e) => ({ ...e }));
    }
    const cleaned = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const score = Number.isFinite(rec.score) && (rec.score ?? 0) >= 0 ? Math.floor(rec.score) : 0;
      const initials = sanitizeInitials(typeof rec.initials === "string" ? rec.initials : "") || "AAA";
      cleaned.push({
        initials,
        score,
        doubled: Boolean(rec.doubled)
      });
    }
    if (cleaned.length === 0) {
      return DEFAULT_LEADERBOARD.map((e) => ({ ...e }));
    }
    cleaned.sort((a, b) => b.score - a.score);
    return cleaned.slice(0, MAX_LEADERBOARD_ENTRIES);
  }
  function qualifiesForLeaderboard(score, board) {
    if (score <= 0) return false;
    if (board.length < MAX_LEADERBOARD_ENTRIES) return true;
    return score > board[board.length - 1].score;
  }
  function insertLeaderboardScore(board, rawInitials, score, doubled) {
    const initials = sanitizeInitials(rawInitials) || "AAA";
    const entry = {
      initials,
      score: Math.max(0, Math.floor(score)),
      doubled
    };
    const next = [...board.map((e) => ({ ...e })), entry];
    next.sort((a, b) => b.score - a.score);
    const trimmed = next.slice(0, MAX_LEADERBOARD_ENTRIES);
    const rankIndex = trimmed.indexOf(entry);
    return { board: trimmed, rankIndex };
  }
  async function loadRecords() {
    try {
      const raw = await loadState(STORAGE_KEY, DEFAULT_RECORDS);
      if (!raw || typeof raw !== "object") {
        return {
          ...DEFAULT_RECORDS,
          leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e }))
        };
      }
      const leaderboard = normalizeLeaderboard(raw.leaderboard);
      const savedHigh = Number.isFinite(raw.highScore) && (raw.highScore ?? 0) >= 0 ? Math.floor(raw.highScore) : 0;
      const topBoardScore = leaderboard[0]?.score ?? 0;
      return {
        schemaVersion: 2,
        highScore: Math.max(savedHigh, topBoardScore),
        bestStreak: Number.isFinite(raw.bestStreak) && (raw.bestStreak ?? 0) >= 0 ? Math.floor(raw.bestStreak) : 0,
        gamesPlayed: Number.isFinite(raw.gamesPlayed) && (raw.gamesPlayed ?? 0) >= 0 ? Math.floor(raw.gamesPlayed) : 0,
        leaderboard
      };
    } catch {
      return {
        ...DEFAULT_RECORDS,
        leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e }))
      };
    }
  }
  async function saveRecords(records) {
    try {
      const leaderboard = normalizeLeaderboard(records.leaderboard);
      await saveState(STORAGE_KEY, {
        schemaVersion: 2,
        highScore: Math.max(0, Math.floor(records.highScore), leaderboard[0]?.score ?? 0),
        bestStreak: Math.max(0, Math.floor(records.bestStreak)),
        gamesPlayed: Math.max(0, Math.floor(records.gamesPlayed)),
        leaderboard
      });
    } catch {
    }
  }

  // src/main.ts
  var FEEDBACK_DELAY_SEC = 2.15;
  var MAX_MULTIPLIER = 4;
  var LIGHTNING_DURATION_SEC = 10;
  var LIGHTNING_TARGET_CORRECT = 3;
  var LIGHTNING_INTRO_SEC = 1.5;
  var LIGHTNING_WIN_DELAY_SEC = 2.3;
  var LIGHTNING_LOSS_DELAY_SEC = 1.8;
  var LIGHTNING_WRONG_FLASH_SEC = 0.25;
  var NinetiesSomethingGame = class {
    audio;
    fx;
    hostAnimator;
    screen = "title";
    paused = false;
    deck = [];
    questionIndex = 0;
    score = 0;
    streak = 0;
    bestStreak = 0;
    multiplier = 1;
    streakBank = 0;
    correctCount = 0;
    wrongCount = 0;
    timeLeft = 15;
    timeLimit = 15;
    lastTickWhole = 15;
    answeringLocked = false;
    feedbackTimer = 0;
    hostMood = "cool";
    elapsedSec = 0;
    lastRafTime = 0;
    newHighScoreAchieved = false;
    // Lightning Round state
    lightningPhase = "none";
    lightningDeck = [];
    lightningIndex = 0;
    lightningCorrect = 0;
    lightningTimeLeft = LIGHTNING_DURATION_SEC;
    lightningLastTickWhole = 10;
    lightningPhaseTimer = 0;
    lightningWrongFlashTimer = 0;
    lightningDoubled = false;
    lightningScoreBefore = 0;
    records = {
      schemaVersion: 2,
      highScore: DEFAULT_LEADERBOARD[0].score,
      bestStreak: 0,
      gamesPlayed: 0,
      leaderboard: DEFAULT_LEADERBOARD.map((e) => ({ ...e }))
    };
    highScoresOpen = false;
    pendingLeaderboardSave = false;
    lastSavedRankIndex = -1;
    // Gamepad edge detection
    prevGamepadButtons = [];
    // DOM references
    tvCabinetEl;
    crtScreenEl;
    titleViewEl;
    playViewEl;
    lightningViewEl;
    highscoresViewEl;
    gameoverViewEl;
    titleHighScoreEl;
    titleControlsHintEl;
    playBtnEl;
    viewScoresBtnEl;
    scoresBackBtnEl;
    menuLeaderboardEl;
    muteBtnEl;
    channelBadgeEl;
    hudScoreEl;
    hudStreakEl;
    hudMultEl;
    hudProgressEl;
    hudTimerTextEl;
    hudTimerFillEl;
    hostPipBoxEl;
    hostPipCaptionEl;
    categoryPillEl;
    questionTextEl;
    audioChallengeBoxEl;
    visualizerCanvasEl;
    visualizerCtx;
    replayBtnEl;
    audioStatusEl;
    optionButtons = [];
    feedbackBannerEl;
    feedbackTitleEl;
    feedbackDetailEl;
    playControlsHintEl;
    // Lightning Round DOM references
    ltPips = [];
    ltProgressLabelEl;
    ltScoreChipEl;
    ltTimerFillEl;
    ltTimerTextEl;
    ltIntroPanelEl;
    ltIntroPreviewEl;
    ltGoBtnEl;
    ltActivePanelEl;
    ltQuestionCardEl;
    ltQuestionTextEl;
    ltOptionButtons = [];
    ltControlsHintEl;
    ltResultPanelEl;
    ltResultKickerEl;
    ltResultTitleEl;
    ltResultSubEl;
    ltResultScoreEl;
    summaryScoreEl;
    summaryHighEl;
    summaryBestStreakEl;
    summaryAccuracyEl;
    summaryRankEl;
    lightningBonusBadgeEl;
    newRecordBadgeEl;
    initialsEntryBoxEl;
    initialsInputEl;
    saveInitialsBtnEl;
    gameoverLeaderboardEl;
    playAgainBtnEl;
    constructor() {
      this.bindDom();
      this.audio = new RetroAudioEngine();
      const bgCanvas = document.getElementById("bg-canvas");
      const hostCanvas = document.getElementById("host-canvas");
      const gameplayHostCanvas = document.getElementById("gameplay-host-canvas");
      this.fx = new ArcadeCanvasFx(bgCanvas, hostCanvas);
      this.hostAnimator = new GameShowHostAnimator(gameplayHostCanvas);
      this.setupListeners();
      this.updateDeviceCopy();
      this.renderLeaderboard(this.menuLeaderboardEl, -1);
      this.exposeWindowHandle();
      void this.initAsync();
      this.lastRafTime = performance.now();
      requestAnimationFrame(this.loop);
    }
    bindDom() {
      this.tvCabinetEl = document.getElementById("crt-cabinet");
      this.crtScreenEl = document.getElementById("crt-screen");
      this.titleViewEl = document.getElementById("view-title");
      this.playViewEl = document.getElementById("view-play");
      this.lightningViewEl = document.getElementById("view-lightning");
      this.highscoresViewEl = document.getElementById("view-highscores");
      this.gameoverViewEl = document.getElementById("view-gameover");
      this.titleHighScoreEl = document.getElementById("title-highscore");
      this.titleControlsHintEl = document.getElementById("title-controls-hint");
      this.playBtnEl = document.getElementById("btn-play");
      this.viewScoresBtnEl = document.getElementById("btn-view-scores");
      this.scoresBackBtnEl = document.getElementById("btn-scores-back");
      this.menuLeaderboardEl = document.getElementById("menu-leaderboard");
      this.muteBtnEl = document.getElementById("btn-mute");
      this.channelBadgeEl = document.getElementById("crt-channel-badge");
      this.hudScoreEl = document.getElementById("hud-score");
      this.hudStreakEl = document.getElementById("hud-streak");
      this.hudMultEl = document.getElementById("hud-mult");
      this.hudProgressEl = document.getElementById("hud-progress");
      this.hudTimerTextEl = document.getElementById("hud-timer-text");
      this.hudTimerFillEl = document.getElementById("hud-timer-fill");
      this.hostPipBoxEl = document.getElementById("host-pip-box");
      this.hostPipCaptionEl = document.getElementById("host-pip-caption");
      this.categoryPillEl = document.getElementById("question-category");
      this.questionTextEl = document.getElementById("question-text");
      this.audioChallengeBoxEl = document.getElementById("audio-challenge-box");
      this.visualizerCanvasEl = document.getElementById("audio-visualizer");
      this.visualizerCtx = this.visualizerCanvasEl.getContext("2d");
      this.replayBtnEl = document.getElementById("btn-replay-clip");
      this.audioStatusEl = document.getElementById("audio-status-label");
      this.optionButtons = [0, 1, 2, 3].map(
        (i) => document.getElementById(`opt-${i}`)
      );
      this.feedbackBannerEl = document.getElementById("feedback-banner");
      this.feedbackTitleEl = document.getElementById("feedback-title");
      this.feedbackDetailEl = document.getElementById("feedback-detail");
      this.playControlsHintEl = document.getElementById("play-controls-hint");
      this.ltPips = [0, 1, 2].map((i) => document.getElementById(`lt-pip-${i}`));
      this.ltProgressLabelEl = document.getElementById("lt-progress-label");
      this.ltScoreChipEl = document.getElementById("lt-score-chip");
      this.ltTimerFillEl = document.getElementById("lt-timer-fill");
      this.ltTimerTextEl = document.getElementById("lt-timer-text");
      this.ltIntroPanelEl = document.getElementById("lt-intro-panel");
      this.ltIntroPreviewEl = document.getElementById("lt-intro-preview");
      this.ltGoBtnEl = document.getElementById("btn-lt-go");
      this.ltActivePanelEl = document.getElementById("lt-active-panel");
      this.ltQuestionCardEl = document.getElementById("lt-question-card");
      this.ltQuestionTextEl = document.getElementById("lt-question-text");
      this.ltOptionButtons = [0, 1, 2, 3].map(
        (i) => document.getElementById(`lt-opt-${i}`)
      );
      this.ltControlsHintEl = document.getElementById("lt-controls-hint");
      this.ltResultPanelEl = document.getElementById("lt-result-panel");
      this.ltResultKickerEl = document.getElementById("lt-result-kicker");
      this.ltResultTitleEl = document.getElementById("lt-result-title");
      this.ltResultSubEl = document.getElementById("lt-result-sub");
      this.ltResultScoreEl = document.getElementById("lt-result-score");
      this.summaryScoreEl = document.getElementById("sum-score");
      this.summaryHighEl = document.getElementById("sum-high");
      this.summaryBestStreakEl = document.getElementById("sum-streak");
      this.summaryAccuracyEl = document.getElementById("sum-accuracy");
      this.summaryRankEl = document.getElementById("sum-rank");
      this.lightningBonusBadgeEl = document.getElementById("lightning-bonus-badge");
      this.newRecordBadgeEl = document.getElementById("new-record-badge");
      this.initialsEntryBoxEl = document.getElementById("initials-entry-box");
      this.initialsInputEl = document.getElementById("initials-input");
      this.saveInitialsBtnEl = document.getElementById("btn-save-initials");
      this.gameoverLeaderboardEl = document.getElementById("gameover-leaderboard");
      this.playAgainBtnEl = document.getElementById("btn-play-again");
    }
    async initAsync() {
      this.records = await loadRecords();
      this.titleHighScoreEl.textContent = String(this.records.highScore).padStart(5, "0");
      this.renderLeaderboard(this.menuLeaderboardEl, -1);
      this.updateMuteButton();
      await this.audio.preload();
    }
    updateDeviceCopy() {
      const isCoarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
      this.titleControlsHintEl.textContent = isCoarse ? "TAP ANSWERS FAST TO BUILD STREAK MULTIPLIERS \u2022 LISTEN FOR AUDIO ROUNDS!" : "CLICK OR PRESS 1-4 TO ANSWER \u2022 R REPLAYS AUDIO \u2022 M MUTES SOUND";
      this.playControlsHintEl.textContent = isCoarse ? "TAP A CHOICE \u2022 STREAKS BOOST MULTIPLIER UP TO 4X" : "KEYS 1-4 ANSWER \u2022 R REPLAY AUDIO \u2022 M MUTE";
      this.ltControlsHintEl.textContent = isCoarse ? "RAPID FIRE! TAP FAST \u2022 GET 3 RIGHT IN 10s TO DOUBLE SCORE!" : "RAPID FIRE! CLICK OR PRESS 1-4 \u2022 WRONG ANSWERS KEEP GOING!";
    }
    setupListeners() {
      this.playBtnEl.addEventListener("click", () => {
        this.audio.unlockAndStartBgm();
        this.audio.playClick();
        this.startRun();
      });
      this.viewScoresBtnEl.addEventListener("click", () => {
        this.audio.unlockAndStartBgm();
        this.audio.playClick();
        this.openHighScores();
      });
      this.scoresBackBtnEl.addEventListener("click", () => {
        this.audio.playClick();
        this.closeHighScores();
      });
      this.initialsInputEl.addEventListener("input", () => {
        const cleaned = sanitizeInitials(this.initialsInputEl.value);
        if (this.initialsInputEl.value !== cleaned) {
          this.initialsInputEl.value = cleaned;
        }
      });
      this.initialsInputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.commitArcadeInitials();
        }
      });
      this.saveInitialsBtnEl.addEventListener("click", () => {
        this.commitArcadeInitials();
      });
      this.playAgainBtnEl.addEventListener("click", () => {
        this.audio.unlockAndStartBgm();
        this.audio.playClick();
        this.startRun();
      });
      this.muteBtnEl.addEventListener("click", () => {
        this.audio.toggleMute();
        this.updateMuteButton();
      });
      this.replayBtnEl.addEventListener("click", () => {
        this.replayCurrentAudio();
      });
      this.optionButtons.forEach((btn, idx) => {
        btn.addEventListener("click", () => {
          btn.blur();
          this.submitAnswer(idx);
        });
        const clearSuppress = () => btn.classList.remove("suppress-hover");
        btn.addEventListener("pointermove", clearSuppress);
        btn.addEventListener("pointerleave", clearSuppress);
      });
      this.ltGoBtnEl.addEventListener("click", () => {
        if (this.screen === "playing" && this.lightningPhase === "intro") {
          this.audio.playClick();
          this.beginLightningActive();
        }
      });
      this.ltOptionButtons.forEach((btn, idx) => {
        btn.addEventListener("click", () => {
          btn.blur();
          this.submitLightningAnswer(idx);
        });
        const clearSuppress = () => btn.classList.remove("suppress-hover");
        btn.addEventListener("pointermove", clearSuppress);
        btn.addEventListener("pointerleave", clearSuppress);
      });
      window.addEventListener("keydown", (e) => {
        if (e.repeat) return;
        if (document.activeElement === this.initialsInputEl) return;
        const key = e.key.toLowerCase();
        if (key === "m") {
          this.audio.toggleMute();
          this.updateMuteButton();
          return;
        }
        if (this.screen === "title") {
          if (this.highScoresOpen) {
            if (key === "escape" || key === "enter" || key === " ") {
              e.preventDefault();
              this.audio.playClick();
              this.closeHighScores();
            }
            return;
          }
          if (key === "enter" || key === " ") {
            e.preventDefault();
            this.audio.unlockAndStartBgm();
            this.audio.playClick();
            this.startRun();
          }
          return;
        }
        if (this.screen === "gameover") {
          if (key === "enter" || key === " ") {
            e.preventDefault();
            this.audio.unlockAndStartBgm();
            this.audio.playClick();
            this.startRun();
          }
          return;
        }
        if (this.screen === "playing") {
          if (this.lightningPhase !== "none") {
            if (this.lightningPhase === "intro" && (key === "enter" || key === " ")) {
              e.preventDefault();
              this.audio.playClick();
              this.beginLightningActive();
            } else if (this.lightningPhase === "active") {
              if (key === "1" || key === "2" || key === "3" || key === "4") {
                this.submitLightningAnswer(Number(key) - 1);
              }
            } else if ((this.lightningPhase === "won" || this.lightningPhase === "lost") && (key === "enter" || key === " ") && this.lightningPhaseTimer > 0.35) {
              e.preventDefault();
              this.lightningPhaseTimer = 0.01;
            }
            return;
          }
          if (key === "1" || key === "2" || key === "3" || key === "4") {
            this.submitAnswer(Number(key) - 1);
          } else if (key === "r") {
            this.replayCurrentAudio();
          } else if ((key === "enter" || key === " ") && this.answeringLocked && this.feedbackTimer > 0.25) {
            this.feedbackTimer = 0.01;
          }
        }
      });
      window.addEventListener("resize", () => {
        this.fx.resize();
        this.updateDeviceCopy();
      });
    }
    openHighScores() {
      this.highScoresOpen = true;
      this.renderLeaderboard(this.menuLeaderboardEl, -1);
      this.titleViewEl.classList.add("hidden");
      this.highscoresViewEl.classList.remove("hidden");
      this.channelBadgeEl.textContent = "CH 90 \u2022 HIGH SCORES";
    }
    closeHighScores() {
      this.highScoresOpen = false;
      this.highscoresViewEl.classList.add("hidden");
      this.titleViewEl.classList.remove("hidden");
      this.channelBadgeEl.textContent = "CH 90 \u2022 MENU";
    }
    renderLeaderboard(container, highlightIndex) {
      const ranks = ["1ST", "2ND", "3RD", "4TH", "5TH"];
      const header = `<div class="board-header" role="row"><span class="board-rank">RANK</span><span class="board-name">NAME</span><span class="board-score">SCORE</span></div>`;
      const rows = this.records.leaderboard.map((entry, idx) => {
        const rankCls = idx === 0 ? "rank-1" : idx === 1 ? "rank-2" : idx === 2 ? "rank-3" : "";
        const newCls = idx === highlightIndex ? "is-new" : "";
        const tag = entry.doubled ? '<span class="board-2x-tag">2X</span>' : "";
        return `<div class="board-row ${rankCls} ${newCls}" role="row"><span class="board-rank">${ranks[idx] ?? `${idx + 1}TH`}</span><span class="board-name">${entry.initials}${tag}</span><span class="board-score">${String(entry.score).padStart(5, "0")}</span></div>`;
      }).join("");
      container.innerHTML = header + rows;
    }
    commitArcadeInitials() {
      if (!this.pendingLeaderboardSave) return;
      const initials = sanitizeInitials(this.initialsInputEl.value) || "AAA";
      this.initialsInputEl.value = initials;
      this.initialsInputEl.blur();
      const { board, rankIndex } = insertLeaderboardScore(
        this.records.leaderboard,
        initials,
        this.score,
        this.lightningDoubled
      );
      this.records = {
        ...this.records,
        schemaVersion: 2,
        highScore: Math.max(this.records.highScore, board[0]?.score ?? 0, this.score),
        leaderboard: board
      };
      this.pendingLeaderboardSave = false;
      this.lastSavedRankIndex = rankIndex;
      void saveRecords(this.records);
      this.titleHighScoreEl.textContent = String(this.records.highScore).padStart(5, "0");
      this.summaryHighEl.textContent = String(this.records.highScore);
      this.initialsEntryBoxEl.classList.add("hidden");
      this.renderLeaderboard(this.gameoverLeaderboardEl, rankIndex);
      this.renderLeaderboard(this.menuLeaderboardEl, -1);
      this.audio.playLightningHit(3);
      this.fx.triggerFlash("#b8ff00", 0.2);
    }
    updateMuteButton() {
      const muted = this.audio.isMuted();
      this.muteBtnEl.textContent = muted ? "SFX: OFF" : "SFX: ON";
      this.muteBtnEl.classList.toggle("muted", muted);
      this.muteBtnEl.setAttribute("aria-pressed", String(muted));
    }
    setScreen(next) {
      this.screen = next;
      this.highScoresOpen = false;
      const inLightning = next === "playing" && this.lightningPhase !== "none";
      this.titleViewEl.classList.toggle("hidden", next !== "title");
      this.highscoresViewEl.classList.add("hidden");
      this.playViewEl.classList.toggle("hidden", next !== "playing" || inLightning);
      this.lightningViewEl.classList.toggle("hidden", !inLightning);
      this.gameoverViewEl.classList.toggle("hidden", next !== "gameover");
      if (next === "title") {
        this.channelBadgeEl.textContent = "CH 90 \u2022 MENU";
        this.setHostMood("cool");
      } else if (next === "gameover") {
        this.channelBadgeEl.textContent = "CH 99 \u2022 SIGN-OFF";
      }
    }
    setHostMood(mood, caption) {
      this.hostMood = mood;
      this.fx.setHostMood(mood);
      const animState = mood === "happy" ? "celebrate" : mood === "shocked" ? "wince" : "idle";
      this.hostAnimator.setState(animState);
      if (this.hostPipBoxEl) {
        this.hostPipBoxEl.classList.toggle("is-celebrate", animState === "celebrate");
        this.hostPipBoxEl.classList.toggle("is-wince", animState === "wince");
      }
      if (this.hostPipCaptionEl) {
        const defaultCaption = animState === "celebrate" ? "RADICAL!" : animState === "wince" ? "OUCH!" : "LIVE HOST";
        this.hostPipCaptionEl.textContent = caption ?? defaultCaption;
      }
    }
    startRun() {
      this.audio.stopActiveClip();
      this.audio.unlockAndStartBgm();
      this.deck = buildRunDeck();
      this.questionIndex = 0;
      this.score = 0;
      this.streak = 0;
      this.bestStreak = 0;
      this.multiplier = 1;
      this.streakBank = 0;
      this.correctCount = 0;
      this.wrongCount = 0;
      this.answeringLocked = false;
      this.feedbackTimer = 0;
      this.newHighScoreAchieved = false;
      this.lightningPhase = "none";
      this.lightningDeck = [];
      this.lightningIndex = 0;
      this.lightningCorrect = 0;
      this.lightningTimeLeft = LIGHTNING_DURATION_SEC;
      this.lightningLastTickWhole = Math.ceil(LIGHTNING_DURATION_SEC);
      this.lightningPhaseTimer = 0;
      this.lightningDoubled = false;
      this.lightningScoreBefore = 0;
      this.clearLightningWrongFlash();
      this.tvCabinetEl.classList.remove("lightning-mode");
      this.setScreen("playing");
      this.loadQuestion(0);
    }
    loadQuestion(index) {
      const q = this.deck[index];
      if (!q) {
        this.startLightningIntro();
        return;
      }
      this.audio.stopActiveClip();
      this.questionIndex = index;
      this.timeLimit = q.timeLimitSec;
      this.timeLeft = q.timeLimitSec;
      this.lastTickWhole = Math.ceil(this.timeLeft);
      this.answeringLocked = false;
      this.feedbackTimer = 0;
      this.setHostMood("cool", q.audioClip ? "SPIN THAT!" : "LIVE HOST");
      this.channelBadgeEl.textContent = q.audioClip ? `CH ${90 + index} \u2022 AUDIO MIX` : `CH ${90 + index} \u2022 TRIVIA`;
      this.categoryPillEl.textContent = q.category;
      this.categoryPillEl.classList.toggle("audio-pill", Boolean(q.audioClip));
      this.questionTextEl.textContent = q.prompt;
      const isAudio = Boolean(q.audioClip);
      this.audioChallengeBoxEl.classList.toggle("hidden", !isAudio);
      if (isAudio && q.audioClip) {
        this.audioStatusEl.textContent = "NOW PLAYING 90s SYNTH CLIP...";
        this.audio.playAudioChallenge(q.audioClip);
      }
      this.resetOptionButtons(this.optionButtons, q.options);
      this.feedbackBannerEl.classList.add("hidden");
      this.feedbackBannerEl.classList.remove("is-correct", "is-wrong");
      this.updateHud();
    }
    resetOptionButtons(buttons, labels) {
      const keys = ["1", "2", "3", "4"];
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      buttons.forEach((btn, i) => {
        btn.disabled = false;
        btn.blur();
        btn.classList.remove("correct", "wrong", "dimmed", "selected", "active");
        btn.classList.add("suppress-hover");
        btn.removeAttribute("style");
        btn.removeAttribute("aria-pressed");
        const keySpan = btn.querySelector(".opt-key");
        const labelSpan = btn.querySelector(".opt-label");
        if (keySpan) keySpan.textContent = keys[i];
        if (labelSpan) labelSpan.textContent = labels[i];
        void btn.offsetWidth;
      });
    }
    replayCurrentAudio() {
      if (this.screen !== "playing" || this.lightningPhase !== "none") return;
      const q = this.deck[this.questionIndex];
      if (!q?.audioClip) return;
      this.audio.unlockAndStartBgm();
      this.audioStatusEl.textContent = "REPLAYING 90s SYNTH CLIP...";
      this.audio.playAudioChallenge(q.audioClip);
    }
    submitAnswer(optionIndex) {
      if (this.screen !== "playing" || this.lightningPhase !== "none" || this.answeringLocked) return;
      if (optionIndex < 0 || optionIndex > 3) return;
      const q = this.deck[this.questionIndex];
      if (!q) return;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      this.audio.unlockAndStartBgm();
      this.audio.stopActiveClip();
      this.answeringLocked = true;
      this.feedbackTimer = FEEDBACK_DELAY_SEC;
      const isCorrect = optionIndex === q.correctIndex;
      this.optionButtons.forEach((btn, idx) => {
        btn.disabled = true;
        btn.blur();
        btn.classList.remove("suppress-hover");
        if (idx === q.correctIndex) {
          btn.classList.add("correct");
        } else if (idx === optionIndex && !isCorrect) {
          btn.classList.add("wrong");
        } else {
          btn.classList.add("dimmed");
        }
      });
      if (isCorrect) {
        this.correctCount += 1;
        this.streak += 1;
        if (this.streak > this.bestStreak) this.bestStreak = this.streak;
        this.multiplier = Math.min(MAX_MULTIPLIER, 1 + Math.floor(this.streak / 2));
        const speedRatio = Math.max(0, Math.min(1, this.timeLeft / this.timeLimit));
        const basePts = 100 + Math.round(speedRatio * 100);
        const earned = basePts * this.multiplier;
        const bonusPart = earned - basePts;
        this.score += earned;
        this.streakBank += Math.max(50, bonusPart);
        this.setHostMood("happy", this.multiplier >= 3 ? "ON FIRE!" : "RADICAL!");
        this.audio.playCorrect(this.multiplier);
        this.fx.triggerConfetti(0.85 + this.multiplier * 0.25);
        navigator.vibrate?.(18);
        this.showFeedback(
          true,
          `TOTALLY RAD! +${earned} PTS (${this.multiplier}X)`,
          q.fact
        );
      } else {
        this.handleMiss(q, "STATIC! WRONG CHANNEL", "OUCH!");
      }
      this.updateHud();
    }
    handleTimeout() {
      if (this.answeringLocked) return;
      const q = this.deck[this.questionIndex];
      if (!q) return;
      this.audio.stopActiveClip();
      this.answeringLocked = true;
      this.feedbackTimer = FEEDBACK_DELAY_SEC;
      this.optionButtons.forEach((btn, idx) => {
        btn.disabled = true;
        btn.classList.remove("suppress-hover");
        if (idx === q.correctIndex) {
          btn.classList.add("correct");
        } else {
          btn.classList.add("dimmed");
        }
      });
      this.handleMiss(q, "TIME'S UP! SIGNAL LOST", "TIME UP!");
      this.updateHud();
    }
    handleMiss(q, headline, hostCaption = "OUCH!") {
      this.wrongCount += 1;
      const drain = this.streakBank > 0 ? Math.min(this.score, Math.max(50, Math.round(this.streakBank * 0.45))) : 0;
      this.score = Math.max(0, this.score - drain);
      this.streak = 0;
      this.multiplier = 1;
      this.streakBank = 0;
      this.setHostMood("shocked", hostCaption);
      this.audio.playWrong();
      this.fx.triggerGlitch();
      this.triggerCabinetShake();
      navigator.vibrate?.([30, 25, 30]);
      const drainMsg = drain > 0 ? ` \u2022 -${drain} STREAK DRAIN!` : " \u2022 MULTIPLIER RESET TO 1X";
      this.showFeedback(false, `${headline}${drainMsg}`, `Answer: ${q.options[q.correctIndex]} \u2014 ${q.fact}`);
    }
    // ==================== LIGHTNING ROUND ====================
    startLightningIntro() {
      this.audio.stopActiveClip();
      this.lightningPhase = "intro";
      this.lightningDeck = buildLightningDeck();
      this.lightningIndex = 0;
      this.lightningCorrect = 0;
      this.lightningTimeLeft = LIGHTNING_DURATION_SEC;
      this.lightningLastTickWhole = Math.ceil(LIGHTNING_DURATION_SEC);
      this.lightningPhaseTimer = LIGHTNING_INTRO_SEC;
      this.lightningDoubled = false;
      this.lightningScoreBefore = this.score;
      this.clearLightningWrongFlash();
      this.playViewEl.classList.add("hidden");
      this.lightningViewEl.classList.remove("hidden");
      this.tvCabinetEl.classList.add("lightning-mode");
      this.channelBadgeEl.textContent = "CH 2X \u2022 LIGHTNING ROUND!";
      this.ltIntroPanelEl.classList.remove("hidden");
      this.ltActivePanelEl.classList.add("hidden");
      this.ltResultPanelEl.classList.add("hidden");
      this.ltResultPanelEl.classList.remove("is-won", "is-lost");
      this.ltIntroPreviewEl.textContent = `${this.score} \u2192 ${this.score * 2} (2X)`;
      this.updateLightningHud();
      this.setHostMood("happy");
      this.audio.playLightningStart();
      this.fx.triggerFlash("#ffe600", 0.24);
    }
    beginLightningActive() {
      if (this.lightningPhase !== "intro") return;
      this.lightningPhase = "active";
      this.lightningTimeLeft = LIGHTNING_DURATION_SEC;
      this.lightningLastTickWhole = Math.ceil(LIGHTNING_DURATION_SEC);
      this.ltIntroPanelEl.classList.add("hidden");
      this.ltActivePanelEl.classList.remove("hidden");
      this.ltResultPanelEl.classList.add("hidden");
      this.loadLightningQuestion();
      this.updateLightningHud();
    }
    loadLightningQuestion() {
      if (this.lightningDeck.length === 0) return;
      const q = this.lightningDeck[this.lightningIndex % this.lightningDeck.length];
      this.ltQuestionTextEl.textContent = q.prompt;
      this.resetOptionButtons(this.ltOptionButtons, q.options);
    }
    submitLightningAnswer(optionIndex) {
      if (this.screen !== "playing" || this.lightningPhase !== "active") return;
      if (optionIndex < 0 || optionIndex > 3) return;
      if (this.lightningDeck.length === 0) return;
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      this.audio.unlockAndStartBgm();
      const q = this.lightningDeck[this.lightningIndex % this.lightningDeck.length];
      if (optionIndex === q.correctIndex) {
        this.lightningCorrect += 1;
        this.clearLightningWrongFlash();
        this.audio.playLightningHit(this.lightningCorrect);
        this.fx.triggerFlash("#b8ff00", 0.18);
        navigator.vibrate?.(15);
        if (this.lightningCorrect >= LIGHTNING_TARGET_CORRECT) {
          this.triggerLightningWin();
          return;
        }
        this.lightningIndex += 1;
        this.loadLightningQuestion();
        this.updateLightningHud();
      } else {
        this.audio.playLightningMiss();
        this.lightningWrongFlashTimer = LIGHTNING_WRONG_FLASH_SEC;
        this.crtScreenEl.classList.add("lt-wrong-flash");
        this.ltQuestionCardEl.classList.add("is-wrong-flash");
        this.fx.triggerFlash("#ff2a85", 0.22);
        this.triggerCabinetShake();
        navigator.vibrate?.(35);
        this.lightningIndex += 1;
        this.loadLightningQuestion();
      }
    }
    triggerLightningWin() {
      this.lightningPhase = "won";
      this.lightningDoubled = true;
      this.score = this.score * 2;
      this.lightningPhaseTimer = LIGHTNING_WIN_DELAY_SEC;
      this.clearLightningWrongFlash();
      this.updateLightningHud();
      this.ltActivePanelEl.classList.add("hidden");
      this.ltResultPanelEl.classList.remove("hidden", "is-lost");
      this.ltResultPanelEl.classList.add("is-won");
      this.ltResultKickerEl.textContent = "\u2605 3/3 IN TIME \u2022 BONUS WON! \u2605";
      this.ltResultTitleEl.textContent = "2X SCORE DOUBLED!";
      this.ltResultSubEl.textContent = "Electric 90s reflexes! Your total score just doubled!";
      this.ltResultScoreEl.textContent = `${this.lightningScoreBefore} \u2192 ${this.score}`;
      this.setHostMood("happy");
      this.audio.playLightningWin();
      this.fx.triggerConfetti(2.1);
      this.fx.triggerFlash("#ffe600", 0.28);
      navigator.vibrate?.([25, 30, 50]);
    }
    triggerLightningTimeout() {
      this.lightningPhase = "lost";
      this.lightningPhaseTimer = LIGHTNING_LOSS_DELAY_SEC;
      this.clearLightningWrongFlash();
      this.updateLightningHud();
      this.ltActivePanelEl.classList.add("hidden");
      this.ltResultPanelEl.classList.remove("hidden", "is-won");
      this.ltResultPanelEl.classList.add("is-lost");
      this.ltResultKickerEl.textContent = "\u2605 10.0 SECONDS EXPIRED \u2605";
      this.ltResultTitleEl.textContent = "TIME'S UP!";
      this.ltResultSubEl.textContent = `You hit ${this.lightningCorrect}/${LIGHTNING_TARGET_CORRECT} \u2014 keeping your existing score!`;
      this.ltResultScoreEl.textContent = `SCORE KEPT: ${this.score}`;
      this.setHostMood("shocked");
      this.audio.playLightningTimeout();
      this.fx.triggerGlitch();
      this.triggerCabinetShake();
      navigator.vibrate?.([30, 25, 30]);
    }
    clearLightningWrongFlash() {
      this.lightningWrongFlashTimer = 0;
      this.crtScreenEl.classList.remove("lt-wrong-flash");
      this.ltQuestionCardEl.classList.remove("is-wrong-flash");
    }
    updateLightningHud() {
      this.ltPips.forEach((pip, idx) => {
        pip.classList.toggle("lit", idx < this.lightningCorrect);
      });
      if (this.lightningDoubled) {
        this.ltProgressLabelEl.textContent = "DOUBLED!";
        this.ltProgressLabelEl.classList.add("doubled");
      } else {
        this.ltProgressLabelEl.textContent = `${this.lightningCorrect}/${LIGHTNING_TARGET_CORRECT} TO 2X SCORE`;
        this.ltProgressLabelEl.classList.remove("doubled");
      }
      this.ltScoreChipEl.textContent = `SCORE: ${String(this.score).padStart(5, "0")}`;
      const pct = Math.max(0, Math.min(100, this.lightningTimeLeft / LIGHTNING_DURATION_SEC * 100));
      this.ltTimerFillEl.style.width = `${pct}%`;
      this.ltTimerTextEl.textContent = `${this.lightningTimeLeft.toFixed(1)}s`;
      const urgent = this.lightningPhase === "active" && this.lightningTimeLeft <= 3;
      this.ltTimerFillEl.classList.toggle("urgent", urgent);
      this.ltTimerTextEl.classList.toggle("urgent", urgent);
    }
    // ==================== SHARED FX & END SCREEN ====================
    triggerCabinetShake() {
      this.tvCabinetEl.classList.remove("crt-shake");
      void this.tvCabinetEl.offsetWidth;
      this.tvCabinetEl.classList.add("crt-shake");
    }
    showFeedback(isCorrect, title, detail) {
      this.feedbackTitleEl.textContent = title;
      this.feedbackDetailEl.textContent = detail;
      this.feedbackBannerEl.classList.remove("hidden", "is-correct", "is-wrong");
      this.feedbackBannerEl.classList.add(isCorrect ? "is-correct" : "is-wrong");
    }
    finishRun() {
      this.audio.stopActiveClip();
      this.lightningPhase = "none";
      this.clearLightningWrongFlash();
      this.tvCabinetEl.classList.remove("lightning-mode");
      const total = Math.max(1, this.deck.length);
      const accuracy = Math.round(this.correctCount / total * 100);
      const prevHigh = this.records.highScore;
      this.newHighScoreAchieved = this.score > prevHigh && this.score > 0;
      this.records = {
        schemaVersion: 2,
        highScore: Math.max(prevHigh, this.score),
        bestStreak: Math.max(this.records.bestStreak, this.bestStreak),
        gamesPlayed: this.records.gamesPlayed + 1,
        leaderboard: this.records.leaderboard
      };
      void saveRecords(this.records);
      this.pendingLeaderboardSave = qualifiesForLeaderboard(this.score, this.records.leaderboard);
      this.lastSavedRankIndex = -1;
      this.initialsEntryBoxEl.classList.toggle("hidden", !this.pendingLeaderboardSave);
      if (this.pendingLeaderboardSave) {
        this.initialsInputEl.value = "";
      }
      this.titleHighScoreEl.textContent = String(this.records.highScore).padStart(5, "0");
      this.summaryScoreEl.textContent = String(this.score);
      this.summaryHighEl.textContent = String(this.records.highScore);
      this.summaryBestStreakEl.textContent = `${this.bestStreak} IN A ROW`;
      this.summaryAccuracyEl.textContent = `${accuracy}% (${this.correctCount}/${total})`;
      this.summaryRankEl.textContent = this.computeRank(accuracy);
      this.lightningBonusBadgeEl.classList.toggle("hidden", !this.lightningDoubled);
      this.newRecordBadgeEl.classList.toggle("hidden", !this.newHighScoreAchieved);
      this.renderLeaderboard(this.gameoverLeaderboardEl, this.lastSavedRankIndex);
      this.setScreen("gameover");
      this.setHostMood(accuracy >= 60 || this.lightningDoubled ? "happy" : "cool");
      this.audio.playVictory(this.newHighScoreAchieved || this.lightningDoubled);
      if (accuracy >= 50 || this.lightningDoubled) {
        this.fx.triggerConfetti(1.4);
      }
    }
    computeRank(accuracy) {
      if (accuracy >= 92) return "RANK: 90s TIME TRAVELER";
      if (accuracy >= 75) return "RANK: ARCADE LEGEND";
      if (accuracy >= 55) return "RANK: VHS CONNOISSEUR";
      if (accuracy >= 35) return "RANK: DIAL-UP CRUISER";
      return "RANK: BE KIND, REWIND!";
    }
    updateHud() {
      this.hudScoreEl.textContent = String(this.score).padStart(5, "0");
      this.hudStreakEl.textContent = `${this.streak}`;
      this.hudMultEl.textContent = `${this.multiplier}X`;
      this.hudMultEl.classList.toggle("hot-mult", this.multiplier >= 3);
      const currentNum = Math.min(this.deck.length, this.questionIndex + 1);
      this.hudProgressEl.textContent = `Q ${currentNum}/${this.deck.length}`;
      const pct = Math.max(0, Math.min(100, this.timeLeft / Math.max(1, this.timeLimit) * 100));
      this.hudTimerFillEl.style.width = `${pct}%`;
      this.hudTimerTextEl.textContent = `${Math.ceil(this.timeLeft)}s`;
      const urgent = this.timeLeft <= 5 && !this.answeringLocked;
      this.hudTimerFillEl.classList.toggle("urgent", urgent);
      this.hudTimerTextEl.classList.toggle("urgent", urgent);
    }
    renderAudioVisualizer() {
      if (!this.visualizerCtx || this.audioChallengeBoxEl.classList.contains("hidden")) return;
      const ctx = this.visualizerCtx;
      const w = this.visualizerCanvasEl.width;
      const h = this.visualizerCanvasEl.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(10, 4, 24, 0.85)";
      ctx.fillRect(0, 0, w, h);
      const barCount = 18;
      const bars = this.audio.getVisualizerBars(barCount, this.elapsedSec);
      const gap = 4;
      const barW = Math.floor((w - gap * (barCount + 1)) / barCount);
      for (let i = 0; i < barCount; i++) {
        const val = bars[i];
        const bh = Math.max(4, Math.round(val * (h - 10)));
        const bx = gap + i * (barW + gap);
        const by = h - bh - 4;
        ctx.fillStyle = i % 3 === 0 ? "#00f0ff" : i % 3 === 1 ? "#ff2a85" : "#b8ff00";
        ctx.fillRect(bx, by, barW, bh);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(bx, Math.max(2, by - 3), barW, 2);
      }
      if (this.audio.isClipPlaying()) {
        this.audioStatusEl.textContent = "PLAYING 90s SYNTH CLIP...";
      } else if (!this.answeringLocked) {
        this.audioStatusEl.textContent = "CLIP FINISHED \u2014 TAP REPLAY TO HEAR AGAIN";
      }
    }
    pollGamepad() {
      const pads = navigator.getGamepads?.();
      if (!pads) return;
      const pad = pads[0];
      if (!pad) return;
      const pressed = pad.buttons.map((b) => Boolean(b?.pressed));
      const justPressed = (idx) => Boolean(pressed[idx] && !this.prevGamepadButtons[idx]);
      if (this.screen === "title" || this.screen === "gameover") {
        if (justPressed(0) || justPressed(9)) {
          this.audio.unlockAndStartBgm();
          this.audio.playClick();
          this.startRun();
        }
      } else if (this.screen === "playing") {
        if (this.lightningPhase === "intro") {
          if (justPressed(0) || justPressed(9)) {
            this.audio.playClick();
            this.beginLightningActive();
          }
        } else if (this.lightningPhase === "active") {
          if (justPressed(0)) this.submitLightningAnswer(0);
          else if (justPressed(1)) this.submitLightningAnswer(1);
          else if (justPressed(2)) this.submitLightningAnswer(2);
          else if (justPressed(3)) this.submitLightningAnswer(3);
        } else if (this.lightningPhase === "none") {
          if (justPressed(0)) this.submitAnswer(0);
          else if (justPressed(1)) this.submitAnswer(1);
          else if (justPressed(2)) this.submitAnswer(2);
          else if (justPressed(3)) this.submitAnswer(3);
          else if (justPressed(4) || justPressed(5)) this.replayCurrentAudio();
        }
      }
      this.prevGamepadButtons = pressed;
    }
    step(dt) {
      if (this.paused) return;
      const clamped = Math.min(0.1, Math.max(0, dt));
      this.elapsedSec += clamped;
      this.fx.step(clamped);
      this.hostAnimator.step(clamped);
      if (this.screen === "playing") {
        if (this.lightningPhase !== "none") {
          if (this.lightningWrongFlashTimer > 0) {
            this.lightningWrongFlashTimer = Math.max(0, this.lightningWrongFlashTimer - clamped);
            if (this.lightningWrongFlashTimer === 0) {
              this.clearLightningWrongFlash();
            }
          }
          if (this.lightningPhase === "intro") {
            this.lightningPhaseTimer -= clamped;
            if (this.lightningPhaseTimer <= 0) {
              this.beginLightningActive();
            }
          } else if (this.lightningPhase === "active") {
            this.lightningTimeLeft = Math.max(0, this.lightningTimeLeft - clamped);
            const whole = Math.ceil(this.lightningTimeLeft);
            if (whole !== this.lightningLastTickWhole && whole > 0 && whole <= 5) {
              this.audio.playTick(whole <= 3);
            }
            this.lightningLastTickWhole = whole;
            this.updateLightningHud();
            if (this.lightningTimeLeft <= 0) {
              this.triggerLightningTimeout();
            }
          } else if (this.lightningPhase === "won" || this.lightningPhase === "lost") {
            this.lightningPhaseTimer -= clamped;
            if (this.lightningPhaseTimer <= 0) {
              this.finishRun();
            }
          }
          return;
        }
        if (!this.answeringLocked) {
          this.timeLeft = Math.max(0, this.timeLeft - clamped);
          const whole = Math.ceil(this.timeLeft);
          if (whole !== this.lastTickWhole && whole > 0 && whole <= 5) {
            this.audio.playTick(whole <= 3);
          }
          this.lastTickWhole = whole;
          this.updateHud();
          if (this.timeLeft <= 0) {
            this.handleTimeout();
          }
        } else {
          this.feedbackTimer -= clamped;
          if (this.feedbackTimer <= 0) {
            this.loadQuestion(this.questionIndex + 1);
          }
        }
        this.renderAudioVisualizer();
      }
    }
    loop = (now) => {
      const dt = Math.min(0.05, Math.max(0, (now - this.lastRafTime) / 1e3));
      this.lastRafTime = now;
      this.pollGamepad();
      this.step(dt);
      requestAnimationFrame(this.loop);
    };
    getPublicState() {
      const q = this.deck[this.questionIndex];
      const inLightning = this.lightningPhase !== "none";
      return {
        screen: this.screen,
        score: this.score,
        highScore: Math.max(this.records.highScore, this.score),
        lives: this.multiplier,
        streak: this.streak,
        bestStreak: this.bestStreak,
        multiplier: this.multiplier,
        streakBank: this.streakBank,
        questionIndex: this.questionIndex,
        totalQuestions: this.deck.length,
        timeLeft: Number((inLightning ? this.lightningTimeLeft : this.timeLeft).toFixed(2)),
        isAudioRound: !inLightning && Boolean(q?.audioClip),
        isLightningRound: inLightning,
        lightningPhase: this.lightningPhase,
        lightningCorrect: this.lightningCorrect,
        lightningTarget: LIGHTNING_TARGET_CORRECT,
        lightningTimeLeft: Number(this.lightningTimeLeft.toFixed(2)),
        lightningDoubled: this.lightningDoubled,
        muted: this.audio.isMuted(),
        player: {
          mood: this.hostMood,
          hostAnimState: this.hostAnimator.getState(),
          hostFrame: this.hostAnimator.getCurrentFrame(),
          correctCount: this.correctCount,
          wrongCount: this.wrongCount
        }
      };
    }
    exposeWindowHandle() {
      const self = this;
      window.game = {
        get state() {
          return self.getPublicState();
        },
        sim(seconds) {
          const steps = Math.max(1, Math.ceil(seconds / (1 / 60)));
          const dt = seconds / steps;
          for (let i = 0; i < steps; i++) {
            self.step(dt);
          }
        },
        pause() {
          self.paused = true;
        },
        resume() {
          self.paused = false;
        },
        start() {
          self.startRun();
        },
        answer(index) {
          if (self.lightningPhase === "active") {
            self.submitLightningAnswer(index);
          } else {
            self.submitAnswer(index);
          }
        },
        replayAudio() {
          self.replayCurrentAudio();
        }
      };
    }
  };
  async function bootstrap() {
    try {
      await document.fonts.ready;
    } catch {
    }
    new NinetiesSomethingGame();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void bootstrap(), { once: true });
  } else {
    void bootstrap();
  }
})();
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vb3B0L3BpbGxvd2ZvcnQvd2ViLWtpdC9wbGF0Zm9ybS50cyIsICIuLi8uLi9vcHQvcGlsbG93Zm9ydC93ZWIta2l0L2F1ZGlvLnRzIiwgIi4uL3NyYy9hdWRpb0VuZ2luZS50cyIsICIuLi9zcmMvY2FudmFzRngudHMiLCAiLi4vc3JjL2hvc3RBbmltYXRvci50cyIsICIuLi9zcmMvcXVlc3Rpb25QYWNrcy9tb3ZpZXNBbmRBY3RvcnMudHMiLCAiLi4vc3JjL3F1ZXN0aW9uUGFja3MvbXVzaWNBbmRTcG9ydHMudHMiLCAiLi4vc3JjL3F1ZXN0aW9uUGFja3MvdHZHYW1lc1RlY2hQb3AudHMiLCAiLi4vc3JjL3F1ZXN0aW9ucy50cyIsICIuLi9zcmMvc3RvcmFnZS50cyIsICIuLi9zcmMvbWFpbi50cyJdLAogICJzb3VyY2VzQ29udGVudCI6IFsiLyoqXG4gKiBAZmlsZW92ZXJ2aWV3IFBsYXRmb3JtIHN0b3JhZ2UsIGF1dG8tc2F2ZSwgYW5kIHRvdWNoLWdhbWVwYWQgaGVscGVycyBmb3JcbiAqIFBpbGxvd2ZvcnQgV2ViIGdhbWVzLlxuICpcbiAqIFdyYXBzIGB3aW5kb3cucGlsbG93Zm9ydD8uc3RvcmFnZWAgKHdpdGggYSBzYWZlIGBsb2NhbFN0b3JhZ2VgIGZhbGxiYWNrIGZvclxuICogbG9jYWwgcGxheXRlc3RzIGFuZCBzdGFuZGFsb25lIHByZXZpZXdzKSBhbmQgYHdpbmRvdy5waWxsb3dmb3J0Py5nYW1lcGFkYFxuICogc28gZ2FtZXMgZG8gbm90IG5lZWQgdG8gcmUtaW1wbGVtZW50IHBlcnNpc3RlbmNlIHBsdW1iaW5nIG9yIHJlYWQgU0RLIGAuZC50c2BcbiAqIGZpbGVzIG9uIGV2ZXJ5IGJ1aWxkLlxuICovXG5cbi8qKiBBIHRvdWNoLWdhbWVwYWQgYnV0dG9uIHNwZWMgbWF0Y2hpbmcgYHBpbGxvd2ZvcnQvZ2FtZXBhZC5kLnRzYC4gKi9cbmV4cG9ydCB0eXBlIEdhbWVwYWRCdXR0b24gPSB0cnVlIHwgc3RyaW5nIHwge2xhYmVsOiBzdHJpbmc7IGtleTogc3RyaW5nfTtcblxuLyoqIFRvdWNoLWdhbWVwYWQgY29udHJvbCBsYXlvdXQgbWF0Y2hpbmcgYHBpbGxvd2ZvcnQvZ2FtZXBhZC5kLnRzYC4gKi9cbmV4cG9ydCBpbnRlcmZhY2UgR2FtZXBhZENvbnRyb2xzIHtcbiAgZHBhZD86IHRydWUgfCAnYXJyb3dzJyB8ICd3YXNkJztcbiAgYT86IEdhbWVwYWRCdXR0b247XG4gIGI/OiBHYW1lcGFkQnV0dG9uO1xuICB4PzogR2FtZXBhZEJ1dHRvbjtcbiAgeT86IEdhbWVwYWRCdXR0b247XG4gIGxvb2s/OiAoZHg6IG51bWJlciwgZHk6IG51bWJlcikgPT4gdm9pZDtcbiAgem9vbT86IHRydWU7XG59XG5cbi8qKiBPcHRpb25zIGZvciByZWdpc3RlckF1dG9TYXZlKCksIG1hdGNoaW5nIGBwaWxsb3dmb3J0L3N0b3JhZ2UuZC50c2AuICovXG5leHBvcnQgaW50ZXJmYWNlIEF1dG9TYXZlT3B0aW9ucyB7XG4gIC8qKiBQZXJpb2RpYyBzYXZlIGludGVydmFsIGluIG1zIChkZWZhdWx0IDEwMDAwLCBtaW4gMTAwMDsgMCBkaXNhYmxlcykuICovXG4gIGludGVydmFsTXM/OiBudW1iZXI7XG4gIC8qKiBXaGVuIHNldCwgcGVyc2lzdHMgdGhlIGNhbGxiYWNrJ3MgcmV0dXJuIHZhbHVlIHVuZGVyIHRoaXMgc2luZ2xlIGtleS4gKi9cbiAga2V5Pzogc3RyaW5nO1xufVxuXG4vKiogQ2FsbGJhY2sgcGFzc2VkIHRvIHJlZ2lzdGVyQXV0b1NhdmUoKS4gKi9cbmV4cG9ydCB0eXBlIEF1dG9TYXZlQ2FsbGJhY2sgPSAoXG4gIHJlYXNvbjogc3RyaW5nLFxuKSA9PlxuICB8IFJlY29yZDxzdHJpbmcsIHVua25vd24+XG4gIHwgdW5rbm93blxuICB8IHZvaWRcbiAgfCBQcm9taXNlPFJlY29yZDxzdHJpbmcsIHVua25vd24+IHwgdW5rbm93biB8IHZvaWQ+O1xuXG5pbnRlcmZhY2UgUGlsbG93Zm9ydFN0b3JhZ2Uge1xuICBnZXQ8VCA9IHVua25vd24+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU/OiBUKTogUHJvbWlzZTxUIHwgbnVsbD47XG4gIHNldDxUPihrZXk6IHN0cmluZywgdmFsdWU6IFQpOiBQcm9taXNlPFQ+O1xuICBkZWxldGUoa2V5OiBzdHJpbmcpOiBQcm9taXNlPHZvaWQ+O1xuICBvbkF1dG9TYXZlKGNhbGxiYWNrOiBBdXRvU2F2ZUNhbGxiYWNrLCBvcHRpb25zPzogQXV0b1NhdmVPcHRpb25zKTogKCkgPT4gdm9pZDtcbn1cblxuaW50ZXJmYWNlIFBpbGxvd2ZvcnRHbG9iYWwge1xuICBzdG9yYWdlPzogUGlsbG93Zm9ydFN0b3JhZ2U7XG4gIGdhbWVwYWQ/OiB7XG4gICAgc2V0Q29udHJvbHMoY29udHJvbHM6IEdhbWVwYWRDb250cm9scyB8IG51bGwpOiB2b2lkO1xuICB9O1xufVxuXG4vKipcbiAqIE1heCB0aW1lIChtcykgdG8gd2FpdCBmb3IgdGhlIHBhcmVudC1mcmFtZSBzdG9yYWdlIGJyaWRnZSBiZWZvcmUgZmFsbGluZyBiYWNrXG4gKiB0byBgbG9jYWxTdG9yYWdlYC4gUHJldmVudHMgMTVzIGZyZWV6ZXMgd2hlbiBhIGdhbWUgaXMgZW1iZWRkZWQgaW4gYW4gaWZyYW1lXG4gKiB3aXRob3V0IFBpbGxvd2ZvcnQncyBzdG9yYWdlIGhvc3QgKGUuZy4gWmlwbGluZSBTeFMgb3IgQ3Jvd2RQaXgpLlxuICovXG5jb25zdCBIT1NUX1NUT1JBR0VfVElNRU9VVF9NUyA9IDIwMDA7XG5cbi8qKiBTdG9yYWdlIGluc3RhbmNlcyB0aGF0IHRpbWVkIG91dCB3aXRoIG5vIGhvc3QgcmVzcG9uZGVyIChjaXJjdWl0IGJyZWFrZXIpLiAqL1xuY29uc3QgdGltZWRPdXRTdG9yYWdlcyA9IG5ldyBXZWFrU2V0PFBpbGxvd2ZvcnRTdG9yYWdlPigpO1xuXG5mdW5jdGlvbiBnZXRQaWxsb3dmb3J0KCk6IFBpbGxvd2ZvcnRHbG9iYWwgfCB1bmRlZmluZWQge1xuICByZXR1cm4gKGdsb2JhbFRoaXMgYXMge3BpbGxvd2ZvcnQ/OiBQaWxsb3dmb3J0R2xvYmFsfSkucGlsbG93Zm9ydDtcbn1cblxuZnVuY3Rpb24gY2FsbEhvc3RTdG9yYWdlPFQ+KFxuICBzdG9yYWdlOiBQaWxsb3dmb3J0U3RvcmFnZSxcbiAgZm46ICgpID0+IFByb21pc2U8VD4sXG4pOiBQcm9taXNlPFQ+IHtcbiAgaWYgKHRpbWVkT3V0U3RvcmFnZXMuaGFzKHN0b3JhZ2UpKSB7XG4gICAgcmV0dXJuIFByb21pc2UucmVqZWN0KG5ldyBFcnJvcignSG9zdCBzdG9yYWdlIHRpbWVkIG91dCcpKTtcbiAgfVxuICByZXR1cm4gbmV3IFByb21pc2U8VD4oKHJlc29sdmUsIHJlamVjdCkgPT4ge1xuICAgIGxldCBzZXR0bGVkID0gZmFsc2U7XG4gICAgY29uc3QgdGltZXIgPSBzZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgIGlmIChzZXR0bGVkKSByZXR1cm47XG4gICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgIHRpbWVkT3V0U3RvcmFnZXMuYWRkKHN0b3JhZ2UpO1xuICAgICAgY29uc29sZS53YXJuKFxuICAgICAgICAnW3dlYi1raXRdIGhvc3Qgc3RvcmFnZSB0aW1lZCBvdXQ7IGZhbGxpbmcgYmFjayB0byBsb2NhbFN0b3JhZ2UgZm9yIHRoaXMgc2Vzc2lvbi4nLFxuICAgICAgKTtcbiAgICAgIHJlamVjdChuZXcgRXJyb3IoJ0hvc3Qgc3RvcmFnZSB0aW1lZCBvdXQnKSk7XG4gICAgfSwgSE9TVF9TVE9SQUdFX1RJTUVPVVRfTVMpO1xuXG4gICAgUHJvbWlzZS5yZXNvbHZlKClcbiAgICAgIC50aGVuKGZuKVxuICAgICAgLnRoZW4oXG4gICAgICAgICh2YWx1ZSkgPT4ge1xuICAgICAgICAgIGNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgICAgICAgaWYgKCFzZXR0bGVkKSB7XG4gICAgICAgICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHJlc29sdmUodmFsdWUpO1xuICAgICAgICAgIH1cbiAgICAgICAgfSxcbiAgICAgICAgKGVycikgPT4ge1xuICAgICAgICAgIGNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgICAgICAgaWYgKCFzZXR0bGVkKSB7XG4gICAgICAgICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHJlamVjdChlcnIpO1xuICAgICAgICAgIH1cbiAgICAgICAgfSxcbiAgICAgICk7XG4gIH0pO1xufVxuXG5mdW5jdGlvbiByZWFkTG9jYWxTdG9yYWdlPFQ+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU6IFQpOiBUIHtcbiAgdHJ5IHtcbiAgICBjb25zdCByYXcgPSBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8uZ2V0SXRlbShrZXkpO1xuICAgIGlmIChyYXcgPT09IG51bGwgfHwgcmF3ID09PSB1bmRlZmluZWQpIHJldHVybiBkZWZhdWx0VmFsdWU7XG4gICAgcmV0dXJuIEpTT04ucGFyc2UocmF3KSBhcyBUO1xuICB9IGNhdGNoIHtcbiAgICByZXR1cm4gZGVmYXVsdFZhbHVlO1xuICB9XG59XG5cbmZ1bmN0aW9uIHdyaXRlTG9jYWxTdG9yYWdlKGtleTogc3RyaW5nLCB2YWx1ZTogdW5rbm93bik6IHZvaWQge1xuICB0cnkge1xuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSB7XG4gICAgICBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8ucmVtb3ZlSXRlbShrZXkpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBjb25zdCBzZXJpYWxpemVkID0gSlNPTi5zdHJpbmdpZnkodmFsdWUpO1xuICAgIGlmIChzZXJpYWxpemVkICE9PSB1bmRlZmluZWQpIHtcbiAgICAgIGdsb2JhbFRoaXMubG9jYWxTdG9yYWdlPy5zZXRJdGVtKGtleSwgc2VyaWFsaXplZCk7XG4gICAgfVxuICB9IGNhdGNoIHtcbiAgICAvLyBPcGFxdWUgYmxvYjogaWZyYW1lcyBhbmQgcXVvdGEgZXJyb3JzIHRocm93OyBpZ25vcmUgc2FmZWx5LlxuICB9XG59XG5cbi8qKlxuICogUmVhZHMgcGVyc2lzdGVkIEpTT04gZm9yIGBrZXlgLCBmYWxsaW5nIGJhY2sgdG8gYGxvY2FsU3RvcmFnZWAgYW5kIHRoZW5cbiAqIGBkZWZhdWx0VmFsdWVgIHdoZW4gbWlzc2luZyBvciB1bnJlYWRhYmxlLlxuICovXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gbG9hZFN0YXRlPFQ+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU6IFQpOiBQcm9taXNlPFQ+IHtcbiAgY29uc3Qgc3RvcmFnZSA9IGdldFBpbGxvd2ZvcnQoKT8uc3RvcmFnZTtcbiAgaWYgKHN0b3JhZ2U/LmdldCkge1xuICAgIHRyeSB7XG4gICAgICBjb25zdCB2YWx1ZSA9IGF3YWl0IGNhbGxIb3N0U3RvcmFnZShzdG9yYWdlLCAoKSA9PlxuICAgICAgICBzdG9yYWdlLmdldDxUPihrZXksIGRlZmF1bHRWYWx1ZSksXG4gICAgICApO1xuICAgICAgcmV0dXJuIHZhbHVlID09PSBudWxsIHx8IHZhbHVlID09PSB1bmRlZmluZWQgPyBkZWZhdWx0VmFsdWUgOiB2YWx1ZTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIEZhbGwgdGhyb3VnaCB0byBsb2NhbFN0b3JhZ2UgZmFsbGJhY2suXG4gICAgfVxuICB9XG4gIHJldHVybiByZWFkTG9jYWxTdG9yYWdlKGtleSwgZGVmYXVsdFZhbHVlKTtcbn1cblxuLyoqXG4gKiBQZXJzaXN0cyBKU09OLXNlcmlhbGl6YWJsZSBgdmFsdWVgIHVuZGVyIGBrZXlgIHZpYSBwbGF0Zm9ybSBzdG9yYWdlLCBmYWxsaW5nXG4gKiBiYWNrIHRvIGBsb2NhbFN0b3JhZ2VgLiBOZXZlciB0aHJvd3Mgb24gc3RvcmFnZSB1bmF2YWlsYWJpbGl0eS5cbiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHNhdmVTdGF0ZTxUPihrZXk6IHN0cmluZywgdmFsdWU6IFQpOiBQcm9taXNlPFQ+IHtcbiAgY29uc3Qgc3RvcmFnZSA9IGdldFBpbGxvd2ZvcnQoKT8uc3RvcmFnZTtcbiAgaWYgKHN0b3JhZ2U/LnNldCkge1xuICAgIHRyeSB7XG4gICAgICByZXR1cm4gYXdhaXQgY2FsbEhvc3RTdG9yYWdlKHN0b3JhZ2UsICgpID0+IHN0b3JhZ2Uuc2V0KGtleSwgdmFsdWUpKTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIEZhbGwgdGhyb3VnaCB0byBsb2NhbFN0b3JhZ2UgZmFsbGJhY2suXG4gICAgfVxuICB9XG4gIHdyaXRlTG9jYWxTdG9yYWdlKGtleSwgdmFsdWUpO1xuICByZXR1cm4gdmFsdWU7XG59XG5cbi8qKiBEZWxldGVzIGBrZXlgIGZyb20gcGxhdGZvcm0gc3RvcmFnZSAob3IgYGxvY2FsU3RvcmFnZWAgZmFsbGJhY2spLiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGRlbGV0ZVN0YXRlKGtleTogc3RyaW5nKTogUHJvbWlzZTx2b2lkPiB7XG4gIGNvbnN0IHN0b3JhZ2UgPSBnZXRQaWxsb3dmb3J0KCk/LnN0b3JhZ2U7XG4gIGlmIChzdG9yYWdlPy5kZWxldGUpIHtcbiAgICB0cnkge1xuICAgICAgYXdhaXQgY2FsbEhvc3RTdG9yYWdlKHN0b3JhZ2UsICgpID0+IHN0b3JhZ2UuZGVsZXRlKGtleSkpO1xuICAgICAgcmV0dXJuO1xuICAgIH0gY2F0Y2gge1xuICAgICAgLy8gRmFsbCB0aHJvdWdoIHRvIGxvY2FsU3RvcmFnZSBmYWxsYmFjay5cbiAgICB9XG4gIH1cbiAgdHJ5IHtcbiAgICBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8ucmVtb3ZlSXRlbShrZXkpO1xuICB9IGNhdGNoIHtcbiAgICAvLyBJZ25vcmUgaW4gb3BhcXVlIGlmcmFtZXMuXG4gIH1cbn1cblxuZnVuY3Rpb24gbWlycm9yQXV0b1NhdmVUb0xvY2FsU3RvcmFnZShcbiAgZGF0YTogdW5rbm93bixcbiAgb3B0aW9uczogQXV0b1NhdmVPcHRpb25zLFxuKTogdm9pZCB7XG4gIGlmIChkYXRhID09PSB1bmRlZmluZWQgfHwgZGF0YSA9PT0gbnVsbCkgcmV0dXJuO1xuICBpZiAob3B0aW9ucy5rZXkpIHtcbiAgICB3cml0ZUxvY2FsU3RvcmFnZShvcHRpb25zLmtleSwgZGF0YSk7XG4gIH0gZWxzZSBpZiAodHlwZW9mIGRhdGEgPT09ICdvYmplY3QnICYmICFBcnJheS5pc0FycmF5KGRhdGEpKSB7XG4gICAgZm9yIChjb25zdCBbaywgdl0gb2YgT2JqZWN0LmVudHJpZXMoZGF0YSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPikpIHtcbiAgICAgIGlmICh2ICE9PSB1bmRlZmluZWQpIHdyaXRlTG9jYWxTdG9yYWdlKGssIHYpO1xuICAgIH1cbiAgfVxufVxuXG5hc3luYyBmdW5jdGlvbiBwZXJzaXN0QXV0b1NhdmVSZXN1bHQoXG4gIGRhdGE6IHVua25vd24sXG4gIG9wdGlvbnM6IEF1dG9TYXZlT3B0aW9ucyxcbik6IFByb21pc2U8dm9pZD4ge1xuICBpZiAoZGF0YSA9PT0gdW5kZWZpbmVkIHx8IGRhdGEgPT09IG51bGwpIHJldHVybjtcbiAgaWYgKG9wdGlvbnMua2V5KSB7XG4gICAgYXdhaXQgc2F2ZVN0YXRlKG9wdGlvbnMua2V5LCBkYXRhKTtcbiAgfSBlbHNlIGlmICh0eXBlb2YgZGF0YSA9PT0gJ29iamVjdCcgJiYgIUFycmF5LmlzQXJyYXkoZGF0YSkpIHtcbiAgICBhd2FpdCBQcm9taXNlLmFsbChcbiAgICAgIE9iamVjdC5lbnRyaWVzKGRhdGEgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj4pXG4gICAgICAgIC5maWx0ZXIoKFssIHZdKSA9PiB2ICE9PSB1bmRlZmluZWQpXG4gICAgICAgIC5tYXAoKFtrLCB2XSkgPT4gc2F2ZVN0YXRlKGssIHYpKSxcbiAgICApO1xuICB9XG59XG5cbi8qKlxuICogUmVnaXN0ZXJzIGFuIGF1dG8tc2F2ZSBjYWxsYmFjayB1c2luZyBgcGlsbG93Zm9ydC5zdG9yYWdlLm9uQXV0b1NhdmVgIHdoZW5cbiAqIGF2YWlsYWJsZSwgb3IgZmFsbHMgYmFjayB0byBgdmlzaWJpbGl0eWNoYW5nZWAsIGBwYWdlaGlkZWAsIGFuZCBhIHBlcmlvZGljXG4gKiB0aW1lciB3cml0aW5nIHRocm91Z2ggYHNhdmVTdGF0ZWAuIFJldHVybnMgYHVuc3Vic2NyaWJlKClgLlxuICovXG5leHBvcnQgZnVuY3Rpb24gcmVnaXN0ZXJBdXRvU2F2ZShcbiAgY2FsbGJhY2s6IEF1dG9TYXZlQ2FsbGJhY2ssXG4gIG9wdGlvbnM6IEF1dG9TYXZlT3B0aW9ucyA9IHt9LFxuKTogKCkgPT4gdm9pZCB7XG4gIGNvbnN0IHN0b3JhZ2UgPSBnZXRQaWxsb3dmb3J0KCk/LnN0b3JhZ2U7XG4gIGlmIChzdG9yYWdlPy5vbkF1dG9TYXZlICYmICF0aW1lZE91dFN0b3JhZ2VzLmhhcyhzdG9yYWdlKSkge1xuICAgIHJldHVybiBzdG9yYWdlLm9uQXV0b1NhdmUoYXN5bmMgKHJlYXNvbikgPT4ge1xuICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IGNhbGxiYWNrKHJlYXNvbik7XG4gICAgICBpZiAodGltZWRPdXRTdG9yYWdlcy5oYXMoc3RvcmFnZSkpIHtcbiAgICAgICAgYXdhaXQgcGVyc2lzdEF1dG9TYXZlUmVzdWx0KGRhdGEsIG9wdGlvbnMpO1xuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xuICAgICAgfVxuICAgICAgLy8gTWlycm9yIHRvIGxvY2FsU3RvcmFnZSAoY2F1Z2h0IG5vLW9wIGluIHJlYWwgUGlsbG93Zm9ydCBnYW1lIGlmcmFtZXMpXG4gICAgICAvLyBzbyBob3N0bGVzcyBpZnJhbWVzIHN0aWxsIHBlcnNpc3QgaWYgbm8gZWFybGllciByZWFkIHRpbWVkIG91dCwgd2hpbGVcbiAgICAgIC8vIHJldHVybmluZyBgZGF0YWAgcHJlc2VydmVzIHN0b3JhZ2UuanMncyBzZXRCYXRjaCArIGZsdXNoSW1tZWRpYXRlLlxuICAgICAgbWlycm9yQXV0b1NhdmVUb0xvY2FsU3RvcmFnZShkYXRhLCBvcHRpb25zKTtcbiAgICAgIHJldHVybiBkYXRhO1xuICAgIH0sIG9wdGlvbnMpO1xuICB9XG5cbiAgbGV0IGRpc3Bvc2VkID0gZmFsc2U7XG4gIGNvbnN0IHJ1biA9IGFzeW5jIChyZWFzb246IHN0cmluZykgPT4ge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBkYXRhID0gYXdhaXQgY2FsbGJhY2socmVhc29uKTtcbiAgICAgIGF3YWl0IHBlcnNpc3RBdXRvU2F2ZVJlc3VsdChkYXRhLCBvcHRpb25zKTtcbiAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgY29uc29sZS5lcnJvcignW3dlYi1raXRdIGF1dG8tc2F2ZTonLCBlcnJvcik7XG4gICAgfVxuICB9O1xuXG4gIGNvbnN0IGFib3J0ID0gbmV3IEFib3J0Q29udHJvbGxlcigpO1xuICBjb25zdCBsaXN0ZW5lck9wdHMgPSB7c2lnbmFsOiBhYm9ydC5zaWduYWx9O1xuICBjb25zdCBkb2MgPSAoZ2xvYmFsVGhpcyBhcyB7ZG9jdW1lbnQ/OiBEb2N1bWVudH0pLmRvY3VtZW50O1xuICBjb25zdCB3aW4gPSAoZ2xvYmFsVGhpcyBhcyB7d2luZG93PzogV2luZG93fSkud2luZG93O1xuICBkb2M/LmFkZEV2ZW50TGlzdGVuZXIoXG4gICAgJ3Zpc2liaWxpdHljaGFuZ2UnLFxuICAgICgpID0+IHtcbiAgICAgIGlmIChkb2M/LnZpc2liaWxpdHlTdGF0ZSA9PT0gJ2hpZGRlbicpIHZvaWQgcnVuKCd2aXNpYmlsaXR5Y2hhbmdlJyk7XG4gICAgfSxcbiAgICBsaXN0ZW5lck9wdHMsXG4gICk7XG4gIHdpbj8uYWRkRXZlbnRMaXN0ZW5lcigncGFnZWhpZGUnLCAoKSA9PiB2b2lkIHJ1bigncGFnZWhpZGUnKSwgbGlzdGVuZXJPcHRzKTtcblxuICBjb25zdCByYXdJbnRlcnZhbCA9IG9wdGlvbnMuaW50ZXJ2YWxNcyA/PyAxMDAwMDtcbiAgbGV0IHRpbWVyOiBSZXR1cm5UeXBlPHR5cGVvZiBzZXRJbnRlcnZhbD4gfCBudWxsID0gbnVsbDtcbiAgaWYgKE51bWJlci5pc0Zpbml0ZShyYXdJbnRlcnZhbCkgJiYgcmF3SW50ZXJ2YWwgPiAwKSB7XG4gICAgY29uc3QgY2xhbXBlZE1zID0gTWF0aC5tYXgoMTAwMCwgcmF3SW50ZXJ2YWwpO1xuICAgIHRpbWVyID0gc2V0SW50ZXJ2YWwoKCkgPT4gdm9pZCBydW4oJ2ludGVydmFsJyksIGNsYW1wZWRNcyk7XG4gIH1cblxuICByZXR1cm4gKCkgPT4ge1xuICAgIGRpc3Bvc2VkID0gdHJ1ZTtcbiAgICBhYm9ydC5hYm9ydCgpO1xuICAgIGlmICh0aW1lciAhPT0gbnVsbCkgY2xlYXJJbnRlcnZhbCh0aW1lcik7XG4gIH07XG59XG5cbi8qKlxuICogU2hvd3Mgb3IgdXBkYXRlcyB0b3VjaCBjb250cm9scyBvbiBwaG9uZXMsIG9yIGhpZGVzIHRoZW0gd2hlbiBgbnVsbGAuXG4gKiBTYWZlIG5vLW9wIHdoZW4gdGhlIHRvdWNoLWdhbWVwYWQgc2NyaXB0IGlzIG5vdCBsb2FkZWQuXG4gKi9cbmV4cG9ydCBmdW5jdGlvbiBzZXRUb3VjaENvbnRyb2xzKGNvbnRyb2xzOiBHYW1lcGFkQ29udHJvbHMgfCBudWxsKTogdm9pZCB7XG4gIHRyeSB7XG4gICAgKFxuICAgICAgZ2xvYmFsVGhpcyBhcyB7cGlsbG93Zm9ydD86IFBpbGxvd2ZvcnRHbG9iYWx9XG4gICAgKS5waWxsb3dmb3J0Py5nYW1lcGFkPy5zZXRDb250cm9scyhjb250cm9scyk7XG4gIH0gY2F0Y2gge1xuICAgIC8vIElnbm9yZSBpZiB0b3VjaC1nYW1lcGFkIGhvc3Qgc2NyaXB0IGlzIHVuYXZhaWxhYmxlLlxuICB9XG59XG4iLCAiLyoqXG4gKiBAZmlsZW92ZXJ2aWV3IEVuZ2luZS1hZ25vc3RpYyBXZWIgQXVkaW8gcGx1bWJpbmcgZm9yIFBpbGxvd2ZvcnQgV2ViIGdhbWVzLlxuICpcbiAqIEhhbmRsZXMgZmlyc3QtZ2VzdHVyZSBBdWRpb0NvbnRleHQgdW5sb2NrLCBpZnJhbWUtc2FmZSBgZmV0Y2goc3RyaW5nKWAgYXVkaW9cbiAqIGxvYWRpbmcsIGxvb3BpbmcgQkdNIHdpdGggY3Jvc3NmYWRlL3N0b3AsIHJhdGUtbGltaXRlZCBvbmUtc2hvdCBTRlgsIHZvbHVtZVxuICogYnVzZXMsIGFuZCBvcHRpb25hbCBtdXRlIHBlcnNpc3RlbmNlLiBDb250YWlucyBubyBwcmVzZXQgc291bmRzOyBleHBvc2VzXG4gKiBgY29udGV4dGAgYW5kIGBzZnhHYWluYC9gYmdtR2FpbmAgc28gZ2FtZXMgd2l0aCBjdXN0b20gV2ViIEF1ZGlvIHN5bnRocyBjYW5cbiAqIGNvbm5lY3QgaW50byB0aGUgc2FtZSB1bmxvY2tlZCwgbXV0ZS1hd2FyZSBidXMuXG4gKi9cblxuaW1wb3J0IHtsb2FkU3RhdGUsIHNhdmVTdGF0ZX0gZnJvbSAnQHBpbGxvd2ZvcnQvd2ViLWtpdC9wbGF0Zm9ybSc7XG5cbi8qKiBPcHRpb25zIGZvciBjcmVhdGVBdWRpbygpLiAqL1xuZXhwb3J0IGludGVyZmFjZSBBdWRpb09wdGlvbnMge1xuICAvKiogSW5pdGlhbCBCR00gYnVzIGdhaW4gaW4gWzAsIDFdLiBEZWZhdWx0IDAuNS4gKi9cbiAgYmdtVm9sdW1lPzogbnVtYmVyO1xuICAvKiogSW5pdGlhbCBTRlggYnVzIGdhaW4gaW4gWzAsIDFdLiBEZWZhdWx0IDAuOC4gKi9cbiAgc2Z4Vm9sdW1lPzogbnVtYmVyO1xuICAvKiogSW5pdGlhbCBtdXRlIHN0YXRlIChvdmVycmlkZGVuIGlmIGBtdXRlU3RvcmFnZUtleWAgaGFzIGEgc2F2ZWQgdmFsdWUpLiAqL1xuICBtdXRlZD86IGJvb2xlYW47XG4gIC8qKiBXaGVuIHNldCwgbG9hZHMgYW5kIHBlcnNpc3RzIHRoZSBtdXRlIGJvb2xlYW4gdW5kZXIgdGhpcyBzdG9yYWdlIGtleS4gKi9cbiAgbXV0ZVN0b3JhZ2VLZXk/OiBzdHJpbmc7XG4gIC8qKiBEZWZhdWx0IG1pbmltdW0gbXMgYmV0d2VlbiBpZGVudGljYWwgU0ZYIHBsYXlzLiBEZWZhdWx0IDQwLiAqL1xuICBkZWZhdWx0U2Z4TWluR2FwTXM/OiBudW1iZXI7XG4gIC8qKiBUZXN0IGhvb2sgZm9yIHN1cHBseWluZyBhIGZha2UgQXVkaW9Db250ZXh0LiAqL1xuICBjcmVhdGVDb250ZXh0PzogKCkgPT4gQXVkaW9Db250ZXh0O1xuICAvKiogVGVzdCBob29rIGZvciB0aGUgbW9ub3RvbmljIGNsb2NrIChtcykuIERlZmF1bHRzIHRvIGBwZXJmb3JtYW5jZS5ub3dgLiAqL1xuICBub3c/OiAoKSA9PiBudW1iZXI7XG59XG5cbi8qKiBPcHRpb25zIGZvciBwbGF5QmdtKCkuICovXG5leHBvcnQgaW50ZXJmYWNlIEJnbVBsYXlPcHRpb25zIHtcbiAgbG9vcD86IGJvb2xlYW47XG4gIC8qKiBQZXItdHJhY2sgZ2FpbiBtdWx0aXBsaWVyIGluIFswLCAxXS4gRGVmYXVsdCAxLiAqL1xuICB2b2x1bWU/OiBudW1iZXI7XG4gIC8qKiBPcHRpb25hbCBmYWRlLWluL291dCBkdXJhdGlvbiBpbiBtcy4gRGVmYXVsdCAwLiAqL1xuICBmYWRlTXM/OiBudW1iZXI7XG59XG5cbi8qKiBPcHRpb25zIGZvciBwbGF5U2Z4KCkuICovXG5leHBvcnQgaW50ZXJmYWNlIFNmeFBsYXlPcHRpb25zIHtcbiAgLyoqIFBlci1wbGF5IGdhaW4gbXVsdGlwbGllciBpbiBbMCwgMV0uIERlZmF1bHQgMS4gKi9cbiAgdm9sdW1lPzogbnVtYmVyO1xuICAvKiogQmFzZSBwbGF5YmFjayByYXRlLiBEZWZhdWx0IDEuICovXG4gIHJhdGU/OiBudW1iZXI7XG4gIC8qKiBSYW5kb20gXHUwMEIxIHBsYXliYWNrIHJhdGUgc3ByZWFkIChlLmcuIDAuMDggXHUyMTkyIFtyYXRlLTAuMDgsIHJhdGUrMC4wOF0pLiAqL1xuICBqaXR0ZXI/OiBudW1iZXI7XG4gIC8qKiBNaW5pbXVtIG1zIGJldHdlZW4gcGxheXMgb2YgdGhlIHNhbWUga2V5LiBEZWZhdWx0cyB0byBgZGVmYXVsdFNmeE1pbkdhcE1zYC4gKi9cbiAgbWluR2FwTXM/OiBudW1iZXI7XG59XG5cbi8qKiBIYW5kbGUgcmV0dXJuZWQgYnkgY3JlYXRlQXVkaW8oKS4gKi9cbmV4cG9ydCBpbnRlcmZhY2UgQXVkaW9NYW5hZ2VyIHtcbiAgLyoqIFVubG9ja2VkIEF1ZGlvQ29udGV4dCAobnVsbCBiZWZvcmUgZmlyc3QgdW5sb2NrIG9yIHdoZW4gdW5zdXBwb3J0ZWQpLiAqL1xuICByZWFkb25seSBjb250ZXh0OiBBdWRpb0NvbnRleHQgfCBudWxsO1xuICAvKiogQkdNIGdhaW4gYnVzIGZvciBjdXN0b20gcm91dGluZy4gKi9cbiAgcmVhZG9ubHkgYmdtR2FpbjogR2Fpbk5vZGUgfCBudWxsO1xuICAvKiogU0ZYIGdhaW4gYnVzIGZvciBjdXN0b20gV2ViIEF1ZGlvIHN5bnRocy4gKi9cbiAgcmVhZG9ubHkgc2Z4R2FpbjogR2Fpbk5vZGUgfCBudWxsO1xuICAvKiogTGF6aWx5IGNyZWF0ZXMgYW5kIHJlc3VtZXMgdGhlIEF1ZGlvQ29udGV4dDsgc2FmZSB0byBjYWxsIHJlcGVhdGVkbHkuICovXG4gIHVubG9jaygpOiBQcm9taXNlPHZvaWQ+O1xuICAvKiogUHJlbG9hZHMgbmFtZWQgYXVkaW8gVVJMcyBpbiBwYXJhbGxlbDsgbmV2ZXIgcmVqZWN0cyBvbiBtaXNzaW5nIGZpbGVzLiAqL1xuICBsb2FkKFxuICAgIHRyYWNrczogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgVVJMPixcbiAgKTogUHJvbWlzZTx7bG9hZGVkOiBzdHJpbmdbXTsgZmFpbGVkOiBzdHJpbmdbXX0+O1xuICAvKiogUGxheXMgYSBwcmVsb2FkZWQga2V5IG9yIFVSTCBhcyBsb29waW5nIEJHTS4gKi9cbiAgcGxheUJnbShrZXlPclVybDogc3RyaW5nLCBvcHRpb25zPzogQmdtUGxheU9wdGlvbnMpOiB2b2lkO1xuICAvKiogU3RvcHMgYWN0aXZlIEJHTSAod2l0aCBvcHRpb25hbCBmYWRlLW91dCBpbiBtcykuICovXG4gIHN0b3BCZ20oZmFkZU1zPzogbnVtYmVyKTogdm9pZDtcbiAgLyoqIFBsYXlzIGEgcHJlbG9hZGVkIGtleSBvciBVUkwgYXMgYSBvbmUtc2hvdCBTRlguICovXG4gIHBsYXlTZngoa2V5T3JVcmw6IHN0cmluZywgb3B0aW9ucz86IFNmeFBsYXlPcHRpb25zKTogdm9pZDtcbiAgc2V0TXV0ZWQobXV0ZWQ6IGJvb2xlYW4pOiB2b2lkO1xuICB0b2dnbGVNdXRlKCk6IGJvb2xlYW47XG4gIGlzTXV0ZWQoKTogYm9vbGVhbjtcbiAgc2V0QmdtVm9sdW1lKHZvbHVtZTogbnVtYmVyKTogdm9pZDtcbiAgc2V0U2Z4Vm9sdW1lKHZvbHVtZTogbnVtYmVyKTogdm9pZDtcbiAgLyoqIFN0b3BzIGF1ZGlvLCByZW1vdmVzIGdlc3R1cmUgbGlzdGVuZXJzLCBhbmQgY2xvc2VzIHRoZSBBdWRpb0NvbnRleHQuICovXG4gIGRpc3Bvc2UoKTogdm9pZDtcbn1cblxuZnVuY3Rpb24gY2xhbXAwMSh2OiBudW1iZXIpOiBudW1iZXIge1xuICByZXR1cm4gTnVtYmVyLmlzRmluaXRlKHYpID8gTWF0aC5taW4oMSwgTWF0aC5tYXgoMCwgdikpIDogMDtcbn1cblxuYXN5bmMgZnVuY3Rpb24gcmVhZFNhdmVkTXV0ZShrZXk6IHN0cmluZyk6IFByb21pc2U8Ym9vbGVhbiB8IG51bGw+IHtcbiAgY29uc3QgdmFsID0gYXdhaXQgbG9hZFN0YXRlPGJvb2xlYW4gfCBudWxsPihrZXksIG51bGwpO1xuICByZXR1cm4gdHlwZW9mIHZhbCA9PT0gJ2Jvb2xlYW4nID8gdmFsIDogbnVsbDtcbn1cblxuZnVuY3Rpb24gd3JpdGVTYXZlZE11dGUoa2V5OiBzdHJpbmcsIG11dGVkOiBib29sZWFuKTogdm9pZCB7XG4gIHZvaWQgc2F2ZVN0YXRlKGtleSwgbXV0ZWQpO1xufVxuXG4vKiogQ3JlYXRlcyBhbiBlbmdpbmUtYWdub3N0aWMgV2ViIEF1ZGlvIG1hbmFnZXIgd2l0aCBhdXRvbWF0aWMgZ2VzdHVyZSB1bmxvY2suICovXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlQXVkaW8ob3B0aW9uczogQXVkaW9PcHRpb25zID0ge30pOiBBdWRpb01hbmFnZXIge1xuICBsZXQgYmdtVm9sdW1lID0gY2xhbXAwMShvcHRpb25zLmJnbVZvbHVtZSA/PyAwLjUpO1xuICBsZXQgc2Z4Vm9sdW1lID0gY2xhbXAwMShvcHRpb25zLnNmeFZvbHVtZSA/PyAwLjgpO1xuICBsZXQgbXV0ZWQgPSBCb29sZWFuKG9wdGlvbnMubXV0ZWQgPz8gZmFsc2UpO1xuICBjb25zdCBtdXRlU3RvcmFnZUtleSA9IG9wdGlvbnMubXV0ZVN0b3JhZ2VLZXk7XG4gIGNvbnN0IGRlZmF1bHRTZnhNaW5HYXBNcyA9IE1hdGgubWF4KDAsIG9wdGlvbnMuZGVmYXVsdFNmeE1pbkdhcE1zID8/IDQwKTtcbiAgY29uc3Qgbm93ID0gb3B0aW9ucy5ub3cgPz8gKCgpID0+IHBlcmZvcm1hbmNlLm5vdygpKTtcblxuICBsZXQgY3R4OiBBdWRpb0NvbnRleHQgfCBudWxsID0gbnVsbDtcbiAgbGV0IG1hc3RlckdhaW46IEdhaW5Ob2RlIHwgbnVsbCA9IG51bGw7XG4gIGxldCBiZ21HYWluOiBHYWluTm9kZSB8IG51bGwgPSBudWxsO1xuICBsZXQgc2Z4R2FpbjogR2Fpbk5vZGUgfCBudWxsID0gbnVsbDtcbiAgbGV0IGRpc3Bvc2VkID0gZmFsc2U7XG4gIGxldCBtdXRlRXhwbGljaXRseVNldCA9IGZhbHNlO1xuXG4gIGNvbnN0IHJhd0J5dGVzID0gbmV3IE1hcDxzdHJpbmcsIEFycmF5QnVmZmVyPigpO1xuICBjb25zdCBkZWNvZGVkID0gbmV3IE1hcDxzdHJpbmcsIEF1ZGlvQnVmZmVyPigpO1xuICBjb25zdCBwZW5kaW5nTG9hZHMgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTx2b2lkPj4oKTtcbiAgY29uc3QgcmVnaXN0ZXJlZEtleXMgPSBuZXcgU2V0PHN0cmluZz4oKTtcbiAgY29uc3QgcGVuZGluZ0RlY29kZXMgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTxBdWRpb0J1ZmZlciB8IG51bGw+PigpO1xuICBjb25zdCBsYXN0U2Z4QXQgPSBuZXcgTWFwPHN0cmluZywgbnVtYmVyPigpO1xuXG4gIGxldCBjdXJyZW50QmdtOiB7XG4gICAga2V5OiBzdHJpbmc7XG4gICAgc291cmNlOiBBdWRpb0J1ZmZlclNvdXJjZU5vZGU7XG4gICAgZ2FpbjogR2Fpbk5vZGU7XG4gIH0gfCBudWxsID0gbnVsbDtcbiAgbGV0IHBlbmRpbmdCZ206IHtrZXk6IHN0cmluZzsgb3B0czogQmdtUGxheU9wdGlvbnN9IHwgbnVsbCA9IG51bGw7XG4gIGxldCBsb2FkaW5nQmdtS2V5OiBzdHJpbmcgfCBudWxsID0gbnVsbDtcbiAgbGV0IGJnbUdlbmVyYXRpb24gPSAwO1xuXG4gIGlmIChtdXRlU3RvcmFnZUtleSkge1xuICAgIHZvaWQgcmVhZFNhdmVkTXV0ZShtdXRlU3RvcmFnZUtleSkudGhlbigoc2F2ZWQpID0+IHtcbiAgICAgIGlmICghZGlzcG9zZWQgJiYgIW11dGVFeHBsaWNpdGx5U2V0ICYmIHNhdmVkICE9PSBudWxsKSB7XG4gICAgICAgIG11dGVkID0gc2F2ZWQ7XG4gICAgICAgIHN5bmNHYWlucygpO1xuICAgICAgfVxuICAgIH0pO1xuICB9XG5cbiAgZnVuY3Rpb24gc3luY0dhaW5zKCk6IHZvaWQge1xuICAgIGlmIChtYXN0ZXJHYWluKSBtYXN0ZXJHYWluLmdhaW4udmFsdWUgPSBtdXRlZCA/IDAgOiAxO1xuICAgIGlmIChiZ21HYWluKSBiZ21HYWluLmdhaW4udmFsdWUgPSBiZ21Wb2x1bWU7XG4gICAgaWYgKHNmeEdhaW4pIHNmeEdhaW4uZ2Fpbi52YWx1ZSA9IHNmeFZvbHVtZTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGVuc3VyZUNvbnRleHQoKTogQXVkaW9Db250ZXh0IHwgbnVsbCB7XG4gICAgaWYgKGRpc3Bvc2VkKSByZXR1cm4gbnVsbDtcbiAgICBpZiAoY3R4KSByZXR1cm4gY3R4O1xuICAgIGNvbnN0IGN0b3IgPVxuICAgICAgb3B0aW9ucy5jcmVhdGVDb250ZXh0ID8/XG4gICAgICAoKCkgPT4ge1xuICAgICAgICBjb25zdCBBdWRpb0N0eCA9XG4gICAgICAgICAgZ2xvYmFsVGhpcy5BdWRpb0NvbnRleHQgPz9cbiAgICAgICAgICAoZ2xvYmFsVGhpcyBhcyB7d2Via2l0QXVkaW9Db250ZXh0PzogdHlwZW9mIEF1ZGlvQ29udGV4dH0pXG4gICAgICAgICAgICAud2Via2l0QXVkaW9Db250ZXh0O1xuICAgICAgICBpZiAoIUF1ZGlvQ3R4KSB0aHJvdyBuZXcgRXJyb3IoJ0F1ZGlvQ29udGV4dCB1bmF2YWlsYWJsZScpO1xuICAgICAgICByZXR1cm4gbmV3IEF1ZGlvQ3R4KCk7XG4gICAgICB9KTtcbiAgICB0cnkge1xuICAgICAgY3R4ID0gY3RvcigpO1xuICAgICAgbWFzdGVyR2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgICBiZ21HYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIHNmeEdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgYmdtR2Fpbi5jb25uZWN0KG1hc3RlckdhaW4pO1xuICAgICAgc2Z4R2Fpbi5jb25uZWN0KG1hc3RlckdhaW4pO1xuICAgICAgbWFzdGVyR2Fpbi5jb25uZWN0KGN0eC5kZXN0aW5hdGlvbik7XG4gICAgICBzeW5jR2FpbnMoKTtcbiAgICAgIHJldHVybiBjdHg7XG4gICAgfSBjYXRjaCB7XG4gICAgICBjdHggPSBudWxsO1xuICAgICAgcmV0dXJuIG51bGw7XG4gICAgfVxuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gZmV0Y2hCeXRlcyh1cmw6IHN0cmluZyB8IFVSTCk6IFByb21pc2U8QXJyYXlCdWZmZXIgfCBudWxsPiB7XG4gICAgdHJ5IHtcbiAgICAgIC8vIFBsYWluIHN0cmluZyBmZXRjaCgpIHdvcmtzIGluc2lkZSB0aGUgYmxvYjogcHJldmlldyBpZnJhbWUgYnJpZGdlLlxuICAgICAgY29uc3QgcmVzID0gYXdhaXQgZmV0Y2goU3RyaW5nKHVybCkpO1xuICAgICAgaWYgKCFyZXMub2spIHJldHVybiBudWxsO1xuICAgICAgcmV0dXJuIGF3YWl0IHJlcy5hcnJheUJ1ZmZlcigpO1xuICAgIH0gY2F0Y2gge1xuICAgICAgcmV0dXJuIG51bGw7XG4gICAgfVxuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gcmVzb2x2ZUJ1ZmZlcihrZXlPclVybDogc3RyaW5nKTogUHJvbWlzZTxBdWRpb0J1ZmZlciB8IG51bGw+IHtcbiAgICBpZiAoZGlzcG9zZWQpIHJldHVybiBudWxsO1xuICAgIGNvbnN0IGNhY2hlZCA9IGRlY29kZWQuZ2V0KGtleU9yVXJsKTtcbiAgICBpZiAoY2FjaGVkKSByZXR1cm4gY2FjaGVkO1xuICAgIGNvbnN0IGluZmxpZ2h0ID0gcGVuZGluZ0RlY29kZXMuZ2V0KGtleU9yVXJsKTtcbiAgICBpZiAoaW5mbGlnaHQpIHJldHVybiBpbmZsaWdodDtcblxuICAgIGNvbnN0IHRhc2sgPSAoYXN5bmMgKCkgPT4ge1xuICAgICAgdHJ5IHtcbiAgICAgICAgY29uc3QgcGVuZGluZ0xvYWQgPSBwZW5kaW5nTG9hZHMuZ2V0KGtleU9yVXJsKTtcbiAgICAgICAgaWYgKHBlbmRpbmdMb2FkKSB7XG4gICAgICAgICAgYXdhaXQgcGVuZGluZ0xvYWQ7XG4gICAgICAgICAgaWYgKGRpc3Bvc2VkKSByZXR1cm4gbnVsbDtcbiAgICAgICAgICBjb25zdCBhZnRlckxvYWQgPSBkZWNvZGVkLmdldChrZXlPclVybCk7XG4gICAgICAgICAgaWYgKGFmdGVyTG9hZCkgcmV0dXJuIGFmdGVyTG9hZDtcbiAgICAgICAgfVxuICAgICAgICBjb25zdCBhdWRpb0N0eCA9IGVuc3VyZUNvbnRleHQoKTtcbiAgICAgICAgaWYgKCFhdWRpb0N0eCkgcmV0dXJuIG51bGw7XG4gICAgICAgIGxldCBieXRlcyA9IHJhd0J5dGVzLmdldChrZXlPclVybCk7XG4gICAgICAgIGlmICghYnl0ZXMpIHtcbiAgICAgICAgICBpZiAocmVnaXN0ZXJlZEtleXMuaGFzKGtleU9yVXJsKSkgcmV0dXJuIG51bGw7XG4gICAgICAgICAgY29uc3QgZmV0Y2hlZCA9IGF3YWl0IGZldGNoQnl0ZXMoa2V5T3JVcmwpO1xuICAgICAgICAgIGlmICghZmV0Y2hlZCB8fCBkaXNwb3NlZCkgcmV0dXJuIG51bGw7XG4gICAgICAgICAgYnl0ZXMgPSBmZXRjaGVkO1xuICAgICAgICB9XG4gICAgICAgIC8vIFNsaWNlIHNvIGRlY29kZUF1ZGlvRGF0YSBkZXRhY2hpbmcgdGhlIGJ1ZmZlciBkb2VzIG5vdCBjb3JydXB0IGNhY2hlLlxuICAgICAgICBjb25zdCBidWYgPSBhd2FpdCBhdWRpb0N0eC5kZWNvZGVBdWRpb0RhdGEoYnl0ZXMuc2xpY2UoMCkpO1xuICAgICAgICBpZiAoZGlzcG9zZWQpIHJldHVybiBudWxsO1xuICAgICAgICByYXdCeXRlcy5kZWxldGUoa2V5T3JVcmwpO1xuICAgICAgICBkZWNvZGVkLnNldChrZXlPclVybCwgYnVmKTtcbiAgICAgICAgcmV0dXJuIGJ1ZjtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICByYXdCeXRlcy5kZWxldGUoa2V5T3JVcmwpO1xuICAgICAgICByZXR1cm4gbnVsbDtcbiAgICAgIH0gZmluYWxseSB7XG4gICAgICAgIHBlbmRpbmdEZWNvZGVzLmRlbGV0ZShrZXlPclVybCk7XG4gICAgICB9XG4gICAgfSkoKTtcbiAgICBwZW5kaW5nRGVjb2Rlcy5zZXQoa2V5T3JVcmwsIHRhc2spO1xuICAgIHJldHVybiB0YXNrO1xuICB9XG5cbiAgZnVuY3Rpb24gc3RvcEJnbShmYWRlTXMgPSAwKTogdm9pZCB7XG4gICAgYmdtR2VuZXJhdGlvbisrO1xuICAgIHBlbmRpbmdCZ20gPSBudWxsO1xuICAgIGxvYWRpbmdCZ21LZXkgPSBudWxsO1xuICAgIGlmICghY3VycmVudEJnbSkgcmV0dXJuO1xuICAgIGNvbnN0IGFjdGl2ZSA9IGN1cnJlbnRCZ207XG4gICAgY3VycmVudEJnbSA9IG51bGw7XG4gICAgdHJ5IHtcbiAgICAgIGlmIChmYWRlTXMgPiAwICYmIGN0eCAmJiBhY3RpdmUuZ2Fpbi5nYWluLmxpbmVhclJhbXBUb1ZhbHVlQXRUaW1lKSB7XG4gICAgICAgIGNvbnN0IHQgPSBjdHguY3VycmVudFRpbWU7XG4gICAgICAgIGFjdGl2ZS5nYWluLmdhaW4uY2FuY2VsU2NoZWR1bGVkVmFsdWVzPy4odCk7XG4gICAgICAgIGFjdGl2ZS5nYWluLmdhaW4uc2V0VmFsdWVBdFRpbWU/LihhY3RpdmUuZ2Fpbi5nYWluLnZhbHVlLCB0KTtcbiAgICAgICAgYWN0aXZlLmdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSgwLCB0ICsgZmFkZU1zIC8gMTAwMCk7XG4gICAgICAgIGFjdGl2ZS5zb3VyY2Uuc3RvcCh0ICsgZmFkZU1zIC8gMTAwMCk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBhY3RpdmUuc291cmNlLnN0b3AoKTtcbiAgICAgIH1cbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIFNvdXJjZSBtYXkgYWxyZWFkeSBoYXZlIGVuZGVkLlxuICAgIH1cbiAgfVxuXG4gIGZ1bmN0aW9uIHN0YXJ0QmdtTm93KGtleTogc3RyaW5nLCBvcHRzOiBCZ21QbGF5T3B0aW9ucywgZ2VuOiBudW1iZXIpOiB2b2lkIHtcbiAgICBsb2FkaW5nQmdtS2V5ID0ga2V5O1xuICAgIHZvaWQgcmVzb2x2ZUJ1ZmZlcihrZXkpLnRoZW4oKGJ1ZmZlcikgPT4ge1xuICAgICAgaWYgKGdlbiA9PT0gYmdtR2VuZXJhdGlvbiAmJiBsb2FkaW5nQmdtS2V5ID09PSBrZXkpIHtcbiAgICAgICAgbG9hZGluZ0JnbUtleSA9IG51bGw7XG4gICAgICB9XG4gICAgICBpZiAoZGlzcG9zZWQgfHwgZ2VuICE9PSBiZ21HZW5lcmF0aW9uIHx8ICFidWZmZXIgfHwgIWN0eCB8fCAhYmdtR2Fpbikge1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgICBpZiAoY3R4LnN0YXRlID09PSAnc3VzcGVuZGVkJykge1xuICAgICAgICBwZW5kaW5nQmdtID0ge2tleSwgb3B0c307XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIGNvbnN0IHNvdXJjZSA9IGN0eC5jcmVhdGVCdWZmZXJTb3VyY2UoKTtcbiAgICAgIGNvbnN0IGdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgY29uc3QgdGFyZ2V0Vm9sID0gY2xhbXAwMShvcHRzLnZvbHVtZSA/PyAxKTtcbiAgICAgIHNvdXJjZS5idWZmZXIgPSBidWZmZXI7XG4gICAgICBzb3VyY2UubG9vcCA9IG9wdHMubG9vcCA/PyB0cnVlO1xuICAgICAgc291cmNlLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBnYWluLmNvbm5lY3QoYmdtR2Fpbik7XG4gICAgICBjb25zdCBmYWRlTXMgPSBNYXRoLm1heCgwLCBvcHRzLmZhZGVNcyA/PyAwKTtcbiAgICAgIGlmIChmYWRlTXMgPiAwICYmIGdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSkge1xuICAgICAgICBjb25zdCB0ID0gY3R4LmN1cnJlbnRUaW1lO1xuICAgICAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWU/LigwLCB0KTtcbiAgICAgICAgZ2Fpbi5nYWluLmxpbmVhclJhbXBUb1ZhbHVlQXRUaW1lKHRhcmdldFZvbCwgdCArIGZhZGVNcyAvIDEwMDApO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgZ2Fpbi5nYWluLnZhbHVlID0gdGFyZ2V0Vm9sO1xuICAgICAgfVxuICAgICAgc291cmNlLm9uZW5kZWQgPSAoKSA9PiB7XG4gICAgICAgIGlmIChjdXJyZW50QmdtPy5zb3VyY2UgPT09IHNvdXJjZSkge1xuICAgICAgICAgIGN1cnJlbnRCZ20gPSBudWxsO1xuICAgICAgICB9XG4gICAgICB9O1xuICAgICAgc291cmNlLnN0YXJ0KCk7XG4gICAgICBjdXJyZW50QmdtID0ge2tleSwgc291cmNlLCBnYWlufTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIHBsYXlCZ20oa2V5T3JVcmw6IHN0cmluZywgb3B0czogQmdtUGxheU9wdGlvbnMgPSB7fSk6IHZvaWQge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIGlmIChjdXJyZW50QmdtPy5rZXkgPT09IGtleU9yVXJsIHx8IGxvYWRpbmdCZ21LZXkgPT09IGtleU9yVXJsKSByZXR1cm47XG4gICAgc3RvcEJnbShvcHRzLmZhZGVNcyA/PyAwKTtcbiAgICBjb25zdCBnZW4gPSArK2JnbUdlbmVyYXRpb247XG4gICAgY29uc3QgYXVkaW9DdHggPSBlbnN1cmVDb250ZXh0KCk7XG4gICAgaWYgKCFhdWRpb0N0eCB8fCBhdWRpb0N0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcpIHtcbiAgICAgIHBlbmRpbmdCZ20gPSB7a2V5OiBrZXlPclVybCwgb3B0c307XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIHN0YXJ0QmdtTm93KGtleU9yVXJsLCBvcHRzLCBnZW4pO1xuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gdW5sb2NrKCk6IFByb21pc2U8dm9pZD4ge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIGNvbnN0IGF1ZGlvQ3R4ID0gZW5zdXJlQ29udGV4dCgpO1xuICAgIGlmICghYXVkaW9DdHgpIHJldHVybjtcbiAgICBpZiAoYXVkaW9DdHguc3RhdGUgPT09ICdzdXNwZW5kZWQnKSB7XG4gICAgICB0cnkge1xuICAgICAgICBhd2FpdCBhdWRpb0N0eC5yZXN1bWUoKTtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgfVxuICAgIGlmIChhdWRpb0N0eC5zdGF0ZSA9PT0gJ3J1bm5pbmcnKSB7XG4gICAgICBhYm9ydC5hYm9ydCgpO1xuICAgICAgaWYgKHBlbmRpbmdCZ20gJiYgIWRpc3Bvc2VkKSB7XG4gICAgICAgIGNvbnN0IHtrZXksIG9wdHN9ID0gcGVuZGluZ0JnbTtcbiAgICAgICAgcGVuZGluZ0JnbSA9IG51bGw7XG4gICAgICAgIHN0YXJ0QmdtTm93KGtleSwgb3B0cywgYmdtR2VuZXJhdGlvbik7XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgY29uc3QgYWJvcnQgPSBuZXcgQWJvcnRDb250cm9sbGVyKCk7XG4gIGNvbnN0IHdpbiA9IChnbG9iYWxUaGlzIGFzIHt3aW5kb3c/OiBXaW5kb3d9KS53aW5kb3c7XG4gIGlmICh3aW4/LmFkZEV2ZW50TGlzdGVuZXIpIHtcbiAgICBjb25zdCBvbkdlc3R1cmUgPSAoKSA9PiB7XG4gICAgICB2b2lkIHVubG9jaygpO1xuICAgIH07XG4gICAgd2luLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgb25HZXN0dXJlLCB7c2lnbmFsOiBhYm9ydC5zaWduYWx9KTtcbiAgICB3aW4uYWRkRXZlbnRMaXN0ZW5lcigna2V5ZG93bicsIG9uR2VzdHVyZSwge3NpZ25hbDogYWJvcnQuc2lnbmFsfSk7XG4gIH1cblxuICByZXR1cm4ge1xuICAgIGdldCBjb250ZXh0KCkge1xuICAgICAgcmV0dXJuIGN0eDtcbiAgICB9LFxuICAgIGdldCBiZ21HYWluKCkge1xuICAgICAgcmV0dXJuIGJnbUdhaW47XG4gICAgfSxcbiAgICBnZXQgc2Z4R2FpbigpIHtcbiAgICAgIHJldHVybiBzZnhHYWluO1xuICAgIH0sXG4gICAgdW5sb2NrLFxuICAgIGFzeW5jIGxvYWQodHJhY2tzKSB7XG4gICAgICBpZiAoZGlzcG9zZWQpIHJldHVybiB7bG9hZGVkOiBbXSwgZmFpbGVkOiBPYmplY3Qua2V5cyh0cmFja3MpfTtcbiAgICAgIGNvbnN0IGxvYWRlZDogc3RyaW5nW10gPSBbXTtcbiAgICAgIGNvbnN0IGZhaWxlZDogc3RyaW5nW10gPSBbXTtcbiAgICAgIGF3YWl0IFByb21pc2UuYWxsKFxuICAgICAgICBPYmplY3QuZW50cmllcyh0cmFja3MpLm1hcCgoW2tleSwgdXJsXSkgPT4ge1xuICAgICAgICAgIHJlZ2lzdGVyZWRLZXlzLmFkZChrZXkpO1xuICAgICAgICAgIGNvbnN0IHRhc2sgPSAoYXN5bmMgKCkgPT4ge1xuICAgICAgICAgICAgY29uc3QgYnl0ZXMgPSBhd2FpdCBmZXRjaEJ5dGVzKHVybCk7XG4gICAgICAgICAgICBpZiAoIWJ5dGVzIHx8IGRpc3Bvc2VkKSB7XG4gICAgICAgICAgICAgIGZhaWxlZC5wdXNoKGtleSk7XG4gICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChjdHgpIHtcbiAgICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCBidWYgPSBhd2FpdCBjdHguZGVjb2RlQXVkaW9EYXRhKGJ5dGVzLnNsaWNlKDApKTtcbiAgICAgICAgICAgICAgICBpZiAoZGlzcG9zZWQpIHtcbiAgICAgICAgICAgICAgICAgIGZhaWxlZC5wdXNoKGtleSk7XG4gICAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGRlY29kZWQuc2V0KGtleSwgYnVmKTtcbiAgICAgICAgICAgICAgICBsb2FkZWQucHVzaChrZXkpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgICAgICAgZmFpbGVkLnB1c2goa2V5KTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJhd0J5dGVzLnNldChrZXksIGJ5dGVzKTtcbiAgICAgICAgICAgIGxvYWRlZC5wdXNoKGtleSk7XG4gICAgICAgICAgfSkoKTtcbiAgICAgICAgICBjb25zdCB0cmFja2VkID0gdGFzay5maW5hbGx5KCgpID0+IHtcbiAgICAgICAgICAgIGlmIChwZW5kaW5nTG9hZHMuZ2V0KGtleSkgPT09IHRyYWNrZWQpIHtcbiAgICAgICAgICAgICAgcGVuZGluZ0xvYWRzLmRlbGV0ZShrZXkpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgIH0pO1xuICAgICAgICAgIHBlbmRpbmdMb2Fkcy5zZXQoa2V5LCB0cmFja2VkKTtcbiAgICAgICAgICByZXR1cm4gdHJhY2tlZDtcbiAgICAgICAgfSksXG4gICAgICApO1xuICAgICAgcmV0dXJuIHtsb2FkZWQsIGZhaWxlZH07XG4gICAgfSxcbiAgICBwbGF5QmdtLFxuICAgIHN0b3BCZ20sXG4gICAgcGxheVNmeChrZXlPclVybCwgb3B0cyA9IHt9KSB7XG4gICAgICBpZiAoZGlzcG9zZWQgfHwgbXV0ZWQpIHJldHVybjtcbiAgICAgIGNvbnN0IGF1ZGlvQ3R4ID0gZW5zdXJlQ29udGV4dCgpO1xuICAgICAgaWYgKCFhdWRpb0N0eCB8fCBhdWRpb0N0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcgfHwgIXNmeEdhaW4pIHJldHVybjtcbiAgICAgIGNvbnN0IG1pbkdhcCA9IG9wdHMubWluR2FwTXMgPz8gZGVmYXVsdFNmeE1pbkdhcE1zO1xuICAgICAgY29uc3QgdCA9IG5vdygpO1xuICAgICAgY29uc3QgcHJldiA9IGxhc3RTZnhBdC5nZXQoa2V5T3JVcmwpO1xuICAgICAgaWYgKG1pbkdhcCA+IDAgJiYgcHJldiAhPT0gdW5kZWZpbmVkICYmIHQgLSBwcmV2IDwgbWluR2FwKSByZXR1cm47XG4gICAgICBsYXN0U2Z4QXQuc2V0KGtleU9yVXJsLCB0KTtcblxuICAgICAgdm9pZCByZXNvbHZlQnVmZmVyKGtleU9yVXJsKS50aGVuKChidWZmZXIpID0+IHtcbiAgICAgICAgaWYgKGRpc3Bvc2VkIHx8IG11dGVkIHx8ICFidWZmZXIgfHwgIWN0eCB8fCAhc2Z4R2FpbikgcmV0dXJuO1xuICAgICAgICBjb25zdCBzb3VyY2UgPSBjdHguY3JlYXRlQnVmZmVyU291cmNlKCk7XG4gICAgICAgIGNvbnN0IGdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgICBzb3VyY2UuYnVmZmVyID0gYnVmZmVyO1xuICAgICAgICBjb25zdCBiYXNlUmF0ZSA9IG9wdHMucmF0ZSA/PyAxO1xuICAgICAgICBjb25zdCBqaXR0ZXIgPSBvcHRzLmppdHRlciA/PyAwO1xuICAgICAgICBpZiAoc291cmNlLnBsYXliYWNrUmF0ZSkge1xuICAgICAgICAgIHNvdXJjZS5wbGF5YmFja1JhdGUudmFsdWUgPVxuICAgICAgICAgICAgaml0dGVyID4gMFxuICAgICAgICAgICAgICA/IE1hdGgubWF4KDAuMjUsIGJhc2VSYXRlICsgKE1hdGgucmFuZG9tKCkgKiAyIC0gMSkgKiBqaXR0ZXIpXG4gICAgICAgICAgICAgIDogYmFzZVJhdGU7XG4gICAgICAgIH1cbiAgICAgICAgZ2Fpbi5nYWluLnZhbHVlID0gY2xhbXAwMShvcHRzLnZvbHVtZSA/PyAxKTtcbiAgICAgICAgc291cmNlLmNvbm5lY3QoZ2Fpbik7XG4gICAgICAgIGdhaW4uY29ubmVjdChzZnhHYWluKTtcbiAgICAgICAgc291cmNlLnN0YXJ0KCk7XG4gICAgICB9KTtcbiAgICB9LFxuICAgIHNldE11dGVkKG5leHQpIHtcbiAgICAgIG11dGVFeHBsaWNpdGx5U2V0ID0gdHJ1ZTtcbiAgICAgIG11dGVkID0gQm9vbGVhbihuZXh0KTtcbiAgICAgIHN5bmNHYWlucygpO1xuICAgICAgaWYgKG11dGVTdG9yYWdlS2V5KSB3cml0ZVNhdmVkTXV0ZShtdXRlU3RvcmFnZUtleSwgbXV0ZWQpO1xuICAgIH0sXG4gICAgdG9nZ2xlTXV0ZSgpIHtcbiAgICAgIG11dGVFeHBsaWNpdGx5U2V0ID0gdHJ1ZTtcbiAgICAgIG11dGVkID0gIW11dGVkO1xuICAgICAgc3luY0dhaW5zKCk7XG4gICAgICBpZiAobXV0ZVN0b3JhZ2VLZXkpIHdyaXRlU2F2ZWRNdXRlKG11dGVTdG9yYWdlS2V5LCBtdXRlZCk7XG4gICAgICByZXR1cm4gbXV0ZWQ7XG4gICAgfSxcbiAgICBpc011dGVkOiAoKSA9PiBtdXRlZCxcbiAgICBzZXRCZ21Wb2x1bWUodm9sdW1lKSB7XG4gICAgICBiZ21Wb2x1bWUgPSBjbGFtcDAxKHZvbHVtZSk7XG4gICAgICBzeW5jR2FpbnMoKTtcbiAgICB9LFxuICAgIHNldFNmeFZvbHVtZSh2b2x1bWUpIHtcbiAgICAgIHNmeFZvbHVtZSA9IGNsYW1wMDEodm9sdW1lKTtcbiAgICAgIHN5bmNHYWlucygpO1xuICAgIH0sXG4gICAgZGlzcG9zZSgpIHtcbiAgICAgIGRpc3Bvc2VkID0gdHJ1ZTtcbiAgICAgIHN0b3BCZ20oKTtcbiAgICAgIGFib3J0LmFib3J0KCk7XG4gICAgICBjb25zdCB0b0Nsb3NlID0gY3R4O1xuICAgICAgY3R4ID0gbnVsbDtcbiAgICAgIG1hc3RlckdhaW4gPSBudWxsO1xuICAgICAgYmdtR2FpbiA9IG51bGw7XG4gICAgICBzZnhHYWluID0gbnVsbDtcbiAgICAgIHZvaWQgdG9DbG9zZT8uY2xvc2U/LigpLmNhdGNoKCgpID0+IHt9KTtcbiAgICB9LFxuICB9O1xufVxuIiwgImltcG9ydCB7IGNyZWF0ZUF1ZGlvLCB0eXBlIEF1ZGlvTWFuYWdlciB9IGZyb20gJ0BwaWxsb3dmb3J0L3dlYi1raXQvYXVkaW8nO1xuaW1wb3J0IHR5cGUgeyBBdWRpb0NsaXBJZCB9IGZyb20gJy4vdHlwZXMnO1xuXG5pbnRlcmZhY2UgQWN0aXZlQ2xpcCB7XG4gIGlkOiBBdWRpb0NsaXBJZDtcbiAgc3RhcnRUaW1lOiBudW1iZXI7XG4gIGR1cmF0aW9uOiBudW1iZXI7XG4gIG5vZGVzOiBBdWRpb05vZGVbXTtcbiAgdGltZXJzOiBudW1iZXJbXTtcbn1cblxuZXhwb3J0IGNsYXNzIFJldHJvQXVkaW9FbmdpbmUge1xuICBwcml2YXRlIGF1ZGlvOiBBdWRpb01hbmFnZXI7XG4gIHByaXZhdGUgYmdtTG9hZGVkID0gZmFsc2U7XG4gIHByaXZhdGUgYmdtU3RhcnRlZCA9IGZhbHNlO1xuICBwcml2YXRlIGJnbVZvbHVtZUJhc2UgPSAwLjM2O1xuICBwcml2YXRlIGFjdGl2ZUNsaXA6IEFjdGl2ZUNsaXAgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBub2lzZUJ1ZmZlcjogQXVkaW9CdWZmZXIgfCBudWxsID0gbnVsbDtcbiAgcHJpdmF0ZSBjbGlwRW5lcmd5UGhhc2UgPSAwO1xuXG4gIGNvbnN0cnVjdG9yKCkge1xuICAgIHRoaXMuYXVkaW8gPSBjcmVhdGVBdWRpbyh7XG4gICAgICBiZ21Wb2x1bWU6IHRoaXMuYmdtVm9sdW1lQmFzZSxcbiAgICAgIHNmeFZvbHVtZTogMC43OCxcbiAgICAgIG11dGVTdG9yYWdlS2V5OiAnbmluZXRpZXNfc29tZXRoaW5nX211dGVkJyxcbiAgICAgIGRlZmF1bHRTZnhNaW5HYXBNczogMzAsXG4gICAgfSk7XG4gIH1cblxuICBwdWJsaWMgYXN5bmMgcHJlbG9hZCgpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICBjb25zdCByZXMgPSBhd2FpdCB0aGlzLmF1ZGlvLmxvYWQoe1xuICAgICAgYmdtOiAnYXNzZXRzL2F1ZGlvL2JnbV85MHMubXAzJyxcbiAgICB9KTtcbiAgICB0aGlzLmJnbUxvYWRlZCA9IHJlcy5sb2FkZWQuaW5jbHVkZXMoJ2JnbScpO1xuICB9XG5cbiAgcHVibGljIHVubG9ja0FuZFN0YXJ0QmdtKCk6IHZvaWQge1xuICAgIHRoaXMuYXVkaW8udW5sb2NrKCk7XG4gICAgaWYgKHRoaXMuYmdtTG9hZGVkICYmICF0aGlzLmJnbVN0YXJ0ZWQpIHtcbiAgICAgIHRoaXMuYmdtU3RhcnRlZCA9IHRydWU7XG4gICAgICB0aGlzLmF1ZGlvLnBsYXlCZ20oJ2JnbScsIHsgbG9vcDogdHJ1ZSwgdm9sdW1lOiB0aGlzLmJnbVZvbHVtZUJhc2UsIGZhZGVNczogMzUwIH0pO1xuICAgIH1cbiAgfVxuXG4gIHB1YmxpYyBpc011dGVkKCk6IGJvb2xlYW4ge1xuICAgIHJldHVybiB0aGlzLmF1ZGlvLmlzTXV0ZWQoKTtcbiAgfVxuXG4gIHB1YmxpYyB0b2dnbGVNdXRlKCk6IGJvb2xlYW4ge1xuICAgIHRoaXMuYXVkaW8udW5sb2NrKCk7XG4gICAgY29uc3QgbXV0ZWQgPSB0aGlzLmF1ZGlvLnRvZ2dsZU11dGUoKTtcbiAgICBpZiAoIW11dGVkICYmIHRoaXMuYmdtTG9hZGVkICYmICF0aGlzLmJnbVN0YXJ0ZWQpIHtcbiAgICAgIHRoaXMuYmdtU3RhcnRlZCA9IHRydWU7XG4gICAgICB0aGlzLmF1ZGlvLnBsYXlCZ20oJ2JnbScsIHsgbG9vcDogdHJ1ZSwgdm9sdW1lOiB0aGlzLmJnbVZvbHVtZUJhc2UsIGZhZGVNczogMjUwIH0pO1xuICAgIH1cbiAgICByZXR1cm4gbXV0ZWQ7XG4gIH1cblxuICBwdWJsaWMgaXNDbGlwUGxheWluZygpOiBib29sZWFuIHtcbiAgICBpZiAoIXRoaXMuYWN0aXZlQ2xpcCB8fCAhdGhpcy5hdWRpby5jb250ZXh0KSByZXR1cm4gZmFsc2U7XG4gICAgcmV0dXJuIHRoaXMuYXVkaW8uY29udGV4dC5jdXJyZW50VGltZSA8IHRoaXMuYWN0aXZlQ2xpcC5zdGFydFRpbWUgKyB0aGlzLmFjdGl2ZUNsaXAuZHVyYXRpb247XG4gIH1cblxuICBwdWJsaWMgZ2V0Q2xpcFByb2dyZXNzKCk6IG51bWJlciB7XG4gICAgaWYgKCF0aGlzLmFjdGl2ZUNsaXAgfHwgIXRoaXMuYXVkaW8uY29udGV4dCkgcmV0dXJuIDA7XG4gICAgY29uc3QgZWxhcHNlZCA9IHRoaXMuYXVkaW8uY29udGV4dC5jdXJyZW50VGltZSAtIHRoaXMuYWN0aXZlQ2xpcC5zdGFydFRpbWU7XG4gICAgcmV0dXJuIE1hdGgubWF4KDAsIE1hdGgubWluKDEsIGVsYXBzZWQgLyB0aGlzLmFjdGl2ZUNsaXAuZHVyYXRpb24pKTtcbiAgfVxuXG4gIHB1YmxpYyBnZXRWaXN1YWxpemVyQmFycyhiYXJDb3VudDogbnVtYmVyLCB0aW1lU2VjOiBudW1iZXIpOiBudW1iZXJbXSB7XG4gICAgY29uc3QgYmFyczogbnVtYmVyW10gPSBbXTtcbiAgICBjb25zdCBwbGF5aW5nID0gdGhpcy5pc0NsaXBQbGF5aW5nKCk7XG4gICAgdGhpcy5jbGlwRW5lcmd5UGhhc2UgPSB0aW1lU2VjO1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgYmFyQ291bnQ7IGkrKykge1xuICAgICAgaWYgKHBsYXlpbmcgJiYgIXRoaXMuaXNNdXRlZCgpKSB7XG4gICAgICAgIGNvbnN0IHdhdmUxID0gTWF0aC5zaW4odGltZVNlYyAqIDE0ICsgaSAqIDAuNzUpICogMC4zNSArIDAuNDU7XG4gICAgICAgIGNvbnN0IHdhdmUyID0gTWF0aC5jb3ModGltZVNlYyAqIDIzIC0gaSAqIDEuMTUpICogMC4yNSArIDAuMjU7XG4gICAgICAgIGNvbnN0IGNlbnRlckJvb3N0ID0gMSAtIE1hdGguYWJzKGkgLSAoYmFyQ291bnQgLSAxKSAvIDIpIC8gKGJhckNvdW50ICogMC43NSk7XG4gICAgICAgIGJhcnMucHVzaChNYXRoLm1heCgwLjE0LCBNYXRoLm1pbigxLCAod2F2ZTEgKyB3YXZlMikgKiAoMC42NSArIGNlbnRlckJvb3N0ICogMC40NSkpKSk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBjb25zdCBpZGxlID0gMC4xICsgMC4wNiAqIE1hdGguc2luKHRpbWVTZWMgKiAzLjUgKyBpICogMC42KTtcbiAgICAgICAgYmFycy5wdXNoKGlkbGUpO1xuICAgICAgfVxuICAgIH1cbiAgICByZXR1cm4gYmFycztcbiAgfVxuXG4gIHB1YmxpYyBzdG9wQWN0aXZlQ2xpcCgpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMuYWN0aXZlQ2xpcCkgcmV0dXJuO1xuICAgIGZvciAoY29uc3QgdGltZXIgb2YgdGhpcy5hY3RpdmVDbGlwLnRpbWVycykge1xuICAgICAgd2luZG93LmNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgfVxuICAgIGZvciAoY29uc3Qgbm9kZSBvZiB0aGlzLmFjdGl2ZUNsaXAubm9kZXMpIHtcbiAgICAgIHRyeSB7XG4gICAgICAgIGlmICgnc3RvcCcgaW4gbm9kZSAmJiB0eXBlb2YgKG5vZGUgYXMgT3NjaWxsYXRvck5vZGUpLnN0b3AgPT09ICdmdW5jdGlvbicpIHtcbiAgICAgICAgICAobm9kZSBhcyBPc2NpbGxhdG9yTm9kZSkuc3RvcCgpO1xuICAgICAgICB9XG4gICAgICAgIG5vZGUuZGlzY29ubmVjdCgpO1xuICAgICAgfSBjYXRjaCB7XG4gICAgICAgIC8vIElnbm9yZSBhbHJlYWR5LXN0b3BwZWQgbm9kZXMuXG4gICAgICB9XG4gICAgfVxuICAgIHRoaXMuYWN0aXZlQ2xpcCA9IG51bGw7XG4gICAgdGhpcy5yZXN0b3JlQmdtVm9sdW1lKCk7XG4gIH1cblxuICBwcml2YXRlIGR1Y2tCZ21Wb2x1bWUoKTogdm9pZCB7XG4gICAgdGhpcy5hdWRpby5zZXRCZ21Wb2x1bWUoMC4wOCk7XG4gIH1cblxuICBwcml2YXRlIHJlc3RvcmVCZ21Wb2x1bWUoKTogdm9pZCB7XG4gICAgdGhpcy5hdWRpby5zZXRCZ21Wb2x1bWUodGhpcy5iZ21Wb2x1bWVCYXNlKTtcbiAgfVxuXG4gIHByaXZhdGUgZW5zdXJlQ29udGV4dCgpOiB7IGN0eDogQXVkaW9Db250ZXh0OyBvdXQ6IEdhaW5Ob2RlIH0gfCBudWxsIHtcbiAgICB0aGlzLmF1ZGlvLnVubG9jaygpO1xuICAgIGNvbnN0IGN0eCA9IHRoaXMuYXVkaW8uY29udGV4dDtcbiAgICBjb25zdCBvdXQgPSB0aGlzLmF1ZGlvLnNmeEdhaW47XG4gICAgaWYgKCFjdHggfHwgIW91dCkgcmV0dXJuIG51bGw7XG4gICAgaWYgKGN0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcpIHtcbiAgICAgIHZvaWQgY3R4LnJlc3VtZSgpO1xuICAgIH1cbiAgICByZXR1cm4geyBjdHgsIG91dCB9O1xuICB9XG5cbiAgcHJpdmF0ZSBnZXROb2lzZUJ1ZmZlcihjdHg6IEF1ZGlvQ29udGV4dCk6IEF1ZGlvQnVmZmVyIHtcbiAgICBpZiAodGhpcy5ub2lzZUJ1ZmZlciAmJiB0aGlzLm5vaXNlQnVmZmVyLnNhbXBsZVJhdGUgPT09IGN0eC5zYW1wbGVSYXRlKSB7XG4gICAgICByZXR1cm4gdGhpcy5ub2lzZUJ1ZmZlcjtcbiAgICB9XG4gICAgY29uc3QgbGVuID0gTWF0aC5mbG9vcihjdHguc2FtcGxlUmF0ZSAqIDEuMik7XG4gICAgY29uc3QgYnVmZmVyID0gY3R4LmNyZWF0ZUJ1ZmZlcigxLCBsZW4sIGN0eC5zYW1wbGVSYXRlKTtcbiAgICBjb25zdCBkYXRhID0gYnVmZmVyLmdldENoYW5uZWxEYXRhKDApO1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgbGVuOyBpKyspIHtcbiAgICAgIGRhdGFbaV0gPSBNYXRoLnJhbmRvbSgpICogMiAtIDE7XG4gICAgfVxuICAgIHRoaXMubm9pc2VCdWZmZXIgPSBidWZmZXI7XG4gICAgcmV0dXJuIGJ1ZmZlcjtcbiAgfVxuXG4gIHB1YmxpYyBwbGF5Q2xpY2soKTogdm9pZCB7XG4gICAgY29uc3QgZW52ID0gdGhpcy5lbnN1cmVDb250ZXh0KCk7XG4gICAgaWYgKCFlbnYpIHJldHVybjtcbiAgICBjb25zdCB7IGN0eCwgb3V0IH0gPSBlbnY7XG4gICAgY29uc3Qgbm93ID0gY3R4LmN1cnJlbnRUaW1lO1xuXG4gICAgY29uc3Qgb3NjID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICBvc2MudHlwZSA9ICdzcXVhcmUnO1xuICAgIG9zYy5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoNTIwLCBub3cpO1xuICAgIG9zYy5mcmVxdWVuY3kuZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSg4ODAsIG5vdyArIDAuMDU1KTtcbiAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWUoMC4xNCwgbm93KTtcbiAgICBnYWluLmdhaW4uZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgwLjAwMSwgbm93ICsgMC4wNyk7XG5cbiAgICBvc2MuY29ubmVjdChnYWluKTtcbiAgICBnYWluLmNvbm5lY3Qob3V0KTtcbiAgICBvc2Muc3RhcnQobm93KTtcbiAgICBvc2Muc3RvcChub3cgKyAwLjA3NSk7XG4gIH1cblxuICBwdWJsaWMgcGxheVRpY2sodXJnZW50OiBib29sZWFuKTogdm9pZCB7XG4gICAgY29uc3QgZW52ID0gdGhpcy5lbnN1cmVDb250ZXh0KCk7XG4gICAgaWYgKCFlbnYpIHJldHVybjtcbiAgICBjb25zdCB7IGN0eCwgb3V0IH0gPSBlbnY7XG4gICAgY29uc3Qgbm93ID0gY3R4LmN1cnJlbnRUaW1lO1xuXG4gICAgY29uc3Qgb3NjID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICBvc2MudHlwZSA9IHVyZ2VudCA/ICdzcXVhcmUnIDogJ3RyaWFuZ2xlJztcbiAgICBvc2MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKHVyZ2VudCA/IDk4MCA6IDY2MCwgbm93KTtcbiAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWUodXJnZW50ID8gMC4xNCA6IDAuMDcsIG5vdyk7XG4gICAgZ2Fpbi5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIG5vdyArIDAuMDYpO1xuXG4gICAgb3NjLmNvbm5lY3QoZ2Fpbik7XG4gICAgZ2Fpbi5jb25uZWN0KG91dCk7XG4gICAgb3NjLnN0YXJ0KG5vdyk7XG4gICAgb3NjLnN0b3Aobm93ICsgMC4wNjUpO1xuICB9XG5cbiAgcHVibGljIHBsYXlDb3JyZWN0KG11bHRpcGxpZXI6IG51bWJlcik6IHZvaWQge1xuICAgIGNvbnN0IGVudiA9IHRoaXMuZW5zdXJlQ29udGV4dCgpO1xuICAgIGlmICghZW52KSByZXR1cm47XG4gICAgY29uc3QgeyBjdHgsIG91dCB9ID0gZW52O1xuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcblxuICAgIC8vIENydW5jaHkgOTBzIGFyY2FkZSBzeW50aCBhcnBlZ2dpbyBzY2FsaW5nIHVwIHdpdGggc3RyZWFrIG11bHRpcGxpZXJcbiAgICBjb25zdCBwaXRjaEJvb3N0ID0gMSArIChNYXRoLm1pbihtdWx0aXBsaWVyLCA0KSAtIDEpICogMC4wOTtcbiAgICBjb25zdCBub3RlcyA9IFs1MjMuMjUsIDY1OS4yNSwgNzgzLjk5LCAxMDQ2LjVdO1xuXG4gICAgbm90ZXMuZm9yRWFjaCgoZnJlcSwgaWR4KSA9PiB7XG4gICAgICBjb25zdCB0ID0gbm93ICsgaWR4ICogMC4wNjU7XG4gICAgICBjb25zdCBvc2MgPSBjdHguY3JlYXRlT3NjaWxsYXRvcigpO1xuICAgICAgY29uc3Qgb3NjMiA9IGN0eC5jcmVhdGVPc2NpbGxhdG9yKCk7XG4gICAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcblxuICAgICAgb3NjLnR5cGUgPSAnc2F3dG9vdGgnO1xuICAgICAgb3NjMi50eXBlID0gJ3NxdWFyZSc7XG4gICAgICBvc2MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKGZyZXEgKiBwaXRjaEJvb3N0LCB0KTtcbiAgICAgIG9zYzIuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKGZyZXEgKiBwaXRjaEJvb3N0ICogMS4wMDYsIHQpO1xuXG4gICAgICBjb25zdCBmaWx0ZXIgPSBjdHguY3JlYXRlQmlxdWFkRmlsdGVyKCk7XG4gICAgICBmaWx0ZXIudHlwZSA9ICdsb3dwYXNzJztcbiAgICAgIGZpbHRlci5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoMjgwMCwgdCk7XG5cbiAgICAgIGdhaW4uZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjAwMSwgdCk7XG4gICAgICBnYWluLmdhaW4ubGluZWFyUmFtcFRvVmFsdWVBdFRpbWUoMC4xNiwgdCArIDAuMDEyKTtcbiAgICAgIGdhaW4uZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCB0ICsgMC4yMik7XG5cbiAgICAgIG9zYy5jb25uZWN0KGZpbHRlcik7XG4gICAgICBvc2MyLmNvbm5lY3QoZmlsdGVyKTtcbiAgICAgIGZpbHRlci5jb25uZWN0KGdhaW4pO1xuICAgICAgZ2Fpbi5jb25uZWN0KG91dCk7XG5cbiAgICAgIG9zYy5zdGFydCh0KTtcbiAgICAgIG9zYzIuc3RhcnQodCk7XG4gICAgICBvc2Muc3RvcCh0ICsgMC4yNCk7XG4gICAgICBvc2MyLnN0b3AodCArIDAuMjQpO1xuICAgIH0pO1xuICB9XG5cbiAgcHVibGljIHBsYXlXcm9uZygpOiB2b2lkIHtcbiAgICBjb25zdCBlbnYgPSB0aGlzLmVuc3VyZUNvbnRleHQoKTtcbiAgICBpZiAoIWVudikgcmV0dXJuO1xuICAgIGNvbnN0IHsgY3R4LCBvdXQgfSA9IGVudjtcbiAgICBjb25zdCBub3cgPSBjdHguY3VycmVudFRpbWU7XG5cbiAgICAvLyBEZXR1bmVkIGdhbWUtc2hvdyBidXp6ZXJcbiAgICBjb25zdCBmcmVxcyA9IFsxNTUsIDE0Nl07XG4gICAgZnJlcXMuZm9yRWFjaCgoZikgPT4ge1xuICAgICAgY29uc3Qgb3NjID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICAgIGNvbnN0IGdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgb3NjLnR5cGUgPSAnc2F3dG9vdGgnO1xuICAgICAgb3NjLmZyZXF1ZW5jeS5zZXRWYWx1ZUF0VGltZShmLCBub3cpO1xuICAgICAgb3NjLmZyZXF1ZW5jeS5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZShmICogMC43Miwgbm93ICsgMC4zOCk7XG5cbiAgICAgIGdhaW4uZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjE2LCBub3cpO1xuICAgICAgZ2Fpbi5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIG5vdyArIDAuNDIpO1xuXG4gICAgICBvc2MuY29ubmVjdChnYWluKTtcbiAgICAgIGdhaW4uY29ubmVjdChvdXQpO1xuICAgICAgb3NjLnN0YXJ0KG5vdyk7XG4gICAgICBvc2Muc3RvcChub3cgKyAwLjQ0KTtcbiAgICB9KTtcblxuICAgIC8vIENSVCBzdGF0aWMgYnVyc3RcbiAgICBjb25zdCBub2lzZSA9IGN0eC5jcmVhdGVCdWZmZXJTb3VyY2UoKTtcbiAgICBub2lzZS5idWZmZXIgPSB0aGlzLmdldE5vaXNlQnVmZmVyKGN0eCk7XG4gICAgY29uc3QgYmFuZHBhc3MgPSBjdHguY3JlYXRlQmlxdWFkRmlsdGVyKCk7XG4gICAgYmFuZHBhc3MudHlwZSA9ICdiYW5kcGFzcyc7XG4gICAgYmFuZHBhc3MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKDE4MDAsIG5vdyk7XG4gICAgYmFuZHBhc3MuUS5zZXRWYWx1ZUF0VGltZSgwLjksIG5vdyk7XG5cbiAgICBjb25zdCBuR2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgbkdhaW4uZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjIyLCBub3cpO1xuICAgIG5HYWluLmdhaW4uZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgwLjAwMSwgbm93ICsgMC4zMik7XG5cbiAgICBub2lzZS5jb25uZWN0KGJhbmRwYXNzKTtcbiAgICBiYW5kcGFzcy5jb25uZWN0KG5HYWluKTtcbiAgICBuR2Fpbi5jb25uZWN0KG91dCk7XG4gICAgbm9pc2Uuc3RhcnQobm93KTtcbiAgICBub2lzZS5zdG9wKG5vdyArIDAuMzQpO1xuICB9XG5cbiAgcHVibGljIHBsYXlWaWN0b3J5KG5ld0hpZ2hTY29yZTogYm9vbGVhbik6IHZvaWQge1xuICAgIGNvbnN0IGVudiA9IHRoaXMuZW5zdXJlQ29udGV4dCgpO1xuICAgIGlmICghZW52KSByZXR1cm47XG4gICAgY29uc3QgeyBjdHgsIG91dCB9ID0gZW52O1xuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcblxuICAgIGNvbnN0IHNlcSA9IG5ld0hpZ2hTY29yZVxuICAgICAgPyBbNTIzLjI1LCA2NTkuMjUsIDc4My45OSwgMTA0Ni41LCA5ODcuNzcsIDEwNDYuNSwgMTMxOC41XVxuICAgICAgOiBbNDQwLCA1NTQuMzcsIDY1OS4yNSwgODgwXTtcblxuICAgIHNlcS5mb3JFYWNoKChmcmVxLCBpZHgpID0+IHtcbiAgICAgIGNvbnN0IHQgPSBub3cgKyBpZHggKiAwLjA5NTtcbiAgICAgIGNvbnN0IG9zYyA9IGN0eC5jcmVhdGVPc2NpbGxhdG9yKCk7XG4gICAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIG9zYy50eXBlID0gaWR4ICUgMiA9PT0gMCA/ICdzcXVhcmUnIDogJ3Nhd3Rvb3RoJztcbiAgICAgIG9zYy5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoZnJlcSwgdCk7XG4gICAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWUoMC4xNCwgdCk7XG4gICAgICBnYWluLmdhaW4uZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgwLjAwMSwgdCArIDAuMjgpO1xuICAgICAgb3NjLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBnYWluLmNvbm5lY3Qob3V0KTtcbiAgICAgIG9zYy5zdGFydCh0KTtcbiAgICAgIG9zYy5zdG9wKHQgKyAwLjMpO1xuICAgIH0pO1xuICB9XG5cbiAgcHVibGljIHBsYXlMaWdodG5pbmdTdGFydCgpOiB2b2lkIHtcbiAgICBjb25zdCBlbnYgPSB0aGlzLmVuc3VyZUNvbnRleHQoKTtcbiAgICBpZiAoIWVudikgcmV0dXJuO1xuICAgIGNvbnN0IHsgY3R4LCBvdXQgfSA9IGVudjtcbiAgICBjb25zdCBub3cgPSBjdHguY3VycmVudFRpbWU7XG5cbiAgICAvLyBFbGVjdHJpYyByaXNpbmcgcG93ZXItdXAgc3dlZXAgKyAzLW5vdGUgbmVvbiBhbGVydFxuICAgIGNvbnN0IHN3ZWVwID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICBjb25zdCBzR2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgc3dlZXAudHlwZSA9ICdzYXd0b290aCc7XG4gICAgc3dlZXAuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKDIyMCwgbm93KTtcbiAgICBzd2VlcC5mcmVxdWVuY3kuZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgxMTgwLCBub3cgKyAwLjI4KTtcbiAgICBzR2Fpbi5nYWluLnNldFZhbHVlQXRUaW1lKDAuMTQsIG5vdyk7XG4gICAgc0dhaW4uZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCBub3cgKyAwLjMyKTtcbiAgICBzd2VlcC5jb25uZWN0KHNHYWluKTtcbiAgICBzR2Fpbi5jb25uZWN0KG91dCk7XG4gICAgc3dlZXAuc3RhcnQobm93KTtcbiAgICBzd2VlcC5zdG9wKG5vdyArIDAuMzQpO1xuXG4gICAgY29uc3Qgbm90ZXMgPSBbNjU5LjI1LCA4ODAsIDEzMTguNV07XG4gICAgbm90ZXMuZm9yRWFjaCgoZnJlcSwgaSkgPT4ge1xuICAgICAgY29uc3QgdCA9IG5vdyArIDAuMTQgKyBpICogMC4wNztcbiAgICAgIGNvbnN0IG9zYyA9IGN0eC5jcmVhdGVPc2NpbGxhdG9yKCk7XG4gICAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIG9zYy50eXBlID0gJ3NxdWFyZSc7XG4gICAgICBvc2MuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKGZyZXEsIHQpO1xuICAgICAgZ2Fpbi5nYWluLnNldFZhbHVlQXRUaW1lKDAuMTUsIHQpO1xuICAgICAgZ2Fpbi5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIHQgKyAwLjE2KTtcbiAgICAgIG9zYy5jb25uZWN0KGdhaW4pO1xuICAgICAgZ2Fpbi5jb25uZWN0KG91dCk7XG4gICAgICBvc2Muc3RhcnQodCk7XG4gICAgICBvc2Muc3RvcCh0ICsgMC4xOCk7XG4gICAgfSk7XG4gIH1cblxuICBwdWJsaWMgcGxheUxpZ2h0bmluZ0hpdChoaXRDb3VudDogbnVtYmVyKTogdm9pZCB7XG4gICAgY29uc3QgZW52ID0gdGhpcy5lbnN1cmVDb250ZXh0KCk7XG4gICAgaWYgKCFlbnYpIHJldHVybjtcbiAgICBjb25zdCB7IGN0eCwgb3V0IH0gPSBlbnY7XG4gICAgY29uc3Qgbm93ID0gY3R4LmN1cnJlbnRUaW1lO1xuXG4gICAgLy8gU25hcHB5IHJpc2luZyBzeW50aCBibGlwIHRoYXQgY2xpbWJzIHdpdGggZWFjaCBjb3JyZWN0IGhpdCAoMS8zLCAyLzMsIDMvMylcbiAgICBjb25zdCBiYXNlID0gNTg3LjMzICogKDEgKyAoTWF0aC5tYXgoMSwgaGl0Q291bnQpIC0gMSkgKiAwLjIyKTtcbiAgICBbYmFzZSwgYmFzZSAqIDEuNV0uZm9yRWFjaCgoZnJlcSwgaWR4KSA9PiB7XG4gICAgICBjb25zdCB0ID0gbm93ICsgaWR4ICogMC4wNDU7XG4gICAgICBjb25zdCBvc2MgPSBjdHguY3JlYXRlT3NjaWxsYXRvcigpO1xuICAgICAgY29uc3QgZ2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgICBvc2MudHlwZSA9ICdzcXVhcmUnO1xuICAgICAgb3NjLmZyZXF1ZW5jeS5zZXRWYWx1ZUF0VGltZShmcmVxLCB0KTtcbiAgICAgIGdhaW4uZ2Fpbi5zZXRWYWx1ZUF0VGltZSgwLjE2LCB0KTtcbiAgICAgIGdhaW4uZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCB0ICsgMC4wOTUpO1xuICAgICAgb3NjLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBnYWluLmNvbm5lY3Qob3V0KTtcbiAgICAgIG9zYy5zdGFydCh0KTtcbiAgICAgIG9zYy5zdG9wKHQgKyAwLjExKTtcbiAgICB9KTtcbiAgfVxuXG4gIHB1YmxpYyBwbGF5TGlnaHRuaW5nTWlzcygpOiB2b2lkIHtcbiAgICBjb25zdCBlbnYgPSB0aGlzLmVuc3VyZUNvbnRleHQoKTtcbiAgICBpZiAoIWVudikgcmV0dXJuO1xuICAgIGNvbnN0IHsgY3R4LCBvdXQgfSA9IGVudjtcbiAgICBjb25zdCBub3cgPSBjdHguY3VycmVudFRpbWU7XG5cbiAgICAvLyBRdWljayBwdW5jaHkgbG93IGJ1enogc28gcmFwaWQtZmlyZSBmbG93IHN0YXlzIHNuYXBweVxuICAgIGNvbnN0IG9zYyA9IGN0eC5jcmVhdGVPc2NpbGxhdG9yKCk7XG4gICAgY29uc3QgZ2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgb3NjLnR5cGUgPSAnc2F3dG9vdGgnO1xuICAgIG9zYy5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoMTkwLCBub3cpO1xuICAgIG9zYy5mcmVxdWVuY3kubGluZWFyUmFtcFRvVmFsdWVBdFRpbWUoMTI1LCBub3cgKyAwLjE0KTtcbiAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWUoMC4xOCwgbm93KTtcbiAgICBnYWluLmdhaW4uZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgwLjAwMSwgbm93ICsgMC4xNik7XG4gICAgb3NjLmNvbm5lY3QoZ2Fpbik7XG4gICAgZ2Fpbi5jb25uZWN0KG91dCk7XG4gICAgb3NjLnN0YXJ0KG5vdyk7XG4gICAgb3NjLnN0b3Aobm93ICsgMC4xOCk7XG4gIH1cblxuICBwdWJsaWMgcGxheUxpZ2h0bmluZ1dpbigpOiB2b2lkIHtcbiAgICBjb25zdCBlbnYgPSB0aGlzLmVuc3VyZUNvbnRleHQoKTtcbiAgICBpZiAoIWVudikgcmV0dXJuO1xuICAgIGNvbnN0IHsgY3R4LCBvdXQgfSA9IGVudjtcbiAgICBjb25zdCBub3cgPSBjdHguY3VycmVudFRpbWU7XG5cbiAgICAvLyAyWCBTQ09SRSBET1VCTEVEIGNlbGVicmF0b3J5IGFyY2FkZSBzeW50aCBmYW5mYXJlXG4gICAgY29uc3Qgc2VxID0gWzUyMy4yNSwgNjU5LjI1LCA3ODMuOTksIDEwNDYuNSwgMTMxOC41LCAxNTY3Ljk4LCAyMDkzLjBdO1xuICAgIHNlcS5mb3JFYWNoKChmcmVxLCBpZHgpID0+IHtcbiAgICAgIGNvbnN0IHQgPSBub3cgKyBpZHggKiAwLjA3O1xuICAgICAgY29uc3Qgb3NjID0gY3R4LmNyZWF0ZU9zY2lsbGF0b3IoKTtcbiAgICAgIGNvbnN0IG9zYzIgPSBjdHguY3JlYXRlT3NjaWxsYXRvcigpO1xuICAgICAgY29uc3QgZ2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgICBvc2MudHlwZSA9ICdzYXd0b290aCc7XG4gICAgICBvc2MyLnR5cGUgPSAnc3F1YXJlJztcbiAgICAgIG9zYy5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoZnJlcSwgdCk7XG4gICAgICBvc2MyLmZyZXF1ZW5jeS5zZXRWYWx1ZUF0VGltZShmcmVxICogMS4wMDUsIHQpO1xuICAgICAgY29uc3QgaXNMYXN0ID0gaWR4ID09PSBzZXEubGVuZ3RoIC0gMTtcbiAgICAgIGNvbnN0IGR1ciA9IGlzTGFzdCA/IDAuNTUgOiAwLjIyO1xuICAgICAgZ2Fpbi5nYWluLnNldFZhbHVlQXRUaW1lKDAuMDAxLCB0KTtcbiAgICAgIGdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSgwLjE2LCB0ICsgMC4wMTIpO1xuICAgICAgZ2Fpbi5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIHQgKyBkdXIpO1xuICAgICAgb3NjLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBvc2MyLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBnYWluLmNvbm5lY3Qob3V0KTtcbiAgICAgIG9zYy5zdGFydCh0KTtcbiAgICAgIG9zYzIuc3RhcnQodCk7XG4gICAgICBvc2Muc3RvcCh0ICsgZHVyICsgMC4wMik7XG4gICAgICBvc2MyLnN0b3AodCArIGR1ciArIDAuMDIpO1xuICAgIH0pO1xuICB9XG5cbiAgcHVibGljIHBsYXlMaWdodG5pbmdUaW1lb3V0KCk6IHZvaWQge1xuICAgIGNvbnN0IGVudiA9IHRoaXMuZW5zdXJlQ29udGV4dCgpO1xuICAgIGlmICghZW52KSByZXR1cm47XG4gICAgY29uc3QgeyBjdHgsIG91dCB9ID0gZW52O1xuICAgIGNvbnN0IG5vdyA9IGN0eC5jdXJyZW50VGltZTtcblxuICAgIC8vIERlc2NlbmRpbmcgYXJjYWRlIGJ1enplciBmb3IgdGltZSdzIHVwXG4gICAgY29uc3Qgbm90ZXMgPSBbNDQwLCAzNDkuMjMsIDI2MS42MywgMTk2XTtcbiAgICBub3Rlcy5mb3JFYWNoKChmcmVxLCBpZHgpID0+IHtcbiAgICAgIGNvbnN0IHQgPSBub3cgKyBpZHggKiAwLjA4NTtcbiAgICAgIGNvbnN0IG9zYyA9IGN0eC5jcmVhdGVPc2NpbGxhdG9yKCk7XG4gICAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIG9zYy50eXBlID0gJ3Nhd3Rvb3RoJztcbiAgICAgIG9zYy5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoZnJlcSwgdCk7XG4gICAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWUoMC4xNSwgdCk7XG4gICAgICBnYWluLmdhaW4uZXhwb25lbnRpYWxSYW1wVG9WYWx1ZUF0VGltZSgwLjAwMSwgdCArIDAuMTYpO1xuICAgICAgb3NjLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBnYWluLmNvbm5lY3Qob3V0KTtcbiAgICAgIG9zYy5zdGFydCh0KTtcbiAgICAgIG9zYy5zdG9wKHQgKyAwLjE4KTtcbiAgICB9KTtcbiAgfVxuXG4gIC8qKlxuICAgKiBQbGF5cyBvbmUgb2YgdGhlIDYgb3JpZ2luYWwgMTk5MHMtaW5zcGlyZWQgc3ludGhlc2l6ZWQgYXVkaW8gY2xpcHMuXG4gICAqL1xuICBwdWJsaWMgcGxheUF1ZGlvQ2hhbGxlbmdlKGNsaXBJZDogQXVkaW9DbGlwSWQpOiB2b2lkIHtcbiAgICB0aGlzLnN0b3BBY3RpdmVDbGlwKCk7XG4gICAgY29uc3QgZW52ID0gdGhpcy5lbnN1cmVDb250ZXh0KCk7XG4gICAgaWYgKCFlbnYpIHJldHVybjtcbiAgICBjb25zdCB7IGN0eCwgb3V0IH0gPSBlbnY7XG4gICAgY29uc3Qgbm93ID0gY3R4LmN1cnJlbnRUaW1lICsgMC4wMztcbiAgICBjb25zdCBub2RlczogQXVkaW9Ob2RlW10gPSBbXTtcbiAgICBjb25zdCB0aW1lcnM6IG51bWJlcltdID0gW107XG5cbiAgICB0aGlzLmR1Y2tCZ21Wb2x1bWUoKTtcblxuICAgIGNvbnN0IHNjaGVkdWxlTm90ZSA9IChcbiAgICAgIHR5cGU6IE9zY2lsbGF0b3JUeXBlLFxuICAgICAgZnJlcTogbnVtYmVyLFxuICAgICAgc3RhcnRPZmZzZXQ6IG51bWJlcixcbiAgICAgIGR1cjogbnVtYmVyLFxuICAgICAgdm9sOiBudW1iZXIsXG4gICAgICBmcmVxRW5kPzogbnVtYmVyLFxuICAgICAgY3V0b2ZmID0gMzYwMCxcbiAgICApID0+IHtcbiAgICAgIGNvbnN0IG9zYyA9IGN0eC5jcmVhdGVPc2NpbGxhdG9yKCk7XG4gICAgICBjb25zdCBmaWx0ZXIgPSBjdHguY3JlYXRlQmlxdWFkRmlsdGVyKCk7XG4gICAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIG9zYy50eXBlID0gdHlwZTtcbiAgICAgIG9zYy5mcmVxdWVuY3kuc2V0VmFsdWVBdFRpbWUoZnJlcSwgbm93ICsgc3RhcnRPZmZzZXQpO1xuICAgICAgaWYgKGZyZXFFbmQgIT09IHVuZGVmaW5lZCkge1xuICAgICAgICBvc2MuZnJlcXVlbmN5LmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoZnJlcUVuZCwgbm93ICsgc3RhcnRPZmZzZXQgKyBkdXIpO1xuICAgICAgfVxuICAgICAgZmlsdGVyLnR5cGUgPSAnbG93cGFzcyc7XG4gICAgICBmaWx0ZXIuZnJlcXVlbmN5LnNldFZhbHVlQXRUaW1lKGN1dG9mZiwgbm93ICsgc3RhcnRPZmZzZXQpO1xuXG4gICAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWUoMC4wMDEsIG5vdyArIHN0YXJ0T2Zmc2V0KTtcbiAgICAgIGdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSh2b2wsIG5vdyArIHN0YXJ0T2Zmc2V0ICsgTWF0aC5taW4oMC4wMTUsIGR1ciAqIDAuMikpO1xuICAgICAgZ2Fpbi5nYWluLmV4cG9uZW50aWFsUmFtcFRvVmFsdWVBdFRpbWUoMC4wMDEsIG5vdyArIHN0YXJ0T2Zmc2V0ICsgZHVyKTtcblxuICAgICAgb3NjLmNvbm5lY3QoZmlsdGVyKTtcbiAgICAgIGZpbHRlci5jb25uZWN0KGdhaW4pO1xuICAgICAgZ2Fpbi5jb25uZWN0KG91dCk7XG4gICAgICBvc2Muc3RhcnQobm93ICsgc3RhcnRPZmZzZXQpO1xuICAgICAgb3NjLnN0b3Aobm93ICsgc3RhcnRPZmZzZXQgKyBkdXIgKyAwLjAyKTtcbiAgICAgIG5vZGVzLnB1c2gob3NjLCBmaWx0ZXIsIGdhaW4pO1xuICAgIH07XG5cbiAgICBjb25zdCBzY2hlZHVsZU5vaXNlSGl0ID0gKHN0YXJ0T2Zmc2V0OiBudW1iZXIsIGR1cjogbnVtYmVyLCBmcmVxOiBudW1iZXIsIHZvbDogbnVtYmVyKSA9PiB7XG4gICAgICBjb25zdCBzcmMgPSBjdHguY3JlYXRlQnVmZmVyU291cmNlKCk7XG4gICAgICBzcmMuYnVmZmVyID0gdGhpcy5nZXROb2lzZUJ1ZmZlcihjdHgpO1xuICAgICAgY29uc3QgZmlsdCA9IGN0eC5jcmVhdGVCaXF1YWRGaWx0ZXIoKTtcbiAgICAgIGZpbHQudHlwZSA9ICdiYW5kcGFzcyc7XG4gICAgICBmaWx0LmZyZXF1ZW5jeS5zZXRWYWx1ZUF0VGltZShmcmVxLCBub3cgKyBzdGFydE9mZnNldCk7XG4gICAgICBjb25zdCBnYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIGdhaW4uZ2Fpbi5zZXRWYWx1ZUF0VGltZSh2b2wsIG5vdyArIHN0YXJ0T2Zmc2V0KTtcbiAgICAgIGdhaW4uZ2Fpbi5leHBvbmVudGlhbFJhbXBUb1ZhbHVlQXRUaW1lKDAuMDAxLCBub3cgKyBzdGFydE9mZnNldCArIGR1cik7XG4gICAgICBzcmMuY29ubmVjdChmaWx0KTtcbiAgICAgIGZpbHQuY29ubmVjdChnYWluKTtcbiAgICAgIGdhaW4uY29ubmVjdChvdXQpO1xuICAgICAgc3JjLnN0YXJ0KG5vdyArIHN0YXJ0T2Zmc2V0KTtcbiAgICAgIHNyYy5zdG9wKG5vdyArIHN0YXJ0T2Zmc2V0ICsgZHVyICsgMC4wMik7XG4gICAgICBub2Rlcy5wdXNoKHNyYywgZmlsdCwgZ2Fpbik7XG4gICAgfTtcblxuICAgIGxldCBkdXJhdGlvbiA9IDMuNjtcblxuICAgIHN3aXRjaCAoY2xpcElkKSB7XG4gICAgICBjYXNlICdzaXRjb21fc2xhcF9iYXNzJzoge1xuICAgICAgICAvLyBGdW5reSA5MHMgRk0gc2xhcC1iYXNzIGdyb292ZSArIHNuYXBweSBicmFzcyBzdGFic1xuICAgICAgICBkdXJhdGlvbiA9IDMuNTtcbiAgICAgICAgY29uc3QgYmFzczogQXJyYXk8W251bWJlciwgbnVtYmVyLCBudW1iZXJdPiA9IFtcbiAgICAgICAgICBbMC4wLCAxMTAsIDAuMTZdLFxuICAgICAgICAgIFswLjIsIDExMCwgMC4xMl0sXG4gICAgICAgICAgWzAuMzYsIDIyMCwgMC4xNF0sXG4gICAgICAgICAgWzAuNTQsIDE2NC44LCAwLjE2XSxcbiAgICAgICAgICBbMC43NCwgMTk2LCAwLjE2XSxcbiAgICAgICAgICBbMC45NSwgMjIwLCAwLjIyXSxcbiAgICAgICAgICBbMS4yNSwgMTMwLjgsIDAuMTZdLFxuICAgICAgICAgIFsxLjQ1LCAyNjEuNiwgMC4xNF0sXG4gICAgICAgICAgWzEuNjUsIDE5NiwgMC4xNl0sXG4gICAgICAgICAgWzEuODUsIDE0Ni44LCAwLjE2XSxcbiAgICAgICAgICBbMi4wNSwgMTY0LjgsIDAuMl0sXG4gICAgICAgICAgWzIuMzIsIDExMCwgMC4xNl0sXG4gICAgICAgICAgWzIuNTIsIDIyMCwgMC4xNV0sXG4gICAgICAgICAgWzIuNzIsIDE5NiwgMC4xOF0sXG4gICAgICAgICAgWzIuOTUsIDIyMCwgMC4zNV0sXG4gICAgICAgIF07XG4gICAgICAgIGJhc3MuZm9yRWFjaCgoW3QsIGYsIGRdKSA9PiB7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzYXd0b290aCcsIGYsIHQsIGQsIDAuMjQsIHVuZGVmaW5lZCwgMTYwMCk7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzcXVhcmUnLCBmICogMiwgdCwgZCAqIDAuNDUsIDAuMSwgdW5kZWZpbmVkLCAyNjAwKTtcbiAgICAgICAgfSk7XG4gICAgICAgIC8vIEJyYXNzIHN0YWJzXG4gICAgICAgIFswLjk1LCAyLjA1LCAyLjk1XS5mb3JFYWNoKCh0KSA9PiB7XG4gICAgICAgICAgWzQ0MCwgNTU0LjM3LCA2NTkuMjVdLmZvckVhY2goKGYpID0+IHNjaGVkdWxlTm90ZSgnc2F3dG9vdGgnLCBmLCB0LCAwLjI4LCAwLjA4LCB1bmRlZmluZWQsIDI0MDApKTtcbiAgICAgICAgfSk7XG4gICAgICAgIC8vIENyaXNwIHNuYXJlIHBvcHNcbiAgICAgICAgWzAuNDUsIDEuMzUsIDIuMjUsIDMuMV0uZm9yRWFjaCgodCkgPT4gc2NoZWR1bGVOb2lzZUhpdCh0LCAwLjEsIDI0MDAsIDAuMTYpKTtcbiAgICAgICAgYnJlYWs7XG4gICAgICB9XG5cbiAgICAgIGNhc2UgJ3BsYXRmb3JtZXJfMTZiaXQnOiB7XG4gICAgICAgIC8vIFVwYmVhdCAxNi1iaXQgY2hpcHR1bmUgZ3JlZW4taGlsbHMgc3R5bGUgYWR2ZW50dXJlIG1lbG9keVxuICAgICAgICBkdXJhdGlvbiA9IDMuNDtcbiAgICAgICAgY29uc3Qgc3RlcCA9IDAuMTY7XG4gICAgICAgIGNvbnN0IG1lbG9keSA9IFtcbiAgICAgICAgICA1MjMuMjUsIDY1OS4yNSwgNzgzLjk5LCAxMDQ2LjUsIDk4Ny43NywgNzgzLjk5LCA2NTkuMjUsIDU4Ny4zMyxcbiAgICAgICAgICA2NTkuMjUsIDc4My45OSwgODgwLCAxMDQ2LjUsIDExNzQuNjYsIDEwNDYuNSwgNzgzLjk5LCA2NTkuMjUsXG4gICAgICAgICAgNzgzLjk5LCA4ODAsIDk4Ny43NywgMTA0Ni41LFxuICAgICAgICBdO1xuICAgICAgICBtZWxvZHkuZm9yRWFjaCgoZiwgaSkgPT4ge1xuICAgICAgICAgIHNjaGVkdWxlTm90ZSgnc3F1YXJlJywgZiwgaSAqIHN0ZXAsIHN0ZXAgKiAwLjg1LCAwLjE1LCB1bmRlZmluZWQsIDQyMDApO1xuICAgICAgICAgIGlmIChpICUgMiA9PT0gMCkge1xuICAgICAgICAgICAgc2NoZWR1bGVOb3RlKCd0cmlhbmdsZScsIGYgKiAwLjI1LCBpICogc3RlcCwgc3RlcCAqIDEuNiwgMC4yMiwgdW5kZWZpbmVkLCAxNDAwKTtcbiAgICAgICAgICB9XG4gICAgICAgICAgaWYgKGkgJSA0ID09PSAyKSB7XG4gICAgICAgICAgICBzY2hlZHVsZU5vaXNlSGl0KGkgKiBzdGVwLCAwLjA3LCA0NTAwLCAwLjExKTtcbiAgICAgICAgICB9XG4gICAgICAgIH0pO1xuICAgICAgICBicmVhaztcbiAgICAgIH1cblxuICAgICAgY2FzZSAncGFyYW5vcm1hbF9teXN0ZXJ5Jzoge1xuICAgICAgICAvLyBFZXJpZSBsYXRlLW5pZ2h0IHdoaXN0bGluZyBzaW5lIG1vdGlmICsgZGFyayBtaW5vciBwYWRcbiAgICAgICAgZHVyYXRpb24gPSAzLjg7XG4gICAgICAgIC8vIE1vb2R5IEFtIHBhZFxuICAgICAgICBbMjIwLCAyNjEuNjMsIDMyOS42M10uZm9yRWFjaCgoZikgPT4ge1xuICAgICAgICAgIHNjaGVkdWxlTm90ZSgndHJpYW5nbGUnLCBmLCAwLCAzLjYsIDAuMDksIHVuZGVmaW5lZCwgOTAwKTtcbiAgICAgICAgfSk7XG4gICAgICAgIC8vIEVjaG9pbmcgZWVyaWUgd2hpc3RsZVxuICAgICAgICBjb25zdCB3aGlzdGxlOiBBcnJheTxbbnVtYmVyLCBudW1iZXIsIG51bWJlcl0+ID0gW1xuICAgICAgICAgIFswLjE1LCA2NTkuMjUsIDAuNDVdLFxuICAgICAgICAgIFswLjY1LCA5ODcuNzcsIDAuNDVdLFxuICAgICAgICAgIFsxLjE1LCA4ODAuMCwgMC40NV0sXG4gICAgICAgICAgWzEuNjUsIDk4Ny43NywgMC40NV0sXG4gICAgICAgICAgWzIuMTUsIDEzMTguNSwgMC41NV0sXG4gICAgICAgICAgWzIuNzUsIDk4Ny43NywgMC44NV0sXG4gICAgICAgIF07XG4gICAgICAgIHdoaXN0bGUuZm9yRWFjaCgoW3QsIGYsIGRdKSA9PiB7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzaW5lJywgZiwgdCwgZCwgMC4yMiwgZiAqIDEuMDA4LCA0ODAwKTtcbiAgICAgICAgICAvLyBTdWJ0bGUgZ2hvc3QgZWNob1xuICAgICAgICAgIHNjaGVkdWxlTm90ZSgnc2luZScsIGYsIHQgKyAwLjE4LCBkICogMC43LCAwLjA4LCB1bmRlZmluZWQsIDI0MDApO1xuICAgICAgICB9KTtcbiAgICAgICAgYnJlYWs7XG4gICAgICB9XG5cbiAgICAgIGNhc2UgJ2RpYWx1cF9oYW5kc2hha2UnOiB7XG4gICAgICAgIC8vIEljb25pYyA1NksgbW9kZW0gZGlhbCB0b25lLCBEVE1GIGJlZXBzLCBjYXJyaWVyIHNjcmVlY2ggJiBzdGF0aWMgaGFuZHNoYWtlXG4gICAgICAgIGR1cmF0aW9uID0gMy42O1xuICAgICAgICAvLyBEaWFsIHRvbmUgKDM1MCArIDQ0MCBIeilcbiAgICAgICAgc2NoZWR1bGVOb3RlKCdzaW5lJywgMzUwLCAwLjAsIDAuNDUsIDAuMTQpO1xuICAgICAgICBzY2hlZHVsZU5vdGUoJ3NpbmUnLCA0NDAsIDAuMCwgMC40NSwgMC4xNCk7XG4gICAgICAgIC8vIFF1aWNrIERUTUYgdG9uZXNcbiAgICAgICAgY29uc3QgZHRtZjogQXJyYXk8W251bWJlciwgbnVtYmVyLCBudW1iZXJdPiA9IFtcbiAgICAgICAgICBbMC41MiwgNjk3LCAxMjA5XSxcbiAgICAgICAgICBbMC42OCwgNzcwLCAxMzM2XSxcbiAgICAgICAgICBbMC44NCwgODUyLCAxNDc3XSxcbiAgICAgICAgICBbMS4wLCA2OTcsIDEzMzZdLFxuICAgICAgICBdO1xuICAgICAgICBkdG1mLmZvckVhY2goKFt0LCBmMSwgZjJdKSA9PiB7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzaW5lJywgZjEsIHQsIDAuMTEsIDAuMTMpO1xuICAgICAgICAgIHNjaGVkdWxlTm90ZSgnc2luZScsIGYyLCB0LCAwLjExLCAwLjEzKTtcbiAgICAgICAgfSk7XG4gICAgICAgIC8vIENhcnJpZXIgYW5zd2VyIHRvbmUgKyBwaXRjaCBjaGlycFxuICAgICAgICBzY2hlZHVsZU5vdGUoJ3NpbmUnLCAyMTAwLCAxLjI1LCAwLjQ1LCAwLjE0KTtcbiAgICAgICAgc2NoZWR1bGVOb3RlKCdzcXVhcmUnLCA5ODAsIDEuNzUsIDAuMjgsIDAuMTIsIDE4NTAsIDM4MDApO1xuICAgICAgICBzY2hlZHVsZU5vdGUoJ3NxdWFyZScsIDE2NTAsIDIuMDUsIDAuMjUsIDAuMTIsIDExMDAsIDM4MDApO1xuICAgICAgICAvLyBDbGFzc2ljIG1vZGVtIHN0YXRpYyBidXJzdHNcbiAgICAgICAgc2NoZWR1bGVOb2lzZUhpdCgyLjM1LCAwLjQ1LCAxOTAwLCAwLjIyKTtcbiAgICAgICAgc2NoZWR1bGVOb3RlKCdzYXd0b290aCcsIDEyNDAsIDIuMzgsIDAuMzUsIDAuMSwgMTQ4MCwgMzIwMCk7XG4gICAgICAgIHNjaGVkdWxlTm9pc2VIaXQoMi44NSwgMC42NSwgMjcwMCwgMC4yNCk7XG4gICAgICAgIGJyZWFrO1xuICAgICAgfVxuXG4gICAgICBjYXNlICdzYXR1cmRheV9jYXJ0b29uJzoge1xuICAgICAgICAvLyBEcml2aW5nIGhlcm9pYyBTYXR1cmRheSBtb3JuaW5nIHN5bnRoLXJvY2sgYWN0aW9uIHJpZmZcbiAgICAgICAgZHVyYXRpb24gPSAzLjU7XG4gICAgICAgIGNvbnN0IHJpZmY6IEFycmF5PFtudW1iZXIsIG51bWJlciwgbnVtYmVyXT4gPSBbXG4gICAgICAgICAgWzAuMCwgMjkzLjY2LCAwLjE4XSxcbiAgICAgICAgICBbMC4yLCAyOTMuNjYsIDAuMTZdLFxuICAgICAgICAgIFswLjM4LCAzNDkuMjMsIDAuMl0sXG4gICAgICAgICAgWzAuNiwgMzkyLjAsIDAuMjJdLFxuICAgICAgICAgIFswLjg2LCA0NDAuMCwgMC4zMl0sXG4gICAgICAgICAgWzEuMjQsIDM5Mi4wLCAwLjE4XSxcbiAgICAgICAgICBbMS40NiwgMzQ5LjIzLCAwLjE4XSxcbiAgICAgICAgICBbMS42OCwgNDQwLjAsIDAuMjJdLFxuICAgICAgICAgIFsxLjk0LCA1MjMuMjUsIDAuMjhdLFxuICAgICAgICAgIFsyLjI4LCA1ODcuMzMsIDAuNDVdLFxuICAgICAgICAgIFsyLjgsIDUyMy4yNSwgMC4yXSxcbiAgICAgICAgICBbMy4wMiwgNTg3LjMzLCAwLjQyXSxcbiAgICAgICAgXTtcbiAgICAgICAgcmlmZi5mb3JFYWNoKChbdCwgZiwgZF0pID0+IHtcbiAgICAgICAgICBzY2hlZHVsZU5vdGUoJ3Nhd3Rvb3RoJywgZiwgdCwgZCwgMC4xOCwgdW5kZWZpbmVkLCAzMjAwKTtcbiAgICAgICAgICBzY2hlZHVsZU5vdGUoJ3Nhd3Rvb3RoJywgZiAqIDEuNDk4LCB0LCBkLCAwLjExLCB1bmRlZmluZWQsIDI2MDApOyAvLyBwb3dlciBmaWZ0aFxuICAgICAgICAgIHNjaGVkdWxlTm90ZSgnc3F1YXJlJywgZiAqIDAuNSwgdCwgZCwgMC4xMiwgdW5kZWZpbmVkLCAxMjAwKTtcbiAgICAgICAgfSk7XG4gICAgICAgIGZvciAobGV0IGsgPSAwOyBrIDwgODsgaysrKSB7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzaW5lJywgMTMwLCBrICogMC40MiwgMC4xNCwgMC4yNiwgNDIsIDYwMCk7XG4gICAgICAgICAgaWYgKGsgJSAyID09PSAxKSBzY2hlZHVsZU5vaXNlSGl0KGsgKiAwLjQyLCAwLjEyLCAyMjAwLCAwLjE4KTtcbiAgICAgICAgfVxuICAgICAgICBicmVhaztcbiAgICAgIH1cblxuICAgICAgY2FzZSAnYXJjYWRlX2V1cm9kYW5jZSc6IHtcbiAgICAgICAgLy8gMTM4IEJQTSBwdWxzaW5nIGZvdXItb24tdGhlLWZsb29yIGFyY2FkZSByYWNlciBFdXJvZGFuY2Ugc3ludGhcbiAgICAgICAgZHVyYXRpb24gPSAzLjU7XG4gICAgICAgIGNvbnN0IGJlYXQgPSAwLjQzO1xuICAgICAgICBmb3IgKGxldCBiID0gMDsgYiA8IDg7IGIrKykge1xuICAgICAgICAgIGNvbnN0IGJ0ID0gYiAqIGJlYXQ7XG4gICAgICAgICAgLy8gUHVuY2h5IGtpY2tcbiAgICAgICAgICBzY2hlZHVsZU5vdGUoJ3NpbmUnLCAxNTAsIGJ0LCAwLjE2LCAwLjI4LCA0NCwgNTAwKTtcbiAgICAgICAgICAvLyBPZmZiZWF0IGhpLWhhdFxuICAgICAgICAgIHNjaGVkdWxlTm9pc2VIaXQoYnQgKyBiZWF0ICogMC41LCAwLjA2LCA2NTAwLCAwLjEzKTtcbiAgICAgICAgICAvLyBQdW1waW5nIG9jdGF2ZSBzeW50aCBiYXNzXG4gICAgICAgICAgY29uc3Qgcm9vdCA9IGIgPCA0ID8gMTMwLjgxIDogYiA8IDYgPyAxNDYuODMgOiAxNjQuODE7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzYXd0b290aCcsIHJvb3QsIGJ0LCBiZWF0ICogMC40MiwgMC4xNiwgdW5kZWZpbmVkLCAxNDAwKTtcbiAgICAgICAgICBzY2hlZHVsZU5vdGUoJ3Nhd3Rvb3RoJywgcm9vdCAqIDIsIGJ0ICsgYmVhdCAqIDAuNSwgYmVhdCAqIDAuNDIsIDAuMTYsIHVuZGVmaW5lZCwgMTgwMCk7XG4gICAgICAgIH1cbiAgICAgICAgLy8gRXVwaG9yaWMgYXJjYWRlIGxlYWQgaG9va1xuICAgICAgICBjb25zdCBob29rOiBBcnJheTxbbnVtYmVyLCBudW1iZXIsIG51bWJlcl0+ID0gW1xuICAgICAgICAgIFswLjAsIDUyMy4yNSwgMC4yXSxcbiAgICAgICAgICBbMC4yMiwgNjU5LjI1LCAwLjJdLFxuICAgICAgICAgIFswLjQ0LCA3ODMuOTksIDAuMzVdLFxuICAgICAgICAgIFswLjg2LCA2NTkuMjUsIDAuMl0sXG4gICAgICAgICAgWzEuMDgsIDc4My45OSwgMC4yXSxcbiAgICAgICAgICBbMS4zLCAxMDQ2LjUsIDAuNF0sXG4gICAgICAgICAgWzEuNzIsIDg4MC4wLCAwLjIyXSxcbiAgICAgICAgICBbMS45NiwgNzgzLjk5LCAwLjIyXSxcbiAgICAgICAgICBbMi4yLCA2NTkuMjUsIDAuMzVdLFxuICAgICAgICAgIFsyLjYsIDc4My45OSwgMC4yMl0sXG4gICAgICAgICAgWzIuODQsIDk4Ny43NywgMC4yMl0sXG4gICAgICAgICAgWzMuMDgsIDEwNDYuNSwgMC4zOF0sXG4gICAgICAgIF07XG4gICAgICAgIGhvb2suZm9yRWFjaCgoW3QsIGYsIGRdKSA9PiB7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzYXd0b290aCcsIGYsIHQsIGQsIDAuMTQsIHVuZGVmaW5lZCwgNDUwMCk7XG4gICAgICAgICAgc2NoZWR1bGVOb3RlKCdzcXVhcmUnLCBmICogMS4wMDUsIHQsIGQsIDAuMDgsIHVuZGVmaW5lZCwgNDUwMCk7XG4gICAgICAgIH0pO1xuICAgICAgICBicmVhaztcbiAgICAgIH1cbiAgICB9XG5cbiAgICBjb25zdCByZXN0b3JlVGltZXIgPSB3aW5kb3cuc2V0VGltZW91dCgoKSA9PiB7XG4gICAgICBpZiAodGhpcy5hY3RpdmVDbGlwICYmIHRoaXMuYWN0aXZlQ2xpcC5pZCA9PT0gY2xpcElkKSB7XG4gICAgICAgIHRoaXMuYWN0aXZlQ2xpcCA9IG51bGw7XG4gICAgICAgIHRoaXMucmVzdG9yZUJnbVZvbHVtZSgpO1xuICAgICAgfVxuICAgIH0sIE1hdGguY2VpbChkdXJhdGlvbiAqIDEwMDApICsgMTIwKTtcbiAgICB0aW1lcnMucHVzaChyZXN0b3JlVGltZXIpO1xuXG4gICAgdGhpcy5hY3RpdmVDbGlwID0ge1xuICAgICAgaWQ6IGNsaXBJZCxcbiAgICAgIHN0YXJ0VGltZTogbm93LFxuICAgICAgZHVyYXRpb24sXG4gICAgICBub2RlcyxcbiAgICAgIHRpbWVycyxcbiAgICB9O1xuICB9XG5cbiAgcHVibGljIGRpc3Bvc2UoKTogdm9pZCB7XG4gICAgdGhpcy5zdG9wQWN0aXZlQ2xpcCgpO1xuICAgIHRoaXMuYXVkaW8uZGlzcG9zZSgpO1xuICB9XG59XG4iLCAiaW1wb3J0IHR5cGUgeyBIb3N0TW9vZCB9IGZyb20gJy4vdHlwZXMnO1xuXG5pbnRlcmZhY2UgQ29uZmV0dGlQaWVjZSB7XG4gIHg6IG51bWJlcjtcbiAgeTogbnVtYmVyO1xuICB2eDogbnVtYmVyO1xuICB2eTogbnVtYmVyO1xuICB3OiBudW1iZXI7XG4gIGg6IG51bWJlcjtcbiAgY29sb3I6IHN0cmluZztcbiAgcm90OiBudW1iZXI7XG4gIHZyb3Q6IG51bWJlcjtcbiAgbGlmZTogbnVtYmVyO1xuICBtYXhMaWZlOiBudW1iZXI7XG4gIGZsYXNoUGhhc2U6IG51bWJlcjtcbn1cblxuaW50ZXJmYWNlIEZsb2F0aW5nU3Bhcmsge1xuICB4OiBudW1iZXI7XG4gIHk6IG51bWJlcjtcbiAgc2l6ZTogbnVtYmVyO1xuICBzcGVlZFk6IG51bWJlcjtcbiAgY29sb3I6IHN0cmluZztcbiAgcGhhc2U6IG51bWJlcjtcbn1cblxuY29uc3QgTkVPTl9DT0xPUlMgPSBbJyNmZjJhODUnLCAnIzAwZjBmZicsICcjYjhmZjAwJywgJyNmZmU2MDAnLCAnI2M0NGRmZiddO1xuXG5leHBvcnQgY2xhc3MgQXJjYWRlQ2FudmFzRngge1xuICBwcml2YXRlIGNhbnZhczogSFRNTENhbnZhc0VsZW1lbnQ7XG4gIHByaXZhdGUgY3R4OiBDYW52YXNSZW5kZXJpbmdDb250ZXh0MkQ7XG4gIHByaXZhdGUgYmFja2Ryb3BJbWc6IEhUTUxJbWFnZUVsZW1lbnQ7XG4gIHByaXZhdGUgYmFja2Ryb3BSZWFkeSA9IGZhbHNlO1xuICBwcml2YXRlIGhvc3RJbWc6IEhUTUxJbWFnZUVsZW1lbnQ7XG4gIHByaXZhdGUgaG9zdFJlYWR5ID0gZmFsc2U7XG5cbiAgcHJpdmF0ZSB3aWR0aCA9IDEyODA7XG4gIHByaXZhdGUgaGVpZ2h0ID0gNzIwO1xuICBwcml2YXRlIGRwciA9IDE7XG4gIHByaXZhdGUgdGltZSA9IDA7XG5cbiAgcHJpdmF0ZSBjb25mZXR0aTogQ29uZmV0dGlQaWVjZVtdID0gW107XG4gIHByaXZhdGUgc3BhcmtzOiBGbG9hdGluZ1NwYXJrW10gPSBbXTtcbiAgcHJpdmF0ZSBnbGl0Y2hUaW1lciA9IDA7XG4gIHByaXZhdGUgZmxhc2hUaW1lciA9IDA7XG4gIHByaXZhdGUgZmxhc2hDb2xvciA9ICcjMDBmMGZmJztcblxuICBwcml2YXRlIGhvc3RDYW52YXM6IEhUTUxDYW52YXNFbGVtZW50IHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgaG9zdEN0eDogQ2FudmFzUmVuZGVyaW5nQ29udGV4dDJEIHwgbnVsbCA9IG51bGw7XG4gIHByaXZhdGUgaG9zdE1vb2Q6IEhvc3RNb29kID0gJ2Nvb2wnO1xuICBwcml2YXRlIGhvc3RCb3VuY2UgPSAwO1xuXG4gIGNvbnN0cnVjdG9yKGNhbnZhczogSFRNTENhbnZhc0VsZW1lbnQsIGhvc3RDYW52YXM6IEhUTUxDYW52YXNFbGVtZW50IHwgbnVsbCkge1xuICAgIHRoaXMuY2FudmFzID0gY2FudmFzO1xuICAgIGNvbnN0IGN0eCA9IGNhbnZhcy5nZXRDb250ZXh0KCcyZCcpO1xuICAgIGlmICghY3R4KSB0aHJvdyBuZXcgRXJyb3IoJ1VuYWJsZSB0byBhY3F1aXJlIDJEIGNhbnZhcyBjb250ZXh0Jyk7XG4gICAgdGhpcy5jdHggPSBjdHg7XG5cbiAgICB0aGlzLmhvc3RDYW52YXMgPSBob3N0Q2FudmFzO1xuICAgIHRoaXMuaG9zdEN0eCA9IGhvc3RDYW52YXMgPyBob3N0Q2FudmFzLmdldENvbnRleHQoJzJkJykgOiBudWxsO1xuXG4gICAgdGhpcy5iYWNrZHJvcEltZyA9IG5ldyBJbWFnZSgpO1xuICAgIHRoaXMuYmFja2Ryb3BJbWcub25sb2FkID0gKCkgPT4ge1xuICAgICAgdGhpcy5iYWNrZHJvcFJlYWR5ID0gdHJ1ZTtcbiAgICB9O1xuICAgIHRoaXMuYmFja2Ryb3BJbWcuc3JjID0gJ2Fzc2V0cy9iYWNrZ3JvdW5kcy9hcmNhZGVfYmFja2Ryb3AucG5nJztcblxuICAgIHRoaXMuaG9zdEltZyA9IG5ldyBJbWFnZSgpO1xuICAgIHRoaXMuaG9zdEltZy5vbmxvYWQgPSAoKSA9PiB7XG4gICAgICB0aGlzLmhvc3RSZWFkeSA9IHRydWU7XG4gICAgICB0aGlzLnJlbmRlckhvc3RTcHJpdGUoKTtcbiAgICB9O1xuICAgIHRoaXMuaG9zdEltZy5zcmMgPSAnYXNzZXRzL3Nwcml0ZXMvdHZfaG9zdF9zaGVldF80eDEucG5nJztcblxuICAgIHRoaXMucmVzaXplKCk7XG4gICAgdGhpcy5pbml0U3BhcmtzKCk7XG4gIH1cblxuICBwdWJsaWMgcmVzaXplKCk6IHZvaWQge1xuICAgIHRoaXMuZHByID0gTWF0aC5taW4od2luZG93LmRldmljZVBpeGVsUmF0aW8gfHwgMSwgMik7XG4gICAgdGhpcy53aWR0aCA9IE1hdGgubWF4KDMyMCwgd2luZG93LmlubmVyV2lkdGgpO1xuICAgIHRoaXMuaGVpZ2h0ID0gTWF0aC5tYXgoMjQwLCB3aW5kb3cuaW5uZXJIZWlnaHQpO1xuICAgIHRoaXMuY2FudmFzLndpZHRoID0gTWF0aC5mbG9vcih0aGlzLndpZHRoICogdGhpcy5kcHIpO1xuICAgIHRoaXMuY2FudmFzLmhlaWdodCA9IE1hdGguZmxvb3IodGhpcy5oZWlnaHQgKiB0aGlzLmRwcik7XG4gICAgdGhpcy5jdHguc2V0VHJhbnNmb3JtKHRoaXMuZHByLCAwLCAwLCB0aGlzLmRwciwgMCwgMCk7XG4gIH1cblxuICBwcml2YXRlIGluaXRTcGFya3MoKTogdm9pZCB7XG4gICAgdGhpcy5zcGFya3MgPSBbXTtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IDI4OyBpKyspIHtcbiAgICAgIHRoaXMuc3BhcmtzLnB1c2goe1xuICAgICAgICB4OiBNYXRoLnJhbmRvbSgpICogdGhpcy53aWR0aCxcbiAgICAgICAgeTogTWF0aC5yYW5kb20oKSAqIHRoaXMuaGVpZ2h0LFxuICAgICAgICBzaXplOiAzICsgTWF0aC5mbG9vcihNYXRoLnJhbmRvbSgpICogNCksXG4gICAgICAgIHNwZWVkWTogMTIgKyBNYXRoLnJhbmRvbSgpICogMjQsXG4gICAgICAgIGNvbG9yOiBORU9OX0NPTE9SU1tpICUgTkVPTl9DT0xPUlMubGVuZ3RoXSxcbiAgICAgICAgcGhhc2U6IE1hdGgucmFuZG9tKCkgKiBNYXRoLlBJICogMixcbiAgICAgIH0pO1xuICAgIH1cbiAgfVxuXG4gIHB1YmxpYyBzZXRIb3N0TW9vZChtb29kOiBIb3N0TW9vZCk6IHZvaWQge1xuICAgIHRoaXMuaG9zdE1vb2QgPSBtb29kO1xuICAgIHRoaXMuaG9zdEJvdW5jZSA9IDE7XG4gICAgdGhpcy5yZW5kZXJIb3N0U3ByaXRlKCk7XG4gIH1cblxuICBwdWJsaWMgdHJpZ2dlckNvbmZldHRpKGludGVuc2l0eSA9IDEpOiB2b2lkIHtcbiAgICBjb25zdCBjb3VudCA9IE1hdGgubWluKDExMCwgTWF0aC5mbG9vcig1NSAqIGludGVuc2l0eSkpO1xuICAgIGNvbnN0IG9yaWdpbnMgPSBbXG4gICAgICB7IHg6IHRoaXMud2lkdGggKiAwLjI1LCB5OiB0aGlzLmhlaWdodCAqIDAuNDUgfSxcbiAgICAgIHsgeDogdGhpcy53aWR0aCAqIDAuNzUsIHk6IHRoaXMuaGVpZ2h0ICogMC40NSB9LFxuICAgICAgeyB4OiB0aGlzLndpZHRoICogMC41LCB5OiB0aGlzLmhlaWdodCAqIDAuMzUgfSxcbiAgICBdO1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgY291bnQ7IGkrKykge1xuICAgICAgY29uc3Qgb3JpZ2luID0gb3JpZ2luc1tpICUgb3JpZ2lucy5sZW5ndGhdO1xuICAgICAgY29uc3QgYW5nbGUgPSAtTWF0aC5QSSAqIDAuNSArIChNYXRoLnJhbmRvbSgpIC0gMC41KSAqIE1hdGguUEkgKiAxLjM1O1xuICAgICAgY29uc3Qgc3BlZWQgPSAyMjAgKyBNYXRoLnJhbmRvbSgpICogNDQwO1xuICAgICAgdGhpcy5jb25mZXR0aS5wdXNoKHtcbiAgICAgICAgeDogb3JpZ2luLnggKyAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiA4MCxcbiAgICAgICAgeTogb3JpZ2luLnkgKyAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiA0MCxcbiAgICAgICAgdng6IE1hdGguY29zKGFuZ2xlKSAqIHNwZWVkLFxuICAgICAgICB2eTogTWF0aC5zaW4oYW5nbGUpICogc3BlZWQgLSAxMjAsXG4gICAgICAgIHc6IDcgKyBNYXRoLnJhbmRvbSgpICogOCxcbiAgICAgICAgaDogNSArIE1hdGgucmFuZG9tKCkgKiA2LFxuICAgICAgICBjb2xvcjogTkVPTl9DT0xPUlNbTWF0aC5mbG9vcihNYXRoLnJhbmRvbSgpICogTkVPTl9DT0xPUlMubGVuZ3RoKV0sXG4gICAgICAgIHJvdDogTWF0aC5yYW5kb20oKSAqIE1hdGguUEkgKiAyLFxuICAgICAgICB2cm90OiAoTWF0aC5yYW5kb20oKSAtIDAuNSkgKiAxNCxcbiAgICAgICAgbGlmZTogMCxcbiAgICAgICAgbWF4TGlmZTogMS4zICsgTWF0aC5yYW5kb20oKSAqIDAuOSxcbiAgICAgICAgZmxhc2hQaGFzZTogTWF0aC5yYW5kb20oKSAqIE1hdGguUEkgKiAyLFxuICAgICAgfSk7XG4gICAgfVxuICAgIHRoaXMuZmxhc2hDb2xvciA9ICcjYjhmZjAwJztcbiAgICB0aGlzLmZsYXNoVGltZXIgPSAwLjIyO1xuICB9XG5cbiAgcHVibGljIHRyaWdnZXJHbGl0Y2goKTogdm9pZCB7XG4gICAgdGhpcy5nbGl0Y2hUaW1lciA9IDAuNDg7XG4gICAgdGhpcy5mbGFzaENvbG9yID0gJyNmZjJhODUnO1xuICAgIHRoaXMuZmxhc2hUaW1lciA9IDAuMjQ7XG4gIH1cblxuICBwdWJsaWMgdHJpZ2dlckZsYXNoKGNvbG9yOiBzdHJpbmcsIGR1cmF0aW9uID0gMC4yMik6IHZvaWQge1xuICAgIHRoaXMuZmxhc2hDb2xvciA9IGNvbG9yO1xuICAgIHRoaXMuZmxhc2hUaW1lciA9IE1hdGgubWF4KHRoaXMuZmxhc2hUaW1lciwgZHVyYXRpb24pO1xuICB9XG5cbiAgcHVibGljIHN0ZXAoZHQ6IG51bWJlcik6IHZvaWQge1xuICAgIGNvbnN0IGNsYW1wZWQgPSBNYXRoLm1pbigwLjEsIE1hdGgubWF4KDAsIGR0KSk7XG4gICAgdGhpcy50aW1lICs9IGNsYW1wZWQ7XG5cbiAgICBpZiAodGhpcy5nbGl0Y2hUaW1lciA+IDApIHRoaXMuZ2xpdGNoVGltZXIgPSBNYXRoLm1heCgwLCB0aGlzLmdsaXRjaFRpbWVyIC0gY2xhbXBlZCk7XG4gICAgaWYgKHRoaXMuZmxhc2hUaW1lciA+IDApIHRoaXMuZmxhc2hUaW1lciA9IE1hdGgubWF4KDAsIHRoaXMuZmxhc2hUaW1lciAtIGNsYW1wZWQpO1xuICAgIGlmICh0aGlzLmhvc3RCb3VuY2UgPiAwKSB0aGlzLmhvc3RCb3VuY2UgPSBNYXRoLm1heCgwLCB0aGlzLmhvc3RCb3VuY2UgLSBjbGFtcGVkICogMy4yKTtcblxuICAgIC8vIEFtYmllbnQgZmxvYXRpbmcgcGl4ZWwgc3BhcmtzXG4gICAgZm9yIChjb25zdCBzIG9mIHRoaXMuc3BhcmtzKSB7XG4gICAgICBzLnkgLT0gcy5zcGVlZFkgKiBjbGFtcGVkO1xuICAgICAgaWYgKHMueSA8IC0xMikge1xuICAgICAgICBzLnkgPSB0aGlzLmhlaWdodCArIDEyO1xuICAgICAgICBzLnggPSBNYXRoLnJhbmRvbSgpICogdGhpcy53aWR0aDtcbiAgICAgIH1cbiAgICB9XG5cbiAgICAvLyBVcGRhdGUgY29uZmV0dGlcbiAgICBmb3IgKGxldCBpID0gdGhpcy5jb25mZXR0aS5sZW5ndGggLSAxOyBpID49IDA7IGktLSkge1xuICAgICAgY29uc3QgcCA9IHRoaXMuY29uZmV0dGlbaV07XG4gICAgICBwLmxpZmUgKz0gY2xhbXBlZDtcbiAgICAgIGlmIChwLmxpZmUgPj0gcC5tYXhMaWZlKSB7XG4gICAgICAgIHRoaXMuY29uZmV0dGkuc3BsaWNlKGksIDEpO1xuICAgICAgICBjb250aW51ZTtcbiAgICAgIH1cbiAgICAgIHAudnkgKz0gNjgwICogY2xhbXBlZDtcbiAgICAgIHAudnggKj0gMC45ODU7XG4gICAgICBwLnggKz0gcC52eCAqIGNsYW1wZWQ7XG4gICAgICBwLnkgKz0gcC52eSAqIGNsYW1wZWQ7XG4gICAgICBwLnJvdCArPSBwLnZyb3QgKiBjbGFtcGVkO1xuICAgIH1cblxuICAgIHRoaXMucmVuZGVyKCk7XG4gICAgdGhpcy5yZW5kZXJIb3N0U3ByaXRlKCk7XG4gIH1cblxuICBwcml2YXRlIHJlbmRlckhvc3RTcHJpdGUoKTogdm9pZCB7XG4gICAgaWYgKCF0aGlzLmhvc3RDYW52YXMgfHwgIXRoaXMuaG9zdEN0eCkgcmV0dXJuO1xuICAgIGNvbnN0IGN0eCA9IHRoaXMuaG9zdEN0eDtcbiAgICBjb25zdCB3ID0gdGhpcy5ob3N0Q2FudmFzLndpZHRoO1xuICAgIGNvbnN0IGggPSB0aGlzLmhvc3RDYW52YXMuaGVpZ2h0O1xuICAgIGN0eC5jbGVhclJlY3QoMCwgMCwgdywgaCk7XG5cbiAgICBpZiAoIXRoaXMuaG9zdFJlYWR5KSByZXR1cm47XG5cbiAgICAvLyB0dl9ob3N0X3NoZWV0XzR4MS5wbmcgaGFzIDMgdmFsaWQgZnJhbWVzIG9mIDUxMng1MTIgaW4gcm93IDA6XG4gICAgLy8gMDogY29vbC9zdW5nbGFzc2VzLCAxOiBleGNpdGVkL2hhcHB5LCAyOiBkaXp6eS9zaG9ja2VkXG4gICAgY29uc3QgZnJhbWVJbmRleCA9IHRoaXMuaG9zdE1vb2QgPT09ICdoYXBweScgPyAxIDogdGhpcy5ob3N0TW9vZCA9PT0gJ3Nob2NrZWQnID8gMiA6IDA7XG4gICAgY29uc3Qgc3ggPSBmcmFtZUluZGV4ICogNTEyO1xuXG4gICAgY29uc3QgYm9iID0gTWF0aC5zaW4odGhpcy50aW1lICogNC4yKSAqIDM7XG4gICAgY29uc3QganVtcCA9IE1hdGguc2luKHRoaXMuaG9zdEJvdW5jZSAqIE1hdGguUEkpICogLTk7XG4gICAgY29uc3Qgc2hha2VYID0gdGhpcy5ob3N0TW9vZCA9PT0gJ3Nob2NrZWQnICYmIHRoaXMuaG9zdEJvdW5jZSA+IDAgPyBNYXRoLnNpbih0aGlzLnRpbWUgKiA1NSkgKiA1IDogMDtcblxuICAgIGN0eC5zYXZlKCk7XG4gICAgY3R4LmltYWdlU21vb3RoaW5nRW5hYmxlZCA9IHRydWU7XG4gICAgLy8gQ3JvcCB0aWdodGx5IGFyb3VuZCB0aGUgVFYgY2hhcmFjdGVyICh5PTI0MC4uNTEyIGluIDUxMng1MTIgY2VsbCkgc28gaXQgZmlsbHMgdGhlIGJhZGdlIGNsZWFubHlcbiAgICBjdHguZHJhd0ltYWdlKHRoaXMuaG9zdEltZywgc3ggKyA5NiwgMjQwLCAzMjAsIDI3MiwgNCArIHNoYWtlWCwgNiArIGJvYiArIGp1bXAsIHcgLSA4LCBoIC0gMTApO1xuICAgIGN0eC5yZXN0b3JlKCk7XG4gIH1cblxuICBwcml2YXRlIHJlbmRlcigpOiB2b2lkIHtcbiAgICBjb25zdCBjdHggPSB0aGlzLmN0eDtcbiAgICBjb25zdCB3ID0gdGhpcy53aWR0aDtcbiAgICBjb25zdCBoID0gdGhpcy5oZWlnaHQ7XG5cbiAgICAvLyBCYXNlIGRlZXAgcHVycGxlL2JsYWNrIGZpbGxcbiAgICBjdHguZmlsbFN0eWxlID0gJyMwOTAzMTQnO1xuICAgIGN0eC5maWxsUmVjdCgwLCAwLCB3LCBoKTtcblxuICAgIC8vIERyYXcgZ2VuZXJhdGVkIG5lb24gYXJjYWRlIGJhY2tkcm9wIGNvdmVyaW5nIHZpZXdwb3J0XG4gICAgaWYgKHRoaXMuYmFja2Ryb3BSZWFkeSkge1xuICAgICAgY29uc3QgaW1nUmF0aW8gPSB0aGlzLmJhY2tkcm9wSW1nLndpZHRoIC8gdGhpcy5iYWNrZHJvcEltZy5oZWlnaHQ7XG4gICAgICBjb25zdCB2aWV3UmF0aW8gPSB3IC8gaDtcbiAgICAgIGxldCBkdyA9IHc7XG4gICAgICBsZXQgZGggPSBoO1xuICAgICAgbGV0IGR4ID0gMDtcbiAgICAgIGxldCBkeSA9IDA7XG4gICAgICBpZiAodmlld1JhdGlvID4gaW1nUmF0aW8pIHtcbiAgICAgICAgZGggPSB3IC8gaW1nUmF0aW87XG4gICAgICAgIGR5ID0gKGggLSBkaCkgKiAwLjU7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBkdyA9IGggKiBpbWdSYXRpbztcbiAgICAgICAgZHggPSAodyAtIGR3KSAqIDAuNTtcbiAgICAgIH1cbiAgICAgIGN0eC5zYXZlKCk7XG4gICAgICBjdHguZ2xvYmFsQWxwaGEgPSAwLjg2O1xuICAgICAgY3R4LmRyYXdJbWFnZSh0aGlzLmJhY2tkcm9wSW1nLCBkeCwgZHksIGR3LCBkaCk7XG4gICAgICBjdHgucmVzdG9yZSgpO1xuICAgIH1cblxuICAgIC8vIFN1YnRsZSBhbmltYXRlZCBuZW9uIGFtYmllbnQgc3BhcmtzIGluIGJhY2tncm91bmRcbiAgICBmb3IgKGNvbnN0IHMgb2YgdGhpcy5zcGFya3MpIHtcbiAgICAgIGNvbnN0IHR3aW5rbGUgPSAwLjM1ICsgMC41NSAqIE1hdGguYWJzKE1hdGguc2luKHRoaXMudGltZSAqIDIuOCArIHMucGhhc2UpKTtcbiAgICAgIGN0eC5maWxsU3R5bGUgPSBzLmNvbG9yO1xuICAgICAgY3R4Lmdsb2JhbEFscGhhID0gdHdpbmtsZSAqIDAuNjU7XG4gICAgICBjdHguZmlsbFJlY3QoTWF0aC5yb3VuZChzLngpLCBNYXRoLnJvdW5kKHMueSksIHMuc2l6ZSwgcy5zaXplKTtcbiAgICB9XG4gICAgY3R4Lmdsb2JhbEFscGhhID0gMTtcblxuICAgIC8vIFN1YnRsZSBuZW9uIHNjcmVlbiBmbGFzaCBvbiBjb3JyZWN0L3dyb25nXG4gICAgaWYgKHRoaXMuZmxhc2hUaW1lciA+IDApIHtcbiAgICAgIGN0eC5zYXZlKCk7XG4gICAgICBjdHguZmlsbFN0eWxlID0gdGhpcy5mbGFzaENvbG9yO1xuICAgICAgY3R4Lmdsb2JhbEFscGhhID0gKHRoaXMuZmxhc2hUaW1lciAvIDAuMjQpICogMC4xNjtcbiAgICAgIGN0eC5maWxsUmVjdCgwLCAwLCB3LCBoKTtcbiAgICAgIGN0eC5yZXN0b3JlKCk7XG4gICAgfVxuXG4gICAgLy8gRmxhc2hpbmcgbmVvbiBjb25mZXR0aSBidXJzdHNcbiAgICBmb3IgKGNvbnN0IHAgb2YgdGhpcy5jb25mZXR0aSkge1xuICAgICAgY29uc3QgYWxwaGEgPSBNYXRoLm1heCgwLCAxIC0gcC5saWZlIC8gcC5tYXhMaWZlKTtcbiAgICAgIGNvbnN0IHN0cm9iZSA9IE1hdGguc2luKHRoaXMudGltZSAqIDI4ICsgcC5mbGFzaFBoYXNlKSA+IDAgPyAxIDogMC40NTtcbiAgICAgIGN0eC5zYXZlKCk7XG4gICAgICBjdHgudHJhbnNsYXRlKHAueCwgcC55KTtcbiAgICAgIGN0eC5yb3RhdGUocC5yb3QpO1xuICAgICAgY3R4Lmdsb2JhbEFscGhhID0gYWxwaGEgKiBzdHJvYmU7XG4gICAgICBjdHguZmlsbFN0eWxlID0gcC5jb2xvcjtcbiAgICAgIGN0eC5maWxsUmVjdCgtcC53ICogMC41LCAtcC5oICogMC41LCBwLncsIHAuaCk7XG4gICAgICBjdHguZmlsbFN0eWxlID0gJyNmZmZmZmYnO1xuICAgICAgY3R4Lmdsb2JhbEFscGhhID0gYWxwaGEgKiBzdHJvYmUgKiAwLjQ7XG4gICAgICBjdHguZmlsbFJlY3QoLXAudyAqIDAuMjUsIC1wLmggKiAwLjI1LCBwLncgKiAwLjUsIHAuaCAqIDAuNSk7XG4gICAgICBjdHgucmVzdG9yZSgpO1xuICAgIH1cblxuICAgIC8vIENSVCBzdGF0aWMgJiBSR0IgaG9yaXpvbnRhbCB0ZWFyIGdsaXRjaCBvbiB3cm9uZyBhbnN3ZXIgLyB0aW1lb3V0XG4gICAgaWYgKHRoaXMuZ2xpdGNoVGltZXIgPiAwKSB7XG4gICAgICBjb25zdCBzdHJlbmd0aCA9IHRoaXMuZ2xpdGNoVGltZXIgLyAwLjQ4O1xuICAgICAgY3R4LnNhdmUoKTtcbiAgICAgIGNvbnN0IHNsaWNlcyA9IDE0O1xuICAgICAgZm9yIChsZXQgaSA9IDA7IGkgPCBzbGljZXM7IGkrKykge1xuICAgICAgICBjb25zdCBzeSA9IE1hdGgucmFuZG9tKCkgKiBoO1xuICAgICAgICBjb25zdCBzaCA9IDMgKyBNYXRoLnJhbmRvbSgpICogMTQ7XG4gICAgICAgIGN0eC5maWxsU3R5bGUgPSBpICUgMyA9PT0gMCA/ICcjZmYyYTg1JyA6IGkgJSAzID09PSAxID8gJyMwMGYwZmYnIDogJyNmZmZmZmYnO1xuICAgICAgICBjdHguZ2xvYmFsQWxwaGEgPSAoMC4xMiArIE1hdGgucmFuZG9tKCkgKiAwLjI4KSAqIHN0cmVuZ3RoO1xuICAgICAgICBjdHguZmlsbFJlY3QoMCwgc3ksIHcsIHNoKTtcbiAgICAgIH1cbiAgICAgIC8vIFBpeGVsIHNub3cgc3BlY2tsZXNcbiAgICAgIGN0eC5maWxsU3R5bGUgPSAnI2ZmZmZmZic7XG4gICAgICBmb3IgKGxldCBpID0gMDsgaSA8IDkwOyBpKyspIHtcbiAgICAgICAgY3R4Lmdsb2JhbEFscGhhID0gTWF0aC5yYW5kb20oKSAqIDAuNTUgKiBzdHJlbmd0aDtcbiAgICAgICAgY3R4LmZpbGxSZWN0KE1hdGgucmFuZG9tKCkgKiB3LCBNYXRoLnJhbmRvbSgpICogaCwgNCwgMyk7XG4gICAgICB9XG4gICAgICBjdHgucmVzdG9yZSgpO1xuICAgIH1cbiAgfVxufVxuIiwgImltcG9ydCB0eXBlIHsgSG9zdEFuaW1TdGF0ZSB9IGZyb20gJy4vdHlwZXMnO1xuXG5pbnRlcmZhY2UgU3BhcmtsZVBhcnRpY2xlIHtcbiAgeDogbnVtYmVyO1xuICB5OiBudW1iZXI7XG4gIHZ4OiBudW1iZXI7XG4gIHZ5OiBudW1iZXI7XG4gIHNpemU6IG51bWJlcjtcbiAgY29sb3I6IHN0cmluZztcbiAgbGlmZTogbnVtYmVyO1xuICBtYXhMaWZlOiBudW1iZXI7XG59XG5cbmNvbnN0IFNIRUVUX1BBVEggPSAnYXNzZXRzL3Nwcml0ZXMvZ2FtZXNob3dfaG9zdF9zaGVldF80eDQucG5nJztcbmNvbnN0IENFTExfU0laRSA9IDUxMjtcbi8vIFVuaWZvcm0gY3JvcCBpbnNpZGUgZWFjaCA1MTJ4NTEyIGNlbGwgdGhhdCBjb250YWlucyBhbGwgMTIgZnJhbWVzIHRpZ2h0bHkgKHVuaW9uIGlzIDEyNy4uMzg0IHggMjQ3Li41MDgpXG5jb25zdCBDUk9QX1ggPSAxMjA7XG5jb25zdCBDUk9QX1kgPSAyMzY7XG5jb25zdCBDUk9QX1NJWkUgPSAyNzI7XG5cbmNvbnN0IFNQQVJLTEVfQ09MT1JTID0gWycjYjhmZjAwJywgJyNmZmU2MDAnLCAnIzAwZjBmZicsICcjZmYyYTg1JywgJyNmZmZmZmYnXTtcblxuLy8gRnJhbWUgc2VxdWVuY2VzIHdpdGhpbiBlYWNoIHJvdyAoMC4uMylcbmNvbnN0IElETEVfU0VRID0gWzAsIDEsIDIsIDEsIDAsIDMsIDIsIDNdO1xuY29uc3QgQ0VMRUJSQVRFX1NFUSA9IFswLCAxLCAyLCAxLCAyLCAzLCAyLCAxXTtcbmNvbnN0IFdJTkNFX1NFUSA9IFswLCAxLCAyLCAyLCAzLCAzLCAyLCAzXTtcblxuZXhwb3J0IGNsYXNzIEdhbWVTaG93SG9zdEFuaW1hdG9yIHtcbiAgcHJpdmF0ZSBjYW52YXM6IEhUTUxDYW52YXNFbGVtZW50IHwgbnVsbDtcbiAgcHJpdmF0ZSBjdHg6IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCB8IG51bGw7XG4gIHByaXZhdGUgaW1nOiBIVE1MSW1hZ2VFbGVtZW50O1xuICBwcml2YXRlIGltZ1JlYWR5ID0gZmFsc2U7XG5cbiAgcHJpdmF0ZSBzdGF0ZTogSG9zdEFuaW1TdGF0ZSA9ICdpZGxlJztcbiAgcHJpdmF0ZSBzdGF0ZVRpbWUgPSAwO1xuICBwcml2YXRlIHRvdGFsVGltZSA9IDA7XG4gIHByaXZhdGUgY3VycmVudEZyYW1lID0gMDtcbiAgcHJpdmF0ZSBpbXBhY3RQdWxzZSA9IDA7XG4gIHByaXZhdGUgc3BhcmtsZXM6IFNwYXJrbGVQYXJ0aWNsZVtdID0gW107XG4gIHByaXZhdGUgc3BhcmtsZVNwYXduQWNjdW0gPSAwO1xuXG4gIGNvbnN0cnVjdG9yKGNhbnZhczogSFRNTENhbnZhc0VsZW1lbnQgfCBudWxsKSB7XG4gICAgdGhpcy5jYW52YXMgPSBjYW52YXM7XG4gICAgdGhpcy5jdHggPSBjYW52YXMgPyBjYW52YXMuZ2V0Q29udGV4dCgnMmQnKSA6IG51bGw7XG5cbiAgICB0aGlzLmltZyA9IG5ldyBJbWFnZSgpO1xuICAgIHRoaXMuaW1nLm9ubG9hZCA9ICgpID0+IHtcbiAgICAgIHRoaXMuaW1nUmVhZHkgPSB0cnVlO1xuICAgICAgdGhpcy5yZW5kZXIoKTtcbiAgICB9O1xuICAgIHRoaXMuaW1nLnNyYyA9IFNIRUVUX1BBVEg7XG4gIH1cblxuICBwdWJsaWMgZ2V0U3RhdGUoKTogSG9zdEFuaW1TdGF0ZSB7XG4gICAgcmV0dXJuIHRoaXMuc3RhdGU7XG4gIH1cblxuICBwdWJsaWMgZ2V0Q3VycmVudEZyYW1lKCk6IG51bWJlciB7XG4gICAgcmV0dXJuIHRoaXMuY3VycmVudEZyYW1lO1xuICB9XG5cbiAgcHVibGljIGlzTG9hZGVkKCk6IGJvb2xlYW4ge1xuICAgIHJldHVybiB0aGlzLmltZ1JlYWR5O1xuICB9XG5cbiAgcHVibGljIHNldFN0YXRlKG5leHQ6IEhvc3RBbmltU3RhdGUpOiB2b2lkIHtcbiAgICB0aGlzLnN0YXRlID0gbmV4dDtcbiAgICB0aGlzLnN0YXRlVGltZSA9IDA7XG4gICAgdGhpcy5pbXBhY3RQdWxzZSA9IDE7XG4gICAgdGhpcy5zcGFya2xlU3Bhd25BY2N1bSA9IDA7XG5cbiAgICBpZiAobmV4dCA9PT0gJ2NlbGVicmF0ZScpIHtcbiAgICAgIHRoaXMuc3Bhd25TcGFya2xlQnVyc3QoMTApO1xuICAgIH0gZWxzZSBpZiAobmV4dCA9PT0gJ2lkbGUnKSB7XG4gICAgICB0aGlzLnNwYXJrbGVzID0gW107XG4gICAgfVxuXG4gICAgdGhpcy51cGRhdGVGcmFtZUluZGV4KCk7XG4gICAgdGhpcy5yZW5kZXIoKTtcbiAgfVxuXG4gIHByaXZhdGUgc3Bhd25TcGFya2xlQnVyc3QoY291bnQ6IG51bWJlcik6IHZvaWQge1xuICAgIGlmICghdGhpcy5jYW52YXMpIHJldHVybjtcbiAgICBjb25zdCB3ID0gdGhpcy5jYW52YXMud2lkdGg7XG4gICAgY29uc3QgaCA9IHRoaXMuY2FudmFzLmhlaWdodDtcbiAgICBmb3IgKGxldCBpID0gMDsgaSA8IGNvdW50OyBpKyspIHtcbiAgICAgIGNvbnN0IGFuZ2xlID0gTWF0aC5yYW5kb20oKSAqIE1hdGguUEkgKiAyO1xuICAgICAgY29uc3Qgc3BlZWQgPSAyMiArIE1hdGgucmFuZG9tKCkgKiA0ODtcbiAgICAgIHRoaXMuc3BhcmtsZXMucHVzaCh7XG4gICAgICAgIHg6IHcgKiAoMC4yICsgTWF0aC5yYW5kb20oKSAqIDAuNiksXG4gICAgICAgIHk6IGggKiAoMC4xOCArIE1hdGgucmFuZG9tKCkgKiAwLjU1KSxcbiAgICAgICAgdng6IE1hdGguY29zKGFuZ2xlKSAqIHNwZWVkLFxuICAgICAgICB2eTogTWF0aC5zaW4oYW5nbGUpICogc3BlZWQgLSAxOCxcbiAgICAgICAgc2l6ZTogMyArIE1hdGguZmxvb3IoTWF0aC5yYW5kb20oKSAqIDQpLFxuICAgICAgICBjb2xvcjogU1BBUktMRV9DT0xPUlNbaSAlIFNQQVJLTEVfQ09MT1JTLmxlbmd0aF0sXG4gICAgICAgIGxpZmU6IDAsXG4gICAgICAgIG1heExpZmU6IDAuNTUgKyBNYXRoLnJhbmRvbSgpICogMC40NSxcbiAgICAgIH0pO1xuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgdXBkYXRlRnJhbWVJbmRleCgpOiB2b2lkIHtcbiAgICBpZiAodGhpcy5zdGF0ZSA9PT0gJ2NlbGVicmF0ZScpIHtcbiAgICAgIGNvbnN0IGlkeCA9IE1hdGguZmxvb3IodGhpcy5zdGF0ZVRpbWUgKiA3LjUpICUgQ0VMRUJSQVRFX1NFUS5sZW5ndGg7XG4gICAgICB0aGlzLmN1cnJlbnRGcmFtZSA9IDQgKyBDRUxFQlJBVEVfU0VRW2lkeF07XG4gICAgfSBlbHNlIGlmICh0aGlzLnN0YXRlID09PSAnd2luY2UnKSB7XG4gICAgICAvLyBQbGF5IGdhc3AgLT4gd2luY2UgLT4gZmFjZXBhbG0gLT4gc2x1bXBlZCwgdGhlbiBhbHRlcm5hdGUgZmFjZXBhbG0vc2x1bXBlZFxuICAgICAgY29uc3Qgc3RlcCA9IE1hdGguZmxvb3IodGhpcy5zdGF0ZVRpbWUgKiA1LjIpO1xuICAgICAgY29uc3QgY29sID0gc3RlcCA8IFdJTkNFX1NFUS5sZW5ndGggPyBXSU5DRV9TRVFbc3RlcF0gOiBXSU5DRV9TRVFbNCArIChzdGVwICUgNCldO1xuICAgICAgdGhpcy5jdXJyZW50RnJhbWUgPSA4ICsgY29sO1xuICAgIH0gZWxzZSB7XG4gICAgICBjb25zdCBpZHggPSBNYXRoLmZsb29yKHRoaXMuc3RhdGVUaW1lICogNS4wKSAlIElETEVfU0VRLmxlbmd0aDtcbiAgICAgIHRoaXMuY3VycmVudEZyYW1lID0gSURMRV9TRVFbaWR4XTtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgc3RlcChkdDogbnVtYmVyKTogdm9pZCB7XG4gICAgY29uc3QgY2xhbXBlZCA9IE1hdGgubWluKDAuMSwgTWF0aC5tYXgoMCwgZHQpKTtcbiAgICB0aGlzLnRvdGFsVGltZSArPSBjbGFtcGVkO1xuICAgIHRoaXMuc3RhdGVUaW1lICs9IGNsYW1wZWQ7XG4gICAgaWYgKHRoaXMuaW1wYWN0UHVsc2UgPiAwKSB7XG4gICAgICB0aGlzLmltcGFjdFB1bHNlID0gTWF0aC5tYXgoMCwgdGhpcy5pbXBhY3RQdWxzZSAtIGNsYW1wZWQgKiAzLjApO1xuICAgIH1cblxuICAgIHRoaXMudXBkYXRlRnJhbWVJbmRleCgpO1xuXG4gICAgaWYgKHRoaXMuc3RhdGUgPT09ICdjZWxlYnJhdGUnKSB7XG4gICAgICB0aGlzLnNwYXJrbGVTcGF3bkFjY3VtICs9IGNsYW1wZWQ7XG4gICAgICBpZiAodGhpcy5zcGFya2xlU3Bhd25BY2N1bSA+PSAwLjIyKSB7XG4gICAgICAgIHRoaXMuc3BhcmtsZVNwYXduQWNjdW0gPSAwO1xuICAgICAgICB0aGlzLnNwYXduU3BhcmtsZUJ1cnN0KDMpO1xuICAgICAgfVxuICAgIH1cblxuICAgIGZvciAobGV0IGkgPSB0aGlzLnNwYXJrbGVzLmxlbmd0aCAtIDE7IGkgPj0gMDsgaS0tKSB7XG4gICAgICBjb25zdCBzID0gdGhpcy5zcGFya2xlc1tpXTtcbiAgICAgIHMubGlmZSArPSBjbGFtcGVkO1xuICAgICAgaWYgKHMubGlmZSA+PSBzLm1heExpZmUpIHtcbiAgICAgICAgdGhpcy5zcGFya2xlcy5zcGxpY2UoaSwgMSk7XG4gICAgICAgIGNvbnRpbnVlO1xuICAgICAgfVxuICAgICAgcy54ICs9IHMudnggKiBjbGFtcGVkO1xuICAgICAgcy55ICs9IHMudnkgKiBjbGFtcGVkO1xuICAgICAgcy52eSArPSAzMiAqIGNsYW1wZWQ7XG4gICAgfVxuXG4gICAgdGhpcy5yZW5kZXIoKTtcbiAgfVxuXG4gIHB1YmxpYyByZW5kZXIoKTogdm9pZCB7XG4gICAgaWYgKCF0aGlzLmNhbnZhcyB8fCAhdGhpcy5jdHgpIHJldHVybjtcbiAgICBjb25zdCBjdHggPSB0aGlzLmN0eDtcbiAgICBjb25zdCB3ID0gdGhpcy5jYW52YXMud2lkdGg7XG4gICAgY29uc3QgaCA9IHRoaXMuY2FudmFzLmhlaWdodDtcblxuICAgIGN0eC5jbGVhclJlY3QoMCwgMCwgdywgaCk7XG5cbiAgICAvLyAxLiBSZXRybyA5MHMgVFYgZ2FtZSBzaG93IHN0dWRpbyBiYWNrZHJvcCBpbnNpZGUgdGhlIFBpUCBtb25pdG9yXG4gICAgY29uc3QgYmdHcmFkID0gY3R4LmNyZWF0ZUxpbmVhckdyYWRpZW50KDAsIDAsIDAsIGgpO1xuICAgIGlmICh0aGlzLnN0YXRlID09PSAnY2VsZWJyYXRlJykge1xuICAgICAgYmdHcmFkLmFkZENvbG9yU3RvcCgwLCAnIzJjMTA1ZScpO1xuICAgICAgYmdHcmFkLmFkZENvbG9yU3RvcCgwLjY1LCAnIzE5MGI0MicpO1xuICAgICAgYmdHcmFkLmFkZENvbG9yU3RvcCgxLCAnIzFiM2ExMicpO1xuICAgIH0gZWxzZSBpZiAodGhpcy5zdGF0ZSA9PT0gJ3dpbmNlJykge1xuICAgICAgYmdHcmFkLmFkZENvbG9yU3RvcCgwLCAnIzM2MGMyZScpO1xuICAgICAgYmdHcmFkLmFkZENvbG9yU3RvcCgwLjcsICcjMWEwNzI0Jyk7XG4gICAgICBiZ0dyYWQuYWRkQ29sb3JTdG9wKDEsICcjMTIwNDFhJyk7XG4gICAgfSBlbHNlIHtcbiAgICAgIGJnR3JhZC5hZGRDb2xvclN0b3AoMCwgJyMyNjEwNTQnKTtcbiAgICAgIGJnR3JhZC5hZGRDb2xvclN0b3AoMC42NSwgJyMxNDA4MzMnKTtcbiAgICAgIGJnR3JhZC5hZGRDb2xvclN0b3AoMSwgJyMwYjA1MjAnKTtcbiAgICB9XG4gICAgY3R4LmZpbGxTdHlsZSA9IGJnR3JhZDtcbiAgICBjdHguZmlsbFJlY3QoMCwgMCwgdywgaCk7XG5cbiAgICAvLyBTdWJ0bGUgc3R1ZGlvIHNwb3RsaWdodCByYXlzXG4gICAgY3R4LnNhdmUoKTtcbiAgICBjdHgudHJhbnNsYXRlKHcgKiAwLjUsIGggKiAwLjkyKTtcbiAgICBjb25zdCByYXlDb2xvciA9XG4gICAgICB0aGlzLnN0YXRlID09PSAnY2VsZWJyYXRlJ1xuICAgICAgICA/ICdyZ2JhKDE4NCwgMjU1LCAwLCAwLjE0KSdcbiAgICAgICAgOiB0aGlzLnN0YXRlID09PSAnd2luY2UnXG4gICAgICAgICAgPyAncmdiYSgyNTUsIDQyLCAxMzMsIDAuMTIpJ1xuICAgICAgICAgIDogJ3JnYmEoMCwgMjQwLCAyNTUsIDAuMTEpJztcbiAgICBjdHguZmlsbFN0eWxlID0gcmF5Q29sb3I7XG4gICAgY29uc3Qgc3dlZXAgPSBNYXRoLnNpbih0aGlzLnRvdGFsVGltZSAqIDEuNCkgKiAwLjE0O1xuICAgIGZvciAobGV0IGkgPSAtMjsgaSA8PSAyOyBpKyspIHtcbiAgICAgIGN0eC5zYXZlKCk7XG4gICAgICBjdHgucm90YXRlKGkgKiAwLjM0ICsgc3dlZXApO1xuICAgICAgY3R4LmJlZ2luUGF0aCgpO1xuICAgICAgY3R4Lm1vdmVUbygwLCAwKTtcbiAgICAgIGN0eC5saW5lVG8oLTE0LCAtaCAqIDEuMzUpO1xuICAgICAgY3R4LmxpbmVUbygxNCwgLWggKiAxLjM1KTtcbiAgICAgIGN0eC5jbG9zZVBhdGgoKTtcbiAgICAgIGN0eC5maWxsKCk7XG4gICAgICBjdHgucmVzdG9yZSgpO1xuICAgIH1cbiAgICBjdHgucmVzdG9yZSgpO1xuXG4gICAgLy8gU3VidGxlIGhvcml6b250YWwgcGVyc3BlY3RpdmUgc3R1ZGlvIGdyaWQgbGluZXMgYXQgYm90dG9tXG4gICAgY3R4LnN0cm9rZVN0eWxlID1cbiAgICAgIHRoaXMuc3RhdGUgPT09ICdjZWxlYnJhdGUnXG4gICAgICAgID8gJ3JnYmEoMTg0LCAyNTUsIDAsIDAuMjUpJ1xuICAgICAgICA6IHRoaXMuc3RhdGUgPT09ICd3aW5jZSdcbiAgICAgICAgICA/ICdyZ2JhKDI1NSwgNDIsIDEzMywgMC4yMiknXG4gICAgICAgICAgOiAncmdiYSgwLCAyNDAsIDI1NSwgMC4yKSc7XG4gICAgY3R4LmxpbmVXaWR0aCA9IDE7XG4gICAgZm9yIChsZXQgeSA9IE1hdGguZmxvb3IoaCAqIDAuNzIpOyB5IDwgaDsgeSArPSAxMCkge1xuICAgICAgY3R4LmJlZ2luUGF0aCgpO1xuICAgICAgY3R4Lm1vdmVUbygwLCB5ICsgMC41KTtcbiAgICAgIGN0eC5saW5lVG8odywgeSArIDAuNSk7XG4gICAgICBjdHguc3Ryb2tlKCk7XG4gICAgfVxuXG4gICAgLy8gMi4gRHJhdyBwaXhlbC1hcnQgaG9zdCBzcHJpdGUgZnJhbWVcbiAgICBpZiAodGhpcy5pbWdSZWFkeSkge1xuICAgICAgY29uc3Qgcm93ID0gTWF0aC5mbG9vcih0aGlzLmN1cnJlbnRGcmFtZSAvIDQpO1xuICAgICAgY29uc3QgY29sID0gdGhpcy5jdXJyZW50RnJhbWUgJSA0O1xuICAgICAgY29uc3Qgc3ggPSBjb2wgKiBDRUxMX1NJWkUgKyBDUk9QX1g7XG4gICAgICBjb25zdCBzeSA9IHJvdyAqIENFTExfU0laRSArIENST1BfWTtcblxuICAgICAgbGV0IG9mZnNldFggPSAwO1xuICAgICAgbGV0IG9mZnNldFkgPSAwO1xuICAgICAgaWYgKHRoaXMuc3RhdGUgPT09ICdjZWxlYnJhdGUnKSB7XG4gICAgICAgIG9mZnNldFkgPSAtTWF0aC5hYnMoTWF0aC5zaW4odGhpcy5zdGF0ZVRpbWUgKiAxMSkpICogNSAtIE1hdGguc2luKHRoaXMuaW1wYWN0UHVsc2UgKiBNYXRoLlBJKSAqIDc7XG4gICAgICB9IGVsc2UgaWYgKHRoaXMuc3RhdGUgPT09ICd3aW5jZScpIHtcbiAgICAgICAgb2Zmc2V0WCA9IHRoaXMuaW1wYWN0UHVsc2UgPiAwID8gTWF0aC5zaW4odGhpcy50b3RhbFRpbWUgKiA2MCkgKiA0ICogdGhpcy5pbXBhY3RQdWxzZSA6IDA7XG4gICAgICAgIG9mZnNldFkgPSAzICsgTWF0aC5zaW4odGhpcy5zdGF0ZVRpbWUgKiAzLjIpICogMS4yO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgb2Zmc2V0WSA9IE1hdGguc2luKHRoaXMudG90YWxUaW1lICogNC4yKSAqIDEuNTtcbiAgICAgIH1cblxuICAgICAgLy8gRHJhdyB3YWlzdC11cCBwb3J0cmFpdCBhbmNob3JlZCBjbGVhbmx5IHRvIHRoZSBib3R0b20gZWRnZSBvZiB0aGUgUGlQIHNjcmVlblxuICAgICAgY29uc3QgZHJhd1NpemUgPSBNYXRoLnJvdW5kKE1hdGgubWluKHcsIGgpICogMC45Nik7XG4gICAgICBjb25zdCBkeCA9IE1hdGgucm91bmQoKHcgLSBkcmF3U2l6ZSkgKiAwLjUgKyBvZmZzZXRYKTtcbiAgICAgIGNvbnN0IGR5ID0gTWF0aC5yb3VuZChoIC0gZHJhd1NpemUgKyAyICsgb2Zmc2V0WSk7XG5cbiAgICAgIGN0eC5zYXZlKCk7XG4gICAgICBjdHguaW1hZ2VTbW9vdGhpbmdFbmFibGVkID0gZmFsc2U7XG4gICAgICBjdHguZHJhd0ltYWdlKHRoaXMuaW1nLCBzeCwgc3ksIENST1BfU0laRSwgQ1JPUF9TSVpFLCBkeCwgZHksIGRyYXdTaXplLCBkcmF3U2l6ZSk7XG4gICAgICBjdHgucmVzdG9yZSgpO1xuICAgIH1cblxuICAgIC8vIDMuIFN0YXRlLXNwZWNpZmljIHBpeGVsIFZGWCBvdmVybGF5c1xuICAgIGlmICh0aGlzLnN0YXRlID09PSAnY2VsZWJyYXRlJyB8fCB0aGlzLnNwYXJrbGVzLmxlbmd0aCA+IDApIHtcbiAgICAgIGZvciAoY29uc3QgcyBvZiB0aGlzLnNwYXJrbGVzKSB7XG4gICAgICAgIGNvbnN0IGFscGhhID0gTWF0aC5tYXgoMCwgMSAtIHMubGlmZSAvIHMubWF4TGlmZSk7XG4gICAgICAgIGN0eC5zYXZlKCk7XG4gICAgICAgIGN0eC5nbG9iYWxBbHBoYSA9IGFscGhhO1xuICAgICAgICBjdHguZmlsbFN0eWxlID0gcy5jb2xvcjtcbiAgICAgICAgY29uc3QgcHggPSBNYXRoLnJvdW5kKHMueCk7XG4gICAgICAgIGNvbnN0IHB5ID0gTWF0aC5yb3VuZChzLnkpO1xuICAgICAgICBjb25zdCByID0gcy5zaXplO1xuICAgICAgICAvLyA0LXBvaW50IHBpeGVsIHN0YXJcbiAgICAgICAgY3R4LmZpbGxSZWN0KHB4IC0gciwgcHkgLSAxLCByICogMiArIDEsIDIpO1xuICAgICAgICBjdHguZmlsbFJlY3QocHggLSAxLCBweSAtIHIsIDIsIHIgKiAyICsgMSk7XG4gICAgICAgIGN0eC5maWxsU3R5bGUgPSAnI2ZmZmZmZic7XG4gICAgICAgIGN0eC5maWxsUmVjdChweCAtIDEsIHB5IC0gMSwgMiwgMik7XG4gICAgICAgIGN0eC5yZXN0b3JlKCk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgaWYgKHRoaXMuc3RhdGUgPT09ICd3aW5jZScpIHtcbiAgICAgIC8vIEFuaW1hdGVkIHBpeGVsIHN3ZWF0IGRyb3AgbmVhciB0aGUgaG9zdCdzIHRlbXBsZVxuICAgICAgY29uc3QgZHJvcEN5Y2xlID0gKHRoaXMuc3RhdGVUaW1lICogMS40KSAlIDE7XG4gICAgICBjb25zdCBkcm9wWCA9IE1hdGgucm91bmQodyAqIDAuNzIpO1xuICAgICAgY29uc3QgZHJvcFkgPSBNYXRoLnJvdW5kKGggKiAwLjIyICsgZHJvcEN5Y2xlICogMTgpO1xuICAgICAgY29uc3QgZHJvcEFscGhhID0gZHJvcEN5Y2xlIDwgMC44ID8gMC45NSA6ICgxIC0gZHJvcEN5Y2xlKSAqIDQuNTtcbiAgICAgIGN0eC5zYXZlKCk7XG4gICAgICBjdHguZ2xvYmFsQWxwaGEgPSBNYXRoLm1heCgwLCBkcm9wQWxwaGEpO1xuICAgICAgY3R4LmZpbGxTdHlsZSA9ICcjMDBmMGZmJztcbiAgICAgIGN0eC5maWxsUmVjdChkcm9wWCArIDIsIGRyb3BZLCAyLCAyKTtcbiAgICAgIGN0eC5maWxsUmVjdChkcm9wWCArIDEsIGRyb3BZICsgMiwgNCwgMyk7XG4gICAgICBjdHguZmlsbFJlY3QoZHJvcFgsIGRyb3BZICsgNSwgNiwgNCk7XG4gICAgICBjdHguZmlsbFJlY3QoZHJvcFggKyAxLCBkcm9wWSArIDksIDQsIDIpO1xuICAgICAgY3R4LmZpbGxTdHlsZSA9ICcjZmZmZmZmJztcbiAgICAgIGN0eC5maWxsUmVjdChkcm9wWCArIDEsIGRyb3BZICsgNSwgMiwgMik7XG4gICAgICBjdHgucmVzdG9yZSgpO1xuXG4gICAgICAvLyBCcmllZiBDUlQgc3RhdGljIHRlYXIgbGluZSBvbiBpbml0aWFsIGltcGFjdFxuICAgICAgaWYgKHRoaXMuaW1wYWN0UHVsc2UgPiAwLjE1KSB7XG4gICAgICAgIGN0eC5zYXZlKCk7XG4gICAgICAgIGN0eC5nbG9iYWxBbHBoYSA9IHRoaXMuaW1wYWN0UHVsc2UgKiAwLjM1O1xuICAgICAgICBjdHguZmlsbFN0eWxlID0gJyNmZjJhODUnO1xuICAgICAgICBjb25zdCB0ZWFyWSA9IE1hdGguZmxvb3IoKE1hdGguc2luKHRoaXMudG90YWxUaW1lICogNDUpICogMC41ICsgMC41KSAqIGgpO1xuICAgICAgICBjdHguZmlsbFJlY3QoMCwgdGVhclksIHcsIDQpO1xuICAgICAgICBjdHguZmlsbFN0eWxlID0gJyMwMGYwZmYnO1xuICAgICAgICBjdHguZmlsbFJlY3QoMCwgKHRlYXJZICsgMjQpICUgaCwgdywgMik7XG4gICAgICAgIGN0eC5yZXN0b3JlKCk7XG4gICAgICB9XG4gICAgfVxuICB9XG59XG4iLCAiaW1wb3J0IHR5cGUgeyBUcml2aWFRdWVzdGlvbiB9IGZyb20gJy4uL3R5cGVzJztcblxudHlwZSBDb21wYWN0USA9IFtcbiAgaWQ6IHN0cmluZyxcbiAgY2F0ZWdvcnk6ICc5MHMgTU9WSUVTJyB8ICc5MHMgQUNUT1JTJyxcbiAgcHJvbXB0OiBzdHJpbmcsXG4gIG9wdGlvbnM6IFtzdHJpbmcsIHN0cmluZywgc3RyaW5nLCBzdHJpbmddLFxuICBmYWN0OiBzdHJpbmcsXG5dO1xuXG5mdW5jdGlvbiBidWlsZFBhY2soaXRlbXM6IENvbXBhY3RRW10pOiBUcml2aWFRdWVzdGlvbltdIHtcbiAgcmV0dXJuIGl0ZW1zLm1hcCgoW2lkLCBjYXRlZ29yeSwgcHJvbXB0LCBvcHRpb25zLCBmYWN0XSkgPT4gKHtcbiAgICBpZCxcbiAgICBjYXRlZ29yeSxcbiAgICBwcm9tcHQsXG4gICAgb3B0aW9ucyxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdCxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9KSk7XG59XG5cbmV4cG9ydCBjb25zdCBNT1ZJRVNfQU5EX0FDVE9SU19QQUNLOiBUcml2aWFRdWVzdGlvbltdID0gYnVpbGRQYWNrKFtcbiAgLy8gPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PVxuICAvLyA5MHMgTU9WSUVTICgzNiBuZXcgcXVlc3Rpb25zKVxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIFtcbiAgICAnbW92aWVfbGlvbl9raW5nJyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ1doaWNoIDE5OTQgYW5pbWF0ZWQgRGlzbmV5IGJsb2NrYnVzdGVyIGZlYXR1cmVzIFNpbWJhLCBNdWZhc2EsIGFuZCB0aGUgc29uZyBcIkNpcmNsZSBvZiBMaWZlXCI/JyxcbiAgICBbJ1RoZSBMaW9uIEtpbmcnLCAnQWxhZGRpbicsICdUYXJ6YW4nLCAnTXVsYW4nXSxcbiAgICAnVGhlIExpb24gS2luZyAoMTk5NCkgYmVjYW1lIHRoZSBoaWdoZXN0LWdyb3NzaW5nIGhhbmQtZHJhd24gYW5pbWF0ZWQgZmlsbSBvZiBhbGwgdGltZS4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX3NhdmluZ19wcml2YXRlX3J5YW4nLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnV2hpY2ggMTk5OCBTdGV2ZW4gU3BpZWxiZXJnIFdvcmxkIFdhciBJSSBlcGljIG9wZW5zIHdpdGggYW4gdW5mb3JnZXR0YWJsZSBELURheSBsYW5kaW5nIG9uIE9tYWhhIEJlYWNoPycsXG4gICAgWydTYXZpbmcgUHJpdmF0ZSBSeWFuJywgJ1RoZSBUaGluIFJlZCBMaW5lJywgJ0JyYXZlaGVhcnQnLCAnU2NoaW5kbGVyXFwncyBMaXN0J10sXG4gICAgJ1NhdmluZyBQcml2YXRlIFJ5YW4gd29uIGZpdmUgT3NjYXJzLCBpbmNsdWRpbmcgQmVzdCBEaXJlY3RvciBmb3IgU3RldmVuIFNwaWVsYmVyZy4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX3NpeHRoX3NlbnNlJyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ1doaWNoIDE5OTkgTS4gTmlnaHQgU2h5YW1hbGFuIHRocmlsbGVyIG1hZGUgXCJJIHNlZSBkZWFkIHBlb3BsZVwiIG9uZSBvZiBjaW5lbWFcXCdzIG1vc3QgZmFtb3VzIGxpbmVzPycsXG4gICAgWydUaGUgU2l4dGggU2Vuc2UnLCAnVGhlIEJsYWlyIFdpdGNoIFByb2plY3QnLCAnU3RpciBvZiBFY2hvZXMnLCAnU2xlZXB5IEhvbGxvdyddLFxuICAgICdUaGUgU2l4dGggU2Vuc2UgZWFybmVkIHNpeCBBY2FkZW15IEF3YXJkIG5vbWluYXRpb25zLCBpbmNsdWRpbmcgQmVzdCBQaWN0dXJlLicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfaW5kZXBlbmRlbmNlX2RheScsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiB0aGUgMTk5NiBzY2ktZmkgc21hc2ggXCJJbmRlcGVuZGVuY2UgRGF5XCIsIHdoYXQgZGF0ZSBkbyBtYXNzaXZlIGFsaWVuIHNwYWNlY3JhZnQgYXJyaXZlIG92ZXIgRWFydGhcXCdzIG1ham9yIGNpdGllcz8nLFxuICAgIFsnSnVseSAyJywgJ0p1bHkgNCcsICdKdW5lIDMwJywgJ0p1bHkgMSddLFxuICAgICdUaGUgYWxpZW4gaW52YXNpb24gYmVnaW5zIG9uIEp1bHkgMiwgYnVpbGRpbmcgdXAgdG8gaHVtYW5pdHlcXCdzIGNvdW50ZXJhdHRhY2sgb24gSnVseSA0LicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfbWVuX2luX2JsYWNrJyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ0luIDE5OTdcXCdzIFwiTWVuIGluIEJsYWNrXCIsIHdoYXQgaGFuZGhlbGQgZmxhc2h5IGRldmljZSBlcmFzZXMgd2l0bmVzc2VzXFwnIG1lbW9yaWVzIG9mIGFsaWVuIGVuY291bnRlcnM/JyxcbiAgICBbJ0EgTmV1cmFseXplcicsICdBIE1lbW9yeSBQaGFzZXInLCAnQSBDaHJvbm8gRmxhc2gnLCAnQW4gT21uaS1XaXBlciddLFxuICAgICdBZ2VudHMgSyBhbmQgSiBhbHdheXMgcHV0IG9uIGRhcmsgc3VuZ2xhc3NlcyBiZWZvcmUgZmxhc2hpbmcgdGhlIE5ldXJhbHl6ZXIuJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV90ZXJtaW5hdG9yXzInLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnSW4gMTk5MVxcJ3MgXCJUZXJtaW5hdG9yIDI6IEp1ZGdtZW50IERheVwiLCB3aGF0IHNoYXBlLXNoaWZ0aW5nIGxpcXVpZC1tZXRhbCBhc3Nhc3NpbiBwdXJzdWVzIEpvaG4gQ29ubm9yPycsXG4gICAgWydUaGUgVC0xMDAwJywgJ1RoZSBULTgwMCcsICdUaGUgVFgtOTAwJywgJ1RoZSBDeWJlcmR5bmUgWCddLFxuICAgICdSb2JlcnQgUGF0cmlja1xcJ3MgbGlxdWlkLW1ldGFsIFQtMTAwMCB3YXMgYSBsYW5kbWFyayBsZWFwIGZvciBDR0kgdmlzdWFsIGVmZmVjdHMgaW4gMTk5MS4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX3NjcmVhbScsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdXZXMgQ3JhdmVuXFwncyAxOTk2IG1ldGEtc2xhc2hlciBcIlNjcmVhbVwiIHJldml2ZWQgdGVlbiBob3Jyb3Igd2l0aCBhIGtpbGxlciB3ZWFyaW5nIHdoYXQgaWNvbmljIGRpc2d1aXNlPycsXG4gICAgWydHaG9zdGZhY2UgbWFzaycsICdIb2NrZXkgZ29hbGllIG1hc2snLCAnUG9yY2VsYWluIGNsb3duIG1hc2snLCAnU2lsdmVyIHNrdWxsIG1hc2snXSxcbiAgICAnV3JpdHRlbiBieSBLZXZpbiBXaWxsaWFtc29uLCBTY3JlYW0gc3Bhd25lZCBhIGh1Z2Ugd2F2ZSBvZiBsYXRlLTkwcyBzbGFzaGVyIGZpbG1zLicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfZ3JvdW5kaG9nX2RheScsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiAxOTkzXFwncyBcIkdyb3VuZGhvZyBEYXlcIiwgd2VhdGhlcm1hbiBQaGlsIENvbm5vcnMgaXMgdHJhcHBlZCByZWxpdmluZyBGZWJydWFyeSAyIGluIHdoaWNoIFBlbm5zeWx2YW5pYSB0b3duPycsXG4gICAgWydQdW54c3V0YXduZXknLCAnU2NyYW50b24nLCAnR2V0dHlzYnVyZycsICdIZXJzaGV5J10sXG4gICAgJ0JpbGwgTXVycmF5XFwncyBQaGlsIENvbm5vcnMgd2FrZXMgdXAgdG8gU29ubnkgJiBDaGVyXFwncyBcIkkgR290IFlvdSBCYWJlXCIgbW9ybmluZyBhZnRlciBtb3JuaW5nLicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfdHJ1bWFuX3Nob3cnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnV2hpY2ggMTk5OCBzYXRpcmUgc3RhcnMgSmltIENhcnJleSBhcyBhIG1hbiB3aG8gc2xvd2x5IHJlYWxpemVzIGhpcyBlbnRpcmUgbGlmZSBpcyBhIDI0LzcgdGVsZXZpc2lvbiBicm9hZGNhc3Q/JyxcbiAgICBbJ1RoZSBUcnVtYW4gU2hvdycsICdFRHR2JywgJ1BsZWFzYW50dmlsbGUnLCAnQmVpbmcgSm9obiBNYWxrb3ZpY2gnXSxcbiAgICAnRGlyZWN0ZWQgYnkgUGV0ZXIgV2VpciwgVGhlIFRydW1hbiBTaG93IGVhcm5lZCB0aHJlZSBBY2FkZW15IEF3YXJkIG5vbWluYXRpb25zLicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfZmlnaHRfY2x1YicsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdXaGljaCAxOTk5IERhdmlkIEZpbmNoZXIgY3VsdCBjbGFzc2ljIG9wZW5zIHdpdGggdGhlIGZhbW91cyBydWxlOiBcIllvdSBkbyBub3QgdGFsayBhYm91dC4uLlwiPycsXG4gICAgWydGaWdodCBDbHViJywgJ1RoZSBHYW1lJywgJ1NlN2VuJywgJ0FtZXJpY2FuIEJlYXV0eSddLFxuICAgICdCYXNlZCBvbiBDaHVjayBQYWxhaG5pdWtcXCdzIG5vdmVsLCBGaWdodCBDbHViIGJlY2FtZSBhIG1hc3NpdmUgRFZEIGN1bHQgcGhlbm9tZW5vbi4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX2JpZ19sZWJvd3NraScsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiB0aGUgQ29lbiBicm90aGVyc1xcJyAxOTk4IGNvbWVkeSBcIlRoZSBCaWcgTGVib3dza2lcIiwgd2hhdCBpdGVtIFwicmVhbGx5IHRpZWQgdGhlIHJvb20gdG9nZXRoZXJcIiBmb3IgVGhlIER1ZGU/JyxcbiAgICBbJ0hpcyBydWcnLCAnSGlzIGJvd2xpbmcgYmFsbCcsICdIaXMgbmVvbiBsYW1wJywgJ0hpcyBsZWF0aGVyIHJlY2xpbmVyJ10sXG4gICAgJ0plZmYgQnJpZGdlcyBwbGF5ZWQgSmVmZnJleSBcIlRoZSBEdWRlXCIgTGVib3dza2kgaW4gb25lIG9mIHRoZSAxOTkwc1xcJyBtb3N0IHF1b3RhYmxlIGNvbWVkaWVzLicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfYnJhdmVoZWFydCcsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdXaGljaCAxOTk1IGhpc3RvcmljYWwgZXBpYyBkaXJlY3RlZCBieSBhbmQgc3RhcnJpbmcgTWVsIEdpYnNvbiBkZXBpY3RzIFNjb3R0aXNoIHdhcnJpb3IgV2lsbGlhbSBXYWxsYWNlPycsXG4gICAgWydCcmF2ZWhlYXJ0JywgJ1JvYiBSb3knLCAnR2xhZGlhdG9yJywgJ1RoZSBQYXRyaW90J10sXG4gICAgJ0JyYXZlaGVhcnQgd29uIGZpdmUgQWNhZGVteSBBd2FyZHMsIGluY2x1ZGluZyBCZXN0IFBpY3R1cmUgYW5kIEJlc3QgRGlyZWN0b3IuJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9zY2hpbmRsZXJzX2xpc3QnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnU2hvdCBwcmltYXJpbHkgaW4gYmxhY2sgYW5kIHdoaXRlLCB3aGljaCAxOTkzIFN0ZXZlbiBTcGllbGJlcmcgZHJhbWEgd29uIHNldmVuIE9zY2FycyBpbmNsdWRpbmcgQmVzdCBQaWN0dXJlPycsXG4gICAgWydTY2hpbmRsZXJcXCdzIExpc3QnLCAnQW1pc3RhZCcsICdUaGUgRW5nbGlzaCBQYXRpZW50JywgJ0Fwb2xsbyAxMyddLFxuICAgICdTY2hpbmRsZXJcXCdzIExpc3Qgd2FzIGFsc28gc2VsZWN0ZWQgZm9yIHByZXNlcnZhdGlvbiBpbiB0aGUgVVMgTmF0aW9uYWwgRmlsbSBSZWdpc3RyeS4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX2Fwb2xsb18xMycsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdXaGljaCAxOTk1IFJvbiBIb3dhcmQgc3BhY2UgZHJhbWEgcG9wdWxhcml6ZWQgdGhlIG1pc3F1b3RlZCBsaW5lIFwiSG91c3Rvbiwgd2UgaGF2ZSBhIHByb2JsZW1cIj8nLFxuICAgIFsnQXBvbGxvIDEzJywgJ0NvbnRhY3QnLCAnQXJtYWdlZGRvbicsICdEZWVwIEltcGFjdCddLFxuICAgICdUaGUgcmVhbC1saWZlIDE5NzAgY3JldyBhY3R1YWxseSBzYWlkIFwiSG91c3Rvbiwgd2VcXCd2ZSBoYWQgYSBwcm9ibGVtLFwiIHR3ZWFrZWQgc2xpZ2h0bHkgZm9yIGRyYW1hdGljIHRlbnNpb24uJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV90d2lzdGVyJyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ0luIDE5OTZcXCdzIHN0b3JtLWNoYXNpbmcgaGl0IFwiVHdpc3RlclwiLCB3aGF0IGlzIHRoZSBuaWNrbmFtZSBvZiB0aGUgd2VhdGhlci1zZW5zb3IgcGFjayBKbyBhbmQgQmlsbCB0cnkgdG8gbGF1bmNoIGludG8gYSB0b3JuYWRvPycsXG4gICAgWydEb3JvdGh5JywgJ1RvdG8nLCAnQ3ljbG9uZScsICdWb3J0ZXgnXSxcbiAgICAnTmFtZWQgYWZ0ZXIgVGhlIFdpemFyZCBvZiBPeiwgRG9yb3RoeSByZWxlYXNlZCBodW5kcmVkcyBvZiB0aW55IGZseWluZyBzZW5zb3IgcG9kcyBpbnRvIGEgZnVubmVsIGNsb3VkLicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfYXJtYWdlZGRvbicsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiAxOTk4XFwncyBcIkFybWFnZWRkb25cIiwgTkFTQSByZWNydWl0cyBhIGNyZXcgb2Ygd2hhdCBibHVlLWNvbGxhciBzcGVjaWFsaXN0cyB0byBkcmlsbCBpbnRvIGEgZ2lhbnQgYXN0ZXJvaWQ/JyxcbiAgICBbJ0RlZXAtY29yZSBvaWwgZHJpbGxlcnMnLCAnQ29hbCBtaW5lcnMnLCAnU3VibWFyaW5lIHdlbGRlcnMnLCAnRGVtb2xpdGlvbiBkaXZlcnMnXSxcbiAgICAnQnJ1Y2UgV2lsbGlzIGxlZCB0aGUgcm91Z2huZWNrIGNyZXcgaW4gMTk5OFxcJ3MgaGlnaGVzdC1ncm9zc2luZyBmaWxtIHdvcmxkd2lkZS4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX3NwYWNlX2phbScsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiAxOTk2XFwncyBcIlNwYWNlIEphbVwiLCBNaWNoYWVsIEpvcmRhbiB0ZWFtcyB1cCB3aXRoIGFuaW1hdGVkIGNoYXJhY3RlcnMgdG8gZGVmZWF0IHdoaWNoIGFsaWVuIGJhc2tldGJhbGwgc3F1YWQ/JyxcbiAgICBbJ1RoZSBNb25zdGFycycsICdUaGUgQXN0cm8tRHVua3MnLCAnVGhlIFR1bmUtQnJlYWtlcnMnLCAnVGhlIEdhbGFjdGl4J10sXG4gICAgJ1NwYWNlIEphbSBibGVuZGVkIGxpdmUgYWN0aW9uIGFuZCBhbmltYXRpb24gYW5kIGZlYXR1cmVkIHRoZSBoaXQgc291bmR0cmFjayBhbnRoZW0gXCJJIEJlbGlldmUgSSBDYW4gRmx5LlwiJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9tcnNfZG91YnRmaXJlJyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ0luIDE5OTNcXCdzIFwiTXJzLiBEb3VidGZpcmVcIiwgRGFuaWVsIEhpbGxhcmQgZGlzZ3Vpc2VzIGhpbXNlbGYgYXMgYW4gZWxkZXJseSBuYW5ueSBmcm9tIHdoaWNoIGNvdW50cnk/JyxcbiAgICBbJ1Njb3RsYW5kJywgJ0lyZWxhbmQnLCAnQXVzdHJhbGlhJywgJ0ZyYW5jZSddLFxuICAgICdNcnMuIERvdWJ0ZmlyZSB3b24gdGhlIEFjYWRlbXkgQXdhcmQgZm9yIEJlc3QgTWFrZXVwIGZvciBSb2JpbiBXaWxsaWFtc1xcJ3MgdHJhbnNmb3JtYXRpb24uJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9qdW1hbmppJyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ0luIHRoZSAxOTk1IGFkdmVudHVyZSBmaWxtIFwiSnVtYW5qaVwiLCByb2xsaW5nIHRoZSBkaWNlIG9mIGEgbXlzdGVyaW91cyB3b29kZW4gYm9hcmQgZ2FtZSB1bmxlYXNoZXMgaGF6YXJkcyBmcm9tIHdoZXJlPycsXG4gICAgWydBIHdpbGQganVuZ2xlJywgJ091dGVyIHNwYWNlJywgJ0FuY2llbnQgUm9tZScsICdUaGUgb2NlYW4gZmxvb3InXSxcbiAgICAnQmFzZWQgb24gQ2hyaXMgVmFuIEFsbHNidXJnXFwncyAxOTgxIHBpY3R1cmUgYm9vaywgSnVtYW5qaSBzdGFycmVkIFJvYmluIFdpbGxpYW1zIGFuZCBLaXJzdGVuIER1bnN0LicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfYmVhdXR5X2JlYXN0JyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ1doaWNoIDE5OTEgRGlzbmV5IGZhaXJ5IHRhbGUgYmVjYW1lIHRoZSBmaXJzdCBhbmltYXRlZCBmaWxtIGV2ZXIgbm9taW5hdGVkIGZvciB0aGUgQmVzdCBQaWN0dXJlIE9zY2FyPycsXG4gICAgWydCZWF1dHkgYW5kIHRoZSBCZWFzdCcsICdBbGFkZGluJywgJ1RoZSBMaXR0bGUgTWVybWFpZCcsICdQb2NhaG9udGFzJ10sXG4gICAgJ0JlYXV0eSBhbmQgdGhlIEJlYXN0IGFsc28gd29uIE9zY2FycyBmb3IgQmVzdCBPcmlnaW5hbCBTY29yZSBhbmQgQmVzdCBPcmlnaW5hbCBTb25nLicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfYWxhZGRpbicsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiAxOTkyXFwncyBcIkFsYWRkaW5cIiwgd2hhdCBpcyB0aGUgbmFtZSBvZiB0aGUgZmljdGlvbmFsIEFyYWJpYW4gY2l0eSB3aGVyZSBQcmluY2VzcyBKYXNtaW5lIGxpdmVzPycsXG4gICAgWydBZ3JhYmFoJywgJ1phbnppYmFyJywgJ1NhbWFya2FuZCcsICdYYW5hZHUnXSxcbiAgICAnQWxhZGRpbiB3YXMgdGhlIGhpZ2hlc3QtZ3Jvc3NpbmcgbW92aWUgb2YgMTk5MiB3b3JsZHdpZGUuJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9uaWdodG1hcmVfeG1hcycsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiAxOTkzXFwncyBzdG9wLW1vdGlvbiBjbGFzc2ljIFwiVGhlIE5pZ2h0bWFyZSBCZWZvcmUgQ2hyaXN0bWFzXCIsIHdobyBpcyB0aGUgUHVtcGtpbiBLaW5nIG9mIEhhbGxvd2VlbiBUb3duPycsXG4gICAgWydKYWNrIFNrZWxsaW5ndG9uJywgJ1ZpY3RvciBWYW4gRG9ydCcsICdPb2dpZSBCb29naWUnLCAnWmVybyBCb25lcyddLFxuICAgICdEaXJlY3RlZCBieSBIZW5yeSBTZWxpY2sgYW5kIHByb2R1Y2VkIGJ5IFRpbSBCdXJ0b24sIGl0IGZlYXR1cmVkIG11c2ljIGJ5IERhbm55IEVsZm1hbi4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX3NhbmRsb3QnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnSW4gdGhlIDE5OTMgYmFzZWJhbGwgY29taW5nLW9mLWFnZSBjbGFzc2ljIFwiVGhlIFNhbmRsb3RcIiwgd2hhdCBmYW1vdXMgc2x1Z2dlclxcJ3MgYXV0b2dyYXBoZWQgYmFsbCBnZXRzIGhpdCBvdmVyIHRoZSBmZW5jZT8nLFxuICAgIFsnQmFiZSBSdXRoJywgJ01pY2tleSBNYW50bGUnLCAnTG91IEdlaHJpZycsICdKYWNraWUgUm9iaW5zb24nXSxcbiAgICAnU21hbGxcXCdzIHN0ZXBkYWRcXCdzIHByaXplZCBCYWJlIFJ1dGggYmFsbCBsYW5kcyByaWdodCBpbiB0aGUgeWFyZCBndWFyZGVkIGJ5IFwiVGhlIEJlYXN0LlwiJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9taWdodHlfZHVja3MnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnV2hpY2ggMTk5MiBEaXNuZXkgc3BvcnRzIGNvbWVkeSBzdGFycyBFbWlsaW8gRXN0ZXZleiBhcyBsYXd5ZXIgR29yZG9uIEJvbWJheSBjb2FjaGluZyBhIHlvdXRoIGhvY2tleSB0ZWFtPycsXG4gICAgWydUaGUgTWlnaHR5IER1Y2tzJywgJ1Jvb2tpZSBvZiB0aGUgWWVhcicsICdMaXR0bGUgR2lhbnRzJywgJ0Nvb2wgUnVubmluZ3MnXSxcbiAgICAnVGhlIG1vdmllXFwncyBzdWNjZXNzIGV2ZW4gaW5zcGlyZWQgYSByZWFsIE5ITCBleHBhbnNpb24gZnJhbmNoaXNlIGluIEFuYWhlaW0gaW4gMTk5MyEnLFxuICBdLFxuICBbXG4gICAgJ21vdmllX2Nvb2xfcnVubmluZ3MnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnV2hpY2ggMTk5MyBEaXNuZXkgY29tZWR5IHdhcyBsb29zZWx5IGluc3BpcmVkIGJ5IHRoZSBkZWJ1dCBvZiBKYW1haWNhXFwncyBPbHltcGljIGJvYnNsZWQgdGVhbT8nLFxuICAgIFsnQ29vbCBSdW5uaW5ncycsICdNaXJhY2xlJywgJ0N1dHRpbmcgRWRnZScsICdIZWF2eXdlaWdodHMnXSxcbiAgICAnSm9obiBDYW5keSBzdGFycmVkIGFzIENvYWNoIElydiBCbGl0emVyIGluIG9uZSBvZiB0aGUgOTBzXFwnIG1vc3QgYmVsb3ZlZCBzcG9ydHMgY29tZWRpZXMuJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV93YXluZV93b3JsZCcsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiAxOTkyXFwncyBcIldheW5lXFwncyBXb3JsZFwiLCBXYXluZSBhbmQgR2FydGggZmFtb3VzbHkgaGVhZGJhbmcgaW4gYSBQYWNlciB0byB3aGljaCBRdWVlbiByb2NrIGFudGhlbT8nLFxuICAgIFsnQm9oZW1pYW4gUmhhcHNvZHknLCAnV2UgV2lsbCBSb2NrIFlvdScsICdBbm90aGVyIE9uZSBCaXRlcyB0aGUgRHVzdCcsICdVbmRlciBQcmVzc3VyZSddLFxuICAgICdUaGUgc2NlbmUgcm9ja2V0ZWQgXCJCb2hlbWlhbiBSaGFwc29keVwiIGJhY2sgdG8gIzIgb24gdGhlIEJpbGxib2FyZCBIb3QgMTAwIGluIDE5OTIhJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9hdXN0aW5fcG93ZXJzJyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ0luIDE5OTdcXCdzIFwiQXVzdGluIFBvd2VyczogSW50ZXJuYXRpb25hbCBNYW4gb2YgTXlzdGVyeVwiLCBob3cgbXVjaCByYW5zb20gZG9lcyBEci4gRXZpbCBpbml0aWFsbHkgZGVtYW5kIGJlZm9yZSByZWFsaXppbmcgaXRcXCdzIG91dGRhdGVkPycsXG4gICAgWydPbmUgbWlsbGlvbiBkb2xsYXJzJywgJ09uZSB0aG91c2FuZCBkb2xsYXJzJywgJ1RlbiBtaWxsaW9uIGRvbGxhcnMnLCAnRmlmdHkgbWlsbGlvbiBkb2xsYXJzJ10sXG4gICAgJ0Zyb3plbiBzaW5jZSAxOTY3LCBEci4gRXZpbCBkaWRuXFwndCBhY2NvdW50IGZvciAzMCB5ZWFycyBvZiBpbmZsYXRpb24gYW5kIHF1aWNrbHkgcGl2b3RzIHRvIFwiMTAwIGJpbGxpb24gZG9sbGFycy5cIicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfYmxhaXJfd2l0Y2gnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnV2hpY2ggMTk5OSBtaWNyby1idWRnZXQgZm91bmQtZm9vdGFnZSBob3Jyb3IgbW92aWUgZm9sbG93ZWQgdGhyZWUgZmlsbSBzdHVkZW50cyBoaWtpbmcgaW4gdGhlIE1hcnlsYW5kIHdvb2RzPycsXG4gICAgWydUaGUgQmxhaXIgV2l0Y2ggUHJvamVjdCcsICdQYXJhbm9ybWFsIEFjdGl2aXR5JywgJ0V2ZW50IEhvcml6b24nLCAnSSBLbm93IFdoYXQgWW91IERpZCBMYXN0IFN1bW1lciddLFxuICAgICdNYWRlIG9uIGEgdGlueSBidWRnZXQsIFRoZSBCbGFpciBXaXRjaCBQcm9qZWN0IGdyb3NzZWQgbmVhcmx5ICQyNTAgbWlsbGlvbiB3b3JsZHdpZGUuJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9zZTdlbicsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdJbiBEYXZpZCBGaW5jaGVyXFwncyAxOTk1IG5lby1ub2lyIHRocmlsbGVyIFwiU2U3ZW5cIiwgZGV0ZWN0aXZlcyBTb21lcnNldCBhbmQgTWlsbHMgaHVudCBhIGtpbGxlciB0aGVtZWQgYXJvdW5kIHdoYXQ/JyxcbiAgICBbJ1RoZSBzZXZlbiBkZWFkbHkgc2lucycsICdUaGUgc2V2ZW4gd29uZGVycycsICdTZXZlbiB0YXJvdCBjYXJkcycsICdTZXZlbiB6b2RpYWMgc2lnbnMnXSxcbiAgICAnTW9yZ2FuIEZyZWVtYW4gYW5kIEJyYWQgUGl0dCBzdGFycmVkIGluIHRoZSByYWluLXNvYWtlZCB0aHJpbGxlciB0aGF0IHNob2NrZWQgMTk5NSBhdWRpZW5jZXMuJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV91c3VhbF9zdXNwZWN0cycsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdXaGljaCAxOTk1IG5lby1ub2lyIG15c3RlcnkgY2VudGVycyBvbiB0aGUgbGVnZW5kYXJ5LCBzaGFkb3d5IGNyaW1lIGJvc3MgS2V5c2VyIFNvemU/JyxcbiAgICBbJ1RoZSBVc3VhbCBTdXNwZWN0cycsICdMLkEuIENvbmZpZGVudGlhbCcsICdDYXNpbm8nLCAnRG9ubmllIEJyYXNjbyddLFxuICAgICdDaHJpc3RvcGhlciBNY1F1YXJyaWUgd29uIHRoZSBCZXN0IE9yaWdpbmFsIFNjcmVlbnBsYXkgT3NjYXIgZm9yIGl0cyB0d2lzdC1wYWNrZWQgc2NyaXB0LicsXG4gIF0sXG4gIFtcbiAgICAnbW92aWVfZ29vZF93aWxsX2h1bnRpbmcnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnSW4gMTk5N1xcJ3MgXCJHb29kIFdpbGwgSHVudGluZ1wiLCBtYXRoIGdlbml1cyBXaWxsIEh1bnRpbmcgd29ya3MgYXMgYSBqYW5pdG9yIGF0IHdoaWNoIGZhbW91cyBCb3N0b24tYXJlYSB1bml2ZXJzaXR5PycsXG4gICAgWydNSVQnLCAnSGFydmFyZCcsICdCb3N0b24gQ29sbGVnZScsICdZYWxlJ10sXG4gICAgJ01hdHQgRGFtb24gYW5kIEJlbiBBZmZsZWNrIHdvbiB0aGUgQWNhZGVteSBBd2FyZCBmb3IgQmVzdCBPcmlnaW5hbCBTY3JlZW5wbGF5IGZvciB0aGUgZmlsbS4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllXzEwX3RoaW5ncycsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdXaGljaCAxOTk5IHRlZW4gcm9tLWNvbSBzdGFycmluZyBIZWF0aCBMZWRnZXIgYW5kIEp1bGlhIFN0aWxlcyBhZGFwdHMgU2hha2VzcGVhcmVcXCdzIFwiVGhlIFRhbWluZyBvZiB0aGUgU2hyZXdcIj8nLFxuICAgIFsnMTAgVGhpbmdzIEkgSGF0ZSBBYm91dCBZb3UnLCAnQ3J1ZWwgSW50ZW50aW9ucycsICdOZXZlciBCZWVuIEtpc3NlZCcsICdEcml2ZSBNZSBDcmF6eSddLFxuICAgICdIZWF0aCBMZWRnZXIgc2VyZW5hZGVkIEp1bGlhIFN0aWxlcyB3aXRoIFwiQ2FuXFwndCBUYWtlIE15IEV5ZXMgT2ZmIFlvdVwiIG9uIHRoZSBzdGFkaXVtIGJsZWFjaGVycy4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX2ZyaWRheScsXG4gICAgJzkwcyBNT1ZJRVMnLFxuICAgICdDby13cml0dGVuIGJ5IGFuZCBzdGFycmluZyBJY2UgQ3ViZSwgd2hpY2ggMTk5NSBjb21lZHkgdW5mb2xkcyBvdmVyIGEgc2luZ2xlIGRheSBvbiBhIFNvdXRoIENlbnRyYWwgTC5BLiBwb3JjaD8nLFxuICAgIFsnRnJpZGF5JywgJ0hvdXNlIFBhcnR5JywgJ0JveXogbiB0aGUgSG9vZCcsICdCYWQgQm95cyddLFxuICAgICdGcmlkYXkgbGF1bmNoZWQgQ2hyaXMgVHVja2VyXFwncyBicmVha291dCByb2xlIGFzIFNtb2tleSBhbmQgY29pbmVkIFwiQnllLCBGZWxpY2lhIVwiJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9vZmZpY2Vfc3BhY2UnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnSW4gTWlrZSBKdWRnZVxcJ3MgMTk5OSB3b3JrcGxhY2UgY29tZWR5IFwiT2ZmaWNlIFNwYWNlXCIsIHdoYXQgcmVkIGRlc2sgaXRlbSBpcyBNaWx0b24gb2JzZXNzaXZlbHkgcHJvdGVjdGl2ZSBvZj8nLFxuICAgIFsnSGlzIFN3aW5nbGluZSBzdGFwbGVyJywgJ0hpcyBjb2ZmZWUgbXVnJywgJ0hpcyBSb2xvZGV4JywgJ0hpcyBkZXNrIGZhbiddLFxuICAgICdPZmZpY2UgU3BhY2VcXCdzIHByaW50ZXItc21hc2hpbmcgc2NlbmUgYW5kIFwiVFBTIHJlcG9ydHNcIiBiZWNhbWUgdGltZWxlc3Mgb2ZmaWNlLWN1bHR1cmUgaWNvbnMuJyxcbiAgXSxcbiAgW1xuICAgICdtb3ZpZV9maWZ0aF9lbGVtZW50JyxcbiAgICAnOTBzIE1PVklFUycsXG4gICAgJ0luIEx1YyBCZXNzb25cXCdzIDE5OTcgc2NpLWZpIHNwZWN0YWNsZSBcIlRoZSBGaWZ0aCBFbGVtZW50XCIsIEJydWNlIFdpbGxpcyBwbGF5cyBLb3JiZW4gRGFsbGFzLCB3aG8gd29ya3Mgd2hhdCBmdXR1cmlzdGljIGpvYj8nLFxuICAgIFsnRmx5aW5nIGNhYiBkcml2ZXInLCAnQXN0ZXJvaWQgbWluZXInLCAnU3RhcnNoaXAgY2hlZicsICdHYWxhY3RpYyBESiddLFxuICAgICdNaWxsYSBKb3ZvdmljaFxcJ3MgXCJNdWx0aXBhc3MhXCIgbGluZSBiZWNhbWUgb25lIG9mIDE5OTBzIHNjaS1maVxcJ3MgbW9zdCBxdW90ZWQgbW9tZW50cy4nLFxuICBdLFxuICBbXG4gICAgJ21vdmllX2lyb25fZ2lhbnQnLFxuICAgICc5MHMgTU9WSUVTJyxcbiAgICAnRGlyZWN0ZWQgYnkgQnJhZCBCaXJkLCB3aGljaCBhY2NsYWltZWQgMTk5OSBhbmltYXRlZCBmaWxtIGZvbGxvd3MgYSBib3kgbmFtZWQgSG9nYXJ0aCB3aG8gYmVmcmllbmRzIGEgZ2lhbnQgbWV0YWwgcm9ib3Q/JyxcbiAgICBbJ1RoZSBJcm9uIEdpYW50JywgJ1RpdGFuIEEuRS4nLCAnQW5hc3Rhc2lhJywgJ0FudHonXSxcbiAgICAnU2V0IGR1cmluZyB0aGUgMTk1NyBDb2xkIFdhciwgVGhlIElyb24gR2lhbnQgaXMgd2lkZWx5IGhhaWxlZCBhcyBhbiBhbmltYXRlZCBtYXN0ZXJwaWVjZS4nLFxuICBdLFxuXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgLy8gOTBzIEFDVE9SUyAoMzYgbmV3IHF1ZXN0aW9ucylcbiAgLy8gPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PVxuICBbXG4gICAgJ2FjdG9yX2JydWNlX3dpbGxpcycsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3Rpb24gc3RhciBoZWFkbGluZWQgMTk5MHMgYmxvY2tidXN0ZXJzIFwiUHVscCBGaWN0aW9uXCIsIFwiMTIgTW9ua2V5c1wiLCBcIlRoZSBGaWZ0aCBFbGVtZW50XCIsIFwiQXJtYWdlZGRvblwiLCBhbmQgXCJUaGUgU2l4dGggU2Vuc2VcIj8nLFxuICAgIFsnQnJ1Y2UgV2lsbGlzJywgJ01lbCBHaWJzb24nLCAnSGFycmlzb24gRm9yZCcsICdLdXJ0IFJ1c3NlbGwnXSxcbiAgICAnQnJ1Y2UgV2lsbGlzIGNsb3NlZCBvdXQgdGhlIGRlY2FkZSB3aXRoIGJhY2stdG8tYmFjayBtZWdhaGl0cyBBcm1hZ2VkZG9uICgxOTk4KSBhbmQgVGhlIFNpeHRoIFNlbnNlICgxOTk5KS4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX2JyYWRfcGl0dCcsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3RvciBicm9rZSBvdXQgaW4gMTk5MVxcJ3MgXCJUaGVsbWEgJiBMb3Vpc2VcIiBiZWZvcmUgc3RhcnJpbmcgaW4gXCJTZTdlblwiLCBcIjEyIE1vbmtleXNcIiwgYW5kIFwiRmlnaHQgQ2x1YlwiPycsXG4gICAgWydCcmFkIFBpdHQnLCAnSm9obm55IERlcHAnLCAnRXRoYW4gSGF3a2UnLCAnVmFsIEtpbG1lciddLFxuICAgICdCcmFkIFBpdHQgZWFybmVkIGhpcyBmaXJzdCBPc2NhciBub21pbmF0aW9uIGZvciBoaXMgd2lsZCB0dXJuIGFzIEplZmZyZXkgR29pbmVzIGluIDEyIE1vbmtleXMgKDE5OTUpLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3Jfam9obm55X2RlcHAnLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggYWN0b3IgdGVhbWVkIHVwIHdpdGggZGlyZWN0b3IgVGltIEJ1cnRvbiBpbiB0aGUgMTk5MHMgZm9yIFwiRWR3YXJkIFNjaXNzb3JoYW5kc1wiLCBcIkVkIFdvb2RcIiwgYW5kIFwiU2xlZXB5IEhvbGxvd1wiPycsXG4gICAgWydKb2hubnkgRGVwcCcsICdDaHJpc3RpYW4gQmFsZScsICdSb2JlcnQgRG93bmV5IEpyLicsICdFZHdhcmQgTm9ydG9uJ10sXG4gICAgJ0Vkd2FyZCBTY2lzc29yaGFuZHMgKDE5OTApIGJlZ2FuIG9uZSBvZiBIb2xseXdvb2RcXCdzIG1vc3QgcmVjb2duaXphYmxlIGFjdG9yLWRpcmVjdG9yIHBhcnRuZXJzaGlwcy4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX21vcmdhbl9mcmVlbWFuJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdG9yIG5hcnJhdGVkIGFuZCBzdGFycmVkIGFzIEVsbGlzIFwiUmVkXCIgUmVkZGluZyBpbiAxOTk0XFwncyBcIlRoZSBTaGF3c2hhbmsgUmVkZW1wdGlvblwiPycsXG4gICAgWydNb3JnYW4gRnJlZW1hbicsICdEYW5ueSBHbG92ZXInLCAnU2lkbmV5IFBvaXRpZXInLCAnSmFtZXMgRWFybCBKb25lcyddLFxuICAgICdNb3JnYW4gRnJlZW1hbiByZWNlaXZlZCBhIEJlc3QgQWN0b3IgT3NjYXIgbm9taW5hdGlvbiBmb3IgU2hhd3NoYW5rIGFuZCBhbHNvIHN0YXJyZWQgaW4gVW5mb3JnaXZlbiBhbmQgU2U3ZW4uJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl90b21fY3J1aXNlJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdG9yIHN0YXJyZWQgaW4gXCJBIEZldyBHb29kIE1lblwiLCBcIk1pc3Npb246IEltcG9zc2libGVcIiwgYW5kIFwiSmVycnkgTWFndWlyZVwiIGR1cmluZyB0aGUgMTk5MHM/JyxcbiAgICBbJ1RvbSBDcnVpc2UnLCAnS2V2aW4gQmFjb24nLCAnQWxlYyBCYWxkd2luJywgJ0pvaG4gVHJhdm9sdGEnXSxcbiAgICAnSmVycnkgTWFndWlyZSAoMTk5NikgZ2F2ZSBUb20gQ3J1aXNlIGFuIE9zY2FyIG5vbWluYXRpb24gYW5kIHRoZSBsaW5lIFwiU2hvdyBtZSB0aGUgbW9uZXkhXCInLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX21lZ19yeWFuJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdHJlc3MgdGVhbWVkIHVwIHdpdGggVG9tIEhhbmtzIGluIHRocmVlIDE5OTBzIHJvbWFudGljIGNvbWVkaWVzLCBpbmNsdWRpbmcgXCJTbGVlcGxlc3MgaW4gU2VhdHRsZVwiIGFuZCBcIllvdVxcJ3ZlIEdvdCBNYWlsXCI/JyxcbiAgICBbJ01lZyBSeWFuJywgJ1NhbmRyYSBCdWxsb2NrJywgJ0hlbGVuIEh1bnQnLCAnUmVuZWUgWmVsbHdlZ2VyJ10sXG4gICAgJ01lZyBSeWFuIGFuZCBUb20gSGFua3MgZmlyc3QgcGFpcmVkIHVwIGluIDE5OTBcXCdzIEpvZSBWZXJzdXMgdGhlIFZvbGNhbm8gYmVmb3JlIHRoZWlyIE5vcmEgRXBocm9uIGNsYXNzaWNzLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3JfYW50aG9ueV9ob3BraW5zJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIFdlbHNoIGFjdG9yIHdvbiBCZXN0IEFjdG9yIGZvciBqdXN0IH4xNiBtaW51dGVzIG9mIHNjcmVlbiB0aW1lIGFzIERyLiBIYW5uaWJhbCBMZWN0ZXIgaW4gMTk5MVxcJ3MgXCJUaGUgU2lsZW5jZSBvZiB0aGUgTGFtYnNcIj8nLFxuICAgIFsnQW50aG9ueSBIb3BraW5zJywgJ0dhcnkgT2xkbWFuJywgJ0plcmVteSBJcm9ucycsICdMaWFtIE5lZXNvbiddLFxuICAgICdBbnRob255IEhvcGtpbnMgZGVsaXZlcmVkIG9uZSBvZiB0aGUgc2hvcnRlc3QgbGVhZC1hY3RvciBwZXJmb3JtYW5jZXMgZXZlciB0byB3aW4gYW4gQWNhZGVteSBBd2FyZC4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX3dob29waV9nb2xkYmVyZycsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3RyZXNzIHdvbiBhIEJlc3QgU3VwcG9ydGluZyBBY3Rvci9BY3RyZXNzIE9zY2FyIGFzIHBzeWNoaWMgT2RhIE1hZSBCcm93biBpbiAxOTkwXFwncyBcIkdob3N0XCIgYW5kIHN0YXJyZWQgaW4gXCJTaXN0ZXIgQWN0XCI/JyxcbiAgICBbJ1dob29waSBHb2xkYmVyZycsICdBbmdlbGEgQmFzc2V0dCcsICdPcHJhaCBXaW5mcmV5JywgJ1F1ZWVuIExhdGlmYWgnXSxcbiAgICAnV2hvb3BpIEdvbGRiZXJnIGFsc28gaG9zdGVkIHRoZSBBY2FkZW15IEF3YXJkcyB0aHJlZSB0aW1lcyBkdXJpbmcgdGhlIDE5OTBzLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3Jfam9obl90cmF2b2x0YScsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBzdGFyIG1hZGUgYSBsZWdlbmRhcnkgMTk5NCBjYXJlZXIgY29tZWJhY2sgcGxheWluZyBoaXRtYW4gVmluY2VudCBWZWdhIGluIFwiUHVscCBGaWN0aW9uXCI/JyxcbiAgICBbJ0pvaG4gVHJhdm9sdGEnLCAnTWljaGFlbCBLZWF0b24nLCAnUmF5IExpb3R0YScsICdBbCBQYWNpbm8nXSxcbiAgICAnVHJhdm9sdGEgZm9sbG93ZWQgUHVscCBGaWN0aW9uIHdpdGggOTBzIGhpdHMgR2V0IFNob3J0eSwgUGhlbm9tZW5vbiwgYW5kIEZhY2UvT2ZmLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3JfdW1hX3RodXJtYW4nLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggYWN0cmVzcyBkYW5jZWQgdGhlIHR3aXN0IHdpdGggSm9obiBUcmF2b2x0YSBhdCBKYWNrIFJhYmJpdCBTbGltXFwncyBhcyBNaWEgV2FsbGFjZSBpbiAxOTk0XFwncyBcIlB1bHAgRmljdGlvblwiPycsXG4gICAgWydVbWEgVGh1cm1hbicsICdDYW1lcm9uIERpYXonLCAnR3d5bmV0aCBQYWx0cm93JywgJ1NhbG1hIEhheWVrJ10sXG4gICAgJ1VtYSBUaHVybWFuIGVhcm5lZCBhIEJlc3QgU3VwcG9ydGluZyBBY3RyZXNzIE9zY2FyIG5vbWluYXRpb24gZm9yIFB1bHAgRmljdGlvbiBhbmQgbGF0ZXIgc3RhcnJlZCBpbiBHYXR0YWNhLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3Jfbmljb2xhc19jYWdlJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdG9yIHdvbiBCZXN0IEFjdG9yIGZvciBcIkxlYXZpbmcgTGFzIFZlZ2FzXCIgKDE5OTUpIGJlZm9yZSBydWxpbmcgbGF0ZS05MHMgYWN0aW9uIHdpdGggXCJUaGUgUm9ja1wiLCBcIkNvbiBBaXJcIiwgYW5kIFwiRmFjZS9PZmZcIj8nLFxuICAgIFsnTmljb2xhcyBDYWdlJywgJ0pvaG4gQ3VzYWNrJywgJ1NlYW4gUGVubicsICdDaGFybGllIFNoZWVuJ10sXG4gICAgJ05pY29sYXMgQ2FnZVxcJ3MgMTk5Ni0xOTk3IGFjdGlvbiB0cmlsb2d5IHJlbWFpbnMgcGVhayA5MHMgcG9wY29ybiBjaW5lbWEuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9oYXJyaXNvbl9mb3JkJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdG9yIHBsYXllZCB3cm9uZ2Z1bGx5IGFjY3VzZWQgRHIuIFJpY2hhcmQgS2ltYmxlIGluIFwiVGhlIEZ1Z2l0aXZlXCIgKDE5OTMpIGFuZCBQcmVzaWRlbnQgSmFtZXMgTWFyc2hhbGwgaW4gXCJBaXIgRm9yY2UgT25lXCIgKDE5OTcpPycsXG4gICAgWydIYXJyaXNvbiBGb3JkJywgJ01pY2hhZWwgRG91Z2xhcycsICdLZXZpbiBDb3N0bmVyJywgJ0Rlbm5pcyBRdWFpZCddLFxuICAgICdIYXJyaXNvbiBGb3JkXFwncyBcIkdldCBvZmYgbXkgcGxhbmUhXCIgaW4gQWlyIEZvcmNlIE9uZSB3YXMgb25lIG9mIDE5OTdcXCdzIGJpZ2dlc3QgYWN0aW9uLW1vdmllIGNoZWVycy4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX3RvbW15X2xlZV9qb25lcycsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3RvciB3b24gQmVzdCBTdXBwb3J0aW5nIEFjdG9yIGFzIFUuUy4gTWFyc2hhbCBTYW0gR2VyYXJkIGluIFwiVGhlIEZ1Z2l0aXZlXCIgKDE5OTMpIGFuZCBwbGF5ZWQgQWdlbnQgSyBpbiBcIk1lbiBpbiBCbGFja1wiPycsXG4gICAgWydUb21teSBMZWUgSm9uZXMnLCAnR2VuZSBIYWNrbWFuJywgJ1JvYmVydCBEdXZhbGwnLCAnSGFydmV5IEtlaXRlbCddLFxuICAgICdIaXMgZGVhZHBhbiBcIkkgZG9uXFwndCBjYXJlIVwiIHJlcGx5IHRvIEhhcnJpc29uIEZvcmQgaW4gVGhlIEZ1Z2l0aXZlIGJlY2FtZSBhbiBpbnN0YW50IGNsYXNzaWMuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9lZGRpZV9tdXJwaHknLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggY29tZWR5IGxlZ2VuZCBwbGF5ZWQgc2V2ZW4gS2x1bXAgZmFtaWx5IHJvbGVzIGluIDE5OTZcXCdzIFwiVGhlIE51dHR5IFByb2Zlc3NvclwiIGFuZCB2b2ljZWQgTXVzaHUgaW4gMTk5OFxcJ3MgXCJNdWxhblwiPycsXG4gICAgWydFZGRpZSBNdXJwaHknLCAnTWFydGluIExhd3JlbmNlJywgJ0NocmlzIFJvY2snLCAnRGFtb24gV2F5YW5zJ10sXG4gICAgJ1RoZSBOdXR0eSBQcm9mZXNzb3Igd29uIHRoZSBPc2NhciBmb3IgQmVzdCBNYWtldXAgYW5kIHdhcyBhIG1hc3NpdmUgMTk5NiBib3gtb2ZmaWNlIGhpdC4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX2FkYW1fc2FuZGxlcicsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdBZnRlciBsZWF2aW5nIFNhdHVyZGF5IE5pZ2h0IExpdmUsIHdoaWNoIGNvbWljIHN0YXJyZWQgaW4gMTk5MHMgaGl0cyBcIkJpbGx5IE1hZGlzb25cIiwgXCJIYXBweSBHaWxtb3JlXCIsIFwiVGhlIFdlZGRpbmcgU2luZ2VyXCIsIGFuZCBcIlRoZSBXYXRlcmJveVwiPycsXG4gICAgWydBZGFtIFNhbmRsZXInLCAnRGF2aWQgU3BhZGUnLCAnQ2hyaXMgRmFybGV5JywgJ0JlbiBTdGlsbGVyJ10sXG4gICAgJ0hhcHB5IEdpbG1vcmUgKDE5OTYpIGFuZCBUaGUgV2F0ZXJib3kgKDE5OTgpIHR1cm5lZCBBZGFtIFNhbmRsZXIgaW50byBhIDkwcyBib3gtb2ZmaWNlIGp1Z2dlcm5hdXQuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9jaHJpc19mYXJsZXknLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggYmVsb3ZlZCBTTkwgY29tZWRpYW4gc3RhcnJlZCBhbG9uZ3NpZGUgRGF2aWQgU3BhZGUgaW4gMTk5NVxcJ3Mgcm9hZC10cmlwIGNvbWVkeSBcIlRvbW15IEJveVwiPycsXG4gICAgWydDaHJpcyBGYXJsZXknLCAnSm9obiBDYW5keScsICdEYW4gQXlrcm95ZCcsICdOb3JtIE1hY2RvbmFsZCddLFxuICAgICdDaHJpcyBGYXJsZXlcXCdzIFwiRmF0IGd1eSBpbiBhIGxpdHRsZSBjb2F0XCIgc2NlbmUgaW4gVG9tbXkgQm95IHJlbWFpbnMgYSA5MHMgY29tZWR5IHRyZWFzdXJlLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3JfY2FtZXJvbl9kaWF6JyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdHJlc3MgbWFkZSBoZXIgZmlsbSBkZWJ1dCBvcHBvc2l0ZSBKaW0gQ2FycmV5IGluIDE5OTRcXCdzIFwiVGhlIE1hc2tcIiBhbmQgc3RhcnJlZCBpbiAxOTk4XFwncyBcIlRoZXJlXFwncyBTb21ldGhpbmcgQWJvdXQgTWFyeVwiPycsXG4gICAgWydDYW1lcm9uIERpYXonLCAnRHJldyBCYXJyeW1vcmUnLCAnUmVlc2UgV2l0aGVyc3Bvb24nLCAnSGVhdGhlciBHcmFoYW0nXSxcbiAgICAnVGhlcmVcXCdzIFNvbWV0aGluZyBBYm91dCBNYXJ5IHdhcyB0aGUgaGlnaGVzdC1ncm9zc2luZyBjb21lZHkgb2YgMTk5OCBpbiBOb3J0aCBBbWVyaWNhLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3Jfd2lub25hX3J5ZGVyJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIDE5OTBzIGluZGllIGFuZCBkcmFtYSBpY29uIHN0YXJyZWQgaW4gXCJFZHdhcmQgU2Npc3NvcmhhbmRzXCIsIFwiQnJhbSBTdG9rZXJcXCdzIERyYWN1bGFcIiwgXCJSZWFsaXR5IEJpdGVzXCIsIGFuZCBcIkxpdHRsZSBXb21lblwiPycsXG4gICAgWydXaW5vbmEgUnlkZXInLCAnQ2hyaXN0aW5hIFJpY2NpJywgJ0NsYWlyZSBEYW5lcycsICdOZXZlIENhbXBiZWxsJ10sXG4gICAgJ1dpbm9uYSBSeWRlciBlYXJuZWQgYmFjay10by1iYWNrIE9zY2FyIG5vbWluYXRpb25zIGZvciBUaGUgQWdlIG9mIElubm9jZW5jZSAoMTk5MykgYW5kIExpdHRsZSBXb21lbiAoMTk5NCkuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9hbF9wYWNpbm8nLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggc2NyZWVuIGxlZ2VuZCBmaW5hbGx5IHdvbiBoaXMgZmlyc3QgQWNhZGVteSBBd2FyZCBpbiAxOTkzIGZvciBwbGF5aW5nIEx0LiBDb2wuIEZyYW5rIFNsYWRlIGluIFwiU2NlbnQgb2YgYSBXb21hblwiPycsXG4gICAgWydBbCBQYWNpbm8nLCAnUm9iZXJ0IERlIE5pcm8nLCAnRHVzdGluIEhvZmZtYW4nLCAnSmFjayBOaWNob2xzb24nXSxcbiAgICAnUGFjaW5vIGFsc28gZGVsaXZlcmVkIGljb25pYyA5MHMgcGVyZm9ybWFuY2VzIGluIEdsZW5nYXJyeSBHbGVuIFJvc3MsIENhcmxpdG9cXCdzIFdheSwgYW5kIEhlYXQuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9yb2JlcnRfZGVfbmlybycsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3RvciBzdGFycmVkIGluIFwiR29vZGZlbGxhc1wiICgxOTkwKSwgXCJDYXBlIEZlYXJcIiAoMTk5MSksIFwiQ2FzaW5vXCIgKDE5OTUpLCBhbmQgZmFjZWQgb2ZmIGFnYWluc3QgQWwgUGFjaW5vIGluIFwiSGVhdFwiICgxOTk1KT8nLFxuICAgIFsnUm9iZXJ0IERlIE5pcm8nLCAnSm9lIFBlc2NpJywgJ0hhcnZleSBLZWl0ZWwnLCAnQ2hyaXN0b3BoZXIgV2Fsa2VuJ10sXG4gICAgJ0hlYXQgKDE5OTUpIG1hcmtlZCB0aGUgZmlyc3QgdGltZSBSb2JlcnQgRGUgTmlybyBhbmQgQWwgUGFjaW5vIHNoYXJlZCBhIHNjZW5lIG9uIHNjcmVlbi4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX2pvZV9wZXNjaScsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3RvciB3b24gQmVzdCBTdXBwb3J0aW5nIEFjdG9yIGZvciBcIkdvb2RmZWxsYXNcIiAoMTk5MCkgYW5kIHN0YXJyZWQgaW4gXCJIb21lIEFsb25lXCIgYW5kIFwiTXkgQ291c2luIFZpbm55XCI/JyxcbiAgICBbJ0pvZSBQZXNjaScsICdEYW5ueSBEZVZpdG8nLCAnUmF5IExpb3R0YScsICdQYXVsIFNvcnZpbm8nXSxcbiAgICAnSm9lIFBlc2NpIGRlbGl2ZXJlZCBvbmUgb2YgdGhlIHNob3J0ZXN0IE9zY2FyIGFjY2VwdGFuY2Ugc3BlZWNoZXMgZXZlcjogXCJJdFxcJ3MgbXkgcHJpdmlsZWdlLiBUaGFuayB5b3UuXCInLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX21hcmlzYV90b21laScsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3RyZXNzIHdvbiB0aGUgQmVzdCBTdXBwb3J0aW5nIEFjdHJlc3MgT3NjYXIgZm9yIGhlciBzY2VuZS1zdGVhbGluZyB0dXJuIGFzIE1vbmEgTGlzYSBWaXRvIGluIDE5OTJcXCdzIFwiTXkgQ291c2luIFZpbm55XCI/JyxcbiAgICBbJ01hcmlzYSBUb21laScsICdHZWVuYSBEYXZpcycsICdIb2xseSBIdW50ZXInLCAnUm9zaWUgUGVyZXonXSxcbiAgICAnTW9uYSBMaXNhIFZpdG9cXCdzIGNvdXJ0cm9vbSB0ZXN0aW1vbnkgb24gMTk2NCBCdWljayBTa3lsYXJrcyBpcyBvbmUgb2YgdGhlIGZ1bm5pZXN0IHNjZW5lcyBvZiB0aGUgOTBzLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3JfYXJub2xkX3NjaHdhcnplbmVnZ2VyJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdGlvbiBpY29uIHN0YXJyZWQgaW4gXCJUb3RhbCBSZWNhbGxcIiAoMTk5MCksIFwiVGVybWluYXRvciAyXCIgKDE5OTEpLCBhbmQgXCJUcnVlIExpZXNcIiAoMTk5NCk/JyxcbiAgICBbJ0Fybm9sZCBTY2h3YXJ6ZW5lZ2dlcicsICdTeWx2ZXN0ZXIgU3RhbGxvbmUnLCAnSmVhbi1DbGF1ZGUgVmFuIERhbW1lJywgJ1N0ZXZlbiBTZWFnYWwnXSxcbiAgICAnVGVybWluYXRvciAyXFwncyBcIkhhc3RhIGxhIHZpc3RhLCBiYWJ5XCIgYmVjYW1lIG9uZSBvZiB0aGUgZGVjYWRlXFwncyBtb3N0IGZhbW91cyBjYXRjaHBocmFzZXMuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9tYWNhdWxheV9jdWxraW4nLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggY2hpbGQgc3RhciBiZWNhbWUgYSB3b3JsZHdpZGUgc2Vuc2F0aW9uIHBsYXlpbmcgOC15ZWFyLW9sZCBLZXZpbiBNY0NhbGxpc3RlciBpbiAxOTkwXFwncyBcIkhvbWUgQWxvbmVcIj8nLFxuICAgIFsnTWFjYXVsYXkgQ3Vsa2luJywgJ0VsaWphaCBXb29kJywgJ0hhbGV5IEpvZWwgT3NtZW50JywgJ0pvbmF0aGFuIFRheWxvciBUaG9tYXMnXSxcbiAgICAnTWFjYXVsYXkgQ3Vsa2luIGFsc28gc3RhcnJlZCBpbiBNeSBHaXJsICgxOTkxKSwgSG9tZSBBbG9uZSAyICgxOTkyKSwgYW5kIFJpY2hpZSBSaWNoICgxOTk0KS4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX2RyZXdfYmFycnltb3JlJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdHJlc3Mgb3BlbmVkIDE5OTZcXCdzIFwiU2NyZWFtXCIgaW4gYSBzaG9ja2luZyBjYW1lbyBhbmQgc3RhcnJlZCBpbiBcIlRoZSBXZWRkaW5nIFNpbmdlclwiIGFuZCBcIkV2ZXIgQWZ0ZXJcIiBpbiAxOTk4PycsXG4gICAgWydEcmV3IEJhcnJ5bW9yZScsICdTYXJhaCBNaWNoZWxsZSBHZWxsYXInLCAnQ291cnRlbmV5IENveCcsICdKZW5uaWZlciBMb3ZlIEhld2l0dCddLFxuICAgICdEcmV3IEJhcnJ5bW9yZSBjaG9zZSB0aGUgc21hbGxlciBvcGVuaW5nIHJvbGUgaW4gU2NyZWFtIHNwZWNpZmljYWxseSB0byBzdXJwcmlzZSBhdWRpZW5jZXMuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9nd3luZXRoX3BhbHRyb3cnLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggYWN0cmVzcyB3b24gQmVzdCBBY3RyZXNzIGF0IHRoZSAxOTk5IE9zY2FycyBmb3IgcGxheWluZyBWaW9sYSBkZSBMZXNzZXBzIGluIFwiU2hha2VzcGVhcmUgaW4gTG92ZVwiPycsXG4gICAgWydHd3luZXRoIFBhbHRyb3cnLCAnQ2F0ZSBCbGFuY2hldHQnLCAnRW1pbHkgV2F0c29uJywgJ01lcnlsIFN0cmVlcCddLFxuICAgICdHd3luZXRoIFBhbHRyb3cgYWxzbyBhcHBlYXJlZCBpbiA5MHMgZmlsbXMgU2U3ZW4sIEVtbWEsIFNsaWRpbmcgRG9vcnMsIGFuZCBUaGUgVGFsZW50ZWQgTXIuIFJpcGxleS4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX21hdHRfZGFtb24nLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggYWN0b3IgYnJva2Ugb3V0IGluIDE5OTcgd2l0aCBcIkdvb2QgV2lsbCBIdW50aW5nXCIgYW5kIHBsYXllZCB0aGUgdGl0bGUgc29sZGllciBpbiAxOTk4XFwncyBcIlNhdmluZyBQcml2YXRlIFJ5YW5cIj8nLFxuICAgIFsnTWF0dCBEYW1vbicsICdCZW4gQWZmbGVjaycsICdFZHdhcmQgTm9ydG9uJywgJ0p1ZGUgTGF3J10sXG4gICAgJ01hdHQgRGFtb24gYWxzbyBjbG9zZWQgb3V0IHRoZSAxOTkwcyBzdGFycmluZyBpbiBEb2dtYSBhbmQgVGhlIFRhbGVudGVkIE1yLiBSaXBsZXkuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9lZHdhcmRfbm9ydG9uJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGFjdG9yIGVhcm5lZCB0d28gMTk5MHMgT3NjYXIgbm9taW5hdGlvbnNcdTIwMTRmb3IgaGlzIGRlYnV0IFwiUHJpbWFsIEZlYXJcIiAoMTk5NikgYW5kIFwiQW1lcmljYW4gSGlzdG9yeSBYXCIgKDE5OTgpXHUyMDE0YmVmb3JlIFwiRmlnaHQgQ2x1YlwiPycsXG4gICAgWydFZHdhcmQgTm9ydG9uJywgJ0NocmlzdGlhbiBCYWxlJywgJ0pvYXF1aW4gUGhvZW5peCcsICdSeWFuIFBoaWxsaXBwZSddLFxuICAgICdFZHdhcmQgTm9ydG9uIGhhZCBvbmUgb2YgdGhlIGZhc3Rlc3QgY3JpdGljYWwgcmlzZXMgb2YgYW55IHlvdW5nIGFjdG9yIGluIHRoZSBsYXRlIDE5OTBzLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3JfbGlhbV9uZWVzb24nLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggSXJpc2ggYWN0b3Igc3RhcnJlZCBhcyBPc2thciBTY2hpbmRsZXIgaW4gMTk5M1xcJ3MgXCJTY2hpbmRsZXJcXCdzIExpc3RcIiBhbmQgSmVkaSBNYXN0ZXIgUXVpLUdvbiBKaW5uIGluIDE5OTlcXCdzIFwiVGhlIFBoYW50b20gTWVuYWNlXCI/JyxcbiAgICBbJ0xpYW0gTmVlc29uJywgJ0V3YW4gTWNHcmVnb3InLCAnUmFscGggRmllbm5lcycsICdEYW5pZWwgRGF5LUxld2lzJ10sXG4gICAgJ0xpYW0gTmVlc29uIHJlY2VpdmVkIGEgQmVzdCBBY3RvciBPc2NhciBub21pbmF0aW9uIGZvciBTY2hpbmRsZXJcXCdzIExpc3QuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9taWtlX215ZXJzJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIFNOTCBhbHVtbnVzIGNyZWF0ZWQgYW5kIHN0YXJyZWQgaW4gYm90aCAxOTkwcyBjb21lZHkgZnJhbmNoaXNlcyBcIldheW5lXFwncyBXb3JsZFwiIGFuZCBcIkF1c3RpbiBQb3dlcnNcIj8nLFxuICAgIFsnTWlrZSBNeWVycycsICdEYW5hIENhcnZleScsICdQaGlsIEhhcnRtYW4nLCAnV2lsbCBGZXJyZWxsJ10sXG4gICAgJ0luIEF1c3RpbiBQb3dlcnMsIE1pa2UgTXllcnMgZmFtb3VzbHkgcGxheWVkIGJvdGggdGhlIHRpdGxlIHNweSBhbmQgaGlzIG5lbWVzaXMgRHIuIEV2aWwuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9qYWNraWVfY2hhbicsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBtYXJ0aWFsLWFydHMgc3VwZXJzdGFyIGJyb2tlIGludG8gbWFpbnN0cmVhbSBVUyBib3ggb2ZmaWNlcyB3aXRoIFwiUnVtYmxlIGluIHRoZSBCcm9ueFwiICgxOTk1KSBhbmQgXCJSdXNoIEhvdXJcIiAoMTk5OCk/JyxcbiAgICBbJ0phY2tpZSBDaGFuJywgJ0pldCBMaScsICdDaG93IFl1bi1mYXQnLCAnRG9ubmllIFllbiddLFxuICAgICdKYWNraWUgQ2hhblxcJ3MgcGFpcmluZyB3aXRoIENocmlzIFR1Y2tlciBpbiBSdXNoIEhvdXIgZ3Jvc3NlZCBvdmVyICQyNDQgbWlsbGlvbiB3b3JsZHdpZGUuJyxcbiAgXSxcbiAgW1xuICAgICdhY3Rvcl9qZWZmX2dvbGRibHVtJyxcbiAgICAnOTBzIEFDVE9SUycsXG4gICAgJ1doaWNoIGNoYXJpc21hdGljIGFjdG9yIHBsYXllZCBjaGFvcy10aGVvcmlzdCBJYW4gTWFsY29sbSBpbiBcIkp1cmFzc2ljIFBhcmtcIiAoMTk5MykgYW5kIHNjaWVudGlzdCBEYXZpZCBMZXZpbnNvbiBpbiBcIkluZGVwZW5kZW5jZSBEYXlcIiAoMTk5Nik/JyxcbiAgICBbJ0plZmYgR29sZGJsdW0nLCAnU2FtIE5laWxsJywgJ0JpbGwgUHVsbG1hbicsICdEZW5uaXMgUXVhaWQnXSxcbiAgICAnSmVmZiBHb2xkYmx1bVxcJ3MgbGluZSBcIkxpZmUsIHVoLCBmaW5kcyBhIHdheVwiIGJlY2FtZSBhbiBlbmR1cmluZyA5MHMgc2NpLWZpIHF1b3RlLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3Jfc2lnb3VybmV5X3dlYXZlcicsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBzY2ktZmkgaWNvbiByZXByaXNlZCBFbGxlbiBSaXBsZXkgaW4gXCJBbGllbiAzXCIgKDE5OTIpIGFuZCBwYXJvZGllZCBzY2ktZmkgZmFuZG9tIGluIDE5OTlcXCdzIFwiR2FsYXh5IFF1ZXN0XCI/JyxcbiAgICBbJ1NpZ291cm5leSBXZWF2ZXInLCAnTGluZGEgSGFtaWx0b24nLCAnSmFtaWUgTGVlIEN1cnRpcycsICdHZWVuYSBEYXZpcyddLFxuICAgICdHYWxheHkgUXVlc3QgKDE5OTkpIGFsc28gc3RhcnJlZCBUaW0gQWxsZW4gYW5kIEFsYW4gUmlja21hbiBhcyB3YXNoZWQtdXAgVFYgc3BhY2UgYWN0b3JzLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3Jfd2VzbGV5X3NuaXBlcycsXG4gICAgJzkwcyBBQ1RPUlMnLFxuICAgICdXaGljaCBhY3RvciBzdGFycmVkIGluIFwiV2hpdGUgTWVuIENhblxcJ3QgSnVtcFwiICgxOTkyKSwgXCJEZW1vbGl0aW9uIE1hblwiICgxOTkzKSwgYW5kIE1hcnZlbFxcJ3MgMTk5OCB2YW1waXJlIGhpdCBcIkJsYWRlXCI/JyxcbiAgICBbJ1dlc2xleSBTbmlwZXMnLCAnTGF1cmVuY2UgRmlzaGJ1cm5lJywgJ0N1YmEgR29vZGluZyBKci4nLCAnVGF5ZSBEaWdncyddLFxuICAgICdCbGFkZSAoMTk5OCkgaGVscGVkIGtpY2sgb2ZmIHRoZSBtb2Rlcm4gd2F2ZSBvZiBNYXJ2ZWwgdGhlYXRyaWNhbCBzdXBlcmhlcm8gbW92aWVzLicsXG4gIF0sXG4gIFtcbiAgICAnYWN0b3Jfc2FsbWFfaGF5ZWsnLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggYWN0cmVzcyBicm9rZSBpbnRvIEhvbGx5d29vZCBpbiBSb2JlcnQgUm9kcmlndWV6XFwncyAxOTk1IGFjdGlvbiBmaWxtIFwiRGVzcGVyYWRvXCIgYW5kIGNvLXN0YXJyZWQgaW4gXCJGcm9tIER1c2sgVGlsbCBEYXduXCIgKDE5OTYpPycsXG4gICAgWydTYWxtYSBIYXllaycsICdKZW5uaWZlciBMb3BleicsICdQZW5lbG9wZSBDcnV6JywgJ0NhdGhlcmluZSBaZXRhLUpvbmVzJ10sXG4gICAgJ1NhbG1hIEhheWVrIGZvbGxvd2VkIHRob3NlIGJyZWFrb3V0IHJvbGVzIHdpdGggRm9vbHMgUnVzaCBJbiAoMTk5NykgYW5kIERvZ21hICgxOTk5KS4nLFxuICBdLFxuICBbXG4gICAgJ2FjdG9yX2tldmluX2Nvc3RuZXInLFxuICAgICc5MHMgQUNUT1JTJyxcbiAgICAnV2hpY2ggYWN0b3IgZGlyZWN0ZWQgYW5kIHN0YXJyZWQgaW4gMTk5MFxcJ3MgQmVzdCBQaWN0dXJlIHdpbm5lciBcIkRhbmNlcyB3aXRoIFdvbHZlc1wiIGFuZCBjby1zdGFycmVkIGluIDE5OTJcXCdzIFwiVGhlIEJvZHlndWFyZFwiPycsXG4gICAgWydLZXZpbiBDb3N0bmVyJywgJ01lbCBHaWJzb24nLCAnQ2xpbnQgRWFzdHdvb2QnLCAnS3VydCBSdXNzZWxsJ10sXG4gICAgJ1RoZSBCb2R5Z3VhcmQgc291bmR0cmFjaywgbGVkIGJ5IFdoaXRuZXkgSG91c3RvbiwgYmVjYW1lIHRoZSBiZXN0LXNlbGxpbmcgbW92aWUgc291bmR0cmFjayBvZiBhbGwgdGltZS4nLFxuICBdLFxuXSk7XG4iLCAiaW1wb3J0IHR5cGUgeyBUcml2aWFRdWVzdGlvbiB9IGZyb20gJy4uL3R5cGVzJztcblxudHlwZSBDb21wYWN0USA9IFtcbiAgaWQ6IHN0cmluZyxcbiAgY2F0ZWdvcnk6ICc5MHMgQkFORFMnIHwgJ01VU0lDICYgVklCRVMnIHwgJzkwcyBTUE9SVFMnLFxuICBwcm9tcHQ6IHN0cmluZyxcbiAgb3B0aW9uczogW3N0cmluZywgc3RyaW5nLCBzdHJpbmcsIHN0cmluZ10sXG4gIGZhY3Q6IHN0cmluZyxcbl07XG5cbmZ1bmN0aW9uIGJ1aWxkUGFjayhpdGVtczogQ29tcGFjdFFbXSk6IFRyaXZpYVF1ZXN0aW9uW10ge1xuICByZXR1cm4gaXRlbXMubWFwKChbaWQsIGNhdGVnb3J5LCBwcm9tcHQsIG9wdGlvbnMsIGZhY3RdKSA9PiAoe1xuICAgIGlkLFxuICAgIGNhdGVnb3J5LFxuICAgIHByb21wdCxcbiAgICBvcHRpb25zLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0LFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0pKTtcbn1cblxuZXhwb3J0IGNvbnN0IE1VU0lDX0FORF9TUE9SVFNfUEFDSzogVHJpdmlhUXVlc3Rpb25bXSA9IGJ1aWxkUGFjayhbXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgLy8gOTBzIEJBTkRTICgyNCBuZXcgcXVlc3Rpb25zKVxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIFtcbiAgICAnYmFuZF9zb3VuZGdhcmRlbicsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ0xlZCBieSBDaHJpcyBDb3JuZWxsLCB3aGljaCBTZWF0dGxlIGdydW5nZSBiYW5kIHJlbGVhc2VkIHRoZSAxOTk0IGFsYnVtIFwiU3VwZXJ1bmtub3duXCIgZmVhdHVyaW5nIFwiQmxhY2sgSG9sZSBTdW5cIj8nLFxuICAgIFsnU291bmRnYXJkZW4nLCAnQWxpY2UgaW4gQ2hhaW5zJywgJ1RlbXBsZSBvZiB0aGUgRG9nJywgJ1NjcmVhbWluZyBUcmVlcyddLFxuICAgICdTdXBlcnVua25vd24gZGVidXRlZCBhdCAjMSBvbiB0aGUgQmlsbGJvYXJkIDIwMCBhbmQgd29uIHR3byBHcmFtbXkgQXdhcmRzLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9zbWFzaGluZ19wdW1wa2lucycsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ0Zyb250ZWQgYnkgQmlsbHkgQ29yZ2FuLCB3aGljaCBDaGljYWdvIGFsdC1yb2NrIGJhbmQgcmVsZWFzZWQgXCJTaWFtZXNlIERyZWFtXCIgKDE5OTMpIGFuZCBcIk1lbGxvbiBDb2xsaWUgYW5kIHRoZSBJbmZpbml0ZSBTYWRuZXNzXCIgKDE5OTUpPycsXG4gICAgWydUaGUgU21hc2hpbmcgUHVtcGtpbnMnLCAnTmluZSBJbmNoIE5haWxzJywgJ0phbmVcXCdzIEFkZGljdGlvbicsICdQaXhpZXMnXSxcbiAgICAnTWVsbG9uIENvbGxpZSB3YXMgYSBzcHJhd2xpbmcgZG91YmxlIGFsYnVtIHRoYXQgd2VudCBEaWFtb25kIGluIHRoZSBVbml0ZWQgU3RhdGVzLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9yZWRfaG90X2NoaWxpJyxcbiAgICAnOTBzIEJBTkRTJyxcbiAgICAnV2hpY2ggQ2FsaWZvcm5pYSBmdW5rLXJvY2sgYmFuZCBzY29yZWQgbWFzc2l2ZSAxOTkwcyBoaXRzIHdpdGggXCJVbmRlciB0aGUgQnJpZGdlXCIgKDE5OTIpIGFuZCBcIkNhbGlmb3JuaWNhdGlvblwiICgxOTk5KT8nLFxuICAgIFsnUmVkIEhvdCBDaGlsaSBQZXBwZXJzJywgJ0ZhaXRoIE5vIE1vcmUnLCAnU3VibGltZScsICczMTEnXSxcbiAgICAnQmxvb2QgU3VnYXIgU2V4IE1hZ2lrICgxOTkxKSBhbmQgQ2FsaWZvcm5pY2F0aW9uICgxOTk5KSBib29rZW5kZWQgdGhlaXIgZGVjYWRlIG9mIGRvbWluYW5jZS4nLFxuICBdLFxuICBbXG4gICAgJ2JhbmRfcmVtJyxcbiAgICAnOTBzIEJBTkRTJyxcbiAgICAnV2hpY2ggQXRoZW5zLCBHZW9yZ2lhIHJvY2sgYmFuZCB0b3BwZWQgMTk5MSBjaGFydHMgd2l0aCB0aGUgbWFuZG9saW4tZHJpdmVuIGFudGhlbSBcIkxvc2luZyBNeSBSZWxpZ2lvblwiPycsXG4gICAgWydSLkUuTS4nLCAnVGhlIFNtaXRocycsICdVMicsICdUYWxraW5nIEhlYWRzJ10sXG4gICAgJ091dCBvZiBUaW1lICgxOTkxKSB3b24gdGhyZWUgR3JhbW15cyBhbmQgbWFkZSBSLkUuTS4gb25lIG9mIHRoZSBiaWdnZXN0IGJhbmRzIG9uIEVhcnRoLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9tZXRhbGxpY2EnLFxuICAgICc5MHMgQkFORFMnLFxuICAgICdXaGljaCBoZWF2eSBtZXRhbCBiYW5kXFwncyAxOTkxIHNlbGYtdGl0bGVkIFwiQmxhY2sgQWxidW1cIiBzcGF3bmVkIFwiRW50ZXIgU2FuZG1hblwiIGFuZCBcIk5vdGhpbmcgRWxzZSBNYXR0ZXJzXCI/JyxcbiAgICBbJ01ldGFsbGljYScsICdNZWdhZGV0aCcsICdTbGF5ZXInLCAnUGFudGVyYSddLFxuICAgICdNZXRhbGxpY2FcXCdzIEJsYWNrIEFsYnVtIGJlY2FtZSBvbmUgb2YgdGhlIGJlc3Qtc2VsbGluZyBhbGJ1bXMgaW4gU291bmRTY2FuIGVyYSBoaXN0b3J5LicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9uc3luYycsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ0ZlYXR1cmluZyBKdXN0aW4gVGltYmVybGFrZSBhbmQgSkMgQ2hhc2V6LCB3aGljaCBwb3AgZ3JvdXAgYnJva2UgYmlnIGluIDE5OTggd2l0aCBcIlRlYXJpblxcJyBVcCBNeSBIZWFydFwiIGFuZCBcIkkgV2FudCBZb3UgQmFja1wiPycsXG4gICAgWycqTlNZTkMnLCAnQmFja3N0cmVldCBCb3lzJywgJzk4IERlZ3JlZXMnLCAnTy1Ub3duJ10sXG4gICAgJypOU1lOQ1xcJ3MgMTk5OCBzZWxmLXRpdGxlZCBVUyBkZWJ1dCB3ZW50IERpYW1vbmQsIHNldHRpbmcgdXAgdGhlaXIgcmVjb3JkLWJyZWFraW5nIDIwMDAgZm9sbG93LXVwLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9mb29fZmlnaHRlcnMnLFxuICAgICc5MHMgQkFORFMnLFxuICAgICdXaGljaCByb2NrIGJhbmQgd2FzIGZvdW5kZWQgYnkgZm9ybWVyIE5pcnZhbmEgZHJ1bW1lciBEYXZlIEdyb2hsIGluIDE5OTQgYW5kIHJlbGVhc2VkIFwiRXZlcmxvbmdcIiBpbiAxOTk3PycsXG4gICAgWydGb28gRmlnaHRlcnMnLCAnUXVlZW5zIG9mIHRoZSBTdG9uZSBBZ2UnLCAnQnVzaCcsICdTaWx2ZXJjaGFpciddLFxuICAgICdEYXZlIEdyb2hsIHJlY29yZGVkIG5lYXJseSBldmVyeSBpbnN0cnVtZW50IGhpbXNlbGYgb24gdGhlIDE5OTUgRm9vIEZpZ2h0ZXJzIGRlYnV0IGFsYnVtLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9jcmFuYmVycmllcycsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ0Zyb250ZWQgYnkgRG9sb3JlcyBPXFwnUmlvcmRhbiwgd2hpY2ggSXJpc2ggcm9jayBiYW5kIHNjb3JlZCAxOTkwcyBoaXRzIHdpdGggXCJMaW5nZXJcIiBhbmQgXCJab21iaWVcIj8nLFxuICAgIFsnVGhlIENyYW5iZXJyaWVzJywgJ1UyJywgJ1RoZSBDb3JycycsICdTaW5lYWQgT1xcJ0Nvbm5vciddLFxuICAgICdObyBOZWVkIHRvIEFyZ3VlICgxOTk0KSBzb2xkIG92ZXIgMTcgbWlsbGlvbiBjb3BpZXMgd29ybGR3aWRlLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9ibGluazE4MicsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ1doaWNoIFNhbiBEaWVnbyBwb3AtcHVuayB0cmlvIGNsb3NlZCBvdXQgdGhlIDE5OTBzIHdpdGggMTk5OVxcJ3MgXCJFbmVtYSBvZiB0aGUgU3RhdGVcIiBhbmQgXCJBbGwgdGhlIFNtYWxsIFRoaW5nc1wiPycsXG4gICAgWydCbGluay0xODInLCAnU3VtIDQxJywgJ0dvb2QgQ2hhcmxvdHRlJywgJ014UHgnXSxcbiAgICAnRW5lbWEgb2YgdGhlIFN0YXRlIGJyb3VnaHQgZHJ1bW1lciBUcmF2aXMgQmFya2VyIGludG8gdGhlIGxpbmV1cCBhbmQgd2VudCA1eCBQbGF0aW51bS4nLFxuICBdLFxuICBbXG4gICAgJ2JhbmRfb2Zmc3ByaW5nJyxcbiAgICAnOTBzIEJBTkRTJyxcbiAgICAnV2hpY2ggQ2FsaWZvcm5pYSBwdW5rIGJhbmRcXCdzIDE5OTQgaW5kaWUgYWxidW0gXCJTbWFzaFwiIGJlY2FtZSB0aGUgYmVzdC1zZWxsaW5nIGluZGVwZW5kZW50LWxhYmVsIGFsYnVtIG9mIGFsbCB0aW1lPycsXG4gICAgWydUaGUgT2Zmc3ByaW5nJywgJ0JhZCBSZWxpZ2lvbicsICdOT0ZYJywgJ1Blbm55d2lzZSddLFxuICAgICdMZWQgYnkgXCJDb21lIE91dCBhbmQgUGxheVwiIGFuZCBcIlNlbGYgRXN0ZWVtXCIsIFNtYXNoIHNvbGQgb3ZlciAxMSBtaWxsaW9uIGNvcGllcyBvbiBFcGl0YXBoIFJlY29yZHMuJyxcbiAgXSxcbiAgW1xuICAgICdiYW5kX2JsdXInLFxuICAgICc5MHMgQkFORFMnLFxuICAgICdPYXNpc1xcJ3MgY2hpZWYgQnJpdHBvcCByaXZhbHMsIHdoaWNoIEVuZ2xpc2ggYmFuZCByZWxlYXNlZCBcIlBhcmtsaWZlXCIgKDE5OTQpIGFuZCB0aGUgc2hvdXRpbmcgZ2FyYWdlLXJvY2sgaGl0IFwiU29uZyAyXCIgKDE5OTcpPycsXG4gICAgWydCbHVyJywgJ1B1bHAnLCAnVGhlIFZlcnZlJywgJ0NvbGRwbGF5J10sXG4gICAgJ1wiU29uZyAyXCIgbGFzdHMganVzdCAyIG1pbnV0ZXMgYW5kIDIgc2Vjb25kcyBhbmQgYmVjYW1lIGFuIGluc3RhbnQgc3BvcnRzLXN0YWRpdW0gc3RhcGxlLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9zdWJsaW1lJyxcbiAgICAnOTBzIEJBTkRTJyxcbiAgICAnV2hpY2ggTG9uZyBCZWFjaCBza2EtcHVuayBiYW5kIHJlbGVhc2VkIHRoZWlyIHNlbGYtdGl0bGVkIDE5OTYgYWxidW0gZmVhdHVyaW5nIFwiU2FudGVyaWFcIiBhbmQgXCJXaGF0IEkgR290XCI/JyxcbiAgICBbJ1N1YmxpbWUnLCAnUmVlbCBCaWcgRmlzaCcsICdHb2xkZmluZ2VyJywgJ1RoZSBNaWdodHkgTWlnaHR5IEJvc3N0b25lcyddLFxuICAgICdTdWJsaW1lXFwncyAxOTk2IGFsYnVtIHdlbnQgNXggUGxhdGludW0gaW4gdGhlIFVTIGFuZCBiZWNhbWUgYSBkZWZpbmluZyBzb3VuZHRyYWNrIG9mIGxhdGUtOTBzIHN1bW1lcnMuJyxcbiAgXSxcbiAgW1xuICAgICdiYW5kX2Rlc3RpbnlzX2NoaWxkJyxcbiAgICAnOTBzIEJBTkRTJyxcbiAgICAnV2hpY2ggSG91c3RvbiBSJkIgZ2lybCBncm91cCBmZWF0dXJpbmcgQmV5b25jZSBLbm93bGVzIHNjb3JlZCBsYXRlLTkwcyBoaXRzIHdpdGggXCJCaWxscywgQmlsbHMsIEJpbGxzXCIgYW5kIFwiU2F5IE15IE5hbWVcIj8nLFxuICAgIFsnRGVzdGlueVxcJ3MgQ2hpbGQnLCAnRW4gVm9ndWUnLCAnM0xXJywgJ1hzY2FwZSddLFxuICAgICdUaGVpciAxOTk5IGFsYnVtIFRoZSBXcml0aW5nXFwncyBvbiB0aGUgV2FsbCBzb2xkIG92ZXIgOCBtaWxsaW9uIGNvcGllcyBpbiB0aGUgVVMuJyxcbiAgXSxcbiAgW1xuICAgICdiYW5kX2FjZV9vZl9iYXNlJyxcbiAgICAnOTBzIEJBTkRTJyxcbiAgICAnV2hpY2ggU3dlZGlzaCBwb3AgcXVhcnRldCBkb21pbmF0ZWQgMTk5My0xOTk0IHJhZGlvIHdpdGggXCJBbGwgVGhhdCBTaGUgV2FudHNcIiBhbmQgXCJUaGUgU2lnblwiPycsXG4gICAgWydBY2Ugb2YgQmFzZScsICdBcXVhJywgJ1JveGV0dGUnLCAnVGhlIENhcmRpZ2FucyddLFxuICAgICdcIlRoZSBTaWduXCIgd2FzIEJpbGxib2FyZFxcJ3MgIzEgc29uZyBvZiB0aGUgZW50aXJlIHllYXIgaW4gMTk5NC4nLFxuICBdLFxuICBbXG4gICAgJ2JhbmRfb3V0a2FzdCcsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ1doaWNoIEF0bGFudGEgaGlwLWhvcCBkdW8gb2YgQW5kcmUgMzAwMCBhbmQgQmlnIEJvaSBkZWJ1dGVkIGluIDE5OTQgd2l0aCBcIlNvdXRoZXJucGxheWFsaXN0aWNhZGlsbGFjbXV6aWtcIiBhbmQgcmVsZWFzZWQgXCJBcXVlbWluaVwiIGluIDE5OTg/JyxcbiAgICBbJ091dEthc3QnLCAnTW9iYiBEZWVwJywgJ1VHSycsICdHb29kaWUgTW9iJ10sXG4gICAgJ091dEthc3QgcHV0IFNvdXRoZXJuIGhpcC1ob3Agb24gdGhlIG1haW5zdHJlYW0gbWFwIGFuZCB3b24gQmVzdCBOZXcgUmFwIEdyb3VwIGF0IHRoZSAxOTk1IFNvdXJjZSBBd2FyZHMuJyxcbiAgXSxcbiAgW1xuICAgICdiYW5kX3RyaWJlX2NhbGxlZF9xdWVzdCcsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ1doaWNoIFF1ZWVucyBoaXAtaG9wIGdyb3VwIHBpb25lZXJlZCBqYXp6LXJhcCB3aXRoIDE5OTFcXCdzIFwiVGhlIExvdyBFbmQgVGhlb3J5XCIgYW5kIFwiU2NlbmFyaW9cIj8nLFxuICAgIFsnQSBUcmliZSBDYWxsZWQgUXVlc3QnLCAnRGUgTGEgU291bCcsICdSdW4tRE1DJywgJ0N5cHJlc3MgSGlsbCddLFxuICAgICdRLVRpcCwgUGhpZmUgRGF3ZywgQWxpIFNoYWhlZWQgTXVoYW1tYWQsIGFuZCBKYXJvYmkgc2hhcGVkIHRoZSBnb2xkZW4gYWdlIG9mIDkwcyBoaXAtaG9wLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9kYWZ0X3B1bmsnLFxuICAgICc5MHMgQkFORFMnLFxuICAgICdXaGljaCBGcmVuY2ggZWxlY3Ryb25pYyBkdW8gZGVidXRlZCBpbiAxOTk3IHdpdGggXCJIb21ld29ya1wiLCBmZWF0dXJpbmcgY2x1YiBhbnRoZW1zIFwiQXJvdW5kIHRoZSBXb3JsZFwiIGFuZCBcIkRhIEZ1bmtcIj8nLFxuICAgIFsnRGFmdCBQdW5rJywgJ1RoZSBDaGVtaWNhbCBCcm90aGVycycsICdUaGUgUHJvZGlneScsICdNb2J5J10sXG4gICAgJ0hvbWV3b3JrIGhlbHBlZCBzcGFyayB0aGUgbGF0ZS05MHMgRnJlbmNoIGhvdXNlIGV4cGxvc2lvbiB3b3JsZHdpZGUuJyxcbiAgXSxcbiAgW1xuICAgICdiYW5kX3UyX2FjaHR1bmcnLFxuICAgICc5MHMgQkFORFMnLFxuICAgICdXaGljaCBJcmlzaCByb2NrIGJhbmQgcmVpbnZlbnRlZCBpdHMgc291bmQgaW4gMTk5MSB3aXRoIFwiQWNodHVuZyBCYWJ5XCIsIGZlYXR1cmluZyBcIk9uZVwiIGFuZCBcIk15c3RlcmlvdXMgV2F5c1wiPycsXG4gICAgWydVMicsICdJTlhTJywgJ0RlcGVjaGUgTW9kZScsICdTaW1wbGUgTWluZHMnXSxcbiAgICAnUmVjb3JkZWQgcGFydGx5IGluIEJlcmxpbiwgQWNodHVuZyBCYWJ5IHdvbiB0aGUgR3JhbW15IGZvciBCZXN0IFJvY2sgUGVyZm9ybWFuY2UgYnkgYSBEdW8gb3IgR3JvdXAuJyxcbiAgXSxcbiAgW1xuICAgICdiYW5kX3RoaXJkX2V5ZV9ibGluZCcsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ1doaWNoIFNhbiBGcmFuY2lzY28gYWx0LXJvY2sgYmFuZFxcJ3MgMTk5NyBzZWxmLXRpdGxlZCBkZWJ1dCBkZWxpdmVyZWQgXCJTZW1pLUNoYXJtZWQgTGlmZVwiIGFuZCBcIkp1bXBlclwiPycsXG4gICAgWydUaGlyZCBFeWUgQmxpbmQnLCAnTWF0Y2hib3ggVHdlbnR5JywgJ0dvbyBHb28gRG9sbHMnLCAnQ291bnRpbmcgQ3Jvd3MnXSxcbiAgICAnVGhpcmQgRXllIEJsaW5kXFwncyBkZWJ1dCBhbGJ1bSBzcGVudCBvdmVyIDEwMCB3ZWVrcyBvbiB0aGUgQmlsbGJvYXJkIDIwMC4nLFxuICBdLFxuICBbXG4gICAgJ2JhbmRfbWF0Y2hib3hfdHdlbnR5JyxcbiAgICAnOTBzIEJBTkRTJyxcbiAgICAnRnJvbnRlZCBieSBSb2IgVGhvbWFzLCB3aGljaCBGbG9yaWRhIHJvY2sgYmFuZCBzY29yZWQgMTk5Ny0xOTk4IHNtYXNoZXMgd2l0aCBcIlB1c2hcIiBhbmQgXCIzQU1cIj8nLFxuICAgIFsnTWF0Y2hib3ggVHdlbnR5JywgJ0NyZWVkJywgJ0V2ZXJjbGVhcicsICdMaXZlJ10sXG4gICAgJ1RoZWlyIGRlYnV0IGFsYnVtIFlvdXJzZWxmIG9yIFNvbWVvbmUgTGlrZSBZb3Ugd2FzIGNlcnRpZmllZCBEaWFtb25kICgxMnggUGxhdGludW0pIGluIHRoZSBVUy4nLFxuICBdLFxuICBbXG4gICAgJ2JhbmRfZ29vX2dvb19kb2xscycsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ1doaWNoIEJ1ZmZhbG8gcm9jayBiYW5kIHRvcHBlZCAxOTk4IGNoYXJ0cyB3aXRoIHRoZSBzb2FyaW5nIGJhbGxhZCBcIklyaXNcIiwgd3JpdHRlbiBmb3IgdGhlIG1vdmllIFwiQ2l0eSBvZiBBbmdlbHNcIj8nLFxuICAgIFsnR29vIEdvbyBEb2xscycsICdUcmFpbicsICdHaW4gQmxvc3NvbXMnLCAnVmVydGljYWwgSG9yaXpvbiddLFxuICAgICdcIklyaXNcIiBzcGVudCBhIHJlY29yZC1zZXR0aW5nIDE4IGNvbnNlY3V0aXZlIHdlZWtzIGF0ICMxIG9uIEJpbGxib2FyZFxcJ3MgSG90IDEwMCBBaXJwbGF5IGNoYXJ0LicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9hbGljZV9pbl9jaGFpbnMnLFxuICAgICc5MHMgQkFORFMnLFxuICAgICdXaGljaCBTZWF0dGxlIGJhbmRcXCdzIDE5OTIgYWxidW0gXCJEaXJ0XCIgZmVhdHVyZWQgZGFyayBncnVuZ2UgYW50aGVtcyBcIlJvb3N0ZXJcIiBhbmQgXCJXb3VsZD9cIj8nLFxuICAgIFsnQWxpY2UgaW4gQ2hhaW5zJywgJ1N0b25lIFRlbXBsZSBQaWxvdHMnLCAnQ2FuZGxlYm94JywgJ1NpbHZlcmNoYWlyJ10sXG4gICAgJ0FsaWNlIGluIENoYWlucyBhbHNvIG1hZGUgaGlzdG9yeSBpbiAxOTk0IHdoZW4gdGhlaXIgRVAgSmFyIG9mIEZsaWVzIGRlYnV0ZWQgYXQgIzEgb24gdGhlIEJpbGxib2FyZCAyMDAuJyxcbiAgXSxcbiAgW1xuICAgICdiYW5kX3JhZ2VfYWdhaW5zdCcsXG4gICAgJzkwcyBCQU5EUycsXG4gICAgJ1doaWNoIHJhcC1tZXRhbCBxdWFydGV0IHJlbGVhc2VkIHRoZWlyIGV4cGxvc2l2ZSAxOTkyIHNlbGYtdGl0bGVkIGRlYnV0IGZlYXR1cmluZyBcIktpbGxpbmcgaW4gdGhlIE5hbWVcIj8nLFxuICAgIFsnUmFnZSBBZ2FpbnN0IHRoZSBNYWNoaW5lJywgJ0tvcm4nLCAnTGltcCBCaXpraXQnLCAnVG9vbCddLFxuICAgICdHdWl0YXJpc3QgVG9tIE1vcmVsbG9cXCdzIHR1cm50YWJsZS1saWtlIGVmZmVjdHMgcmV2b2x1dGlvbml6ZWQgOTBzIHJvY2sgZ3VpdGFyLicsXG4gIF0sXG4gIFtcbiAgICAnYmFuZF9uaW5lX2luY2hfbmFpbHMnLFxuICAgICc5MHMgQkFORFMnLFxuICAgICdUcmVudCBSZXpub3JcXCdzIGluZHVzdHJpYWwgcm9jayBwcm9qZWN0IHJlbGVhc2VkIHRoZSBsYW5kbWFyayAxOTk0IGFsYnVtIFwiVGhlIERvd253YXJkIFNwaXJhbFwiIGZlYXR1cmluZyBcIkNsb3NlclwiIGFuZCBcIkh1cnRcIj8nLFxuICAgIFsnTmluZSBJbmNoIE5haWxzJywgJ01pbmlzdHJ5JywgJ01hcmlseW4gTWFuc29uJywgJ1doaXRlIFpvbWJpZSddLFxuICAgICdOaW5lIEluY2ggTmFpbHMgZGVsaXZlcmVkIGEgZmFtb3VzIG11ZC1kcmVuY2hlZCBwZXJmb3JtYW5jZSBhdCBXb29kc3RvY2sgXFwnOTQuJyxcbiAgXSxcblxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIC8vIE1VU0lDICYgVklCRVMgKDEyIG5ldyBxdWVzdGlvbnMpXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgW1xuICAgICdtdXNpY19hbGFuaXNfamFnZ2VkJyxcbiAgICAnTVVTSUMgJiBWSUJFUycsXG4gICAgJ1doaWNoIENhbmFkaWFuIHNpbmdlci1zb25nd3JpdGVyIHdvbiBBbGJ1bSBvZiB0aGUgWWVhciBhdCB0aGUgMTk5NiBHcmFtbXlzIGZvciBoZXIgMzMtbWlsbGlvbi1zZWxsaW5nIHNtYXNoIFwiSmFnZ2VkIExpdHRsZSBQaWxsXCI/JyxcbiAgICBbJ0FsYW5pcyBNb3Jpc3NldHRlJywgJ1NoZXJ5bCBDcm93JywgJ0Zpb25hIEFwcGxlJywgJ1NhcmFoIE1jTGFjaGxhbiddLFxuICAgICdKYWdnZWQgTGl0dGxlIFBpbGwgc3Bhd25lZCBoaXRzIFwiWW91IE91Z2h0YSBLbm93XCIsIFwiSGFuZCBpbiBNeSBQb2NrZXRcIiwgYW5kIFwiSXJvbmljLlwiJyxcbiAgXSxcbiAgW1xuICAgICdtdXNpY193aGl0bmV5X2JvZHlndWFyZCcsXG4gICAgJ01VU0lDICYgVklCRVMnLFxuICAgICdXaG9zZSBwb3dlcmhvdXNlIDE5OTIgY292ZXIgb2YgRG9sbHkgUGFydG9uXFwncyBcIkkgV2lsbCBBbHdheXMgTG92ZSBZb3VcIiBzcGVudCAxNCB3ZWVrcyBhdCAjMSBvbiB0aGUgQmlsbGJvYXJkIEhvdCAxMDA/JyxcbiAgICBbJ1doaXRuZXkgSG91c3RvbicsICdNYXJpYWggQ2FyZXknLCAnQ2VsaW5lIERpb24nLCAnVG9uaSBCcmF4dG9uJ10sXG4gICAgJ1JlY29yZGVkIGZvciBUaGUgQm9keWd1YXJkLCBXaGl0bmV5IEhvdXN0b25cXCdzIHNpbmdsZSB3b24gUmVjb3JkIG9mIHRoZSBZZWFyIGF0IHRoZSAxOTk0IEdyYW1teXMuJyxcbiAgXSxcbiAgW1xuICAgICdtdXNpY19tYXJpYWhfeG1hcycsXG4gICAgJ01VU0lDICYgVklCRVMnLFxuICAgICdXaGljaCBwb3AgcG93ZXJob3VzZSByZWxlYXNlZCB0aGUgaG9saWRheSBjbGFzc2ljIFwiQWxsIEkgV2FudCBmb3IgQ2hyaXN0bWFzIElzIFlvdVwiIGluIDE5OTQgYW5kIHNjb3JlZCAxNCAjMSBoaXRzIGluIHRoZSA5MHM/JyxcbiAgICBbJ01hcmlhaCBDYXJleScsICdKYW5ldCBKYWNrc29uJywgJ01hZG9ubmEnLCAnQ2VsaW5lIERpb24nXSxcbiAgICAnTWFyaWFoIENhcmV5IGhhZCBhdCBsZWFzdCBvbmUgIzEgQmlsbGJvYXJkIEhvdCAxMDAgaGl0IGluIGV2ZXJ5IHNpbmdsZSB5ZWFyIG9mIHRoZSAxOTkwcyEnLFxuICBdLFxuICBbXG4gICAgJ211c2ljX2NlbGluZV90aXRhbmljJyxcbiAgICAnTVVTSUMgJiBWSUJFUycsXG4gICAgJ1doaWNoIENhbmFkaWFuIHZvY2FsaXN0IHNhbmcgXCJNeSBIZWFydCBXaWxsIEdvIE9uXCIsIHRoZSBPc2Nhci13aW5uaW5nIGxvdmUgdGhlbWUgZnJvbSAxOTk3XFwncyBcIlRpdGFuaWNcIj8nLFxuICAgIFsnQ2VsaW5lIERpb24nLCAnU2hhbmlhIFR3YWluJywgJ1NhcmFoIEJyaWdodG1hbicsICdCYXJicmEgU3RyZWlzYW5kJ10sXG4gICAgJ0NlbGluZSBEaW9uIHJlY29yZGVkIHRoZSBpY29uaWMgdm9jYWwgaW4gYSBzaW5nbGUgZGVtbyB0YWtlIHRoYXQgZW5kZWQgdXAgb24gdGhlIGZpbmFsIHJlbGVhc2UuJyxcbiAgXSxcbiAgW1xuICAgICdtdXNpY19icml0bmV5XzE5OTgnLFxuICAgICdNVVNJQyAmIFZJQkVTJyxcbiAgICAnV2hpY2ggdGVlbiBwb3Agc3RhciBkZWJ1dGVkIGF0ICMxIGluIGxhdGUgMTk5OCB3aXRoIFwiLi4uQmFieSBPbmUgTW9yZSBUaW1lXCI/JyxcbiAgICBbJ0JyaXRuZXkgU3BlYXJzJywgJ0NocmlzdGluYSBBZ3VpbGVyYScsICdNYW5keSBNb29yZScsICdKZXNzaWNhIFNpbXBzb24nXSxcbiAgICAnQnJpdG5leSBTcGVhcnNcXCdzIGRlYnV0IGFsYnVtIHdlbnQgMTR4IFBsYXRpbnVtIGluIHRoZSBVUyBhbmQgdXNoZXJlZCBpbiB0aGUgWTJLIHBvcCBlcmEuJyxcbiAgXSxcbiAgW1xuICAgICdtdXNpY190dXBhY19jYWxpZm9ybmlhJyxcbiAgICAnTVVTSUMgJiBWSUJFUycsXG4gICAgJ1doaWNoIFdlc3QgQ29hc3QgaGlwLWhvcCBpY29uIHRlYW1lZCB1cCB3aXRoIERyLiBEcmUgZm9yIHRoZSAxOTk1LTE5OTYgYW50aGVtIFwiQ2FsaWZvcm5pYSBMb3ZlXCI/JyxcbiAgICBbJ1R1cGFjIFNoYWt1cicsICdTbm9vcCBEb2dnJywgJ0ljZSBDdWJlJywgJ1dhcnJlbiBHJ10sXG4gICAgJ1R1cGFjXFwncyAxOTk2IGRvdWJsZSBhbGJ1bSBBbGwgRXlleiBvbiBNZSBiZWNhbWUgb25lIG9mIGhpcC1ob3BcXCdzIGZpcnN0IERpYW1vbmQtY2VydGlmaWVkIGFsYnVtcy4nLFxuICBdLFxuICBbXG4gICAgJ211c2ljX2JpZ2dpZV9qdWljeScsXG4gICAgJ01VU0lDICYgVklCRVMnLFxuICAgICdXaGljaCBCcm9va2x5biByYXBwZXIgZGVidXRlZCB3aXRoIDE5OTRcXCdzIFwiUmVhZHkgdG8gRGllXCIsIGZlYXR1cmluZyBjbGFzc2ljcyBcIkp1aWN5XCIgYW5kIFwiQmlnIFBvcHBhXCI/JyxcbiAgICBbJ1RoZSBOb3RvcmlvdXMgQi5JLkcuJywgJ05hcycsICdKYXktWicsICdMTCBDb29sIEonXSxcbiAgICAnQmlnZ2llIFNtYWxsc1xcJ3Mgc3Rvcnl0ZWxsaW5nIGhlbHBlZCByZXN0b3JlIEVhc3QgQ29hc3QgaGlwLWhvcCB0byB0aGUgdG9wIG9mIHRoZSA5MHMgY2hhcnRzLicsXG4gIF0sXG4gIFtcbiAgICAnbXVzaWNfbGF1cnluX2hpbGwnLFxuICAgICdNVVNJQyAmIFZJQkVTJyxcbiAgICAnQWZ0ZXIgc3RhcnJpbmcgd2l0aCB0aGUgRnVnZWVzLCB3aG9zZSAxOTk4IHNvbG8gbWFzdGVycGllY2UgXCJUaGUgTWlzZWR1Y2F0aW9uIG9mIExhdXJ5biBIaWxsXCIgYmVjYW1lIHRoZSBmaXJzdCBoaXAtaG9wIEFsYnVtIG9mIHRoZSBZZWFyPycsXG4gICAgWydMYXVyeW4gSGlsbCcsICdNaXNzeSBFbGxpb3R0JywgJ01hcnkgSi4gQmxpZ2UnLCAnRXJ5a2FoIEJhZHUnXSxcbiAgICAnTGF1cnluIEhpbGwgd29uIGZpdmUgR3JhbW15IEF3YXJkcyBpbiBhIHNpbmdsZSBuaWdodCBhdCB0aGUgMTk5OSBjZXJlbW9ueS4nLFxuICBdLFxuICBbXG4gICAgJ211c2ljX3NoYW5pYV90d2FpbicsXG4gICAgJ01VU0lDICYgVklCRVMnLFxuICAgICdXaGljaCBDYW5hZGlhbiBjb3VudHJ5LXBvcCBzdXBlcnN0YXIgcmVsZWFzZWQgMTk5N1xcJ3MgXCJDb21lIE9uIE92ZXJcIiwgdGhlIGJlc3Qtc2VsbGluZyBzdHVkaW8gYWxidW0gYnkgYSBmZW1hbGUgYXJ0aXN0IGV2ZXI/JyxcbiAgICBbJ1NoYW5pYSBUd2FpbicsICdGYWl0aCBIaWxsJywgJ1JlYmEgTWNFbnRpcmUnLCAnTGVBbm4gUmltZXMnXSxcbiAgICAnQ29tZSBPbiBPdmVyIGZlYXR1cmVkIGNyb3Nzb3ZlciBzbWFzaGVzIFwiTWFuISBJIEZlZWwgTGlrZSBhIFdvbWFuIVwiIGFuZCBcIllvdVxcJ3JlIFN0aWxsIHRoZSBPbmUuXCInLFxuICBdLFxuICBbXG4gICAgJ211c2ljX210dl91bnBsdWdnZWQnLFxuICAgICdNVVNJQyAmIFZJQkVTJyxcbiAgICAnV2hpY2ggMTk5MHMgY2FibGUgdGVsZXZpc2lvbiBjb25jZXJ0IHNlcmllcyBzdHJpcHBlZCByb2NrIGJhbmRzIGRvd24gdG8gYWNvdXN0aWMgZ3VpdGFycyBhbmQgaW50aW1hdGUgc3R1ZGlvIHNldHM/JyxcbiAgICBbJ01UViBVbnBsdWdnZWQnLCAnVkgxIFN0b3J5dGVsbGVycycsICdUb3RhbCBSZXF1ZXN0IExpdmUnLCAnUG9wLVVwIFZpZGVvJ10sXG4gICAgJ05pcnZhbmEsIEVyaWMgQ2xhcHRvbiwgUGVhcmwgSmFtLCBhbmQgTWFyaWFoIENhcmV5IGFsbCBkZWxpdmVyZWQgbGVnZW5kYXJ5IE1UViBVbnBsdWdnZWQgc2V0cy4nLFxuICBdLFxuICBbXG4gICAgJ211c2ljX2RyX2RyZV9jaHJvbmljJyxcbiAgICAnTVVTSUMgJiBWSUJFUycsXG4gICAgJ1doaWNoIDE5OTIgRHIuIERyZSBzb2xvIGFsYnVtIHBvcHVsYXJpemVkIEctZnVuayBhbmQgaW50cm9kdWNlZCBhIHlvdW5nIFNub29wIERvZ2cgdG8gdGhlIHdvcmxkPycsXG4gICAgWydUaGUgQ2hyb25pYycsICdEb2dneXN0eWxlJywgJzIwMDEnLCAnSWxsbWF0aWMnXSxcbiAgICAnVGhlIENocm9uaWNcXCdzIHN5bnRoLWhlYXZ5IFdlc3QgQ29hc3QgcHJvZHVjdGlvbiByZXNoYXBlZCAxOTkwcyBoaXAtaG9wLicsXG4gIF0sXG4gIFtcbiAgICAnbXVzaWNfc2FudGFuYV9zbW9vdGgnLFxuICAgICdNVVNJQyAmIFZJQkVTJyxcbiAgICAnV2hpY2ggMTk5OSBjb21lYmFjayBjb2xsYWJvcmF0aW9uIGJldHdlZW4gQ2FybG9zIFNhbnRhbmEgYW5kIFJvYiBUaG9tYXMgc3BlbnQgMTIgd2Vla3MgYXQgIzEgb24gdGhlIEJpbGxib2FyZCBIb3QgMTAwPycsXG4gICAgWydTbW9vdGgnLCAnTGl2aW5cXCcgbGEgVmlkYSBMb2NhJywgJ01hbWJvIE5vLiA1JywgJ01hcmlhIE1hcmlhJ10sXG4gICAgJ1NhbnRhbmFcXCdzIFN1cGVybmF0dXJhbCBzd2VwdCA5IEdyYW1teSBBd2FyZHMsIGluY2x1ZGluZyBBbGJ1bSBhbmQgUmVjb3JkIG9mIHRoZSBZZWFyLicsXG4gIF0sXG5cbiAgLy8gPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PVxuICAvLyA5MHMgU1BPUlRTICgzNiBuZXcgcXVlc3Rpb25zKVxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIFtcbiAgICAnc3BvcnRfYmFycnlfc2FuZGVycycsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdXaGljaCBlbHVzaXZlIERldHJvaXQgTGlvbnMgcnVubmluZyBiYWNrIHJ1c2hlZCBmb3IgMiwwNTMgeWFyZHMgaW4gMTk5NyBhbmQgd29uIE5GTCBNVlAgYmVmb3JlIHJldGlyaW5nIGluIDE5OTk/JyxcbiAgICBbJ0JhcnJ5IFNhbmRlcnMnLCAnRW1taXR0IFNtaXRoJywgJ1RlcnJlbGwgRGF2aXMnLCAnTWFyc2hhbGwgRmF1bGsnXSxcbiAgICAnQmFycnkgU2FuZGVycyBtYWRlIHRoZSBQcm8gQm93bCBpbiBhbGwgMTAgb2YgaGlzIE5GTCBzZWFzb25zICgxOTg5LTE5OTgpLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfYnJldHRfZmF2cmUnLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnV2hpY2ggR3JlZW4gQmF5IFBhY2tlcnMgcXVhcnRlcmJhY2sgd29uIGFuIHVucHJlY2VkZW50ZWQgdGhyZWUgY29uc2VjdXRpdmUgTkZMIE1WUCBhd2FyZHMgZnJvbSAxOTk1IHRvIDE5OTc/JyxcbiAgICBbJ0JyZXR0IEZhdnJlJywgJ1N0ZXZlIFlvdW5nJywgJ0pvaG4gRWx3YXknLCAnRGFuIE1hcmlubyddLFxuICAgICdCcmV0dCBGYXZyZSBhbHNvIGxlZCBHcmVlbiBCYXkgdG8gdmljdG9yeSBpbiBTdXBlciBCb3dsIFhYWEkgaW4gSmFudWFyeSAxOTk3LicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfam9obl9lbHdheScsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdXaGljaCBEZW52ZXIgQnJvbmNvcyBxdWFydGVyYmFjayByZXRpcmVkIG9uIHRvcCBhZnRlciB3aW5uaW5nIGJhY2stdG8tYmFjayBTdXBlciBCb3dscyBYWFhJSSBhbmQgWFhYSUlJIGluIDE5OTggYW5kIDE5OTk/JyxcbiAgICBbJ0pvaG4gRWx3YXknLCAnVHJveSBBaWttYW4nLCAnSmltIEtlbGx5JywgJ1dhcnJlbiBNb29uJ10sXG4gICAgJ0Vsd2F5IHdhcyBuYW1lZCBTdXBlciBCb3dsIFhYWElJSSBNVlAgaW4gaGlzIGZpbmFsIE5GTCBnYW1lLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfYmlsbHNfZm91cicsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdXaGljaCBBRkMgdGVhbSBtYWRlIE5GTCBoaXN0b3J5IGJ5IHJlYWNoaW5nIGZvdXIgY29uc2VjdXRpdmUgU3VwZXIgQm93bHMgZnJvbSB0aGUgMTk5MCB0byAxOTkzIHNlYXNvbnM/JyxcbiAgICBbJ0J1ZmZhbG8gQmlsbHMnLCAnTWlhbWkgRG9scGhpbnMnLCAnUGl0dHNidXJnaCBTdGVlbGVycycsICdLYW5zYXMgQ2l0eSBDaGllZnMnXSxcbiAgICAnTGVkIGJ5IEppbSBLZWxseSwgVGh1cm1hbiBUaG9tYXMsIGFuZCBCcnVjZSBTbWl0aCwgQnVmZmFsb1xcJ3MgZm91ciBzdHJhaWdodCBBRkMgdGl0bGVzIHJlbWFpbnMgdW5tYXRjaGVkLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfeWFua2Vlc19keW5hc3R5JyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ01hbmFnZWQgYnkgSm9lIFRvcnJlLCB3aGljaCBNTEIgZnJhbmNoaXNlIHdvbiB0aHJlZSBXb3JsZCBTZXJpZXMgdGl0bGVzIGluIGZvdXIgeWVhcnMgKDE5OTYsIDE5OTgsIDE5OTkpPycsXG4gICAgWydOZXcgWW9yayBZYW5rZWVzJywgJ0F0bGFudGEgQnJhdmVzJywgJ1Rvcm9udG8gQmx1ZSBKYXlzJywgJ0Zsb3JpZGEgTWFybGlucyddLFxuICAgICdUaGUgMTk5OCBZYW5rZWVzIHdvbiAxMTQgcmVndWxhci1zZWFzb24gZ2FtZXMgYW5kIHN3ZXB0IHRoZSBQYWRyZXMgaW4gdGhlIFdvcmxkIFNlcmllcy4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X2JsdWVfamF5cycsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdKb2UgQ2FydGVyXFwncyBkcmFtYXRpYyAxOTkzIHdhbGstb2ZmIGhvbWUgcnVuIGdhdmUgd2hpY2ggQ2FuYWRpYW4gTUxCIHRlYW0gYmFjay10by1iYWNrIFdvcmxkIFNlcmllcyB0aXRsZXM/JyxcbiAgICBbJ1Rvcm9udG8gQmx1ZSBKYXlzJywgJ01vbnRyZWFsIEV4cG9zJywgJ1NlYXR0bGUgTWFyaW5lcnMnLCAnTWlubmVzb3RhIFR3aW5zJ10sXG4gICAgJ1wiVG91Y2ggXFwnZW0gYWxsLCBKb2UhXCIgY2xpbmNoZWQgVG9yb250b1xcJ3MgMTk5Mi0xOTkzIGNoYW1waW9uc2hpcCByZXBlYXQuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9tY2d3aXJlX3Nvc2EnLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnSW4gdGhlIHN1bW1lciBvZiAxOTk4LCBNYXJrIE1jR3dpcmUgYW5kIHdoaWNoIENoaWNhZ28gQ3VicyBzbHVnZ2VyIGNhcHRpdmF0ZWQgYmFzZWJhbGwgYnkgY2hhc2luZyBSb2dlciBNYXJpc1xcJ3MgNjEgaG9tZSBydW4gcmVjb3JkPycsXG4gICAgWydTYW1teSBTb3NhJywgJ0JhcnJ5IEJvbmRzJywgJ0tlbiBHcmlmZmV5IEpyLicsICdGcmFuayBUaG9tYXMnXSxcbiAgICAnTWNHd2lyZSBmaW5pc2hlZCAxOTk4IHdpdGggNzAgaG9tZSBydW5zIHdoaWxlIFNhbW15IFNvc2EgaGl0IDY2IGFuZCB3b24gTkwgTVZQLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfaGFrZWVtX3JvY2tldHMnLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnRHVyaW5nIE1pY2hhZWwgSm9yZGFuXFwncyBiYXNlYmFsbCBoaWF0dXMsIEhha2VlbSBPbGFqdXdvbiBsZWQgd2hpY2ggTkJBIHRlYW0gdG8gYmFjay10by1iYWNrIGNoYW1waW9uc2hpcHMgaW4gMTk5NCBhbmQgMTk5NT8nLFxuICAgIFsnSG91c3RvbiBSb2NrZXRzJywgJ05ldyBZb3JrIEtuaWNrcycsICdPcmxhbmRvIE1hZ2ljJywgJ1V0YWggSmF6eiddLFxuICAgICdIYWtlZW0gXCJUaGUgRHJlYW1cIiBPbGFqdXdvbiB3b24gRmluYWxzIE1WUCBpbiBib3RoIDE5OTQgYW5kIDE5OTUuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9zaGFxX2RyYWZ0JyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0luIDE5OTIsIHdoaWNoIE5CQSBmcmFuY2hpc2UgZHJhZnRlZCB0b3dlcmluZyBMU1UgY2VudGVyIFNoYXF1aWxsZSBPXFwnTmVhbCAjMSBvdmVyYWxsPycsXG4gICAgWydPcmxhbmRvIE1hZ2ljJywgJ0xvcyBBbmdlbGVzIExha2VycycsICdNaWFtaSBIZWF0JywgJ0NoYXJsb3R0ZSBIb3JuZXRzJ10sXG4gICAgJ1NoYXEgd29uIDE5OTMgUm9va2llIG9mIHRoZSBZZWFyIGFuZCBsZWQgT3JsYW5kbyB0byB0aGUgMTk5NSBOQkEgRmluYWxzIGJlZm9yZSBqb2luaW5nIHRoZSBMYWtlcnMgaW4gMTk5Ni4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X3NwdXJzXzE5OTknLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnVHdpbiBUb3dlcnMgVGltIER1bmNhbiBhbmQgRGF2aWQgUm9iaW5zb24gbGVkIHdoaWNoIE5CQSB0ZWFtIHRvIGl0cyBmaXJzdCBjaGFtcGlvbnNoaXAgaW4gdGhlIGxvY2tvdXQtc2hvcnRlbmVkIDE5OTkgc2Vhc29uPycsXG4gICAgWydTYW4gQW50b25pbyBTcHVycycsICdJbmRpYW5hIFBhY2VycycsICdQb3J0bGFuZCBUcmFpbCBCbGF6ZXJzJywgJ01pYW1pIEhlYXQnXSxcbiAgICAnU2Vjb25kLXllYXIgZm9yd2FyZCBUaW0gRHVuY2FuIHdhcyBuYW1lZCAxOTk5IE5CQSBGaW5hbHMgTVZQLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfd25iYV9kZWJ1dCcsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdJbiAxOTk3LCB3aGljaCBuZXcgcHJvZmVzc2lvbmFsIHdvbWVuXFwncyBzcG9ydHMgbGVhZ3VlIHRpcHBlZCBvZmYgaXRzIGluYXVndXJhbCBzZWFzb24sIHdpdGggdGhlIEhvdXN0b24gQ29tZXRzIHdpbm5pbmcgdGhlIGZpcnN0IHRpdGxlPycsXG4gICAgWydXTkJBJywgJ05XU0wnLCAnV1RBJywgJ0xQR0EnXSxcbiAgICAnQ3ludGhpYSBDb29wZXIsIFNoZXJ5bCBTd29vcGVzLCBhbmQgVGluYSBUaG9tcHNvbiBwb3dlcmVkIEhvdXN0b24gdG8gZm91ciBzdHJhaWdodCBlYXJseSBXTkJBIHRpdGxlcy4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X3BldGVfc2FtcHJhcycsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdXaGljaCBBbWVyaWNhbiB0ZW5uaXMgc3RhciB3b24gc2l4IFdpbWJsZWRvbiBtZW5cXCdzIHNpbmdsZXMgdGl0bGVzIGR1cmluZyB0aGUgMTk5MHMgYW5kIGZpbmlzaGVkIHllYXItZW5kICMxIHNpeCBzdHJhaWdodCB0aW1lcz8nLFxuICAgIFsnUGV0ZSBTYW1wcmFzJywgJ0FuZHJlIEFnYXNzaScsICdKaW0gQ291cmllcicsICdCb3JpcyBCZWNrZXInXSxcbiAgICAnU2FtcHJhc1xcJ3Mgcml2YWxyaWVzIHdpdGggQW5kcmUgQWdhc3NpIGRlZmluZWQgMTk5MHMgbWVuXFwncyB0ZW5uaXMuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9hbmRyZV9hZ2Fzc2knLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnS25vd24gZWFybHkgaW4gdGhlIGRlY2FkZSBmb3IgaGlzIG5lb24gc2hvcnRzIGFuZCBmbG93aW5nIGhhaXIsIHdoaWNoIHRlbm5pcyBzdGFyIGNvbXBsZXRlZCB0aGUgQ2FyZWVyIEdyYW5kIFNsYW0gYXQgdGhlIDE5OTkgRnJlbmNoIE9wZW4/JyxcbiAgICBbJ0FuZHJlIEFnYXNzaScsICdQZXRlIFNhbXByYXMnLCAnTWljaGFlbCBDaGFuZycsICdTdGVmYW4gRWRiZXJnJ10sXG4gICAgJ0FnYXNzaSBhbHNvIHdvbiBPbHltcGljIGdvbGQgaW4gbWVuXFwncyBzaW5nbGVzIGF0IHRoZSAxOTk2IEF0bGFudGEgR2FtZXMuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9tYXJpb19sZW1pZXV4JyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0NhcHRhaW4gTWFyaW8gTGVtaWV1eCBhbmQgeW91bmcgc3RhciBKYXJvbWlyIEphZ3IgbGVkIHdoaWNoIE5ITCB0ZWFtIHRvIGJhY2stdG8tYmFjayBTdGFubGV5IEN1cHMgaW4gMTk5MSBhbmQgMTk5Mj8nLFxuICAgIFsnUGl0dHNidXJnaCBQZW5ndWlucycsICdEZXRyb2l0IFJlZCBXaW5ncycsICdDb2xvcmFkbyBBdmFsYW5jaGUnLCAnTW9udHJlYWwgQ2FuYWRpZW5zJ10sXG4gICAgJ0xlbWlldXggd29uIHRoZSBDb25uIFNteXRoZSBUcm9waHkgYXMgcGxheW9mZiBNVlAgaW4gYm90aCAxOTkxIGFuZCAxOTkyLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfcmFuZ2Vyc18xOTk0JyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0luIEp1bmUgMTk5NCwgTWFyayBNZXNzaWVyIGd1YXJhbnRlZWQgdmljdG9yeSBhbmQgZW5kZWQgYSA1NC15ZWFyIFN0YW5sZXkgQ3VwIGRyb3VnaHQgZm9yIHdoaWNoIE5ITCBmcmFuY2hpc2U/JyxcbiAgICBbJ05ldyBZb3JrIFJhbmdlcnMnLCAnQ2hpY2FnbyBCbGFja2hhd2tzJywgJ0Jvc3RvbiBCcnVpbnMnLCAnVG9yb250byBNYXBsZSBMZWFmcyddLFxuICAgICdUaGUgUmFuZ2VycyBkZWZlYXRlZCB0aGUgVmFuY291dmVyIENhbnVja3MgaW4gYSB0aHJpbGxpbmcgc2V2ZW4tZ2FtZSAxOTk0IFN0YW5sZXkgQ3VwIEZpbmFsLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfcmVkX3dpbmdzXzk3Xzk4JyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0NvYWNoZWQgYnkgU2NvdHR5IEJvd21hbiBhbmQgY2FwdGFpbmVkIGJ5IFN0ZXZlIFl6ZXJtYW4sIHdoaWNoIE5ITCB0ZWFtIHdvbiBiYWNrLXRvLWJhY2sgU3RhbmxleSBDdXBzIGluIDE5OTcgYW5kIDE5OTg/JyxcbiAgICBbJ0RldHJvaXQgUmVkIFdpbmdzJywgJ05ldyBKZXJzZXkgRGV2aWxzJywgJ0RhbGxhcyBTdGFycycsICdQaGlsYWRlbHBoaWEgRmx5ZXJzJ10sXG4gICAgJ0RldHJvaXRcXCdzIDE5OTcgdGl0bGUgc25hcHBlZCBhIDQyLXllYXIgY2hhbXBpb25zaGlwIGRyb3VnaHQgaW4gSG9ja2V5dG93bi4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X2J1c3Rlcl9kb3VnbGFzJyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0luIEZlYnJ1YXJ5IDE5OTAgaW4gVG9reW8sIHdoaWNoIDQyLXRvLTEgdW5kZXJkb2cgcHVsbGVkIG9mZiBib3hpbmdcXCdzIGJpZ2dlc3QgdXBzZXQgYnkga25vY2tpbmcgb3V0IHVuYmVhdGVuIE1pa2UgVHlzb24/JyxcbiAgICBbJ0phbWVzIFwiQnVzdGVyXCIgRG91Z2xhcycsICdFdmFuZGVyIEhvbHlmaWVsZCcsICdMZW5ub3ggTGV3aXMnLCAnUmlkZGljayBCb3dlJ10sXG4gICAgJ0J1c3RlciBEb3VnbGFzXFwncyAxMHRoLXJvdW5kIGtub2Nrb3V0IG9mIE1pa2UgVHlzb24gc2hvY2tlZCB0aGUgc3BvcnRzIHdvcmxkLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfZ2VvcmdlX2ZvcmVtYW4nLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnSW4gTm92ZW1iZXIgMTk5NCwgd2hvIGJlY2FtZSB0aGUgb2xkZXN0IGhlYXZ5d2VpZ2h0IGJveGluZyBjaGFtcGlvbiBpbiBoaXN0b3J5IGF0IGFnZSA0NSBieSBrbm9ja2luZyBvdXQgTWljaGFlbCBNb29yZXI/JyxcbiAgICBbJ0dlb3JnZSBGb3JlbWFuJywgJ0xhcnJ5IEhvbG1lcycsICdFdmFuZGVyIEhvbHlmaWVsZCcsICdNaWtlIFR5c29uJ10sXG4gICAgJ0ZvcmVtYW4gcmVnYWluZWQgdGhlIGhlYXZ5d2VpZ2h0IHRpdGxlIDIwIHllYXJzIGFmdGVyIGxvc2luZyBpdCB0byBNdWhhbW1hZCBBbGkgaW4gMTk3NC4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X2ZyYW5jZV8xOTk4JyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0xlZCBieSBaaW5lZGluZSBaaWRhbmVcXCdzIHR3byBoZWFkZWQgZ29hbHMgaW4gdGhlIGZpbmFsLCB3aGljaCBob3N0IG5hdGlvbiB3b24gdGhlIDE5OTggRklGQSBXb3JsZCBDdXA/JyxcbiAgICBbJ0ZyYW5jZScsICdCcmF6aWwnLCAnQ3JvYXRpYScsICdOZXRoZXJsYW5kcyddLFxuICAgICdGcmFuY2UgZGVmZWF0ZWQgZGVmZW5kaW5nIGNoYW1waW9ucyBCcmF6aWwgMy0wIGF0IHRoZSBTdGFkZSBkZSBGcmFuY2UgaW4gUGFyaXMuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9tYW5fdXRkX3RyZWJsZScsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdJbiBNYXkgMTk5OSwgd2hpY2ggRW5nbGlzaCBzb2NjZXIgY2x1YiBjb21wbGV0ZWQgYW4gaWNvbmljIFRyZWJsZSBieSBzY29yaW5nIHR3byBzdG9wcGFnZS10aW1lIGdvYWxzIHRvIHdpbiB0aGUgVUVGQSBDaGFtcGlvbnMgTGVhZ3VlPycsXG4gICAgWydNYW5jaGVzdGVyIFVuaXRlZCcsICdBcnNlbmFsJywgJ0xpdmVycG9vbCcsICdDaGVsc2VhJ10sXG4gICAgJ1RlZGR5IFNoZXJpbmdoYW0gYW5kIE9sZSBHdW5uYXIgU29sc2tqYWVyIHN0dW5uZWQgQmF5ZXJuIE11bmljaCBpbiBCYXJjZWxvbmEgdW5kZXIgU2lyIEFsZXggRmVyZ3Vzb24uJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9taWNoYWVsX2pvaG5zb24nLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnV2VhcmluZyBmbGFzaHkgZ29sZGVuIHNwaWtlcyBhdCB0aGUgMTk5NiBBdGxhbnRhIE9seW1waWNzLCBNaWNoYWVsIEpvaG5zb24gYmVjYW1lIHRoZSBmaXJzdCBtYW4gdG8gd2luIGdvbGQgaW4gYm90aCB0aGUgNDAwbSBhbmQgd2hhdCBzcHJpbnQ/JyxcbiAgICBbJ1RoZSAyMDBtJywgJ1RoZSAxMDBtJywgJ1RoZSA4MDBtJywgJ1RoZSAxMTBtIGh1cmRsZXMnXSxcbiAgICAnSm9obnNvblxcJ3MgMTkuMzItc2Vjb25kIDIwMG0gd29ybGQgcmVjb3JkIHN0b29kIGZvciAxMiB5ZWFycy4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X2tlcnJpX3N0cnVnJyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0F0IHRoZSAxOTk2IE9seW1waWNzLCB3aGljaCBVUyBneW1uYXN0IGxhbmRlZCBhIGNsdXRjaCB2YXVsdCBvbiBhbiBpbmp1cmVkIGFua2xlIHRvIHNlYWwgZ29sZCBmb3IgdGhlIFwiTWFnbmlmaWNlbnQgU2V2ZW5cIj8nLFxuICAgIFsnS2VycmkgU3RydWcnLCAnU2hhbm5vbiBNaWxsZXInLCAnRG9taW5pcXVlIERhd2VzJywgJ0RvbWluaXF1ZSBNb2NlYW51J10sXG4gICAgJ0NvYWNoIEJlbGEgS2Fyb2x5aSBmYW1vdXNseSBjYXJyaWVkIEtlcnJpIFN0cnVnIHRvIHRoZSBtZWRhbCBwb2RpdW0gYWZ0ZXJ3YXJkLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfbGlsbGVoYW1tZXJfMTk5NCcsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdCZWNhdXNlIHRoZSBJT0Mgc3RhZ2dlcmVkIFN1bW1lciBhbmQgV2ludGVyIEdhbWVzLCB3aGljaCBOb3J3ZWdpYW4gdG93biBob3N0ZWQgdGhlIDE5OTQgV2ludGVyIE9seW1waWNzIGp1c3QgdHdvIHllYXJzIGFmdGVyIEFsYmVydHZpbGxlPycsXG4gICAgWydMaWxsZWhhbW1lcicsICdOYWdhbm8nLCAnQ2FsZ2FyeScsICdPc2xvJ10sXG4gICAgJ0xpbGxlaGFtbWVyIDE5OTQgd2FzIHdpZGVseSBwcmFpc2VkIGFzIG9uZSBvZiB0aGUgbW9zdCBwaWN0dXJlc3F1ZSBXaW50ZXIgT2x5bXBpY3MgZXZlci4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X25hZ2Fub18xOTk4JyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ1doaWNoIEphcGFuZXNlIGNpdHkgaG9zdGVkIHRoZSAxOTk4IFdpbnRlciBPbHltcGljcywgd2hlcmUgc25vd2JvYXJkaW5nIG1hZGUgaXRzIG9mZmljaWFsIE9seW1waWMgZGVidXQ/JyxcbiAgICBbJ05hZ2FubycsICdTYXBwb3JvJywgJ1Rva3lvJywgJ09zYWthJ10sXG4gICAgJzE5OTggd2FzIGFsc28gdGhlIGZpcnN0IFdpbnRlciBPbHltcGljcyB0byBpbmNsdWRlIHdvbWVuXFwncyBpY2UgaG9ja2V5LCB3b24gYnkgVGVhbSBVU0EuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF90b255X2hhd2tfOTAwJyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0F0IHRoZSAxOTk5IFggR2FtZXMgaW4gU2FuIEZyYW5jaXNjbywgc2thdGVib2FyZGluZyBsZWdlbmQgVG9ueSBIYXdrIGJlY2FtZSB0aGUgZmlyc3QgcGVyc29uIHRvIGxhbmQgd2hhdCBkaXp6eWluZyB2ZXJ0IHRyaWNrPycsXG4gICAgWydUaGUgOTAwJywgJ1RoZSAxMDgwJywgJ1RoZSBEb3VibGUgQmFja2ZsaXAnLCAnVGhlIEtpY2tmbGlwIDcyMCddLFxuICAgICdIYXdrIHNwdW4gdHdvLWFuZC1hLWhhbGYgZnVsbCByb3RhdGlvbnMgaW4gbWlkYWlyIG9uIGhpcyAxMXRoIGF0dGVtcHQgdG8gd2lsZCBjcm93ZCBjaGVlcnMuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF94X2dhbWVzXzE5OTUnLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnTGF1bmNoZWQgYnkgRVNQTiBpbiBSaG9kZSBJc2xhbmQgaW4gMTk5NSBhcyB0aGUgXCJFeHRyZW1lIEdhbWVzXCIsIHdoYXQgYW5udWFsIGFjdGlvbi1zcG9ydHMgc2hvd2Nhc2UgYmVjYW1lIGEgOTBzIHBoZW5vbWVub24/JyxcbiAgICBbJ1RoZSBYIEdhbWVzJywgJ1RoZSBHcmF2aXR5IEN1cCcsICdUaGUgUmFkaWNhbCBPcGVuJywgJ1RoZSBOaXRybyBHYW1lcyddLFxuICAgICdTa2F0ZWJvYXJkaW5nLCBCTVgsIGJ1bmdlZSBqdW1waW5nLCBhbmQgaW5saW5lIHNrYXRpbmcgdG9vayBjZW50ZXIgc3RhZ2UgYXQgdGhlIGZpcnN0IFggR2FtZXMuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9qZWZmX2dvcmRvbicsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdEcml2aW5nIHRoZSByYWluYm93LXN0cmlwZWQgIzI0IENoZXZyb2xldCwgd2hpY2ggeW91bmcgTkFTQ0FSIHN0YXIgd29uIHRocmVlIEN1cCBTZXJpZXMgdGl0bGVzIGluIDE5OTUsIDE5OTcsIGFuZCAxOTk4PycsXG4gICAgWydKZWZmIEdvcmRvbicsICdEYWxlIEVhcm5oYXJkdCcsICdSdXN0eSBXYWxsYWNlJywgJ1RlcnJ5IExhYm9udGUnXSxcbiAgICAnSmVmZiBHb3Jkb24gaGVscGVkIHByb3BlbCBOQVNDQVIgaW50byBtYWluc3RyZWFtIDE5OTBzIHBvcCBjdWx0dXJlLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfZGFsZV9lYXJuaGFyZHRfOTgnLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnSW4gRmVicnVhcnkgMTk5OCwgTkFTQ0FSIGxlZ2VuZCBEYWxlIEVhcm5oYXJkdCBmaW5hbGx5IHdvbiB3aGljaCBjcm93bi1qZXdlbCByYWNlIG9uIGhpcyAyMHRoIGF0dGVtcHQ/JyxcbiAgICBbJ1RoZSBEYXl0b25hIDUwMCcsICdUaGUgSW5kaWFuYXBvbGlzIDUwMCcsICdUaGUgQnJpY2t5YXJkIDQwMCcsICdUaGUgQ29jYS1Db2xhIDYwMCddLFxuICAgICdFdmVyeSBjcmV3IG1lbWJlciBhbG9uZyBwaXQgcm9hZCBsaW5lZCB1cCB0byBoaWdoLWZpdmUgRWFybmhhcmR0IGFmdGVyIGhpcyBsb25nLWF3YWl0ZWQgRGF5dG9uYSA1MDAgd2luLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfbWljaGFlbF9zY2h1bWFjaGVyJyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0RyaXZpbmcgZm9yIEJlbmV0dG9uLCB3aGljaCBHZXJtYW4gRm9ybXVsYSAxIGRyaXZlciB3b24gaGlzIGZpcnN0IHR3byBXb3JsZCBDaGFtcGlvbnNoaXBzIGluIDE5OTQgYW5kIDE5OTU/JyxcbiAgICBbJ01pY2hhZWwgU2NodW1hY2hlcicsICdBeXJ0b24gU2VubmEnLCAnRGFtb24gSGlsbCcsICdNaWthIEhha2tpbmVuJ10sXG4gICAgJ1NjaHVtYWNoZXIgbGF0ZXIgbW92ZWQgdG8gRmVycmFyaSBpbiAxOTk2LCBsYXlpbmcgdGhlIGdyb3VuZHdvcmsgZm9yIGhpcyAyMDAwcyBkeW5hc3R5LicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfYnJhdmVzXzE5OTUnLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnUG93ZXJlZCBieSBIYWxsIG9mIEZhbWUgcGl0Y2hlcnMgR3JlZyBNYWRkdXgsIFRvbSBHbGF2aW5lLCBhbmQgSm9obiBTbW9sdHosIHdoaWNoIHRlYW0gd29uIHRoZSAxOTk1IFdvcmxkIFNlcmllcz8nLFxuICAgIFsnQXRsYW50YSBCcmF2ZXMnLCAnQ2xldmVsYW5kIEluZGlhbnMnLCAnQ2luY2lubmF0aSBSZWRzJywgJ1NhbiBEaWVnbyBQYWRyZXMnXSxcbiAgICAnVGhlIEJyYXZlcyB3b24gYW4gYXN0b25pc2hpbmcgMTQgY29uc2VjdXRpdmUgZGl2aXNpb24gdGl0bGVzIHN0YXJ0aW5nIGluIDE5OTEuJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF9jaHJpc3RpYW5fbGFldHRuZXInLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnSW4gdGhlIDE5OTIgTkNBQSBUb3VybmFtZW50IEVhc3QgUmVnaW9uYWwgRmluYWwsIHdoaWNoIER1a2Ugc3RhciBoaXQgXCJUaGUgU2hvdFwiIGF0IHRoZSBidXp6ZXIgdG8gYmVhdCBLZW50dWNreSBpbiBvdmVydGltZT8nLFxuICAgIFsnQ2hyaXN0aWFuIExhZXR0bmVyJywgJ0dyYW50IEhpbGwnLCAnQm9iYnkgSHVybGV5JywgJ0NocmlzIFdlYmJlciddLFxuICAgICdMYWV0dG5lciB3YXMgYWxzbyB0aGUgc29sZSBjb2xsZWdlIHBsYXllciBzZWxlY3RlZCBmb3IgdGhlIDE5OTIgVVNBIE9seW1waWMgRHJlYW0gVGVhbS4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X2ZhYl9maXZlJyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ1dlYXJpbmcgYmFnZ3kgc2hvcnRzIGFuZCBibGFjayBzb2NrcywgQ2hyaXMgV2ViYmVyLCBKYWxlbiBSb3NlLCBhbmQgSnV3YW4gSG93YXJkIGxlZCB3aGljaCBjb2xsZWdlIGJhc2tldGJhbGwgdGVhbSBrbm93biBhcyB0aGUgXCJGYWIgRml2ZVwiPycsXG4gICAgWydNaWNoaWdhbiBXb2x2ZXJpbmVzJywgJ1VOTFYgUnVubmluXFwnIFJlYmVscycsICdOb3J0aCBDYXJvbGluYSBUYXIgSGVlbHMnLCAnS2VudHVja3kgV2lsZGNhdHMnXSxcbiAgICAnTWljaGlnYW5cXCdzIGFsbC1mcmVzaG1hbiBzdGFydGluZyBsaW5ldXAgcmVhY2hlZCBiYWNrLXRvLWJhY2sgTkNBQSBDaGFtcGlvbnNoaXAgZ2FtZXMgaW4gMTk5MiBhbmQgMTk5My4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X2RlaW9uX3NhbmRlcnMnLFxuICAgICc5MHMgU1BPUlRTJyxcbiAgICAnV2hpY2ggZWxlY3RyaWZ5aW5nIHR3by1zcG9ydCA5MHMgc3RhciBuaWNrbmFtZWQgXCJQcmltZSBUaW1lXCIgcGxheWVkIGluIGJvdGggYSBXb3JsZCBTZXJpZXMgKDE5OTIpIGFuZCB0d28gU3VwZXIgQm93bHM/JyxcbiAgICBbJ0RlaW9uIFNhbmRlcnMnLCAnQm8gSmFja3NvbicsICdCcmlhbiBKb3JkYW4nLCAnRGFubnkgQWluZ2UnXSxcbiAgICAnRGVpb24gU2FuZGVycyB3b24gYmFjay10by1iYWNrIFN1cGVyIEJvd2xzIHdpdGggdGhlIDQ5ZXJzIChYWElYKSBhbmQgQ293Ym95cyAoWFhYKS4nLFxuICBdLFxuICBbXG4gICAgJ3Nwb3J0X3N0ZXZlX3lvdW5nJyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0luIFN1cGVyIEJvd2wgWFhJWCAoSmFudWFyeSAxOTk1KSwgd2hpY2ggNDllcnMgcXVhcnRlcmJhY2sgdGhyZXcgYSBTdXBlciBCb3dsIHJlY29yZCBzaXggdG91Y2hkb3duIHBhc3Nlcz8nLFxuICAgIFsnU3RldmUgWW91bmcnLCAnSm9lIE1vbnRhbmEnLCAnVHJveSBBaWttYW4nLCAnRHJldyBCbGVkc29lJ10sXG4gICAgJ1N0ZXZlIFlvdW5nIGZhbW91c2x5IHNob3V0ZWQgXCJHZXQgdGhlIG1vbmtleSBvZmYgbXkgYmFjayFcIiBhZnRlciBsZWFkaW5nIFNhbiBGcmFuY2lzY28gdG8gYSA0OS0yNiB3aW4uJyxcbiAgXSxcbiAgW1xuICAgICdzcG9ydF90YXJhX2xpcGluc2tpJyxcbiAgICAnOTBzIFNQT1JUUycsXG4gICAgJ0F0IGFnZSAxNSwgd2hvIGJlY2FtZSB0aGUgeW91bmdlc3QgaW5kaXZpZHVhbCBXaW50ZXIgT2x5bXBpYyBnb2xkIG1lZGFsaXN0IGluIGZpZ3VyZSBza2F0aW5nIGF0IHRoZSAxOTk4IE5hZ2FubyBHYW1lcz8nLFxuICAgIFsnVGFyYSBMaXBpbnNraScsICdNaWNoZWxsZSBLd2FuJywgJ0tyaXN0aSBZYW1hZ3VjaGknLCAnT2tzYW5hIEJhaXVsJ10sXG4gICAgJ0xpcGluc2tpIGVkZ2VkIHRlYW1tYXRlIE1pY2hlbGxlIEt3YW4gaW4gYSB0aHJpbGxpbmcgMTk5OCBmcmVlIHNrYXRlLicsXG4gIF0sXG4gIFtcbiAgICAnc3BvcnRfcmVnZ2llX21pbGxlcicsXG4gICAgJzkwcyBTUE9SVFMnLFxuICAgICdEdXJpbmcgdGhlIDE5OTUgTkJBIFBsYXlvZmZzIGF0IE1hZGlzb24gU3F1YXJlIEdhcmRlbiwgd2hpY2ggSW5kaWFuYSBQYWNlcnMgc2hhcnBzaG9vdGVyIHN0dW5uZWQgdGhlIEtuaWNrcyB3aXRoIDggcG9pbnRzIGluIDguOSBzZWNvbmRzPycsXG4gICAgWydSZWdnaWUgTWlsbGVyJywgJ1JheSBBbGxlbicsICdKb2huIFN0YXJrcycsICdTY290dGllIFBpcHBlbiddLFxuICAgICdSZWdnaWUgTWlsbGVyXFwncyByYXBpZC1maXJlIDgtcG9pbnQgYnVyc3QgaW4gR2FtZSAxIHJlbWFpbnMgb25lIG9mIE5CQSBwbGF5b2ZmIGhpc3RvcnlcXCdzIHdpbGRlc3QgZmluaXNoZXMuJyxcbiAgXSxcbl0pO1xuIiwgImltcG9ydCB0eXBlIHsgVHJpdmlhUXVlc3Rpb24gfSBmcm9tICcuLi90eXBlcyc7XG5cbnR5cGUgQ29tcGFjdFEgPSBbXG4gIGlkOiBzdHJpbmcsXG4gIGNhdGVnb3J5OlxuICAgIHwgJ01PVklFUyAmIFRWJ1xuICAgIHwgJ0dBTUVTICYgQVJDQURFJ1xuICAgIHwgJ1RFQ0ggJiBXRUInXG4gICAgfCAnUE9QIENVTFRVUkUnXG4gICAgfCAnVE9ZUyAmIEZBRFMnXG4gICAgfCAnU0NJRU5DRSAmIFdPUkxEJyxcbiAgcHJvbXB0OiBzdHJpbmcsXG4gIG9wdGlvbnM6IFtzdHJpbmcsIHN0cmluZywgc3RyaW5nLCBzdHJpbmddLFxuICBmYWN0OiBzdHJpbmcsXG5dO1xuXG5mdW5jdGlvbiBidWlsZFBhY2soaXRlbXM6IENvbXBhY3RRW10pOiBUcml2aWFRdWVzdGlvbltdIHtcbiAgcmV0dXJuIGl0ZW1zLm1hcCgoW2lkLCBjYXRlZ29yeSwgcHJvbXB0LCBvcHRpb25zLCBmYWN0XSkgPT4gKHtcbiAgICBpZCxcbiAgICBjYXRlZ29yeSxcbiAgICBwcm9tcHQsXG4gICAgb3B0aW9ucyxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdCxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9KSk7XG59XG5cbmV4cG9ydCBjb25zdCBUVl9HQU1FU19URUNIX1BPUF9QQUNLOiBUcml2aWFRdWVzdGlvbltdID0gYnVpbGRQYWNrKFtcbiAgLy8gPT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PVxuICAvLyBNT1ZJRVMgJiBUViBcdTIwMTQgOTBzIFRlbGV2aXNpb24gKDIwIG5ldyBxdWVzdGlvbnMpXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgW1xuICAgICd0dl9mcmllbmRzX2NhZmUnLFxuICAgICdNT1ZJRVMgJiBUVicsXG4gICAgJ0luIHRoZSBoaXQgMTk5MHMgc2l0Y29tIFwiRnJpZW5kc1wiLCB3aGF0IGlzIHRoZSBuYW1lIG9mIHRoZSBNYW5oYXR0YW4gY29mZmVlaG91c2Ugd2hlcmUgdGhlIHNpeCBwYWxzIGhhbmcgb3V0PycsXG4gICAgWydDZW50cmFsIFBlcmsnLCAnTW9ua1xcJ3MgQ2FmZScsICdUaGUgUGVhY2ggUGl0JywgJ1RoZSBNYXgnXSxcbiAgICAnQ2VudHJhbCBQZXJrXFwncyBvcmFuZ2UgdmVsdmV0IHNvZmEgYmVjYW1lIG9uZSBvZiB0aGUgbW9zdCByZWNvZ25pemFibGUgc2V0cyBpbiBUViBoaXN0b3J5LicsXG4gIF0sXG4gIFtcbiAgICAndHZfc2VpbmZlbGRfbm90aGluZycsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnV2hpY2ggTkJDIHNpdGNvbSBzdGFycmluZyBKZXJyeSwgR2VvcmdlLCBFbGFpbmUsIGFuZCBLcmFtZXIgZmFtb3VzbHkgcGl0Y2hlZCBpdHNlbGYgYXMgYSBcInNob3cgYWJvdXQgbm90aGluZ1wiPycsXG4gICAgWydTZWluZmVsZCcsICdGcmFzaWVyJywgJ01hZCBBYm91dCBZb3UnLCAnTmV3c1JhZGlvJ10sXG4gICAgJ092ZXIgNzYgbWlsbGlvbiBVUyB2aWV3ZXJzIHR1bmVkIGluIHRvIHdhdGNoIHRoZSBTZWluZmVsZCBzZXJpZXMgZmluYWxlIGluIE1heSAxOTk4LicsXG4gIF0sXG4gIFtcbiAgICAndHZfeF9maWxlcycsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnRkJJIGFnZW50cyBGb3ggTXVsZGVyIGFuZCBEYW5hIFNjdWxseSBpbnZlc3RpZ2F0ZWQgcGFyYW5vcm1hbCBteXN0ZXJpZXMgb24gd2hpY2ggaWNvbmljIDE5OTBzIHNjaS1maSBzZXJpZXM/JyxcbiAgICBbJ1RoZSBYLUZpbGVzJywgJ1R3aW4gUGVha3MnLCAnU2xpZGVycycsICdNaWxsZW5uaXVtJ10sXG4gICAgJ1wiVGhlIFRydXRoIElzIE91dCBUaGVyZVwiIHdhcyB0aGUgc2lnbmF0dXJlIHRhZ2xpbmUgb2YgQ2hyaXMgQ2FydGVyXFwncyBoaXQgRm94IGRyYW1hLicsXG4gIF0sXG4gIFtcbiAgICAndHZfc2ltcHNvbnNfdG93bicsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnSW4gdGhlIDE5OTBzIGFuaW1hdGVkIGp1Z2dlcm5hdXQgXCJUaGUgU2ltcHNvbnNcIiwgd2hhdCBpcyB0aGUgbmFtZSBvZiB0aGUgdG93biB3aGVyZSBIb21lciBhbmQgaGlzIGZhbWlseSBsaXZlPycsXG4gICAgWydTcHJpbmdmaWVsZCcsICdTaGVsYnl2aWxsZScsICdRdWFob2cnLCAnU291dGggUGFyayddLFxuICAgICdUaGUgU2ltcHNvbnMgYmVjYW1lIHRoZSBkZWZpbmluZyBhbmltYXRlZCBjb21lZHkgb2YgdGhlIDE5OTBzLCB3aW5uaW5nIGRvemVucyBvZiBFbW15IEF3YXJkcy4nLFxuICBdLFxuICBbXG4gICAgJ3R2X3NhdmVkX2J5X2JlbGwnLFxuICAgICdNT1ZJRVMgJiBUVicsXG4gICAgJ1phY2sgTW9ycmlzLCBLZWxseSBLYXBvd3NraSwgYW5kIEEuQy4gU2xhdGVyIGF0dGVuZGVkIHdoaWNoIENhbGlmb3JuaWEgaGlnaCBzY2hvb2wgb24gXCJTYXZlZCBieSB0aGUgQmVsbFwiPycsXG4gICAgWydCYXlzaWRlIEhpZ2gnLCAnV2VzdCBCZXZlcmx5IEhpZ2gnLCAnU3VubnlkYWxlIEhpZ2gnLCAnSm9obiBBZGFtcyBIaWdoJ10sXG4gICAgJ1phY2sgTW9ycmlzXFwncyBnaWFudCBicmljayBjZWxsIHBob25lIGFuZCBcIlRpbWUgT3V0IVwiIGZyZWV6ZXMgd2VyZSBwdXJlIGVhcmx5LTkwcyBUViBtYWdpYy4nLFxuICBdLFxuICBbXG4gICAgJ3R2X2J1ZmZ5X3Rvd24nLFxuICAgICdNT1ZJRVMgJiBUVicsXG4gICAgJ09uIDE5OTdcXCdzIFwiQnVmZnkgdGhlIFZhbXBpcmUgU2xheWVyXCIsIFNhcmFoIE1pY2hlbGxlIEdlbGxhciBmb3VnaHQgdGhlIGZvcmNlcyBvZiBkYXJrbmVzcyBpbiB3aGljaCBDYWxpZm9ybmlhIHRvd24/JyxcbiAgICBbJ1N1bm55ZGFsZScsICdDYXBlc2lkZScsICdUd2luIFBlYWtzJywgJ015c3RpYyBGYWxscyddLFxuICAgICdTdW5ueWRhbGUgSGlnaCBzYXQgcmlnaHQgb24gdG9wIG9mIGEgc3VwZXJuYXR1cmFsIHBvcnRhbCBrbm93biBhcyB0aGUgSGVsbG1vdXRoLicsXG4gIF0sXG4gIFtcbiAgICAndHZfcnVncmF0cycsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnV2hpY2ggYmVsb3ZlZCAxOTkwcyBOaWNrZWxvZGVvbiBjYXJ0b29uIGZvbGxvd2VkIHRhbGtpbmcgYmFiaWVzIFRvbW15IFBpY2tsZXMsIENodWNraWUgRmluc3RlciwgYW5kIEFuZ2VsaWNhPycsXG4gICAgWydSdWdyYXRzJywgJ0hleSBBcm5vbGQhJywgJ0RvdWcnLCAnUm9ja29cXCdzIE1vZGVybiBMaWZlJ10sXG4gICAgJ1J1Z3JhdHMgZGVidXRlZCBpbiAxOTkxIGFuZCBldmVuIHNwYXduZWQgYSAkMTAwTSsgdGhlYXRyaWNhbCBtb3ZpZSBpbiAxOTk4LicsXG4gIF0sXG4gIFtcbiAgICAndHZfcG93ZXJfcmFuZ2VycycsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnRGVidXRpbmcgaW4gMTk5MywgXCJNaWdodHkgTW9ycGhpbiBQb3dlciBSYW5nZXJzXCIgZmVhdHVyZWQgZml2ZSB0ZWVucyBwaWxvdGluZyBnaWFudCByb2JvdGljIHZlaGljbGVzIGNhbGxlZCB3aGF0PycsXG4gICAgWydab3JkcycsICdNZWNocycsICdHdW5kYW1zJywgJ1RpdGFucyddLFxuICAgICdXaGVuIGNvbWJpbmVkIHRvZ2V0aGVyLCB0aGUgRGlub3pvcmRzIGZvcm1lZCB0aGUgdG93ZXJpbmcgTWVnYXpvcmQuJyxcbiAgXSxcbiAgW1xuICAgICd0dl9mYW1pbHlfbWF0dGVycycsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnV2hpY2ggc3VzcGVuZGVyLXdlYXJpbmcgbmVpZ2hib3Igb24gOTBzIFRHSUYgc2l0Y29tIFwiRmFtaWx5IE1hdHRlcnNcIiBiZWNhbWUgZmFtb3VzIGZvciBhc2tpbmcgXCJEaWQgSSBkbyB0aGF0P1wiPycsXG4gICAgWydTdGV2ZSBVcmtlbCcsICdDYXJsdG9uIEJhbmtzJywgJ0pvZXkgR2xhZHN0b25lJywgJ0NvcnkgTWF0dGhld3MnXSxcbiAgICAnT3JpZ2luYWxseSB3cml0dGVuIGFzIGEgb25lLWVwaXNvZGUgZ3Vlc3QsIEphbGVlbCBXaGl0ZVxcJ3MgU3RldmUgVXJrZWwgYmVjYW1lIHRoZSBicmVha291dCBzdGFyIG9mIHRoZSBzaG93LicsXG4gIF0sXG4gIFtcbiAgICAndHZfZnVsbF9ob3VzZScsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnT24gdGhlIFNhbiBGcmFuY2lzY28gc2l0Y29tIFwiRnVsbCBIb3VzZVwiLCB3aGljaCBjaGFyYWN0ZXIgd2FzIGZhbW91cyBmb3IgdGhlIGNhdGNocGhyYXNlIFwiSGF2ZSBtZXJjeSFcIj8nLFxuICAgIFsnVW5jbGUgSmVzc2UnLCAnRGFubnkgVGFubmVyJywgJ0pvZXkgR2xhZHN0b25lJywgJ0tpbW15IEdpYmJsZXInXSxcbiAgICAnSm9obiBTdGFtb3MgcGxheWVkIEVsdmlzLWxvdmluZyBtdXNpY2lhbiBKZXNzZSBLYXRzb3BvbGlzIGFjcm9zcyBhbGwgZWlnaHQgc2Vhc29ucy4nLFxuICBdLFxuICBbXG4gICAgJ3R2X2JveV9tZWV0c193b3JsZCcsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnT24gXCJCb3kgTWVldHMgV29ybGRcIiAoMTk5My0yMDAwKSwgd2hvIHdhcyB0aGUgd2lzZSBuZXh0LWRvb3IgbmVpZ2hib3IgYW5kIHRlYWNoZXIgd2hvIGZvbGxvd2VkIENvcnkgYW5kIFNoYXduIGFsbCB0aGUgd2F5IHRvIGNvbGxlZ2U/JyxcbiAgICBbJ01yLiBGZWVueScsICdNci4gQmVsZGluZycsICdNci4gVHVybmVyJywgJ1ByaW5jaXBhbCBTa2lubmVyJ10sXG4gICAgJ1dpbGxpYW0gRGFuaWVsc1xcJ3MgTXIuIEZlZW55IGRlbGl2ZXJlZCB0aW1lbGVzcyBsaWZlIGxlc3NvbnMgZXZlcnkgRnJpZGF5IG5pZ2h0IG9uIEFCQ1xcJ3MgVEdJRi4nLFxuICBdLFxuICBbXG4gICAgJ3R2X2VyX2NoaWNhZ28nLFxuICAgICdNT1ZJRVMgJiBUVicsXG4gICAgJ1doaWNoIGdyb3VuZGJyZWFraW5nIDE5OTQgTkJDIG1lZGljYWwgZHJhbWEgc2V0IGluIENoaWNhZ28gbGF1bmNoZWQgR2VvcmdlIENsb29uZXkgdG8gc3RhcmRvbSBhcyBEci4gRG91ZyBSb3NzPycsXG4gICAgWydFUicsICdDaGljYWdvIEhvcGUnLCAnU3QuIEVsc2V3aGVyZScsICdIb3VzZSddLFxuICAgICdDcmVhdGVkIGJ5IEp1cmFzc2ljIFBhcmsgYXV0aG9yIE1pY2hhZWwgQ3JpY2h0b24sIEVSIHdvbiAyMyBQcmltZXRpbWUgRW1teSBBd2FyZHMuJyxcbiAgXSxcbiAgW1xuICAgICd0dl9mcmFzaWVyX2NpdHknLFxuICAgICdNT1ZJRVMgJiBUVicsXG4gICAgJ0luIHRoZSAxOTkzIFwiQ2hlZXJzXCIgc3Bpbi1vZmYgXCJGcmFzaWVyXCIsIERyLiBGcmFzaWVyIENyYW5lIGhvc3RzIGEgY2FsbC1pbiBwc3ljaGlhdHJ5IHJhZGlvIHNob3cgaW4gd2hpY2ggY2l0eT8nLFxuICAgIFsnU2VhdHRsZScsICdCb3N0b24nLCAnU2FuIEZyYW5jaXNjbycsICdQb3J0bGFuZCddLFxuICAgICdGcmFzaWVyIHdvbiBmaXZlIGNvbnNlY3V0aXZlIEVtbXkgQXdhcmRzIGZvciBPdXRzdGFuZGluZyBDb21lZHkgU2VyaWVzIGZyb20gMTk5NCB0byAxOTk4LicsXG4gIF0sXG4gIFtcbiAgICAndHZfYmV2ZXJseV9oaWxsc185MDIxMCcsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnV2hhdCB3YXMgdGhlIG5hbWUgb2YgdGhlIHJldHJvIGRpbmVyIHdoZXJlIEJyYW5kb24sIEJyZW5kYSwgRHlsYW4sIGFuZCBLZWxseSBodW5nIG91dCBvbiBcIkJldmVybHkgSGlsbHMsIDkwMjEwXCI/JyxcbiAgICBbJ1RoZSBQZWFjaCBQaXQnLCAnQ2VudHJhbCBQZXJrJywgJ0Fybm9sZFxcJ3MnLCAnTHVrZVxcJ3MgRGluZXInXSxcbiAgICAnQmV2ZXJseSBIaWxscywgOTAyMTAgcmFuIGZvciAxMCBzZWFzb25zIGZyb20gMTk5MCB0byAyMDAwIGFuZCBpbnZlbnRlZCB0aGUgbW9kZXJuIHRlZW4gcHJpbWUtdGltZSBzb2FwLicsXG4gIF0sXG4gIFtcbiAgICAndHZfYW5pbWFuaWFjcycsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnV2hpY2ggemFueSAxOTkzIFN0ZXZlbiBTcGllbGJlcmctcHJvZHVjZWQgYW5pbWF0ZWQgc2VyaWVzIHN0YXJyZWQgWWFra28sIFdha2tvLCBhbmQgRG90IGxpdmluZyBpbiB0aGUgV2FybmVyIEJyb3MuIHdhdGVyIHRvd2VyPycsXG4gICAgWydBbmltYW5pYWNzJywgJ1RpbnkgVG9vbiBBZHZlbnR1cmVzJywgJ0ZyZWFrYXpvaWQhJywgJ1Bpbmt5IGFuZCB0aGUgQnJhaW4nXSxcbiAgICAnQW5pbWFuaWFjcyBhbHNvIHNwdW4gb2ZmIGZhbi1mYXZvcml0ZSBsYWIgbWljZSBQaW5reSBhbmQgdGhlIEJyYWluIGludG8gdGhlaXIgb3duIHNob3cuJyxcbiAgXSxcbiAgW1xuICAgICd0dl90d2luX3BlYWtzJyxcbiAgICAnTU9WSUVTICYgVFYnLFxuICAgICdEYXZpZCBMeW5jaFxcJ3Mgc3VycmVhbCAxOTkwIG15c3Rlcnkgc2VyaWVzIFwiVHdpbiBQZWFrc1wiIGNlbnRlcmVkIG9uIEZCSSBBZ2VudCBEYWxlIENvb3BlciBpbnZlc3RpZ2F0aW5nIHdob3NlIG11cmRlcj8nLFxuICAgIFsnTGF1cmEgUGFsbWVyJywgJ0F1ZHJleSBIb3JuZScsICdEb25uYSBIYXl3YXJkJywgJ1NoZWxseSBKb2huc29uJ10sXG4gICAgJ1R3aW4gUGVha3NcXCdzIGNoZXJyeSBwaWUsIFwiZGFtbiBmaW5lIGNvZmZlZSxcIiBhbmQgZWVyaWUgbXlzdGVyeSB0cmFuc2Zvcm1lZCBwcmVzdGlnZSB0ZWxldmlzaW9uLicsXG4gIF0sXG4gIFtcbiAgICAndHZfYmF0bWFuX3RhcycsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnRGVidXRpbmcgaW4gMTk5MiB3aXRoIGEgZGFyayBhcnQtZGVjbyBsb29rLCB3aGljaCBhbmltYXRlZCBzZXJpZXMgaW50cm9kdWNlZCBmYW4tZmF2b3JpdGUgY2hhcmFjdGVyIEhhcmxleSBRdWlubj8nLFxuICAgIFsnQmF0bWFuOiBUaGUgQW5pbWF0ZWQgU2VyaWVzJywgJ1gtTWVuOiBUaGUgQW5pbWF0ZWQgU2VyaWVzJywgJ1NwaWRlci1NYW4nLCAnR2FyZ295bGVzJ10sXG4gICAgJ0tldmluIENvbnJveSBhbmQgTWFyayBIYW1pbGwgdm9pY2VkIEJhdG1hbiBhbmQgdGhlIEpva2VyIGluIHRoZSBFbW15LXdpbm5pbmcgY2xhc3NpYy4nLFxuICBdLFxuICBbXG4gICAgJ3R2X2JpbGxfbnllJyxcbiAgICAnTU9WSUVTICYgVFYnLFxuICAgICdXZWFyaW5nIGEgbGFiIGNvYXQgYW5kIGJvdyB0aWUsIHdobyBob3N0ZWQgdGhlIGJlbG92ZWQgMTk5My0xOTk4IGVkdWNhdGlvbmFsIHNob3cgdGhhdCBjbGFzc3Jvb21zIGNoZWVyZWQgd2hlbmV2ZXIgdGhlIFRWIGNhcnQgcm9sbGVkIGluPycsXG4gICAgWydCaWxsIE55ZSB0aGUgU2NpZW5jZSBHdXknLCAnQmVha21hbicsICdNci4gV2l6YXJkJywgJ0NhcmwgU2FnYW4nXSxcbiAgICAnQmlsbCBOeWUgdGhlIFNjaWVuY2UgR3V5IHdvbiAxOSBFbW15IEF3YXJkcyBkdXJpbmcgaXRzIGZpdmUtc2Vhc29uIHJ1bi4nLFxuICBdLFxuICBbXG4gICAgJ3R2X2Rhd3NvbnNfY3JlZWsnLFxuICAgICdNT1ZJRVMgJiBUVicsXG4gICAgJ1ByZW1pZXJpbmcgaW4gMTk5OCB3aXRoIFBhdWxhIENvbGVcXCdzIFwiSSBEb25cXCd0IFdhbnQgdG8gV2FpdFwiLCB3aGljaCBXQiB0ZWVuIGRyYW1hIHdhcyBzZXQgaW4gdGhlIGZpY3Rpb25hbCB0b3duIG9mIENhcGVzaWRlPycsXG4gICAgWydEYXdzb25cXCdzIENyZWVrJywgJ0ZlbGljaXR5JywgJ1BhcnR5IG9mIEZpdmUnLCAnTXkgU28tQ2FsbGVkIExpZmUnXSxcbiAgICAnRGF3c29uXFwncyBDcmVlayBzdGFycmVkIEphbWVzIFZhbiBEZXIgQmVlaywgS2F0aWUgSG9sbWVzLCBKb3NodWEgSmFja3NvbiwgYW5kIE1pY2hlbGxlIFdpbGxpYW1zLicsXG4gIF0sXG4gIFtcbiAgICAndHZfc29wcmFub3NfMTk5OScsXG4gICAgJ01PVklFUyAmIFRWJyxcbiAgICAnUHJlbWllcmluZyBvbiBIQk8gaW4gSmFudWFyeSAxOTk5LCB3aGljaCBjcmltZSBkcmFtYSBzdGFycmVkIEphbWVzIEdhbmRvbGZpbmkgYXMgTmV3IEplcnNleSBtb2IgYm9zcyBUb255IFNvcHJhbm8/JyxcbiAgICBbJ1RoZSBTb3ByYW5vcycsICdPeicsICdUaGUgV2lyZScsICdOWVBEIEJsdWUnXSxcbiAgICAnVGhlIFNvcHJhbm9zIGtpY2tlZCBvZmYgdGVsZXZpc2lvblxcJ3MgbW9kZXJuIGdvbGRlbiBhZ2UgcmlnaHQgYXQgdGhlIGNsb3NlIG9mIHRoZSAxOTkwcy4nLFxuICBdLFxuXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgLy8gR0FNRVMgJiBBUkNBREUgKDE2IG5ldyBxdWVzdGlvbnMpXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgW1xuICAgICdnYW1lX3NuZXNfMTk5MScsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnV2hpY2ggMTYtYml0IE5pbnRlbmRvIGhvbWUgY29uc29sZSBsYXVuY2hlZCBpbiBOb3J0aCBBbWVyaWNhIGluIEF1Z3VzdCAxOTkxIGJ1bmRsZWQgd2l0aCBcIlN1cGVyIE1hcmlvIFdvcmxkXCI/JyxcbiAgICBbJ1N1cGVyIE5pbnRlbmRvIChTTkVTKScsICdOaW50ZW5kbyA2NCcsICdHYW1lIEJveSBDb2xvcicsICdWaXJ0dWFsIEJveSddLFxuICAgICdUaGUgU05FUyBmZWF0dXJlZCBNb2RlIDcgc2NhbGluZyBhbmQgbGVnZW5kYXJ5IHRpdGxlcyBsaWtlIEEgTGluayB0byB0aGUgUGFzdCBhbmQgQ2hyb25vIFRyaWdnZXIuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX3NvbmljXzE5OTEnLFxuICAgICdHQU1FUyAmIEFSQ0FERScsXG4gICAgJ0RlYnV0aW5nIGluIEp1bmUgMTk5MSBvbiB0aGUgU2VnYSBHZW5lc2lzLCB3aGljaCBzdXBlcnNvbmljIGJsdWUgbWFzY290IHJhY2VkIHRocm91Z2ggR3JlZW4gSGlsbCBab25lPycsXG4gICAgWydTb25pYyB0aGUgSGVkZ2Vob2cnLCAnQ3Jhc2ggQmFuZGljb290JywgJ1NweXJvIHRoZSBEcmFnb24nLCAnTWVnYSBNYW4nXSxcbiAgICAnU29uaWNcXCdzIFwiYmxhc3QgcHJvY2Vzc2luZ1wiIHNwZWVkIG1hZGUgU2VnYSBhIGZpZXJjZSByaXZhbCB0byBOaW50ZW5kbyB0aHJvdWdob3V0IHRoZSBlYXJseSA5MHMuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX3N0cmVldF9maWdodGVyXzInLFxuICAgICdHQU1FUyAmIEFSQ0FERScsXG4gICAgJ1JlbGVhc2VkIGluIGFyY2FkZXMgaW4gMTk5MSwgd2hpY2ggQ2FwY29tIGNsYXNzaWMgaWduaXRlZCB0aGUgMTk5MHMgZmlnaHRpbmctZ2FtZSBib29tIHdpdGggUnl1LCBLZW4sIGFuZCBDaHVuLUxpPycsXG4gICAgWydTdHJlZXQgRmlnaHRlciBJSScsICdUZWtrZW4nLCAnVmlydHVhIEZpZ2h0ZXInLCAnRmF0YWwgRnVyeSddLFxuICAgICdTdHJlZXQgRmlnaHRlciBJSSBpbnRyb2R1Y2VkIGNvbWJvIGNoYWlucyBhbmQgc2l4LWJ1dHRvbiBhcmNhZGUgY2FiaW5ldHMgZXZlcnl3aGVyZS4nLFxuICBdLFxuICBbXG4gICAgJ2dhbWVfbW9ydGFsX2tvbWJhdCcsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnRGVidXRpbmcgaW4gMTk5MiB3aXRoIGRpZ2l0aXplZCBhY3RvcnMgYW5kIFwiRmluaXNoIEhpbSFcIiBtb3Zlcywgd2hpY2ggZmlnaHRpbmcgZ2FtZSBoZWxwZWQgc3BhcmsgdGhlIGNyZWF0aW9uIG9mIHRoZSBFU1JCIHJhdGluZyBzeXN0ZW0/JyxcbiAgICBbJ01vcnRhbCBLb21iYXQnLCAnS2lsbGVyIEluc3RpbmN0JywgJ1ByaW1hbCBSYWdlJywgJ0RhcmtzdGFsa2VycyddLFxuICAgICdTdWItWmVybyBhbmQgU2NvcnBpb24gYmVjYW1lIGluc3RhbnQgMTk5MHMgZ2FtaW5nIGljb25zIGFsb25nc2lkZSB0aGUgRVNSQlxcJ3MgbGF1bmNoIGluIDE5OTQuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX2Rvb21fMTk5MycsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnUmVsZWFzZWQgYXMgc2hhcmV3YXJlIGluIERlY2VtYmVyIDE5OTMgYnkgaWQgU29mdHdhcmUsIHdoaWNoIE1hcnMtc2V0IGZpcnN0LXBlcnNvbiBzaG9vdGVyIHJldm9sdXRpb25pemVkIFBDIGdhbWluZz8nLFxuICAgIFsnRE9PTScsICdRdWFrZScsICdIYWxmLUxpZmUnLCAnRHVrZSBOdWtlbSAzRCddLFxuICAgICdET09NIHBvcHVsYXJpemVkIFwiZGVhdGhtYXRjaFwiIG11bHRpcGxheWVyIGFuZCBjdXN0b20gZmFuLW1hZGUgV0FEIGxldmVscy4nLFxuICBdLFxuICBbXG4gICAgJ2dhbWVfcHMxX2xhdW5jaCcsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnSW4gU2VwdGVtYmVyIDE5OTUsIFNvbnkgZW50ZXJlZCB0aGUgTm9ydGggQW1lcmljYW4gY29uc29sZSBtYXJrZXQgd2l0aCB3aGljaCBncmF5IENELVJPTSBzeXN0ZW0/JyxcbiAgICBbJ1BsYXlTdGF0aW9uJywgJ0RyZWFtY2FzdCcsICdTYXR1cm4nLCAnM0RPJ10sXG4gICAgJ1RoZSBvcmlnaW5hbCBQbGF5U3RhdGlvbiBiZWNhbWUgdGhlIGZpcnN0IGhvbWUgY29uc29sZSB0byBzaGlwIG92ZXIgMTAwIG1pbGxpb24gdW5pdHMuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX21hcmlvXzY0JyxcbiAgICAnR0FNRVMgJiBBUkNBREUnLFxuICAgICdMYXVuY2hpbmcgYWxvbmdzaWRlIHRoZSBOaW50ZW5kbyA2NCBpbiAxOTk2LCB3aGljaCBncm91bmRicmVha2luZyAzRCBwbGF0Zm9ybWVyIGxldCBwbGF5ZXJzIGxlYXAgaW50byBwYWludGluZ3MgaW5zaWRlIFBlYWNoXFwncyBDYXN0bGU/JyxcbiAgICBbJ1N1cGVyIE1hcmlvIDY0JywgJ0JhbmpvLUthem9vaWUnLCAnU3VwZXIgTWFyaW8gU3Vuc2hpbmUnLCAnRG9ua2V5IEtvbmcgNjQnXSxcbiAgICAnU3VwZXIgTWFyaW8gNjQgZXN0YWJsaXNoZWQgdGhlIHRlbXBsYXRlIGZvciAzRCBhbmFsb2ctc3RpY2sgbW92ZW1lbnQgYW5kIGNhbWVyYSBjb250cm9scy4nLFxuICBdLFxuICBbXG4gICAgJ2dhbWVfZ29sZGVuZXllXzAwNycsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnV2hpY2ggMTk5NyBOaW50ZW5kbyA2NCBzcHkgc2hvb3RlciBiZWNhbWUgdGhlIHVuZGlzcHV0ZWQga2luZyBvZiA0LXBsYXllciBzcGxpdC1zY3JlZW4gZG9ybS1yb29tIG11bHRpcGxheWVyPycsXG4gICAgWydHb2xkZW5FeWUgMDA3JywgJ1BlcmZlY3QgRGFyaycsICdUdXJvaycsICdTdGFyIEZveCA2NCddLFxuICAgICdQaWNraW5nIE9kZGpvYiBvciBlbmFibGluZyBCaWcgSGVhZCBNb2RlIGluIEdvbGRlbkV5ZSAwMDcgd2FzIHBlYWsgbGF0ZS05MHMgbXVsdGlwbGF5ZXIuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX2ZmNycsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnU3Bhbm5pbmcgdGhyZWUgUGxheVN0YXRpb24gQ0RzIGluIDE5OTcsIHdoaWNoIFJQRyBzdGFycmVkIENsb3VkIFN0cmlmZSwgQWVyaXRoLCBhbmQgdmlsbGFpbiBTZXBoaXJvdGg/JyxcbiAgICBbJ0ZpbmFsIEZhbnRhc3kgVklJJywgJ0Nocm9ubyBUcmlnZ2VyJywgJ0ZpbmFsIEZhbnRhc3kgVklJSScsICdYZW5vZ2VhcnMnXSxcbiAgICAnRmluYWwgRmFudGFzeSBWSUkgYnJvdWdodCBjaW5lbWF0aWMgSlJQRyBzdG9yeXRlbGxpbmcgdG8gbWlsbGlvbnMgb2YgV2VzdGVybiBjb25zb2xlIHBsYXllcnMuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX29jYXJpbmFfdGltZScsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnUmVsZWFzZWQgaW4gTm92ZW1iZXIgMTk5OCBmb3IgdGhlIE5pbnRlbmRvIDY0LCB3aGljaCBMZWdlbmQgb2YgWmVsZGEgYWR2ZW50dXJlIGludHJvZHVjZWQgWi10YXJnZXRpbmcgYW5kIEh5cnVsZSBGaWVsZCBpbiAzRD8nLFxuICAgIFsnT2NhcmluYSBvZiBUaW1lJywgJ01ham9yYVxcJ3MgTWFzaycsICdBIExpbmsgdG8gdGhlIFBhc3QnLCAnTGlua1xcJ3MgQXdha2VuaW5nJ10sXG4gICAgJ09jYXJpbmEgb2YgVGltZSByZW1haW5zIG9uZSBvZiB0aGUgaGlnaGVzdC1yYXRlZCB2aWRlbyBnYW1lcyBpbiBoaXN0b3J5LicsXG4gIF0sXG4gIFtcbiAgICAnZ2FtZV9wb2tlbW9uXzE5OTgnLFxuICAgICdHQU1FUyAmIEFSQ0FERScsXG4gICAgJ0Fycml2aW5nIGluIE5vcnRoIEFtZXJpY2Egb24gR2FtZSBCb3kgaW4gU2VwdGVtYmVyIDE5OTgsIHdoaWNoIHR3byBtb25zdGVyLWNhdGNoaW5nIHZlcnNpb25zIGtpY2tlZCBvZmYgYSBnbG9iYWwgY3JhemU/JyxcbiAgICBbJ1Bva2Vtb24gUmVkIGFuZCBCbHVlJywgJ1Bva2Vtb24gR29sZCBhbmQgU2lsdmVyJywgJ1Bva2Vtb24gUnVieSBhbmQgU2FwcGhpcmUnLCAnUG9rZW1vbiBCbGFjayBhbmQgV2hpdGUnXSxcbiAgICAnUGxheWVycyBjb25uZWN0ZWQgR2FtZSBCb3lzIHdpdGggYSBwaHlzaWNhbCBMaW5rIENhYmxlIHRvIHRyYWRlIGFsbCAxNTEgb3JpZ2luYWwgUG9rZW1vbi4nLFxuICBdLFxuICBbXG4gICAgJ2dhbWVfc3RhcmNyYWZ0JyxcbiAgICAnR0FNRVMgJiBBUkNBREUnLFxuICAgICdSZWxlYXNlZCBieSBCbGl6emFyZCBpbiAxOTk4LCB3aGljaCBzY2ktZmkgcmVhbC10aW1lIHN0cmF0ZWd5IGhpdCBwaXR0ZWQgVGVycmFucywgWmVyZywgYW5kIFByb3Rvc3MgYWdhaW5zdCBlYWNoIG90aGVyPycsXG4gICAgWydTdGFyQ3JhZnQnLCAnQ29tbWFuZCAmIENvbnF1ZXInLCAnQWdlIG9mIEVtcGlyZXMnLCAnV2FyY3JhZnQgSUknXSxcbiAgICAnU3RhckNyYWZ0IGxhdW5jaGVkIG1vZGVybiBwcm9mZXNzaW9uYWwgZXNwb3J0cywgZXNwZWNpYWxseSBpbiBTb3V0aCBLb3JlYVxcJ3MgUEMgYmFuZ3MuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX2hhbGZfbGlmZScsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnVmFsdmVcXCdzIDE5OTggZGVidXQgUEMgc2hvb3RlciBzdGFycmVkIGNyb3diYXItd2llbGRpbmcgcGh5c2ljaXN0IEdvcmRvbiBGcmVlbWFuIHN1cnZpdmluZyBhIHJlc29uYW5jZSBjYXNjYWRlIGF0IEJsYWNrIE1lc2E/JyxcbiAgICBbJ0hhbGYtTGlmZScsICdVbnJlYWwnLCAnU3lzdGVtIFNob2NrIDInLCAnUXVha2UgSUknXSxcbiAgICAnSGFsZi1MaWZlIHRvbGQgaXRzIGVudGlyZSBzdG9yeSBzZWFtbGVzc2x5IGZyb20gZmlyc3QtcGVyc29uIHBlcnNwZWN0aXZlIHdpdGggemVybyBjdXRzY2VuZXMuJyxcbiAgXSxcbiAgW1xuICAgICdnYW1lX21ldGFsX2dlYXJfc29saWQnLFxuICAgICdHQU1FUyAmIEFSQ0FERScsXG4gICAgJ0RpcmVjdGVkIGJ5IEhpZGVvIEtvamltYSBpbiAxOTk4LCB3aGljaCBQbGF5U3RhdGlvbiBzdGVhbHRoIGNsYXNzaWMgc3RhcnJlZCBTb2xpZCBTbmFrZSBpbmZpbHRyYXRpbmcgU2hhZG93IE1vc2VzIElzbGFuZD8nLFxuICAgIFsnTWV0YWwgR2VhciBTb2xpZCcsICdTeXBob24gRmlsdGVyJywgJ1RlbmNodScsICdSZXNpZGVudCBFdmlsIDInXSxcbiAgICAnQm9zcyBQc3ljaG8gTWFudGlzIGZhbW91c2x5IFwicmVhZFwiIHlvdXIgUGxheVN0YXRpb24gTWVtb3J5IENhcmQgdW5sZXNzIHlvdSBwbHVnZ2VkIHlvdXIgY29udHJvbGxlciBpbnRvIFBvcnQgMiEnLFxuICBdLFxuICBbXG4gICAgJ2dhbWVfdG9tYl9yYWlkZXInLFxuICAgICdHQU1FUyAmIEFSQ0FERScsXG4gICAgJ0RlYnV0aW5nIGluIDE5OTYsIHdoaWNoIDNEIGFjdGlvbi1hZHZlbnR1cmUgc2VyaWVzIGludHJvZHVjZWQgYXJjaGFlb2xvZ2lzdCBhZHZlbnR1cmVyIExhcmEgQ3JvZnQ/JyxcbiAgICBbJ1RvbWIgUmFpZGVyJywgJ1Jlc2lkZW50IEV2aWwnLCAnU2lsZW50IEhpbGwnLCAnRGlubyBDcmlzaXMnXSxcbiAgICAnTGFyYSBDcm9mdCBiZWNhbWUgb25lIG9mIHRoZSBtb3N0IHJlY29nbml6YWJsZSB2aWRlbyBnYW1lIGljb25zIG9mIHRoZSBsYXRlIDE5OTBzLicsXG4gIF0sXG4gIFtcbiAgICAnZ2FtZV9kcmVhbWNhc3RfOTk5OScsXG4gICAgJ0dBTUVTICYgQVJDQURFJyxcbiAgICAnT24gdGhlIG1lbW9yYWJsZSBkYXRlIDkvOS85OSwgU2VnYSBsYXVuY2hlZCB3aGljaCBwaW9uZWVyaW5nIDEyOC1iaXQgY29uc29sZSB3aXRoIGEgYnVpbHQtaW4gZGlhbC11cCBtb2RlbT8nLFxuICAgIFsnU2VnYSBEcmVhbWNhc3QnLCAnU2VnYSBTYXR1cm4nLCAnU2VnYSBOb21hZCcsICdTZWdhIENEJ10sXG4gICAgJ0RyZWFtY2FzdCBsYXVuY2hlZCB3aXRoIGFyY2FkZS1wZXJmZWN0IFNvdWxjYWxpYnVyLCBTb25pYyBBZHZlbnR1cmUsIGFuZCBORkwgMksuJyxcbiAgXSxcblxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIC8vIFRFQ0ggJiBXRUIgKDE0IG5ldyBxdWVzdGlvbnMpXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgW1xuICAgICd0ZWNoX3dpbmRvd3NfOTUnLFxuICAgICdURUNIICYgV0VCJyxcbiAgICAnTGF1bmNoaW5nIGluIEF1Z3VzdCAxOTk1IHRvIHRoZSBSb2xsaW5nIFN0b25lc1xcJyBcIlN0YXJ0IE1lIFVwXCIsIHdoaWNoIG9wZXJhdGluZyBzeXN0ZW0gaW50cm9kdWNlZCB0aGUgU3RhcnQgYnV0dG9uIGFuZCBUYXNrYmFyPycsXG4gICAgWydXaW5kb3dzIDk1JywgJ1dpbmRvd3MgMy4xJywgJ09TLzIgV2FycCcsICdNYWMgT1MgOCddLFxuICAgICdNaWRuaWdodCBzb2Z0d2FyZSBzdG9yZSBsaW5lcyBmb3JtZWQgYXJvdW5kIHRoZSB3b3JsZCBqdXN0IHRvIGJ1eSBib3hlZCBjb3BpZXMgb2YgV2luZG93cyA5NS4nLFxuICBdLFxuICBbXG4gICAgJ3RlY2hfYW9sX21haWwnLFxuICAgICdURUNIICYgV0VCJyxcbiAgICAnV2hhdCBjaGVlcmZ1bCB0aHJlZS13b3JkIHZvaWNlIGdyZWV0aW5nIHdlbGNvbWVkIG1pbGxpb25zIG9mIDE5OTBzIEFtZXJpY2EgT25saW5lIHVzZXJzIHdoZW5ldmVyIGFuIGVtYWlsIGFycml2ZWQ/JyxcbiAgICBbJ1wiWW91XFwndmUgZ290IG1haWwhXCInLCAnXCJJbmJveCByZWFkeSBub3chXCInLCAnXCJOZXcgbGV0dGVyIGhlcmUhXCInLCAnXCJNZXNzYWdlIHVubG9ja2VkIVwiJ10sXG4gICAgJ1ZvaWNlIGFjdG9yIEVsd29vZCBFZHdhcmRzIHJlY29yZGVkIHRoZSBwaHJhc2UgaW4gMTk4OSBvbiBhIGNhc3NldHRlIGRlY2sgaW4gaGlzIGxpdmluZyByb29tLicsXG4gIF0sXG4gIFtcbiAgICAndGVjaF9uZXRzY2FwZScsXG4gICAgJ1RFQ0ggJiBXRUInLFxuICAgICdSZWxlYXNlZCBpbiBsYXRlIDE5OTQsIHdoaWNoIGRvbWluYW50IGVhcmx5IHdlYiBicm93c2VyIGZlYXR1cmVkIGEgc2hpcFxcJ3Mgd2hlZWwgaWNvbiBhbmQgc3BhcmtlZCB0aGUgZmlyc3QgXCJicm93c2VyIHdhcnNcIj8nLFxuICAgIFsnTmV0c2NhcGUgTmF2aWdhdG9yJywgJ01vemlsbGEgRmlyZWZveCcsICdTYWZhcmknLCAnT3BlcmEgTWluaSddLFxuICAgICdOZXRzY2FwZSBhbHNvIGNyZWF0ZWQgSmF2YVNjcmlwdCBpbiAxOTk1XHUyMDE0b3JpZ2luYWxseSBpbiBqdXN0IDEwIGRheXMhJyxcbiAgXSxcbiAgW1xuICAgICd0ZWNoX2dvb2dsZV8xOTk4JyxcbiAgICAnVEVDSCAmIFdFQicsXG4gICAgJ0ZvdW5kZWQgaW4gYSBNZW5sbyBQYXJrIGdhcmFnZSBpbiBTZXB0ZW1iZXIgMTk5OCBieSBMYXJyeSBQYWdlIGFuZCBTZXJnZXkgQnJpbiwgd2hpY2ggc2VhcmNoIGVuZ2luZSB0b29rIGl0cyBuYW1lIGZyb20gYSBodWdlIG51bWJlcj8nLFxuICAgIFsnR29vZ2xlJywgJ1lhaG9vIScsICdBbHRhVmlzdGEnLCAnQXNrIEplZXZlcyddLFxuICAgICdUaGUgbmFtZSB3YXMgYSBwbGF5ZnVsIG1pc3NwZWxsaW5nIG9mIFwiZ29vZ29sXCIgKDEgZm9sbG93ZWQgYnkgMTAwIHplcm9zKS4nLFxuICBdLFxuICBbXG4gICAgJ3RlY2hfaW1hY19nMycsXG4gICAgJ1RFQ0ggJiBXRUInLFxuICAgICdVbnZlaWxlZCBieSBBcHBsZSBpbiAxOTk4LCB3aGljaCBhbGwtaW4tb25lIHRyYW5zbHVjZW50IEJvbmRpIEJsdWUgZGVza3RvcCBjb21wdXRlciBkaXRjaGVkIHRoZSBmbG9wcHkgZHJpdmUgZm9yIFVTQj8nLFxuICAgIFsnaU1hYyBHMycsICdQb3dlckJvb2sgRzQnLCAnQXBwbGUgSUlncycsICdNYWMgQ2xhc3NpYyddLFxuICAgICdUaGUgY29sb3JmdWwgY2FuZHktc2hlbGwgaU1hYyBHMyBsYXRlciBhcnJpdmVkIGluIFN0cmF3YmVycnksIEJsdWViZXJyeSwgTGltZSwgR3JhcGUsIGFuZCBUYW5nZXJpbmUuJyxcbiAgXSxcbiAgW1xuICAgICd0ZWNoX2FpbV8xOTk3JyxcbiAgICAnVEVDSCAmIFdFQicsXG4gICAgJ0xhdW5jaGVkIGluIDE5OTcsIHdoYXQgdGVlbiBjaGF0IHN0YXBsZSBmZWF0dXJlZCBjdXN0b20gYnVkZHktbGlzdCBcIkF3YXkgTWVzc2FnZXNcIiBhbmQgY3JlYWtpbmcgZG9vciBzb3VuZHMgd2hlbiBmcmllbmRzIHNpZ25lZCBvbj8nLFxuICAgIFsnQU9MIEluc3RhbnQgTWVzc2VuZ2VyIChBSU0pJywgJ0lDUSBNYWlsJywgJ01TTiBTcGFjZXMnLCAnU2t5cGUnXSxcbiAgICAnQ3JhZnRpbmcgYSBjcnlwdGljIHNvbmctbHlyaWMgQUlNIEF3YXkgTWVzc2FnZSB3YXMgcGVhayBsYXRlLTkwcyBkaWdpdGFsIGN1bHR1cmUuJyxcbiAgXSxcbiAgW1xuICAgICd0ZWNoX25hcHN0ZXJfMTk5OScsXG4gICAgJ1RFQ0ggJiBXRUInLFxuICAgICdDcmVhdGVkIGJ5IGNvbGxlZ2Ugc3R1ZGVudCBTaGF3biBGYW5uaW5nIGluIDE5OTksIHdoaWNoIHBlZXItdG8tcGVlciBNUDMgc2hhcmluZyBzZXJ2aWNlIHNob29rIHRoZSBtdXNpYyBpbmR1c3RyeT8nLFxuICAgIFsnTmFwc3RlcicsICdMaW1lV2lyZScsICdLYXphYScsICdpVHVuZXMnXSxcbiAgICAnQXQgaXRzIHBlYWssIE5hcHN0ZXIgaGFkIHRlbnMgb2YgbWlsbGlvbnMgb2YgdXNlcnMgdHJhZGluZyBNUDNzIG92ZXIgZG9ybSBFdGhlcm5ldCBhbmQgZGlhbC11cC4nLFxuICBdLFxuICBbXG4gICAgJ3RlY2hfcGFsbV9waWxvdCcsXG4gICAgJ1RFQ0ggJiBXRUInLFxuICAgICdXaGF0IDE5OTBzIHBvY2tldCB0b3VjaHNjcmVlbiBvcmdhbml6ZXIgdXNlZCBhIHBsYXN0aWMgc3R5bHVzIGFuZCBcIkdyYWZmaXRpXCIgaGFuZHdyaXRpbmcgc3Ryb2tlcyB0byB0cmFjayBjb250YWN0cyBhbmQgY2FsZW5kYXJzPycsXG4gICAgWydQYWxtUGlsb3QnLCAnQmxhY2tCZXJyeSBDdXJ2ZScsICdpUG9kIFRvdWNoJywgJ1NpZGVraWNrJ10sXG4gICAgJ0JlZm9yZSBzbWFydHBob25lcywgYSBQYWxtUGlsb3QgY2xpcHBlZCB0byB5b3VyIGJlbHQgd2FzIHRoZSB1bHRpbWF0ZSA5MHMgYnVzaW5lc3MgZ2FkZ2V0LicsXG4gIF0sXG4gIFtcbiAgICAndGVjaF9nZW9jaXRpZXMnLFxuICAgICdURUNIICYgV0VCJyxcbiAgICAnV2hpY2ggbGF0ZS05MHMgd2ViLWhvc3Rpbmcgc2VydmljZSBsZXQgZmFucyBidWlsZCBmcmVlIGhvbWVwYWdlcyBwYWNrZWQgd2l0aCBzcGlubmluZyBHSUZzLCB2aXNpdG9yIGNvdW50ZXJzLCBhbmQgXCJVbmRlciBDb25zdHJ1Y3Rpb25cIiBzaWducz8nLFxuICAgIFsnR2VvQ2l0aWVzJywgJ015U3BhY2UnLCAnVHVtYmxyJywgJ1dvcmRQcmVzcyddLFxuICAgICdHZW9DaXRpZXMgb3JnYW5pemVkIHBlcnNvbmFsIHNpdGVzIGludG8gdGhlbWVkIFwibmVpZ2hib3Job29kc1wiIGxpa2UgQXJlYTUxLCBTaWxpY29uVmFsbGV5LCBhbmQgSG9sbHl3b29kLicsXG4gIF0sXG4gIFtcbiAgICAndGVjaF9lYmF5XzE5OTUnLFxuICAgICdURUNIICYgV0VCJyxcbiAgICAnRm91bmRlZCBpbiAxOTk1IGFzIEF1Y3Rpb25XZWIsIHdoaWNoIG9ubGluZSBtYXJrZXRwbGFjZSBmYW1vdXNseSBzb2xkIGEgYnJva2VuIGxhc2VyIHBvaW50ZXIgYXMgaXRzIHZlcnkgZmlyc3QgaXRlbT8nLFxuICAgIFsnZUJheScsICdBbWF6b24nLCAnQ3JhaWdzbGlzdCcsICdFdHN5J10sXG4gICAgJ1BpZXJyZSBPbWlkeWFyXFwncyBzaXRlIHdhcyByZW5hbWVkIGVCYXkgaW4gMTk5NyBhbmQgZnVlbGVkIHRoZSBsYXRlLTkwcyBCZWFuaWUgQmFieSBhdWN0aW9uIGJvb20uJyxcbiAgXSxcbiAgW1xuICAgICd0ZWNoX2FtYXpvbl9ib29rcycsXG4gICAgJ1RFQ0ggJiBXRUInLFxuICAgICdXaGVuIEFtYXpvbi5jb20gbGF1bmNoZWQgb25saW5lIGluIEp1bHkgMTk5NSwgd2hhdCB3YXMgdGhlIG9ubHkgcHJvZHVjdCBjYXRlZ29yeSBpdCBvcmlnaW5hbGx5IHNvbGQ/JyxcbiAgICBbJ0Jvb2tzJywgJ011c2ljIENEcycsICdWSFMgdGFwZXMnLCAnQ29tcHV0ZXIgcGFydHMnXSxcbiAgICAnQW1hem9uIGJpbGxlZCBpdHNlbGYgYXMgXCJFYXJ0aFxcJ3MgQmlnZ2VzdCBCb29rc3RvcmVcIiBiZWZvcmUgZXhwYW5kaW5nIHRvIG11c2ljIGFuZCB2aWRlb3MgaW4gMTk5OC4nLFxuICBdLFxuICBbXG4gICAgJ3RlY2hfbm9raWFfNTExMCcsXG4gICAgJ1RFQ0ggJiBXRUInLFxuICAgICdXaGljaCBpbmRlc3RydWN0aWJsZSBsYXRlLTkwcyBGaW5uaXNoIGNlbGwgcGhvbmUgY2FtZSB3aXRoIHN3YXBwYWJsZSBjb2xvcmVkIGZhY2VwbGF0ZXMgYW5kIHRoZSBhZGRpY3RpdmUgbW9ub2Nocm9tZSBnYW1lIFwiU25ha2VcIj8nLFxuICAgIFsnTm9raWEgNTExMCcsICdNb3Rvcm9sYSBSQVpSJywgJ1NvbnkgV2Fsa21hbiBQaG9uZScsICdCbGFja0JlcnJ5IFBlYXJsJ10sXG4gICAgJ05va2lhXFwncyBjbGFzc2ljIFNuYWtlIGdhbWUgb24gbW9ub2Nocm9tZSBMQ0Qgc2NyZWVucyBhdGUgdXAgbWlsbGlvbnMgb2YgaG91cnMgaW4gdGhlIGxhdGUgOTBzLicsXG4gIF0sXG4gIFtcbiAgICAndGVjaF96aXBfZHJpdmUnLFxuICAgICdURUNIICYgV0VCJyxcbiAgICAnSW50cm9kdWNlZCBieSBJb21lZ2EgaW4gMTk5NCwgd2hhdCB0aGljayBibHVlIDEwMCBNQiByZW1vdmFibGUgZGlzayBicmlkZ2VkIHRoZSBnYXAgYmV0d2VlbiBmbG9wcHkgZGlza3MgYW5kIENEIGJ1cm5lcnM/JyxcbiAgICBbJ1RoZSBaaXAgRGlzaycsICdUaGUgSmF6eiBDYXJkJywgJ1RoZSBNaW5pRGlzYycsICdUaGUgU0QgQ2FyZCddLFxuICAgICdBIHNpbmdsZSAxMDAgTUIgWmlwIERpc2sgaGVsZCBhcyBtdWNoIGRhdGEgYXMgcm91Z2hseSA3MCBzdGFuZGFyZCAzLjUtaW5jaCBmbG9wcHkgZGlza3MhJyxcbiAgXSxcbiAgW1xuICAgICd0ZWNoX2xpbnV4XzE5OTEnLFxuICAgICdURUNIICYgV0VCJyxcbiAgICAnSW4gMTk5MSwgRmlubmlzaCBzdHVkZW50IExpbnVzIFRvcnZhbGRzIHJlbGVhc2VkIHRoZSBmaXJzdCB2ZXJzaW9uIG9mIHdoaWNoIGZyZWUsIG9wZW4tc291cmNlIG9wZXJhdGluZyBzeXN0ZW0ga2VybmVsPycsXG4gICAgWydMaW51eCcsICdGcmVlQlNEJywgJ1NvbGFyaXMnLCAnQmVPUyddLFxuICAgICdUb2RheSwgTGludXggcG93ZXJzIG1vc3Qgd2ViIHNlcnZlcnMsIHN1cGVyY29tcHV0ZXJzLCBhbmQgQW5kcm9pZCBkZXZpY2VzIGFyb3VuZCB0aGUgd29ybGQuJyxcbiAgXSxcblxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIC8vIFBPUCBDVUxUVVJFICYgVE9ZUyAmIEZBRFMgKDEwIG5ldyBxdWVzdGlvbnMpXG4gIC8vID09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT1cbiAgW1xuICAgICdwb3BfZnVyYnlfMTk5OCcsXG4gICAgJ1RPWVMgJiBGQURTJyxcbiAgICAnV2hpY2ggb3dsLWxpa2Ugcm9ib3RpYyBwbHVzaCB0b3kgc3Bva2UgXCJGdXJiaXNoXCIgYW5kIHRyaWdnZXJlZCBmcmVuemllZCBob2xpZGF5IHNob3BwaW5nIGxpbmVzIGluIGxhdGUgMTk5OD8nLFxuICAgIFsnRnVyYnknLCAnVGlja2xlIE1lIEVsbW8nLCAnVGFtYWdvdGNoaScsICdHaWdhIFBldCddLFxuICAgICdPdmVyIDQwIG1pbGxpb24gRnVyYmllcyB3ZXJlIHNvbGQgaW4gdGhlaXIgZmlyc3QgdGhyZWUgeWVhcnMsIGFuZCBzb21lIG9mZmljZXMgZXZlbiBiYW5uZWQgdGhlbSBhcyBcImxpc3RlbmluZyBkZXZpY2VzXCIhJyxcbiAgXSxcbiAgW1xuICAgICdwb3BfdGlja2xlX2VsbW8nLFxuICAgICdUT1lTICYgRkFEUycsXG4gICAgJ1doaWNoIGdpZ2dsaW5nIHJlZCBwbHVzaCB0b3kgc3BhcmtlZCB0aGUgYmlnZ2VzdCB0b3ktc3RvcmUgY3JhemUgb2YgQ2hyaXN0bWFzIDE5OTY/JyxcbiAgICBbJ1RpY2tsZSBNZSBFbG1vJywgJ1RlZGR5IFJ1eHBpbicsICdDYWJiYWdlIFBhdGNoIEtpZCcsICdCZWFuaWUgQmFieSddLFxuICAgICdQcmVzc2luZyBFbG1vXFwncyB0dW1teSB0aHJlZSB0aW1lcyBzZW50IGhpbSBpbnRvIGEgc2hha2luZyBmaXQgb2YgbGF1Z2h0ZXIuJyxcbiAgXSxcbiAgW1xuICAgICdwb3Bfc3VwZXJfc29ha2VyJyxcbiAgICAnVE9ZUyAmIEZBRFMnLFxuICAgICdXaGF0IGljb25pYyAxOTkwcyBmb2FtLWRhcnQgYmxhc3RlciBicmFuZCBiZWNhbWUgc3lub255bW91cyB3aXRoIGluZG9vciBsaXZpbmctcm9vbSBiYXR0bGVzIGFuZCBicmlnaHQgbmVvbiBkYXJ0cz8nLFxuICAgIFsnTmVyZicsICdCb3AgSXQnLCAnS29vc2gnLCAnQ3Jvc3NmaXJlJ10sXG4gICAgJ1RoZSBOZXJmIEJvdyBcXCduXFwnIEFycm93ICgxOTkxKSBhbmQgU2hhcnBzaG9vdGVyICgxOTkyKSBraWNrZWQgb2ZmIHRoZSBmb2FtLWRhcnQgYmxhc3RlciBlcmEuJyxcbiAgXSxcbiAgW1xuICAgICdwb3BfbGlzYV9mcmFuaycsXG4gICAgJ1RPWVMgJiBGQURTJyxcbiAgICAnV2hpY2ggYXJ0aXN0XFwncyBicmFuZCBjb3ZlcmVkIDE5OTBzIHNjaG9vbCBmb2xkZXJzLCBUcmFwcGVyIEtlZXBlcnMsIGFuZCBzdGlja2VycyB3aXRoIG5lb24gcmFpbmJvdyBkb2xwaGlucywgdW5pY29ybnMsIGFuZCBsZW9wYXJkcz8nLFxuICAgIFsnTGlzYSBGcmFuaycsICdTYW5yaW8nLCAnS2VpdGggSGFyaW5nJywgJ1BhdWwgRnJhbmsnXSxcbiAgICAnTGlzYSBGcmFuayBiaW5kZXJzIHdlcmUgdGhlIHVsdGltYXRlIGVsZW1lbnRhcnktc2Nob29sIHN0YXR1cyBzeW1ib2wgYWxsIGRlY2FkZSBsb25nLicsXG4gIF0sXG4gIFtcbiAgICAncG9wX2R1bmthcm9vcycsXG4gICAgJ1BPUCBDVUxUVVJFJyxcbiAgICAnV2hpY2ggYmVsb3ZlZCAxOTkwcyBsdW5jaGJveCBzbmFjayBwYWlyZWQgdGlueSBrYW5nYXJvby1zaGFwZWQgZ3JhaGFtIGNvb2tpZXMgd2l0aCBhIHR1YiBvZiB2YW5pbGxhIGZyb3N0aW5nIGFuZCByYWluYm93IHNwcmlua2xlcz8nLFxuICAgIFsnRHVua2Fyb29zJywgJ0d1c2hlcnMnLCAnRnJ1aXQgYnkgdGhlIEZvb3QnLCAnTHVuY2hhYmxlcyddLFxuICAgICdJbnRyb2R1Y2VkIGluIDE5OTAsIER1bmthcm9vcyB3ZXJlIHNvIGZvbmRseSByZW1lbWJlcmVkIHRoYXQgdGhleSB3ZXJlIHJlbGF1bmNoZWQgMzAgeWVhcnMgbGF0ZXIuJyxcbiAgXSxcbiAgW1xuICAgICdwb3BfYnV0dGVyZmx5X2NsaXBzJyxcbiAgICAnUE9QIENVTFRVUkUnLFxuICAgICdXaGF0IHRpbnkgY29sb3JmdWwgcGxhc3RpYyBoYWlyIGFjY2Vzc29yaWVzIHdlcmUgY2xpcHBlZCBpbiByb3dzIGFjcm9zcyBtaWxsaW9ucyBvZiBsYXRlLTkwcyBoYWlyc3R5bGVzPycsXG4gICAgWydCdXR0ZXJmbHkgY2xpcHMnLCAnQmFuYW5hIGNvbWJzJywgJ0NyaW1waW5nIHBpbnMnLCAnVmVsdmV0IHJpYmJvbnMnXSxcbiAgICAnUGFpcmVkIHdpdGggcGxhdGZvcm0gc25lYWtlcnMgYW5kIHRhdHRvbyBjaG9rZXJzLCBtaW5pIGJ1dHRlcmZseSBjbGlwcyBydWxlZCAxOTk4LTE5OTkgc3R5bGUuJyxcbiAgXSxcbiAgW1xuICAgICdwb3Bfam5jb19qZWFucycsXG4gICAgJ1BPUCBDVUxUVVJFJyxcbiAgICAnV2hpY2ggbGF0ZS05MHMgc3RyZWV0d2VhciBicmFuZCB3YXMgZmFtb3VzIGZvciB1bHRyYS13aWRlLWxlZyBkZW5pbSBqZWFucyB3aXRoIGN1ZmZzIHdpZGUgZW5vdWdoIHRvIHN3YWxsb3cgeW91ciBzbmVha2Vycz8nLFxuICAgIFsnSk5DTycsICdGVUJVJywgJ1N0YXJ0ZXInLCAnQ3Jvc3MgQ29sb3VycyddLFxuICAgICdTb21lIEpOQ08gc3R5bGVzIGhhZCBsZWcgb3BlbmluZ3MgbWVhc3VyaW5nIG92ZXIgNDAgaW5jaGVzIGFyb3VuZCEnLFxuICBdLFxuICBbXG4gICAgJ3BvcF9zdGFydGVyX2phY2tldCcsXG4gICAgJ1BPUCBDVUxUVVJFJyxcbiAgICAnV2hpY2ggcHVmZnkgaGFsZi16aXAgcHVsbG92ZXIgc3BvcnRzIGphY2tldCB3aXRoIGEgZ2lhbnQgZnJvbnQgcG91Y2ggcG9ja2V0IHdhcyBhIG11c3QtaGF2ZSAxOTkwcyB3aW50ZXIgZmFzaGlvbiBpY29uPycsXG4gICAgWydBIFN0YXJ0ZXIgamFja2V0JywgJ0EgTWVtYmVycyBPbmx5IGphY2tldCcsICdBIGJvbWJlciB0cmVuY2gnLCAnQSBmbGVlY2UgdmVzdCddLFxuICAgICdDaGFybG90dGUgSG9ybmV0cyB0ZWFsLWFuZC1wdXJwbGUgU3RhcnRlciBqYWNrZXRzIHdlcmUgZXZlcnl3aGVyZSBpbiB0aGUgZWFybHkgOTBzXHUyMDE0ZXZlbiBmYXIgZnJvbSBOb3J0aCBDYXJvbGluYS4nLFxuICBdLFxuICBbXG4gICAgJ3BvcF9tYWdpY19leWUnLFxuICAgICdUT1lTICYgRkFEUycsXG4gICAgJ1doaWNoIDE5OTBzIGJvb2sgc2VyaWVzIGNoYWxsZW5nZWQgcGVvcGxlIHRvIGNyb3NzIHRoZWlyIGV5ZXMgYXQgc3dpcmxpbmcgcGF0dGVybnMgdW50aWwgYSBoaWRkZW4gM0QgaW1hZ2UgcG9wcGVkIG91dD8nLFxuICAgIFsnTWFnaWMgRXllJywgJ1doZXJlXFwncyBXYWxkbz8nLCAnR29vc2VidW1wcycsICdJIFNweSddLFxuICAgICdNYWdpYyBFeWUgYXV0b3N0ZXJlb2dyYW0gcG9zdGVycyBodW5nIGluIG1hbGxzIGFuZCBkb2N0b3Igd2FpdGluZyByb29tcyB0aHJvdWdob3V0IDE5OTMtMTk5NS4nLFxuICBdLFxuICBbXG4gICAgJ3BvcF9nb29zZWJ1bXBzJyxcbiAgICAnUE9QIENVTFRVUkUnLFxuICAgICdXcml0dGVuIGJ5IFIuTC4gU3RpbmUgc3RhcnRpbmcgaW4gMTk5Miwgd2hpY2ggc3Bvb2t5IGNoaWxkcmVuXFwncyBib29rIHNlcmllcyBoYWQgYnVtcHkgbmVvbiBjb3ZlcnMgYW5kIHR3aXN0cyBvbiBldmVyeSBwYWdlPycsXG4gICAgWydHb29zZWJ1bXBzJywgJ0FuaW1vcnBocycsICdGZWFyIFN0cmVldCcsICdTY2FyeSBTdG9yaWVzJ10sXG4gICAgJ1RpdGxlcyBsaWtlIFNheSBDaGVlc2UgYW5kIERpZSEgYW5kIE5pZ2h0IG9mIHRoZSBMaXZpbmcgRHVtbXkgc29sZCBodW5kcmVkcyBvZiBtaWxsaW9ucyBvZiBjb3BpZXMuJyxcbiAgXSxcblxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIC8vIFNDSUVOQ0UgJiBXT1JMRCAoNiBuZXcgcXVlc3Rpb25zKVxuICAvLyA9PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09XG4gIFtcbiAgICAnc2NpX2V1cm9fMTk5OScsXG4gICAgJ1NDSUVOQ0UgJiBXT1JMRCcsXG4gICAgJ0ludHJvZHVjZWQgYXMgYW4gZWxlY3Ryb25pYyBhY2NvdW50aW5nIGN1cnJlbmN5IGluIEphbnVhcnkgMTk5OSwgd2hhdCB1bmlmaWVkIEV1cm9wZWFuIGN1cnJlbmN5IHJlcGxhY2VkIGZyYW5jcywgbWFya3MsIGFuZCBsaXJlPycsXG4gICAgWydUaGUgRXVybycsICdUaGUgU3RlcmxpbmcnLCAnVGhlIEtyb25lJywgJ1RoZSBFQ1UgTm90ZSddLFxuICAgICdFdXJvIGJhbmtub3RlcyBhbmQgY29pbnMgZW50ZXJlZCBldmVyeWRheSBjaXJjdWxhdGlvbiB0aHJlZSB5ZWFycyBsYXRlciBvbiBKYW51YXJ5IDEsIDIwMDIuJyxcbiAgXSxcbiAgW1xuICAgICdzY2lfaXNzXzE5OTgnLFxuICAgICdTQ0lFTkNFICYgV09STEQnLFxuICAgICdJbiBOb3ZlbWJlciAxOTk4LCB0aGUgbGF1bmNoIG9mIHRoZSBSdXNzaWFuIFphcnlhIG1vZHVsZSBiZWdhbiBvcmJpdGFsIGFzc2VtYmx5IG9mIHdoYXQgaGlzdG9yaWMgc3BhY2Ugb3V0cG9zdD8nLFxuICAgIFsnVGhlIEludGVybmF0aW9uYWwgU3BhY2UgU3RhdGlvbicsICdNaXInLCAnU2t5bGFiJywgJ0x1bmFyIEdhdGV3YXknXSxcbiAgICAnVGhlIElTUyBoYXMgYmVlbiBjb250aW51b3VzbHkgaW5oYWJpdGVkIGJ5IGFzdHJvbmF1dHMgc2luY2UgTm92ZW1iZXIgMjAwMC4nLFxuICBdLFxuICBbXG4gICAgJ3NjaV9kZWVwX2JsdWUnLFxuICAgICdTQ0lFTkNFICYgV09STEQnLFxuICAgICdJbiBNYXkgMTk5NywgSUJNXFwncyBjaGVzcyBzdXBlcmNvbXB1dGVyIERlZXAgQmx1ZSBkZWZlYXRlZCB3aGljaCByZWlnbmluZyBXb3JsZCBDaGVzcyBDaGFtcGlvbiBpbiBhIHNpeC1nYW1lIG1hdGNoPycsXG4gICAgWydHYXJyeSBLYXNwYXJvdicsICdCb2JieSBGaXNjaGVyJywgJ0FuYXRvbHkgS2FycG92JywgJ01hZ251cyBDYXJsc2VuJ10sXG4gICAgJ0RlZXAgQmx1ZSBjb3VsZCBldmFsdWF0ZSAyMDAgbWlsbGlvbiBjaGVzcyBwb3NpdGlvbnMgcGVyIHNlY29uZC4nLFxuICBdLFxuICBbXG4gICAgJ3NjaV9jb21ldF9zbDknLFxuICAgICdTQ0lFTkNFICYgV09STEQnLFxuICAgICdJbiBKdWx5IDE5OTQsIGFzdHJvbm9tZXJzIHdhdGNoZWQgaW4gYXdlIGFzIGZyYWdtZW50cyBvZiBDb21ldCBTaG9lbWFrZXItTGV2eSA5IHNsYW1tZWQgaW50byB3aGljaCBnaWFudCBwbGFuZXQ/JyxcbiAgICBbJ0p1cGl0ZXInLCAnU2F0dXJuJywgJ01hcnMnLCAnTmVwdHVuZSddLFxuICAgICdJdCB3YXMgdGhlIGZpcnN0IGRpcmVjdCBvYnNlcnZhdGlvbiBvZiBhbiBleHRyYXRlcnJlc3RyaWFsIGNvbGxpc2lvbiBpbiBvdXIgc29sYXIgc3lzdGVtLicsXG4gIF0sXG4gIFtcbiAgICAnc2NpX2V4b3BsYW5ldF8xOTk1JyxcbiAgICAnU0NJRU5DRSAmIFdPUkxEJyxcbiAgICAnSW4gMTk5NSwgYXN0cm9ub21lcnMgTWljaGVsIE1heW9yIGFuZCBEaWRpZXIgUXVlbG96IGRpc2NvdmVyZWQgNTEgUGVnYXNpIGJcdTIwMTR0aGUgZmlyc3QgY29uZmlybWVkIHBsYW5ldCBvcmJpdGluZyB3aGF0PycsXG4gICAgWydBIFN1bi1saWtlIHN0YXIgb3V0c2lkZSBvdXIgc29sYXIgc3lzdGVtJywgJ0EgYmxhY2sgaG9sZScsICdIYWxsZXlcXCdzIENvbWV0JywgJ1RoZSBNb29uJ10sXG4gICAgJ1RoZWlyIGdyb3VuZGJyZWFraW5nIGV4b3BsYW5ldCBkaXNjb3ZlcnkgbGF0ZXIgZWFybmVkIHRoZSAyMDE5IE5vYmVsIFByaXplIGluIFBoeXNpY3MuJyxcbiAgXSxcbiAgW1xuICAgICdzY2lfaGFycnlfcG90dGVyXzE5OTcnLFxuICAgICdTQ0lFTkNFICYgV09STEQnLFxuICAgICdQdWJsaXNoZWQgaW4gdGhlIFVLIGluIEp1bmUgMTk5Nywgd2hhdCBkZWJ1dCBmYW50YXN5IG5vdmVsIGJ5IEouSy4gUm93bGluZyBraWNrZWQgb2ZmIGEgZ2xvYmFsIHJlYWRpbmcgcGhlbm9tZW5vbj8nLFxuICAgIFsnSGFycnkgUG90dGVyIGFuZCB0aGUgUGhpbG9zb3BoZXJcXCdzIFN0b25lJywgJ1RoZSBHb2xkZW4gQ29tcGFzcycsICdFcmFnb24nLCAnVGhlIExpZ2h0bmluZyBUaGllZiddLFxuICAgICdSZWxlYXNlZCBpbiB0aGUgVVMgaW4gMTk5OCBhcyBcIlNvcmNlcmVyXFwncyBTdG9uZVwiLCBpdCBsYXVuY2hlZCBvbmUgb2YgdGhlIGJlc3Qtc2VsbGluZyBib29rIHNlcmllcyBldmVyLicsXG4gIF0sXG5dKTtcbiIsICJpbXBvcnQgeyBNT1ZJRVNfQU5EX0FDVE9SU19QQUNLIH0gZnJvbSAnLi9xdWVzdGlvblBhY2tzL21vdmllc0FuZEFjdG9ycyc7XG5pbXBvcnQgeyBNVVNJQ19BTkRfU1BPUlRTX1BBQ0sgfSBmcm9tICcuL3F1ZXN0aW9uUGFja3MvbXVzaWNBbmRTcG9ydHMnO1xuaW1wb3J0IHsgVFZfR0FNRVNfVEVDSF9QT1BfUEFDSyB9IGZyb20gJy4vcXVlc3Rpb25QYWNrcy90dkdhbWVzVGVjaFBvcCc7XG5pbXBvcnQgdHlwZSB7IExpZ2h0bmluZ1F1ZXN0aW9uLCBUcml2aWFRdWVzdGlvbiB9IGZyb20gJy4vdHlwZXMnO1xuXG5leHBvcnQgY29uc3QgU1RBTkRBUkRfUVVFU1RJT05TOiBUcml2aWFRdWVzdGlvbltdID0gW1xuICAvLyBURUNIICYgV0VCXG4gIHtcbiAgICBpZDogJ3RlY2hfd3d3JyxcbiAgICBjYXRlZ29yeTogJ1RFQ0ggJiBXRUInLFxuICAgIHByb21wdDogJ0luIDE5OTEsIHdoaWNoIGdyb3VuZGJyZWFraW5nIGdsb2JhbCBpbmZvcm1hdGlvbiBzeXN0ZW0gb3BlbmVkIHB1YmxpY2x5IHRvIGludGVybmV0IHVzZXJzPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ1RoZSBXb3JsZCBXaWRlIFdlYicsXG4gICAgICAnQmx1ZXRvb3RoIFdpcmVsZXNzJyxcbiAgICAgICdGaWJlci1PcHRpYyBTYXRlbGxpdGUgVFYnLFxuICAgICAgJ0Nsb3VkIFN0cmVhbWluZyBWaWRlbycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1RpbSBCZXJuZXJzLUxlZSBwdWJsaXNoZWQgdGhlIGZpcnN0IHB1YmxpYyB3ZWJzaXRlIGluIEF1Z3VzdCAxOTkxLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAndGVjaF9zbXMnLFxuICAgIGNhdGVnb3J5OiAnVEVDSCAmIFdFQicsXG4gICAgcHJvbXB0OiAnV2hhdCBmZXN0aXZlIHR3by13b3JkIHBocmFzZSB3YXMgc2VudCBpbiB0aGUgdmVyeSBmaXJzdCBTTVMgdGV4dCBtZXNzYWdlIGluIERlY2VtYmVyIDE5OTI/JyxcbiAgICBvcHRpb25zOiBbJ0hhcHB5IE5ldyBZZWFyJywgJ0hlbGxvIFdvcmxkJywgJ01lcnJ5IENocmlzdG1hcycsICdUZXN0aW5nIDEyMyddLFxuICAgIGNvcnJlY3RJbmRleDogMixcbiAgICBmYWN0OiAnRW5naW5lZXIgTmVpbCBQYXB3b3J0aCBzZW50IFwiTWVycnkgQ2hyaXN0bWFzXCIgb3ZlciBhIFVLIGNlbGx1bGFyIG5ldHdvcmsgaW4gMTk5Mi4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3RlY2hfZHZkJyxcbiAgICBjYXRlZ29yeTogJ1RFQ0ggJiBXRUInLFxuICAgIHByb21wdDogJ1doaWNoIHNoaW55IG9wdGljYWwgZGlzYyBmb3JtYXQgZGVidXRlZCBpbiAxOTk2LTE5OTcgYW5kIGdyYWR1YWxseSByZXBsYWNlZCBWSFMgdGFwZXM/JyxcbiAgICBvcHRpb25zOiBbJ0JsdS1yYXkgRGlzYycsICdEVkQnLCAnTWluaURpc2MnLCAnTGFzZXJUYXBlJ10sXG4gICAgY29ycmVjdEluZGV4OiAxLFxuICAgIGZhY3Q6ICdEVkRzIGxhdW5jaGVkIGluIEphcGFuIGluIGxhdGUgMTk5NiBhbmQgaGl0IE5vcnRoIEFtZXJpY2FuIHNoZWx2ZXMgaW4gMTk5Ny4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3RlY2hfdXNiJyxcbiAgICBjYXRlZ29yeTogJ1RFQ0ggJiBXRUInLFxuICAgIHByb21wdDogJ0ludHJvZHVjZWQgaW4gMTk5Niwgd2hhdCBkb2VzIHRoZSBjb21wdXRlciBwb3J0IGFjcm9ueW0gXCJVU0JcIiBzdGFuZCBmb3I/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnVW5pZmllZCBTaWduYWwgQnJpZGdlJyxcbiAgICAgICdVbml2ZXJzYWwgU2VyaWFsIEJ1cycsXG4gICAgICAnVWx0cmEgU3BlZWQgQmFuZHdpZHRoJyxcbiAgICAgICdVc2VyIFN5c3RlbSBCYXknLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAxLFxuICAgIGZhY3Q6ICdVU0IgMS4wIGFycml2ZWQgaW4gSmFudWFyeSAxOTk2IHRvIHJlcGxhY2UgYSB0YW5nbGUgb2Ygc2VyaWFsIGFuZCBwYXJhbGxlbCBjYWJsZXMuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICd0ZWNoX21wMycsXG4gICAgY2F0ZWdvcnk6ICdURUNIICYgV0VCJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBjb21wcmVzc2VkIGRpZ2l0YWwgYXVkaW8gZmlsZSBmb3JtYXQgZXhwbG9kZWQgaW4gcG9wdWxhcml0eSBhY3Jvc3MgbGF0ZS05MHMgaG9tZSBQQ3M/JyxcbiAgICBvcHRpb25zOiBbJ0ZMQUMnLCAnTVAzJywgJ09HRycsICdNSURJLVgnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDEsXG4gICAgZmFjdDogJ01QMyBzaHJhbmsgQ0QtcXVhbGl0eSB0cmFja3MgdG8gcm91Z2hseSBvbmUtdGVudGggdGhlaXIgb3JpZ2luYWwgZmlsZSBzaXplLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAndGVjaF95MmsnLFxuICAgIGNhdGVnb3J5OiAnVEVDSCAmIFdFQicsXG4gICAgcHJvbXB0OiAnV2h5IGRpZCB0aGUgXCJZMksgQnVnXCIgd29ycnkgY29tcHV0ZXIgcHJvZ3JhbW1lcnMgYXMgdGhlIDE5OTBzIGNhbWUgdG8gYSBjbG9zZT8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdNb2RlbXMgY291bGQgbm90IGRpYWwgNC1kaWdpdCB5ZWFycycsXG4gICAgICAnVHdvLWRpZ2l0IHllYXJzIG1pZ2h0IHJvbGwgXCI5OVwiIHRvIFwiMDBcIicsXG4gICAgICAnQ1JUIG1vbml0b3JzIHdvdWxkIGxvc2UgY29sb3Igc3luYycsXG4gICAgICAnRmxvcHB5IGRpc2tzIGV4cGlyZWQgYWZ0ZXIgMTk5OScsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDEsXG4gICAgZmFjdDogJ0xlZ2FjeSBzb2Z0d2FyZSBzdG9yZWQgeWVhcnMgYXMgdHdvIGRpZ2l0cywgcmlza2luZyAyMDAwIGJlaW5nIG1pc3JlYWQgYXMgMTkwMC4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG5cbiAgLy8gUE9QIENVTFRVUkVcbiAge1xuICAgIGlkOiAncG9wX3Zoc19yZXdpbmQnLFxuICAgIGNhdGVnb3J5OiAnUE9QIENVTFRVUkUnLFxuICAgIHByb21wdDogJ1doYXQgY2xhc3NpYyAzLXdvcmQgcmVtaW5kZXIgc3RpY2tlciB3YXMgcGxhc3RlcmVkIG9uIG5lYXJseSBldmVyeSAxOTkwcyByZW50YWwgVkhTIHRhcGU/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnS2VlcCBJdCBSZWVsJyxcbiAgICAgICdCZSBLaW5kLCBSZXdpbmQnLFxuICAgICAgJ0Zhc3QgRm9yd2FyZCBPbmx5JyxcbiAgICAgICdSZXR1cm4gQnkgTWlkbmlnaHQnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAxLFxuICAgIGZhY3Q6ICdNYW55IHZpZGVvIHN0b3JlcyBldmVuIGNoYXJnZWQgYSBzbWFsbCBmZWUgaWYgeW91IHJldHVybmVkIGEgdGFwZSB1bi1yZXdvdW5kIScsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAncG9wX3BvZ3MnLFxuICAgIGNhdGVnb3J5OiAnUE9QIENVTFRVUkUnLFxuICAgIHByb21wdDogJ0luIHRoZSBtaWQtOTBzIHNjaG9vbHlhcmQgbWlsay1jYXAgZ2FtZSwgd2hhdCB3YXMgdGhlIGhlYXZ5IGRpc2MgdXNlZCB0byBmbGlwIGEgc3RhY2sgY2FsbGVkPycsXG4gICAgb3B0aW9uczogWydBIFNsYW1tZXInLCAnQSBTdHJpa2VyJywgJ0EgU3Bpbm5lcicsICdBIEJvdW5jZXInXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1BsYXllcnMgdG9zc2VkIHRoaWNrIHBsYXN0aWMgb3IgbWV0YWwgc2xhbW1lcnMgb250byBzdGFja3Mgb2YgY2FyZGJvYXJkIGNhcHMuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdwb3Bfa2V5Y2hhaW5fcGV0JyxcbiAgICBjYXRlZ29yeTogJ1BPUCBDVUxUVVJFJyxcbiAgICBwcm9tcHQ6ICdXaGF0IHBvY2tldC1zaXplZCAxOTk2IGVsZWN0cm9uaWMgZmFkIGhhZCBraWRzIGZyYW50aWNhbGx5IGZlZWRpbmcgYW5kIGNsZWFuaW5nIGEgcGl4ZWxhdGVkIHBldD8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdEaWdpdGFsIGtleWNoYWluIHZpcnR1YWwgcGV0cycsXG4gICAgICAnVm9pY2UtYWN0aXZhdGVkIHJvYm90IHdhdGNoZXMnLFxuICAgICAgJ0luZnJhcmVkIHRyYWRpbmcgcGFnZXJzJyxcbiAgICAgICdTb2xhciBwb2NrZXQgc3ludGhlc2l6ZXJzJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTWlsbGlvbnMgb2YgTENEIGtleWNoYWluIHZpcnR1YWwgcGV0cyBjaGlycGVkIGluc2lkZSBiYWNrcGFja3MgZHVyaW5nIHRoZSBsYXRlIDkwcy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3BvcF9zbGFuZ19hbGxfdGhhdCcsXG4gICAgY2F0ZWdvcnk6ICdQT1AgQ1VMVFVSRScsXG4gICAgcHJvbXB0OiAnSW4gY2xhc3NpYyAxOTkwcyBzbGFuZywgY29tcGxldGluZyB0aGUgcGhyYXNlIFwiQWxsIHRoYXQgYW5kIGEuLi5cIiBtZWFudCBzb21ldGhpbmcgd2FzIGF3ZXNvbWUuIFdoYXQgZmluaXNoZWQgaXQ/JyxcbiAgICBvcHRpb25zOiBbJ0J1Y2tldCBvZiBmcmllcycsICdCYWcgb2YgY2hpcHMnLCAnQ2FuIG9mIHNvZGEnLCAnU3RhY2sgb2YgdGFwZXMnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDEsXG4gICAgZmFjdDogJ1wiQWxsIHRoYXQgYW5kIGEgYmFnIG9mIGNoaXBzXCIgd2FzIHBlYWsgbWlkLTkwcyBwcmFpc2UgZm9yIGFueXRoaW5nIGV4dHJhIGNvb2wuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdwb3BfbW9vZF9yaW5ncycsXG4gICAgY2F0ZWdvcnk6ICdQT1AgQ1VMVFVSRScsXG4gICAgcHJvbXB0OiAnV2hpY2ggaWNvbmljIDkwcyBmYXNoaW9uIHRyZW5kIHBhaXJlZCBvdmVyc2l6ZWQgcGxhaWQgZmxhbm5lbCBzaGlydHMgd2l0aCBjb21iYXQgYm9vdHMgYW5kIHJpcHBlZCBkZW5pbT8nLFxuICAgIG9wdGlvbnM6IFsnRGlzY28gR2xhbScsICdHcnVuZ2UnLCAnVmFwb3J3YXZlJywgJ1N5bnRoLUdvdGgnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDEsXG4gICAgZmFjdDogJ0Jvcm4gaW4gdGhlIFBhY2lmaWMgTm9ydGh3ZXN0IG11c2ljIHNjZW5lLCBncnVuZ2UgZG9taW5hdGVkIGVhcmx5LTkwcyBmYXNoaW9uLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAncG9wX2Rpc3Bvc2FibGVfY2FtJyxcbiAgICBjYXRlZ29yeTogJ1BPUCBDVUxUVVJFJyxcbiAgICBwcm9tcHQ6ICdCZWZvcmUgY2FtZXJhIHBob25lcywgd2hhdCBzaW5nbGUtdXNlIDkwcyBwYXJ0eSBzdGFwbGUgaGFkIHRvIGJlIHdvdW5kIHdpdGggYSB0aHVtYndoZWVsIGFmdGVyIGV2ZXJ5IHNob3Q/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQSBkaXNwb3NhYmxlIGZpbG0gY2FtZXJhJyxcbiAgICAgICdBIHRoZXJtYWwgc3RpY2tlciBwcmludGVyJyxcbiAgICAgICdBIG1hZ25ldGljIHBob3RvIGZsb3BweScsXG4gICAgICAnQSBwb2NrZXQgY2FtY29yZGVyJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnWW91IGhhZCB0byBkcm9wIHRoZSB3aG9sZSBwbGFzdGljIGNhbWVyYSBhdCBhIDEtaG91ciBwaG90byBjb3VudGVyIHRvIHNlZSB5b3VyIHBpY3MhJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuXG4gIC8vIE1VU0lDICYgVklCRVNcbiAge1xuICAgIGlkOiAnbXVzaWNfY2RfYm9vbScsXG4gICAgY2F0ZWdvcnk6ICdNVVNJQyAmIFZJQkVTJyxcbiAgICBwcm9tcHQ6ICdEdXJpbmcgdGhlIDE5OTBzLCB3aGF0IHBvcnRhYmxlIG11c2ljIHBsYXllciBmZWF0dXJlZCBcIkFudGktU2tpcCBQcm90ZWN0aW9uXCIgZm9yIGJ1bXB5IGJ1cyByaWRlcz8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdQb3J0YWJsZSBDRCBwbGF5ZXInLFxuICAgICAgJ1JlZWwtdG8tcmVlbCBkZWNrJyxcbiAgICAgICdQb2NrZXQgdmlueWwgc3Bpbm5lcicsXG4gICAgICAnQ2Fzc2V0dGUgYm9vbWJveCcsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0VsZWN0cm9uaWMgc2hvY2sgYnVmZmVycyBwcmUtcmVhZCBhdWRpbyBpbnRvIG1lbW9yeSBzbyBmb290c3RlcHMgd291bGQgbm90IHNraXAgdHJhY2tzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbXVzaWNfbWFjYXJlbmEnLFxuICAgIGNhdGVnb3J5OiAnTVVTSUMgJiBWSUJFUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggaW5mZWN0aW91cyAxOTk2IGRhbmNlIGNyYXplIGhhZCBldmVyeW9uZSBleHRlbmRpbmcgYXJtcyBvdXQsIGZsaXBwaW5nIHBhbG1zLCBhbmQgaG9wcGluZyA5MCBkZWdyZWVzPycsXG4gICAgb3B0aW9uczogWydUaGUgSHVzdGxlJywgJ1RoZSBNYWNhcmVuYScsICdUaGUgQ2hhcmxlc3RvbicsICdUaGUgRWxlY3RyaWMgU2xpZGUnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDEsXG4gICAgZmFjdDogJ1RoZSBNYWNhcmVuYSBzcGVudCAxNCBzdHJhaWdodCB3ZWVrcyBhdCAjMSBvbiB0aGUgVVMgc2luZ2xlcyBjaGFydCBpbiAxOTk2LicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbXVzaWNfZ3J1bmdlX2NpdHknLFxuICAgIGNhdGVnb3J5OiAnTVVTSUMgJiBWSUJFUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggVVMgY2l0eSBiZWNhbWUgdGhlIHdvcmxkIGNhcGl0YWwgb2YgZWFybHktMTk5MHMgYWx0ZXJuYXRpdmUgZ3J1bmdlIHJvY2s/JyxcbiAgICBvcHRpb25zOiBbJ0F1c3RpbicsICdTZWF0dGxlJywgJ01pYW1pJywgJ0NoaWNhZ28nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDEsXG4gICAgZmFjdDogJ1NlYXR0bGUgY2x1YnMgYW5kIGluZGllIGxhYmVscyBsYXVuY2hlZCB0aGUgZ2xvYmFsIGdydW5nZSB3YXZlIGluIDE5OTEuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtdXNpY19taXh0YXBlJyxcbiAgICBjYXRlZ29yeTogJ01VU0lDICYgVklCRVMnLFxuICAgIHByb21wdDogJ0hvdyBkaWQgOTBzIHRlZW5zIGNvbW1vbmx5IHJlY29yZCB0aGVpciBmYXZvcml0ZSByYWRpbyBoaXRzIG9udG8gYSBibGFuayBjYXNzZXR0ZSBtaXh0YXBlPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ1ByZXNzaW5nIFJlY29yZCArIFBsYXkgd2hlbiB0aGUgREogc3RvcHBlZCB0YWxraW5nJyxcbiAgICAgICdEb3dubG9hZGluZyB0cmFja3MgdmlhIDNHIG1vYmlsZSBkYXRhJyxcbiAgICAgICdEcmFnZ2luZyBmaWxlcyBvbnRvIGEgVVNCIGZsYXNoIGRyaXZlJyxcbiAgICAgICdCZWFtaW5nIHNvbmdzIHRocm91Z2ggaW5mcmFyZWQgVFYgcmVtb3RlcycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1RpbWluZyB0aGUgcGF1c2UgYnV0dG9uIHJpZ2h0IGJlZm9yZSBhIHJhZGlvIERKIHNwb2tlIHdhcyBhIHRydWUgOTBzIGFydCBmb3JtLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcblxuICAvLyBNT1ZJRVMgJiBUVlxuICB7XG4gICAgaWQ6ICdtb3ZpZV9jZ2lfZmlyc3QnLFxuICAgIGNhdGVnb3J5OiAnTU9WSUVTICYgVFYnLFxuICAgIHByb21wdDogJ0luIDE5OTUsIGNpbmVtYSBoaXN0b3J5IHdhcyBtYWRlIHdpdGggdGhlIHJlbGVhc2Ugb2YgdGhlIGZpcnN0IGZlYXR1cmUtbGVuZ3RoIGZpbG0gY3JlYXRlZCBlbnRpcmVseSB3aXRoIHdoYXQ/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnM0QgQ29tcHV0ZXIgQW5pbWF0aW9uIChDR0kpJyxcbiAgICAgICdTdG9wLW1vdGlvbiBjbGF5JyxcbiAgICAgICdIb2xvZ3JhcGhpYyBwcm9qZWN0aW9uJyxcbiAgICAgICdIYW5kLXBhaW50ZWQgZ2xhc3MgY2VscycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJzE5OTUgdXNoZXJlZCBpbiB0aGUgZXJhIG9mIGZ1bGwtbGVuZ3RoIGNvbXB1dGVyLWFuaW1hdGVkIGZlYXR1cmUgZmlsbXMuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtb3ZpZV9kaW5vc2F1cnMnLFxuICAgIGNhdGVnb3J5OiAnTU9WSUVTICYgVFYnLFxuICAgIHByb21wdDogJ0EgMTk5MyBibG9ja2J1c3RlciBhYm91dCBhIHByZWhpc3RvcmljIHRoZW1lIHBhcmsgcmV2b2x1dGlvbml6ZWQgdmlzdWFsIGVmZmVjdHMgYnkgYmxlbmRpbmcgYW5pbWF0cm9uaWNzIHdpdGggd2hhdD8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdQaG90b3JlYWxpc3RpYyBDR0kgY3JlYXR1cmVzJyxcbiAgICAgICdJbmZyYXJlZCBuaWdodC12aXNpb24gZmlsbScsXG4gICAgICAnTWluaWF0dXJlIHBhcGVyIGN1dG91dHMnLFxuICAgICAgJ1NpbGVudC1lcmEgZG91YmxlIGV4cG9zdXJlJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVGhhdCAxOTkzIGhpdCBicm9rZSBib3gtb2ZmaWNlIHJlY29yZHMgYW5kIHJlZGVmaW5lZCBtb2Rlcm4gdmlzdWFsIGVmZmVjdHMuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICd0dl9jaGFubmVsX2d1aWRlJyxcbiAgICBjYXRlZ29yeTogJ01PVklFUyAmIFRWJyxcbiAgICBwcm9tcHQ6ICdJbiB0aGUgMTk5MHMsIGlmIHlvdSBtaXNzZWQgeW91ciBzaG93IGxpc3Rpbmcgb24gdGhlIHNjcm9sbGluZyBjYWJsZSBUViBHdWlkZSBjaGFubmVsLCB3aGF0IGRpZCB5b3UgaGF2ZSB0byBkbz8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdXYWl0IGZvciB0aGUgc2xvdyBncmlkIHRvIHNjcm9sbCBhbGwgdGhlIHdheSBiYWNrIGFyb3VuZCcsXG4gICAgICAnVm9pY2Utc2VhcmNoIGl0IG9uIHlvdXIgc21hcnQgcmVtb3RlJyxcbiAgICAgICdDaGVjayB0aGUgc2hvdyBvbiB5b3VyIHNtYXJ0d2F0Y2gnLFxuICAgICAgJ1ByZXNzIHJld2luZCBvbiBsaXZlIGJyb2FkY2FzdCBUVicsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0xvb2tpbmcgYXdheSBmb3IgNSBzZWNvbmRzIG1lYW50IHdhaXRpbmcgYW5vdGhlciBmdWxsIDItbWludXRlIHNjcm9sbCBsb29wIScsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbW92aWVfYnVsbGV0X3RpbWUnLFxuICAgIGNhdGVnb3J5OiAnTU9WSUVTICYgVFYnLFxuICAgIHByb21wdDogJ1doaWNoIGljb25pYyAxOTk5IHNjaS1maSBmaWxtIHBvcHVsYXJpemVkIFwiYnVsbGV0IHRpbWVcIiBzbG93LW1vdGlvbiAzNjAtZGVncmVlIGNhbWVyYSBzd2VlcHM/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQSBjeWJlcnB1bmsgdmlydHVhbC1yZWFsaXR5IHRocmlsbGVyJyxcbiAgICAgICdBIGRlZXAtc2VhIHN1Ym1hcmluZSBkcmFtYScsXG4gICAgICAnQSBtZWRpZXZhbCBzd29yZC1hbmQtc29yY2VyeSBlcGljJyxcbiAgICAgICdBIHNpbGVudCBibGFjay1hbmQtd2hpdGUgY29tZWR5JyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQSByaW5nIG9mIHN0aWxsIGNhbWVyYXMgZmlyZWQgaW4gcmFwaWQgc2VxdWVuY2UgY3JlYXRlZCB0aGUgZmFtb3VzIGZyb3plbi10aW1lIGNhbWVyYSBzd2lybC4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG5cbiAgLy8gR0FNRVMgJiBBUkNBREVcbiAge1xuICAgIGlkOiAnZ2FtZXNfM2RfbGVhcCcsXG4gICAgY2F0ZWdvcnk6ICdHQU1FUyAmIEFSQ0FERScsXG4gICAgcHJvbXB0OiAnVGhlIG1pZC0xOTkwcyBmaWZ0aCBjb25zb2xlIGdlbmVyYXRpb24gbWFya2VkIGdhbWluZ1xcJ3MgbWFzc2l2ZSBsZWFwIGZyb20gMkQgc3ByaXRlcyBpbnRvIHdoYXQ/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnUmVhbC10aW1lIDNEIHBvbHlnb25hbCBncmFwaGljcycsXG4gICAgICAnVmlydHVhbCByZWFsaXR5IGNvbnRhY3QgbGVuc2VzJyxcbiAgICAgICdDbG91ZC1vbmx5IHNlcnZlciByZW5kZXJpbmcnLFxuICAgICAgJ0JsYWNrLWFuZC13aGl0ZSB2ZWN0b3Igb3NjaWxsb3Njb3BlcycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ01pZC05MHMgMzItYml0IGFuZCA2NC1iaXQgY29uc29sZXMgYnJvdWdodCBDRC1ST00gYXVkaW8gYW5kIHJlYWwtdGltZSAzRCB3b3JsZHMgaG9tZS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2dhbWVzX21lbW9yeV9jYXJkJyxcbiAgICBjYXRlZ29yeTogJ0dBTUVTICYgQVJDQURFJyxcbiAgICBwcm9tcHQ6ICdCZWZvcmUgY29uc29sZXMgaGFkIGludGVybmFsIGhhcmQgZHJpdmVzLCB3aGVyZSBkaWQgbGF0ZS05MHMgcGxheWVycyBzYXZlIHRoZWlyIFJQRyBwcm9ncmVzcz8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdQbHVnLWluIHBsYXN0aWMgTWVtb3J5IENhcmRzJyxcbiAgICAgICdQcmludGVkIGJhcmNvZGUgcmVjZWlwdHMnLFxuICAgICAgJ0F1ZGlvIGNhc3NldHRlIHRhcGVzJyxcbiAgICAgICdDbG91ZCBhY2NvdW50cyBvdmVyIFdpLUZpJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTWFuYWdpbmcgMTUgcHJlY2lvdXMgc2F2ZSBibG9ja3Mgb24gYSB0aW55IHBsdWctaW4gbWVtb3J5IGNhcmQgd2FzIHNlcmlvdXMgYnVzaW5lc3MuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdnYW1lc19sYW5fcGFydHknLFxuICAgIGNhdGVnb3J5OiAnR0FNRVMgJiBBUkNBREUnLFxuICAgIHByb21wdDogJ1doYXQgZGlkIGxhdGUtOTBzIFBDIGdhbWVycyBoYXVsIG92ZXIgdG8gYSBmcmllbmRcXCdzIGJhc2VtZW50IGZvciBhbiBhbGwtbmlnaHQgXCJMQU4gUGFydHlcIj8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdIZWF2eSBiZWlnZSB0b3dlciBQQ3MgYW5kIGdpYW50IENSVCBtb25pdG9ycycsXG4gICAgICAnUG9ja2V0IHNtYXJ0cGhvbmVzIGFuZCBwb3dlciBiYW5rcycsXG4gICAgICAnU2F0ZWxsaXRlIGRpc2hlcyBhbmQgY2FyIGJhdHRlcmllcycsXG4gICAgICAnVHlwZXdyaXRlcnMgYW5kIGZheCBtYWNoaW5lcycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0x1Z2dpbmcgYSA0MC1wb3VuZCBDUlQgbW9uaXRvciB1cCBhIGZsaWdodCBvZiBzdGFpcnMgd2FzIGEgcml0ZSBvZiBwYXNzYWdlIGZvciA5MHMgUEMgZ2FtaW5nLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnZ2FtZXNfY2hlYXRfYm9vaycsXG4gICAgY2F0ZWdvcnk6ICdHQU1FUyAmIEFSQ0FERScsXG4gICAgcHJvbXB0OiAnQmVmb3JlIG9ubGluZSB3aWtpcywgd2hlcmUgZGlkIG1vc3QgOTBzIGtpZHMgZGlzY292ZXIgc2VjcmV0IGNoZWF0IGNvZGVzIGFuZCBib3NzIHN0cmF0ZWdpZXM/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnUHJpbnRlZCBnYW1pbmcgbWFnYXppbmVzIGFuZCBjaGVhdC1jb2RlIGJvb2tzJyxcbiAgICAgICdWb2ljZSBhc3Npc3RhbnRzIG9uIHNtYXJ0IHNwZWFrZXJzJyxcbiAgICAgICdMaXZlIHZpZGVvIHN0cmVhbXMgb24gbW9iaWxlIGFwcHMnLFxuICAgICAgJ1FSIGNvZGVzIHByaW50ZWQgb24gY2VyZWFsIGJveGVzJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTW9udGhseSBzdHJhdGVneSBtYWdhemluZXMgYW5kIGRvZy1lYXJlZCBjaGVhdCBib29rcyB3ZXJlIHByaXplZCBwbGF5Z3JvdW5kIHRyZWFzdXJlcy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG5cbiAgLy8gU0NJRU5DRSAmIFdPUkxEXG4gIHtcbiAgICBpZDogJ3NjaV9odWJibGUnLFxuICAgIGNhdGVnb3J5OiAnU0NJRU5DRSAmIFdPUkxEJyxcbiAgICBwcm9tcHQ6ICdMYXVuY2hlZCBpbnRvIGxvdyBFYXJ0aCBvcmJpdCBpbiBBcHJpbCAxOTkwLCB3aGF0IGZhbW91cyBzcGFjZSB0ZWxlc2NvcGUgdHJhbnNmb3JtZWQgb3VyIHZpZXcgb2YgdGhlIGNvc21vcz8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdUaGUgSHViYmxlIFNwYWNlIFRlbGVzY29wZScsXG4gICAgICAnVGhlIFZveWFnZXIgUHJvYmUnLFxuICAgICAgJ1RoZSBLZXBsZXIgT2JzZXJ2YXRvcnknLFxuICAgICAgJ1RoZSBBcG9sbG8gTHVuYXIgVGVsZXNjb3BlJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQWZ0ZXIgaXRzIDE5OTMgbWlycm9yIHNlcnZpY2luZyBtaXNzaW9uLCBIdWJibGUgZGVsaXZlcmVkIGljb25pYyBkZWVwLXNwYWNlIGltYWdlcy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3NjaV9kb2xseScsXG4gICAgY2F0ZWdvcnk6ICdTQ0lFTkNFICYgV09STEQnLFxuICAgIHByb21wdDogJ0Jvcm4gaW4gU2NvdGxhbmQgaW4gMTk5Niwgd2hhdCBraW5kIG9mIGFuaW1hbCB3YXMgRG9sbHksIHRoZSBmaXJzdCBtYW1tYWwgY2xvbmVkIGZyb20gYW4gYWR1bHQgY2VsbD8nLFxuICAgIG9wdGlvbnM6IFsnQSByYWJiaXQnLCAnQSBzaGVlcCcsICdBIGdvbGRlbiByZXRyaWV2ZXInLCAnQSBkb2xwaGluJ10sXG4gICAgY29ycmVjdEluZGV4OiAxLFxuICAgIGZhY3Q6ICdEb2xseSB0aGUgc2hlZXAgd2FzIGJvcm4gYXQgdGhlIFJvc2xpbiBJbnN0aXR1dGUgaW4gSnVseSAxOTk2LicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc2NpX2NodW5uZWwnLFxuICAgIGNhdGVnb3J5OiAnU0NJRU5DRSAmIFdPUkxEJyxcbiAgICBwcm9tcHQ6ICdPcGVuZWQgaW4gMTk5NCwgdGhlIENoYW5uZWwgVHVubmVsIChcIkNodW5uZWxcIikgY29ubmVjdGVkIEJyaXRhaW4gdG8gd2hpY2ggY291bnRyeSBiZW5lYXRoIHRoZSBzZWE/JyxcbiAgICBvcHRpb25zOiBbJ1NwYWluJywgJ0ZyYW5jZScsICdOb3J3YXknLCAnSXJlbGFuZCddLFxuICAgIGNvcnJlY3RJbmRleDogMSxcbiAgICBmYWN0OiAnQXQgNTAuNDUga20gbG9uZywgdGhlIENoYW5uZWwgVHVubmVsIGhhcyB0aGUgbG9uZ2VzdCB1bmRlcnNlYSByYWlsIHNlY3Rpb24gaW4gdGhlIHdvcmxkLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc2NpX2dwcycsXG4gICAgY2F0ZWdvcnk6ICdTQ0lFTkNFICYgV09STEQnLFxuICAgIHByb21wdDogJ1doaWNoIGdsb2JhbCBzYXRlbGxpdGUgbmF2aWdhdGlvbiBuZXR3b3JrIHJlYWNoZWQgZnVsbCBvcGVyYXRpb25hbCBjYXBhYmlsaXR5IGluIHRoZSBtaWQtMTk5MHM/JyxcbiAgICBvcHRpb25zOiBbJ0dQUycsICc1RyBDZWxsdWxhcicsICdSYWRhck5ldCcsICdIeXBlckxpbmsnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1RoZSAyNC1zYXRlbGxpdGUgR1BTIGNvbnN0ZWxsYXRpb24gcmVhY2hlZCBmdWxsIG9wZXJhdGlvbmFsIGNhcGFiaWxpdHkgaW4gMTk5NS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG5cbiAgLy8gVE9ZUyAmIEZBRFNcbiAge1xuICAgIGlkOiAndG95c19zbGFwX2JyYWNlbGV0JyxcbiAgICBjYXRlZ29yeTogJ1RPWVMgJiBGQURTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBlYXJseS05MHMgd3Jpc3QgYWNjZXNzb3J5IHNuYXBwZWQgc3RyYWlnaHQgaW50byBhIGNvaWxlZCBicmFjZWxldCB3aGVuIHNtYWNrZWQgYWdhaW5zdCB5b3VyIGFybT8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdBIHNsYXAgYnJhY2VsZXQnLFxuICAgICAgJ0EgbmVvbiBwYWdlciBjbGlwJyxcbiAgICAgICdBIGplbGx5IHdhdGNoIHN0cmFwJyxcbiAgICAgICdBIGhvbG9ncmFwaGljIGN1ZmYnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdCdWlsdCBhcm91bmQgYSBmbGV4aWJsZSBzdGVlbCB0YXBlLW1lYXN1cmUgc3RyaXAsIHNsYXAgYnJhY2VsZXRzIGJlY2FtZSBhIGh1Z2UgMTk5MCBzY2hvb2wgZmFkLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAndG95c19wbHVzaF90YWdzJyxcbiAgICBjYXRlZ29yeTogJ1RPWVMgJiBGQURTJyxcbiAgICBwcm9tcHQ6ICdEdXJpbmcgdGhlIGxhdGUtOTBzIHBsdXNoIHBlbGxldC1hbmltYWwgY3JhemUsIHdoYXQgdGlueSBjYXJkYm9hcmQgZGV0YWlsIGRpZCBjb2xsZWN0b3JzIG9ic2Vzc2l2ZWx5IHByb3RlY3QgaW4gcGxhc3RpYyBjYXNlcz8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdUaGUgaGVhcnQtc2hhcGVkIGhhbmcgdGFnJyxcbiAgICAgICdUaGUgc3RpdGNoZWQgYmFyY29kZSByaWJib24nLFxuICAgICAgJ1RoZSBtZXRhbGxpYyBlYXIgYmVsbCcsXG4gICAgICAnVGhlIGdsb3ctaW4tdGhlLWRhcmsgbm9zZScsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0NvbGxlY3RvcnMgYm91Z2h0IHNuYXAtb24gcGxhc3RpYyB0YWcgcHJvdGVjdG9ycyBiZWxpZXZpbmcgbWludCB0YWdzIHdvdWxkIGZ1bmQgY29sbGVnZSB0dWl0aW9uIScsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAndG95c19za2lwX2Fua2xlJyxcbiAgICBjYXRlZ29yeTogJ1RPWVMgJiBGQURTJyxcbiAgICBwcm9tcHQ6ICdXaGF0IDkwcyBwbGF5Z3JvdW5kIHRveSBsb29wZWQgYXJvdW5kIG9uZSBhbmtsZSB3aXRoIGEgdGV0aGVyZWQgd2hlZWwgdGhhdCBjb3VudGVkIGhvdyBtYW55IHRpbWVzIHlvdSBob3BwZWQgb3ZlciBpdD8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdBbiBhbmtsZSBza2lwLWNvdW50ZXIgaG9vcCcsXG4gICAgICAnQSBzcHJpbmctbG9hZGVkIHBvZ28gcmluZycsXG4gICAgICAnQSBnbG93LXJvcGUgYm9vbWVyYW5nJyxcbiAgICAgICdBIG1hZ25ldGljIGhvcHNjb3RjaCBkaXNjJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTWVjaGFuaWNhbCBjb3VudGVycyBvbiB0aGUgc3Bpbm5pbmcgd2hlZWwgdHVybmVkIGRyaXZld2F5IHNraXBwaW5nIGludG8gZmllcmNlIG5laWdoYm9yaG9vZCBoaWdoLXNjb3JlIGJhdHRsZXMuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICd0b3lzX3dhdGVyX2JsYXN0ZXInLFxuICAgIGNhdGVnb3J5OiAnVE9ZUyAmIEZBRFMnLFxuICAgIHByb21wdDogJ0ludHJvZHVjZWQgaW4gMTk5MCwgd2hhdCBwcmVzc3VyaXplZCBiYWNreWFyZCBzdW1tZXIgdG95IHJlcGxhY2VkIHRpbnkgdHJpZ2dlciBzcXVpcnQgZ3VucyB3aXRoIHB1bXAtYWN0aW9uIHN0cmVhbXM/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQWlyLXByZXNzdXJlIHdhdGVyIGJsYXN0ZXJzJyxcbiAgICAgICdTb2xhciBtaXN0IGNhbm5vbnMnLFxuICAgICAgJ0JhdHRlcnktcG93ZXJlZCBmb2FtIGhvc2VzJyxcbiAgICAgICdDTzIgYmFsbG9vbiBsYXVuY2hlcnMnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdJbnZlbnRlZCBieSBhZXJvc3BhY2UgZW5naW5lZXIgTG9ubmllIEpvaG5zb24sIHByZXNzdXJpemVkIHdhdGVyIGJsYXN0ZXJzIGRvbWluYXRlZCAxOTkwcyBzdW1tZXJzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAndG95c19pbmZsYXRhYmxlX2NoYWlyJyxcbiAgICBjYXRlZ29yeTogJ1RPWVMgJiBGQURTJyxcbiAgICBwcm9tcHQ6ICdXaGF0IHNxdWVha3ksIHRyYW5zbHVjZW50IG5lb24gcGllY2Ugb2YgZnVybml0dXJlIHdhcyB0aGUgdWx0aW1hdGUgbGF0ZS05MHMgYmVkcm9vbSBzdGF0dXMgc3ltYm9sPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ0FuIGluZmxhdGFibGUgY2xlYXIgdmlueWwgY2hhaXInLFxuICAgICAgJ0EgY2hyb21lIGZvbGRpbmcgaGFtbW9jaycsXG4gICAgICAnQSB2ZWx2ZXQgYmVhbmJhZyBzb2ZhJyxcbiAgICAgICdBIG1hZ25ldGljIGZsb2F0aW5nIHN0b29sJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVHJhbnNsdWNlbnQgcGluaywgbGltZSwgYW5kIGJsdWUgYmxvdy11cCBjaGFpcnMgbG9va2VkIHVsdHJhLWZ1dHVyaXN0aWNcdTIwMTR1bnRpbCB0aGV5IG1ldCBhIHNoYXJwIHppcHBlciEnLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3RveXNfZ2xvd19zdGFycycsXG4gICAgY2F0ZWdvcnk6ICdUT1lTICYgRkFEUycsXG4gICAgcHJvbXB0OiAnV2hhdCBpbmV4cGVuc2l2ZSAxOTkwcyBiZWRyb29tIGRlY29yIHR1cm5lZCBraWRzXFwnIGNlaWxpbmdzIGludG8gYSBnbG93aW5nIGdyZWVuIGdhbGF4eSBhcyBzb29uIGFzIHRoZSBsaWdodHMgd2VudCBvZmY/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnR2xvdy1pbi10aGUtZGFyayBwbGFzdGljIHN0YXJzJyxcbiAgICAgICdGaWJlci1vcHRpYyBjZWlsaW5nIHRpbGVzJyxcbiAgICAgICdMYXNlciBjb25zdGVsbGF0aW9uIGJ1bGJzJyxcbiAgICAgICdOZW9uIGNoYWxrIHBhaW50IG11cmFscycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1Bob3NwaG9yZXNjZW50IHBsYXN0aWMgc3RhcnMgc3R1Y2sgdXAgd2l0aCBwb3N0ZXIgcHV0dHkgd2VyZSBhIGZpeHR1cmUgb2YgOTBzIGJlZHJvb21zIGV2ZXJ5d2hlcmUuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuXG4gIC8vIE1PUkUgVEVDSCAmIFdFQlxuICB7XG4gICAgaWQ6ICd0ZWNoX2Zsb3BweV8zNScsXG4gICAgY2F0ZWdvcnk6ICdURUNIICYgV0VCJyxcbiAgICBwcm9tcHQ6ICdXaGF0IHdhcyB0aGUgc3RhbmRhcmQgc3RvcmFnZSBjYXBhY2l0eSBvZiBhIGhpZ2gtZGVuc2l0eSAzLjUtaW5jaCBmbG9wcHkgZGlzayB1c2VkIHRocm91Z2hvdXQgdGhlIDE5OTBzPycsXG4gICAgb3B0aW9uczogWycxLjQ0IE1CJywgJzY0IE1CJywgJzUxMiBLQicsICcxMjggTUInXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJzEuNDQgbWVnYWJ5dGVzIGNvdWxkIGhvbGQgZG96ZW5zIG9mIHNjaG9vbCBlc3NheXNcdTIwMTRhbmQgdG9kYXkgaXRzIGljb24gc3RpbGwgbWVhbnMgXCJTYXZlXCIhJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICd0ZWNoX3NjcmVlbnNhdmVyJyxcbiAgICBjYXRlZ29yeTogJ1RFQ0ggJiBXRUInLFxuICAgIHByb21wdDogJ1doeSBkaWQgMTk5MHMgZGVza3RvcCBjb21wdXRlcnMgcnVuIGFuaW1hdGVkIFwic2NyZWVuc2F2ZXJzXCIgbGlrZSBmbHlpbmcgdG9hc3RlcnMgb3IgM0QgcGlwZXMgd2hlbiBsZWZ0IGlkbGU/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnVG8gcHJldmVudCBzdGF0aWMgaW1hZ2VzIGZyb20gYnVybmluZyBpbnRvIENSVCBwaG9zcGhvcicsXG4gICAgICAnVG8gY29vbCBkb3duIHRoZSBmbG9wcHkgZGlzayBkcml2ZScsXG4gICAgICAnVG8ga2VlcCBkaWFsLXVwIG1vZGVtcyBjb25uZWN0ZWQgb3Zlcm5pZ2h0JyxcbiAgICAgICdUbyBkZWZyYWdtZW50IHRoZSBtb3VzZSB0cmFja2JhbGwnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdFYXJseSBDUlQgbW9uaXRvcnMgY291bGQgc3VmZmVyIHBlcm1hbmVudCBnaG9zdCBidXJuLWluIGlmIGEgYnJpZ2h0IHN0YXRpYyBzY3JlZW4gc2F0IHRvbyBsb25nLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAndGVjaF90cmFja2JhbGxfbW91c2UnLFxuICAgIGNhdGVnb3J5OiAnVEVDSCAmIFdFQicsXG4gICAgcHJvbXB0OiAnQmVmb3JlIG9wdGljYWwgbGFzZXIgbWljZSB0b29rIG92ZXIsIHdoYXQgbWFpbnRlbmFuY2UgY2hvcmUga2VwdCBhIDE5OTBzIGNvbXB1dGVyIG1vdXNlIHJvbGxpbmcgc21vb3RobHk/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnUG9wcGluZyBvdXQgdGhlIHJ1YmJlciBiYWxsIHRvIGNsZWFuIGxpbnQgb2ZmIHRoZSByb2xsZXJzJyxcbiAgICAgICdSZWZpbGxpbmcgaXRzIGluay10cmFja2luZyBjYXJ0cmlkZ2UnLFxuICAgICAgJ1BvbGlzaGluZyB0aGUgdW5kZXJzaWRlIG1pcnJvciBsZW5zJyxcbiAgICAgICdSZS13aW5kaW5nIHRoZSBjb2lsZWQgY3Vyc29yIHNwcmluZycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1R3aXN0aW5nIG9wZW4gdGhlIGJvdHRvbSBoYXRjaCB0byBzY3JhcGUgZHVzdCByaW5ncyBvZmYgdGhlIHRpbnkgcm9sbGVycyB3YXMgcHVyZSA5MHMgUEMgY2FyZS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3RlY2hfcGFnZXJfY29kZScsXG4gICAgY2F0ZWdvcnk6ICdURUNIICYgV0VCJyxcbiAgICBwcm9tcHQ6ICdJbiAxOTkwcyBiZWx0LWNsaXAgcGFnZXIgc2xhbmcsIHdoYXQgZGlkIHNlbmRpbmcgdGhlIG51bWVyaWMgY29kZSBcIjE0M1wiIHRvIGEgZnJpZW5kIG1lYW4/JyxcbiAgICBvcHRpb25zOiBbJ0kgTG92ZSBZb3UnLCAnQ2FsbCBNZSBCYWNrJywgJ01lZXQgQXQgTWFsbCcsICdSdW5uaW5nIExhdGUnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJzEtNC0zIG1hdGNoZWQgdGhlIGxldHRlciBjb3VudHMgaW4gXCJJXCIgKDEpLCBcIkxvdmVcIiAoNCksIGFuZCBcIllvdVwiICgzKSBvbiBudW1lcmljIHBhZ2Vycy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG5cbiAgLy8gTU9SRSBNVVNJQyAmIFZJQkVTXG4gIHtcbiAgICBpZDogJ211c2ljX2NkX2JpbmRlcicsXG4gICAgY2F0ZWdvcnk6ICdNVVNJQyAmIFZJQkVTJyxcbiAgICBwcm9tcHQ6ICdIb3cgZGlkIDkwcyBkcml2ZXJzIGtlZXAgNTArIGFsYnVtcyBvcmdhbml6ZWQgb24gdGhlIHBhc3NlbmdlciBzZWF0IHdpdGhvdXQgaGF1bGluZyBidWxreSBwbGFzdGljIGpld2VsIGNhc2VzPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ0EgemlwcGVyZWQgZmFicmljIENEIGJpbmRlcicsXG4gICAgICAnQSBkYXNoYm9hcmQgY2Fzc2V0dGUgY2Fyb3VzZWwnLFxuICAgICAgJ0EgbWFnbmV0aWMgZ2xvdmVib3ggcmFjaycsXG4gICAgICAnQSBzdGFjayBvZiBtaW5pLXZpbnlsIHNsZWV2ZXMnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdGbGlwcGluZyB0aHJvdWdoIGEgZ2lhbnQgemlwcGVyZWQgQ0Qgd2FsbGV0IGF0IGEgcmVkIGxpZ2h0IHdhcyB0aGUgb3JpZ2luYWwgcm9hZC10cmlwIHBsYXlsaXN0LicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbXVzaWNfaGlkZGVuX3RyYWNrJyxcbiAgICBjYXRlZ29yeTogJ01VU0lDICYgVklCRVMnLFxuICAgIHByb21wdDogJ1doYXQgc25lYWt5IGF1ZGlvIHN1cnByaXNlIGRpZCBtYW55IDE5OTBzIGJhbmRzIHR1Y2sgYWZ0ZXIgc2V2ZXJhbCBtaW51dGVzIG9mIHNpbGVuY2UgYXQgdGhlIGVuZCBvZiBhIENEPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ0Egc2VjcmV0IGhpZGRlbiBib251cyB0cmFjaycsXG4gICAgICAnQSBkaWFsLXVwIG1vZGVtIHdhbGxwYXBlciBmaWxlJyxcbiAgICAgICdBIGJhY2t3YXJkIGNhc3NldHRlIHJld2luZCB0b25lJyxcbiAgICAgICdBIHNwb2tlbiBsaW5lci1ub3RlcyBxdWl6JyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTGVhdmluZyBhIENEIHBsYXlpbmcgcGFzdCB0cmFjayAxMiBvZnRlbiByZXdhcmRlZCBsaXN0ZW5lcnMgd2l0aCBhbiB1bmxpc3RlZCBzdHVkaW8gamFtIScsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbXVzaWNfYm95YmFuZF9wb3AnLFxuICAgIGNhdGVnb3J5OiAnTVVTSUMgJiBWSUJFUycsXG4gICAgcHJvbXB0OiAnTGF0ZS0xOTkwcyB0ZWVuIHBvcCBleHBsb2RlZCB3b3JsZHdpZGUgd2l0aCBzeW5jaHJvbml6ZWQgY2hvcmVvZ3JhcGh5LCBtYXRjaGluZyBvdXRmaXRzLCBhbmQgd2hhdCBraW5kIG9mIHZvY2FsIGdyb3Vwcz8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdIYXJtb255IGJveSBiYW5kcyBhbmQgZ2lybCBncm91cHMnLFxuICAgICAgJ0EgY2FwcGVsbGEgYmFyYmVyc2hvcCBvY3RldHMnLFxuICAgICAgJ1NvbG8gYWNvdXN0aWMgZm9sayB0cmlvcycsXG4gICAgICAnQmlnLWJhbmQgc3dpbmcgb3JjaGVzdHJhcycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1RpZ2h0IG11bHRpLXBhcnQgaGFybW9uaWVzIGFuZCBzbGljayBtdXNpYyB2aWRlbyBkYW5jZSByb3V0aW5lcyBydWxlZCBsYXRlLTkwcyBwb3AgcmFkaW8uJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtdXNpY19ib29tYm94X3BlbmNpbCcsXG4gICAgY2F0ZWdvcnk6ICdNVVNJQyAmIFZJQkVTJyxcbiAgICBwcm9tcHQ6ICdXaGVuIGEgY2Fzc2V0dGUgcGxheWVyIGNoZXdlZCB1cCB5b3VyIGZhdm9yaXRlIHRhcGUgaW4gdGhlIDkwcywgd2hhdCBkZXNrIHRvb2wgd2FzIGZhbW91c2x5IHVzZWQgdG8gd2luZCB0aGUgcmliYm9uIGJhY2sgaW4/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQSBoZXhhZ29uYWwgIzIgcGVuY2lsJyxcbiAgICAgICdBIHBsYXN0aWMgcnVsZXIgZWRnZScsXG4gICAgICAnQSBiZW50IHBhcGVyY2xpcCBob29rJyxcbiAgICAgICdBIHJ1YmJlciBwaW5rIGVyYXNlcicsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0Egc3RhbmRhcmQgcGVuY2lsIGZpdCByaWdodCBpbnRvIHRoZSBjYXNzZXR0ZSBzcG9vbCB0ZWV0aCBzbyB5b3UgY291bGQgc3BpbiBsb29zZSB0YXBlIHRpZ2h0IGFnYWluLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcblxuICAvLyBNT1JFIE1PVklFUyAmIFRWXG4gIHtcbiAgICBpZDogJ3R2X3Zjcl9jbG9jaycsXG4gICAgY2F0ZWdvcnk6ICdNT1ZJRVMgJiBUVicsXG4gICAgcHJvbXB0OiAnV2hhdCBldGVybmFsbHkgYmxpbmtpbmcgZ3JlZW4gZGlzcGxheSBvbiAxOTkwcyBsaXZpbmctcm9vbSBWQ1JzIGJlY2FtZSBhIHJ1bm5pbmcgam9rZSBpbiBhbG1vc3QgZXZlcnkgaG91c2Vob2xkPycsXG4gICAgb3B0aW9uczogWycxMjowMCcsICcwMDowMCcsICc5OTo5OScsICc4ODo4OCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQWZ0ZXIgYW55IGJyaWVmIHBvd2VyIGZsaWNrZXIsIHNldHRpbmcgdGhlIFZDUiBjbG9jayB3YXMgc28gdGVkaW91cyBtb3N0IGZhbWlsaWVzIGxldCBcIjEyOjAwXCIgYmxpbmsgZm9yZXZlci4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3R2X2FmdGVyX3NjaG9vbCcsXG4gICAgY2F0ZWdvcnk6ICdNT1ZJRVMgJiBUVicsXG4gICAgcHJvbXB0OiAnSW4gdGhlIDE5OTBzLCBob3cgZGlkIGZhbnMgbWFrZSBzdXJlIHRoZXkgZGlkblxcJ3QgbWlzcyB0aGVpciBmYXZvcml0ZSB3ZWVrbHkgc2l0Y29tIHdoaWxlIGF3YXkgZnJvbSBob21lPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ1Byb2dyYW1taW5nIGEgYmxhbmsgVkhTIHRhcGUgb24gYSB0aW1lciBWQ1InLFxuICAgICAgJ1N0cmVhbWluZyB0aGUgZXBpc29kZSBvbiBhIHRhYmxldCBsYXRlcicsXG4gICAgICAnRG93bmxvYWRpbmcgYSBwb2RjYXN0IHJlY2FwJyxcbiAgICAgICdQYXVzaW5nIGxpdmUgYnJvYWRjYXN0IGNhYmxlIGZvciAzIGhvdXJzJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnU2V0dGluZyB0aGUgVkNSIHRpbWVyIHRvIHRoZSByaWdodCBjaGFubmVsIGFuZCBzcGVlZCAoU1AgdnMuIFNMUCkgd2FzIGhpZ2gtc3Rha2VzIDkwcyBlbmdpbmVlcmluZy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ21vdmllX2Rpc2FzdGVyX2Jvb20nLFxuICAgIGNhdGVnb3J5OiAnTU9WSUVTICYgVFYnLFxuICAgIHByb21wdDogJ1RoZSBsYXRlIDE5OTBzIHNhdyBhIG1hc3NpdmUgd2F2ZSBvZiBzdW1tZXIgYmxvY2tidXN0ZXIgc3BlY3RhY2xlcyBjZW50ZXJlZCBvbiB0b3JuYWRvZXMsIGFzdGVyb2lkcywgYW5kIHdoYXQ/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnSGlnaC1idWRnZXQgZGlzYXN0ZXIgZXBpY3MnLFxuICAgICAgJ1NpbGVudCBzbGFwc3RpY2sgc2hvcnRzJyxcbiAgICAgICdCbGFjay1hbmQtd2hpdGUgY291cnRyb29tIHBsYXlzJyxcbiAgICAgICczRCBjbGF5bWF0aW9uIG11c2ljYWxzJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQWR2YW5jaW5nIGRpZ2l0YWwgZWZmZWN0cyBtYWRlIDE5OTYtMTk5OCB0aGUgZ29sZGVuIGFnZSBvZiBiaWctc2NyZWVuIGRpc2FzdGVyIGJsb2NrYnVzdGVycy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3R2X2luZm9tZXJjaWFsJyxcbiAgICBjYXRlZ29yeTogJ01PVklFUyAmIFRWJyxcbiAgICBwcm9tcHQ6ICdMYXRlLW5pZ2h0IDE5OTBzIGNhYmxlIHRlbGV2aXNpb24gd2FzIHBhY2tlZCB3aXRoIDMwLW1pbnV0ZSBwcm9kdWN0IHBpdGNoZXMgZmFtb3VzIGZvciB3aGF0IGNsYXNzaWMgY2F0Y2hwaHJhc2U/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnXCJCdXQgd2FpdCBcdTIwMTQgdGhlcmVcXCdzIG1vcmUhXCInLFxuICAgICAgJ1wiU3dpcGUgdXAgdG8gc3Vic2NyaWJlIVwiJyxcbiAgICAgICdcIlRhcCB0aGUgbGluayBpbiBiaW8hXCInLFxuICAgICAgJ1wiU2NhbiB0aGlzIFFSIGNvZGUgbm93IVwiJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVG9sbC1mcmVlIDEtODAwIGhvdGxpbmVzIGFuZCBcIlNldCBpdCBhbmQgZm9yZ2V0IGl0IVwiIGtpdGNoZW4gZ2FkZ2V0cyBkZWZpbmVkIDIgQU0gOTBzIFRWLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcblxuICAvLyBNT1JFIEdBTUVTICYgQVJDQURFXG4gIHtcbiAgICBpZDogJ2dhbWVzX3NwbGl0X3NjcmVlbicsXG4gICAgY2F0ZWdvcnk6ICdHQU1FUyAmIEFSQ0FERScsXG4gICAgcHJvbXB0OiAnRHVyaW5nIGEgNC1wbGF5ZXIgMTk5MHMgY291Y2ggbXVsdGlwbGF5ZXIgbWF0Y2ggb24gb25lIENSVCBUViwgd2hhdCB1bndyaXR0ZW4gcnVsZSBkaWQgZXZlcnlvbmUgYWNjdXNlIHRoZWlyIGZyaWVuZHMgb2YgYnJlYWtpbmc/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnU2NyZWVuLXBlZWtpbmcgYXQgYW5vdGhlciBwbGF5ZXJcXCdzIHF1YWRyYW50JyxcbiAgICAgICdVc2luZyB2b2ljZSBjaGF0IG9uIGEgd2lyZWxlc3MgaGVhZHNldCcsXG4gICAgICAnTGFnLXN3aXRjaGluZyB0aGUgZmliZXIgcm91dGVyJyxcbiAgICAgICdEb3dubG9hZGluZyBwYXRjaCBub3RlcyBtaWQtbWF0Y2gnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdGb3VyIHRpbnkgY29ybmVycyBvbiBhIDIwLWluY2ggQ1JUIG1lYW50IFwiTm8gc2NyZWVuLWxvb2tpbmchXCIgZWNob2VkIGFjcm9zcyBldmVyeSA5MHMgbGl2aW5nIHJvb20uJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdnYW1lc19xdWFydGVyX2xpbmUnLFxuICAgIGNhdGVnb3J5OiAnR0FNRVMgJiBBUkNBREUnLFxuICAgIHByb21wdDogJ0luIGEgYnVzdGxpbmcgMTk5MHMgYXJjYWRlLCBob3cgZGlkIHlvdSBzaWxlbnRseSBjYWxsIFwibmV4dCBnYW1lXCIgb24gYSBjcm93ZGVkIGZpZ2h0aW5nLWdhbWUgY2FiaW5ldD8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdQbGFjaW5nIHlvdXIgcXVhcnRlciBvbiB0aGUgbW9uaXRvciBiZXplbCcsXG4gICAgICAnU2Nhbm5pbmcgeW91ciBhcmNhZGUgYXBwIFFSIGJhZGdlJyxcbiAgICAgICdTaWduaW5nIGEgZGlnaXRhbCB3YWl0bGlzdCB0YWJsZXQnLFxuICAgICAgJ1RhcHBpbmcgdGhlIGNvaW4gcmV0dXJuIHRocmVlIHRpbWVzJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQSByb3cgb2YgcXVhcnRlcnMgbGluZWQgdXAgYWxvbmcgdGhlIGdsYXNzIGJlemVsIHdhcyB0aGUgdW5pdmVyc2FsIGFyY2FkZSBxdWV1ZSBzeXN0ZW0uJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdnYW1lc19kZW1vX2Rpc2MnLFxuICAgIGNhdGVnb3J5OiAnR0FNRVMgJiBBUkNBREUnLFxuICAgIHByb21wdDogJ0hvdyBkaWQgbWFueSBsYXRlLTkwcyBjb25zb2xlIHBsYXllcnMgdGVzdC1kcml2ZSB1cGNvbWluZyBnYW1lcyBiZWZvcmUgYnV5aW5nIHRoZW0gYXQgdGhlIHN0b3JlPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ1BsYXlhYmxlIENEIGRlbW8gZGlzY3MgcGFja2VkIGluc2lkZSBtYWdhemluZXMnLFxuICAgICAgJ0ZyZWUgd2Vla2VuZCBjbG91ZC1zdHJlYW1pbmcgdHJpYWxzJyxcbiAgICAgICdJbnN0YW50IGRpZ2l0YWwgc3RvcmVmcm9udCBkb3dubG9hZHMnLFxuICAgICAgJ1FSIGNvZGVzIHByaW50ZWQgb24gc29kYSBjYW5zJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnS2lkcyByZXBsYXllZCB0aGUgc2FtZSBzaW5nbGUgbGV2ZWwgb24gYSBtYWdhemluZSBkZW1vIGRpc2MgZG96ZW5zIG9mIHRpbWVzIScsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcblxuICAvLyBNT1JFIFBPUCBDVUxUVVJFICYgU0NJRU5DRVxuICB7XG4gICAgaWQ6ICdwb3BfY2xlYXJfYmV2ZXJhZ2VzJyxcbiAgICBjYXRlZ29yeTogJ1BPUCBDVUxUVVJFJyxcbiAgICBwcm9tcHQ6ICdJbiB0aGUgZWFybHkgMTk5MHMsIGEgcXVpcmt5IG1hcmtldGluZyBjcmF6ZSBicmllZmx5IHR1cm5lZCBjb2xhcywgZGlzaCBzb2FwcywgYW5kIGV2ZW4gZWxlY3Ryb25pY3Mgd2hhdCB2aXN1YWwgc3R5bGU/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQ3J5c3RhbC1jbGVhciBhbmQgdHJhbnNwYXJlbnQnLFxuICAgICAgJ01hdHRlIGNoYWxrYm9hcmQgYmxhY2snLFxuICAgICAgJ0JydXNoZWQgY29wcGVyIHN0ZWFtcHVuaycsXG4gICAgICAnQ2Ftb3VmbGFnZSB2ZWx2ZXQnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdGcm9tIGNsZWFyIGNvbGEgdG8gc2VlLXRocm91Z2ggbGFuZGxpbmUgcGhvbmVzLCBcInRyYW5zcGFyZW50XCIgbWVhbnQgdWx0cmEtbW9kZXJuIGluIDE5OTItMTk5My4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3BvcF9zbGFuZ190YWxrX2hhbmQnLFxuICAgIGNhdGVnb3J5OiAnUE9QIENVTFRVUkUnLFxuICAgIHByb21wdDogJ1doaWNoIHNhc3N5IDE5OTBzIGNvbWViYWNrIGNhbWUgd2l0aCBhbiBvdXRzdHJldGNoZWQgcGFsbSBoZWxkIHVwIHRvIHN0b3AgYW4gYXJndW1lbnQ/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnXCJUYWxrIHRvIHRoZSBoYW5kIVwiJyxcbiAgICAgICdcIkNoZWNrIHRoZSBmZWVkIVwiJyxcbiAgICAgICdcIk11dGUgdGhlIG1pYyFcIicsXG4gICAgICAnXCJEcm9wIHRoZSBwaW4hXCInLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdcIlRhbGsgdG8gdGhlIGhhbmQsIFxcJ2NhdXNlIHRoZSBmYWNlIGFpblxcJ3QgbGlzdGVuaW5cXCchXCIgd2FzIHBlYWsgbWlkLTkwcyBwbGF5Z3JvdW5kIHNhc3MuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdzY2lfbWFyc19yb3ZlcicsXG4gICAgY2F0ZWdvcnk6ICdTQ0lFTkNFICYgV09STEQnLFxuICAgIHByb21wdDogJ0luIEp1bHkgMTk5Nywgd2hhdCBzaG9lYm94LXNpemVkIHJvYm90aWMgcm92ZXIgYmVjYW1lIHRoZSBmaXJzdCB3aGVlbGVkIHZlaGljbGUgdG8gcm92ZSBhY3Jvc3MgdGhlIHN1cmZhY2Ugb2YgTWFycz8nLFxuICAgIG9wdGlvbnM6IFsnU29qb3VybmVyJywgJ0N1cmlvc2l0eScsICdQZXJzZXZlcmFuY2UnLCAnVm95YWdlciddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQ2FycmllZCBieSBNYXJzIFBhdGhmaW5kZXIsIFNvam91cm5lciByb2xsZWQgb250byBNYXJ0aWFuIHNvaWwgaW4gMTk5NyBhbmQgb3BlcmF0ZWQgZm9yIDgzIHNvbHMhJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuXG4gIC8vIDkwcyBNT1ZJRVNcbiAge1xuICAgIGlkOiAnbW92aWVfanVyYXNzaWNfcGFyaycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgTU9WSUVTJyxcbiAgICBwcm9tcHQ6ICdJbiBTdGV2ZW4gU3BpZWxiZXJnXFwncyAxOTkzIGJsb2NrYnVzdGVyIFwiSnVyYXNzaWMgUGFya1wiLCB3aGF0IGlzIHRoZSBuYW1lIG9mIHRoZSBmaWN0aW9uYWwgaXNsYW5kIHdoZXJlIHRoZSBkaW5vc2F1ciBwYXJrIGlzIGJ1aWx0PycsXG4gICAgb3B0aW9uczogWydJc2xhIE51YmxhcicsICdTa3VsbCBJc2xhbmQnLCAnSXNsYSBTb3JuYScsICdBbWl0eSBJc2xhbmQnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0lzbGEgTnVibGFyIGhvc3RlZCB0aGUgb3JpZ2luYWwgcGFyayBpbiBKdXJhc3NpYyBQYXJrICgxOTkzKSwgd2hpbGUgSXNsYSBTb3JuYSBhcHBlYXJlZCBpbiB0aGUgMTk5NyBzZXF1ZWwuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtb3ZpZV9wdWxwX2ZpY3Rpb24nLFxuICAgIGNhdGVnb3J5OiAnOTBzIE1PVklFUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggMTk5NCBRdWVudGluIFRhcmFudGlubyBjcmltZSBmaWxtIHdlYXZlcyB0b2dldGhlciBzdG9yaWVzIG9mIGhpdG1lbiwgYSBib3hlciwgYW5kIGEgbXlzdGVyaW91cyBnbG93aW5nIGJyaWVmY2FzZT8nLFxuICAgIG9wdGlvbnM6IFsnUHVscCBGaWN0aW9uJywgJ1Jlc2Vydm9pciBEb2dzJywgJ0dvb2RmZWxsYXMnLCAnSGVhdCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnUHVscCBGaWN0aW9uIHdvbiB0aGUgUGFsbWUgZFxcJ09yIGF0IENhbm5lcyBhbmQgdGhlIEFjYWRlbXkgQXdhcmQgZm9yIEJlc3QgT3JpZ2luYWwgU2NyZWVucGxheS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ21vdmllX3RoZV9tYXRyaXgnLFxuICAgIGNhdGVnb3J5OiAnOTBzIE1PVklFUycsXG4gICAgcHJvbXB0OiAnSW4gdGhlIDE5OTkgc2NpLWZpIGhpdCBcIlRoZSBNYXRyaXhcIiwgd2hpY2ggY29sb3JlZCBwaWxsIGRvZXMgTW9ycGhldXMgb2ZmZXIgTmVvIHRvIGxlYXJuIHRoZSB0cnV0aCBhYm91dCByZWFsaXR5PycsXG4gICAgb3B0aW9uczogWydUaGUgUmVkIFBpbGwnLCAnVGhlIEJsdWUgUGlsbCcsICdUaGUgR3JlZW4gUGlsbCcsICdUaGUgU2lsdmVyIFBpbGwnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1Rha2luZyB0aGUgYmx1ZSBwaWxsIHJldHVybnMgTmVvIHRvIGhpcyBvbGQgbGlmZSwgd2hpbGUgdGhlIHJlZCBwaWxsIHNob3dzIGhvdyBkZWVwIHRoZSByYWJiaXQgaG9sZSBnb2VzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbW92aWVfdG95X3N0b3J5JyxcbiAgICBjYXRlZ29yeTogJzkwcyBNT1ZJRVMnLFxuICAgIHByb21wdDogJ1JlbGVhc2VkIGluIDE5OTUsIFwiVG95IFN0b3J5XCIgZm9sbG93cyBXb29keSB0aGUgY293Ym95IGFuZCB3aGljaCBuZXdseSBhcnJpdmVkIHNwYWNlLXJhbmdlciBhY3Rpb24gZmlndXJlPycsXG4gICAgb3B0aW9uczogWydCdXp6IExpZ2h0eWVhcicsICdDYXB0YWluIENvbWV0JywgJ1JleCBSYW5nZXInLCAnQXN0cm8gQm95J10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdUb3kgU3RvcnkgKDE5OTUpIHdhcyBQaXhhclxcJ3MgZGVidXQgZmVhdHVyZSBhbmQgdGhlIGZpcnN0IGVudGlyZWx5IGNvbXB1dGVyLWFuaW1hdGVkIGZlYXR1cmUgZmlsbS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ21vdmllX3RpdGFuaWMnLFxuICAgIGNhdGVnb3J5OiAnOTBzIE1PVklFUycsXG4gICAgcHJvbXB0OiAnSmFtZXMgQ2FtZXJvblxcJ3MgMTk5NyBlcGljIFwiVGl0YW5pY1wiIHdvbiBob3cgbWFueSBBY2FkZW15IEF3YXJkcywgdHlpbmcgdGhlIGFsbC10aW1lIE9zY2FyIHJlY29yZD8nLFxuICAgIG9wdGlvbnM6IFsnMTEgT3NjYXJzJywgJzcgT3NjYXJzJywgJzkgT3NjYXJzJywgJzE0IE9zY2FycyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVGl0YW5pYyBzd2VwdCAxMSBPc2NhcnMgaW5jbHVkaW5nIEJlc3QgUGljdHVyZSBhbmQgQmVzdCBEaXJlY3RvciwgdHlpbmcgQmVuLUh1clxcJ3MgMTk1OSByZWNvcmQuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtb3ZpZV9jbHVlbGVzcycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgTU9WSUVTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCAxOTk1IHRlZW4gY29tZWR5IHN0YXJyaW5nIEFsaWNpYSBTaWx2ZXJzdG9uZSBhcyBCZXZlcmx5IEhpbGxzIG1hdGNobWFrZXIgQ2hlciBIb3Jvd2l0eiBpcyBsb29zZWx5IGJhc2VkIG9uIEphbmUgQXVzdGVuXFwncyBcIkVtbWFcIj8nLFxuICAgIG9wdGlvbnM6IFsnQ2x1ZWxlc3MnLCAnMTAgVGhpbmdzIEkgSGF0ZSBBYm91dCBZb3UnLCBcIlNoZSdzIEFsbCBUaGF0XCIsIFwiQ2FuJ3QgSGFyZGx5IFdhaXRcIl0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdXcml0dGVuIGFuZCBkaXJlY3RlZCBieSBBbXkgSGVja2VybGluZywgQ2x1ZWxlc3MgcG9wdWxhcml6ZWQgXCJBcyBpZiFcIiBhbmQgOTBzIHBsYWlkIGZhc2hpb24uJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtb3ZpZV9mYXJnbycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgTU9WSUVTJyxcbiAgICBwcm9tcHQ6ICdUaGUgQ29lbiBicm90aGVyc1xcJyAxOTk2IGRhcmsgY29tZWR5IGNyaW1lIHRocmlsbGVyIFwiRmFyZ29cIiBmZWF0dXJlcyBhIHByZWduYW50IHBvbGljZSBjaGllZiBmcm9tIHdoaWNoIHNub3d5IHN0YXRlPycsXG4gICAgb3B0aW9uczogWydNaW5uZXNvdGEnLCAnTW9udGFuYScsICdXaXNjb25zaW4nLCAnTWljaGlnYW4nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0ZyYW5jZXMgTWNEb3JtYW5kIHdvbiB0aGUgQmVzdCBBY3RyZXNzIE9zY2FyIGZvciBwbGF5aW5nIEJyYWluZXJkLCBNaW5uZXNvdGEgcG9saWNlIGNoaWVmIE1hcmdlIEd1bmRlcnNvbi4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ21vdmllX2dvb2RmZWxsYXMnLFxuICAgIGNhdGVnb3J5OiAnOTBzIE1PVklFUycsXG4gICAgcHJvbXB0OiAnTWFydGluIFNjb3JzZXNlXFwncyAxOTkwIG1vYiBjbGFzc2ljIFwiR29vZGZlbGxhc1wiIGNocm9uaWNsZXMgdGhlIHJpc2UgYW5kIGZhbGwgb2Ygd2hpY2ggcmVhbC1saWZlIG1hZmlhIGFzc29jaWF0ZT8nLFxuICAgIG9wdGlvbnM6IFsnSGVucnkgSGlsbCcsICdUb255IE1vbnRhbmEnLCAnTWljaGFlbCBDb3JsZW9uZScsICdGcmFuayBDb3N0ZWxsbyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnUmF5IExpb3R0YSBwb3J0cmF5ZWQgSGVucnkgSGlsbCBhbG9uZ3NpZGUgUm9iZXJ0IERlIE5pcm8gYW5kIEpvZSBQZXNjaSwgd2hvIHdvbiBCZXN0IFN1cHBvcnRpbmcgQWN0b3IuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtb3ZpZV9zaGF3c2hhbmsnLFxuICAgIGNhdGVnb3J5OiAnOTBzIE1PVklFUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggMTk5NCBwcmlzb24gZHJhbWEgYmFzZWQgb24gYSBTdGVwaGVuIEtpbmcgbm92ZWxsYSBzdGFycyBUaW0gUm9iYmlucyBhcyBiYW5rZXIgQW5keSBEdWZyZXNuZT8nLFxuICAgIG9wdGlvbnM6IFsnVGhlIFNoYXdzaGFuayBSZWRlbXB0aW9uJywgJ1RoZSBHcmVlbiBNaWxlJywgJ0NvbiBBaXInLCAnVGhlIEZ1Z2l0aXZlJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdUaG91Z2ggbW9kZXN0IGF0IHRoZSBib3ggb2ZmaWNlIGluIDE5OTQsIFRoZSBTaGF3c2hhbmsgUmVkZW1wdGlvbiBiZWNhbWUgYSBtYXNzaXZlIFZIUyByZW50YWwgcGhlbm9tZW5vbi4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ21vdmllX2ZvcnJlc3RfZ3VtcCcsXG4gICAgY2F0ZWdvcnk6ICc5MHMgTU9WSUVTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCAxOTk0IEJlc3QgUGljdHVyZSB3aW5uZXIgb3BlbnMgd2l0aCBhIHdoaXRlIGZlYXRoZXIgZmxvYXRpbmcgdGhyb3VnaCB0aGUgYWlyIG9udG8gYSBidXMtc3RvcCBiZW5jaCBpbiBTYXZhbm5haCwgR2VvcmdpYT8nLFxuICAgIG9wdGlvbnM6IFsnRm9ycmVzdCBHdW1wJywgJ1NhdmluZyBQcml2YXRlIFJ5YW4nLCAnQXBvbGxvIDEzJywgJ0JpZyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnRm9ycmVzdCBHdW1wIHdvbiBzaXggQWNhZGVteSBBd2FyZHMsIGluY2x1ZGluZyBCZXN0IFBpY3R1cmUsIEJlc3QgRGlyZWN0b3IsIGFuZCBCZXN0IEFjdG9yLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbW92aWVfaG9tZV9hbG9uZScsXG4gICAgY2F0ZWdvcnk6ICc5MHMgTU9WSUVTJyxcbiAgICBwcm9tcHQ6ICdJbiB0aGUgMTk5MCBob2xpZGF5IGNvbWVkeSBcIkhvbWUgQWxvbmVcIiwgd2hhdCBuaWNrbmFtZSBkbyBidXJnbGFycyBIYXJyeSBhbmQgTWFydiBnaXZlIHRoZW1zZWx2ZXM/JyxcbiAgICBvcHRpb25zOiBbJ1RoZSBXZXQgQmFuZGl0cycsICdUaGUgRnJvc3R5IENyb29rcycsICdUaGUgTWlkbmlnaHQgQnVyZ2xhcnMnLCAnVGhlIENoaW1uZXkgR2FuZyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTWFydiBpbnNpc3RzIG9uIGxlYXZpbmcgdGhlIHdhdGVyIHJ1bm5pbmcgaW4gZXZlcnkgaG91c2UgdGhleSByb2JcdTIwMTRtYWtpbmcgdGhlbSB0aGUgXCJXZXQgQmFuZGl0cy5cIicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbW92aWVfc2lsZW5jZV9sYW1icycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgTU9WSUVTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCAxOTkxIHBzeWNob2xvZ2ljYWwgdGhyaWxsZXIgYmVjYW1lIG9ubHkgdGhlIHRoaXJkIGZpbG0gZXZlciB0byBzd2VlcCBhbGwgZml2ZSBtYWpvciBcIkJpZyBGaXZlXCIgT3NjYXJzPycsXG4gICAgb3B0aW9uczogWydUaGUgU2lsZW5jZSBvZiB0aGUgTGFtYnMnLCAnU2U3ZW4nLCAnTWlzZXJ5JywgJ0NhcGUgRmVhciddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVGhlIFNpbGVuY2Ugb2YgdGhlIExhbWJzIHdvbiBCZXN0IFBpY3R1cmUsIERpcmVjdG9yLCBBY3RvciwgQWN0cmVzcywgYW5kIEFkYXB0ZWQgU2NyZWVucGxheSBpbiAxOTkyLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcblxuICAvLyA5MHMgQUNUT1JTXG4gIHtcbiAgICBpZDogJ2FjdG9yX3RvbV9oYW5rcycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQUNUT1JTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBhY3RvciB3b24gYmFjay10by1iYWNrIEJlc3QgQWN0b3IgT3NjYXJzIGluIHRoZSAxOTkwcyBmb3IgXCJQaGlsYWRlbHBoaWFcIiAoMTk5MykgYW5kIFwiRm9ycmVzdCBHdW1wXCIgKDE5OTQpPycsXG4gICAgb3B0aW9uczogWydUb20gSGFua3MnLCAnS2V2aW4gQ29zdG5lcicsICdEZW56ZWwgV2FzaGluZ3RvbicsICdSb2JpbiBXaWxsaWFtcyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVG9tIEhhbmtzIGpvaW5lZCBTcGVuY2VyIFRyYWN5IGFzIG9ubHkgdGhlIHNlY29uZCBhY3RvciBpbiBoaXN0b3J5IHRvIHdpbiBjb25zZWN1dGl2ZSBCZXN0IEFjdG9yIE9zY2Fycy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2FjdG9yX3NhbmRyYV9idWxsb2NrJyxcbiAgICBjYXRlZ29yeTogJzkwcyBBQ1RPUlMnLFxuICAgIHByb21wdDogJ1doaWNoIGFjdHJlc3MgYnJva2Ugb3V0IGluIDE5OTQgcGxheWluZyBBbm5pZSBQb3J0ZXIsIHRoZSBwYXNzZW5nZXIgd2hvIGtlZXBzIGEgYm9vYnktdHJhcHBlZCBidXMgYWJvdmUgNTAgbXBoIGluIFwiU3BlZWRcIj8nLFxuICAgIG9wdGlvbnM6IFsnU2FuZHJhIEJ1bGxvY2snLCAnTWVnIFJ5YW4nLCAnQ2FtZXJvbiBEaWF6JywgJ0RyZXcgQmFycnltb3JlJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdTcGVlZCBwcm9wZWxsZWQgU2FuZHJhIEJ1bGxvY2sgaW50byA5MHMgQS1saXN0IHN0YXJkb20gYWxvbmdzaWRlIGhpdHMgbGlrZSBXaGlsZSBZb3UgV2VyZSBTbGVlcGluZy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2FjdG9yX3dpbGxfc21pdGgnLFxuICAgIGNhdGVnb3J5OiAnOTBzIEFDVE9SUycsXG4gICAgcHJvbXB0OiAnQmVmb3JlIHNhdmluZyBFYXJ0aCBpbiBcIkluZGVwZW5kZW5jZSBEYXlcIiAoMTk5NikgYW5kIFwiTWVuIGluIEJsYWNrXCIgKDE5OTcpLCBXaWxsIFNtaXRoIHN0YXJyZWQgaW4gd2hpY2ggaWNvbmljIDkwcyBzaXRjb20/JyxcbiAgICBvcHRpb25zOiBbJ1RoZSBGcmVzaCBQcmluY2Ugb2YgQmVsLUFpcicsICdGYW1pbHkgTWF0dGVycycsICdNYXJ0aW4nLCAnTGl2aW5nIFNpbmdsZSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVGhlIEZyZXNoIFByaW5jZSBvZiBCZWwtQWlyIHJhbiBmb3Igc2l4IHNlYXNvbnMgZnJvbSAxOTkwIHRvIDE5OTYgYW5kIGxhdW5jaGVkIFdpbGwgU21pdGhcXCdzIGZpbG0gY2FyZWVyLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYWN0b3JfanVsaWFfcm9iZXJ0cycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQUNUT1JTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBhY3RyZXNzIGJlY2FtZSBhIHRvcCAxOTkwcyByb20tY29tIGJveC1vZmZpY2Ugc3RhciB3aXRoIFwiUHJldHR5IFdvbWFuXCIsIFwiTXkgQmVzdCBGcmllbmRcXCdzIFdlZGRpbmdcIiwgYW5kIFwiTm90dGluZyBIaWxsXCI/JyxcbiAgICBvcHRpb25zOiBbJ0p1bGlhIFJvYmVydHMnLCAnTmljb2xlIEtpZG1hbicsICdNaWNoZWxsZSBQZmVpZmZlcicsICdXaW5vbmEgUnlkZXInXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1ByZXR0eSBXb21hbiAoMTk5MCkgZWFybmVkIEp1bGlhIFJvYmVydHMgYW4gT3NjYXIgbm9taW5hdGlvbiBhbmQgY2VtZW50ZWQgaGVyIGFzIGEgZGVjYWRlLWRlZmluaW5nIHN0YXIuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdhY3Rvcl9rZWFudV9yZWV2ZXMnLFxuICAgIGNhdGVnb3J5OiAnOTBzIEFDVE9SUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggMTk5MHMgYWN0aW9uIHN0YXIgcGxheWVkIEZCSSBhZ2VudCBKb2hubnkgVXRhaCBpbiBcIlBvaW50IEJyZWFrXCIsIEphY2sgVHJhdmVuIGluIFwiU3BlZWRcIiwgYW5kIE5lbyBpbiBcIlRoZSBNYXRyaXhcIj8nLFxuICAgIG9wdGlvbnM6IFsnS2VhbnUgUmVldmVzJywgJ05pY29sYXMgQ2FnZScsICdCcmFkIFBpdHQnLCAnQ2hyaXN0aWFuIFNsYXRlciddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnS2VhbnUgUmVldmVzIGFuY2hvcmVkIHRocmVlIG9mIHRoZSAxOTkwc1xcJyBtb3N0IGluZmx1ZW50aWFsIGFjdGlvbiBjbGFzc2ljcyBhY3Jvc3MgdGhlIHdob2xlIGRlY2FkZS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2FjdG9yX2xlb19kaWNhcHJpbycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQUNUT1JTJyxcbiAgICBwcm9tcHQ6ICdCZWZvcmUgXCJUaXRhbmljXCIgKDE5OTcpLCBMZW9uYXJkbyBEaUNhcHJpbyBlYXJuZWQgaGlzIGZpcnN0IE9zY2FyIG5vbWluYXRpb24gZm9yIHdoaWNoIDE5OTMgZHJhbWEgb3Bwb3NpdGUgSm9obm55IERlcHA/JyxcbiAgICBvcHRpb25zOiBbXCJXaGF0J3MgRWF0aW5nIEdpbGJlcnQgR3JhcGVcIiwgJ1RoZSBCYXNrZXRiYWxsIERpYXJpZXMnLCAnUm9tZW8gKyBKdWxpZXQnLCAnVGhlIFF1aWNrIGFuZCB0aGUgRGVhZCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQXQgYWdlIDE5LCBEaUNhcHJpbyByZWNlaXZlZCBhIEJlc3QgU3VwcG9ydGluZyBBY3RvciBub21pbmF0aW9uIGZvciBwbGF5aW5nIEFybmllIEdyYXBlLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYWN0b3JfamltX2NhcnJleScsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQUNUT1JTJyxcbiAgICBwcm9tcHQ6ICdJbiBhIGhpc3RvcmljIDE5OTQgY29tZWR5IHN0cmVhaywgSmltIENhcnJleSBzdGFycmVkIGluIFwiQWNlIFZlbnR1cmFcIiwgXCJEdW1iIGFuZCBEdW1iZXJcIiwgYW5kIHdoaWNoIGdyZWVuLWZhY2VkIGNvbWVkeT8nLFxuICAgIG9wdGlvbnM6IFsnVGhlIE1hc2snLCAnTGlhciBMaWFyJywgJ1RoZSBDYWJsZSBHdXknLCAnQmF0bWFuIEZvcmV2ZXInXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0FsbCB0aHJlZSAxOTk0IEppbSBDYXJyZXkgY29tZWRpZXMgYmVjYW1lIG1hc3NpdmUgYm94LW9mZmljZSBzbWFzaGVzIGluIGEgc2luZ2xlIGNhbGVuZGFyIHllYXIuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdhY3Rvcl9kZW56ZWxfd2FzaGluZ3RvbicsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQUNUT1JTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBhY2NsYWltZWQgYWN0b3IgZWFybmVkIDE5OTBzIE9zY2FyIG5vbWluYXRpb25zIGZvciBwbGF5aW5nIFwiTWFsY29sbSBYXCIgKDE5OTIpIGFuZCBib3hlciBSdWJpbiBDYXJ0ZXIgaW4gXCJUaGUgSHVycmljYW5lXCIgKDE5OTkpPycsXG4gICAgb3B0aW9uczogWydEZW56ZWwgV2FzaGluZ3RvbicsICdNb3JnYW4gRnJlZW1hbicsICdTYW11ZWwgTC4gSmFja3NvbicsICdMYXVyZW5jZSBGaXNoYnVybmUnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0RlbnplbCBXYXNoaW5ndG9uIGFsc28gaGVhZGxpbmVkIDkwcyBoaXRzIGxpa2UgUGhpbGFkZWxwaGlhLCBDcmltc29uIFRpZGUsIGFuZCBUaGUgUGVsaWNhbiBCcmllZi4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2FjdG9yX3JvYmluX3dpbGxpYW1zJyxcbiAgICBjYXRlZ29yeTogJzkwcyBBQ1RPUlMnLFxuICAgIHByb21wdDogJ1doaWNoIGJlbG92ZWQgYWN0b3Igdm9pY2VkIHRoZSBHZW5pZSBpbiAxOTkyXFwncyBcIkFsYWRkaW5cIiBhbmQgd29uIGEgMTk5OCBCZXN0IFN1cHBvcnRpbmcgQWN0b3IgT3NjYXIgZm9yIFwiR29vZCBXaWxsIEh1bnRpbmdcIj8nLFxuICAgIG9wdGlvbnM6IFsnUm9iaW4gV2lsbGlhbXMnLCAnU3RldmUgTWFydGluJywgJ0JpbGwgTXVycmF5JywgJ0VkZGllIE11cnBoeSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnUm9iaW4gV2lsbGlhbXMgYWxzbyBzdGFycmVkIGluIDkwcyBmYXZvcml0ZXMgSG9vaywgTXJzLiBEb3VidGZpcmUsIGFuZCBKdW1hbmppLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYWN0b3Jfam9kaWVfZm9zdGVyJyxcbiAgICBjYXRlZ29yeTogJzkwcyBBQ1RPUlMnLFxuICAgIHByb21wdDogJ1doaWNoIGFjdHJlc3Mgd29uIGhlciBzZWNvbmQgQWNhZGVteSBBd2FyZCBmb3IgcG9ydHJheWluZyBGQkkgdHJhaW5lZSBDbGFyaWNlIFN0YXJsaW5nIGluIDE5OTFcXCdzIFwiVGhlIFNpbGVuY2Ugb2YgdGhlIExhbWJzXCI/JyxcbiAgICBvcHRpb25zOiBbJ0pvZGllIEZvc3RlcicsICdTaWdvdXJuZXkgV2VhdmVyJywgJ01lcnlsIFN0cmVlcCcsICdEZW1pIE1vb3JlJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdKb2RpZSBGb3N0ZXIgd29uIEJlc3QgQWN0cmVzcyBhdCBhZ2UgMjksIGZvbGxvd2luZyBoZXIgZWFybGllciB3aW4gZm9yIFRoZSBBY2N1c2VkLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYWN0b3Jfc2FtdWVsX2xfamFja3NvbicsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQUNUT1JTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBhY3RvciBkZWxpdmVyZWQgdGhlIHVuZm9yZ2V0dGFibGUgRXpla2llbCAyNToxNyBzcGVlY2ggYXMgaGl0bWFuIEp1bGVzIFdpbm5maWVsZCBpbiAxOTk0XFwncyBcIlB1bHAgRmljdGlvblwiPycsXG4gICAgb3B0aW9uczogWydTYW11ZWwgTC4gSmFja3NvbicsICdWaW5nIFJoYW1lcycsICdXZXNsZXkgU25pcGVzJywgJ0Rhbm55IEdsb3ZlciddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnU2FtdWVsIEwuIEphY2tzb24gZWFybmVkIGEgQmVzdCBTdXBwb3J0aW5nIEFjdG9yIE9zY2FyIG5vbWluYXRpb24gYW5kIGJlY2FtZSBvbmUgb2YgY2luZW1hXFwncyB0b3Agc3RhcnMuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdhY3Rvcl9rYXRlX3dpbnNsZXQnLFxuICAgIGNhdGVnb3J5OiAnOTBzIEFDVE9SUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggQnJpdGlzaCBhY3RyZXNzIHN0YXJyZWQgb3Bwb3NpdGUgTGVvbmFyZG8gRGlDYXByaW8gYXMgUm9zZSBEZVdpdHQgQnVrYXRlciBpbiAxOTk3XFwncyBcIlRpdGFuaWNcIj8nLFxuICAgIG9wdGlvbnM6IFsnS2F0ZSBXaW5zbGV0JywgJ0d3eW5ldGggUGFsdHJvdycsICdDbGFpcmUgRGFuZXMnLCAnUmFjaGVsIFdlaXN6J10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdBdCAyMiwgS2F0ZSBXaW5zbGV0IGJlY2FtZSB0aGUgeW91bmdlc3QgcGVyc29uIGF0IHRoZSB0aW1lIHRvIHJlY2VpdmUgdHdvIE9zY2FyIG5vbWluYXRpb25zLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcblxuICAvLyA5MHMgQkFORFNcbiAge1xuICAgIGlkOiAnYmFuZF9uaXJ2YW5hJyxcbiAgICBjYXRlZ29yeTogJzkwcyBCQU5EUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggU2VhdHRsZSBncnVuZ2UgdHJpb1xcJ3MgMTk5MSBhbGJ1bSBcIk5ldmVybWluZFwiIGZlYXR1cmVkIFwiU21lbGxzIExpa2UgVGVlbiBTcGlyaXRcIiBhbmQgcmVzaGFwZWQgcm9jayByYWRpbz8nLFxuICAgIG9wdGlvbnM6IFsnTmlydmFuYScsICdTb3VuZGdhcmRlbicsICdBbGljZSBpbiBDaGFpbnMnLCAnTXVkaG9uZXknXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0t1cnQgQ29iYWluLCBLcmlzdCBOb3Zvc2VsaWMsIGFuZCBEYXZlIEdyb2hsIGNhdGFwdWx0ZWQgYWx0ZXJuYXRpdmUgcm9jayBpbnRvIHRoZSAxOTkwcyBtYWluc3RyZWFtLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYmFuZF9wZWFybF9qYW0nLFxuICAgIGNhdGVnb3J5OiAnOTBzIEJBTkRTJyxcbiAgICBwcm9tcHQ6ICdMZWQgYnkgZnJvbnRtYW4gRWRkaWUgVmVkZGVyLCB3aGljaCBTZWF0dGxlIGJhbmQgcmVsZWFzZWQgdGhlIGxhbmRtYXJrIDE5OTEgZGVidXQgYWxidW0gXCJUZW5cIiBmZWF0dXJpbmcgXCJBbGl2ZVwiIGFuZCBcIkplcmVteVwiPycsXG4gICAgb3B0aW9uczogWydQZWFybCBKYW0nLCAnU3RvbmUgVGVtcGxlIFBpbG90cycsICdGb28gRmlnaHRlcnMnLCAnU21hc2hpbmcgUHVtcGtpbnMnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1RlbiBzdGF5ZWQgb24gdGhlIEJpbGxib2FyZCAyMDAgZm9yIG5lYXJseSBmaXZlIHllYXJzIGFuZCB3ZW50IDEzeCBQbGF0aW51bSBpbiB0aGUgVW5pdGVkIFN0YXRlcy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2JhbmRfdGxjJyxcbiAgICBjYXRlZ29yeTogJzkwcyBCQU5EUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggaWNvbmljIDE5OTBzIFImQiBhbmQgaGlwLWhvcCB0cmlvIHNjb3JlZCBtYXNzaXZlICMxIGhpdHMgd2l0aCBcIldhdGVyZmFsbHNcIiwgXCJDcmVlcFwiLCBhbmQgXCJObyBTY3J1YnNcIj8nLFxuICAgIG9wdGlvbnM6IFsnVExDJywgJ0VuIFZvZ3VlJywgJ1NXVicsICdTYWx0LU4tUGVwYSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVC1Cb3osIExlZnQgRXllLCBhbmQgQ2hpbGxpXFwncyAxOTk0IGFsYnVtIENyYXp5U2V4eUNvb2wgYmVjYW1lIHRoZSBmaXJzdCBnaXJsLWdyb3VwIGFsYnVtIGNlcnRpZmllZCBEaWFtb25kIGluIHRoZSBVUy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2JhbmRfc3BpY2VfZ2lybHMnLFxuICAgIGNhdGVnb3J5OiAnOTBzIEJBTkRTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBCcml0aXNoIHBvcCBxdWludGV0IGNoYW1waW9uZWQgXCJHaXJsIFBvd2VyXCIgYW5kIHRvcHBlZCBjaGFydHMgaW4gb3ZlciAzMCBjb3VudHJpZXMgd2l0aCB0aGVpciAxOTk2IGRlYnV0IHNpbmdsZSBcIldhbm5hYmVcIj8nLFxuICAgIG9wdGlvbnM6IFsnU3BpY2UgR2lybHMnLCAnQWxsIFNhaW50cycsICdCKldpdGNoZWQnLCAnQWNlIG9mIEJhc2UnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1NjYXJ5LCBTcG9ydHksIEJhYnksIEdpbmdlciwgYW5kIFBvc2ggYmVjYW1lIHRoZSBiZXN0LXNlbGxpbmcgZ2lybCBncm91cCBvZiBhbGwgdGltZS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2JhbmRfYmFja3N0cmVldF9ib3lzJyxcbiAgICBjYXRlZ29yeTogJzkwcyBCQU5EUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggT3JsYW5kby1mb3JtZWQgdm9jYWwgZ3JvdXAgcmVsZWFzZWQgdGhlIDE5OTkgYmxvY2tidXN0ZXIgYWxidW0gXCJNaWxsZW5uaXVtXCIsIGxlZCBieSB0aGUgc21hc2ggXCJJIFdhbnQgSXQgVGhhdCBXYXlcIj8nLFxuICAgIG9wdGlvbnM6IFsnQmFja3N0cmVldCBCb3lzJywgJypOU1lOQycsICc5OCBEZWdyZWVzJywgJ0JveXogSUkgTWVuJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdNaWxsZW5uaXVtIHNvbGQgb3ZlciAxLjEzIG1pbGxpb24gY29waWVzIGluIGl0cyBmaXJzdCBVUyB3ZWVrXHUyMDE0YSByZWNvcmQgYXQgdGhlIHRpbWUuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdiYW5kX2dyZWVuX2RheScsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQkFORFMnLFxuICAgIHByb21wdDogJ1doaWNoIENhbGlmb3JuaWEgcHVuay1yb2NrIHRyaW8gYnJva2UgaW50byB0aGUgbWFpbnN0cmVhbSBpbiAxOTk0IHdpdGggdGhlIERpYW1vbmQtc2VsbGluZyBhbGJ1bSBcIkRvb2tpZVwiIGFuZCBcIkJhc2tldCBDYXNlXCI/JyxcbiAgICBvcHRpb25zOiBbJ0dyZWVuIERheScsICdCbGluay0xODInLCAnVGhlIE9mZnNwcmluZycsICdSYW5jaWQnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0Rvb2tpZSB3b24gdGhlIEdyYW1teSBmb3IgQmVzdCBBbHRlcm5hdGl2ZSBNdXNpYyBQZXJmb3JtYW5jZSBhbmQgcmV2aXZlZCBwb3AtcHVuayB3b3JsZHdpZGUuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdiYW5kX25vX2RvdWJ0JyxcbiAgICBjYXRlZ29yeTogJzkwcyBCQU5EUycsXG4gICAgcHJvbXB0OiAnRnJvbnRlZCBieSBHd2VuIFN0ZWZhbmksIHdoaWNoIHNrYS1wdW5rIGJhbmQgdG9wcGVkIGNoYXJ0cyB3b3JsZHdpZGUgd2l0aCB0aGUgMTk5NiBicmVha3VwIGJhbGxhZCBcIkRvblxcJ3QgU3BlYWtcIj8nLFxuICAgIG9wdGlvbnM6IFsnTm8gRG91YnQnLCAnU3VibGltZScsICdHYXJiYWdlJywgJ1RoZSBDcmFuYmVycmllcyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTm8gRG91YnRcXCdzIDE5OTUgYWxidW0gVHJhZ2ljIEtpbmdkb20gc29sZCBvdmVyIDE2IG1pbGxpb24gY29waWVzIGdsb2JhbGx5LicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYmFuZF9yYWRpb2hlYWQnLFxuICAgIGNhdGVnb3J5OiAnOTBzIEJBTkRTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBFbmdsaXNoIHJvY2sgYmFuZCBmb2xsb3dlZCB1cCB0aGVpciBoaXQgXCJDcmVlcFwiIHdpdGggdGhlIGNyaXRpY2FsbHkgYWNjbGFpbWVkIDE5OTcgYWxidW0gXCJPSyBDb21wdXRlclwiPycsXG4gICAgb3B0aW9uczogWydSYWRpb2hlYWQnLCAnQmx1cicsICdQdWxwJywgJ1RoZSBWZXJ2ZSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnT0sgQ29tcHV0ZXIgd2FzIGxhdGVyIGluZHVjdGVkIGludG8gdGhlIFVTIExpYnJhcnkgb2YgQ29uZ3Jlc3MgTmF0aW9uYWwgUmVjb3JkaW5nIFJlZ2lzdHJ5LicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYmFuZF9vYXNpcycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgQkFORFMnLFxuICAgIHByb21wdDogJ0xlZCBieSBicm90aGVycyBOb2VsIGFuZCBMaWFtIEdhbGxhZ2hlciwgd2hpY2ggTWFuY2hlc3RlciBCcml0cG9wIGJhbmQgcmVsZWFzZWQgdGhlIDE5OTUgYW50aGVtIFwiV29uZGVyd2FsbFwiPycsXG4gICAgb3B0aW9uczogWydPYXNpcycsICdCbHVyJywgJ1N1ZWRlJywgJ1N1cGVyZ3Jhc3MnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJyhXaGF0XFwncyB0aGUgU3RvcnkpIE1vcm5pbmcgR2xvcnk/IGJlY2FtZSBvbmUgb2YgdGhlIGJlc3Qtc2VsbGluZyBhbGJ1bXMgaW4gVUsgY2hhcnQgaGlzdG9yeS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2JhbmRfYm95el9paV9tZW4nLFxuICAgIGNhdGVnb3J5OiAnOTBzIEJBTkRTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBQaGlsYWRlbHBoaWEgUiZCIHZvY2FsIHF1YXJ0ZXQgZG9taW5hdGVkIDE5OTBzIGNoYXJ0cyB3aXRoIFwiRW5kIG9mIHRoZSBSb2FkXCIgYW5kIFwiSVxcJ2xsIE1ha2UgTG92ZSB0byBZb3VcIj8nLFxuICAgIG9wdGlvbnM6IFsnQm95eiBJSSBNZW4nLCAnSm9kZWNpJywgJ05ldyBFZGl0aW9uJywgJ0JsYWNrc3RyZWV0J10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdCb3l6IElJIE1lbiBzcGVudCBhIGNvbWJpbmVkIDUwIHdlZWtzIGF0ICMxIG9uIHRoZSBCaWxsYm9hcmQgSG90IDEwMCBkdXJpbmcgdGhlIDE5OTBzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYmFuZF93dV90YW5nJyxcbiAgICBjYXRlZ29yeTogJzkwcyBCQU5EUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggU3RhdGVuIElzbGFuZCBoaXAtaG9wIGNvbGxlY3RpdmUgc2hvb2sgdXAgMTk5MyByYXAgd2l0aCBcIkVudGVyIHRoZSBXdS1UYW5nICgzNiBDaGFtYmVycylcIiBhbmQgXCJDLlIuRS5BLk0uXCI/JyxcbiAgICBvcHRpb25zOiBbJ1d1LVRhbmcgQ2xhbicsICdBIFRyaWJlIENhbGxlZCBRdWVzdCcsICdPdXRLYXN0JywgJ1B1YmxpYyBFbmVteSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVGhlIG5pbmUtbWVtYmVyIGNyZXcgbGF1bmNoZWQgc29sbyBjYXJlZXJzIGZvciBSWkEsIE1ldGhvZCBNYW4sIEdob3N0ZmFjZSBLaWxsYWgsIFJhZWt3b24sIGFuZCBtb3JlLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnYmFuZF93ZWV6ZXInLFxuICAgIGNhdGVnb3J5OiAnOTBzIEJBTkRTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBhbHQtcm9jayBiYW5kIGRlYnV0ZWQgaW4gMTk5NCB3aXRoIHRoZSBzZWxmLXRpdGxlZCBcIkJsdWUgQWxidW1cIiwgZmVhdHVyaW5nIFwiQnVkZHkgSG9sbHlcIiBhbmQgXCJTYXkgSXQgQWluXFwndCBTb1wiPycsXG4gICAgb3B0aW9uczogWydXZWV6ZXInLCAnUGF2ZW1lbnQnLCAnVGhpcmQgRXllIEJsaW5kJywgJ0JlY2snXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1NwaWtlIEpvbnplXFwncyByZXRybyBtdXNpYyB2aWRlbyBmb3IgXCJCdWRkeSBIb2xseVwiIHdhcyBldmVuIGJ1bmRsZWQgb24gdGhlIFdpbmRvd3MgOTUgQ0QtUk9NIScsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcblxuICAvLyA5MHMgU1BPUlRTXG4gIHtcbiAgICBpZDogJ3Nwb3J0X2pvcmRhbl9idWxscycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgU1BPUlRTJyxcbiAgICBwcm9tcHQ6ICdIb3cgbWFueSBOQkEgY2hhbXBpb25zaGlwcyBkaWQgTWljaGFlbCBKb3JkYW4gYW5kIHRoZSBDaGljYWdvIEJ1bGxzIHdpbiBkdXJpbmcgdGhlIDE5OTBzPycsXG4gICAgb3B0aW9uczogWyc2IGNoYW1waW9uc2hpcHMnLCAnNCBjaGFtcGlvbnNoaXBzJywgJzUgY2hhbXBpb25zaGlwcycsICc4IGNoYW1waW9uc2hpcHMnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1RoZSBCdWxscyBjb21wbGV0ZWQgdHdvIGljb25pYyB0aHJlZS1wZWF0cyAoMTk5MS0xOTkzIGFuZCAxOTk2LTE5OTgpLCB3aXRoIEpvcmRhbiB3aW5uaW5nIGFsbCA2IEZpbmFscyBNVlBzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc3BvcnRfZHJlYW1fdGVhbScsXG4gICAgY2F0ZWdvcnk6ICc5MHMgU1BPUlRTJyxcbiAgICBwcm9tcHQ6ICdBdCB0aGUgMTk5MiBCYXJjZWxvbmEgT2x5bXBpY3MsIHdoYXQgbmlja25hbWUgd2FzIGdpdmVuIHRvIHRoZSBzdGFyLXN0dWRkZWQgVVNBIE1lblxcJ3MgQmFza2V0YmFsbCB0ZWFtIGZlYXR1cmluZyBKb3JkYW4sIE1hZ2ljLCBhbmQgQmlyZD8nLFxuICAgIG9wdGlvbnM6IFsnVGhlIERyZWFtIFRlYW0nLCAnVGhlIEdvbGQgU3F1YWQnLCAnVGhlIEZhYiBGaXZlJywgJ1RoZSBBbGwtU3RhciBFeHByZXNzJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdUaGUgMTk5MiBEcmVhbSBUZWFtIHdhcyB0aGUgZmlyc3QgVVMgT2x5bXBpYyByb3N0ZXIgd2l0aCBhY3RpdmUgTkJBIHBsYXllcnMgYW5kIHdvbiBieSBhbiBhdmVyYWdlIG9mIDQzLjggcG9pbnRzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc3BvcnRfd2F5bmVfZ3JldHpreScsXG4gICAgY2F0ZWdvcnk6ICc5MHMgU1BPUlRTJyxcbiAgICBwcm9tcHQ6ICdJbiAxOTk0LCBob2NrZXkgbGVnZW5kIFdheW5lIEdyZXR6a3kgYnJva2UgR29yZGllIEhvd2VcXCdzIE5ITCByZWNvcmQgZm9yIGNhcmVlciBnb2FscyB3aGlsZSBwbGF5aW5nIGZvciB3aGljaCB0ZWFtPycsXG4gICAgb3B0aW9uczogWydMb3MgQW5nZWxlcyBLaW5ncycsICdFZG1vbnRvbiBPaWxlcnMnLCAnTmV3IFlvcmsgUmFuZ2VycycsICdTdC4gTG91aXMgQmx1ZXMnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0dyZXR6a3kgc2NvcmVkIGdvYWwgIzgwMiBhcyBhIEtpbmcgaW4gTWFyY2ggMTk5NCBhbmQgcmV0aXJlZCBpbiAxOTk5IHdpdGggODk0IHJlZ3VsYXItc2Vhc29uIGdvYWxzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc3BvcnRfMTk5Nl9vbHltcGljcycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgU1BPUlRTJyxcbiAgICBwcm9tcHQ6ICdXaGljaCBVUyBjaXR5IGhvc3RlZCB0aGUgQ2VudGVubmlhbCAxOTk2IFN1bW1lciBPbHltcGljIEdhbWVzLCB3aGVyZSBLZXJyaSBTdHJ1ZyB2YXVsdGVkIG9uIGFuIGluanVyZWQgYW5rbGUgYW5kIE1pY2hhZWwgSm9obnNvbiB3b24gZG91YmxlIGdvbGQ/JyxcbiAgICBvcHRpb25zOiBbJ0F0bGFudGEnLCAnTG9zIEFuZ2VsZXMnLCAnQ2hpY2FnbycsICdNaWFtaSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnTXVoYW1tYWQgQWxpIGxpdCB0aGUgT2x5bXBpYyBjYXVsZHJvbiBpbiBBdGxhbnRhLCBhbmQgTWljaGFlbCBKb2huc29uIHNoYXR0ZXJlZCB0aGUgMjAwbSB3b3JsZCByZWNvcmQgaW4gMTkuMzJzLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc3BvcnRfMTk5OV93d2MnLFxuICAgIGNhdGVnb3J5OiAnOTBzIFNQT1JUUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggVVMgc29jY2VyIHN0YXIgZmFtb3VzbHkgY2VsZWJyYXRlZCBhZnRlciBzY29yaW5nIHRoZSB3aW5uaW5nIHBlbmFsdHkga2ljayBpbiB0aGUgMTk5OSBXb21lblxcJ3MgV29ybGQgQ3VwIEZpbmFsPycsXG4gICAgb3B0aW9uczogWydCcmFuZGkgQ2hhc3RhaW4nLCAnTWlhIEhhbW0nLCAnQWJieSBXYW1iYWNoJywgJ0tyaXN0aW5lIExpbGx5J10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdPdmVyIDkwLDAwMCBmYW5zIHBhY2tlZCB0aGUgUm9zZSBCb3dsIGluIFBhc2FkZW5hIGFzIHRoZSBVU1dOVCBkZWZlYXRlZCBDaGluYSBpbiBhIGRyYW1hdGljIHNob290b3V0LicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc3BvcnRfa2VuX2dyaWZmZXknLFxuICAgIGNhdGVnb3J5OiAnOTBzIFNQT1JUUycsXG4gICAgcHJvbXB0OiAnRmFtb3VzIGZvciBoaXMgc3dlZXQgbGVmdC1oYW5kZWQgc3dpbmcgYW5kIGJhY2t3YXJkcyBjYXAsIEtlbiBHcmlmZmV5IEpyLiBzcGVudCB0aGUgMTk5MHMgc3RhcnJpbmcgaW4gY2VudGVyIGZpZWxkIGZvciB3aGljaCBNTEIgdGVhbT8nLFxuICAgIG9wdGlvbnM6IFsnU2VhdHRsZSBNYXJpbmVycycsICdDaW5jaW5uYXRpIFJlZHMnLCAnTmV3IFlvcmsgWWFua2VlcycsICdBdGxhbnRhIEJyYXZlcyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnR3JpZmZleSBKci4gd29uIDEwIHN0cmFpZ2h0IEdvbGQgR2xvdmVzIGluIHRoZSAxOTkwcyBhbmQgd2FzIHRoZSB1bmFuaW1vdXMgMTk5NyBBTCBNVlAuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdzcG9ydF9jb3dib3lzXzkwcycsXG4gICAgY2F0ZWdvcnk6ICc5MHMgU1BPUlRTJyxcbiAgICBwcm9tcHQ6ICdMZWQgYnkgVHJveSBBaWttYW4sIEVtbWl0dCBTbWl0aCwgYW5kIE1pY2hhZWwgSXJ2aW4sIHdoaWNoIE5GTCBmcmFuY2hpc2Ugd29uIHRocmVlIFN1cGVyIEJvd2xzIGluIGZvdXIgc2Vhc29ucyBkdXJpbmcgdGhlIDE5OTBzPycsXG4gICAgb3B0aW9uczogWydEYWxsYXMgQ293Ym95cycsICdTYW4gRnJhbmNpc2NvIDQ5ZXJzJywgJ0dyZWVuIEJheSBQYWNrZXJzJywgJ0RlbnZlciBCcm9uY29zJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdUaGUgQ293Ym95cyBjYXB0dXJlZCBTdXBlciBCb3dscyBYWFZJSSwgWFhWSUlJLCBhbmQgWFhYIGJldHdlZW4gSmFudWFyeSAxOTkzIGFuZCBKYW51YXJ5IDE5OTYuJyxcbiAgICB0aW1lTGltaXRTZWM6IDE1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdzcG9ydF9idWxsc183MicsXG4gICAgY2F0ZWdvcnk6ICc5MHMgU1BPUlRTJyxcbiAgICBwcm9tcHQ6ICdEdXJpbmcgdGhlIDE5OTUtOTYgTkJBIHNlYXNvbiwgdGhlIENoaWNhZ28gQnVsbHMgc2V0IGEgdGhlbi1OQkEgcmVjb3JkIHdpdGggaG93IG1hbnkgcmVndWxhci1zZWFzb24gd2lucz8nLFxuICAgIG9wdGlvbnM6IFsnNzIgd2lucycsICc2OSB3aW5zJywgJzcwIHdpbnMnLCAnNjYgd2lucyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVGhlIDcyLTEwIEJ1bGxzIHJlY29yZCBzdG9vZCBmb3IgMjAgeWVhcnMgdW50aWwgdGhlIDIwMTUtMTYgR29sZGVuIFN0YXRlIFdhcnJpb3JzIHdvbiA3MyBnYW1lcy4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3Nwb3J0X3RpZ2VyX21hc3RlcnMnLFxuICAgIGNhdGVnb3J5OiAnOTBzIFNQT1JUUycsXG4gICAgcHJvbXB0OiAnSW4gQXByaWwgMTk5NywgYSAyMS15ZWFyLW9sZCBUaWdlciBXb29kcyB3b24gaGlzIGZpcnN0IE1hc3RlcnMgVG91cm5hbWVudCBhdCBBdWd1c3RhIE5hdGlvbmFsIGJ5IGEgcmVjb3JkIG1hcmdpbiBvZiBob3cgbWFueSBzdHJva2VzPycsXG4gICAgb3B0aW9uczogWycxMiBzdHJva2VzJywgJzUgc3Ryb2tlcycsICc4IHN0cm9rZXMnLCAnMTUgc3Ryb2tlcyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnVGlnZXIgV29vZHMgZmluaXNoZWQgYXQgMTgtdW5kZXIgMjcwLCBiZWNvbWluZyB0aGUgeW91bmdlc3QgTWFzdGVycyBjaGFtcGlvbiBpbiBoaXN0b3J5LicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc3BvcnRfY2FsX3JpcGtlbicsXG4gICAgY2F0ZWdvcnk6ICc5MHMgU1BPUlRTJyxcbiAgICBwcm9tcHQ6ICdJbiBTZXB0ZW1iZXIgMTk5NSwgQmFsdGltb3JlIE9yaW9sZXMgc2hvcnRzdG9wIENhbCBSaXBrZW4gSnIuIGJyb2tlIExvdSBHZWhyaWdcXCdzIHJlY29yZCBieSBwbGF5aW5nIGluIGhpcyAyLDEzMXN0IGNvbnNlY3V0aXZlIHdoYXQ/JyxcbiAgICBvcHRpb25zOiBbJ01MQiBnYW1lJywgJ0lubmluZyBwaXRjaGVkJywgJ0hpdCBzdHJlYWsnLCAnSG9tZSBydW4gZGVyYnknXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ1JpcGtlblxcJ3MgXCJJcm9uIE1hblwiIHN0cmVhayBldmVudHVhbGx5IHJlYWNoZWQgMiw2MzIgY29uc2VjdXRpdmUgZ2FtZXMgYmVmb3JlIGhlIHNhdCBvdXQgaW4gMTk5OC4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3Nwb3J0XzE5OTRfd29ybGRfY3VwJyxcbiAgICBjYXRlZ29yeTogJzkwcyBTUE9SVFMnLFxuICAgIHByb21wdDogJ1doaWNoIGNvdW50cnkgd29uIHRoZSAxOTk0IEZJRkEgV29ybGQgQ3VwIGhvc3RlZCBpbiB0aGUgVW5pdGVkIFN0YXRlcywgZGVmZWF0aW5nIEl0YWx5IGluIHRoZSBmaW5hbFxcJ3MgZmlyc3QtZXZlciBwZW5hbHR5IHNob290b3V0PycsXG4gICAgb3B0aW9uczogWydCcmF6aWwnLCAnR2VybWFueScsICdBcmdlbnRpbmEnLCAnRnJhbmNlJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdCcmF6aWwgY2xhaW1lZCB0aGVpciBmb3VydGggV29ybGQgQ3VwIHRyb3BoeSBhdCB0aGUgUm9zZSBCb3dsIGluIFBhc2FkZW5hLCBDYWxpZm9ybmlhLicsXG4gICAgdGltZUxpbWl0U2VjOiAxNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnc3BvcnRfc3RlZmZpX2dyYWYnLFxuICAgIGNhdGVnb3J5OiAnOTBzIFNQT1JUUycsXG4gICAgcHJvbXB0OiAnV2hpY2ggdGVubmlzIHN1cGVyc3RhciB3b24gMTQgb2YgaGVyIDIyIEdyYW5kIFNsYW0gc2luZ2xlcyB0aXRsZXMgZHVyaW5nIHRoZSAxOTkwcywgaW5jbHVkaW5nIHRocmVlIHN0cmFpZ2h0IFdpbWJsZWRvbnMgZnJvbSAxOTkxIHRvIDE5OTM/JyxcbiAgICBvcHRpb25zOiBbJ1N0ZWZmaSBHcmFmJywgJ01vbmljYSBTZWxlcycsICdNYXJ0aW5hIEhpbmdpcycsICdWZW51cyBXaWxsaWFtcyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnU3RlZmZpIEdyYWYgc3BlbnQgYSByZWNvcmQgMzc3IHRvdGFsIHdlZWtzIHJhbmtlZCBXb3JsZCBOby4gMSBiZWZvcmUgcmV0aXJpbmcgaW4gMTk5OS4nLFxuICAgIHRpbWVMaW1pdFNlYzogMTUsXG4gIH0sXG5cbiAgLi4uTU9WSUVTX0FORF9BQ1RPUlNfUEFDSyxcbiAgLi4uTVVTSUNfQU5EX1NQT1JUU19QQUNLLFxuICAuLi5UVl9HQU1FU19URUNIX1BPUF9QQUNLLFxuXTtcblxuZXhwb3J0IGNvbnN0IEFVRElPX0NIQUxMRU5HRV9RVUVTVElPTlM6IFRyaXZpYVF1ZXN0aW9uW10gPSBbXG4gIHtcbiAgICBpZDogJ2F1ZGlvX3NpdGNvbScsXG4gICAgY2F0ZWdvcnk6ICdBVURJTyBDSEFMTEVOR0UnLFxuICAgIHByb21wdDogJ0xJU1RFTiBVUCEgV2hpY2ggaWNvbmljIDE5OTBzIFRWIGFyY2hldHlwZSBkb2VzIHRoaXMgZnVua3kgc2xhcC1iYXNzIGppbmdsZSBiZWxvbmcgdG8/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQSBQcmltZS1UaW1lIEZhbWlseSBTaXRjb20gSW50cm8nLFxuICAgICAgJ0EgTGF0ZS1OaWdodCBXZWF0aGVyIEZvcmVjYXN0JyxcbiAgICAgICdBIE1pZG5pZ2h0IEhvcnJvciBBbnRob2xvZ3knLFxuICAgICAgJ0EgMTYtQml0IFNwYWNlIFNob290ZXIgQm9zcycsXG4gICAgXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gICAgZmFjdDogJ0JvdW5jeSBGTSBzbGFwIGJhc3MgYW5kIGJyYXNzIHN0YWJzIHdlcmUgdGhlIHNpZ25hdHVyZSBzb3VuZCBvZiA5MHMgbmV0d29yayBzaXRjb21zIScsXG4gICAgYXVkaW9DbGlwOiAnc2l0Y29tX3NsYXBfYmFzcycsXG4gICAgdGltZUxpbWl0U2VjOiAyMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnYXVkaW9fcGxhdGZvcm1lcicsXG4gICAgY2F0ZWdvcnk6ICdBVURJTyBDSEFMTEVOR0UnLFxuICAgIHByb21wdDogJ05BTUUgVEhBVCA5MHMgVklCRSEgV2hlcmUgd291bGQgeW91IGhlYXIgdGhpcyB1cGJlYXQgMTYtYml0IGNoaXB0dW5lIGdyb292ZT8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdBIDE2LUJpdCBTaWRlLVNjcm9sbGluZyBQbGF0Zm9ybWVyJyxcbiAgICAgICdBIENvdXJ0cm9vbSBEcmFtYSBDbG9zaW5nIFRoZW1lJyxcbiAgICAgICdBIFNsb3ctRGFuY2UgUHJvbSBCYWxsYWQnLFxuICAgICAgJ0EgTW9ybmluZyBOZXdzIFRyYWZmaWMgUmVwb3J0JyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnQnJpZ2h0IHB1bHNlLXdhdmUgbGVhZHMgYW5kIGJyaXNrIHRyaWFuZ2xlIGJhc3NsaW5lcyBkZWZpbmVkIGdvbGRlbi1lcmEgMTYtYml0IHN0YWdlcy4nLFxuICAgIGF1ZGlvQ2xpcDogJ3BsYXRmb3JtZXJfMTZiaXQnLFxuICAgIHRpbWVMaW1pdFNlYzogMjAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2F1ZGlvX3BhcmFub3JtYWwnLFxuICAgIGNhdGVnb3J5OiAnQVVESU8gQ0hBTExFTkdFJyxcbiAgICBwcm9tcHQ6ICdUVU5FIElOISBUaGlzIGVlcmllIHdoaXN0bGluZyBzeW50aCBtb3RpZiBmaXRzIHdoaWNoIGNsYXNzaWMgMTk5MHMgdGVsZXZpc2lvbiBnZW5yZT8nLFxuICAgIG9wdGlvbnM6IFtcbiAgICAgICdBIFNhdHVyZGF5IE1vcm5pbmcgQ29va2luZyBTaG93JyxcbiAgICAgICdBIExhdGUtTmlnaHQgU2NpLUZpIENvbnNwaXJhY3kgU2hvdycsXG4gICAgICAnQW4gRXh0cmVtZSBTa2F0ZWJvYXJkaW5nIENvbW1lcmNpYWwnLFxuICAgICAgJ0EgRGF5dGltZSBRdWl6IFNob3cgQm9udXMgUm91bmQnLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAxLFxuICAgIGZhY3Q6ICdFY2hvaW5nIHNpbmUgd2hpc3RsZXMgYW5kIG1pbm9yIHBhZHMgc2V0IHRoZSBzcG9va3kgdG9uZSBmb3IgOTBzIHBhcmFub3JtYWwgVFYuJyxcbiAgICBhdWRpb0NsaXA6ICdwYXJhbm9ybWFsX215c3RlcnknLFxuICAgIHRpbWVMaW1pdFNlYzogMjAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2F1ZGlvX2RpYWx1cCcsXG4gICAgY2F0ZWdvcnk6ICdBVURJTyBDSEFMTEVOR0UnLFxuICAgIHByb21wdDogJ1JFVFJPIFNPVU5EIENIRUNLISBXaGF0IHVuZm9yZ2V0dGFibGUgMTk5MHMgdGVjaCByaXR1YWwgbWFkZSBhIHNjcmVlY2h5IGhhbmRzaGFrZSBsaWtlIHRoaXM/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQSA1NksgRGlhbC1VcCBJbnRlcm5ldCBNb2RlbScsXG4gICAgICAnQSBNaWNyb3dhdmUgUG9wY29ybiBUaW1lcicsXG4gICAgICAnQSBDYXNzZXR0ZSBUYXBlIEF1dG8tUmV2ZXJzZScsXG4gICAgICAnQSBQaW5iYWxsIFRpbHQgQWxhcm0nLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdUaG9zZSBjaGlycHMgYW5kIHN0YXRpYyBidXJzdHMgbmVnb3RpYXRlZCBkYXRhIHJhdGVzIG92ZXIgc3RhbmRhcmQgaG9tZSBwaG9uZSBsaW5lcyEnLFxuICAgIGF1ZGlvQ2xpcDogJ2RpYWx1cF9oYW5kc2hha2UnLFxuICAgIHRpbWVMaW1pdFNlYzogMjAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2F1ZGlvX2NhcnRvb24nLFxuICAgIGNhdGVnb3J5OiAnQVVESU8gQ0hBTExFTkdFJyxcbiAgICBwcm9tcHQ6ICdDUkFOSyBUSEUgVk9MVU1FISBUaGlzIGhlcm9pYyBzeW50aC1yb2NrIGZhbmZhcmUgc2NyZWFtcyB3aGljaCAxOTkwcyBzdGFwbGU/JyxcbiAgICBvcHRpb25zOiBbXG4gICAgICAnQSBTYXR1cmRheSBNb3JuaW5nIEFjdGlvbiBDYXJ0b29uJyxcbiAgICAgICdBIEJvdGFuaWNhbCBHYXJkZW5pbmcgRG9jdW1lbnRhcnknLFxuICAgICAgJ0EgU2lsZW50IEVsZXZhdG9yIE11emFrIExvb3AnLFxuICAgICAgJ0EgTGF0ZS1OaWdodCBJbmZvbWVyY2lhbCBIb3RsaW5lJyxcbiAgICBdLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgICBmYWN0OiAnRHJpdmluZyBwb3dlci1jaG9yZCBzeW50aCByaWZmcyBnb3Qga2lkcyBnbHVlZCB0byB0aGUgbGl2aW5nIHJvb20gcnVnIGV2ZXJ5IFNhdHVyZGF5IGF0IDkgQU0uJyxcbiAgICBhdWRpb0NsaXA6ICdzYXR1cmRheV9jYXJ0b29uJyxcbiAgICB0aW1lTGltaXRTZWM6IDIwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdhdWRpb19hcmNhZGVfcmFjZXInLFxuICAgIGNhdGVnb3J5OiAnQVVESU8gQ0hBTExFTkdFJyxcbiAgICBwcm9tcHQ6ICdGRUVMIFRIRSBCRUFUISBXaGljaCAxOTkwcyBuZW9uIGV4cGVyaWVuY2UgbWF0Y2hlcyB0aGlzIHB1bHNpbmcgRXVyb2RhbmNlIHN5bnRoIHRyYWNrPycsXG4gICAgb3B0aW9uczogW1xuICAgICAgJ0EgOTBzIEFyY2FkZSBSYWNpbmcgQ2FiaW5ldCcsXG4gICAgICAnQSBMaWJyYXJ5IE1pY3JvZmlsbSBSZWFkZXInLFxuICAgICAgJ0EgQ2xhc3NpY2FsIEFjb3VzdGljIEd1aXRhciBSZWNpdGFsJyxcbiAgICAgICdBIEhpc3RvcmljYWwgQmF0dGxlZmllbGQgRG9jdW1lbnRhcnknLFxuICAgIF0sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICAgIGZhY3Q6ICdQdW1waW5nIGZvdXItb24tdGhlLWZsb29yIGJlYXRzIGFuZCBvY3RhdmUgYmFzcyBmdWVsZWQgOTBzIGNvaW4tb3AgYXJjYWRlIHJhY2Vycy4nLFxuICAgIGF1ZGlvQ2xpcDogJ2FyY2FkZV9ldXJvZGFuY2UnLFxuICAgIHRpbWVMaW1pdFNlYzogMjAsXG4gIH0sXG5dO1xuXG5mdW5jdGlvbiBzaHVmZmxlPFQ+KGFycjogcmVhZG9ubHkgVFtdKTogVFtdIHtcbiAgY29uc3QgY29weSA9IFsuLi5hcnJdO1xuICBmb3IgKGxldCBpID0gY29weS5sZW5ndGggLSAxOyBpID4gMDsgaS0tKSB7XG4gICAgY29uc3QgaiA9IE1hdGguZmxvb3IoTWF0aC5yYW5kb20oKSAqIChpICsgMSkpO1xuICAgIFtjb3B5W2ldLCBjb3B5W2pdXSA9IFtjb3B5W2pdLCBjb3B5W2ldXTtcbiAgfVxuICByZXR1cm4gY29weTtcbn1cblxuLyoqXG4gKiBQaWNrcyBOIHN0YW5kYXJkIHF1ZXN0aW9ucyB3aXRoIHN0cm9uZyBjYXRlZ29yeSBkaXZlcnNpdHkgYWNyb3NzIGFsbCA5MHMgdG9waWNzXG4gKiAoYXQgbGVhc3Qgb25lIGZyb20gZWFjaCBkaXN0aW5jdCBjYXRlZ29yeSBiZWZvcmUgZHJhd2luZyBhZGRpdGlvbmFsIHJhbmRvbSBwaWNrcykuXG4gKi9cbmZ1bmN0aW9uIHBpY2tCYWxhbmNlZFN0YW5kYXJkUXVlc3Rpb25zKGNvdW50OiBudW1iZXIpOiBUcml2aWFRdWVzdGlvbltdIHtcbiAgY29uc3QgYnlDYXQgPSBuZXcgTWFwPHN0cmluZywgVHJpdmlhUXVlc3Rpb25bXT4oKTtcbiAgZm9yIChjb25zdCBxIG9mIHNodWZmbGUoU1RBTkRBUkRfUVVFU1RJT05TKSkge1xuICAgIGNvbnN0IGxpc3QgPSBieUNhdC5nZXQocS5jYXRlZ29yeSkgPz8gW107XG4gICAgbGlzdC5wdXNoKHEpO1xuICAgIGJ5Q2F0LnNldChxLmNhdGVnb3J5LCBsaXN0KTtcbiAgfVxuXG4gIGNvbnN0IHBpY2tlZDogVHJpdmlhUXVlc3Rpb25bXSA9IFtdO1xuICBjb25zdCBjYXRlZ29yaWVzID0gc2h1ZmZsZShBcnJheS5mcm9tKGJ5Q2F0LmtleXMoKSkpO1xuXG4gIC8vIFJvdW5kLXJvYmluIHRocm91Z2ggc2h1ZmZsZWQgY2F0ZWdvcmllcyBzbyBldmVyeSBydW4gaGl0cyBhIHdpZGUgbWl4IG9mIDkwcyB0b3BpY3NcbiAgd2hpbGUgKHBpY2tlZC5sZW5ndGggPCBjb3VudCkge1xuICAgIGxldCBhZGRlZEFueSA9IGZhbHNlO1xuICAgIGZvciAoY29uc3QgY2F0IG9mIGNhdGVnb3JpZXMpIHtcbiAgICAgIGlmIChwaWNrZWQubGVuZ3RoID49IGNvdW50KSBicmVhaztcbiAgICAgIGNvbnN0IGJ1Y2tldCA9IGJ5Q2F0LmdldChjYXQpO1xuICAgICAgaWYgKGJ1Y2tldCAmJiBidWNrZXQubGVuZ3RoID4gMCkge1xuICAgICAgICBwaWNrZWQucHVzaChidWNrZXQucG9wKCkhKTtcbiAgICAgICAgYWRkZWRBbnkgPSB0cnVlO1xuICAgICAgfVxuICAgIH1cbiAgICBpZiAoIWFkZGVkQW55KSBicmVhaztcbiAgfVxuXG4gIHJldHVybiBzaHVmZmxlKHBpY2tlZCk7XG59XG5cbi8qKlxuICogQnVpbGRzIGEgZnJlc2ggMTItcXVlc3Rpb24gcnVuOiA5IGNhdGVnb3J5LWJhbGFuY2VkIHNodWZmbGVkIHN0YW5kYXJkIDkwcyB0cml2aWEgcXVlc3Rpb25zXG4gKiBwbHVzIDMgc2h1ZmZsZWQgc3BlY2lhbCBBdWRpbyBDbGlwIENoYWxsZW5nZSByb3VuZHMgYXQgc2xvdHMgNCwgOCwgYW5kIDExICgxLWJhc2VkKS5cbiAqL1xuZXhwb3J0IGZ1bmN0aW9uIGJ1aWxkUnVuRGVjaygpOiBUcml2aWFRdWVzdGlvbltdIHtcbiAgY29uc3Qgc3RhbmRhcmQgPSBwaWNrQmFsYW5jZWRTdGFuZGFyZFF1ZXN0aW9ucyg5KTtcbiAgY29uc3QgYXVkaW8gPSBzaHVmZmxlKEFVRElPX0NIQUxMRU5HRV9RVUVTVElPTlMpLnNsaWNlKDAsIDMpO1xuXG4gIGNvbnN0IGRlY2s6IFRyaXZpYVF1ZXN0aW9uW10gPSBbXG4gICAgc3RhbmRhcmRbMF0sXG4gICAgc3RhbmRhcmRbMV0sXG4gICAgc3RhbmRhcmRbMl0sXG4gICAgYXVkaW9bMF0sXG4gICAgc3RhbmRhcmRbM10sXG4gICAgc3RhbmRhcmRbNF0sXG4gICAgc3RhbmRhcmRbNV0sXG4gICAgYXVkaW9bMV0sXG4gICAgc3RhbmRhcmRbNl0sXG4gICAgc3RhbmRhcmRbN10sXG4gICAgYXVkaW9bMl0sXG4gICAgc3RhbmRhcmRbOF0sXG4gIF07XG5cbiAgLy8gQWxzbyBzaHVmZmxlIGFuc3dlciBvcHRpb24gb3JkZXIgcGVyIHF1ZXN0aW9uIHdoaWxlIHVwZGF0aW5nIGNvcnJlY3RJbmRleCFcbiAgcmV0dXJuIGRlY2subWFwKChxKSA9PiB7XG4gICAgY29uc3QgaW5kZXhlZCA9IHEub3B0aW9ucy5tYXAoKHRleHQsIGlkeCkgPT4gKHsgdGV4dCwgaXNDb3JyZWN0OiBpZHggPT09IHEuY29ycmVjdEluZGV4IH0pKTtcbiAgICBjb25zdCBtaXhlZCA9IHNodWZmbGUoaW5kZXhlZCk7XG4gICAgY29uc3QgbmV3Q29ycmVjdCA9IG1peGVkLmZpbmRJbmRleCgoaXRlbSkgPT4gaXRlbS5pc0NvcnJlY3QpIGFzIDAgfCAxIHwgMiB8IDM7XG4gICAgcmV0dXJuIHtcbiAgICAgIC4uLnEsXG4gICAgICBvcHRpb25zOiBbbWl4ZWRbMF0udGV4dCwgbWl4ZWRbMV0udGV4dCwgbWl4ZWRbMl0udGV4dCwgbWl4ZWRbM10udGV4dF0sXG4gICAgICBjb3JyZWN0SW5kZXg6IG5ld0NvcnJlY3QsXG4gICAgfTtcbiAgfSk7XG59XG5cbmV4cG9ydCBjb25zdCBMSUdIVE5JTkdfUVVFU1RJT05TOiBMaWdodG5pbmdRdWVzdGlvbltdID0gW1xuICB7XG4gICAgaWQ6ICdsdF9zdGFydF95ZWFyJyxcbiAgICBwcm9tcHQ6ICdXaGF0IHllYXIgZGlkIHRoZSAxOTkwcyBiZWdpbj8nLFxuICAgIG9wdGlvbnM6IFsnMTk5MCcsICcxOTg5JywgJzE5OTEnLCAnMTk5MiddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfYmVfa2luZCcsXG4gICAgcHJvbXB0OiAnVkhTIHN0aWNrZXI6IFwiQmUgS2luZCwgLi4uXCInLFxuICAgIG9wdGlvbnM6IFsnUmV3aW5kJywgJ0VqZWN0JywgJ1BhdXNlJywgJ1JlY29yZCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfZmlyc3Rfc21zJyxcbiAgICBwcm9tcHQ6ICdGaXJzdCAxOTkyIFNNUyB0ZXh0IG1lc3NhZ2Ugc2FpZD8nLFxuICAgIG9wdGlvbnM6IFsnTWVycnkgQ2hyaXN0bWFzJywgJ0hlbGxvIFdvcmxkJywgJ0hhcHB5IE5ldyBZZWFyJywgJ0dvb2QgTW9ybmluZyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfc2xhbW1lcicsXG4gICAgcHJvbXB0OiAnSGVhdnkgZGlzYyBpbiA5MHMgbWlsay1jYXAgZ2FtZXM/JyxcbiAgICBvcHRpb25zOiBbJ1NsYW1tZXInLCAnU3Bpbm5lcicsICdCb3VuY2VyJywgJ1N0cmlrZXInXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2dydW5nZV9jaXR5JyxcbiAgICBwcm9tcHQ6ICdVUyBjYXBpdGFsIG9mIDE5OTBzIGdydW5nZSByb2NrPycsXG4gICAgb3B0aW9uczogWydTZWF0dGxlJywgJ01pYW1pJywgJ0Jvc3RvbicsICdBdXN0aW4nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2RvbGx5JyxcbiAgICBwcm9tcHQ6ICdDbG9uZWQgMTk5NiBtYW1tYWwgRG9sbHkgd2FzIGEuLi4/JyxcbiAgICBvcHRpb25zOiBbJ1NoZWVwJywgJ1JhYmJpdCcsICdHb2F0JywgJ0RvbHBoaW4nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2R2ZCcsXG4gICAgcHJvbXB0OiAnU2hpbnkgOTBzIGRpc2MgdGhhdCByZXBsYWNlZCBWSFM/JyxcbiAgICBvcHRpb25zOiBbJ0RWRCcsICdGbG9wcHknLCAnVmlueWwnLCAnQ2Fzc2V0dGUnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2RpYWx1cCcsXG4gICAgcHJvbXB0OiAnNTZLIG1vZGVtcyBkaWFsZWQgb3ZlciB3aGF0IGxpbmU/JyxcbiAgICBvcHRpb25zOiBbJ1Bob25lIGxpbmUnLCAnVFYgYW50ZW5uYScsICdQb3dlciBjb3JkJywgJ0ZpYmVyIGNhYmxlJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9tYWNhcmVuYScsXG4gICAgcHJvbXB0OiAnMTk5NiBkYW5jZSBjcmF6ZSB3aXRoIHBhbG0gZmxpcHM/JyxcbiAgICBvcHRpb25zOiBbJ01hY2FyZW5hJywgJ1RhbmdvJywgJ1dhbHR6JywgJ1NhbHNhJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9iYWdfb2ZfY2hpcHMnLFxuICAgIHByb21wdDogJzkwcyBzbGFuZzogXCJBbGwgdGhhdCBhbmQgYSBiYWcgb2YuLi5cIj8nLFxuICAgIG9wdGlvbnM6IFsnQ2hpcHMnLCAnRnJpZXMnLCAnQ2FuZHknLCAnQ29pbnMnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2h1YmJsZScsXG4gICAgcHJvbXB0OiAnU3BhY2UgdGVsZXNjb3BlIGxhdW5jaGVkIGluIDE5OTA/JyxcbiAgICBvcHRpb25zOiBbJ0h1YmJsZScsICdWb3lhZ2VyJywgJ0tlcGxlcicsICdBcG9sbG8nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X21wMycsXG4gICAgcHJvbXB0OiAnSGl0IGNvbXByZXNzZWQgYXVkaW8gZmlsZSBvZiBsYXRlIDkwcz8nLFxuICAgIG9wdGlvbnM6IFsnTVAzJywgJ1ZIUycsICdDUlQnLCAnRE9TJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9jaHVubmVsJyxcbiAgICBwcm9tcHQ6ICcxOTk0IENodW5uZWwgbGlua2VkIEJyaXRhaW4gYW5kLi4uPycsXG4gICAgb3B0aW9uczogWydGcmFuY2UnLCAnU3BhaW4nLCAnTm9yd2F5JywgJ0lyZWxhbmQnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2FudGlza2lwJyxcbiAgICBwcm9tcHQ6ICc5MHMgcG9ydGFibGUgQ0QgZmVhdHVyZTogXCJBbnRpLS4uLlwiPycsXG4gICAgb3B0aW9uczogWydTa2lwJywgJ1N0YXRpYycsICdHbGl0Y2gnLCAnRnJlZXplJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF95MmsnLFxuICAgIHByb21wdDogJ1wiOTlcIiByb2xsaW5nIHRvIFwiMDBcIiBjb21wdXRlciBzY2FyZT8nLFxuICAgIG9wdGlvbnM6IFsnWTJLIEJ1ZycsICdaOTkgR2xpdGNoJywgJ00ySyBWaXJ1cycsICdYOTAgQ3Jhc2gnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X3VzYicsXG4gICAgcHJvbXB0OiAnVVNCIHN0YW5kcyBmb3IgVW5pdmVyc2FsIFNlcmlhbC4uLj8nLFxuICAgIG9wdGlvbnM6IFsnQnVzJywgJ0J5dGUnLCAnQmFuZCcsICdCcmlkZ2UnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2ZsYW5uZWwnLFxuICAgIHByb21wdDogJ1BsYWlkIGZsYW5uZWwgJiBjb21iYXQgYm9vdHMgc3R5bGU/JyxcbiAgICBvcHRpb25zOiBbJ0dydW5nZScsICdEaXNjbycsICdCYXJvcXVlJywgJ1ByZXBweSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfbGFuX3BhcnR5JyxcbiAgICBwcm9tcHQ6ICc5MHMgUEMgZ2FtZXJzIGhhdWxlZCBDUlRzIHRvIGEuLi4/JyxcbiAgICBvcHRpb25zOiBbJ0xBTiBQYXJ0eScsICdDbG91ZCBIdWInLCAnV2ktRmkgQ2FmZScsICdGYXggQ2x1YiddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfZmxvcHB5X3NpemUnLFxuICAgIHByb21wdDogJzMuNS1pbmNoIGZsb3BweSBkaXNrIGNhcGFjaXR5PycsXG4gICAgb3B0aW9uczogWycxLjQ0IE1CJywgJzY0IE1CJywgJzEgR0InLCAnMjU2IE1CJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF92Y3JfYmxpbmsnLFxuICAgIHByb21wdDogJ1Vuc2V0IDkwcyBWQ1IgY2xvY2sgYmxpbmtlZC4uLj8nLFxuICAgIG9wdGlvbnM6IFsnMTI6MDAnLCAnOTk6OTknLCAnMDY6MDAnLCAnMjQ6MDAnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X3BhZ2VyXzE0MycsXG4gICAgcHJvbXB0OiAnOTBzIHBhZ2VyIGNvZGUgXCIxNDNcIiBtZWFudD8nLFxuICAgIG9wdGlvbnM6IFsnSSBMb3ZlIFlvdScsICdDYWxsIEhvbWUnLCAnU2VlIFlhJywgJ0dvb2QgTHVjayddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfcGVuY2lsX3RhcGUnLFxuICAgIHByb21wdDogJ0Rlc2sgdG9vbCB1c2VkIHRvIHJld2luZCBjYXNzZXR0ZXM/JyxcbiAgICBvcHRpb25zOiBbJ1BlbmNpbCcsICdTdGFwbGVyJywgJ1J1bGVyJywgJ0VyYXNlciddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfc2xhcF93cmlzdCcsXG4gICAgcHJvbXB0OiAnQ29pbGVkIHdyaXN0IHRveSBzbmFwcGVkIG9uIGFybT8nLFxuICAgIG9wdGlvbnM6IFsnU2xhcCBicmFjZWxldCcsICdZby15byBzdHJhcCcsICdTbmFwIHdhdGNoJywgJ1JpbmcgcG9wJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9hcmNhZGVfbmV4dCcsXG4gICAgcHJvbXB0OiAnUGxhY2VkIG9uIGFyY2FkZSBiZXplbCBmb3IgXCJuZXh0XCI/JyxcbiAgICBvcHRpb25zOiBbJ0EgcXVhcnRlcicsICdBIHRpY2tldCcsICdBIHN0aWNrZXInLCAnQSBwZW5jaWwnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X3RhbGtfaGFuZCcsXG4gICAgcHJvbXB0OiAnOTBzIGNvbWViYWNrOiBcIlRhbGsgdG8gdGhlIC4uLiFcIicsXG4gICAgb3B0aW9uczogWydIYW5kJywgJ1dhbGwnLCAnUGhvbmUnLCAnU2NyZWVuJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9zb2pvdXJuZXInLFxuICAgIHByb21wdDogJ0ZpcnN0IE1hcnMgcm92ZXIgbGFuZGVkIGluIDE5OTc/JyxcbiAgICBvcHRpb25zOiBbJ1Nvam91cm5lcicsICdBcG9sbG8nLCAnUGlvbmVlcicsICdNYXJpbmVyJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9nbG93X2NlaWxpbmcnLFxuICAgIHByb21wdDogJzkwcyBiZWRyb29tIGNlaWxpbmcgbmlnaHQgZGVjb3I/JyxcbiAgICBvcHRpb25zOiBbJ0dsb3cgc3RhcnMnLCAnTmVvbiB0dWJlcycsICdEaXNjbyBiYWxscycsICdMRUQgc3RyaXBzJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9jZF93YWxsZXQnLFxuICAgIHByb21wdDogJzkwcyBjYXIgc3RvcmFnZSBmb3IgNTArIGRpc2NzPycsXG4gICAgb3B0aW9uczogWydDRCBiaW5kZXInLCAnVVNCIHN0aWNrJywgJ1ZpbnlsIGNyYXRlJywgJ1NEIHRyYXknXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X3NjcmVlbl9wZWVrJyxcbiAgICBwcm9tcHQ6ICc0LXBsYXllciBzcGxpdC1zY3JlZW4gZm91bCBwbGF5PycsXG4gICAgb3B0aW9uczogWydTY3JlZW4tcGVla2luZycsICdTdHJlYW0tc25pcGluZycsICdNb2QtaGFja2luZycsICdMYWctc3Bpa2luZyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfaW5mb21lcmNpYWwnLFxuICAgIHByb21wdDogJ0xhdGUtbmlnaHQgVFYgbGluZTogXCJCdXQgd2FpdCwgLi4uIVwiJyxcbiAgICBvcHRpb25zOiBbXCJUaGVyZSdzIG1vcmVcIiwgJ1RhcCBiZWxvdycsICdPcmRlciB0d2ljZScsICdTd2lwZSByaWdodCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcblxuICAvLyA5MHMgTU9WSUVTIChMSUdIVE5JTkcpXG4gIHtcbiAgICBpZDogJ2x0X2p1cmFzc2ljX2lzbGFuZCcsXG4gICAgcHJvbXB0OiAnSXNsYW5kIGluIDE5OTNcXCdzIFwiSnVyYXNzaWMgUGFya1wiPycsXG4gICAgb3B0aW9uczogWydJc2xhIE51YmxhcicsICdTa3VsbCBJc2xhbmQnLCAnQW1pdHkgSXNsYW5kJywgJ0Jpa2luaSBBdG9sbCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfbWF0cml4X3BpbGwnLFxuICAgIHByb21wdDogJ1RydXRoIHBpbGwgY29sb3IgaW4gXCJUaGUgTWF0cml4XCI/JyxcbiAgICBvcHRpb25zOiBbJ1JlZCcsICdCbHVlJywgJ0dyZWVuJywgJ1llbGxvdyddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfdG95X3N0b3J5X3JhbmdlcicsXG4gICAgcHJvbXB0OiAnU3BhY2UgcmFuZ2VyIGluIDE5OTVcXCdzIFwiVG95IFN0b3J5XCI/JyxcbiAgICBvcHRpb25zOiBbJ0J1enogTGlnaHR5ZWFyJywgJ0FzdHJvIEJveScsICdGbGFzaCBHb3Jkb24nLCAnQ2FwdGFpbiBSZXgnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2NsdWVsZXNzX2xlYWQnLFxuICAgIHByb21wdDogJ0JldmVybHkgSGlsbHMgbGVhZCBpbiBcIkNsdWVsZXNzXCI/JyxcbiAgICBvcHRpb25zOiBbJ0NoZXIgSG9yb3dpdHonLCAnUmVnaW5hIEdlb3JnZScsICdFbGxlIFdvb2RzJywgJ0thdCBTdHJhdGZvcmQnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2hvbWVfYWxvbmVfdGhpZXZlcycsXG4gICAgcHJvbXB0OiAnQnVyZ2xhciBkdW8gaW4gXCJIb21lIEFsb25lXCI/JyxcbiAgICBvcHRpb25zOiBbJ1dldCBCYW5kaXRzJywgJ1Nub3cgQ3Jvb2tzJywgJ05pZ2h0IE93bHMnLCAnSWNlIEdhbmcnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X3RpdGFuaWNfb3NjYXJzJyxcbiAgICBwcm9tcHQ6ICdIb3cgbWFueSBPc2NhcnMgZGlkIFwiVGl0YW5pY1wiIHdpbj8nLFxuICAgIG9wdGlvbnM6IFsnMTEnLCAnNycsICc5JywgJzE0J10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuXG4gIC8vIDkwcyBBQ1RPUlMgKExJR0hUTklORylcbiAge1xuICAgIGlkOiAnbHRfaGFua3NfZ3VtcCcsXG4gICAgcHJvbXB0OiAnU3RhciBvZiAxOTk0XFwncyBcIkZvcnJlc3QgR3VtcFwiPycsXG4gICAgb3B0aW9uczogWydUb20gSGFua3MnLCAnQnJhZCBQaXR0JywgJ1RvbSBDcnVpc2UnLCAnTWVsIEdpYnNvbiddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfYnVsbG9ja19zcGVlZCcsXG4gICAgcHJvbXB0OiAnQWN0cmVzcyB3aG8gZHJvdmUgdGhlIGJ1cyBpbiBcIlNwZWVkXCI/JyxcbiAgICBvcHRpb25zOiBbJ1NhbmRyYSBCdWxsb2NrJywgJ0p1bGlhIFJvYmVydHMnLCAnTWVnIFJ5YW4nLCAnQ2FtZXJvbiBEaWF6J10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9zbWl0aF9iZWxhaXInLFxuICAgIHByb21wdDogJ1N0YXIgb2YgXCJGcmVzaCBQcmluY2Ugb2YgQmVsLUFpclwiPycsXG4gICAgb3B0aW9uczogWydXaWxsIFNtaXRoJywgJ0VkZGllIE11cnBoeScsICdDaHJpcyBSb2NrJywgJ01hcnRpbiBMYXdyZW5jZSddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfY2FycmV5X21hc2snLFxuICAgIHByb21wdDogJ1N0YXIgb2YgMTk5NFxcJ3MgXCJUaGUgTWFza1wiPycsXG4gICAgb3B0aW9uczogWydKaW0gQ2FycmV5JywgJ0FkYW0gU2FuZGxlcicsICdNaWtlIE15ZXJzJywgJ0JlbiBTdGlsbGVyJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9rZWFudV9uZW8nLFxuICAgIHByb21wdDogJ0FjdG9yIHdobyBwbGF5ZWQgTmVvIGluIFwiVGhlIE1hdHJpeFwiPycsXG4gICAgb3B0aW9uczogWydLZWFudSBSZWV2ZXMnLCAnSm9obm55IERlcHAnLCAnTmljb2xhcyBDYWdlJywgJ01hdHQgRGFtb24nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X3JvYmVydHNfcHJldHR5JyxcbiAgICBwcm9tcHQ6ICdTdGFyIG9mIDE5OTBcXCdzIFwiUHJldHR5IFdvbWFuXCI/JyxcbiAgICBvcHRpb25zOiBbJ0p1bGlhIFJvYmVydHMnLCAnTmljb2xlIEtpZG1hbicsICdEZW1pIE1vb3JlJywgJ1dpbm9uYSBSeWRlciddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcblxuICAvLyA5MHMgQkFORFMgKExJR0hUTklORylcbiAge1xuICAgIGlkOiAnbHRfbmlydmFuYV9hbGJ1bScsXG4gICAgcHJvbXB0OiAnTmlydmFuYVxcJ3MgMTk5MSBicmVha3Rocm91Z2ggYWxidW0/JyxcbiAgICBvcHRpb25zOiBbJ05ldmVybWluZCcsICdUZW4nLCAnRG9va2llJywgJ1N1cGVydW5rbm93biddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfc3BpY2VfZGVidXQnLFxuICAgIHByb21wdDogJ1NwaWNlIEdpcmxzXFwnIDE5OTYgc21hc2ggZGVidXQ/JyxcbiAgICBvcHRpb25zOiBbJ1dhbm5hYmUnLCAnV2F0ZXJmYWxscycsICdXb25kZXJ3YWxsJywgJ01hY2FyZW5hJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF90bGNfaGl0JyxcbiAgICBwcm9tcHQ6ICc5MHMgdHJpbyBiZWhpbmQgXCJXYXRlcmZhbGxzXCI/JyxcbiAgICBvcHRpb25zOiBbJ1RMQycsICdTV1YnLCAnRW4gVm9ndWUnLCBcIkRlc3RpbnkncyBDaGlsZFwiXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X29hc2lzX2hpdCcsXG4gICAgcHJvbXB0OiAnT2FzaXNcXCdzIDE5OTUgQnJpdHBvcCBhbnRoZW0/JyxcbiAgICBvcHRpb25zOiBbJ1dvbmRlcndhbGwnLCAnQ3JlZXAnLCAnQmFza2V0IENhc2UnLCAnQmxhY2sgSG9sZSBTdW4nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2dyZWVuX2RheV8xOTk0JyxcbiAgICBwcm9tcHQ6ICdHcmVlbiBEYXlcXCdzIDE5OTQgcHVuay1yb2NrIGFsYnVtPycsXG4gICAgb3B0aW9uczogWydEb29raWUnLCAnQmxlYWNoJywgJ09LIENvbXB1dGVyJywgJ1RyYWdpYyBLaW5nZG9tJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9ub19kb3VidF9zaW5nZXInLFxuICAgIHByb21wdDogJ0xlYWQgc2luZ2VyIG9mIDkwcyBiYW5kIE5vIERvdWJ0PycsXG4gICAgb3B0aW9uczogWydHd2VuIFN0ZWZhbmknLCAnQWxhbmlzIE1vcmlzc2V0dGUnLCAnU2hlcnlsIENyb3cnLCAnU2hpcmxleSBNYW5zb24nXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG5cbiAgLy8gOTBzIFNQT1JUUyAoTElHSFROSU5HKVxuICB7XG4gICAgaWQ6ICdsdF9qb3JkYW5fcmluZ3MnLFxuICAgIHByb21wdDogJzkwcyBOQkEgdGl0bGVzIHdvbiBieSBNaWNoYWVsIEpvcmRhbj8nLFxuICAgIG9wdGlvbnM6IFsnNicsICc0JywgJzUnLCAnOCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbiAge1xuICAgIGlkOiAnbHRfMTk5Nl9vbHltcGljcycsXG4gICAgcHJvbXB0OiAnSG9zdCBjaXR5IG9mIHRoZSAxOTk2IE9seW1waWNzPycsXG4gICAgb3B0aW9uczogWydBdGxhbnRhJywgJ1N5ZG5leScsICdCYXJjZWxvbmEnLCAnU2VvdWwnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2dyZXR6a3lfbmlja25hbWUnLFxuICAgIHByb21wdDogJ1dheW5lIEdyZXR6a3lcXCdzIGZhbW91cyBuaWNrbmFtZT8nLFxuICAgIG9wdGlvbnM6IFsnVGhlIEdyZWF0IE9uZScsICdNci4gSG9ja2V5JywgJ1RoZSBSb2NrZXQnLCAnQ2FwdGFpbiBDbHV0Y2gnXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0XzE5OTlfd3djJyxcbiAgICBwcm9tcHQ6ICdXb24gdGhlIDE5OTkgV29tZW5cXCdzIFdvcmxkIEN1cD8nLFxuICAgIG9wdGlvbnM6IFsnVVNBJywgJ0NoaW5hJywgJ0JyYXppbCcsICdOb3J3YXknXSxcbiAgICBjb3JyZWN0SW5kZXg6IDAsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2x0X2dyaWZmZXlfdGVhbScsXG4gICAgcHJvbXB0OiAnS2VuIEdyaWZmZXkgSnIuXFwncyA5MHMgTUxCIHRlYW0/JyxcbiAgICBvcHRpb25zOiBbJ01hcmluZXJzJywgJ1lhbmtlZXMnLCAnQ3VicycsICdEb2RnZXJzJ10sXG4gICAgY29ycmVjdEluZGV4OiAwLFxuICB9LFxuICB7XG4gICAgaWQ6ICdsdF9kcmVhbV90ZWFtX3llYXInLFxuICAgIHByb21wdDogJ1llYXIgdGhlIE5CQSBcIkRyZWFtIFRlYW1cIiB3b24gZ29sZD8nLFxuICAgIG9wdGlvbnM6IFsnMTk5MicsICcxOTk2JywgJzE5OTAnLCAnMTk5NCddLFxuICAgIGNvcnJlY3RJbmRleDogMCxcbiAgfSxcbl07XG5cbi8qKlxuICogQnVpbGRzIGEgc2h1ZmZsZWQgcmFwaWQtZmlyZSBkZWNrIGZvciB0aGUgMTAtc2Vjb25kIExpZ2h0bmluZyBSb3VuZCxcbiAqIHJhbmRvbWl6aW5nIGJvdGggcXVlc3Rpb24gb3JkZXIgYW5kIG9wdGlvbiBvcmRlci5cbiAqL1xuZXhwb3J0IGZ1bmN0aW9uIGJ1aWxkTGlnaHRuaW5nRGVjaygpOiBMaWdodG5pbmdRdWVzdGlvbltdIHtcbiAgcmV0dXJuIHNodWZmbGUoTElHSFROSU5HX1FVRVNUSU9OUykubWFwKChxKSA9PiB7XG4gICAgY29uc3QgaW5kZXhlZCA9IHEub3B0aW9ucy5tYXAoKHRleHQsIGlkeCkgPT4gKHsgdGV4dCwgaXNDb3JyZWN0OiBpZHggPT09IHEuY29ycmVjdEluZGV4IH0pKTtcbiAgICBjb25zdCBtaXhlZCA9IHNodWZmbGUoaW5kZXhlZCk7XG4gICAgY29uc3QgbmV3Q29ycmVjdCA9IG1peGVkLmZpbmRJbmRleCgoaXRlbSkgPT4gaXRlbS5pc0NvcnJlY3QpIGFzIDAgfCAxIHwgMiB8IDM7XG4gICAgcmV0dXJuIHtcbiAgICAgIC4uLnEsXG4gICAgICBvcHRpb25zOiBbbWl4ZWRbMF0udGV4dCwgbWl4ZWRbMV0udGV4dCwgbWl4ZWRbMl0udGV4dCwgbWl4ZWRbM10udGV4dF0sXG4gICAgICBjb3JyZWN0SW5kZXg6IG5ld0NvcnJlY3QsXG4gICAgfTtcbiAgfSk7XG59XG4iLCAiaW1wb3J0IHsgbG9hZFN0YXRlLCBzYXZlU3RhdGUgfSBmcm9tICdAcGlsbG93Zm9ydC93ZWIta2l0L3BsYXRmb3JtJztcbmltcG9ydCB0eXBlIHsgQXJjYWRlU2NvcmVFbnRyeSwgUGVyc2lzdGVkUmVjb3JkcyB9IGZyb20gJy4vdHlwZXMnO1xuXG5jb25zdCBTVE9SQUdFX0tFWSA9ICduaW5ldGllc19zb21ldGhpbmdfcmVjb3Jkc192MSc7XG5leHBvcnQgY29uc3QgTUFYX0xFQURFUkJPQVJEX0VOVFJJRVMgPSA1O1xuXG5leHBvcnQgY29uc3QgREVGQVVMVF9MRUFERVJCT0FSRDogQXJjYWRlU2NvcmVFbnRyeVtdID0gW1xuICB7IGluaXRpYWxzOiAnUkFEJywgc2NvcmU6IDQyMDAsIGRvdWJsZWQ6IHRydWUgfSxcbiAgeyBpbml0aWFsczogJ1ZIUycsIHNjb3JlOiAzMDAwIH0sXG4gIHsgaW5pdGlhbHM6ICc5MFMnLCBzY29yZTogMjEwMCB9LFxuICB7IGluaXRpYWxzOiAnWkFQJywgc2NvcmU6IDE0MDAgfSxcbiAgeyBpbml0aWFsczogJ0NSVCcsIHNjb3JlOiA4MDAgfSxcbl07XG5cbmNvbnN0IERFRkFVTFRfUkVDT1JEUzogUGVyc2lzdGVkUmVjb3JkcyA9IHtcbiAgc2NoZW1hVmVyc2lvbjogMixcbiAgaGlnaFNjb3JlOiBERUZBVUxUX0xFQURFUkJPQVJEWzBdLnNjb3JlLFxuICBiZXN0U3RyZWFrOiAwLFxuICBnYW1lc1BsYXllZDogMCxcbiAgbGVhZGVyYm9hcmQ6IERFRkFVTFRfTEVBREVSQk9BUkQubWFwKChlKSA9PiAoeyAuLi5lIH0pKSxcbn07XG5cbmV4cG9ydCBmdW5jdGlvbiBzYW5pdGl6ZUluaXRpYWxzKHJhdzogc3RyaW5nKTogc3RyaW5nIHtcbiAgcmV0dXJuIHJhd1xuICAgIC50b1VwcGVyQ2FzZSgpXG4gICAgLnJlcGxhY2UoL1teQS1aMC05XS9nLCAnJylcbiAgICAuc2xpY2UoMCwgMyk7XG59XG5cbmZ1bmN0aW9uIG5vcm1hbGl6ZUxlYWRlcmJvYXJkKHJhdzogdW5rbm93bik6IEFyY2FkZVNjb3JlRW50cnlbXSB7XG4gIGlmICghQXJyYXkuaXNBcnJheShyYXcpIHx8IHJhdy5sZW5ndGggPT09IDApIHtcbiAgICByZXR1cm4gREVGQVVMVF9MRUFERVJCT0FSRC5tYXAoKGUpID0+ICh7IC4uLmUgfSkpO1xuICB9XG4gIGNvbnN0IGNsZWFuZWQ6IEFyY2FkZVNjb3JlRW50cnlbXSA9IFtdO1xuICBmb3IgKGNvbnN0IGl0ZW0gb2YgcmF3KSB7XG4gICAgaWYgKCFpdGVtIHx8IHR5cGVvZiBpdGVtICE9PSAnb2JqZWN0JykgY29udGludWU7XG4gICAgY29uc3QgcmVjID0gaXRlbSBhcyBQYXJ0aWFsPEFyY2FkZVNjb3JlRW50cnk+O1xuICAgIGNvbnN0IHNjb3JlID0gTnVtYmVyLmlzRmluaXRlKHJlYy5zY29yZSkgJiYgKHJlYy5zY29yZSA/PyAwKSA+PSAwID8gTWF0aC5mbG9vcihyZWMuc2NvcmUhKSA6IDA7XG4gICAgY29uc3QgaW5pdGlhbHMgPSBzYW5pdGl6ZUluaXRpYWxzKHR5cGVvZiByZWMuaW5pdGlhbHMgPT09ICdzdHJpbmcnID8gcmVjLmluaXRpYWxzIDogJycpIHx8ICdBQUEnO1xuICAgIGNsZWFuZWQucHVzaCh7XG4gICAgICBpbml0aWFscyxcbiAgICAgIHNjb3JlLFxuICAgICAgZG91YmxlZDogQm9vbGVhbihyZWMuZG91YmxlZCksXG4gICAgfSk7XG4gIH1cbiAgaWYgKGNsZWFuZWQubGVuZ3RoID09PSAwKSB7XG4gICAgcmV0dXJuIERFRkFVTFRfTEVBREVSQk9BUkQubWFwKChlKSA9PiAoeyAuLi5lIH0pKTtcbiAgfVxuICBjbGVhbmVkLnNvcnQoKGEsIGIpID0+IGIuc2NvcmUgLSBhLnNjb3JlKTtcbiAgcmV0dXJuIGNsZWFuZWQuc2xpY2UoMCwgTUFYX0xFQURFUkJPQVJEX0VOVFJJRVMpO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gcXVhbGlmaWVzRm9yTGVhZGVyYm9hcmQoc2NvcmU6IG51bWJlciwgYm9hcmQ6IHJlYWRvbmx5IEFyY2FkZVNjb3JlRW50cnlbXSk6IGJvb2xlYW4ge1xuICBpZiAoc2NvcmUgPD0gMCkgcmV0dXJuIGZhbHNlO1xuICBpZiAoYm9hcmQubGVuZ3RoIDwgTUFYX0xFQURFUkJPQVJEX0VOVFJJRVMpIHJldHVybiB0cnVlO1xuICByZXR1cm4gc2NvcmUgPiBib2FyZFtib2FyZC5sZW5ndGggLSAxXS5zY29yZTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGluc2VydExlYWRlcmJvYXJkU2NvcmUoXG4gIGJvYXJkOiByZWFkb25seSBBcmNhZGVTY29yZUVudHJ5W10sXG4gIHJhd0luaXRpYWxzOiBzdHJpbmcsXG4gIHNjb3JlOiBudW1iZXIsXG4gIGRvdWJsZWQ6IGJvb2xlYW4sXG4pOiB7IGJvYXJkOiBBcmNhZGVTY29yZUVudHJ5W107IHJhbmtJbmRleDogbnVtYmVyIH0ge1xuICBjb25zdCBpbml0aWFscyA9IHNhbml0aXplSW5pdGlhbHMocmF3SW5pdGlhbHMpIHx8ICdBQUEnO1xuICBjb25zdCBlbnRyeTogQXJjYWRlU2NvcmVFbnRyeSA9IHtcbiAgICBpbml0aWFscyxcbiAgICBzY29yZTogTWF0aC5tYXgoMCwgTWF0aC5mbG9vcihzY29yZSkpLFxuICAgIGRvdWJsZWQsXG4gIH07XG4gIGNvbnN0IG5leHQgPSBbLi4uYm9hcmQubWFwKChlKSA9PiAoeyAuLi5lIH0pKSwgZW50cnldO1xuICBuZXh0LnNvcnQoKGEsIGIpID0+IGIuc2NvcmUgLSBhLnNjb3JlKTtcbiAgY29uc3QgdHJpbW1lZCA9IG5leHQuc2xpY2UoMCwgTUFYX0xFQURFUkJPQVJEX0VOVFJJRVMpO1xuICBjb25zdCByYW5rSW5kZXggPSB0cmltbWVkLmluZGV4T2YoZW50cnkpO1xuICByZXR1cm4geyBib2FyZDogdHJpbW1lZCwgcmFua0luZGV4IH07XG59XG5cbmV4cG9ydCBhc3luYyBmdW5jdGlvbiBsb2FkUmVjb3JkcygpOiBQcm9taXNlPFBlcnNpc3RlZFJlY29yZHM+IHtcbiAgdHJ5IHtcbiAgICBjb25zdCByYXcgPSBhd2FpdCBsb2FkU3RhdGU8UGFydGlhbDxQZXJzaXN0ZWRSZWNvcmRzPj4oU1RPUkFHRV9LRVksIERFRkFVTFRfUkVDT1JEUyk7XG4gICAgaWYgKCFyYXcgfHwgdHlwZW9mIHJhdyAhPT0gJ29iamVjdCcpIHtcbiAgICAgIHJldHVybiB7XG4gICAgICAgIC4uLkRFRkFVTFRfUkVDT1JEUyxcbiAgICAgICAgbGVhZGVyYm9hcmQ6IERFRkFVTFRfTEVBREVSQk9BUkQubWFwKChlKSA9PiAoeyAuLi5lIH0pKSxcbiAgICAgIH07XG4gICAgfVxuICAgIGNvbnN0IGxlYWRlcmJvYXJkID0gbm9ybWFsaXplTGVhZGVyYm9hcmQocmF3LmxlYWRlcmJvYXJkKTtcbiAgICBjb25zdCBzYXZlZEhpZ2ggPVxuICAgICAgTnVtYmVyLmlzRmluaXRlKHJhdy5oaWdoU2NvcmUpICYmIChyYXcuaGlnaFNjb3JlID8/IDApID49IDAgPyBNYXRoLmZsb29yKHJhdy5oaWdoU2NvcmUhKSA6IDA7XG4gICAgY29uc3QgdG9wQm9hcmRTY29yZSA9IGxlYWRlcmJvYXJkWzBdPy5zY29yZSA/PyAwO1xuXG4gICAgcmV0dXJuIHtcbiAgICAgIHNjaGVtYVZlcnNpb246IDIsXG4gICAgICBoaWdoU2NvcmU6IE1hdGgubWF4KHNhdmVkSGlnaCwgdG9wQm9hcmRTY29yZSksXG4gICAgICBiZXN0U3RyZWFrOlxuICAgICAgICBOdW1iZXIuaXNGaW5pdGUocmF3LmJlc3RTdHJlYWspICYmIChyYXcuYmVzdFN0cmVhayA/PyAwKSA+PSAwID8gTWF0aC5mbG9vcihyYXcuYmVzdFN0cmVhayEpIDogMCxcbiAgICAgIGdhbWVzUGxheWVkOlxuICAgICAgICBOdW1iZXIuaXNGaW5pdGUocmF3LmdhbWVzUGxheWVkKSAmJiAocmF3LmdhbWVzUGxheWVkID8/IDApID49IDAgPyBNYXRoLmZsb29yKHJhdy5nYW1lc1BsYXllZCEpIDogMCxcbiAgICAgIGxlYWRlcmJvYXJkLFxuICAgIH07XG4gIH0gY2F0Y2gge1xuICAgIHJldHVybiB7XG4gICAgICAuLi5ERUZBVUxUX1JFQ09SRFMsXG4gICAgICBsZWFkZXJib2FyZDogREVGQVVMVF9MRUFERVJCT0FSRC5tYXAoKGUpID0+ICh7IC4uLmUgfSkpLFxuICAgIH07XG4gIH1cbn1cblxuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHNhdmVSZWNvcmRzKHJlY29yZHM6IFBlcnNpc3RlZFJlY29yZHMpOiBQcm9taXNlPHZvaWQ+IHtcbiAgdHJ5IHtcbiAgICBjb25zdCBsZWFkZXJib2FyZCA9IG5vcm1hbGl6ZUxlYWRlcmJvYXJkKHJlY29yZHMubGVhZGVyYm9hcmQpO1xuICAgIGF3YWl0IHNhdmVTdGF0ZShTVE9SQUdFX0tFWSwge1xuICAgICAgc2NoZW1hVmVyc2lvbjogMixcbiAgICAgIGhpZ2hTY29yZTogTWF0aC5tYXgoMCwgTWF0aC5mbG9vcihyZWNvcmRzLmhpZ2hTY29yZSksIGxlYWRlcmJvYXJkWzBdPy5zY29yZSA/PyAwKSxcbiAgICAgIGJlc3RTdHJlYWs6IE1hdGgubWF4KDAsIE1hdGguZmxvb3IocmVjb3Jkcy5iZXN0U3RyZWFrKSksXG4gICAgICBnYW1lc1BsYXllZDogTWF0aC5tYXgoMCwgTWF0aC5mbG9vcihyZWNvcmRzLmdhbWVzUGxheWVkKSksXG4gICAgICBsZWFkZXJib2FyZCxcbiAgICB9KTtcbiAgfSBjYXRjaCB7XG4gICAgLy8gTm9uLWZhdGFsIGlmIHN0b3JhZ2UgaXMgdW5hdmFpbGFibGUuXG4gIH1cbn1cbiIsICJpbXBvcnQgeyBSZXRyb0F1ZGlvRW5naW5lIH0gZnJvbSAnLi9hdWRpb0VuZ2luZSc7XG5pbXBvcnQgeyBBcmNhZGVDYW52YXNGeCB9IGZyb20gJy4vY2FudmFzRngnO1xuaW1wb3J0IHsgR2FtZVNob3dIb3N0QW5pbWF0b3IgfSBmcm9tICcuL2hvc3RBbmltYXRvcic7XG5pbXBvcnQgeyBidWlsZExpZ2h0bmluZ0RlY2ssIGJ1aWxkUnVuRGVjayB9IGZyb20gJy4vcXVlc3Rpb25zJztcbmltcG9ydCB7XG4gIERFRkFVTFRfTEVBREVSQk9BUkQsXG4gIGluc2VydExlYWRlcmJvYXJkU2NvcmUsXG4gIGxvYWRSZWNvcmRzLFxuICBxdWFsaWZpZXNGb3JMZWFkZXJib2FyZCxcbiAgc2FuaXRpemVJbml0aWFscyxcbiAgc2F2ZVJlY29yZHMsXG59IGZyb20gJy4vc3RvcmFnZSc7XG5pbXBvcnQgdHlwZSB7XG4gIEdhbWVQdWJsaWNTdGF0ZSxcbiAgSG9zdEFuaW1TdGF0ZSxcbiAgSG9zdE1vb2QsXG4gIExpZ2h0bmluZ1BoYXNlLFxuICBMaWdodG5pbmdRdWVzdGlvbixcbiAgUGVyc2lzdGVkUmVjb3JkcyxcbiAgU2NyZWVuU3RhdGUsXG4gIFRyaXZpYVF1ZXN0aW9uLFxufSBmcm9tICcuL3R5cGVzJztcblxuY29uc3QgRkVFREJBQ0tfREVMQVlfU0VDID0gMi4xNTtcbmNvbnN0IE1BWF9NVUxUSVBMSUVSID0gNDtcblxuY29uc3QgTElHSFROSU5HX0RVUkFUSU9OX1NFQyA9IDEwLjA7XG5jb25zdCBMSUdIVE5JTkdfVEFSR0VUX0NPUlJFQ1QgPSAzO1xuY29uc3QgTElHSFROSU5HX0lOVFJPX1NFQyA9IDEuNTtcbmNvbnN0IExJR0hUTklOR19XSU5fREVMQVlfU0VDID0gMi4zO1xuY29uc3QgTElHSFROSU5HX0xPU1NfREVMQVlfU0VDID0gMS44O1xuY29uc3QgTElHSFROSU5HX1dST05HX0ZMQVNIX1NFQyA9IDAuMjU7XG5cbmNsYXNzIE5pbmV0aWVzU29tZXRoaW5nR2FtZSB7XG4gIHByaXZhdGUgYXVkaW86IFJldHJvQXVkaW9FbmdpbmU7XG4gIHByaXZhdGUgZng6IEFyY2FkZUNhbnZhc0Z4O1xuICBwcml2YXRlIGhvc3RBbmltYXRvcjogR2FtZVNob3dIb3N0QW5pbWF0b3I7XG5cbiAgcHJpdmF0ZSBzY3JlZW46IFNjcmVlblN0YXRlID0gJ3RpdGxlJztcbiAgcHJpdmF0ZSBwYXVzZWQgPSBmYWxzZTtcbiAgcHJpdmF0ZSBkZWNrOiBUcml2aWFRdWVzdGlvbltdID0gW107XG4gIHByaXZhdGUgcXVlc3Rpb25JbmRleCA9IDA7XG5cbiAgcHJpdmF0ZSBzY29yZSA9IDA7XG4gIHByaXZhdGUgc3RyZWFrID0gMDtcbiAgcHJpdmF0ZSBiZXN0U3RyZWFrID0gMDtcbiAgcHJpdmF0ZSBtdWx0aXBsaWVyID0gMTtcbiAgcHJpdmF0ZSBzdHJlYWtCYW5rID0gMDtcbiAgcHJpdmF0ZSBjb3JyZWN0Q291bnQgPSAwO1xuICBwcml2YXRlIHdyb25nQ291bnQgPSAwO1xuXG4gIHByaXZhdGUgdGltZUxlZnQgPSAxNTtcbiAgcHJpdmF0ZSB0aW1lTGltaXQgPSAxNTtcbiAgcHJpdmF0ZSBsYXN0VGlja1dob2xlID0gMTU7XG4gIHByaXZhdGUgYW5zd2VyaW5nTG9ja2VkID0gZmFsc2U7XG4gIHByaXZhdGUgZmVlZGJhY2tUaW1lciA9IDA7XG4gIHByaXZhdGUgaG9zdE1vb2Q6IEhvc3RNb29kID0gJ2Nvb2wnO1xuICBwcml2YXRlIGVsYXBzZWRTZWMgPSAwO1xuICBwcml2YXRlIGxhc3RSYWZUaW1lID0gMDtcbiAgcHJpdmF0ZSBuZXdIaWdoU2NvcmVBY2hpZXZlZCA9IGZhbHNlO1xuXG4gIC8vIExpZ2h0bmluZyBSb3VuZCBzdGF0ZVxuICBwcml2YXRlIGxpZ2h0bmluZ1BoYXNlOiBMaWdodG5pbmdQaGFzZSA9ICdub25lJztcbiAgcHJpdmF0ZSBsaWdodG5pbmdEZWNrOiBMaWdodG5pbmdRdWVzdGlvbltdID0gW107XG4gIHByaXZhdGUgbGlnaHRuaW5nSW5kZXggPSAwO1xuICBwcml2YXRlIGxpZ2h0bmluZ0NvcnJlY3QgPSAwO1xuICBwcml2YXRlIGxpZ2h0bmluZ1RpbWVMZWZ0ID0gTElHSFROSU5HX0RVUkFUSU9OX1NFQztcbiAgcHJpdmF0ZSBsaWdodG5pbmdMYXN0VGlja1dob2xlID0gMTA7XG4gIHByaXZhdGUgbGlnaHRuaW5nUGhhc2VUaW1lciA9IDA7XG4gIHByaXZhdGUgbGlnaHRuaW5nV3JvbmdGbGFzaFRpbWVyID0gMDtcbiAgcHJpdmF0ZSBsaWdodG5pbmdEb3VibGVkID0gZmFsc2U7XG4gIHByaXZhdGUgbGlnaHRuaW5nU2NvcmVCZWZvcmUgPSAwO1xuXG4gIHByaXZhdGUgcmVjb3JkczogUGVyc2lzdGVkUmVjb3JkcyA9IHtcbiAgICBzY2hlbWFWZXJzaW9uOiAyLFxuICAgIGhpZ2hTY29yZTogREVGQVVMVF9MRUFERVJCT0FSRFswXS5zY29yZSxcbiAgICBiZXN0U3RyZWFrOiAwLFxuICAgIGdhbWVzUGxheWVkOiAwLFxuICAgIGxlYWRlcmJvYXJkOiBERUZBVUxUX0xFQURFUkJPQVJELm1hcCgoZSkgPT4gKHsgLi4uZSB9KSksXG4gIH07XG4gIHByaXZhdGUgaGlnaFNjb3Jlc09wZW4gPSBmYWxzZTtcbiAgcHJpdmF0ZSBwZW5kaW5nTGVhZGVyYm9hcmRTYXZlID0gZmFsc2U7XG4gIHByaXZhdGUgbGFzdFNhdmVkUmFua0luZGV4ID0gLTE7XG5cbiAgLy8gR2FtZXBhZCBlZGdlIGRldGVjdGlvblxuICBwcml2YXRlIHByZXZHYW1lcGFkQnV0dG9uczogYm9vbGVhbltdID0gW107XG5cbiAgLy8gRE9NIHJlZmVyZW5jZXNcbiAgcHJpdmF0ZSB0dkNhYmluZXRFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGNydFNjcmVlbkVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgdGl0bGVWaWV3RWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBwbGF5Vmlld0VsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgbGlnaHRuaW5nVmlld0VsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgaGlnaHNjb3Jlc1ZpZXdFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGdhbWVvdmVyVmlld0VsITogSFRNTEVsZW1lbnQ7XG5cbiAgcHJpdmF0ZSB0aXRsZUhpZ2hTY29yZUVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgdGl0bGVDb250cm9sc0hpbnRFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIHBsYXlCdG5FbCE6IEhUTUxCdXR0b25FbGVtZW50O1xuICBwcml2YXRlIHZpZXdTY29yZXNCdG5FbCE6IEhUTUxCdXR0b25FbGVtZW50O1xuICBwcml2YXRlIHNjb3Jlc0JhY2tCdG5FbCE6IEhUTUxCdXR0b25FbGVtZW50O1xuICBwcml2YXRlIG1lbnVMZWFkZXJib2FyZEVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgbXV0ZUJ0bkVsITogSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gIHByaXZhdGUgY2hhbm5lbEJhZGdlRWwhOiBIVE1MRWxlbWVudDtcblxuICBwcml2YXRlIGh1ZFNjb3JlRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBodWRTdHJlYWtFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGh1ZE11bHRFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGh1ZFByb2dyZXNzRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBodWRUaW1lclRleHRFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGh1ZFRpbWVyRmlsbEVsITogSFRNTEVsZW1lbnQ7XG5cbiAgcHJpdmF0ZSBob3N0UGlwQm94RWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBob3N0UGlwQ2FwdGlvbkVsITogSFRNTEVsZW1lbnQ7XG5cbiAgcHJpdmF0ZSBjYXRlZ29yeVBpbGxFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIHF1ZXN0aW9uVGV4dEVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgYXVkaW9DaGFsbGVuZ2VCb3hFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIHZpc3VhbGl6ZXJDYW52YXNFbCE6IEhUTUxDYW52YXNFbGVtZW50O1xuICBwcml2YXRlIHZpc3VhbGl6ZXJDdHghOiBDYW52YXNSZW5kZXJpbmdDb250ZXh0MkQgfCBudWxsO1xuICBwcml2YXRlIHJlcGxheUJ0bkVsITogSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gIHByaXZhdGUgYXVkaW9TdGF0dXNFbCE6IEhUTUxFbGVtZW50O1xuXG4gIHByaXZhdGUgb3B0aW9uQnV0dG9uczogSFRNTEJ1dHRvbkVsZW1lbnRbXSA9IFtdO1xuICBwcml2YXRlIGZlZWRiYWNrQmFubmVyRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBmZWVkYmFja1RpdGxlRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBmZWVkYmFja0RldGFpbEVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgcGxheUNvbnRyb2xzSGludEVsITogSFRNTEVsZW1lbnQ7XG5cbiAgLy8gTGlnaHRuaW5nIFJvdW5kIERPTSByZWZlcmVuY2VzXG4gIHByaXZhdGUgbHRQaXBzOiBIVE1MRWxlbWVudFtdID0gW107XG4gIHByaXZhdGUgbHRQcm9ncmVzc0xhYmVsRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBsdFNjb3JlQ2hpcEVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgbHRUaW1lckZpbGxFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGx0VGltZXJUZXh0RWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBsdEludHJvUGFuZWxFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGx0SW50cm9QcmV2aWV3RWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBsdEdvQnRuRWwhOiBIVE1MQnV0dG9uRWxlbWVudDtcbiAgcHJpdmF0ZSBsdEFjdGl2ZVBhbmVsRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBsdFF1ZXN0aW9uQ2FyZEVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgbHRRdWVzdGlvblRleHRFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGx0T3B0aW9uQnV0dG9uczogSFRNTEJ1dHRvbkVsZW1lbnRbXSA9IFtdO1xuICBwcml2YXRlIGx0Q29udHJvbHNIaW50RWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBsdFJlc3VsdFBhbmVsRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBsdFJlc3VsdEtpY2tlckVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgbHRSZXN1bHRUaXRsZUVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgbHRSZXN1bHRTdWJFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGx0UmVzdWx0U2NvcmVFbCE6IEhUTUxFbGVtZW50O1xuXG4gIHByaXZhdGUgc3VtbWFyeVNjb3JlRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBzdW1tYXJ5SGlnaEVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgc3VtbWFyeUJlc3RTdHJlYWtFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIHN1bW1hcnlBY2N1cmFjeUVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgc3VtbWFyeVJhbmtFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIGxpZ2h0bmluZ0JvbnVzQmFkZ2VFbCE6IEhUTUxFbGVtZW50O1xuICBwcml2YXRlIG5ld1JlY29yZEJhZGdlRWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBpbml0aWFsc0VudHJ5Qm94RWwhOiBIVE1MRWxlbWVudDtcbiAgcHJpdmF0ZSBpbml0aWFsc0lucHV0RWwhOiBIVE1MSW5wdXRFbGVtZW50O1xuICBwcml2YXRlIHNhdmVJbml0aWFsc0J0bkVsITogSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gIHByaXZhdGUgZ2FtZW92ZXJMZWFkZXJib2FyZEVsITogSFRNTEVsZW1lbnQ7XG4gIHByaXZhdGUgcGxheUFnYWluQnRuRWwhOiBIVE1MQnV0dG9uRWxlbWVudDtcblxuICBjb25zdHJ1Y3RvcigpIHtcbiAgICB0aGlzLmJpbmREb20oKTtcbiAgICB0aGlzLmF1ZGlvID0gbmV3IFJldHJvQXVkaW9FbmdpbmUoKTtcbiAgICBjb25zdCBiZ0NhbnZhcyA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdiZy1jYW52YXMnKSBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbiAgICBjb25zdCBob3N0Q2FudmFzID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2hvc3QtY2FudmFzJykgYXMgSFRNTENhbnZhc0VsZW1lbnQgfCBudWxsO1xuICAgIGNvbnN0IGdhbWVwbGF5SG9zdENhbnZhcyA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdnYW1lcGxheS1ob3N0LWNhbnZhcycpIGFzIEhUTUxDYW52YXNFbGVtZW50IHwgbnVsbDtcbiAgICB0aGlzLmZ4ID0gbmV3IEFyY2FkZUNhbnZhc0Z4KGJnQ2FudmFzLCBob3N0Q2FudmFzKTtcbiAgICB0aGlzLmhvc3RBbmltYXRvciA9IG5ldyBHYW1lU2hvd0hvc3RBbmltYXRvcihnYW1lcGxheUhvc3RDYW52YXMpO1xuXG4gICAgdGhpcy5zZXR1cExpc3RlbmVycygpO1xuICAgIHRoaXMudXBkYXRlRGV2aWNlQ29weSgpO1xuICAgIHRoaXMucmVuZGVyTGVhZGVyYm9hcmQodGhpcy5tZW51TGVhZGVyYm9hcmRFbCwgLTEpO1xuICAgIHRoaXMuZXhwb3NlV2luZG93SGFuZGxlKCk7XG5cbiAgICB2b2lkIHRoaXMuaW5pdEFzeW5jKCk7XG4gICAgdGhpcy5sYXN0UmFmVGltZSA9IHBlcmZvcm1hbmNlLm5vdygpO1xuICAgIHJlcXVlc3RBbmltYXRpb25GcmFtZSh0aGlzLmxvb3ApO1xuICB9XG5cbiAgcHJpdmF0ZSBiaW5kRG9tKCk6IHZvaWQge1xuICAgIHRoaXMudHZDYWJpbmV0RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnY3J0LWNhYmluZXQnKSE7XG4gICAgdGhpcy5jcnRTY3JlZW5FbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdjcnQtc2NyZWVuJykhO1xuICAgIHRoaXMudGl0bGVWaWV3RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgndmlldy10aXRsZScpITtcbiAgICB0aGlzLnBsYXlWaWV3RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgndmlldy1wbGF5JykhO1xuICAgIHRoaXMubGlnaHRuaW5nVmlld0VsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3ZpZXctbGlnaHRuaW5nJykhO1xuICAgIHRoaXMuaGlnaHNjb3Jlc1ZpZXdFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCd2aWV3LWhpZ2hzY29yZXMnKSE7XG4gICAgdGhpcy5nYW1lb3ZlclZpZXdFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCd2aWV3LWdhbWVvdmVyJykhO1xuXG4gICAgdGhpcy50aXRsZUhpZ2hTY29yZUVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3RpdGxlLWhpZ2hzY29yZScpITtcbiAgICB0aGlzLnRpdGxlQ29udHJvbHNIaW50RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgndGl0bGUtY29udHJvbHMtaGludCcpITtcbiAgICB0aGlzLnBsYXlCdG5FbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG4tcGxheScpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuICAgIHRoaXMudmlld1Njb3Jlc0J0bkVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi12aWV3LXNjb3JlcycpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuICAgIHRoaXMuc2NvcmVzQmFja0J0bkVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1zY29yZXMtYmFjaycpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuICAgIHRoaXMubWVudUxlYWRlcmJvYXJkRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnbWVudS1sZWFkZXJib2FyZCcpITtcbiAgICB0aGlzLm11dGVCdG5FbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG4tbXV0ZScpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuICAgIHRoaXMuY2hhbm5lbEJhZGdlRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnY3J0LWNoYW5uZWwtYmFkZ2UnKSE7XG5cbiAgICB0aGlzLmh1ZFNjb3JlRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLXNjb3JlJykhO1xuICAgIHRoaXMuaHVkU3RyZWFrRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLXN0cmVhaycpITtcbiAgICB0aGlzLmh1ZE11bHRFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtbXVsdCcpITtcbiAgICB0aGlzLmh1ZFByb2dyZXNzRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLXByb2dyZXNzJykhO1xuICAgIHRoaXMuaHVkVGltZXJUZXh0RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaHVkLXRpbWVyLXRleHQnKSE7XG4gICAgdGhpcy5odWRUaW1lckZpbGxFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdodWQtdGltZXItZmlsbCcpITtcblxuICAgIHRoaXMuaG9zdFBpcEJveEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2hvc3QtcGlwLWJveCcpITtcbiAgICB0aGlzLmhvc3RQaXBDYXB0aW9uRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaG9zdC1waXAtY2FwdGlvbicpITtcblxuICAgIHRoaXMuY2F0ZWdvcnlQaWxsRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgncXVlc3Rpb24tY2F0ZWdvcnknKSE7XG4gICAgdGhpcy5xdWVzdGlvblRleHRFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdxdWVzdGlvbi10ZXh0JykhO1xuICAgIHRoaXMuYXVkaW9DaGFsbGVuZ2VCb3hFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdhdWRpby1jaGFsbGVuZ2UtYm94JykhO1xuICAgIHRoaXMudmlzdWFsaXplckNhbnZhc0VsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2F1ZGlvLXZpc3VhbGl6ZXInKSBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbiAgICB0aGlzLnZpc3VhbGl6ZXJDdHggPSB0aGlzLnZpc3VhbGl6ZXJDYW52YXNFbC5nZXRDb250ZXh0KCcyZCcpO1xuICAgIHRoaXMucmVwbGF5QnRuRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXJlcGxheS1jbGlwJykgYXMgSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gICAgdGhpcy5hdWRpb1N0YXR1c0VsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2F1ZGlvLXN0YXR1cy1sYWJlbCcpITtcblxuICAgIHRoaXMub3B0aW9uQnV0dG9ucyA9IFswLCAxLCAyLCAzXS5tYXAoXG4gICAgICAoaSkgPT4gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoYG9wdC0ke2l9YCkgYXMgSFRNTEJ1dHRvbkVsZW1lbnQsXG4gICAgKTtcbiAgICB0aGlzLmZlZWRiYWNrQmFubmVyRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnZmVlZGJhY2stYmFubmVyJykhO1xuICAgIHRoaXMuZmVlZGJhY2tUaXRsZUVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2ZlZWRiYWNrLXRpdGxlJykhO1xuICAgIHRoaXMuZmVlZGJhY2tEZXRhaWxFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdmZWVkYmFjay1kZXRhaWwnKSE7XG4gICAgdGhpcy5wbGF5Q29udHJvbHNIaW50RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgncGxheS1jb250cm9scy1oaW50JykhO1xuXG4gICAgdGhpcy5sdFBpcHMgPSBbMCwgMSwgMl0ubWFwKChpKSA9PiBkb2N1bWVudC5nZXRFbGVtZW50QnlJZChgbHQtcGlwLSR7aX1gKSEpO1xuICAgIHRoaXMubHRQcm9ncmVzc0xhYmVsRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnbHQtcHJvZ3Jlc3MtbGFiZWwnKSE7XG4gICAgdGhpcy5sdFNjb3JlQ2hpcEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2x0LXNjb3JlLWNoaXAnKSE7XG4gICAgdGhpcy5sdFRpbWVyRmlsbEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2x0LXRpbWVyLWZpbGwnKSE7XG4gICAgdGhpcy5sdFRpbWVyVGV4dEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2x0LXRpbWVyLXRleHQnKSE7XG4gICAgdGhpcy5sdEludHJvUGFuZWxFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdsdC1pbnRyby1wYW5lbCcpITtcbiAgICB0aGlzLmx0SW50cm9QcmV2aWV3RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnbHQtaW50cm8tcHJldmlldycpITtcbiAgICB0aGlzLmx0R29CdG5FbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG4tbHQtZ28nKSBhcyBIVE1MQnV0dG9uRWxlbWVudDtcbiAgICB0aGlzLmx0QWN0aXZlUGFuZWxFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdsdC1hY3RpdmUtcGFuZWwnKSE7XG4gICAgdGhpcy5sdFF1ZXN0aW9uQ2FyZEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2x0LXF1ZXN0aW9uLWNhcmQnKSE7XG4gICAgdGhpcy5sdFF1ZXN0aW9uVGV4dEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2x0LXF1ZXN0aW9uLXRleHQnKSE7XG4gICAgdGhpcy5sdE9wdGlvbkJ1dHRvbnMgPSBbMCwgMSwgMiwgM10ubWFwKFxuICAgICAgKGkpID0+IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKGBsdC1vcHQtJHtpfWApIGFzIEhUTUxCdXR0b25FbGVtZW50LFxuICAgICk7XG4gICAgdGhpcy5sdENvbnRyb2xzSGludEVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2x0LWNvbnRyb2xzLWhpbnQnKSE7XG4gICAgdGhpcy5sdFJlc3VsdFBhbmVsRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnbHQtcmVzdWx0LXBhbmVsJykhO1xuICAgIHRoaXMubHRSZXN1bHRLaWNrZXJFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdsdC1yZXN1bHQta2lja2VyJykhO1xuICAgIHRoaXMubHRSZXN1bHRUaXRsZUVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2x0LXJlc3VsdC10aXRsZScpITtcbiAgICB0aGlzLmx0UmVzdWx0U3ViRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnbHQtcmVzdWx0LXN1YicpITtcbiAgICB0aGlzLmx0UmVzdWx0U2NvcmVFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdsdC1yZXN1bHQtc2NvcmUnKSE7XG5cbiAgICB0aGlzLnN1bW1hcnlTY29yZUVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3N1bS1zY29yZScpITtcbiAgICB0aGlzLnN1bW1hcnlIaWdoRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnc3VtLWhpZ2gnKSE7XG4gICAgdGhpcy5zdW1tYXJ5QmVzdFN0cmVha0VsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3N1bS1zdHJlYWsnKSE7XG4gICAgdGhpcy5zdW1tYXJ5QWNjdXJhY3lFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdzdW0tYWNjdXJhY3knKSE7XG4gICAgdGhpcy5zdW1tYXJ5UmFua0VsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3N1bS1yYW5rJykhO1xuICAgIHRoaXMubGlnaHRuaW5nQm9udXNCYWRnZUVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2xpZ2h0bmluZy1ib251cy1iYWRnZScpITtcbiAgICB0aGlzLm5ld1JlY29yZEJhZGdlRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnbmV3LXJlY29yZC1iYWRnZScpITtcbiAgICB0aGlzLmluaXRpYWxzRW50cnlCb3hFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdpbml0aWFscy1lbnRyeS1ib3gnKSE7XG4gICAgdGhpcy5pbml0aWFsc0lucHV0RWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnaW5pdGlhbHMtaW5wdXQnKSBhcyBIVE1MSW5wdXRFbGVtZW50O1xuICAgIHRoaXMuc2F2ZUluaXRpYWxzQnRuRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYnRuLXNhdmUtaW5pdGlhbHMnKSBhcyBIVE1MQnV0dG9uRWxlbWVudDtcbiAgICB0aGlzLmdhbWVvdmVyTGVhZGVyYm9hcmRFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdnYW1lb3Zlci1sZWFkZXJib2FyZCcpITtcbiAgICB0aGlzLnBsYXlBZ2FpbkJ0bkVsID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1wbGF5LWFnYWluJykgYXMgSFRNTEJ1dHRvbkVsZW1lbnQ7XG4gIH1cblxuICBwcml2YXRlIGFzeW5jIGluaXRBc3luYygpOiBQcm9taXNlPHZvaWQ+IHtcbiAgICB0aGlzLnJlY29yZHMgPSBhd2FpdCBsb2FkUmVjb3JkcygpO1xuICAgIHRoaXMudGl0bGVIaWdoU2NvcmVFbC50ZXh0Q29udGVudCA9IFN0cmluZyh0aGlzLnJlY29yZHMuaGlnaFNjb3JlKS5wYWRTdGFydCg1LCAnMCcpO1xuICAgIHRoaXMucmVuZGVyTGVhZGVyYm9hcmQodGhpcy5tZW51TGVhZGVyYm9hcmRFbCwgLTEpO1xuICAgIHRoaXMudXBkYXRlTXV0ZUJ1dHRvbigpO1xuICAgIGF3YWl0IHRoaXMuYXVkaW8ucHJlbG9hZCgpO1xuICB9XG5cbiAgcHJpdmF0ZSB1cGRhdGVEZXZpY2VDb3B5KCk6IHZvaWQge1xuICAgIGNvbnN0IGlzQ29hcnNlID0gd2luZG93Lm1hdGNoTWVkaWE/LignKHBvaW50ZXI6IGNvYXJzZSknKS5tYXRjaGVzID8/IGZhbHNlO1xuICAgIHRoaXMudGl0bGVDb250cm9sc0hpbnRFbC50ZXh0Q29udGVudCA9IGlzQ29hcnNlXG4gICAgICA/ICdUQVAgQU5TV0VSUyBGQVNUIFRPIEJVSUxEIFNUUkVBSyBNVUxUSVBMSUVSUyBcdTIwMjIgTElTVEVOIEZPUiBBVURJTyBST1VORFMhJ1xuICAgICAgOiAnQ0xJQ0sgT1IgUFJFU1MgMS00IFRPIEFOU1dFUiBcdTIwMjIgUiBSRVBMQVlTIEFVRElPIFx1MjAyMiBNIE1VVEVTIFNPVU5EJztcbiAgICB0aGlzLnBsYXlDb250cm9sc0hpbnRFbC50ZXh0Q29udGVudCA9IGlzQ29hcnNlXG4gICAgICA/ICdUQVAgQSBDSE9JQ0UgXHUyMDIyIFNUUkVBS1MgQk9PU1QgTVVMVElQTElFUiBVUCBUTyA0WCdcbiAgICAgIDogJ0tFWVMgMS00IEFOU1dFUiBcdTIwMjIgUiBSRVBMQVkgQVVESU8gXHUyMDIyIE0gTVVURSc7XG4gICAgdGhpcy5sdENvbnRyb2xzSGludEVsLnRleHRDb250ZW50ID0gaXNDb2Fyc2VcbiAgICAgID8gJ1JBUElEIEZJUkUhIFRBUCBGQVNUIFx1MjAyMiBHRVQgMyBSSUdIVCBJTiAxMHMgVE8gRE9VQkxFIFNDT1JFISdcbiAgICAgIDogJ1JBUElEIEZJUkUhIENMSUNLIE9SIFBSRVNTIDEtNCBcdTIwMjIgV1JPTkcgQU5TV0VSUyBLRUVQIEdPSU5HISc7XG4gIH1cblxuICBwcml2YXRlIHNldHVwTGlzdGVuZXJzKCk6IHZvaWQge1xuICAgIHRoaXMucGxheUJ0bkVsLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgdGhpcy5hdWRpby51bmxvY2tBbmRTdGFydEJnbSgpO1xuICAgICAgdGhpcy5hdWRpby5wbGF5Q2xpY2soKTtcbiAgICAgIHRoaXMuc3RhcnRSdW4oKTtcbiAgICB9KTtcblxuICAgIHRoaXMudmlld1Njb3Jlc0J0bkVsLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgdGhpcy5hdWRpby51bmxvY2tBbmRTdGFydEJnbSgpO1xuICAgICAgdGhpcy5hdWRpby5wbGF5Q2xpY2soKTtcbiAgICAgIHRoaXMub3BlbkhpZ2hTY29yZXMoKTtcbiAgICB9KTtcblxuICAgIHRoaXMuc2NvcmVzQmFja0J0bkVsLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgdGhpcy5hdWRpby5wbGF5Q2xpY2soKTtcbiAgICAgIHRoaXMuY2xvc2VIaWdoU2NvcmVzKCk7XG4gICAgfSk7XG5cbiAgICB0aGlzLmluaXRpYWxzSW5wdXRFbC5hZGRFdmVudExpc3RlbmVyKCdpbnB1dCcsICgpID0+IHtcbiAgICAgIGNvbnN0IGNsZWFuZWQgPSBzYW5pdGl6ZUluaXRpYWxzKHRoaXMuaW5pdGlhbHNJbnB1dEVsLnZhbHVlKTtcbiAgICAgIGlmICh0aGlzLmluaXRpYWxzSW5wdXRFbC52YWx1ZSAhPT0gY2xlYW5lZCkge1xuICAgICAgICB0aGlzLmluaXRpYWxzSW5wdXRFbC52YWx1ZSA9IGNsZWFuZWQ7XG4gICAgICB9XG4gICAgfSk7XG5cbiAgICB0aGlzLmluaXRpYWxzSW5wdXRFbC5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgKGUpID0+IHtcbiAgICAgIGlmIChlLmtleSA9PT0gJ0VudGVyJykge1xuICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgIHRoaXMuY29tbWl0QXJjYWRlSW5pdGlhbHMoKTtcbiAgICAgIH1cbiAgICB9KTtcblxuICAgIHRoaXMuc2F2ZUluaXRpYWxzQnRuRWwuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICB0aGlzLmNvbW1pdEFyY2FkZUluaXRpYWxzKCk7XG4gICAgfSk7XG5cbiAgICB0aGlzLnBsYXlBZ2FpbkJ0bkVsLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgdGhpcy5hdWRpby51bmxvY2tBbmRTdGFydEJnbSgpO1xuICAgICAgdGhpcy5hdWRpby5wbGF5Q2xpY2soKTtcbiAgICAgIHRoaXMuc3RhcnRSdW4oKTtcbiAgICB9KTtcblxuICAgIHRoaXMubXV0ZUJ0bkVsLmFkZEV2ZW50TGlzdGVuZXIoJ2NsaWNrJywgKCkgPT4ge1xuICAgICAgdGhpcy5hdWRpby50b2dnbGVNdXRlKCk7XG4gICAgICB0aGlzLnVwZGF0ZU11dGVCdXR0b24oKTtcbiAgICB9KTtcblxuICAgIHRoaXMucmVwbGF5QnRuRWwuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICB0aGlzLnJlcGxheUN1cnJlbnRBdWRpbygpO1xuICAgIH0pO1xuXG4gICAgdGhpcy5vcHRpb25CdXR0b25zLmZvckVhY2goKGJ0biwgaWR4KSA9PiB7XG4gICAgICBidG4uYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICAgIGJ0bi5ibHVyKCk7XG4gICAgICAgIHRoaXMuc3VibWl0QW5zd2VyKGlkeCk7XG4gICAgICB9KTtcbiAgICAgIGNvbnN0IGNsZWFyU3VwcHJlc3MgPSAoKSA9PiBidG4uY2xhc3NMaXN0LnJlbW92ZSgnc3VwcHJlc3MtaG92ZXInKTtcbiAgICAgIGJ0bi5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIGNsZWFyU3VwcHJlc3MpO1xuICAgICAgYnRuLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJsZWF2ZScsIGNsZWFyU3VwcHJlc3MpO1xuICAgIH0pO1xuXG4gICAgdGhpcy5sdEdvQnRuRWwuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICBpZiAodGhpcy5zY3JlZW4gPT09ICdwbGF5aW5nJyAmJiB0aGlzLmxpZ2h0bmluZ1BoYXNlID09PSAnaW50cm8nKSB7XG4gICAgICAgIHRoaXMuYXVkaW8ucGxheUNsaWNrKCk7XG4gICAgICAgIHRoaXMuYmVnaW5MaWdodG5pbmdBY3RpdmUoKTtcbiAgICAgIH1cbiAgICB9KTtcblxuICAgIHRoaXMubHRPcHRpb25CdXR0b25zLmZvckVhY2goKGJ0biwgaWR4KSA9PiB7XG4gICAgICBidG4uYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiB7XG4gICAgICAgIGJ0bi5ibHVyKCk7XG4gICAgICAgIHRoaXMuc3VibWl0TGlnaHRuaW5nQW5zd2VyKGlkeCk7XG4gICAgICB9KTtcbiAgICAgIGNvbnN0IGNsZWFyU3VwcHJlc3MgPSAoKSA9PiBidG4uY2xhc3NMaXN0LnJlbW92ZSgnc3VwcHJlc3MtaG92ZXInKTtcbiAgICAgIGJ0bi5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIGNsZWFyU3VwcHJlc3MpO1xuICAgICAgYnRuLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJsZWF2ZScsIGNsZWFyU3VwcHJlc3MpO1xuICAgIH0pO1xuXG4gICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ2tleWRvd24nLCAoZSkgPT4ge1xuICAgICAgaWYgKGUucmVwZWF0KSByZXR1cm47XG4gICAgICAvLyBEbyBub3QgaW50ZXJjZXB0IHR5cGluZyB3aGlsZSBwbGF5ZXIgZW50ZXJzIDMtY2hhcmFjdGVyIGFyY2FkZSBpbml0aWFsc1xuICAgICAgaWYgKGRvY3VtZW50LmFjdGl2ZUVsZW1lbnQgPT09IHRoaXMuaW5pdGlhbHNJbnB1dEVsKSByZXR1cm47XG5cbiAgICAgIGNvbnN0IGtleSA9IGUua2V5LnRvTG93ZXJDYXNlKCk7XG5cbiAgICAgIGlmIChrZXkgPT09ICdtJykge1xuICAgICAgICB0aGlzLmF1ZGlvLnRvZ2dsZU11dGUoKTtcbiAgICAgICAgdGhpcy51cGRhdGVNdXRlQnV0dG9uKCk7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cblxuICAgICAgaWYgKHRoaXMuc2NyZWVuID09PSAndGl0bGUnKSB7XG4gICAgICAgIGlmICh0aGlzLmhpZ2hTY29yZXNPcGVuKSB7XG4gICAgICAgICAgaWYgKGtleSA9PT0gJ2VzY2FwZScgfHwga2V5ID09PSAnZW50ZXInIHx8IGtleSA9PT0gJyAnKSB7XG4gICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlDbGljaygpO1xuICAgICAgICAgICAgdGhpcy5jbG9zZUhpZ2hTY29yZXMoKTtcbiAgICAgICAgICB9XG4gICAgICAgICAgcmV0dXJuO1xuICAgICAgICB9XG4gICAgICAgIGlmIChrZXkgPT09ICdlbnRlcicgfHwga2V5ID09PSAnICcpIHtcbiAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgdGhpcy5hdWRpby51bmxvY2tBbmRTdGFydEJnbSgpO1xuICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUNsaWNrKCk7XG4gICAgICAgICAgdGhpcy5zdGFydFJ1bigpO1xuICAgICAgICB9XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cblxuICAgICAgaWYgKHRoaXMuc2NyZWVuID09PSAnZ2FtZW92ZXInKSB7XG4gICAgICAgIGlmIChrZXkgPT09ICdlbnRlcicgfHwga2V5ID09PSAnICcpIHtcbiAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgdGhpcy5hdWRpby51bmxvY2tBbmRTdGFydEJnbSgpO1xuICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUNsaWNrKCk7XG4gICAgICAgICAgdGhpcy5zdGFydFJ1bigpO1xuICAgICAgICB9XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cblxuICAgICAgaWYgKHRoaXMuc2NyZWVuID09PSAncGxheWluZycpIHtcbiAgICAgICAgaWYgKHRoaXMubGlnaHRuaW5nUGhhc2UgIT09ICdub25lJykge1xuICAgICAgICAgIGlmICh0aGlzLmxpZ2h0bmluZ1BoYXNlID09PSAnaW50cm8nICYmIChrZXkgPT09ICdlbnRlcicgfHwga2V5ID09PSAnICcpKSB7XG4gICAgICAgICAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgICAgICAgICB0aGlzLmF1ZGlvLnBsYXlDbGljaygpO1xuICAgICAgICAgICAgdGhpcy5iZWdpbkxpZ2h0bmluZ0FjdGl2ZSgpO1xuICAgICAgICAgIH0gZWxzZSBpZiAodGhpcy5saWdodG5pbmdQaGFzZSA9PT0gJ2FjdGl2ZScpIHtcbiAgICAgICAgICAgIGlmIChrZXkgPT09ICcxJyB8fCBrZXkgPT09ICcyJyB8fCBrZXkgPT09ICczJyB8fCBrZXkgPT09ICc0Jykge1xuICAgICAgICAgICAgICB0aGlzLnN1Ym1pdExpZ2h0bmluZ0Fuc3dlcihOdW1iZXIoa2V5KSAtIDEpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgIH0gZWxzZSBpZiAoXG4gICAgICAgICAgICAodGhpcy5saWdodG5pbmdQaGFzZSA9PT0gJ3dvbicgfHwgdGhpcy5saWdodG5pbmdQaGFzZSA9PT0gJ2xvc3QnKSAmJlxuICAgICAgICAgICAgKGtleSA9PT0gJ2VudGVyJyB8fCBrZXkgPT09ICcgJykgJiZcbiAgICAgICAgICAgIHRoaXMubGlnaHRuaW5nUGhhc2VUaW1lciA+IDAuMzVcbiAgICAgICAgICApIHtcbiAgICAgICAgICAgIGUucHJldmVudERlZmF1bHQoKTtcbiAgICAgICAgICAgIHRoaXMubGlnaHRuaW5nUGhhc2VUaW1lciA9IDAuMDE7XG4gICAgICAgICAgfVxuICAgICAgICAgIHJldHVybjtcbiAgICAgICAgfVxuXG4gICAgICAgIGlmIChrZXkgPT09ICcxJyB8fCBrZXkgPT09ICcyJyB8fCBrZXkgPT09ICczJyB8fCBrZXkgPT09ICc0Jykge1xuICAgICAgICAgIHRoaXMuc3VibWl0QW5zd2VyKE51bWJlcihrZXkpIC0gMSk7XG4gICAgICAgIH0gZWxzZSBpZiAoa2V5ID09PSAncicpIHtcbiAgICAgICAgICB0aGlzLnJlcGxheUN1cnJlbnRBdWRpbygpO1xuICAgICAgICB9IGVsc2UgaWYgKChrZXkgPT09ICdlbnRlcicgfHwga2V5ID09PSAnICcpICYmIHRoaXMuYW5zd2VyaW5nTG9ja2VkICYmIHRoaXMuZmVlZGJhY2tUaW1lciA+IDAuMjUpIHtcbiAgICAgICAgICAvLyBBbGxvdyBlYWdlciBwbGF5ZXJzIHRvIHNraXAgcmVtYWluaW5nIGZlZWRiYWNrIGRlbGF5XG4gICAgICAgICAgdGhpcy5mZWVkYmFja1RpbWVyID0gMC4wMTtcbiAgICAgICAgfVxuICAgICAgfVxuICAgIH0pO1xuXG4gICAgd2luZG93LmFkZEV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsICgpID0+IHtcbiAgICAgIHRoaXMuZngucmVzaXplKCk7XG4gICAgICB0aGlzLnVwZGF0ZURldmljZUNvcHkoKTtcbiAgICB9KTtcbiAgfVxuXG4gIHByaXZhdGUgb3BlbkhpZ2hTY29yZXMoKTogdm9pZCB7XG4gICAgdGhpcy5oaWdoU2NvcmVzT3BlbiA9IHRydWU7XG4gICAgdGhpcy5yZW5kZXJMZWFkZXJib2FyZCh0aGlzLm1lbnVMZWFkZXJib2FyZEVsLCAtMSk7XG4gICAgdGhpcy50aXRsZVZpZXdFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB0aGlzLmhpZ2hzY29yZXNWaWV3RWwuY2xhc3NMaXN0LnJlbW92ZSgnaGlkZGVuJyk7XG4gICAgdGhpcy5jaGFubmVsQmFkZ2VFbC50ZXh0Q29udGVudCA9ICdDSCA5MCBcdTIwMjIgSElHSCBTQ09SRVMnO1xuICB9XG5cbiAgcHJpdmF0ZSBjbG9zZUhpZ2hTY29yZXMoKTogdm9pZCB7XG4gICAgdGhpcy5oaWdoU2NvcmVzT3BlbiA9IGZhbHNlO1xuICAgIHRoaXMuaGlnaHNjb3Jlc1ZpZXdFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB0aGlzLnRpdGxlVmlld0VsLmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicpO1xuICAgIHRoaXMuY2hhbm5lbEJhZGdlRWwudGV4dENvbnRlbnQgPSAnQ0ggOTAgXHUyMDIyIE1FTlUnO1xuICB9XG5cbiAgcHJpdmF0ZSByZW5kZXJMZWFkZXJib2FyZChjb250YWluZXI6IEhUTUxFbGVtZW50LCBoaWdobGlnaHRJbmRleDogbnVtYmVyKTogdm9pZCB7XG4gICAgY29uc3QgcmFua3MgPSBbJzFTVCcsICcyTkQnLCAnM1JEJywgJzRUSCcsICc1VEgnXTtcbiAgICBjb25zdCBoZWFkZXIgPSBgPGRpdiBjbGFzcz1cImJvYXJkLWhlYWRlclwiIHJvbGU9XCJyb3dcIj48c3BhbiBjbGFzcz1cImJvYXJkLXJhbmtcIj5SQU5LPC9zcGFuPjxzcGFuIGNsYXNzPVwiYm9hcmQtbmFtZVwiPk5BTUU8L3NwYW4+PHNwYW4gY2xhc3M9XCJib2FyZC1zY29yZVwiPlNDT1JFPC9zcGFuPjwvZGl2PmA7XG4gICAgY29uc3Qgcm93cyA9IHRoaXMucmVjb3Jkcy5sZWFkZXJib2FyZFxuICAgICAgLm1hcCgoZW50cnksIGlkeCkgPT4ge1xuICAgICAgICBjb25zdCByYW5rQ2xzID0gaWR4ID09PSAwID8gJ3JhbmstMScgOiBpZHggPT09IDEgPyAncmFuay0yJyA6IGlkeCA9PT0gMiA/ICdyYW5rLTMnIDogJyc7XG4gICAgICAgIGNvbnN0IG5ld0NscyA9IGlkeCA9PT0gaGlnaGxpZ2h0SW5kZXggPyAnaXMtbmV3JyA6ICcnO1xuICAgICAgICBjb25zdCB0YWcgPSBlbnRyeS5kb3VibGVkID8gJzxzcGFuIGNsYXNzPVwiYm9hcmQtMngtdGFnXCI+Mlg8L3NwYW4+JyA6ICcnO1xuICAgICAgICByZXR1cm4gYDxkaXYgY2xhc3M9XCJib2FyZC1yb3cgJHtyYW5rQ2xzfSAke25ld0Nsc31cIiByb2xlPVwicm93XCI+PHNwYW4gY2xhc3M9XCJib2FyZC1yYW5rXCI+JHtyYW5rc1tpZHhdID8/IGAke2lkeCArIDF9VEhgfTwvc3Bhbj48c3BhbiBjbGFzcz1cImJvYXJkLW5hbWVcIj4ke2VudHJ5LmluaXRpYWxzfSR7dGFnfTwvc3Bhbj48c3BhbiBjbGFzcz1cImJvYXJkLXNjb3JlXCI+JHtTdHJpbmcoZW50cnkuc2NvcmUpLnBhZFN0YXJ0KDUsICcwJyl9PC9zcGFuPjwvZGl2PmA7XG4gICAgICB9KVxuICAgICAgLmpvaW4oJycpO1xuICAgIGNvbnRhaW5lci5pbm5lckhUTUwgPSBoZWFkZXIgKyByb3dzO1xuICB9XG5cbiAgcHJpdmF0ZSBjb21taXRBcmNhZGVJbml0aWFscygpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMucGVuZGluZ0xlYWRlcmJvYXJkU2F2ZSkgcmV0dXJuO1xuICAgIGNvbnN0IGluaXRpYWxzID0gc2FuaXRpemVJbml0aWFscyh0aGlzLmluaXRpYWxzSW5wdXRFbC52YWx1ZSkgfHwgJ0FBQSc7XG4gICAgdGhpcy5pbml0aWFsc0lucHV0RWwudmFsdWUgPSBpbml0aWFscztcbiAgICB0aGlzLmluaXRpYWxzSW5wdXRFbC5ibHVyKCk7XG5cbiAgICBjb25zdCB7IGJvYXJkLCByYW5rSW5kZXggfSA9IGluc2VydExlYWRlcmJvYXJkU2NvcmUoXG4gICAgICB0aGlzLnJlY29yZHMubGVhZGVyYm9hcmQsXG4gICAgICBpbml0aWFscyxcbiAgICAgIHRoaXMuc2NvcmUsXG4gICAgICB0aGlzLmxpZ2h0bmluZ0RvdWJsZWQsXG4gICAgKTtcblxuICAgIHRoaXMucmVjb3JkcyA9IHtcbiAgICAgIC4uLnRoaXMucmVjb3JkcyxcbiAgICAgIHNjaGVtYVZlcnNpb246IDIsXG4gICAgICBoaWdoU2NvcmU6IE1hdGgubWF4KHRoaXMucmVjb3Jkcy5oaWdoU2NvcmUsIGJvYXJkWzBdPy5zY29yZSA/PyAwLCB0aGlzLnNjb3JlKSxcbiAgICAgIGxlYWRlcmJvYXJkOiBib2FyZCxcbiAgICB9O1xuICAgIHRoaXMucGVuZGluZ0xlYWRlcmJvYXJkU2F2ZSA9IGZhbHNlO1xuICAgIHRoaXMubGFzdFNhdmVkUmFua0luZGV4ID0gcmFua0luZGV4O1xuXG4gICAgdm9pZCBzYXZlUmVjb3Jkcyh0aGlzLnJlY29yZHMpO1xuICAgIHRoaXMudGl0bGVIaWdoU2NvcmVFbC50ZXh0Q29udGVudCA9IFN0cmluZyh0aGlzLnJlY29yZHMuaGlnaFNjb3JlKS5wYWRTdGFydCg1LCAnMCcpO1xuICAgIHRoaXMuc3VtbWFyeUhpZ2hFbC50ZXh0Q29udGVudCA9IFN0cmluZyh0aGlzLnJlY29yZHMuaGlnaFNjb3JlKTtcbiAgICB0aGlzLmluaXRpYWxzRW50cnlCb3hFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB0aGlzLnJlbmRlckxlYWRlcmJvYXJkKHRoaXMuZ2FtZW92ZXJMZWFkZXJib2FyZEVsLCByYW5rSW5kZXgpO1xuICAgIHRoaXMucmVuZGVyTGVhZGVyYm9hcmQodGhpcy5tZW51TGVhZGVyYm9hcmRFbCwgLTEpO1xuXG4gICAgdGhpcy5hdWRpby5wbGF5TGlnaHRuaW5nSGl0KDMpO1xuICAgIHRoaXMuZngudHJpZ2dlckZsYXNoKCcjYjhmZjAwJywgMC4yKTtcbiAgfVxuXG4gIHByaXZhdGUgdXBkYXRlTXV0ZUJ1dHRvbigpOiB2b2lkIHtcbiAgICBjb25zdCBtdXRlZCA9IHRoaXMuYXVkaW8uaXNNdXRlZCgpO1xuICAgIHRoaXMubXV0ZUJ0bkVsLnRleHRDb250ZW50ID0gbXV0ZWQgPyAnU0ZYOiBPRkYnIDogJ1NGWDogT04nO1xuICAgIHRoaXMubXV0ZUJ0bkVsLmNsYXNzTGlzdC50b2dnbGUoJ211dGVkJywgbXV0ZWQpO1xuICAgIHRoaXMubXV0ZUJ0bkVsLnNldEF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJywgU3RyaW5nKG11dGVkKSk7XG4gIH1cblxuICBwcml2YXRlIHNldFNjcmVlbihuZXh0OiBTY3JlZW5TdGF0ZSk6IHZvaWQge1xuICAgIHRoaXMuc2NyZWVuID0gbmV4dDtcbiAgICB0aGlzLmhpZ2hTY29yZXNPcGVuID0gZmFsc2U7XG4gICAgY29uc3QgaW5MaWdodG5pbmcgPSBuZXh0ID09PSAncGxheWluZycgJiYgdGhpcy5saWdodG5pbmdQaGFzZSAhPT0gJ25vbmUnO1xuICAgIHRoaXMudGl0bGVWaWV3RWwuY2xhc3NMaXN0LnRvZ2dsZSgnaGlkZGVuJywgbmV4dCAhPT0gJ3RpdGxlJyk7XG4gICAgdGhpcy5oaWdoc2NvcmVzVmlld0VsLmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgIHRoaXMucGxheVZpZXdFbC5jbGFzc0xpc3QudG9nZ2xlKCdoaWRkZW4nLCBuZXh0ICE9PSAncGxheWluZycgfHwgaW5MaWdodG5pbmcpO1xuICAgIHRoaXMubGlnaHRuaW5nVmlld0VsLmNsYXNzTGlzdC50b2dnbGUoJ2hpZGRlbicsICFpbkxpZ2h0bmluZyk7XG4gICAgdGhpcy5nYW1lb3ZlclZpZXdFbC5jbGFzc0xpc3QudG9nZ2xlKCdoaWRkZW4nLCBuZXh0ICE9PSAnZ2FtZW92ZXInKTtcblxuICAgIGlmIChuZXh0ID09PSAndGl0bGUnKSB7XG4gICAgICB0aGlzLmNoYW5uZWxCYWRnZUVsLnRleHRDb250ZW50ID0gJ0NIIDkwIFx1MjAyMiBNRU5VJztcbiAgICAgIHRoaXMuc2V0SG9zdE1vb2QoJ2Nvb2wnKTtcbiAgICB9IGVsc2UgaWYgKG5leHQgPT09ICdnYW1lb3ZlcicpIHtcbiAgICAgIHRoaXMuY2hhbm5lbEJhZGdlRWwudGV4dENvbnRlbnQgPSAnQ0ggOTkgXHUyMDIyIFNJR04tT0ZGJztcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHNldEhvc3RNb29kKG1vb2Q6IEhvc3RNb29kLCBjYXB0aW9uPzogc3RyaW5nKTogdm9pZCB7XG4gICAgdGhpcy5ob3N0TW9vZCA9IG1vb2Q7XG4gICAgdGhpcy5meC5zZXRIb3N0TW9vZChtb29kKTtcblxuICAgIGNvbnN0IGFuaW1TdGF0ZTogSG9zdEFuaW1TdGF0ZSA9XG4gICAgICBtb29kID09PSAnaGFwcHknID8gJ2NlbGVicmF0ZScgOiBtb29kID09PSAnc2hvY2tlZCcgPyAnd2luY2UnIDogJ2lkbGUnO1xuICAgIHRoaXMuaG9zdEFuaW1hdG9yLnNldFN0YXRlKGFuaW1TdGF0ZSk7XG5cbiAgICBpZiAodGhpcy5ob3N0UGlwQm94RWwpIHtcbiAgICAgIHRoaXMuaG9zdFBpcEJveEVsLmNsYXNzTGlzdC50b2dnbGUoJ2lzLWNlbGVicmF0ZScsIGFuaW1TdGF0ZSA9PT0gJ2NlbGVicmF0ZScpO1xuICAgICAgdGhpcy5ob3N0UGlwQm94RWwuY2xhc3NMaXN0LnRvZ2dsZSgnaXMtd2luY2UnLCBhbmltU3RhdGUgPT09ICd3aW5jZScpO1xuICAgIH1cbiAgICBpZiAodGhpcy5ob3N0UGlwQ2FwdGlvbkVsKSB7XG4gICAgICBjb25zdCBkZWZhdWx0Q2FwdGlvbiA9XG4gICAgICAgIGFuaW1TdGF0ZSA9PT0gJ2NlbGVicmF0ZSdcbiAgICAgICAgICA/ICdSQURJQ0FMISdcbiAgICAgICAgICA6IGFuaW1TdGF0ZSA9PT0gJ3dpbmNlJ1xuICAgICAgICAgICAgPyAnT1VDSCEnXG4gICAgICAgICAgICA6ICdMSVZFIEhPU1QnO1xuICAgICAgdGhpcy5ob3N0UGlwQ2FwdGlvbkVsLnRleHRDb250ZW50ID0gY2FwdGlvbiA/PyBkZWZhdWx0Q2FwdGlvbjtcbiAgICB9XG4gIH1cblxuICBwdWJsaWMgc3RhcnRSdW4oKTogdm9pZCB7XG4gICAgdGhpcy5hdWRpby5zdG9wQWN0aXZlQ2xpcCgpO1xuICAgIHRoaXMuYXVkaW8udW5sb2NrQW5kU3RhcnRCZ20oKTtcblxuICAgIHRoaXMuZGVjayA9IGJ1aWxkUnVuRGVjaygpO1xuICAgIHRoaXMucXVlc3Rpb25JbmRleCA9IDA7XG4gICAgdGhpcy5zY29yZSA9IDA7XG4gICAgdGhpcy5zdHJlYWsgPSAwO1xuICAgIHRoaXMuYmVzdFN0cmVhayA9IDA7XG4gICAgdGhpcy5tdWx0aXBsaWVyID0gMTtcbiAgICB0aGlzLnN0cmVha0JhbmsgPSAwO1xuICAgIHRoaXMuY29ycmVjdENvdW50ID0gMDtcbiAgICB0aGlzLndyb25nQ291bnQgPSAwO1xuICAgIHRoaXMuYW5zd2VyaW5nTG9ja2VkID0gZmFsc2U7XG4gICAgdGhpcy5mZWVkYmFja1RpbWVyID0gMDtcbiAgICB0aGlzLm5ld0hpZ2hTY29yZUFjaGlldmVkID0gZmFsc2U7XG5cbiAgICAvLyBSZXNldCBMaWdodG5pbmcgUm91bmQgc3RhdGVcbiAgICB0aGlzLmxpZ2h0bmluZ1BoYXNlID0gJ25vbmUnO1xuICAgIHRoaXMubGlnaHRuaW5nRGVjayA9IFtdO1xuICAgIHRoaXMubGlnaHRuaW5nSW5kZXggPSAwO1xuICAgIHRoaXMubGlnaHRuaW5nQ29ycmVjdCA9IDA7XG4gICAgdGhpcy5saWdodG5pbmdUaW1lTGVmdCA9IExJR0hUTklOR19EVVJBVElPTl9TRUM7XG4gICAgdGhpcy5saWdodG5pbmdMYXN0VGlja1dob2xlID0gTWF0aC5jZWlsKExJR0hUTklOR19EVVJBVElPTl9TRUMpO1xuICAgIHRoaXMubGlnaHRuaW5nUGhhc2VUaW1lciA9IDA7XG4gICAgdGhpcy5saWdodG5pbmdEb3VibGVkID0gZmFsc2U7XG4gICAgdGhpcy5saWdodG5pbmdTY29yZUJlZm9yZSA9IDA7XG4gICAgdGhpcy5jbGVhckxpZ2h0bmluZ1dyb25nRmxhc2goKTtcbiAgICB0aGlzLnR2Q2FiaW5ldEVsLmNsYXNzTGlzdC5yZW1vdmUoJ2xpZ2h0bmluZy1tb2RlJyk7XG5cbiAgICB0aGlzLnNldFNjcmVlbigncGxheWluZycpO1xuICAgIHRoaXMubG9hZFF1ZXN0aW9uKDApO1xuICB9XG5cbiAgcHJpdmF0ZSBsb2FkUXVlc3Rpb24oaW5kZXg6IG51bWJlcik6IHZvaWQge1xuICAgIGNvbnN0IHEgPSB0aGlzLmRlY2tbaW5kZXhdO1xuICAgIGlmICghcSkge1xuICAgICAgdGhpcy5zdGFydExpZ2h0bmluZ0ludHJvKCk7XG4gICAgICByZXR1cm47XG4gICAgfVxuXG4gICAgdGhpcy5hdWRpby5zdG9wQWN0aXZlQ2xpcCgpO1xuICAgIHRoaXMucXVlc3Rpb25JbmRleCA9IGluZGV4O1xuICAgIHRoaXMudGltZUxpbWl0ID0gcS50aW1lTGltaXRTZWM7XG4gICAgdGhpcy50aW1lTGVmdCA9IHEudGltZUxpbWl0U2VjO1xuICAgIHRoaXMubGFzdFRpY2tXaG9sZSA9IE1hdGguY2VpbCh0aGlzLnRpbWVMZWZ0KTtcbiAgICB0aGlzLmFuc3dlcmluZ0xvY2tlZCA9IGZhbHNlO1xuICAgIHRoaXMuZmVlZGJhY2tUaW1lciA9IDA7XG4gICAgdGhpcy5zZXRIb3N0TW9vZCgnY29vbCcsIHEuYXVkaW9DbGlwID8gJ1NQSU4gVEhBVCEnIDogJ0xJVkUgSE9TVCcpO1xuXG4gICAgdGhpcy5jaGFubmVsQmFkZ2VFbC50ZXh0Q29udGVudCA9IHEuYXVkaW9DbGlwXG4gICAgICA/IGBDSCAkezkwICsgaW5kZXh9IFx1MjAyMiBBVURJTyBNSVhgXG4gICAgICA6IGBDSCAkezkwICsgaW5kZXh9IFx1MjAyMiBUUklWSUFgO1xuXG4gICAgdGhpcy5jYXRlZ29yeVBpbGxFbC50ZXh0Q29udGVudCA9IHEuY2F0ZWdvcnk7XG4gICAgdGhpcy5jYXRlZ29yeVBpbGxFbC5jbGFzc0xpc3QudG9nZ2xlKCdhdWRpby1waWxsJywgQm9vbGVhbihxLmF1ZGlvQ2xpcCkpO1xuICAgIHRoaXMucXVlc3Rpb25UZXh0RWwudGV4dENvbnRlbnQgPSBxLnByb21wdDtcblxuICAgIGNvbnN0IGlzQXVkaW8gPSBCb29sZWFuKHEuYXVkaW9DbGlwKTtcbiAgICB0aGlzLmF1ZGlvQ2hhbGxlbmdlQm94RWwuY2xhc3NMaXN0LnRvZ2dsZSgnaGlkZGVuJywgIWlzQXVkaW8pO1xuICAgIGlmIChpc0F1ZGlvICYmIHEuYXVkaW9DbGlwKSB7XG4gICAgICB0aGlzLmF1ZGlvU3RhdHVzRWwudGV4dENvbnRlbnQgPSAnTk9XIFBMQVlJTkcgOTBzIFNZTlRIIENMSVAuLi4nO1xuICAgICAgdGhpcy5hdWRpby5wbGF5QXVkaW9DaGFsbGVuZ2UocS5hdWRpb0NsaXApO1xuICAgIH1cblxuICAgIHRoaXMucmVzZXRPcHRpb25CdXR0b25zKHRoaXMub3B0aW9uQnV0dG9ucywgcS5vcHRpb25zKTtcblxuICAgIHRoaXMuZmVlZGJhY2tCYW5uZXJFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB0aGlzLmZlZWRiYWNrQmFubmVyRWwuY2xhc3NMaXN0LnJlbW92ZSgnaXMtY29ycmVjdCcsICdpcy13cm9uZycpO1xuICAgIHRoaXMudXBkYXRlSHVkKCk7XG4gIH1cblxuICBwcml2YXRlIHJlc2V0T3B0aW9uQnV0dG9ucyhidXR0b25zOiBIVE1MQnV0dG9uRWxlbWVudFtdLCBsYWJlbHM6IHJlYWRvbmx5IHN0cmluZ1tdKTogdm9pZCB7XG4gICAgY29uc3Qga2V5cyA9IFsnMScsICcyJywgJzMnLCAnNCddO1xuICAgIGlmIChkb2N1bWVudC5hY3RpdmVFbGVtZW50IGluc3RhbmNlb2YgSFRNTEVsZW1lbnQpIHtcbiAgICAgIGRvY3VtZW50LmFjdGl2ZUVsZW1lbnQuYmx1cigpO1xuICAgIH1cbiAgICBidXR0b25zLmZvckVhY2goKGJ0biwgaSkgPT4ge1xuICAgICAgYnRuLmRpc2FibGVkID0gZmFsc2U7XG4gICAgICBidG4uYmx1cigpO1xuICAgICAgYnRuLmNsYXNzTGlzdC5yZW1vdmUoJ2NvcnJlY3QnLCAnd3JvbmcnLCAnZGltbWVkJywgJ3NlbGVjdGVkJywgJ2FjdGl2ZScpO1xuICAgICAgYnRuLmNsYXNzTGlzdC5hZGQoJ3N1cHByZXNzLWhvdmVyJyk7XG4gICAgICBidG4ucmVtb3ZlQXR0cmlidXRlKCdzdHlsZScpO1xuICAgICAgYnRuLnJlbW92ZUF0dHJpYnV0ZSgnYXJpYS1wcmVzc2VkJyk7XG4gICAgICBjb25zdCBrZXlTcGFuID0gYnRuLnF1ZXJ5U2VsZWN0b3IoJy5vcHQta2V5Jyk7XG4gICAgICBjb25zdCBsYWJlbFNwYW4gPSBidG4ucXVlcnlTZWxlY3RvcignLm9wdC1sYWJlbCcpO1xuICAgICAgaWYgKGtleVNwYW4pIGtleVNwYW4udGV4dENvbnRlbnQgPSBrZXlzW2ldO1xuICAgICAgaWYgKGxhYmVsU3BhbikgbGFiZWxTcGFuLnRleHRDb250ZW50ID0gbGFiZWxzW2ldO1xuICAgICAgLy8gRm9yY2Ugc3luY2hyb25vdXMgc3R5bGUgZmx1c2ggd2hpbGUgdHJhbnNpdGlvbiBpcyBkaXNhYmxlZCBzbyBwcmV2aW91cyBoaWdobGlnaHQgbmV2ZXIgbGluZ2Vyc1xuICAgICAgdm9pZCBidG4ub2Zmc2V0V2lkdGg7XG4gICAgfSk7XG4gIH1cblxuICBwdWJsaWMgcmVwbGF5Q3VycmVudEF1ZGlvKCk6IHZvaWQge1xuICAgIGlmICh0aGlzLnNjcmVlbiAhPT0gJ3BsYXlpbmcnIHx8IHRoaXMubGlnaHRuaW5nUGhhc2UgIT09ICdub25lJykgcmV0dXJuO1xuICAgIGNvbnN0IHEgPSB0aGlzLmRlY2tbdGhpcy5xdWVzdGlvbkluZGV4XTtcbiAgICBpZiAoIXE/LmF1ZGlvQ2xpcCkgcmV0dXJuO1xuICAgIHRoaXMuYXVkaW8udW5sb2NrQW5kU3RhcnRCZ20oKTtcbiAgICB0aGlzLmF1ZGlvU3RhdHVzRWwudGV4dENvbnRlbnQgPSAnUkVQTEFZSU5HIDkwcyBTWU5USCBDTElQLi4uJztcbiAgICB0aGlzLmF1ZGlvLnBsYXlBdWRpb0NoYWxsZW5nZShxLmF1ZGlvQ2xpcCk7XG4gIH1cblxuICBwdWJsaWMgc3VibWl0QW5zd2VyKG9wdGlvbkluZGV4OiBudW1iZXIpOiB2b2lkIHtcbiAgICBpZiAodGhpcy5zY3JlZW4gIT09ICdwbGF5aW5nJyB8fCB0aGlzLmxpZ2h0bmluZ1BoYXNlICE9PSAnbm9uZScgfHwgdGhpcy5hbnN3ZXJpbmdMb2NrZWQpIHJldHVybjtcbiAgICBpZiAob3B0aW9uSW5kZXggPCAwIHx8IG9wdGlvbkluZGV4ID4gMykgcmV0dXJuO1xuXG4gICAgY29uc3QgcSA9IHRoaXMuZGVja1t0aGlzLnF1ZXN0aW9uSW5kZXhdO1xuICAgIGlmICghcSkgcmV0dXJuO1xuXG4gICAgaWYgKGRvY3VtZW50LmFjdGl2ZUVsZW1lbnQgaW5zdGFuY2VvZiBIVE1MRWxlbWVudCkge1xuICAgICAgZG9jdW1lbnQuYWN0aXZlRWxlbWVudC5ibHVyKCk7XG4gICAgfVxuICAgIHRoaXMuYXVkaW8udW5sb2NrQW5kU3RhcnRCZ20oKTtcbiAgICB0aGlzLmF1ZGlvLnN0b3BBY3RpdmVDbGlwKCk7XG4gICAgdGhpcy5hbnN3ZXJpbmdMb2NrZWQgPSB0cnVlO1xuICAgIHRoaXMuZmVlZGJhY2tUaW1lciA9IEZFRURCQUNLX0RFTEFZX1NFQztcblxuICAgIGNvbnN0IGlzQ29ycmVjdCA9IG9wdGlvbkluZGV4ID09PSBxLmNvcnJlY3RJbmRleDtcblxuICAgIHRoaXMub3B0aW9uQnV0dG9ucy5mb3JFYWNoKChidG4sIGlkeCkgPT4ge1xuICAgICAgYnRuLmRpc2FibGVkID0gdHJ1ZTtcbiAgICAgIGJ0bi5ibHVyKCk7XG4gICAgICBidG4uY2xhc3NMaXN0LnJlbW92ZSgnc3VwcHJlc3MtaG92ZXInKTtcbiAgICAgIGlmIChpZHggPT09IHEuY29ycmVjdEluZGV4KSB7XG4gICAgICAgIGJ0bi5jbGFzc0xpc3QuYWRkKCdjb3JyZWN0Jyk7XG4gICAgICB9IGVsc2UgaWYgKGlkeCA9PT0gb3B0aW9uSW5kZXggJiYgIWlzQ29ycmVjdCkge1xuICAgICAgICBidG4uY2xhc3NMaXN0LmFkZCgnd3JvbmcnKTtcbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIGJ0bi5jbGFzc0xpc3QuYWRkKCdkaW1tZWQnKTtcbiAgICAgIH1cbiAgICB9KTtcblxuICAgIGlmIChpc0NvcnJlY3QpIHtcbiAgICAgIHRoaXMuY29ycmVjdENvdW50ICs9IDE7XG4gICAgICB0aGlzLnN0cmVhayArPSAxO1xuICAgICAgaWYgKHRoaXMuc3RyZWFrID4gdGhpcy5iZXN0U3RyZWFrKSB0aGlzLmJlc3RTdHJlYWsgPSB0aGlzLnN0cmVhaztcblxuICAgICAgLy8gSW5jcmVhc2UgbXVsdGlwbGllciBldmVyeSAyIHN0cmVhayBoaXRzOiAxeCAtPiAyeCAtPiAzeCAtPiA0eFxuICAgICAgdGhpcy5tdWx0aXBsaWVyID0gTWF0aC5taW4oTUFYX01VTFRJUExJRVIsIDEgKyBNYXRoLmZsb29yKHRoaXMuc3RyZWFrIC8gMikpO1xuXG4gICAgICBjb25zdCBzcGVlZFJhdGlvID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMSwgdGhpcy50aW1lTGVmdCAvIHRoaXMudGltZUxpbWl0KSk7XG4gICAgICBjb25zdCBiYXNlUHRzID0gMTAwICsgTWF0aC5yb3VuZChzcGVlZFJhdGlvICogMTAwKTtcbiAgICAgIGNvbnN0IGVhcm5lZCA9IGJhc2VQdHMgKiB0aGlzLm11bHRpcGxpZXI7XG4gICAgICBjb25zdCBib251c1BhcnQgPSBlYXJuZWQgLSBiYXNlUHRzO1xuXG4gICAgICB0aGlzLnNjb3JlICs9IGVhcm5lZDtcbiAgICAgIHRoaXMuc3RyZWFrQmFuayArPSBNYXRoLm1heCg1MCwgYm9udXNQYXJ0KTtcblxuICAgICAgdGhpcy5zZXRIb3N0TW9vZCgnaGFwcHknLCB0aGlzLm11bHRpcGxpZXIgPj0gMyA/ICdPTiBGSVJFIScgOiAnUkFESUNBTCEnKTtcbiAgICAgIHRoaXMuYXVkaW8ucGxheUNvcnJlY3QodGhpcy5tdWx0aXBsaWVyKTtcbiAgICAgIHRoaXMuZngudHJpZ2dlckNvbmZldHRpKDAuODUgKyB0aGlzLm11bHRpcGxpZXIgKiAwLjI1KTtcbiAgICAgIG5hdmlnYXRvci52aWJyYXRlPy4oMTgpO1xuXG4gICAgICB0aGlzLnNob3dGZWVkYmFjayhcbiAgICAgICAgdHJ1ZSxcbiAgICAgICAgYFRPVEFMTFkgUkFEISArJHtlYXJuZWR9IFBUUyAoJHt0aGlzLm11bHRpcGxpZXJ9WClgLFxuICAgICAgICBxLmZhY3QsXG4gICAgICApO1xuICAgIH0gZWxzZSB7XG4gICAgICB0aGlzLmhhbmRsZU1pc3MocSwgJ1NUQVRJQyEgV1JPTkcgQ0hBTk5FTCcsICdPVUNIIScpO1xuICAgIH1cblxuICAgIHRoaXMudXBkYXRlSHVkKCk7XG4gIH1cblxuICBwcml2YXRlIGhhbmRsZVRpbWVvdXQoKTogdm9pZCB7XG4gICAgaWYgKHRoaXMuYW5zd2VyaW5nTG9ja2VkKSByZXR1cm47XG4gICAgY29uc3QgcSA9IHRoaXMuZGVja1t0aGlzLnF1ZXN0aW9uSW5kZXhdO1xuICAgIGlmICghcSkgcmV0dXJuO1xuXG4gICAgdGhpcy5hdWRpby5zdG9wQWN0aXZlQ2xpcCgpO1xuICAgIHRoaXMuYW5zd2VyaW5nTG9ja2VkID0gdHJ1ZTtcbiAgICB0aGlzLmZlZWRiYWNrVGltZXIgPSBGRUVEQkFDS19ERUxBWV9TRUM7XG5cbiAgICB0aGlzLm9wdGlvbkJ1dHRvbnMuZm9yRWFjaCgoYnRuLCBpZHgpID0+IHtcbiAgICAgIGJ0bi5kaXNhYmxlZCA9IHRydWU7XG4gICAgICBidG4uY2xhc3NMaXN0LnJlbW92ZSgnc3VwcHJlc3MtaG92ZXInKTtcbiAgICAgIGlmIChpZHggPT09IHEuY29ycmVjdEluZGV4KSB7XG4gICAgICAgIGJ0bi5jbGFzc0xpc3QuYWRkKCdjb3JyZWN0Jyk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBidG4uY2xhc3NMaXN0LmFkZCgnZGltbWVkJyk7XG4gICAgICB9XG4gICAgfSk7XG5cbiAgICB0aGlzLmhhbmRsZU1pc3MocSwgXCJUSU1FJ1MgVVAhIFNJR05BTCBMT1NUXCIsICdUSU1FIFVQIScpO1xuICAgIHRoaXMudXBkYXRlSHVkKCk7XG4gIH1cblxuICBwcml2YXRlIGhhbmRsZU1pc3MocTogVHJpdmlhUXVlc3Rpb24sIGhlYWRsaW5lOiBzdHJpbmcsIGhvc3RDYXB0aW9uID0gJ09VQ0ghJyk6IHZvaWQge1xuICAgIHRoaXMud3JvbmdDb3VudCArPSAxO1xuICAgIC8vIERyYWluIGFjY3VtdWxhdGVkIHN0cmVhayBwb2ludHMgKHVwIHRvIDQ1JSBvZiBzdHJlYWsgYmFuaywgY2FwcGVkIGJ5IGN1cnJlbnQgc2NvcmUpXG4gICAgY29uc3QgZHJhaW4gPSB0aGlzLnN0cmVha0JhbmsgPiAwID8gTWF0aC5taW4odGhpcy5zY29yZSwgTWF0aC5tYXgoNTAsIE1hdGgucm91bmQodGhpcy5zdHJlYWtCYW5rICogMC40NSkpKSA6IDA7XG4gICAgdGhpcy5zY29yZSA9IE1hdGgubWF4KDAsIHRoaXMuc2NvcmUgLSBkcmFpbik7XG4gICAgdGhpcy5zdHJlYWsgPSAwO1xuICAgIHRoaXMubXVsdGlwbGllciA9IDE7XG4gICAgdGhpcy5zdHJlYWtCYW5rID0gMDtcblxuICAgIHRoaXMuc2V0SG9zdE1vb2QoJ3Nob2NrZWQnLCBob3N0Q2FwdGlvbik7XG4gICAgdGhpcy5hdWRpby5wbGF5V3JvbmcoKTtcbiAgICB0aGlzLmZ4LnRyaWdnZXJHbGl0Y2goKTtcbiAgICB0aGlzLnRyaWdnZXJDYWJpbmV0U2hha2UoKTtcbiAgICBuYXZpZ2F0b3IudmlicmF0ZT8uKFszMCwgMjUsIDMwXSk7XG5cbiAgICBjb25zdCBkcmFpbk1zZyA9IGRyYWluID4gMCA/IGAgXHUyMDIyIC0ke2RyYWlufSBTVFJFQUsgRFJBSU4hYCA6ICcgXHUyMDIyIE1VTFRJUExJRVIgUkVTRVQgVE8gMVgnO1xuICAgIHRoaXMuc2hvd0ZlZWRiYWNrKGZhbHNlLCBgJHtoZWFkbGluZX0ke2RyYWluTXNnfWAsIGBBbnN3ZXI6ICR7cS5vcHRpb25zW3EuY29ycmVjdEluZGV4XX0gXHUyMDE0ICR7cS5mYWN0fWApO1xuICB9XG5cbiAgLy8gPT09PT09PT09PT09PT09PT09PT0gTElHSFROSU5HIFJPVU5EID09PT09PT09PT09PT09PT09PT09XG5cbiAgcHJpdmF0ZSBzdGFydExpZ2h0bmluZ0ludHJvKCk6IHZvaWQge1xuICAgIHRoaXMuYXVkaW8uc3RvcEFjdGl2ZUNsaXAoKTtcbiAgICB0aGlzLmxpZ2h0bmluZ1BoYXNlID0gJ2ludHJvJztcbiAgICB0aGlzLmxpZ2h0bmluZ0RlY2sgPSBidWlsZExpZ2h0bmluZ0RlY2soKTtcbiAgICB0aGlzLmxpZ2h0bmluZ0luZGV4ID0gMDtcbiAgICB0aGlzLmxpZ2h0bmluZ0NvcnJlY3QgPSAwO1xuICAgIHRoaXMubGlnaHRuaW5nVGltZUxlZnQgPSBMSUdIVE5JTkdfRFVSQVRJT05fU0VDO1xuICAgIHRoaXMubGlnaHRuaW5nTGFzdFRpY2tXaG9sZSA9IE1hdGguY2VpbChMSUdIVE5JTkdfRFVSQVRJT05fU0VDKTtcbiAgICB0aGlzLmxpZ2h0bmluZ1BoYXNlVGltZXIgPSBMSUdIVE5JTkdfSU5UUk9fU0VDO1xuICAgIHRoaXMubGlnaHRuaW5nRG91YmxlZCA9IGZhbHNlO1xuICAgIHRoaXMubGlnaHRuaW5nU2NvcmVCZWZvcmUgPSB0aGlzLnNjb3JlO1xuICAgIHRoaXMuY2xlYXJMaWdodG5pbmdXcm9uZ0ZsYXNoKCk7XG5cbiAgICB0aGlzLnBsYXlWaWV3RWwuY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gICAgdGhpcy5saWdodG5pbmdWaWV3RWwuY2xhc3NMaXN0LnJlbW92ZSgnaGlkZGVuJyk7XG4gICAgdGhpcy50dkNhYmluZXRFbC5jbGFzc0xpc3QuYWRkKCdsaWdodG5pbmctbW9kZScpO1xuICAgIHRoaXMuY2hhbm5lbEJhZGdlRWwudGV4dENvbnRlbnQgPSAnQ0ggMlggXHUyMDIyIExJR0hUTklORyBST1VORCEnO1xuXG4gICAgdGhpcy5sdEludHJvUGFuZWxFbC5jbGFzc0xpc3QucmVtb3ZlKCdoaWRkZW4nKTtcbiAgICB0aGlzLmx0QWN0aXZlUGFuZWxFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB0aGlzLmx0UmVzdWx0UGFuZWxFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB0aGlzLmx0UmVzdWx0UGFuZWxFbC5jbGFzc0xpc3QucmVtb3ZlKCdpcy13b24nLCAnaXMtbG9zdCcpO1xuXG4gICAgdGhpcy5sdEludHJvUHJldmlld0VsLnRleHRDb250ZW50ID0gYCR7dGhpcy5zY29yZX0gXHUyMTkyICR7dGhpcy5zY29yZSAqIDJ9ICgyWClgO1xuICAgIHRoaXMudXBkYXRlTGlnaHRuaW5nSHVkKCk7XG5cbiAgICB0aGlzLnNldEhvc3RNb29kKCdoYXBweScpO1xuICAgIHRoaXMuYXVkaW8ucGxheUxpZ2h0bmluZ1N0YXJ0KCk7XG4gICAgdGhpcy5meC50cmlnZ2VyRmxhc2goJyNmZmU2MDAnLCAwLjI0KTtcbiAgfVxuXG4gIHByaXZhdGUgYmVnaW5MaWdodG5pbmdBY3RpdmUoKTogdm9pZCB7XG4gICAgaWYgKHRoaXMubGlnaHRuaW5nUGhhc2UgIT09ICdpbnRybycpIHJldHVybjtcbiAgICB0aGlzLmxpZ2h0bmluZ1BoYXNlID0gJ2FjdGl2ZSc7XG4gICAgdGhpcy5saWdodG5pbmdUaW1lTGVmdCA9IExJR0hUTklOR19EVVJBVElPTl9TRUM7XG4gICAgdGhpcy5saWdodG5pbmdMYXN0VGlja1dob2xlID0gTWF0aC5jZWlsKExJR0hUTklOR19EVVJBVElPTl9TRUMpO1xuXG4gICAgdGhpcy5sdEludHJvUGFuZWxFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICB0aGlzLmx0QWN0aXZlUGFuZWxFbC5jbGFzc0xpc3QucmVtb3ZlKCdoaWRkZW4nKTtcbiAgICB0aGlzLmx0UmVzdWx0UGFuZWxFbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcblxuICAgIHRoaXMubG9hZExpZ2h0bmluZ1F1ZXN0aW9uKCk7XG4gICAgdGhpcy51cGRhdGVMaWdodG5pbmdIdWQoKTtcbiAgfVxuXG4gIHByaXZhdGUgbG9hZExpZ2h0bmluZ1F1ZXN0aW9uKCk6IHZvaWQge1xuICAgIGlmICh0aGlzLmxpZ2h0bmluZ0RlY2subGVuZ3RoID09PSAwKSByZXR1cm47XG4gICAgY29uc3QgcSA9IHRoaXMubGlnaHRuaW5nRGVja1t0aGlzLmxpZ2h0bmluZ0luZGV4ICUgdGhpcy5saWdodG5pbmdEZWNrLmxlbmd0aF07XG4gICAgdGhpcy5sdFF1ZXN0aW9uVGV4dEVsLnRleHRDb250ZW50ID0gcS5wcm9tcHQ7XG4gICAgdGhpcy5yZXNldE9wdGlvbkJ1dHRvbnModGhpcy5sdE9wdGlvbkJ1dHRvbnMsIHEub3B0aW9ucyk7XG4gIH1cblxuICBwdWJsaWMgc3VibWl0TGlnaHRuaW5nQW5zd2VyKG9wdGlvbkluZGV4OiBudW1iZXIpOiB2b2lkIHtcbiAgICBpZiAodGhpcy5zY3JlZW4gIT09ICdwbGF5aW5nJyB8fCB0aGlzLmxpZ2h0bmluZ1BoYXNlICE9PSAnYWN0aXZlJykgcmV0dXJuO1xuICAgIGlmIChvcHRpb25JbmRleCA8IDAgfHwgb3B0aW9uSW5kZXggPiAzKSByZXR1cm47XG4gICAgaWYgKHRoaXMubGlnaHRuaW5nRGVjay5sZW5ndGggPT09IDApIHJldHVybjtcblxuICAgIGlmIChkb2N1bWVudC5hY3RpdmVFbGVtZW50IGluc3RhbmNlb2YgSFRNTEVsZW1lbnQpIHtcbiAgICAgIGRvY3VtZW50LmFjdGl2ZUVsZW1lbnQuYmx1cigpO1xuICAgIH1cbiAgICB0aGlzLmF1ZGlvLnVubG9ja0FuZFN0YXJ0QmdtKCk7XG4gICAgY29uc3QgcSA9IHRoaXMubGlnaHRuaW5nRGVja1t0aGlzLmxpZ2h0bmluZ0luZGV4ICUgdGhpcy5saWdodG5pbmdEZWNrLmxlbmd0aF07XG5cbiAgICBpZiAob3B0aW9uSW5kZXggPT09IHEuY29ycmVjdEluZGV4KSB7XG4gICAgICB0aGlzLmxpZ2h0bmluZ0NvcnJlY3QgKz0gMTtcbiAgICAgIHRoaXMuY2xlYXJMaWdodG5pbmdXcm9uZ0ZsYXNoKCk7XG4gICAgICB0aGlzLmF1ZGlvLnBsYXlMaWdodG5pbmdIaXQodGhpcy5saWdodG5pbmdDb3JyZWN0KTtcbiAgICAgIHRoaXMuZngudHJpZ2dlckZsYXNoKCcjYjhmZjAwJywgMC4xOCk7XG4gICAgICBuYXZpZ2F0b3IudmlicmF0ZT8uKDE1KTtcblxuICAgICAgaWYgKHRoaXMubGlnaHRuaW5nQ29ycmVjdCA+PSBMSUdIVE5JTkdfVEFSR0VUX0NPUlJFQ1QpIHtcbiAgICAgICAgdGhpcy50cmlnZ2VyTGlnaHRuaW5nV2luKCk7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cblxuICAgICAgdGhpcy5saWdodG5pbmdJbmRleCArPSAxO1xuICAgICAgdGhpcy5sb2FkTGlnaHRuaW5nUXVlc3Rpb24oKTtcbiAgICAgIHRoaXMudXBkYXRlTGlnaHRuaW5nSHVkKCk7XG4gICAgfSBlbHNlIHtcbiAgICAgIC8vIEZsYXNoIHJlZCBicmllZmx5IGFuZCBhZHZhbmNlIGltbWVkaWF0ZWx5IHdpdGhvdXQgZW5kaW5nIHRoZSByb3VuZFxuICAgICAgdGhpcy5hdWRpby5wbGF5TGlnaHRuaW5nTWlzcygpO1xuICAgICAgdGhpcy5saWdodG5pbmdXcm9uZ0ZsYXNoVGltZXIgPSBMSUdIVE5JTkdfV1JPTkdfRkxBU0hfU0VDO1xuICAgICAgdGhpcy5jcnRTY3JlZW5FbC5jbGFzc0xpc3QuYWRkKCdsdC13cm9uZy1mbGFzaCcpO1xuICAgICAgdGhpcy5sdFF1ZXN0aW9uQ2FyZEVsLmNsYXNzTGlzdC5hZGQoJ2lzLXdyb25nLWZsYXNoJyk7XG4gICAgICB0aGlzLmZ4LnRyaWdnZXJGbGFzaCgnI2ZmMmE4NScsIDAuMjIpO1xuICAgICAgdGhpcy50cmlnZ2VyQ2FiaW5ldFNoYWtlKCk7XG4gICAgICBuYXZpZ2F0b3IudmlicmF0ZT8uKDM1KTtcblxuICAgICAgdGhpcy5saWdodG5pbmdJbmRleCArPSAxO1xuICAgICAgdGhpcy5sb2FkTGlnaHRuaW5nUXVlc3Rpb24oKTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHRyaWdnZXJMaWdodG5pbmdXaW4oKTogdm9pZCB7XG4gICAgdGhpcy5saWdodG5pbmdQaGFzZSA9ICd3b24nO1xuICAgIHRoaXMubGlnaHRuaW5nRG91YmxlZCA9IHRydWU7XG4gICAgdGhpcy5zY29yZSA9IHRoaXMuc2NvcmUgKiAyO1xuICAgIHRoaXMubGlnaHRuaW5nUGhhc2VUaW1lciA9IExJR0hUTklOR19XSU5fREVMQVlfU0VDO1xuICAgIHRoaXMuY2xlYXJMaWdodG5pbmdXcm9uZ0ZsYXNoKCk7XG4gICAgdGhpcy51cGRhdGVMaWdodG5pbmdIdWQoKTtcblxuICAgIHRoaXMubHRBY3RpdmVQYW5lbEVsLmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgIHRoaXMubHRSZXN1bHRQYW5lbEVsLmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicsICdpcy1sb3N0Jyk7XG4gICAgdGhpcy5sdFJlc3VsdFBhbmVsRWwuY2xhc3NMaXN0LmFkZCgnaXMtd29uJyk7XG5cbiAgICB0aGlzLmx0UmVzdWx0S2lja2VyRWwudGV4dENvbnRlbnQgPSAnXHUyNjA1IDMvMyBJTiBUSU1FIFx1MjAyMiBCT05VUyBXT04hIFx1MjYwNSc7XG4gICAgdGhpcy5sdFJlc3VsdFRpdGxlRWwudGV4dENvbnRlbnQgPSAnMlggU0NPUkUgRE9VQkxFRCEnO1xuICAgIHRoaXMubHRSZXN1bHRTdWJFbC50ZXh0Q29udGVudCA9ICdFbGVjdHJpYyA5MHMgcmVmbGV4ZXMhIFlvdXIgdG90YWwgc2NvcmUganVzdCBkb3VibGVkISc7XG4gICAgdGhpcy5sdFJlc3VsdFNjb3JlRWwudGV4dENvbnRlbnQgPSBgJHt0aGlzLmxpZ2h0bmluZ1Njb3JlQmVmb3JlfSBcdTIxOTIgJHt0aGlzLnNjb3JlfWA7XG5cbiAgICB0aGlzLnNldEhvc3RNb29kKCdoYXBweScpO1xuICAgIHRoaXMuYXVkaW8ucGxheUxpZ2h0bmluZ1dpbigpO1xuICAgIHRoaXMuZngudHJpZ2dlckNvbmZldHRpKDIuMSk7XG4gICAgdGhpcy5meC50cmlnZ2VyRmxhc2goJyNmZmU2MDAnLCAwLjI4KTtcbiAgICBuYXZpZ2F0b3IudmlicmF0ZT8uKFsyNSwgMzAsIDUwXSk7XG4gIH1cblxuICBwcml2YXRlIHRyaWdnZXJMaWdodG5pbmdUaW1lb3V0KCk6IHZvaWQge1xuICAgIHRoaXMubGlnaHRuaW5nUGhhc2UgPSAnbG9zdCc7XG4gICAgdGhpcy5saWdodG5pbmdQaGFzZVRpbWVyID0gTElHSFROSU5HX0xPU1NfREVMQVlfU0VDO1xuICAgIHRoaXMuY2xlYXJMaWdodG5pbmdXcm9uZ0ZsYXNoKCk7XG4gICAgdGhpcy51cGRhdGVMaWdodG5pbmdIdWQoKTtcblxuICAgIHRoaXMubHRBY3RpdmVQYW5lbEVsLmNsYXNzTGlzdC5hZGQoJ2hpZGRlbicpO1xuICAgIHRoaXMubHRSZXN1bHRQYW5lbEVsLmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicsICdpcy13b24nKTtcbiAgICB0aGlzLmx0UmVzdWx0UGFuZWxFbC5jbGFzc0xpc3QuYWRkKCdpcy1sb3N0Jyk7XG5cbiAgICB0aGlzLmx0UmVzdWx0S2lja2VyRWwudGV4dENvbnRlbnQgPSAnXHUyNjA1IDEwLjAgU0VDT05EUyBFWFBJUkVEIFx1MjYwNSc7XG4gICAgdGhpcy5sdFJlc3VsdFRpdGxlRWwudGV4dENvbnRlbnQgPSBcIlRJTUUnUyBVUCFcIjtcbiAgICB0aGlzLmx0UmVzdWx0U3ViRWwudGV4dENvbnRlbnQgPSBgWW91IGhpdCAke3RoaXMubGlnaHRuaW5nQ29ycmVjdH0vJHtMSUdIVE5JTkdfVEFSR0VUX0NPUlJFQ1R9IFx1MjAxNCBrZWVwaW5nIHlvdXIgZXhpc3Rpbmcgc2NvcmUhYDtcbiAgICB0aGlzLmx0UmVzdWx0U2NvcmVFbC50ZXh0Q29udGVudCA9IGBTQ09SRSBLRVBUOiAke3RoaXMuc2NvcmV9YDtcblxuICAgIHRoaXMuc2V0SG9zdE1vb2QoJ3Nob2NrZWQnKTtcbiAgICB0aGlzLmF1ZGlvLnBsYXlMaWdodG5pbmdUaW1lb3V0KCk7XG4gICAgdGhpcy5meC50cmlnZ2VyR2xpdGNoKCk7XG4gICAgdGhpcy50cmlnZ2VyQ2FiaW5ldFNoYWtlKCk7XG4gICAgbmF2aWdhdG9yLnZpYnJhdGU/LihbMzAsIDI1LCAzMF0pO1xuICB9XG5cbiAgcHJpdmF0ZSBjbGVhckxpZ2h0bmluZ1dyb25nRmxhc2goKTogdm9pZCB7XG4gICAgdGhpcy5saWdodG5pbmdXcm9uZ0ZsYXNoVGltZXIgPSAwO1xuICAgIHRoaXMuY3J0U2NyZWVuRWwuY2xhc3NMaXN0LnJlbW92ZSgnbHQtd3JvbmctZmxhc2gnKTtcbiAgICB0aGlzLmx0UXVlc3Rpb25DYXJkRWwuY2xhc3NMaXN0LnJlbW92ZSgnaXMtd3JvbmctZmxhc2gnKTtcbiAgfVxuXG4gIHByaXZhdGUgdXBkYXRlTGlnaHRuaW5nSHVkKCk6IHZvaWQge1xuICAgIHRoaXMubHRQaXBzLmZvckVhY2goKHBpcCwgaWR4KSA9PiB7XG4gICAgICBwaXAuY2xhc3NMaXN0LnRvZ2dsZSgnbGl0JywgaWR4IDwgdGhpcy5saWdodG5pbmdDb3JyZWN0KTtcbiAgICB9KTtcblxuICAgIGlmICh0aGlzLmxpZ2h0bmluZ0RvdWJsZWQpIHtcbiAgICAgIHRoaXMubHRQcm9ncmVzc0xhYmVsRWwudGV4dENvbnRlbnQgPSAnRE9VQkxFRCEnO1xuICAgICAgdGhpcy5sdFByb2dyZXNzTGFiZWxFbC5jbGFzc0xpc3QuYWRkKCdkb3VibGVkJyk7XG4gICAgfSBlbHNlIHtcbiAgICAgIHRoaXMubHRQcm9ncmVzc0xhYmVsRWwudGV4dENvbnRlbnQgPSBgJHt0aGlzLmxpZ2h0bmluZ0NvcnJlY3R9LyR7TElHSFROSU5HX1RBUkdFVF9DT1JSRUNUfSBUTyAyWCBTQ09SRWA7XG4gICAgICB0aGlzLmx0UHJvZ3Jlc3NMYWJlbEVsLmNsYXNzTGlzdC5yZW1vdmUoJ2RvdWJsZWQnKTtcbiAgICB9XG5cbiAgICB0aGlzLmx0U2NvcmVDaGlwRWwudGV4dENvbnRlbnQgPSBgU0NPUkU6ICR7U3RyaW5nKHRoaXMuc2NvcmUpLnBhZFN0YXJ0KDUsICcwJyl9YDtcblxuICAgIGNvbnN0IHBjdCA9IE1hdGgubWF4KDAsIE1hdGgubWluKDEwMCwgKHRoaXMubGlnaHRuaW5nVGltZUxlZnQgLyBMSUdIVE5JTkdfRFVSQVRJT05fU0VDKSAqIDEwMCkpO1xuICAgIHRoaXMubHRUaW1lckZpbGxFbC5zdHlsZS53aWR0aCA9IGAke3BjdH0lYDtcbiAgICB0aGlzLmx0VGltZXJUZXh0RWwudGV4dENvbnRlbnQgPSBgJHt0aGlzLmxpZ2h0bmluZ1RpbWVMZWZ0LnRvRml4ZWQoMSl9c2A7XG5cbiAgICBjb25zdCB1cmdlbnQgPSB0aGlzLmxpZ2h0bmluZ1BoYXNlID09PSAnYWN0aXZlJyAmJiB0aGlzLmxpZ2h0bmluZ1RpbWVMZWZ0IDw9IDMuMDtcbiAgICB0aGlzLmx0VGltZXJGaWxsRWwuY2xhc3NMaXN0LnRvZ2dsZSgndXJnZW50JywgdXJnZW50KTtcbiAgICB0aGlzLmx0VGltZXJUZXh0RWwuY2xhc3NMaXN0LnRvZ2dsZSgndXJnZW50JywgdXJnZW50KTtcbiAgfVxuXG4gIC8vID09PT09PT09PT09PT09PT09PT09IFNIQVJFRCBGWCAmIEVORCBTQ1JFRU4gPT09PT09PT09PT09PT09PT09PT1cblxuICBwcml2YXRlIHRyaWdnZXJDYWJpbmV0U2hha2UoKTogdm9pZCB7XG4gICAgdGhpcy50dkNhYmluZXRFbC5jbGFzc0xpc3QucmVtb3ZlKCdjcnQtc2hha2UnKTtcbiAgICB2b2lkIHRoaXMudHZDYWJpbmV0RWwub2Zmc2V0V2lkdGg7XG4gICAgdGhpcy50dkNhYmluZXRFbC5jbGFzc0xpc3QuYWRkKCdjcnQtc2hha2UnKTtcbiAgfVxuXG4gIHByaXZhdGUgc2hvd0ZlZWRiYWNrKGlzQ29ycmVjdDogYm9vbGVhbiwgdGl0bGU6IHN0cmluZywgZGV0YWlsOiBzdHJpbmcpOiB2b2lkIHtcbiAgICB0aGlzLmZlZWRiYWNrVGl0bGVFbC50ZXh0Q29udGVudCA9IHRpdGxlO1xuICAgIHRoaXMuZmVlZGJhY2tEZXRhaWxFbC50ZXh0Q29udGVudCA9IGRldGFpbDtcbiAgICB0aGlzLmZlZWRiYWNrQmFubmVyRWwuY2xhc3NMaXN0LnJlbW92ZSgnaGlkZGVuJywgJ2lzLWNvcnJlY3QnLCAnaXMtd3JvbmcnKTtcbiAgICB0aGlzLmZlZWRiYWNrQmFubmVyRWwuY2xhc3NMaXN0LmFkZChpc0NvcnJlY3QgPyAnaXMtY29ycmVjdCcgOiAnaXMtd3JvbmcnKTtcbiAgfVxuXG4gIHByaXZhdGUgZmluaXNoUnVuKCk6IHZvaWQge1xuICAgIHRoaXMuYXVkaW8uc3RvcEFjdGl2ZUNsaXAoKTtcbiAgICB0aGlzLmxpZ2h0bmluZ1BoYXNlID0gJ25vbmUnO1xuICAgIHRoaXMuY2xlYXJMaWdodG5pbmdXcm9uZ0ZsYXNoKCk7XG4gICAgdGhpcy50dkNhYmluZXRFbC5jbGFzc0xpc3QucmVtb3ZlKCdsaWdodG5pbmctbW9kZScpO1xuXG4gICAgY29uc3QgdG90YWwgPSBNYXRoLm1heCgxLCB0aGlzLmRlY2subGVuZ3RoKTtcbiAgICBjb25zdCBhY2N1cmFjeSA9IE1hdGgucm91bmQoKHRoaXMuY29ycmVjdENvdW50IC8gdG90YWwpICogMTAwKTtcblxuICAgIGNvbnN0IHByZXZIaWdoID0gdGhpcy5yZWNvcmRzLmhpZ2hTY29yZTtcbiAgICB0aGlzLm5ld0hpZ2hTY29yZUFjaGlldmVkID0gdGhpcy5zY29yZSA+IHByZXZIaWdoICYmIHRoaXMuc2NvcmUgPiAwO1xuXG4gICAgdGhpcy5yZWNvcmRzID0ge1xuICAgICAgc2NoZW1hVmVyc2lvbjogMixcbiAgICAgIGhpZ2hTY29yZTogTWF0aC5tYXgocHJldkhpZ2gsIHRoaXMuc2NvcmUpLFxuICAgICAgYmVzdFN0cmVhazogTWF0aC5tYXgodGhpcy5yZWNvcmRzLmJlc3RTdHJlYWssIHRoaXMuYmVzdFN0cmVhayksXG4gICAgICBnYW1lc1BsYXllZDogdGhpcy5yZWNvcmRzLmdhbWVzUGxheWVkICsgMSxcbiAgICAgIGxlYWRlcmJvYXJkOiB0aGlzLnJlY29yZHMubGVhZGVyYm9hcmQsXG4gICAgfTtcbiAgICB2b2lkIHNhdmVSZWNvcmRzKHRoaXMucmVjb3Jkcyk7XG5cbiAgICB0aGlzLnBlbmRpbmdMZWFkZXJib2FyZFNhdmUgPSBxdWFsaWZpZXNGb3JMZWFkZXJib2FyZCh0aGlzLnNjb3JlLCB0aGlzLnJlY29yZHMubGVhZGVyYm9hcmQpO1xuICAgIHRoaXMubGFzdFNhdmVkUmFua0luZGV4ID0gLTE7XG4gICAgdGhpcy5pbml0aWFsc0VudHJ5Qm94RWwuY2xhc3NMaXN0LnRvZ2dsZSgnaGlkZGVuJywgIXRoaXMucGVuZGluZ0xlYWRlcmJvYXJkU2F2ZSk7XG4gICAgaWYgKHRoaXMucGVuZGluZ0xlYWRlcmJvYXJkU2F2ZSkge1xuICAgICAgdGhpcy5pbml0aWFsc0lucHV0RWwudmFsdWUgPSAnJztcbiAgICB9XG5cbiAgICB0aGlzLnRpdGxlSGlnaFNjb3JlRWwudGV4dENvbnRlbnQgPSBTdHJpbmcodGhpcy5yZWNvcmRzLmhpZ2hTY29yZSkucGFkU3RhcnQoNSwgJzAnKTtcbiAgICB0aGlzLnN1bW1hcnlTY29yZUVsLnRleHRDb250ZW50ID0gU3RyaW5nKHRoaXMuc2NvcmUpO1xuICAgIHRoaXMuc3VtbWFyeUhpZ2hFbC50ZXh0Q29udGVudCA9IFN0cmluZyh0aGlzLnJlY29yZHMuaGlnaFNjb3JlKTtcbiAgICB0aGlzLnN1bW1hcnlCZXN0U3RyZWFrRWwudGV4dENvbnRlbnQgPSBgJHt0aGlzLmJlc3RTdHJlYWt9IElOIEEgUk9XYDtcbiAgICB0aGlzLnN1bW1hcnlBY2N1cmFjeUVsLnRleHRDb250ZW50ID0gYCR7YWNjdXJhY3l9JSAoJHt0aGlzLmNvcnJlY3RDb3VudH0vJHt0b3RhbH0pYDtcbiAgICB0aGlzLnN1bW1hcnlSYW5rRWwudGV4dENvbnRlbnQgPSB0aGlzLmNvbXB1dGVSYW5rKGFjY3VyYWN5KTtcbiAgICB0aGlzLmxpZ2h0bmluZ0JvbnVzQmFkZ2VFbC5jbGFzc0xpc3QudG9nZ2xlKCdoaWRkZW4nLCAhdGhpcy5saWdodG5pbmdEb3VibGVkKTtcbiAgICB0aGlzLm5ld1JlY29yZEJhZGdlRWwuY2xhc3NMaXN0LnRvZ2dsZSgnaGlkZGVuJywgIXRoaXMubmV3SGlnaFNjb3JlQWNoaWV2ZWQpO1xuICAgIHRoaXMucmVuZGVyTGVhZGVyYm9hcmQodGhpcy5nYW1lb3ZlckxlYWRlcmJvYXJkRWwsIHRoaXMubGFzdFNhdmVkUmFua0luZGV4KTtcblxuICAgIHRoaXMuc2V0U2NyZWVuKCdnYW1lb3ZlcicpO1xuICAgIHRoaXMuc2V0SG9zdE1vb2QoYWNjdXJhY3kgPj0gNjAgfHwgdGhpcy5saWdodG5pbmdEb3VibGVkID8gJ2hhcHB5JyA6ICdjb29sJyk7XG4gICAgdGhpcy5hdWRpby5wbGF5VmljdG9yeSh0aGlzLm5ld0hpZ2hTY29yZUFjaGlldmVkIHx8IHRoaXMubGlnaHRuaW5nRG91YmxlZCk7XG4gICAgaWYgKGFjY3VyYWN5ID49IDUwIHx8IHRoaXMubGlnaHRuaW5nRG91YmxlZCkge1xuICAgICAgdGhpcy5meC50cmlnZ2VyQ29uZmV0dGkoMS40KTtcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIGNvbXB1dGVSYW5rKGFjY3VyYWN5OiBudW1iZXIpOiBzdHJpbmcge1xuICAgIGlmIChhY2N1cmFjeSA+PSA5MikgcmV0dXJuICdSQU5LOiA5MHMgVElNRSBUUkFWRUxFUic7XG4gICAgaWYgKGFjY3VyYWN5ID49IDc1KSByZXR1cm4gJ1JBTks6IEFSQ0FERSBMRUdFTkQnO1xuICAgIGlmIChhY2N1cmFjeSA+PSA1NSkgcmV0dXJuICdSQU5LOiBWSFMgQ09OTk9JU1NFVVInO1xuICAgIGlmIChhY2N1cmFjeSA+PSAzNSkgcmV0dXJuICdSQU5LOiBESUFMLVVQIENSVUlTRVInO1xuICAgIHJldHVybiAnUkFOSzogQkUgS0lORCwgUkVXSU5EISc7XG4gIH1cblxuICBwcml2YXRlIHVwZGF0ZUh1ZCgpOiB2b2lkIHtcbiAgICB0aGlzLmh1ZFNjb3JlRWwudGV4dENvbnRlbnQgPSBTdHJpbmcodGhpcy5zY29yZSkucGFkU3RhcnQoNSwgJzAnKTtcbiAgICB0aGlzLmh1ZFN0cmVha0VsLnRleHRDb250ZW50ID0gYCR7dGhpcy5zdHJlYWt9YDtcbiAgICB0aGlzLmh1ZE11bHRFbC50ZXh0Q29udGVudCA9IGAke3RoaXMubXVsdGlwbGllcn1YYDtcbiAgICB0aGlzLmh1ZE11bHRFbC5jbGFzc0xpc3QudG9nZ2xlKCdob3QtbXVsdCcsIHRoaXMubXVsdGlwbGllciA+PSAzKTtcblxuICAgIGNvbnN0IGN1cnJlbnROdW0gPSBNYXRoLm1pbih0aGlzLmRlY2subGVuZ3RoLCB0aGlzLnF1ZXN0aW9uSW5kZXggKyAxKTtcbiAgICB0aGlzLmh1ZFByb2dyZXNzRWwudGV4dENvbnRlbnQgPSBgUSAke2N1cnJlbnROdW19LyR7dGhpcy5kZWNrLmxlbmd0aH1gO1xuXG4gICAgY29uc3QgcGN0ID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMTAwLCAodGhpcy50aW1lTGVmdCAvIE1hdGgubWF4KDEsIHRoaXMudGltZUxpbWl0KSkgKiAxMDApKTtcbiAgICB0aGlzLmh1ZFRpbWVyRmlsbEVsLnN0eWxlLndpZHRoID0gYCR7cGN0fSVgO1xuICAgIHRoaXMuaHVkVGltZXJUZXh0RWwudGV4dENvbnRlbnQgPSBgJHtNYXRoLmNlaWwodGhpcy50aW1lTGVmdCl9c2A7XG5cbiAgICBjb25zdCB1cmdlbnQgPSB0aGlzLnRpbWVMZWZ0IDw9IDUgJiYgIXRoaXMuYW5zd2VyaW5nTG9ja2VkO1xuICAgIHRoaXMuaHVkVGltZXJGaWxsRWwuY2xhc3NMaXN0LnRvZ2dsZSgndXJnZW50JywgdXJnZW50KTtcbiAgICB0aGlzLmh1ZFRpbWVyVGV4dEVsLmNsYXNzTGlzdC50b2dnbGUoJ3VyZ2VudCcsIHVyZ2VudCk7XG4gIH1cblxuICBwcml2YXRlIHJlbmRlckF1ZGlvVmlzdWFsaXplcigpOiB2b2lkIHtcbiAgICBpZiAoIXRoaXMudmlzdWFsaXplckN0eCB8fCB0aGlzLmF1ZGlvQ2hhbGxlbmdlQm94RWwuY2xhc3NMaXN0LmNvbnRhaW5zKCdoaWRkZW4nKSkgcmV0dXJuO1xuICAgIGNvbnN0IGN0eCA9IHRoaXMudmlzdWFsaXplckN0eDtcbiAgICBjb25zdCB3ID0gdGhpcy52aXN1YWxpemVyQ2FudmFzRWwud2lkdGg7XG4gICAgY29uc3QgaCA9IHRoaXMudmlzdWFsaXplckNhbnZhc0VsLmhlaWdodDtcblxuICAgIGN0eC5jbGVhclJlY3QoMCwgMCwgdywgaCk7XG4gICAgY3R4LmZpbGxTdHlsZSA9ICdyZ2JhKDEwLCA0LCAyNCwgMC44NSknO1xuICAgIGN0eC5maWxsUmVjdCgwLCAwLCB3LCBoKTtcblxuICAgIGNvbnN0IGJhckNvdW50ID0gMTg7XG4gICAgY29uc3QgYmFycyA9IHRoaXMuYXVkaW8uZ2V0VmlzdWFsaXplckJhcnMoYmFyQ291bnQsIHRoaXMuZWxhcHNlZFNlYyk7XG4gICAgY29uc3QgZ2FwID0gNDtcbiAgICBjb25zdCBiYXJXID0gTWF0aC5mbG9vcigodyAtIGdhcCAqIChiYXJDb3VudCArIDEpKSAvIGJhckNvdW50KTtcblxuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgYmFyQ291bnQ7IGkrKykge1xuICAgICAgY29uc3QgdmFsID0gYmFyc1tpXTtcbiAgICAgIGNvbnN0IGJoID0gTWF0aC5tYXgoNCwgTWF0aC5yb3VuZCh2YWwgKiAoaCAtIDEwKSkpO1xuICAgICAgY29uc3QgYnggPSBnYXAgKyBpICogKGJhclcgKyBnYXApO1xuICAgICAgY29uc3QgYnkgPSBoIC0gYmggLSA0O1xuXG4gICAgICBjdHguZmlsbFN0eWxlID0gaSAlIDMgPT09IDAgPyAnIzAwZjBmZicgOiBpICUgMyA9PT0gMSA/ICcjZmYyYTg1JyA6ICcjYjhmZjAwJztcbiAgICAgIGN0eC5maWxsUmVjdChieCwgYnksIGJhclcsIGJoKTtcblxuICAgICAgLy8gUGVhayBwaXhlbCBjYXBcbiAgICAgIGN0eC5maWxsU3R5bGUgPSAnI2ZmZmZmZic7XG4gICAgICBjdHguZmlsbFJlY3QoYngsIE1hdGgubWF4KDIsIGJ5IC0gMyksIGJhclcsIDIpO1xuICAgIH1cblxuICAgIGlmICh0aGlzLmF1ZGlvLmlzQ2xpcFBsYXlpbmcoKSkge1xuICAgICAgdGhpcy5hdWRpb1N0YXR1c0VsLnRleHRDb250ZW50ID0gJ1BMQVlJTkcgOTBzIFNZTlRIIENMSVAuLi4nO1xuICAgIH0gZWxzZSBpZiAoIXRoaXMuYW5zd2VyaW5nTG9ja2VkKSB7XG4gICAgICB0aGlzLmF1ZGlvU3RhdHVzRWwudGV4dENvbnRlbnQgPSAnQ0xJUCBGSU5JU0hFRCBcdTIwMTQgVEFQIFJFUExBWSBUTyBIRUFSIEFHQUlOJztcbiAgICB9XG4gIH1cblxuICBwcml2YXRlIHBvbGxHYW1lcGFkKCk6IHZvaWQge1xuICAgIGNvbnN0IHBhZHMgPSBuYXZpZ2F0b3IuZ2V0R2FtZXBhZHM/LigpO1xuICAgIGlmICghcGFkcykgcmV0dXJuO1xuICAgIGNvbnN0IHBhZCA9IHBhZHNbMF07XG4gICAgaWYgKCFwYWQpIHJldHVybjtcblxuICAgIGNvbnN0IHByZXNzZWQgPSBwYWQuYnV0dG9ucy5tYXAoKGIpID0+IEJvb2xlYW4oYj8ucHJlc3NlZCkpO1xuICAgIGNvbnN0IGp1c3RQcmVzc2VkID0gKGlkeDogbnVtYmVyKSA9PiBCb29sZWFuKHByZXNzZWRbaWR4XSAmJiAhdGhpcy5wcmV2R2FtZXBhZEJ1dHRvbnNbaWR4XSk7XG5cbiAgICBpZiAodGhpcy5zY3JlZW4gPT09ICd0aXRsZScgfHwgdGhpcy5zY3JlZW4gPT09ICdnYW1lb3ZlcicpIHtcbiAgICAgIGlmIChqdXN0UHJlc3NlZCgwKSB8fCBqdXN0UHJlc3NlZCg5KSkge1xuICAgICAgICB0aGlzLmF1ZGlvLnVubG9ja0FuZFN0YXJ0QmdtKCk7XG4gICAgICAgIHRoaXMuYXVkaW8ucGxheUNsaWNrKCk7XG4gICAgICAgIHRoaXMuc3RhcnRSdW4oKTtcbiAgICAgIH1cbiAgICB9IGVsc2UgaWYgKHRoaXMuc2NyZWVuID09PSAncGxheWluZycpIHtcbiAgICAgIGlmICh0aGlzLmxpZ2h0bmluZ1BoYXNlID09PSAnaW50cm8nKSB7XG4gICAgICAgIGlmIChqdXN0UHJlc3NlZCgwKSB8fCBqdXN0UHJlc3NlZCg5KSkge1xuICAgICAgICAgIHRoaXMuYXVkaW8ucGxheUNsaWNrKCk7XG4gICAgICAgICAgdGhpcy5iZWdpbkxpZ2h0bmluZ0FjdGl2ZSgpO1xuICAgICAgICB9XG4gICAgICB9IGVsc2UgaWYgKHRoaXMubGlnaHRuaW5nUGhhc2UgPT09ICdhY3RpdmUnKSB7XG4gICAgICAgIGlmIChqdXN0UHJlc3NlZCgwKSkgdGhpcy5zdWJtaXRMaWdodG5pbmdBbnN3ZXIoMCk7XG4gICAgICAgIGVsc2UgaWYgKGp1c3RQcmVzc2VkKDEpKSB0aGlzLnN1Ym1pdExpZ2h0bmluZ0Fuc3dlcigxKTtcbiAgICAgICAgZWxzZSBpZiAoanVzdFByZXNzZWQoMikpIHRoaXMuc3VibWl0TGlnaHRuaW5nQW5zd2VyKDIpO1xuICAgICAgICBlbHNlIGlmIChqdXN0UHJlc3NlZCgzKSkgdGhpcy5zdWJtaXRMaWdodG5pbmdBbnN3ZXIoMyk7XG4gICAgICB9IGVsc2UgaWYgKHRoaXMubGlnaHRuaW5nUGhhc2UgPT09ICdub25lJykge1xuICAgICAgICAvLyBTdGFuZGFyZCBtYXBwaW5nOiBBPTAsIEI9MSwgWD0yLCBZPTMgLT4gb3B0aW9ucyAwLi4zOyBMQi9SQiAoNC81KSAtPiByZXBsYXkgYXVkaW9cbiAgICAgICAgaWYgKGp1c3RQcmVzc2VkKDApKSB0aGlzLnN1Ym1pdEFuc3dlcigwKTtcbiAgICAgICAgZWxzZSBpZiAoanVzdFByZXNzZWQoMSkpIHRoaXMuc3VibWl0QW5zd2VyKDEpO1xuICAgICAgICBlbHNlIGlmIChqdXN0UHJlc3NlZCgyKSkgdGhpcy5zdWJtaXRBbnN3ZXIoMik7XG4gICAgICAgIGVsc2UgaWYgKGp1c3RQcmVzc2VkKDMpKSB0aGlzLnN1Ym1pdEFuc3dlcigzKTtcbiAgICAgICAgZWxzZSBpZiAoanVzdFByZXNzZWQoNCkgfHwganVzdFByZXNzZWQoNSkpIHRoaXMucmVwbGF5Q3VycmVudEF1ZGlvKCk7XG4gICAgICB9XG4gICAgfVxuXG4gICAgdGhpcy5wcmV2R2FtZXBhZEJ1dHRvbnMgPSBwcmVzc2VkO1xuICB9XG5cbiAgcHVibGljIHN0ZXAoZHQ6IG51bWJlcik6IHZvaWQge1xuICAgIGlmICh0aGlzLnBhdXNlZCkgcmV0dXJuO1xuICAgIGNvbnN0IGNsYW1wZWQgPSBNYXRoLm1pbigwLjEsIE1hdGgubWF4KDAsIGR0KSk7XG4gICAgdGhpcy5lbGFwc2VkU2VjICs9IGNsYW1wZWQ7XG5cbiAgICB0aGlzLmZ4LnN0ZXAoY2xhbXBlZCk7XG4gICAgdGhpcy5ob3N0QW5pbWF0b3Iuc3RlcChjbGFtcGVkKTtcblxuICAgIGlmICh0aGlzLnNjcmVlbiA9PT0gJ3BsYXlpbmcnKSB7XG4gICAgICBpZiAodGhpcy5saWdodG5pbmdQaGFzZSAhPT0gJ25vbmUnKSB7XG4gICAgICAgIGlmICh0aGlzLmxpZ2h0bmluZ1dyb25nRmxhc2hUaW1lciA+IDApIHtcbiAgICAgICAgICB0aGlzLmxpZ2h0bmluZ1dyb25nRmxhc2hUaW1lciA9IE1hdGgubWF4KDAsIHRoaXMubGlnaHRuaW5nV3JvbmdGbGFzaFRpbWVyIC0gY2xhbXBlZCk7XG4gICAgICAgICAgaWYgKHRoaXMubGlnaHRuaW5nV3JvbmdGbGFzaFRpbWVyID09PSAwKSB7XG4gICAgICAgICAgICB0aGlzLmNsZWFyTGlnaHRuaW5nV3JvbmdGbGFzaCgpO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuXG4gICAgICAgIGlmICh0aGlzLmxpZ2h0bmluZ1BoYXNlID09PSAnaW50cm8nKSB7XG4gICAgICAgICAgdGhpcy5saWdodG5pbmdQaGFzZVRpbWVyIC09IGNsYW1wZWQ7XG4gICAgICAgICAgaWYgKHRoaXMubGlnaHRuaW5nUGhhc2VUaW1lciA8PSAwKSB7XG4gICAgICAgICAgICB0aGlzLmJlZ2luTGlnaHRuaW5nQWN0aXZlKCk7XG4gICAgICAgICAgfVxuICAgICAgICB9IGVsc2UgaWYgKHRoaXMubGlnaHRuaW5nUGhhc2UgPT09ICdhY3RpdmUnKSB7XG4gICAgICAgICAgdGhpcy5saWdodG5pbmdUaW1lTGVmdCA9IE1hdGgubWF4KDAsIHRoaXMubGlnaHRuaW5nVGltZUxlZnQgLSBjbGFtcGVkKTtcbiAgICAgICAgICBjb25zdCB3aG9sZSA9IE1hdGguY2VpbCh0aGlzLmxpZ2h0bmluZ1RpbWVMZWZ0KTtcbiAgICAgICAgICBpZiAod2hvbGUgIT09IHRoaXMubGlnaHRuaW5nTGFzdFRpY2tXaG9sZSAmJiB3aG9sZSA+IDAgJiYgd2hvbGUgPD0gNSkge1xuICAgICAgICAgICAgdGhpcy5hdWRpby5wbGF5VGljayh3aG9sZSA8PSAzKTtcbiAgICAgICAgICB9XG4gICAgICAgICAgdGhpcy5saWdodG5pbmdMYXN0VGlja1dob2xlID0gd2hvbGU7XG4gICAgICAgICAgdGhpcy51cGRhdGVMaWdodG5pbmdIdWQoKTtcblxuICAgICAgICAgIGlmICh0aGlzLmxpZ2h0bmluZ1RpbWVMZWZ0IDw9IDApIHtcbiAgICAgICAgICAgIHRoaXMudHJpZ2dlckxpZ2h0bmluZ1RpbWVvdXQoKTtcbiAgICAgICAgICB9XG4gICAgICAgIH0gZWxzZSBpZiAodGhpcy5saWdodG5pbmdQaGFzZSA9PT0gJ3dvbicgfHwgdGhpcy5saWdodG5pbmdQaGFzZSA9PT0gJ2xvc3QnKSB7XG4gICAgICAgICAgdGhpcy5saWdodG5pbmdQaGFzZVRpbWVyIC09IGNsYW1wZWQ7XG4gICAgICAgICAgaWYgKHRoaXMubGlnaHRuaW5nUGhhc2VUaW1lciA8PSAwKSB7XG4gICAgICAgICAgICB0aGlzLmZpbmlzaFJ1bigpO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgICByZXR1cm47XG4gICAgICB9XG5cbiAgICAgIGlmICghdGhpcy5hbnN3ZXJpbmdMb2NrZWQpIHtcbiAgICAgICAgdGhpcy50aW1lTGVmdCA9IE1hdGgubWF4KDAsIHRoaXMudGltZUxlZnQgLSBjbGFtcGVkKTtcbiAgICAgICAgY29uc3Qgd2hvbGUgPSBNYXRoLmNlaWwodGhpcy50aW1lTGVmdCk7XG4gICAgICAgIGlmICh3aG9sZSAhPT0gdGhpcy5sYXN0VGlja1dob2xlICYmIHdob2xlID4gMCAmJiB3aG9sZSA8PSA1KSB7XG4gICAgICAgICAgdGhpcy5hdWRpby5wbGF5VGljayh3aG9sZSA8PSAzKTtcbiAgICAgICAgfVxuICAgICAgICB0aGlzLmxhc3RUaWNrV2hvbGUgPSB3aG9sZTtcbiAgICAgICAgdGhpcy51cGRhdGVIdWQoKTtcblxuICAgICAgICBpZiAodGhpcy50aW1lTGVmdCA8PSAwKSB7XG4gICAgICAgICAgdGhpcy5oYW5kbGVUaW1lb3V0KCk7XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIHRoaXMuZmVlZGJhY2tUaW1lciAtPSBjbGFtcGVkO1xuICAgICAgICBpZiAodGhpcy5mZWVkYmFja1RpbWVyIDw9IDApIHtcbiAgICAgICAgICB0aGlzLmxvYWRRdWVzdGlvbih0aGlzLnF1ZXN0aW9uSW5kZXggKyAxKTtcbiAgICAgICAgfVxuICAgICAgfVxuXG4gICAgICB0aGlzLnJlbmRlckF1ZGlvVmlzdWFsaXplcigpO1xuICAgIH1cbiAgfVxuXG4gIHByaXZhdGUgbG9vcCA9IChub3c6IG51bWJlcik6IHZvaWQgPT4ge1xuICAgIGNvbnN0IGR0ID0gTWF0aC5taW4oMC4wNSwgTWF0aC5tYXgoMCwgKG5vdyAtIHRoaXMubGFzdFJhZlRpbWUpIC8gMTAwMCkpO1xuICAgIHRoaXMubGFzdFJhZlRpbWUgPSBub3c7XG4gICAgdGhpcy5wb2xsR2FtZXBhZCgpO1xuICAgIHRoaXMuc3RlcChkdCk7XG4gICAgcmVxdWVzdEFuaW1hdGlvbkZyYW1lKHRoaXMubG9vcCk7XG4gIH07XG5cbiAgcHVibGljIGdldFB1YmxpY1N0YXRlKCk6IEdhbWVQdWJsaWNTdGF0ZSB7XG4gICAgY29uc3QgcSA9IHRoaXMuZGVja1t0aGlzLnF1ZXN0aW9uSW5kZXhdO1xuICAgIGNvbnN0IGluTGlnaHRuaW5nID0gdGhpcy5saWdodG5pbmdQaGFzZSAhPT0gJ25vbmUnO1xuICAgIHJldHVybiB7XG4gICAgICBzY3JlZW46IHRoaXMuc2NyZWVuLFxuICAgICAgc2NvcmU6IHRoaXMuc2NvcmUsXG4gICAgICBoaWdoU2NvcmU6IE1hdGgubWF4KHRoaXMucmVjb3Jkcy5oaWdoU2NvcmUsIHRoaXMuc2NvcmUpLFxuICAgICAgbGl2ZXM6IHRoaXMubXVsdGlwbGllcixcbiAgICAgIHN0cmVhazogdGhpcy5zdHJlYWssXG4gICAgICBiZXN0U3RyZWFrOiB0aGlzLmJlc3RTdHJlYWssXG4gICAgICBtdWx0aXBsaWVyOiB0aGlzLm11bHRpcGxpZXIsXG4gICAgICBzdHJlYWtCYW5rOiB0aGlzLnN0cmVha0JhbmssXG4gICAgICBxdWVzdGlvbkluZGV4OiB0aGlzLnF1ZXN0aW9uSW5kZXgsXG4gICAgICB0b3RhbFF1ZXN0aW9uczogdGhpcy5kZWNrLmxlbmd0aCxcbiAgICAgIHRpbWVMZWZ0OiBOdW1iZXIoKGluTGlnaHRuaW5nID8gdGhpcy5saWdodG5pbmdUaW1lTGVmdCA6IHRoaXMudGltZUxlZnQpLnRvRml4ZWQoMikpLFxuICAgICAgaXNBdWRpb1JvdW5kOiAhaW5MaWdodG5pbmcgJiYgQm9vbGVhbihxPy5hdWRpb0NsaXApLFxuICAgICAgaXNMaWdodG5pbmdSb3VuZDogaW5MaWdodG5pbmcsXG4gICAgICBsaWdodG5pbmdQaGFzZTogdGhpcy5saWdodG5pbmdQaGFzZSxcbiAgICAgIGxpZ2h0bmluZ0NvcnJlY3Q6IHRoaXMubGlnaHRuaW5nQ29ycmVjdCxcbiAgICAgIGxpZ2h0bmluZ1RhcmdldDogTElHSFROSU5HX1RBUkdFVF9DT1JSRUNULFxuICAgICAgbGlnaHRuaW5nVGltZUxlZnQ6IE51bWJlcih0aGlzLmxpZ2h0bmluZ1RpbWVMZWZ0LnRvRml4ZWQoMikpLFxuICAgICAgbGlnaHRuaW5nRG91YmxlZDogdGhpcy5saWdodG5pbmdEb3VibGVkLFxuICAgICAgbXV0ZWQ6IHRoaXMuYXVkaW8uaXNNdXRlZCgpLFxuICAgICAgcGxheWVyOiB7XG4gICAgICAgIG1vb2Q6IHRoaXMuaG9zdE1vb2QsXG4gICAgICAgIGhvc3RBbmltU3RhdGU6IHRoaXMuaG9zdEFuaW1hdG9yLmdldFN0YXRlKCksXG4gICAgICAgIGhvc3RGcmFtZTogdGhpcy5ob3N0QW5pbWF0b3IuZ2V0Q3VycmVudEZyYW1lKCksXG4gICAgICAgIGNvcnJlY3RDb3VudDogdGhpcy5jb3JyZWN0Q291bnQsXG4gICAgICAgIHdyb25nQ291bnQ6IHRoaXMud3JvbmdDb3VudCxcbiAgICAgIH0sXG4gICAgfTtcbiAgfVxuXG4gIHByaXZhdGUgZXhwb3NlV2luZG93SGFuZGxlKCk6IHZvaWQge1xuICAgIGNvbnN0IHNlbGYgPSB0aGlzO1xuICAgIHdpbmRvdy5nYW1lID0ge1xuICAgICAgZ2V0IHN0YXRlKCkge1xuICAgICAgICByZXR1cm4gc2VsZi5nZXRQdWJsaWNTdGF0ZSgpO1xuICAgICAgfSxcbiAgICAgIHNpbShzZWNvbmRzOiBudW1iZXIpIHtcbiAgICAgICAgY29uc3Qgc3RlcHMgPSBNYXRoLm1heCgxLCBNYXRoLmNlaWwoc2Vjb25kcyAvICgxIC8gNjApKSk7XG4gICAgICAgIGNvbnN0IGR0ID0gc2Vjb25kcyAvIHN0ZXBzO1xuICAgICAgICBmb3IgKGxldCBpID0gMDsgaSA8IHN0ZXBzOyBpKyspIHtcbiAgICAgICAgICBzZWxmLnN0ZXAoZHQpO1xuICAgICAgICB9XG4gICAgICB9LFxuICAgICAgcGF1c2UoKSB7XG4gICAgICAgIHNlbGYucGF1c2VkID0gdHJ1ZTtcbiAgICAgIH0sXG4gICAgICByZXN1bWUoKSB7XG4gICAgICAgIHNlbGYucGF1c2VkID0gZmFsc2U7XG4gICAgICB9LFxuICAgICAgc3RhcnQoKSB7XG4gICAgICAgIHNlbGYuc3RhcnRSdW4oKTtcbiAgICAgIH0sXG4gICAgICBhbnN3ZXIoaW5kZXg6IG51bWJlcikge1xuICAgICAgICBpZiAoc2VsZi5saWdodG5pbmdQaGFzZSA9PT0gJ2FjdGl2ZScpIHtcbiAgICAgICAgICBzZWxmLnN1Ym1pdExpZ2h0bmluZ0Fuc3dlcihpbmRleCk7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgc2VsZi5zdWJtaXRBbnN3ZXIoaW5kZXgpO1xuICAgICAgICB9XG4gICAgICB9LFxuICAgICAgcmVwbGF5QXVkaW8oKSB7XG4gICAgICAgIHNlbGYucmVwbGF5Q3VycmVudEF1ZGlvKCk7XG4gICAgICB9LFxuICAgIH07XG4gIH1cbn1cblxuYXN5bmMgZnVuY3Rpb24gYm9vdHN0cmFwKCk6IFByb21pc2U8dm9pZD4ge1xuICB0cnkge1xuICAgIGF3YWl0IGRvY3VtZW50LmZvbnRzLnJlYWR5O1xuICB9IGNhdGNoIHtcbiAgICAvLyBQcm9jZWVkIGV2ZW4gaWYgZm9udCByZWFkaW5lc3MgcmVqZWN0cy5cbiAgfVxuICBuZXcgTmluZXRpZXNTb21ldGhpbmdHYW1lKCk7XG59XG5cbmlmIChkb2N1bWVudC5yZWFkeVN0YXRlID09PSAnbG9hZGluZycpIHtcbiAgZG9jdW1lbnQuYWRkRXZlbnRMaXN0ZW5lcignRE9NQ29udGVudExvYWRlZCcsICgpID0+IHZvaWQgYm9vdHN0cmFwKCksIHsgb25jZTogdHJ1ZSB9KTtcbn0gZWxzZSB7XG4gIHZvaWQgYm9vdHN0cmFwKCk7XG59XG4iXSwKICAibWFwcGluZ3MiOiAiOztBQTREQSxNQUFNLDBCQUEwQjtBQUdoQyxNQUFNLG1CQUFtQixvQkFBSSxRQUEyQjtBQUV4RCxXQUFTLGdCQUE4QztBQUNyRCxXQUFRLFdBQStDO0FBQUEsRUFDekQ7QUFFQSxXQUFTLGdCQUNQLFNBQ0EsSUFDWTtBQUNaLFFBQUksaUJBQWlCLElBQUksT0FBTyxHQUFHO0FBQ2pDLGFBQU8sUUFBUSxPQUFPLElBQUksTUFBTSx3QkFBd0IsQ0FBQztBQUFBLElBQzNEO0FBQ0EsV0FBTyxJQUFJLFFBQVcsQ0FBQyxTQUFTLFdBQVc7QUFDekMsVUFBSSxVQUFVO0FBQ2QsWUFBTSxRQUFRLFdBQVcsTUFBTTtBQUM3QixZQUFJLFFBQVM7QUFDYixrQkFBVTtBQUNWLHlCQUFpQixJQUFJLE9BQU87QUFDNUIsZ0JBQVE7QUFBQSxVQUNOO0FBQUEsUUFDRjtBQUNBLGVBQU8sSUFBSSxNQUFNLHdCQUF3QixDQUFDO0FBQUEsTUFDNUMsR0FBRyx1QkFBdUI7QUFFMUIsY0FBUSxRQUFRLEVBQ2IsS0FBSyxFQUFFLEVBQ1A7QUFBQSxRQUNDLENBQUMsVUFBVTtBQUNULHVCQUFhLEtBQUs7QUFDbEIsY0FBSSxDQUFDLFNBQVM7QUFDWixzQkFBVTtBQUNWLG9CQUFRLEtBQUs7QUFBQSxVQUNmO0FBQUEsUUFDRjtBQUFBLFFBQ0EsQ0FBQyxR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QUEsUUFDakIsbUJBQW1CLE9BQU8sS0FBSyxrQkFBa0IsUUFBUSxDQUFDLENBQUM7QUFBQSxRQUMzRCxrQkFBa0IsS0FBSztBQUFBLFFBQ3ZCLE9BQU8sS0FBSyxNQUFNLFFBQVE7QUFBQSxRQUMxQixRQUFRO0FBQUEsVUFDTixNQUFNLEtBQUs7QUFBQSxVQUNYLGVBQWUsS0FBSyxhQUFhLFNBQVM7QUFBQSxVQUMxQyxXQUFXLEtBQUssYUFBYSxnQkFBZ0I7QUFBQSxVQUM3QyxjQUFjLEtBQUs7QUFBQSxVQUNuQixZQUFZLEtBQUs7QUFBQSxRQUNuQjtBQUFBLE1BQ0Y7QUFBQSxJQUNGO0FBQUEsSUFFUSxxQkFBMkI7QUFDakMsWUFBTSxPQUFPO0FBQ2IsYUFBTyxPQUFPO0FBQUEsUUFDWixJQUFJLFFBQVE7QUFDVixpQkFBTyxLQUFLLGVBQWU7QUFBQSxRQUM3QjtBQUFBLFFBQ0EsSUFBSSxTQUFpQjtBQUNuQixnQkFBTSxRQUFRLEtBQUssSUFBSSxHQUFHLEtBQUssS0FBSyxXQUFXLElBQUksR0FBRyxDQUFDO0FBQ3ZELGdCQUFNLEtBQUssVUFBVTtBQUNyQixtQkFBUyxJQUFJLEdBQUcsSUFBSSxPQUFPLEtBQUs7QUFDOUIsaUJBQUssS0FBSyxFQUFFO0FBQUEsVUFDZDtBQUFBLFFBQ0Y7QUFBQSxRQUNBLFFBQVE7QUFDTixlQUFLLFNBQVM7QUFBQSxRQUNoQjtBQUFBLFFBQ0EsU0FBUztBQUNQLGVBQUssU0FBUztBQUFBLFFBQ2hCO0FBQUEsUUFDQSxRQUFRO0FBQ04sZUFBSyxTQUFTO0FBQUEsUUFDaEI7QUFBQSxRQUNBLE9BQU8sT0FBZTtBQUNwQixjQUFJLEtBQUssbUJBQW1CLFVBQVU7QUFDcEMsaUJBQUssc0JBQXNCLEtBQUs7QUFBQSxVQUNsQyxPQUFPO0FBQ0wsaUJBQUssYUFBYSxLQUFLO0FBQUEsVUFDekI7QUFBQSxRQUNGO0FBQUEsUUFDQSxjQUFjO0FBQ1osZUFBSyxtQkFBbUI7QUFBQSxRQUMxQjtBQUFBLE1BQ0Y7QUFBQSxJQUNGO0FBQUEsRUFDRjtBQUVBLGlCQUFlLFlBQTJCO0FBQ3hDLFFBQUk7QUFDRixZQUFNLFNBQVMsTUFBTTtBQUFBLElBQ3ZCLFFBQVE7QUFBQSxJQUVSO0FBQ0EsUUFBSSxzQkFBc0I7QUFBQSxFQUM1QjtBQUVBLE1BQUksU0FBUyxlQUFlLFdBQVc7QUFDckMsYUFBUyxpQkFBaUIsb0JBQW9CLE1BQU0sS0FBSyxVQUFVLEdBQUcsRUFBRSxNQUFNLEtBQUssQ0FBQztBQUFBLEVBQ3RGLE9BQU87QUFDTCxTQUFLLFVBQVU7QUFBQSxFQUNqQjsiLAogICJuYW1lcyI6IFsiYnVpbGRQYWNrIiwgImJ1aWxkUGFjayJdCn0K
