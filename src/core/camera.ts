import type { Bounds } from './doc';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * The viewport. `x`/`y` is the world point at the center of the screen.
 * Supports momentum panning, damped cursor-anchored zoom, and
 * "smooth and efficient" fly-to animations (van Wijk & Nuij, 2003):
 * long jumps zoom out, travel, then zoom in — the way a camera
 * operator would, instead of a dizzying linear pan.
 */
export class Camera {
  x = 0;
  y = 0;
  z = 1;
  w = 1;
  h = 1;
  vx = 0;
  vy = 0;
  readonly min = 0.06;
  readonly max = 5;
  private zt: number | null = null;
  private za = { x: 0, y: 0 };
  private fly: { t: number; dur: number; f: (e: number) => [number, number, number] } | null = null;

  toWorld(sx: number, sy: number) {
    return { x: this.x + (sx - this.w / 2) / this.z, y: this.y + (sy - this.h / 2) / this.z };
  }

  toScreen(wx: number, wy: number) {
    return { x: (wx - this.x) * this.z + this.w / 2, y: (wy - this.y) * this.z + this.h / 2 };
  }

  get animating() {
    return !!this.fly || this.zt !== null || this.vx !== 0 || this.vy !== 0;
  }

  stop() {
    this.vx = this.vy = 0;
    this.fly = null;
    this.zt = null;
  }

  pan(dx: number, dy: number) {
    this.x -= dx / this.z;
    this.y -= dy / this.z;
  }

  setZoomAt(sx: number, sy: number, nz: number) {
    nz = clamp(nz, this.min, this.max);
    const b = this.toWorld(sx, sy);
    this.z = nz;
    this.x = b.x - (sx - this.w / 2) / nz;
    this.y = b.y - (sy - this.h / 2) / nz;
  }

  /** Smoothed zoom towards a target, anchored at a screen point. */
  zoomBy(sx: number, sy: number, f: number) {
    this.fly = null;
    this.zt = clamp((this.zt ?? this.z) * f, this.min, this.max);
    this.za = { x: sx, y: sy };
  }

  update(dt: number) {
    if (this.fly) {
      const fl = this.fly;
      fl.t += dt;
      const p = Math.min(1, fl.t / fl.dur);
      const [x, y, z] = fl.f(ease(p));
      this.x = x;
      this.y = y;
      this.z = z;
      if (p >= 1) this.fly = null;
      return;
    }
    if (this.zt !== null) {
      const nz = this.z + (this.zt - this.z) * (1 - Math.exp(-dt * 16));
      this.setZoomAt(this.za.x, this.za.y, Math.abs(nz - this.zt) / this.zt < 0.002 ? this.zt : nz);
      if (this.z === this.zt) this.zt = null;
    }
    if (this.vx || this.vy) {
      this.pan(this.vx * dt, this.vy * dt);
      const k = Math.exp(-dt * 4.2);
      this.vx *= k;
      this.vy *= k;
      if (Math.hypot(this.vx, this.vy) < 8) this.vx = this.vy = 0;
    }
  }

  flyTo(tx: number, ty: number, tz: number, instant = false) {
    tz = clamp(tz, this.min, this.max);
    this.stop();
    if (instant) {
      this.x = tx;
      this.y = ty;
      this.z = tz;
      return;
    }
    const rho = 1.35;
    const r2 = rho * rho;
    const ux0 = this.x;
    const uy0 = this.y;
    const w0 = this.w / this.z;
    const w1 = this.w / tz;
    const dx = tx - ux0;
    const dy = ty - uy0;
    const d = Math.hypot(dx, dy);
    let S: number;
    let f: (e: number) => [number, number, number];
    if (d < 1e-3) {
      S = Math.abs(Math.log(w1 / w0)) / rho;
      if (S < 1e-4) return;
      const k = w1 < w0 ? -1 : 1;
      f = (e) => [ux0 + dx * e, uy0 + dy * e, this.w / (w0 * Math.exp(k * rho * e * S))];
    } else {
      const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * d * d) / (2 * w0 * r2 * d);
      const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * d * d) / (2 * w1 * r2 * d);
      const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
      const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
      S = (r1 - r0) / rho;
      const c0 = Math.cosh(r0);
      const s0 = Math.sinh(r0);
      f = (e) => {
        const s = e * S;
        const u = (w0 / r2) * (c0 * Math.tanh(rho * s + r0) - s0);
        const ws = (w0 * c0) / Math.cosh(rho * s + r0);
        return [ux0 + (dx * u) / d, uy0 + (dy * u) / d, this.w / ws];
      };
    }
    this.fly = { t: 0, dur: clamp(S * 0.42, 0.35, 1.5), f };
  }

  fit(b: Bounds, opts: { pad?: number; maxZ?: number; instant?: boolean } = {}) {
    const pad = opts.pad ?? Math.min(90, this.w * 0.06);
    const bw = Math.max(1, b.x1 - b.x0);
    const bh = Math.max(1, b.y1 - b.y0);
    const z = Math.min((this.w - pad * 2) / bw, (this.h - pad * 2 - 60) / bh, opts.maxZ ?? 1.25);
    this.flyTo((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2 + 10 / Math.max(z, 0.1), Math.max(z, this.min), opts.instant);
  }

  /** Gently bring a box into view if it is (partly) off-screen. */
  reveal(b: Bounds, margin = 80) {
    const a = this.toScreen(b.x0, b.y0);
    const c = this.toScreen(b.x1, b.y1);
    if (a.x > margin && a.y > margin + 50 && c.x < this.w - margin && c.y < this.h - margin) return;
    this.flyTo((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, this.z);
  }
}

export const camera = new Camera();
