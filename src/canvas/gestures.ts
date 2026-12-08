/** Pointer, wheel and touch handling — a small state machine per gesture. */
import { store } from '../core/store';
import { camera } from '../core/camera';
import * as D from '../core/doc';
import type { CNode, Kind, Stroke } from '../core/types';
import * as A from '../actions';
import { ix } from './interaction';
import { hitTest } from './hit';
import { R } from './renderer';
import { stopFollow } from '../collab/room';

type Pt = { x: number; y: number };
type G =
  | { t: 'pan'; lx: number; ly: number; hist: { x: number; y: number; t: number }[] }
  | { t: 'marquee'; x0: number; y0: number; base: string[] }
  | {
      t: 'move';
      sx: number;
      sy: number;
      wx: number;
      wy: number;
      ids: string[];
      orig: Map<string, Pt>;
      strokes: Map<string, Stroke>;
      moved: boolean;
      reparent: string | null;
      clickId: string | null;
      snap: boolean;
      dup: boolean;
    }
  | { t: 'resize'; id: string; c: number; orig: CNode }
  | { t: 'create'; kind: Kind; x0: number; y0: number; id: string | null; sx: number; sy: number }
  | { t: 'place'; kind: Kind; x: number; y: number }
  | { t: 'draft'; from: string; mode: 'link' | 'branch'; sx: number; sy: number; moved: boolean }
  | { t: 'pen'; last: { x: number; y: number; t: number }; p: number }
  | { t: 'erase'; changed: boolean }
  | { t: 'laser' };

const CURSORS: Partial<Record<string, string>> = {
  hand: 'grab',
  pen: 'crosshair',
  eraser: 'cell',
  laser: 'crosshair',
  rect: 'crosshair',
  ellipse: 'crosshair',
  diamond: 'crosshair',
  sticky: 'copy',
  topic: 'copy',
  text: 'text',
  link: 'alias',
};

export class Gestures {
  private g: G | null = null;
  private pts = new Map<number, Pt>();
  private pinch: { d: number; z: number; mx: number; my: number } | null = null;

