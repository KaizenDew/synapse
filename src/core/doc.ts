/**
 * Pure, immutable document operations. Every function returns a new Doc
 * (sharing untouched objects), which is what makes undo and time travel free.
 */
import type { CNode, Doc, Link, Stroke } from './types';
import { measure } from './text';
import { cleanTask } from './tasks';
import { cleanComment, cleanVote, pruneSocial } from './social';

export const uid = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 5);
export const emptyDoc = (): Doc => ({ nodes: {}, links: {}, strokes: {}, comments: {}, votes: {} });

const EMPTY: CNode[] = [];

/* ---------------------------------------------------------------- indexes */
// Derived indexes are cached per `doc.nodes` object identity, so they are
// computed at most once per state, no matter how many callers ask.

const kidCache = new WeakMap<object, Map<string, CNode[]>>();
export function kidsMap(doc: Doc): Map<string, CNode[]> {
  let m = kidCache.get(doc.nodes);
  if (!m) {
    m = new Map();
    for (const id in doc.nodes) {
      const n = doc.nodes[id];
      if (n.parent && doc.nodes[n.parent]) {
        let a = m.get(n.parent);
        if (!a) m.set(n.parent, (a = []));
        a.push(n);
      }
    }
    for (const a of m.values()) a.sort((p, q) => (p.rank ?? 0) - (q.rank ?? 0));
    kidCache.set(doc.nodes, m);
  }
  return m;
}

export const kids = (doc: Doc, id: string) => kidsMap(doc).get(id) ?? EMPTY;

export function rootOf(doc: Doc, id: string): CNode {
  let n = doc.nodes[id];
  let guard = 0;
  while (n && n.parent && doc.nodes[n.parent] && guard++ < 1000) n = doc.nodes[n.parent];
  return n;
}

const depthCache = new WeakMap<object, Map<string, number>>();
export function depthMap(doc: Doc): Map<string, number> {
  let m = depthCache.get(doc.nodes);
  if (m) return m;
  const mm = new Map<string, number>();
  const get = (id: string, g: number): number => {
    const c = mm.get(id);
    if (c !== undefined) return c;
    const n = doc.nodes[id];
    const d = n && n.parent && doc.nodes[n.parent] && g < 1000 ? get(n.parent, g + 1) + 1 : 0;
    mm.set(id, d);
    return d;
  };
  for (const id in doc.nodes) get(id, 0);
  depthCache.set(doc.nodes, mm);
  return mm;
}
export const depthOf = (doc: Doc, id: string) => depthMap(doc).get(id) ?? 0;

export function descendants(doc: Doc, id: string): string[] {
  const out: string[] = [];
  const st = [...kids(doc, id)];
  while (st.length) {
    const n = st.pop()!;
    out.push(n.id);
    st.push(...kids(doc, n.id));
  }
  return out;
}

const hidCache = new WeakMap<object, Set<string>>();
/** Ids hidden because an ancestor is collapsed. */
export function hiddenSet(doc: Doc): Set<string> {
  let s = hidCache.get(doc.nodes);
  if (s) return s;
  s = new Set();
  for (const id in doc.nodes) if (doc.nodes[id].collapsed) for (const d of descendants(doc, id)) s.add(d);
  hidCache.set(doc.nodes, s);
  return s;
}

/* ---------------------------------------------------------------- basics */

export function patch(doc: Doc, p: Record<string, Partial<CNode>>): Doc {
  const nodes = { ...doc.nodes };
  for (const id in p) if (nodes[id]) nodes[id] = { ...nodes[id], ...p[id] };
  return { ...doc, nodes };
}

export const withNode = (doc: Doc, n: CNode): Doc => ({ ...doc, nodes: { ...doc.nodes, [n.id]: n } });

export function sized(n: CNode, depth: number): CNode {
  if (n.kind !== 'topic' && n.kind !== 'text') return n;
  const { w, h } = measure(n, depth);
  return w === n.w && h === n.h ? n : { ...n, w, h };
}

export function remeasure(doc: Doc, ids: Iterable<string>): Doc {
  const dm = depthMap(doc);
  const p: Record<string, Partial<CNode>> = {};
  for (const id of ids) {
    const n = doc.nodes[id];
    if (!n) continue;
    const s = sized(n, dm.get(id) ?? 0);
    if (s !== n) p[id] = { w: s.w, h: s.h };
  }
  return Object.keys(p).length ? patch(doc, p) : doc;
}

