import type { Stroke } from './types';

/**
 * Turns a pressure-annotated polyline into a filled, variable-width outline:
 * smooth the input, offset it along its normals by a pressure-driven radius,
 * add round caps, then trace the outline with quadratic midpoints.
 */
export function strokePath(pts: number[], size: number): Path2D {
  const n = Math.floor(pts.length / 3);
  const path = new Path2D();
  if (n === 0) return path;
  if (n === 1) {
    path.arc(pts[0], pts[1], (size / 2) * (0.45 + 0.55 * pts[2]), 0, Math.PI * 2);
    return path;
  }
  const xs: number[] = [];
  const ys: number[] = [];
  const ws: number[] = [];
  const R = 2;
  for (let i = 0; i < n; i++) {
    let sx = 0,
      sy = 0,
      sp = 0,
      c = 0;
    for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) {
      sx += pts[j * 3];
      sy += pts[j * 3 + 1];
      sp += pts[j * 3 + 2];
      c++;
    }
    const edge = i === 0 || i === n - 1;
    xs.push(edge ? pts[i * 3] : sx / c);
    ys.push(edge ? pts[i * 3 + 1] : sy / c);
    const taper = 0.55 + 0.45 * Math.min(1, i / 4, (n - 1 - i) / 4);
    ws.push((size / 2) * (0.3 + 0.7 * (sp / c)) * taper);
  }
  const L: number[] = [];
  const Rr: number[] = [];
  const nrm = (i: number) => {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    let dx = xs[b] - xs[a];
    let dy = ys[b] - ys[a];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    return [dx, dy];
  };
  for (let i = 0; i < n; i++) {
    const [dx, dy] = nrm(i);
    L.push(xs[i] - dy * ws[i], ys[i] + dx * ws[i]);
    Rr.push(xs[i] + dy * ws[i], ys[i] - dx * ws[i]);
  }
  const poly: number[] = [];
  for (let i = 0; i < L.length; i += 2) poly.push(L[i], L[i + 1]);
  // end cap: from left side, around the tip, to the right side
  {
    const [dx, dy] = nrm(n - 1);
    const cx = xs[n - 1],
      cy = ys[n - 1],
      w = ws[n - 1];
    for (let k = 1; k < 8; k++) {
      const t = (k / 8) * Math.PI;
      const nx = -dy * Math.cos(t) + dx * Math.sin(t);
      const ny = dx * Math.cos(t) + dy * Math.sin(t);
      poly.push(cx + nx * w, cy + ny * w);
    }
  }
  for (let i = Rr.length - 2; i >= 0; i -= 2) poly.push(Rr[i], Rr[i + 1]);
  {
    const [dx, dy] = nrm(0);
    const cx = xs[0],
      cy = ys[0],
      w = ws[0];
    for (let k = 1; k < 8; k++) {
      const t = (k / 8) * Math.PI;
      const nx = dy * Math.cos(t) - dx * Math.sin(t);
      const ny = -dx * Math.cos(t) - dy * Math.sin(t);
      poly.push(cx + nx * w, cy + ny * w);
    }
  }
  const m = poly.length / 2;
  const px = (i: number) => poly[(i % m) * 2];
  const py = (i: number) => poly[(i % m) * 2 + 1];
  path.moveTo((px(0) + px(1)) / 2, (py(0) + py(1)) / 2);
  for (let i = 1; i <= m; i++) path.quadraticCurveTo(px(i), py(i), (px(i) + px(i + 1)) / 2, (py(i) + py(i + 1)) / 2);
  path.closePath();
  return path;
}

const cache = new WeakMap<Stroke, Path2D>();
export function pathOf(s: Stroke) {
  let p = cache.get(s);
  if (!p) cache.set(s, (p = strokePath(s.pts, s.size)));
  return p;
}
