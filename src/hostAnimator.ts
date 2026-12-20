import type { HostAnimState } from './types';

interface SparkleParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

const SHEET_PATH = 'assets/sprites/gameshow_host_sheet_4x4.png';
const CELL_SIZE = 512;
// Uniform crop inside each 512x512 cell that contains all 12 frames tightly (union is 127..384 x 247..508)
const CROP_X = 120;
const CROP_Y = 236;
const CROP_SIZE = 272;

const SPARKLE_COLORS = ['#b8ff00', '#ffe600', '#00f0ff', '#ff2a85', '#ffffff'];

// Frame sequences within each row (0..3)
const IDLE_SEQ = [0, 1, 2, 1, 0, 3, 2, 3];
const CELEBRATE_SEQ = [0, 1, 2, 1, 2, 3, 2, 1];
const WINCE_SEQ = [0, 1, 2, 2, 3, 3, 2, 3];

export class GameShowHostAnimator {
  private canvas: HTMLCanvasElement | null;
  private ctx: CanvasRenderingContext2D | null;
  private img: HTMLImageElement;
  private imgReady = false;

  private state: HostAnimState = 'idle';
  private stateTime = 0;
  private totalTime = 0;
  private currentFrame = 0;
  private impactPulse = 0;
  private sparkles: SparkleParticle[] = [];
  private sparkleSpawnAccum = 0;

  constructor(canvas: HTMLCanvasElement | null) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;