export const remeasureAll = (doc: Doc) => relayoutAll(remeasure(doc, Object.keys(doc.nodes)));

/* ---------------------------------------------------------------- layout */

const GAP_Y = 14;
const gapX = (depth: number) => (depth === 0 ? 84 : 46);

/**
 * Tidy tree layout. Each subtree reserves the vertical band it needs; the
 * root's children are split across both sides to keep the map balanced.
 * Descendants of collapsed topics are parked on their ancestor so that
 * expanding them makes the branch spring out of it.
 */
export function layoutTree(doc: Doc, rootId: string): Doc {
  const root = doc.nodes[rootId];
  if (!root || root.kind !== 'topic') return doc;
  const out: Record<string, Partial<CNode>> = {};
  const hc = new Map<string, number>();

  const sh = (n: CNode): number => {
    let v = hc.get(n.id);
    if (v !== undefined) return v;
    const ks = n.collapsed ? EMPTY : kids(doc, n.id);
    v = ks.length ? Math.max(n.h, ks.reduce((s, k) => s + sh(k), 0) + GAP_Y * (ks.length - 1)) : n.h;
    hc.set(n.id, v);
    return v;
  };

  const put = (n: CNode, x: number, y: number, side: 1 | -1) => {
    if (n.x !== x || n.y !== y || n.side !== side) out[n.id] = { x, y, side };
  };

  const place = (px: number, py: number, pw: number, ks: CNode[], side: 1 | -1, depth: number, hidden: boolean) => {
    if (!ks.length) return;
    const total = ks.reduce((s, k) => s + sh(k), 0) + GAP_Y * (ks.length - 1);
    let y = py - total / 2;
    for (const k of ks) {
      const h = sh(k);
      const s = hidden ? (k.side ?? side) : side;
      const x = hidden ? px : px + side * (pw / 2 + gapX(depth) + k.w / 2);
      const cy = hidden ? py : y + h / 2;
      put(k, x, cy, s);
      place(x, cy, k.w, kids(doc, k.id), s, depth + 1, hidden || !!k.collapsed);
      y += h + GAP_Y;
    }
  };

  const ks = kids(doc, rootId);
  if (root.collapsed) place(root.x, root.y, root.w, ks, 1, 0, true);
  else if (root.layout === 'right') place(root.x, root.y, root.w, ks, 1, 0, false);
  else {
    const R: CNode[] = [];
    const L: CNode[] = [];
    let hr = 0;
    let hl = 0;
    for (const k of ks)
      if (k.side === 1) (R.push(k), (hr += sh(k)));
      else if (k.side === -1) (L.push(k), (hl += sh(k)));
    for (const k of ks)
      if (k.side === undefined) {
        if (hr <= hl) (R.push(k), (hr += sh(k) + GAP_Y));
        else (L.push(k), (hl += sh(k) + GAP_Y));
      }
    const byRank = (a: CNode, b: CNode) => (a.rank ?? 0) - (b.rank ?? 0);
    place(root.x, root.y, root.w, R.sort(byRank), 1, 0, false);
    place(root.x, root.y, root.w, L.sort(byRank), -1, 0, false);
  }
  return Object.keys(out).length ? patch(doc, out) : doc;
}

export const relayout = (doc: Doc, id: string) => (doc.nodes[id] ? layoutTree(doc, rootOf(doc, id).id) : doc);

export function relayoutAll(doc: Doc): Doc {
  for (const id in doc.nodes) {
    const n = doc.nodes[id];
    if (n.kind === 'topic' && !(n.parent && doc.nodes[n.parent])) doc = layoutTree(doc, id);
  }
  return doc;
}

/* ---------------------------------------------------------------- mind map */

const BRANCH_COLORS = [1, 2, 3, 4, 5, 6];

export function addChild(doc: Doc, pid: string, text = ''): [Doc, string] {
  const p = doc.nodes[pid];
  const ks = kids(doc, pid);
  const depth = depthOf(doc, pid);
  const color = depth === 0 ? BRANCH_COLORS[ks.length % BRANCH_COLORS.length] : p.color;
  const last = ks[ks.length - 1];
  const n = sized(
    { id: uid(), kind: 'topic', x: p.x, y: p.y, w: 0, h: 0, text, color, parent: pid, rank: (last?.rank ?? 0) + 1 },
    depth + 1,
  );
  let d = withNode(doc, n);
  if (p.collapsed) d = patch(d, { [pid]: { collapsed: false } });
  return [layoutTree(d, rootOf(d, pid).id), n.id];
}