  constructor(private el: HTMLCanvasElement) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.up);
    el.addEventListener('wheel', this.wheel, { passive: false });
    el.addEventListener('dblclick', this.dbl);
    el.addEventListener('contextmenu', this.prevent);
    el.addEventListener('pointerleave', this.leave);
  }

  destroy() {
    const el = this.el;
    el.removeEventListener('pointerdown', this.down);
    el.removeEventListener('pointermove', this.move);
    el.removeEventListener('pointerup', this.up);
    el.removeEventListener('pointercancel', this.up);
    el.removeEventListener('wheel', this.wheel);
    el.removeEventListener('dblclick', this.dbl);
    el.removeEventListener('contextmenu', this.prevent);
    el.removeEventListener('pointerleave', this.leave);
  }

  private prevent = (e: Event) => e.preventDefault();
  private leave = () => {
    if (!this.g) {
      ix.hover = null;
      ix.pointer = null;
    }
  };

  private sp(e: { clientX: number; clientY: number }): Pt {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private cursor(c: string) {
    if (this.el.style.cursor !== c) this.el.style.cursor = c;
  }

  /* ------------------------------------------------------------ down */

  private down = (e: PointerEvent) => {
    stopFollow();
    const s = this.sp(e);
    this.el.setPointerCapture(e.pointerId);
    this.pts.set(e.pointerId, s);
    if (store.ui.editing) A.finishEdit();
    if (this.pts.size === 2) {
      this.abort();
      const [a, b] = [...this.pts.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: camera.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      ix.busy = true;
      return;
    }
    if (this.pts.size > 2) return;
    camera.stop();
    const w = camera.toWorld(s.x, s.y);
    ix.pointer = w;
    const ui = store.ui;
    const tool = ui.tool;
    ix.busy = true;

    if (e.button === 1 || e.button === 2 || tool === 'hand' || ix.space) {
      this.g = { t: 'pan', lx: s.x, ly: s.y, hist: [{ ...s, t: e.timeStamp }] };
      this.cursor('grabbing');
      return;
    }
    switch (tool) {
      case 'pen':
        ix.pen = { pts: [w.x, w.y, e.pointerType === 'pen' ? e.pressure : 0.5], color: ui.color, size: ui.penSize / camera.z };
        this.g = { t: 'pen', last: { ...s, t: e.timeStamp }, p: 0.5 };
        return;
      case 'eraser':
        this.g = { t: 'erase', changed: false };
        this.erase(w);
        return;
      case 'laser':
        this.g = { t: 'laser' };
        ix.laser.push({ ...w, t: performance.now() });
        return;
      case 'rect':
      case 'ellipse':
      case 'diamond':
      case 'sticky':
        this.g = { t: 'create', kind: tool, x0: w.x, y0: w.y, id: null, sx: s.x, sy: s.y };
        return;
      case 'topic':
      case 'text':
        this.g = { t: 'place', kind: tool, x: w.x, y: w.y };
        return;
      case 'link': {
        const h = hitTest(w.x, w.y, camera.z, { handles: false });
        if (h?.t === 'node') {
          this.g = { t: 'draft', from: h.id, mode: 'link', sx: s.x, sy: s.y, moved: true };
          ix.draft = { from: h.id, ...w };
        } else this.g = { t: 'pan', lx: s.x, ly: s.y, hist: [{ ...s, t: e.timeStamp }] };
        return;
      }
    }

    const h = hitTest(w.x, w.y, camera.z);
    if (!h) {
      const base = e.shiftKey ? ui.selection : [];
      if (!e.shiftKey) store.select([]);
      this.g = { t: 'marquee', x0: w.x, y0: w.y, base };
      return;
    }
    if (h.t === 'plus') {
      this.g = { t: 'draft', from: h.id, mode: 'branch', sx: s.x, sy: s.y, moved: false };
      ix.draft = { from: h.id, ...w };
      return;
    }
    if (h.t === 'check') {
      A.cycleStatus(h.id);
      ix.busy = false;
      return;
    }
    if (h.t === 'vote') {
      A.toggleVote(h.id);
      ix.busy = false;
      return;
    }
    if (h.t === 'comment') {
      A.openThread(h.id);
      ix.busy = false;
      return;
    }
    if (h.t === 'badge') {
      A.toggleCollapse(h.id);
      ix.busy = false;
      return;
    }
    if (h.t === 'resize') {
      this.g = { t: 'resize', id: h.id, c: h.c, orig: store.doc.nodes[h.id] };
      ix.dragging = new Set([h.id]);
      return;
    }
    let sel = ui.selection;
    let clickId: string | null = null;
    if (e.shiftKey) {
      sel = sel.includes(h.id) ? sel.filter((i) => i !== h.id) : [...sel, h.id];
      store.select(sel);
      if (!sel.includes(h.id)) return;
    } else if (!sel.includes(h.id)) {
      sel = [h.id];
      store.select(sel);
    } else clickId = h.id;
    if (h.t === 'link') return;
    let dup = false;
    if (e.altKey) {
      const [d, ids] = D.cloneItems(store.doc, store.doc, sel, 0, 0, false);
      store.set(d, false);
      store.select(ids);
      sel = ids;
      dup = true;
    }
    this.startMove(w, s, sel, clickId, dup);
  };

  private startMove(w: Pt, s: Pt, sel: string[], clickId: string | null, dup: boolean) {
    const doc = store.doc;
    const ids = new Set<string>();
    const strokes = new Map<string, Stroke>();
    for (const id of sel) {
      const n = doc.nodes[id];
      if (n) {
        ids.add(id);
        if (n.kind === 'topic') for (const d of D.descendants(doc, id)) ids.add(d);
      } else if (doc.strokes[id]) strokes.set(id, doc.strokes[id]);
    }
    const orig = new Map<string, Pt>();
    for (const id of ids) orig.set(id, { x: doc.nodes[id].x, y: doc.nodes[id].y });
    const tops = sel.filter((id) => doc.nodes[id]?.kind === 'topic' && doc.nodes[id].parent);
    const reparent = sel.length === 1 && tops.length === 1 ? tops[0] : null;
    this.g = { t: 'move', sx: s.x, sy: s.y, wx: w.x, wy: w.y, ids: [...ids], orig, strokes, moved: false, reparent, clickId, snap: !reparent, dup };
  }

  /* ------------------------------------------------------------ move */

  private move = (e: PointerEvent) => {
    const s = this.sp(e);
    if (this.pts.has(e.pointerId)) this.pts.set(e.pointerId, s);
    const w = camera.toWorld(s.x, s.y);
    ix.pointer = w;

    if (this.pinch) {
      if (this.pts.size < 2) return;
      const [a, b] = [...this.pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mx = (a.x + b.x) / 2,
        my = (a.y + b.y) / 2;
      camera.pan(mx - this.pinch.mx, my - this.pinch.my);
      camera.setZoomAt(mx, my, (this.pinch.z * d) / this.pinch.d);
      this.pinch.mx = mx;
      this.pinch.my = my;
      return;
    }

    const g = this.g;
    if (!g) return this.hover(w);
    switch (g.t) {
      case 'pan':
        camera.pan(s.x - g.lx, s.y - g.ly);
        g.lx = s.x;
        g.ly = s.y;
        g.hist.push({ ...s, t: e.timeStamp });
        if (g.hist.length > 6) g.hist.shift();
        break;
      case 'marquee': {
        ix.marquee = { x0: g.x0, y0: g.y0, x1: w.x, y1: w.y };
        const x0 = Math.min(g.x0, w.x),
          x1 = Math.max(g.x0, w.x),
          y0 = Math.min(g.y0, w.y),
          y1 = Math.max(g.y0, w.y);
        const doc = store.doc;
        const hid = D.hiddenSet(doc);
        const out = new Set(g.base);
        for (const id in doc.nodes) {
          const n = doc.nodes[id];
          if (!hid.has(id) && n.x + n.w / 2 > x0 && n.x - n.w / 2 < x1 && n.y + n.h / 2 > y0 && n.y - n.h / 2 < y1) out.add(id);
        }
        for (const id in doc.strokes) {
          const b = D.strokeBox(doc.strokes[id]);
          if (b.x1 > x0 && b.x0 < x1 && b.y1 > y0 && b.y0 < y1) out.add(id);
        }
        store.select([...out]);
        break;
      }
      case 'move':
        this.doMove(g, s, w, e);
        break;
      case 'resize': {
        const o = g.orig;
        const [sx, sy] = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ][g.c];
        const ax = o.x - (sx * o.w) / 2,
          ay = o.y - (sy * o.h) / 2;
        let nw = Math.max(40, (w.x - ax) * sx),
          nh = Math.max(30, (w.y - ay) * sy);
        if (e.shiftKey) {
          const m = Math.max(nw / o.w, nh / o.h);
          nw = o.w * m;
          nh = o.h * m;
        }
        store.set(D.patch(store.doc, { [g.id]: { w: nw, h: nh, x: ax + (sx * nw) / 2, y: ay + (sy * nh) / 2 } }), false);
        break;
      }
      case 'create': {
        if (!g.id && Math.hypot(s.x - g.sx, s.y - g.sy) < 5) break;
        let dw = w.x - g.x0,
          dh = w.y - g.y0;
        if (e.shiftKey) {
          const m = Math.max(Math.abs(dw), Math.abs(dh));
          dw = Math.sign(dw || 1) * m;
          dh = Math.sign(dh || 1) * m;
        }
        const W = Math.max(30, Math.abs(dw)),
          H = Math.max(30, Math.abs(dh));
        const cx = g.x0 + (Math.sign(dw || 1) * W) / 2,
          cy = g.y0 + (Math.sign(dh || 1) * H) / 2;
        if (!g.id) {
          const n = A.makeNode(g.kind, cx, cy, W, H);
          g.id = n.id;
          ix.dragging = new Set([n.id]);
          store.set(D.withNode(store.doc, n), false);
          store.select([n.id]);
        } else store.set(D.patch(store.doc, { [g.id]: { x: cx, y: cy, w: W, h: H } }), false);
        break;
      }
      case 'draft': {
        ix.draft = { from: g.from, ...w };
        if (Math.hypot(s.x - g.sx, s.y - g.sy) > 5) g.moved = true;
        const h = hitTest(w.x, w.y, camera.z, { handles: false, exclude: new Set([g.from]) });
        ix.dropTarget = h?.t === 'node' ? h.id : null;
        break;
      }
      case 'pen': {
        const p = ix.pen!;
        const evs = e.getCoalescedEvents?.() ?? [e];
        for (const ev of evs.length ? evs : [e]) {
          const ss = this.sp(ev);
          const ww = camera.toWorld(ss.x, ss.y);
          const L = p.pts.length - 3;
          const dist = Math.hypot(ss.x - g.last.x, ss.y - g.last.y);
          if (Math.hypot(ww.x - p.pts[L], ww.y - p.pts[L + 1]) * camera.z < 1.5) continue;
          const v = dist / Math.max(1, ev.timeStamp - g.last.t);
          // real pressure for pens; otherwise simulate it from speed (fast = thin)
          const target = ev.pointerType === 'pen' && ev.pressure > 0 ? ev.pressure : Math.max(0.18, Math.min(1, 1.1 - v / 2.2));
          g.p = g.p * 0.65 + target * 0.35;
          p.pts.push(ww.x, ww.y, g.p);
          g.last = { ...ss, t: ev.timeStamp };
        }
        break;
      }
      case 'erase':
        this.erase(w);
        ix.eraser.push({ ...w, t: performance.now() });
        break;
      case 'laser':
        ix.laser.push({ ...w, t: performance.now() });
        break;
    }
  };

  private doMove(g: Extract<G, { t: 'move' }>, s: Pt, w: Pt, e: PointerEvent) {
    if (!g.moved && Math.hypot(s.x - g.sx, s.y - g.sy) < 3) return;
    if (!g.moved) {
      g.moved = true;
      ix.dragging = new Set(g.ids);
    }
    let dx = w.x - g.wx;
    let dy = w.y - g.wy;
    ix.guides = [];
    if (g.snap && !(e.ctrlKey || e.metaKey)) [dx, dy] = this.snap(g, dx, dy);
    const np: Record<string, Partial<CNode>> = {};
    for (const [id, o] of g.orig) np[id] = { x: o.x + dx, y: o.y + dy };
    let d = D.patch(store.doc, np);
    if (g.strokes.size) {
      const st = { ...d.strokes };
      for (const [id, s0] of g.strokes) st[id] = { ...s0, pts: s0.pts.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v)) };
      d = { ...d, strokes: st };
    }
    store.set(d, false);
    if (g.reparent) {
      const h = hitTest(w.x, w.y, camera.z, { handles: false, topicsOnly: true, exclude: new Set(g.ids) });
      ix.dropTarget = h?.t === 'node' ? h.id : null;
    }
  }

  /** Smart guides: snap edges/centers to nearby nodes in view. */
  private snap(g: Extract<G, { t: 'move' }>, dx: number, dy: number): [number, number] {
    const doc = store.doc;
    const th = 6 / camera.z;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const [id, o] of g.orig) {
      const n = doc.nodes[id];
      if (!n) continue;
      x0 = Math.min(x0, o.x - n.w / 2);
      x1 = Math.max(x1, o.x + n.w / 2);
      y0 = Math.min(y0, o.y - n.h / 2);
      y1 = Math.max(y1, o.y + n.h / 2);
    }
    if (x0 === Infinity) return [dx, dy];
    const mx = [x0, (x0 + x1) / 2, x1].map((v) => v + dx);
    const my = [y0, (y0 + y1) / 2, y1].map((v) => v + dy);
    let bx = { d: th, off: 0, v: 0, o: null as CNode | null };
    let by = { d: th, off: 0, v: 0, o: null as CNode | null };
    const hid = D.hiddenSet(doc);
    const moving = new Set(g.ids);
    const vw = camera.w / camera.z,
      vh = camera.h / camera.z;
    for (const id in doc.nodes) {
      const n = doc.nodes[id];
      if (moving.has(id) || hid.has(id)) continue;
      if (Math.abs(n.x - camera.x) > vw || Math.abs(n.y - camera.y) > vh) continue;
      const ox = [n.x - n.w / 2, n.x, n.x + n.w / 2];
      const oy = [n.y - n.h / 2, n.y, n.y + n.h / 2];
      for (const a of mx)
        for (const b of ox) {
          const dd = Math.abs(b - a);
          if (dd < bx.d) bx = { d: dd, off: b - a, v: b, o: n };
        }
      for (const a of my)
        for (const b of oy) {
          const dd = Math.abs(b - a);
          if (dd < by.d) by = { d: dd, off: b - a, v: b, o: n };
        }
    }
    if (bx.o) dx += bx.off;
    if (by.o) dy += by.off;
    if (bx.o) {
      const o = bx.o;
      ix.guides.push({ x1: bx.v, y1: Math.min(y0 + dy, o.y - o.h / 2) - 12, x2: bx.v, y2: Math.max(y1 + dy, o.y + o.h / 2) + 12 });
    }
    if (by.o) {
      const o = by.o;
      ix.guides.push({ x1: Math.min(x0 + dx, o.x - o.w / 2) - 12, y1: by.v, x2: Math.max(x1 + dx, o.x + o.w / 2) + 12, y2: by.v });
    }
    return [dx, dy];
  }

  private erase(w: Pt) {
    const doc = store.doc;
    const r = 9 / camera.z;
    const kill: string[] = [];
    for (const id in doc.strokes) {
      const s = doc.strokes[id];
      if (D.strokeNear(s, w.x, w.y, r + s.size / 2)) kill.push(id);
    }
    if (!kill.length) return;
    const st = { ...doc.strokes };
    for (const k of kill) delete st[k];
    store.set({ ...doc, strokes: st }, false);
    if (this.g?.t === 'erase') this.g.changed = true;
  }

  private hover(w: Pt) {
    const tool = store.ui.tool;
    if (ix.space) return this.cursor('grab');
    if (tool !== 'select') {
      ix.hover = null;
      ix.hoverHandle = null;
      return this.cursor(CURSORS[tool] ?? 'default');
    }
    const h = hitTest(w.x, w.y, camera.z);
    ix.hover = h && (h.t === 'node' || h.t === 'badge' || h.t === 'check' || h.t === 'vote' || h.t === 'comment') ? h.id : null;
    ix.hoverHandle = h && (h.t === 'plus' || h.t === 'badge' || h.t === 'resize') ? h.t : null;
    this.cursor(
      !h
        ? 'default'
        : h.t === 'plus'
          ? 'crosshair'
          : h.t === 'badge' || h.t === 'check' || h.t === 'vote' || h.t === 'comment'
            ? 'pointer'
            : h.t === 'resize'
              ? h.c % 2 === 0
                ? 'nwse-resize'
                : 'nesw-resize'
              : 'move',
    );
  }

  /* ------------------------------------------------------------ up */

  private up = (e: PointerEvent) => {
    this.pts.delete(e.pointerId);
    if (this.pinch) {
      if (this.pts.size < 2) this.pinch = null;
      if (!this.pts.size) ix.busy = false;
      return;
    }
    const g = this.g;
    this.g = null;
    ix.busy = false;
    if (!g) return;
    const s = this.sp(e);
    const w = camera.toWorld(s.x, s.y);
    switch (g.t) {
      case 'pan': {
        this.cursor(store.ui.tool === 'hand' || ix.space ? 'grab' : 'default');
        const h = g.hist;
        const a = h[0],
          b = h[h.length - 1];
        const dt = (b.t - a.t) / 1000;
        if (h.length > 2 && dt > 0 && e.timeStamp - b.t < 80) {
          const cap = 5000;
          camera.vx = Math.max(-cap, Math.min(cap, (b.x - a.x) / dt));
          camera.vy = Math.max(-cap, Math.min(cap, (b.y - a.y) / dt));
        }
        break;
      }
      case 'marquee':
        ix.marquee = null;
        break;
      case 'move': {
        ix.dragging = new Set();
        ix.guides = [];
        const target = ix.dropTarget;
        ix.dropTarget = null;
        if (!g.moved) {
          if (g.dup) store.revert();
          else if (g.clickId && store.ui.selection.length > 1 && !e.shiftKey) store.select([g.clickId]);
          break;
        }
        let d = store.doc;
        let changed = g.dup || g.strokes.size > 0;
        if (g.reparent && target) {
          const r = D.reparent(d, g.reparent, target);
          if (r !== d) (d = r), (changed = true);
        }
        const roots = new Set<string>();
        for (const id of g.ids) {
          const n = d.nodes[id];
          if (n?.kind !== 'topic' || !n.parent) {
            if (n) changed = true;
            continue;
          }
          roots.add(D.rootOf(d, id).id);
        }
        for (const r of roots) d = D.layoutTree(d, r);
        // a branch dropped on nothing springs back home without leaving a history entry
        if (changed) store.set(d, true);
        else store.revert();
        break;
      }
      case 'resize':
        ix.dragging = new Set();
        store.commit();
        break;
      case 'create': {
        ix.dragging = new Set();
        let id = g.id;
        if (!id) {
          const n = A.makeNode(g.kind, g.x0, g.y0);
          store.set(D.withNode(store.doc, n), false);
          id = n.id;
        }
        store.setUI({ tool: 'select' });
        if (g.kind === 'sticky') A.startEdit(id, null, false);
        else {
          store.select([id]);
          store.commit();
        }
        break;
      }
      case 'place': {
        const n = A.makeNode(g.kind, g.x, g.y);
        store.set(D.withNode(store.doc, n), false);
        A.startEdit(n.id, null, true);
        break;
      }
      case 'draft': {
        const target = ix.dropTarget;
        ix.draft = null;
        ix.dropTarget = null;
        if (g.mode === 'link') {
          if (target) A.addLink(g.from, target);
          break;
        }
        if (target && g.moved) {
          A.addLink(g.from, target);
          break;
        }
        const [d, nid] = D.addChild(store.doc, g.from);
        if (g.moved) R.current?.spawn.set(nid, w);
        store.set(d, false);
        A.startEdit(nid, null, true);
        break;
      }
      case 'pen': {
        const p = ix.pen;
        ix.pen = null;
        if (!p) break;
        const st: Stroke = { id: D.uid(), pts: p.pts.map((v) => Math.round(v * 100) / 100), color: p.color, size: p.size };
        store.set({ ...store.doc, strokes: { ...store.doc.strokes, [st.id]: st } });
        break;
      }
      case 'erase':
        if (g.changed) store.commit();
        break;
      case 'laser':
        break;
    }
  };

  /** A second finger landed: settle whatever the first one was doing. */
  private abort() {
    const g = this.g;
    this.g = null;
    ix.dragging = new Set();
    ix.guides = [];
    ix.marquee = null;
    ix.draft = null;
    ix.dropTarget = null;
    ix.pen = null;
    if (g && g.t !== 'pan') store.revert();
  }

  /* ------------------------------------------------------------ wheel & dbl */

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    stopFollow();
    const s = this.sp(e);
    let dx = e.deltaX,
      dy = e.deltaY;
    if (e.deltaMode === 1) (dx *= 18), (dy *= 18);
    // mouse wheels move in big integer notches; trackpads in small fractional steps
    const notch = e.deltaMode === 1 || (dx === 0 && Math.abs(dy) >= 50 && Number.isInteger(dy));
    if (e.ctrlKey || e.metaKey || (notch && !e.shiftKey)) {
      const k = notch && !e.ctrlKey ? 0.0016 : 0.011;
      camera.zoomBy(s.x, s.y, Math.exp(-dy * k));
    } else {
      if (e.shiftKey && !dx) (dx = dy), (dy = 0);
      camera.stop();
      camera.pan(-dx, -dy);
    }
  };

  private dbl = (e: MouseEvent) => {
    if (store.ui.tool !== 'select') return;
    const s = this.sp(e);
    const w = camera.toWorld(s.x, s.y);
    const h = hitTest(w.x, w.y, camera.z, { handles: false });
    if (h?.t === 'node') return A.startEdit(h.id);
    if (!h) A.newTopicAt(w.x, w.y);
  };
}