    this.img = new Image();
    this.img.onload = () => {
      this.imgReady = true;
      this.render();
    };
    this.img.src = SHEET_PATH;
  }

  public getState(): HostAnimState {
    return this.state;
  }

  public getCurrentFrame(): number {
    return this.currentFrame;
  }

  public isLoaded(): boolean {
    return this.imgReady;
  }

  public setState(next: HostAnimState): void {
    this.state = next;
    this.stateTime = 0;
    this.impactPulse = 1;
    this.sparkleSpawnAccum = 0;

    if (next === 'celebrate') {
      this.spawnSparkleBurst(10);
    } else if (next === 'idle') {
      this.sparkles = [];
    }

    this.updateFrameIndex();
    this.render();
  }

  private spawnSparkleBurst(count: number): void {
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
        maxLife: 0.55 + Math.random() * 0.45,
      });
    }
  }

  private updateFrameIndex(): void {
    if (this.state === 'celebrate') {
      const idx = Math.floor(this.stateTime * 7.5) % CELEBRATE_SEQ.length;
      this.currentFrame = 4 + CELEBRATE_SEQ[idx];
    } else if (this.state === 'wince') {
      // Play gasp -> wince -> facepalm -> slumped, then alternate facepalm/slumped
      const step = Math.floor(this.stateTime * 5.2);
      const col = step < WINCE_SEQ.length ? WINCE_SEQ[step] : WINCE_SEQ[4 + (step % 4)];
      this.currentFrame = 8 + col;
    } else {
      const idx = Math.floor(this.stateTime * 5.0) % IDLE_SEQ.length;
      this.currentFrame = IDLE_SEQ[idx];
    }
  }

  public step(dt: number): void {
    const clamped = Math.min(0.1, Math.max(0, dt));
    this.totalTime += clamped;
    this.stateTime += clamped;
    if (this.impactPulse > 0) {
      this.impactPulse = Math.max(0, this.impactPulse - clamped * 3.0);
    }

    this.updateFrameIndex();

    if (this.state === 'celebrate') {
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

  public render(): void {
    if (!this.canvas || !this.ctx) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    ctx.clearRect(0, 0, w, h);

    // 1. Retro 90s TV game show studio backdrop inside the PiP monitor
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    if (this.state === 'celebrate') {
      bgGrad.addColorStop(0, '#2c105e');
      bgGrad.addColorStop(0.65, '#190b42');
      bgGrad.addColorStop(1, '#1b3a12');
    } else if (this.state === 'wince') {
      bgGrad.addColorStop(0, '#360c2e');
      bgGrad.addColorStop(0.7, '#1a0724');
      bgGrad.addColorStop(1, '#12041a');
    } else {
      bgGrad.addColorStop(0, '#261054');
      bgGrad.addColorStop(0.65, '#140833');
      bgGrad.addColorStop(1, '#0b0520');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle studio spotlight rays
    ctx.save();
    ctx.translate(w * 0.5, h * 0.92);
    const rayColor =
      this.state === 'celebrate'
        ? 'rgba(184, 255, 0, 0.14)'
        : this.state === 'wince'
          ? 'rgba(255, 42, 133, 0.12)'
          : 'rgba(0, 240, 255, 0.11)';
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

    // Subtle horizontal perspective studio grid lines at bottom
    ctx.strokeStyle =
      this.state === 'celebrate'
        ? 'rgba(184, 255, 0, 0.25)'
        : this.state === 'wince'
          ? 'rgba(255, 42, 133, 0.22)'
          : 'rgba(0, 240, 255, 0.2)';
    ctx.lineWidth = 1;
    for (let y = Math.floor(h * 0.72); y < h; y += 10) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }

    // 2. Draw pixel-art host sprite frame
    if (this.imgReady) {
      const row = Math.floor(this.currentFrame / 4);
      const col = this.currentFrame % 4;
      const sx = col * CELL_SIZE + CROP_X;
      const sy = row * CELL_SIZE + CROP_Y;

      let offsetX = 0;
      let offsetY = 0;
      if (this.state === 'celebrate') {
        offsetY = -Math.abs(Math.sin(this.stateTime * 11)) * 5 - Math.sin(this.impactPulse * Math.PI) * 7;
      } else if (this.state === 'wince') {
        offsetX = this.impactPulse > 0 ? Math.sin(this.totalTime * 60) * 4 * this.impactPulse : 0;
        offsetY = 3 + Math.sin(this.stateTime * 3.2) * 1.2;
      } else {
        offsetY = Math.sin(this.totalTime * 4.2) * 1.5;
      }

      // Draw waist-up portrait anchored cleanly to the bottom edge of the PiP screen
      const drawSize = Math.round(Math.min(w, h) * 0.96);
      const dx = Math.round((w - drawSize) * 0.5 + offsetX);
      const dy = Math.round(h - drawSize + 2 + offsetY);

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.img, sx, sy, CROP_SIZE, CROP_SIZE, dx, dy, drawSize, drawSize);
      ctx.restore();
    }

    // 3. State-specific pixel VFX overlays
    if (this.state === 'celebrate' || this.sparkles.length > 0) {
      for (const s of this.sparkles) {
        const alpha = Math.max(0, 1 - s.life / s.maxLife);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.color;
        const px = Math.round(s.x);
        const py = Math.round(s.y);
        const r = s.size;
        // 4-point pixel star
        ctx.fillRect(px - r, py - 1, r * 2 + 1, 2);
        ctx.fillRect(px - 1, py - r, 2, r * 2 + 1);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(px - 1, py - 1, 2, 2);
        ctx.restore();
      }
    }

    if (this.state === 'wince') {
      // Animated pixel sweat drop near the host's temple
      const dropCycle = (this.stateTime * 1.4) % 1;
      const dropX = Math.round(w * 0.72);
      const dropY = Math.round(h * 0.22 + dropCycle * 18);
      const dropAlpha = dropCycle < 0.8 ? 0.95 : (1 - dropCycle) * 4.5;
      ctx.save();
      ctx.globalAlpha = Math.max(0, dropAlpha);
      ctx.fillStyle = '#00f0ff';
      ctx.fillRect(dropX + 2, dropY, 2, 2);
      ctx.fillRect(dropX + 1, dropY + 2, 4, 3);
      ctx.fillRect(dropX, dropY + 5, 6, 4);
      ctx.fillRect(dropX + 1, dropY + 9, 4, 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(dropX + 1, dropY + 5, 2, 2);
      ctx.restore();

      // Brief CRT static tear line on initial impact
      if (this.impactPulse > 0.15) {
        ctx.save();
        ctx.globalAlpha = this.impactPulse * 0.35;
        ctx.fillStyle = '#ff2a85';
        const tearY = Math.floor((Math.sin(this.totalTime * 45) * 0.5 + 0.5) * h);
        ctx.fillRect(0, tearY, w, 4);
        ctx.fillStyle = '#00f0ff';
        ctx.fillRect(0, (tearY + 24) % h, w, 2);
        ctx.restore();
      }
    }
  }
}
