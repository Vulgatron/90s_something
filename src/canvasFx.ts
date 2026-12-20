import type { HostMood } from './types';

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  color: string;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
  flashPhase: number;
}

interface FloatingSpark {
  x: number;
  y: number;
  size: number;
  speedY: number;
  color: string;
  phase: number;
}

const NEON_COLORS = ['#ff2a85', '#00f0ff', '#b8ff00', '#ffe600', '#c44dff'];

export class ArcadeCanvasFx {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private backdropImg: HTMLImageElement;
  private backdropReady = false;
  private hostImg: HTMLImageElement;
  private hostReady = false;

  private width = 1280;
  private height = 720;
  private dpr = 1;
  private time = 0;

  private confetti: ConfettiPiece[] = [];
  private sparks: FloatingSpark[] = [];
  private glitchTimer = 0;
  private flashTimer = 0;
  private flashColor = '#00f0ff';

  private hostCanvas: HTMLCanvasElement | null = null;
  private hostCtx: CanvasRenderingContext2D | null = null;
  private hostMood: HostMood = 'cool';
  private hostBounce = 0;

  constructor(canvas: HTMLCanvasElement, hostCanvas: HTMLCanvasElement | null) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    this.ctx = ctx;

    this.hostCanvas = hostCanvas;
    this.hostCtx = hostCanvas ? hostCanvas.getContext('2d') : null;

    this.backdropImg = new Image();
    this.backdropImg.onload = () => {
      this.backdropReady = true;
    };
    this.backdropImg.src = 'assets/backgrounds/arcade_backdrop.png';

    this.hostImg = new Image();
    this.hostImg.onload = () => {
      this.hostReady = true;
      this.renderHostSprite();
    };
    this.hostImg.src = 'assets/sprites/tv_host_sheet_4x1.png';

    this.resize();
    this.initSparks();
  }

  public resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(320, window.innerWidth);
    this.height = Math.max(240, window.innerHeight);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  private initSparks(): void {
    this.sparks = [];
    for (let i = 0; i < 28; i++) {
      this.sparks.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        size: 3 + Math.floor(Math.random() * 4),
        speedY: 12 + Math.random() * 24,
        color: NEON_COLORS[i % NEON_COLORS.length],
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  public setHostMood(mood: HostMood): void {
    this.hostMood = mood;
    this.hostBounce = 1;
    this.renderHostSprite();
  }

  public triggerConfetti(intensity = 1): void {
    const count = Math.min(110, Math.floor(55 * intensity));
    const origins = [
      { x: this.width * 0.25, y: this.height * 0.45 },
      { x: this.width * 0.75, y: this.height * 0.45 },
      { x: this.width * 0.5, y: this.height * 0.35 },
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
        flashPhase: Math.random() * Math.PI * 2,
      });
    }
    this.flashColor = '#b8ff00';
    this.flashTimer = 0.22;
  }

  public triggerGlitch(): void {
    this.glitchTimer = 0.48;
    this.flashColor = '#ff2a85';
    this.flashTimer = 0.24;
  }

  public triggerFlash(color: string, duration = 0.22): void {
    this.flashColor = color;
    this.flashTimer = Math.max(this.flashTimer, duration);
  }

  public step(dt: number): void {
    const clamped = Math.min(0.1, Math.max(0, dt));
    this.time += clamped;

    if (this.glitchTimer > 0) this.glitchTimer = Math.max(0, this.glitchTimer - clamped);
    if (this.flashTimer > 0) this.flashTimer = Math.max(0, this.flashTimer - clamped);
    if (this.hostBounce > 0) this.hostBounce = Math.max(0, this.hostBounce - clamped * 3.2);

    // Ambient floating pixel sparks
    for (const s of this.sparks) {
      s.y -= s.speedY * clamped;
      if (s.y < -12) {
        s.y = this.height + 12;
        s.x = Math.random() * this.width;
      }
    }

    // Update confetti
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

  private renderHostSprite(): void {
    if (!this.hostCanvas || !this.hostCtx) return;
    const ctx = this.hostCtx;
    const w = this.hostCanvas.width;
    const h = this.hostCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!this.hostReady) return;

    // tv_host_sheet_4x1.png has 3 valid frames of 512x512 in row 0:
    // 0: cool/sunglasses, 1: excited/happy, 2: dizzy/shocked
    const frameIndex = this.hostMood === 'happy' ? 1 : this.hostMood === 'shocked' ? 2 : 0;
    const sx = frameIndex * 512;

    const bob = Math.sin(this.time * 4.2) * 3;
    const jump = Math.sin(this.hostBounce * Math.PI) * -9;
    const shakeX = this.hostMood === 'shocked' && this.hostBounce > 0 ? Math.sin(this.time * 55) * 5 : 0;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    // Crop tightly around the TV character (y=240..512 in 512x512 cell) so it fills the badge cleanly
    ctx.drawImage(this.hostImg, sx + 96, 240, 320, 272, 4 + shakeX, 6 + bob + jump, w - 8, h - 10);
    ctx.restore();
  }

  private render(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // Base deep purple/black fill
    ctx.fillStyle = '#090314';
    ctx.fillRect(0, 0, w, h);

    // Draw generated neon arcade backdrop covering viewport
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

    // Subtle animated neon ambient sparks in background
    for (const s of this.sparks) {
      const twinkle = 0.35 + 0.55 * Math.abs(Math.sin(this.time * 2.8 + s.phase));
      ctx.fillStyle = s.color;
      ctx.globalAlpha = twinkle * 0.65;
      ctx.fillRect(Math.round(s.x), Math.round(s.y), s.size, s.size);
    }
    ctx.globalAlpha = 1;

    // Subtle neon screen flash on correct/wrong
    if (this.flashTimer > 0) {
      ctx.save();
      ctx.fillStyle = this.flashColor;
      ctx.globalAlpha = (this.flashTimer / 0.24) * 0.16;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Flashing neon confetti bursts
    for (const p of this.confetti) {
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      const strobe = Math.sin(this.time * 28 + p.flashPhase) > 0 ? 1 : 0.45;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = alpha * strobe;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = alpha * strobe * 0.4;
      ctx.fillRect(-p.w * 0.25, -p.h * 0.25, p.w * 0.5, p.h * 0.5);
      ctx.restore();
    }

    // CRT static & RGB horizontal tear glitch on wrong answer / timeout
    if (this.glitchTimer > 0) {
      const strength = this.glitchTimer / 0.48;
      ctx.save();
      const slices = 14;
      for (let i = 0; i < slices; i++) {
        const sy = Math.random() * h;
        const sh = 3 + Math.random() * 14;
        ctx.fillStyle = i % 3 === 0 ? '#ff2a85' : i % 3 === 1 ? '#00f0ff' : '#ffffff';
        ctx.globalAlpha = (0.12 + Math.random() * 0.28) * strength;
        ctx.fillRect(0, sy, w, sh);
      }
      // Pixel snow speckles
      ctx.fillStyle = '#ffffff';
      for (let i = 0; i < 90; i++) {
        ctx.globalAlpha = Math.random() * 0.55 * strength;
        ctx.fillRect(Math.random() * w, Math.random() * h, 4, 3);
      }
      ctx.restore();
    }
  }
}