export function addSibling(doc: Doc, id: string): [Doc, string] {
  const n = doc.nodes[id];
  if (!n.parent || !doc.nodes[n.parent]) return addChild(doc, id);
  const ks = kids(doc, n.parent);
  const i = ks.findIndex((k) => k.id === id);
  const r = n.rank ?? 0;
  const next = ks[i + 1];
  const rank = next ? (r + (next.rank ?? r + 2)) / 2 : r + 1;
  const s = sized(
    { id: uid(), kind: 'topic', x: n.x, y: n.y, w: 0, h: 0, text: '', color: n.color, parent: n.parent, rank, side: n.side },
    depthOf(doc, id),
  );
  return [layoutTree(withNode(doc, s), rootOf(doc, id).id), s.id];
}

export function updateText(doc: Doc, id: string, text: string): Doc {
  const n = doc.nodes[id];
  if (!n) return doc;
  const d = withNode(doc, sized({ ...n, text }, depthOf(doc, id)));
  return n.kind === 'topic' ? relayout(d, id) : d;
}

export function reparent(doc: Doc, id: string, target: string): Doc {
  const t = doc.nodes[target];
  const n = doc.nodes[id];
  if (!t || !n || id === target || t.kind !== 'topic' || n.parent === target) return doc;
  const sub = [id, ...descendants(doc, id)];
  if (sub.includes(target)) return doc;
  const oldRoot = rootOf(doc, id).id;
  const ks = kids(doc, target);
  const tDepth = depthOf(doc, target);
  const p: Record<string, Partial<CNode>> = {
    [id]: { parent: target, rank: (ks.length ? (ks[ks.length - 1].rank ?? 0) : 0) + 1, side: undefined },
  };
  const newColor = tDepth >= 1 ? t.color : n.color;
  if (newColor !== n.color) for (const s of sub) if (doc.nodes[s].color === n.color) p[s] = { ...p[s], color: newColor };
  let d = patch(doc, p);
  if (t.collapsed) d = patch(d, { [target]: { collapsed: false } });
  d = remeasure(d, sub);
  const newRoot = rootOf(d, target).id;
  d = layoutTree(d, newRoot);
  if (oldRoot !== newRoot) d = layoutTree(d, oldRoot);
  return d;
}

export function reorder(doc: Doc, id: string, dir: -1 | 1): Doc {
  const n = doc.nodes[id];
  if (!n?.parent) return doc;
  const ks = kids(doc, n.parent).filter((k) => k.side === n.side);
  const i = ks.findIndex((k) => k.id === id);
  const o = ks[i + dir];
  if (!o) return doc;
  return relayout(patch(doc, { [id]: { rank: o.rank }, [o.id]: { rank: n.rank } }), id);
}

/* ---------------------------------------------------------------- items */

export function removeItems(doc: Doc, ids: string[]): Doc {
  const kill = new Set<string>();
  for (const id of ids) {
    kill.add(id);
    if (doc.nodes[id]?.kind === 'topic') for (const d of descendants(doc, id)) kill.add(d);
  }
  const nodes: Record<string, CNode> = {};
  const touched = new Set<string>();
  for (const id in doc.nodes) {
    const n = doc.nodes[id];
    if (!kill.has(id)) nodes[id] = n;
    else if (n.parent && !kill.has(n.parent)) touched.add(n.parent);
  }
  const links: Record<string, Link> = {};
  for (const id in doc.links) {
    const l = doc.links[id];
    if (!kill.has(id) && !kill.has(l.from) && !kill.has(l.to)) links[id] = l;
  }
  const strokes: Record<string, Stroke> = {};
  for (const id in doc.strokes) if (!kill.has(id)) strokes[id] = doc.strokes[id];
  const gone = new Set([...kill].filter((id) => doc.nodes[id]));
  let d: Doc = pruneSocial({ ...doc, nodes, links, strokes }, gone);
  const roots = new Set([...touched].filter((t) => nodes[t]).map((t) => rootOf(d, t).id));
  for (const r of roots) d = layoutTree(d, r);
  return d;
}

