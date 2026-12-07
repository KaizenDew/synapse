import type { Kind } from '../core/types';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: Kind;
}

/** Point where the ray from the box center towards (tx, ty) leaves the shape. */
export function clip(b: Box, tx: number, ty: number, pad: number) {
  const dx = tx - b.x;
  const dy = ty - b.y;
  if (!dx && !dy) return { x: b.x, y: b.y };
  const hw = b.w / 2 + pad;
  const hh = b.h / 2 + pad;
  let t: number;
  if (b.kind === 'ellipse') t = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
  else if (b.kind === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: b.x + dx * t, y: b.y + dy * t };
}

export interface LinkGeom {
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  ex: number;
  ey: number;
}

/** A gently bowed quadratic between two shapes, clipped to their outlines. */
export function linkGeom(a: Box, b: Box): LinkGeom {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(70, len * 0.14);
  const cx = (a.x + b.x) / 2 - (dy / len) * bend;
  const cy = (a.y + b.y) / 2 + (dx / len) * bend;
  const s = clip(a, cx, cy, 6);
  const e = clip(b, cx, cy, 9);
  return { sx: s.x, sy: s.y, cx, cy, ex: e.x, ey: e.y };
}

export function qpt(g: LinkGeom, t: number) {
  const u = 1 - t;
  return { x: u * u * g.sx + 2 * u * t * g.cx + t * t * g.ex, y: u * u * g.sy + 2 * u * t * g.cy + t * t * g.ey };
}

/** Sticky notes get a tiny, stable, per-id tilt. */
export function tilt(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return ((Math.abs(h) % 1000) / 1000 - 0.5) * 0.07;
}

/** Cubic used for tree branches: horizontal tangents at both ends. */
export function branchPts(sx: number, sy: number, ex: number, ey: number) {
  const mx = sx + (ex - sx) * 0.5;
  return (t: number) => {
    const u = 1 - t;
    const a = u * u * u,
      b = 3 * u * u * t,
      c = 3 * u * t * t,
      d = t * t * t;
    return {
      x: a * sx + b * mx + c * mx + d * ex,
      y: a * sy + b * sy + c * ey + d * ey,
      // derivative
      dx: 3 * u * u * (mx - sx) + 6 * u * t * 0 + 3 * t * t * (ex - mx),
      dy: 6 * u * t * (ey - sy),
    };
  };
}
