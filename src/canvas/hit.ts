import { store } from '../core/store';
import { depthOf, hiddenSet, kidsMap, strokeNear, distSeg } from '../core/doc';
import { spec } from '../core/text';
import type { CNode } from '../core/types';
import { ix } from './interaction';
import { linkGeom, qpt, tilt } from './geometry';
import { threads, votes } from '../core/social';

/* Comment bubbles sit on a node's top-right corner, vote pills on its bottom edge (world units). */
export const BADGE_H = 18;
export const SOCIAL_Z = 0.25;
export function commentBox(n: { w: number; h: number }, count: number) {
  const w = 26 + String(count).length * 6;
  return { x: n.w / 2 - w / 2 + 4, y: -n.h / 2 - 3, w, h: BADGE_H };
}
export function voteBox(n: { w: number; h: number; kind?: string }, count: number) {
  const dots = Math.min(count, 4);
  const w = 30 + String(count).length * 6.5 + (dots ? dots * 7 + 2 : 0);
  // topics: bottom-left, away from the task pills on the top-right of the topic below
  const x = n.kind === 'topic' ? -n.w / 2 + w / 2 + 6 : 0;
  return { x, y: n.h / 2, w, h: BADGE_H };
}
/** Whether a node shows its vote pill: when it has votes, or always while the votes panel is open. */
export const showsVote = (count: number) => count > 0 || store.ui.discuss === 'votes';
/** Whether a node shows its comment bubble: open threads always, resolved ones while the comments panel is open. */
export const showsThread = (resolved: boolean) => !resolved || store.ui.discuss === 'comments';
const inBox = (b: { x: number; y: number; w: number; h: number }, dx: number, dy: number, pad: number) =>
  Math.abs(dx - b.x) <= b.w / 2 + pad && Math.abs(dy - b.y) <= b.h / 2 + pad;


export type Hit =
  | { t: 'node'; id: string }
  | { t: 'link'; id: string }
  | { t: 'stroke'; id: string }
  | { t: 'plus'; id: string }
  | { t: 'badge'; id: string }
  | { t: 'check'; id: string }
  | { t: 'vote'; id: string }
  | { t: 'comment'; id: string }
  | { t: 'resize'; id: string; c: number }
  | null;

export const sideOf = (n: CNode) => (n.parent ? (n.side ?? 1) : 1);
export const plusPos = (n: CNode, z: number) => ({ x: n.x + sideOf(n) * (n.w / 2 + 30 / z), y: n.y });
export const badgePos = (n: CNode) => ({ x: n.x + (sideOf(n) * n.w) / 2, y: n.y });
export const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

export function inside(n: CNode, x: number, y: number, pad = 0) {
  let dx = x - n.x;
  let dy = y - n.y;
  if (n.kind === 'sticky') {
    const a = -tilt(n.id);
    const c = Math.cos(a),
      s = Math.sin(a);
    [dx, dy] = [dx * c - dy * s, dx * s + dy * c];
  }
  const hw = n.w / 2 + pad;
  const hh = n.h / 2 + pad;
  if (n.kind === 'ellipse') return (dx * dx) / (hw * hw) + (dy * dy) / (hh * hh) <= 1;
  if (n.kind === 'diamond') return Math.abs(dx) / hw + Math.abs(dy) / hh <= 1;
  return Math.abs(dx) <= hw && Math.abs(dy) <= hh;
}

export function hitTest(
  x: number,
  y: number,
  z: number,
  opts: { handles?: boolean; exclude?: Set<string>; topicsOnly?: boolean } = {},
): Hit {
  const doc = store.doc;
  const ui = store.ui;
  const u = 1 / z;
  const hid = hiddenSet(doc);
  const handles = opts.handles !== false;

  if (handles && ui.selection.length === 1 && !ui.editing) {
    const n = doc.nodes[ui.selection[0]];
    if (n && !hid.has(n.id)) {
      if (n.kind === 'topic') {
        const p = plusPos(n, z);
        if (Math.hypot(x - p.x, y - p.y) < 13 * u) return { t: 'plus', id: n.id };
      } else if (n.kind !== 'text') {
        for (let c = 0; c < 4; c++) {
          const cx = n.x + (CORNERS[c][0] * n.w) / 2;
          const cy = n.y + (CORNERS[c][1] * n.h) / 2;
          if (Math.abs(x - cx) < 8 * u && Math.abs(y - cy) < 8 * u) return { t: 'resize', id: n.id, c };
        }
      }
    }
  }
  if (handles)
    for (const [pid, ks] of kidsMap(doc)) {
      const n = doc.nodes[pid];
      if (!ks.length || hid.has(pid)) continue;
      if (!(n.collapsed || ix.hover === pid || ui.selection.includes(pid))) continue;
      const b = badgePos(n);
      if (Math.hypot(x - b.x, y - b.y) < 10 * u) return { t: 'badge', id: pid };
    }

  if (handles && z > SOCIAL_Z) {
    const th = threads(doc);
    const vs = votes(doc);
    for (const n of Object.values(doc.nodes)) {
      if (hid.has(n.id) || opts.exclude?.has(n.id)) continue;
      const t = th.get(n.id);
      if (t && showsThread(t.resolved) && inBox(commentBox(n, t.list.length), x - n.x, y - n.y, 2 * u)) return { t: 'comment', id: n.id };
      const c = vs.get(n.id)?.length ?? 0;
      if (n.kind !== 'text' && showsVote(c) && inBox(voteBox(n, c), x - n.x, y - n.y, 2 * u)) return { t: 'vote', id: n.id };
    }
  }

  const nodes = Object.values(doc.nodes);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.kind !== 'topic' || hid.has(n.id) || opts.exclude?.has(n.id)) continue;
    if (inside(n, x, y, 3 * u)) {
      if (n.task && handles) {
        const sp = spec('topic', depthOf(doc, n.id));
        const r = sp.size * 0.52;
        const cx = n.x - n.w / 2 + sp.px + r - 2;
        if (Math.hypot(x - cx, y - n.y) < r + 4 * u) return { t: 'check', id: n.id };
      }
      return { t: 'node', id: n.id };
    }
  }
  if (opts.topicsOnly) return null;
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.kind === 'topic' || opts.exclude?.has(n.id)) continue;
    if (inside(n, x, y, 3 * u)) return { t: 'node', id: n.id };
  }
  const strokes = Object.values(doc.strokes);
  for (let i = strokes.length - 1; i >= 0; i--) {
    const s = strokes[i];
    if (strokeNear(s, x, y, s.size / 2 + 5 * u)) return { t: 'stroke', id: s.id };
  }
  for (const id in doc.links) {
    const l = doc.links[id];
    const a = doc.nodes[l.from];
    const b = doc.nodes[l.to];
    if (!a || !b) continue;
    const g = linkGeom(a, b);
    let prev = qpt(g, 0);
    for (let i = 1; i <= 20; i++) {
      const p = qpt(g, i / 20);
      if (distSeg(x, y, prev.x, prev.y, p.x, p.y) < 7 * u) return { t: 'link', id };
      prev = p;
    }
  }
  return null;
}