export function addLink(doc: Doc, from: string, to: string, color: number): [Doc, string | null] {
  if (from === to || !doc.nodes[from] || !doc.nodes[to]) return [doc, null];
  for (const id in doc.links) {
    const l = doc.links[id];
    if ((l.from === from && l.to === to) || (l.from === to && l.to === from)) return [doc, null];
  }
  const l: Link = { id: uid(), from, to, color };
  return [{ ...doc, links: { ...doc.links, [l.id]: l } }, l.id];
}

/**
 * Copy items from `src` into `dst`, offset by (dx, dy). Topics bring their
 * whole subtree. With `asSiblings`, a copied non-root topic stays attached to
 * its original parent (Ctrl+D); otherwise it becomes the root of a new map.
 */
export function cloneItems(src: Doc, dst: Doc, ids: string[], dx: number, dy: number, asSiblings: boolean): [Doc, string[]] {
  const nodeIds: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const n = src.nodes[id];
    if (!n || seen.has(id)) continue;
    seen.add(id);
    nodeIds.push(id);
    if (n.kind === 'topic') for (const d of descendants(src, id)) if (!seen.has(d)) (seen.add(d), nodeIds.push(d));
  }
  const map = new Map<string, string>();
  for (const id of nodeIds) map.set(id, uid());
  const nodes = { ...dst.nodes };
  const top: string[] = [];
  const reroot: string[] = [];
  const relayoutRoots = new Set<string>();
  for (const id of nodeIds) {
    const n = src.nodes[id];
    const nid = map.get(id)!;
    const isTop = !(n.parent && map.has(n.parent));
    let parent: string | null = n.parent && map.has(n.parent) ? map.get(n.parent)! : null;
    let rank = n.rank;
    if (isTop && asSiblings && n.parent && dst.nodes[n.parent]) {
      parent = n.parent;
      rank = (n.rank ?? 0) + 0.5;
      relayoutRoots.add(n.parent);
    } else if (isTop && n.kind === 'topic') reroot.push(nid);
    nodes[nid] = { ...n, id: nid, parent, rank, x: n.x + dx, y: n.y + dy, ...(isTop && !parent ? { side: undefined } : {}) };
    if (isTop) top.push(nid);
  }
  const links = { ...dst.links };
  for (const lid in src.links) {
    const l = src.links[lid];
    if (map.has(l.from) && map.has(l.to)) {
      const nl = { ...l, id: uid(), from: map.get(l.from)!, to: map.get(l.to)! };
      links[nl.id] = nl;
    }
  }
  const strokes = { ...dst.strokes };
  const newStrokes: string[] = [];
  for (const id of ids) {
    const s = src.strokes[id];
    if (!s) continue;
    const ns: Stroke = { ...s, id: uid(), pts: s.pts.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v)) };
    strokes[ns.id] = ns;
    newStrokes.push(ns.id);
  }
  let d: Doc = { ...dst, nodes, links, strokes };
  for (const nid of reroot) {
    d = remeasure(d, [nid, ...descendants(d, nid)]);
    d = layoutTree(d, nid);
  }
  for (const p of relayoutRoots) d = relayout(d, p);
  return [d, [...top, ...newStrokes]];
}

/* ---------------------------------------------------------------- geometry */

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const sbCache = new WeakMap<Stroke, Bounds>();
export function strokeBox(s: Stroke): Bounds {
  let b = sbCache.get(s);
  if (b) return b;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (let i = 0; i < s.pts.length; i += 3) {
    x0 = Math.min(x0, s.pts[i]);
    x1 = Math.max(x1, s.pts[i]);
    y0 = Math.min(y0, s.pts[i + 1]);
    y1 = Math.max(y1, s.pts[i + 1]);
  }
  const r = s.size / 2;
  b = { x0: x0 - r, y0: y0 - r, x1: x1 + r, y1: y1 + r };
  sbCache.set(s, b);
  return b;
}

export function distSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function strokeNear(s: Stroke, x: number, y: number, r: number) {
  const b = strokeBox(s);
  if (x < b.x0 - r || x > b.x1 + r || y < b.y0 - r || y > b.y1 + r) return false;
  const p = s.pts;
  if (p.length <= 3) return Math.hypot(x - p[0], y - p[1]) < r;
  for (let i = 3; i < p.length; i += 3) if (distSeg(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) < r) return true;
  return false;
}

export function docBounds(doc: Doc, only?: Set<string>): Bounds | null {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  const hid = hiddenSet(doc);
  for (const id in doc.nodes) {
    if ((only && !only.has(id)) || hid.has(id)) continue;
    const n = doc.nodes[id];
    x0 = Math.min(x0, n.x - n.w / 2);
    x1 = Math.max(x1, n.x + n.w / 2);
    y0 = Math.min(y0, n.y - n.h / 2);
    y1 = Math.max(y1, n.y + n.h / 2);
  }
  for (const id in doc.strokes) {
    if (only && !only.has(id)) continue;
    const b = strokeBox(doc.strokes[id]);
    x0 = Math.min(x0, b.x0);
    x1 = Math.max(x1, b.x1);
    y0 = Math.min(y0, b.y0);
    y1 = Math.max(y1, b.y1);
  }
  return x0 === Infinity ? null : { x0, y0, x1, y1 };
}

/* ---------------------------------------------------------------- clipboard */

export interface Payload {
  synapse: 1;
  nodes: CNode[];
  links: Link[];
  strokes: Stroke[];
}

export function makePayload(doc: Doc, ids: string[]): Payload {
  const nodeIds = new Set<string>();
  const strokes: Stroke[] = [];
  for (const id of ids) {
    const n = doc.nodes[id];
    if (n) {
      nodeIds.add(id);
      if (n.kind === 'topic') for (const d of descendants(doc, id)) nodeIds.add(d);
    } else if (doc.strokes[id]) strokes.push(doc.strokes[id]);
  }
  const nodes = [...nodeIds].map((id) => {
    const n = doc.nodes[id];
    return n.parent && !nodeIds.has(n.parent) ? { ...n, parent: null } : n;
  });
  const links = Object.values(doc.links).filter((l) => nodeIds.has(l.from) && nodeIds.has(l.to));
  return { synapse: 1, nodes, links, strokes };
}

export function payloadDoc(p: Payload): Doc {
  const d = emptyDoc();
  for (const n of p.nodes) d.nodes[n.id] = n;
  for (const l of p.links) d.links[l.id] = l;
  for (const s of p.strokes) d.strokes[s.id] = s;
  return d;
}

/* ---------------------------------------------------------------- validation */

const KINDS = new Set(['topic', 'rect', 'ellipse', 'diamond', 'sticky', 'text']);
const num = (v: unknown, f = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : f);

/** Defensive parsing for anything that comes from storage, files or URLs. */
export function sanitize(raw: unknown): Doc {
  const r = (raw ?? {}) as Partial<Doc>;
  const d = emptyDoc();
  for (const n of Object.values(r.nodes ?? {}) as CNode[]) {
    if (!n || typeof n.id !== 'string' || !KINDS.has(n.kind)) continue;
    d.nodes[n.id] = {
      id: n.id,
      kind: n.kind,
      x: num(n.x),
      y: num(n.y),
      w: Math.max(20, num(n.w, 160)),
      h: Math.max(20, num(n.h, 80)),
      text: typeof n.text === 'string' ? n.text.slice(0, 5000) : '',
      color: Math.abs(Math.round(num(n.color))) % 8,
      parent: typeof n.parent === 'string' ? n.parent : null,
      rank: num(n.rank),
      side: n.side === -1 ? -1 : n.side === 1 ? 1 : undefined,
      collapsed: !!n.collapsed,
      layout: n.layout === 'right' ? 'right' : undefined,
    };
    if (n.kind === 'topic') {
      const t = cleanTask(n.task);
      if (t) d.nodes[n.id].task = t;
    }
  }
  for (const l of Object.values(r.links ?? {}) as Link[])
    if (l && typeof l.id === 'string' && d.nodes[l.from] && d.nodes[l.to])
      d.links[l.id] = { id: l.id, from: l.from, to: l.to, color: Math.abs(Math.round(num(l.color))) % 8 };
  for (const s of Object.values(r.strokes ?? {}) as Stroke[])
    if (s && typeof s.id === 'string' && Array.isArray(s.pts) && s.pts.length >= 3)
      d.strokes[s.id] = {
        id: s.id,
        pts: s.pts.slice(0, 30000).map((v) => num(v)),
        color: Math.abs(Math.round(num(s.color))) % 8,
        size: Math.max(0.5, num(s.size, 4)),
      };
  for (const c of Object.values(r.comments ?? {})) {
    const x = cleanComment(c);
    if (x && d.nodes[x.node]) d.comments[x.id] = x;
  }
  for (const v of Object.values(r.votes ?? {})) {
    const x = cleanVote(v);
    if (x && d.nodes[x.node]) d.votes[x.id] = x;
  }
  return remeasureAll(d);
}
