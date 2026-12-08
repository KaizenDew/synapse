/**
 * The renderer: a single Canvas2D, an always-on rAF loop, and a spring
 * simulation per node. The document only stores *targets*; every node's
 * on-screen position, size and presence chase those targets with damped
 * springs. That one decision is why layout changes, undo, collapsing and
 * time travel all animate without any animation code of their own.
 */
import { store } from '../core/store';
import { camera } from '../core/camera';
import { THEME, hue, mix, rgba, type Palette } from '../core/colors';
import { FONT, checkW, fontOf, placeholder, spec, wrap } from '../core/text';
import { fmtDate, initials, nameColor, overdue, progress } from '../core/tasks';
import { room, tickPeers } from '../collab/room';
import { depthMap, docBounds, hiddenSet, kids, kidsMap, rootOf, strokeBox, descendants } from '../core/doc';
import { pathOf, strokePath } from '../core/freehand';
import type { CNode, Theme } from '../core/types';
import { ix } from './interaction';
import { badgePos, commentBox, CORNERS, plusPos, showsThread, showsVote, sideOf, SOCIAL_Z, voteBox } from './hit';
import { threads, votes } from '../core/social';
import { branchPts, linkGeom, qpt, tilt, type Box } from './geometry';

export interface Anim {
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  vw: number;
  vh: number;
  a: number;
  va: number;
  delay: number;
  depth: number;
  n: CNode;
  gone: boolean;
  hidden: boolean;
}

interface Cam {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  dpr: number;
}

function sp(x: number, v: number, t: number, K: number, D: number, dt: number): [number, number] {
  v += (K * (t - x) - D * v) * dt;
  return [x + v * dt, v];
}

function rnd(a: number, b: number, i: number) {
  let h = Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(i, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const box = (a: Anim): Box => ({ x: a.x, y: a.y, w: a.w, h: a.h, kind: a.n.kind });

export const R: { current: Renderer | null } = { current: null };

export class Renderer {
  ctx: CanvasRenderingContext2D;
  anims = new Map<string, Anim>();
  spawn = new Map<string, { x: number; y: number }>();
  dpr = 1;
  w = 1;
  h = 1;
  time = 0;
  private last = 0;
  private raf = 0;
  private epoch = -1;
  private bloom = false;
  mini: HTMLCanvasElement | null = null;
  private sparks: { x: number; y: number; vx: number; vy: number; t: number; c: string }[] = [];
  miniFrozen = false;
  miniMap = { s: 1, ox: 0, oy: 0, bx: 0, by: 0 };
  private cam: Cam = { x: 0, y: 0, z: 1, w: 1, h: 1, dpr: 1 };
  private pathCache: { sel: string[] | null; nodes: object | null; map: Map<string, number>; len: number } = {
    sel: null,
    nodes: null,
    map: new Map(),
    len: 0,
  };

  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.raf = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.raf);
  }

  resize(w: number, h: number) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    camera.w = this.w;
    camera.h = this.h;
  }

  private tick = (now: number) => {
    const dt = this.last ? Math.min((now - this.last) / 1000, 1 / 30) : 1 / 60;
    this.last = now;
    this.time += dt;
    camera.update(dt);
    tickPeers(dt);
    this.step(dt);
    this.drawScene(this.ctx, { x: camera.x, y: camera.y, z: camera.z, w: this.w, h: this.h, dpr: this.dpr }, true);
    if (this.mini) this.drawMini();
    this.raf = requestAnimationFrame(this.tick);
  };

  /* ------------------------------------------------------------ physics */

  private step(dt: number) {
    const doc = store.doc;
    if (store.epoch !== this.epoch) {
      this.epoch = store.epoch;
      this.anims.clear();
      this.bloom = true;
    }
    const hid = hiddenSet(doc);
    const dm = depthMap(doc);
    const bloom = this.bloom && Object.keys(doc.nodes).length > 0;
    if (bloom) this.bloom = false;
    for (const id in doc.nodes) {
      const n = doc.nodes[id];
      const hidden = hid.has(id);
      const depth = dm.get(id) ?? 0;
      let a = this.anims.get(id);
      if (!a) {
        let sx = n.x,
          sy = n.y;
        const s = this.spawn.get(id);
        const pa = n.parent ? this.anims.get(n.parent) : undefined;
        if (s) {
          sx = s.x;
          sy = s.y;
          this.spawn.delete(id);
        } else if (bloom && n.parent) {
          const r = rootOf(doc, id);
          sx = r.x;
          sy = r.y;
        } else if (pa) {
          sx = pa.x;
          sy = pa.y;
        }
        a = {
          x: sx,
          y: sy,
          w: n.w,
          h: n.h,
          vx: 0,
          vy: 0,
          vw: 0,
          vh: 0,
          a: 0,
          va: 0,
          delay: bloom ? 0.15 + depth * 0.16 + Math.random() * 0.08 + (n.kind === 'topic' ? 0 : 0.7) : 0,
          depth,
          n,
          gone: false,
          hidden,
        };
        this.anims.set(id, a);
      }
      a.n = n;
      a.gone = false;
      a.hidden = hidden;
      a.depth = depth;
      if (a.delay > 0) {
        a.delay -= dt;
        continue;
      }
      if (ix.dragging.has(id)) {
        a.x = n.x;
        a.y = n.y;
        a.w = n.w;
        a.h = n.h;
        a.vx = a.vy = a.vw = a.vh = 0;
      } else {
        [a.x, a.vx] = sp(a.x, a.vx, n.x, 190, 23, dt);
        [a.y, a.vy] = sp(a.y, a.vy, n.y, 190, 23, dt);
        [a.w, a.vw] = sp(a.w, a.vw, n.w, 420, 38, dt);
        [a.h, a.vh] = sp(a.h, a.vh, n.h, 420, 38, dt);
      }
      [a.a, a.va] = sp(a.a, a.va, hidden ? 0 : 1, 260, hidden ? 32 : 16, dt);
    }
    for (const [id, a] of this.anims)
      if (!doc.nodes[id]) {
        a.gone = true;
        [a.a, a.va] = sp(a.a, a.va, 0, 340, 30, dt);
        if (a.a < 0.02) this.anims.delete(id);
      }
  }

  /** True while anything is still visibly moving (used by the exporter). */
  settle() {
    for (const a of this.anims.values()) {
      a.x = a.n.x;
      a.y = a.n.y;
      a.w = a.n.w;
      a.h = a.n.h;
      a.a = a.hidden ? 0 : 1;
      a.delay = 0;
    }
  }

  /* ------------------------------------------------------------ scene */

  drawScene(ctx: CanvasRenderingContext2D, cam: Cam, live: boolean) {
    this.cam = cam;
    const theme = store.ui.theme;
    const T = THEME[theme];
    const { z, w, h, dpr } = cam;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = T.bg;
    ctx.fillRect(0, 0, w, h);
    if (live) {
      const g = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.45, Math.max(w, h) * 0.75);
      g.addColorStop(0, T.bg2);
      g.addColorStop(1, T.bg);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      if (theme === 'dark') this.stars(ctx, cam);
      this.grid(ctx, cam, T);
    }

    const ox = w / 2 - cam.x * z;
    const oy = h / 2 - cam.y * z;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * ox, dpr * oy);
    const m = 80 / z;
    const vx0 = cam.x - w / 2 / z - m,
      vx1 = cam.x + w / 2 / z + m,
      vy0 = cam.y - h / 2 / z - m,
      vy1 = cam.y + h / 2 / z + m;
    const vis = (a: Anim) => a.x + a.w / 2 > vx0 && a.x - a.w / 2 < vx1 && a.y + a.h / 2 > vy0 && a.y - a.h / 2 < vy1;
    const doc = store.doc;
    const ui = store.ui;
    const path = this.selectionPath();
    const focus = path.len > 0;

    // 1. free shapes (bottom layer)
    for (const a of this.anims.values()) if (a.n.kind !== 'topic' && vis(a)) this.node(ctx, a, T, theme, z, live && ui.editing === a.n.id);

    // 2. branches
    for (const a of this.anims.values()) {
      const n = a.n;
      if (n.kind !== 'topic' || !n.parent) continue;
      const p = this.anims.get(n.parent);
      if (!p) continue;
      const al = Math.min(Math.max(0, Math.min(1, a.a)), Math.max(0, Math.min(1, p.a)));
      if (al < 0.02) continue;
      if (Math.max(a.x, p.x) < vx0 || Math.min(a.x, p.x) > vx1 || Math.max(a.y, p.y) < vy0 || Math.min(a.y, p.y) > vy1) continue;
      const onPath = path.map.get(n.id);
      this.branch(ctx, p, a, theme, al * (focus && onPath === undefined ? 0.62 : 1), onPath, path.len, z);
    }

    // 3. connectors
    for (const id in doc.links) {
      const l = doc.links[id];
      const a = this.anims.get(l.from);
      const b = this.anims.get(l.to);
      if (!a || !b) continue;
      const al = Math.min(1, Math.max(0, Math.min(a.a, b.a)));
      if (al < 0.02) continue;
      this.link(ctx, a, b, hue(l.color, theme), al, live && ui.selection.includes(id), z);
    }

    // 4. topics
    for (const a of this.anims.values()) if (a.n.kind === 'topic' && vis(a)) this.node(ctx, a, T, theme, z, live && ui.editing === a.n.id);

    // 5. comment bubbles and vote pills, above the shapes they belong to
    if (z > SOCIAL_Z) for (const a of this.anims.values()) if (vis(a)) this.social(ctx, a, T, theme);

    // 6. ink
    for (const id in doc.strokes) {
      const s = doc.strokes[id];
      const b = strokeBox(s);
      if (b.x1 < vx0 || b.x0 > vx1 || b.y1 < vy0 || b.y0 > vy1) continue;
      ctx.globalAlpha = 1;
      ctx.fillStyle = hue(s.color, theme);
      ctx.fill(pathOf(s));
    }

    if (live) this.overlays(ctx, z, T, theme);
  }

  private selectionPath() {
    const pc = this.pathCache;
    const sel = store.ui.selection;
    const doc = store.doc;
    if (pc.sel === sel && pc.nodes === doc.nodes) return pc;
    pc.sel = sel;
    pc.nodes = doc.nodes;
    pc.map = new Map();
    pc.len = 0;
    const first = sel.length === 1 ? doc.nodes[sel[0]] : undefined;
    if (first?.kind === 'topic' && first.parent) {
      const chain: string[] = [];
      let n: CNode | undefined = first;
      while (n && n.parent && doc.nodes[n.parent]) {
        chain.push(n.id);
        n = doc.nodes[n.parent];
      }
      chain.reverse().forEach((id, i) => pc.map.set(id, i));
      pc.len = chain.length;
    }
    return pc;
  }

  private stars(ctx: CanvasRenderingContext2D, cam: Cam) {
    const tile = 260;
    const sx = -cam.x * 0.12 * Math.min(1, cam.z + 0.3);
    const sy = -cam.y * 0.12 * Math.min(1, cam.z + 0.3);
    const tx0 = Math.floor(-sx / tile) - 1;
    const ty0 = Math.floor(-sy / tile) - 1;
    const tx1 = tx0 + Math.ceil(cam.w / tile) + 2;
    const ty1 = ty0 + Math.ceil(cam.h / tile) + 2;
    for (let tx = tx0; tx <= tx1; tx++)
      for (let ty = ty0; ty <= ty1; ty++)
        for (let i = 0; i < 4; i++) {
          const r1 = rnd(tx, ty, i * 3 + 1);
          const r2 = rnd(tx, ty, i * 3 + 2);
          const r3 = rnd(tx, ty, i * 3 + 3);
          const x = tx * tile + r1 * tile + sx;
          const y = ty * tile + r2 * tile + sy;
          const tw = 0.55 + 0.45 * Math.sin(this.time * (0.6 + r3 * 1.8) + r1 * 20);
          ctx.globalAlpha = (0.12 + r3 * 0.5) * tw;
          ctx.fillStyle = r3 > 0.85 ? '#c6f36b' : '#c9d2ff';
          const s = r3 > 0.9 ? 1.8 : 1.1;
          ctx.fillRect(x, y, s, s);
        }
    ctx.globalAlpha = 1;
  }

  private grid(ctx: CanvasRenderingContext2D, cam: Cam, T: Palette) {
    const z = cam.z;
    let s = 24;
    while (s * z < 18) s *= 2;
    while (s * z >= 36) s /= 2;
    const t = (s * z - 18) / 18; // 0..1 — fine level fades in as you zoom
    const draw = (step: number, alpha: number, size: number) => {
      if (alpha < 0.02) return;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = T.dot;
      const x0 = Math.floor((cam.x - cam.w / 2 / z) / step) * step;
      const y0 = Math.floor((cam.y - cam.h / 2 / z) / step) * step;
      for (let wx = x0; (wx - cam.x) * z + cam.w / 2 < cam.w + step * z; wx += step) {
        const px = (wx - cam.x) * z + cam.w / 2;
        for (let wy = y0; (wy - cam.y) * z + cam.h / 2 < cam.h + step * z; wy += step) {
          const py = (wy - cam.y) * z + cam.h / 2;
          ctx.fillRect(px - size / 2, py - size / 2, size, size);
        }
      }
    };
    draw(s, t, 1.3);
    draw(s * 2, 1, 1.6);
    ctx.globalAlpha = 1;
  }

  /* ------------------------------------------------------------ nodes */

  private node(ctx: CanvasRenderingContext2D, a: Anim, T: Palette, theme: Theme, z: number, editing: boolean) {
    const n = a.n;
    const al = Math.max(0, Math.min(1, a.a));
    if (al < 0.01 || a.w < 1) return;
    const s = Math.max(0.001, a.a);
    const col = hue(n.color, theme);
    const k = z * this.cam.dpr; // shadow units are device pixels
    const hover = ix.hover === n.id;
    const depth = a.depth;
    ctx.save();
    ctx.globalAlpha = al;
    ctx.translate(a.x, a.y);
    if (s !== 1) ctx.scale(s, s);
    const w = a.w,
      h = a.h,
      hw = w / 2,
      hh = h / 2;
    let textColor = T.text;
    ctx.beginPath();
    const shape = () => {
      ctx.fillStyle = T.node;
      ctx.globalAlpha = al * (theme === 'dark' ? 0.55 : 0.75);
      ctx.fill();
      ctx.globalAlpha = al;
      ctx.fillStyle = rgba(col, theme === 'dark' ? 0.1 : 0.08);
      ctx.fill();
      ctx.lineWidth = hover ? 2.4 : 1.7;
      ctx.strokeStyle = col;
      ctx.stroke();
    };
    switch (n.kind) {
      case 'topic':
        if (depth === 0) {
          ctx.roundRect(-hw, -hh, w, h, Math.min(hh, 24));
          ctx.shadowColor = rgba(col, theme === 'dark' ? 0.5 : 0.35);
          ctx.shadowBlur = (hover ? 70 : 46) * k;
          const g = ctx.createLinearGradient(-hw, -hh, hw, hh);
          g.addColorStop(0, mix(col, '#ffffff', theme === 'dark' ? 0.18 : 0));
          g.addColorStop(1, mix(col, theme === 'dark' ? '#3aa0ff' : '#000000', theme === 'dark' ? 0.18 : 0.25));
          ctx.fillStyle = g;
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.lineWidth = 1;
          ctx.strokeStyle = 'rgba(255,255,255,0.4)';
          ctx.stroke();
          textColor = T.ink;
        } else if (depth === 1) {
          ctx.roundRect(-hw, -hh, w, h, 13);
          if (hover) {
            ctx.shadowColor = rgba(col, 0.4);
            ctx.shadowBlur = 24 * k;
          }
          ctx.fillStyle = T.node;
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.fillStyle = rgba(col, theme === 'dark' ? 0.13 : 0.1);
          ctx.fill();
          ctx.lineWidth = hover ? 2.4 : 1.6;
          ctx.strokeStyle = col;
          ctx.stroke();
        } else {
          ctx.roundRect(-hw, -hh, w, h, 10);
          ctx.fillStyle = T.node;
          ctx.fill();
          ctx.lineWidth = hover ? 1.8 : 1.1;
          ctx.strokeStyle = rgba(col, hover ? 0.95 : 0.45);
          ctx.stroke();
        }
        break;
      case 'rect':
        ctx.roundRect(-hw, -hh, w, h, 12);
        shape();
        break;
      case 'ellipse':
        ctx.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
        shape();
        break;
      case 'diamond':
        ctx.moveTo(0, -hh);
        ctx.lineTo(hw, 0);
        ctx.lineTo(0, hh);
        ctx.lineTo(-hw, 0);
        ctx.closePath();
        ctx.lineJoin = 'round';
        shape();
        break;
      case 'sticky': {
        ctx.rotate(tilt(n.id));
        const f = Math.min(26, w * 0.15, h * 0.15);
        ctx.moveTo(-hw, -hh);
        ctx.lineTo(hw, -hh);
        ctx.lineTo(hw, hh - f);
        ctx.lineTo(hw - f, hh);
        ctx.lineTo(-hw, hh);
        ctx.closePath();
        ctx.shadowColor = T.shadow;
        ctx.shadowBlur = (hover ? 40 : 26) * k;
        ctx.shadowOffsetY = (hover ? 14 : 9) * k;
        ctx.fillStyle = mix(col, '#ffffff', theme === 'dark' ? 0.12 : 0.6);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
        ctx.beginPath();
        ctx.moveTo(hw, hh - f);
        ctx.lineTo(hw - f, hh - f);
        ctx.lineTo(hw - f, hh);
        ctx.closePath();
        ctx.fillStyle = 'rgba(0,0,0,0.16)';
        ctx.fill();
        textColor = '#16171d';
        break;
      }
      case 'text':
        textColor = n.color === 7 ? T.text : hue(n.color, theme);
        break;
    }
    if (ix.dropTarget === n.id) {
      ctx.beginPath();
      ctx.roundRect(-hw - 6, -hh - 6, w + 12, h + 12, 16);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = T.accent;
      ctx.shadowColor = T.accent;
      ctx.shadowBlur = 24 * k;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    const task = n.kind === 'topic' && n.task ? n.task : null;
    if (task) {
      const sp = spec('topic', depth);
      const cw = checkW(sp);
      const r = sp.size * 0.52;
      const cx = -hw + sp.px + r - 2;
      const done = task.status === 'done';
      const cc = depth === 0 ? textColor : col;
      ctx.lineWidth = Math.max(1.4, sp.size * 0.1);
      ctx.strokeStyle = cc;
      ctx.beginPath();
      ctx.arc(cx, 0, r, 0, Math.PI * 2);
      if (done) {
        ctx.fillStyle = cc;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.48, 0.02 * r);
        ctx.lineTo(cx - r * 0.12, r * 0.38);
        ctx.lineTo(cx + r * 0.5, -r * 0.36);
        ctx.strokeStyle = depth === 0 ? hue(n.color, theme) : T.node;
        ctx.lineWidth = Math.max(1.6, sp.size * 0.13);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      } else {
        ctx.globalAlpha = al * (hover ? 1 : 0.8);
        ctx.stroke();
        if (task.status === 'doing') {
          ctx.beginPath();
          ctx.moveTo(cx, 0);
          ctx.arc(cx, 0, r * 0.62, -Math.PI / 2, Math.PI / 2);
          ctx.closePath();
          ctx.fillStyle = cc;
          ctx.fill();
        }
        ctx.globalAlpha = al;
      }
      if (!editing) {
        ctx.save();
        ctx.translate(cw / 2, 0);
        if (done) ctx.globalAlpha = al * 0.55;
        this.text(ctx, n, depth, w - cw, h, textColor, T, z, done);
        ctx.restore();
      }
    } else if (!editing) this.text(ctx, n, depth, w, h, textColor, T, z);
    if (n.kind === 'topic' && z > 0.3) this.badges(ctx, n, hw, hh, theme, T);
    ctx.restore();
  }

  /** Little tabs on a topic's top edge: progress of the tasks below it, the assignee, the due date. */
  private badges(ctx: CanvasRenderingContext2D, n: CNode, hw: number, hh: number, theme: Theme, T: Palette) {
    const prog = progress(store.doc).get(n.id);
    const t = n.task;
    if (!prog && !t?.owner && !t?.due) return;
    const H = 18;
    let x = hw - 10;
    const th = threads(store.doc).get(n.id);
    if (th && showsThread(th.resolved)) {
      const cb = commentBox({ w: hw * 2, h: hh * 2 }, th.list.length);
      x = cb.x - cb.w / 2 - 4;
    }
    const y = -hh - H / 2;
    const bg = theme === 'dark' ? '#171a26' : '#fffdf8';
    ctx.font = `600 10.5px ${FONT}`;
    ctx.textBaseline = 'middle';
    const pill = (wd: number, stroke: string) => {
      x -= wd;
      ctx.beginPath();
      ctx.roundRect(x, y, wd, H, H / 2);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = stroke;
      ctx.stroke();
      const x0 = x;
      x -= 4;
      return x0;
    };
    if (t?.owner) {
      const me = room.me.name === t.owner ? room.me : [...room.peers.values()].find((p) => p.name === t.owner);
      const c = hue(me ? me.color : nameColor(t.owner), theme);
      x -= H;
      ctx.beginPath();
      ctx.arc(x + H / 2, y + H / 2, H / 2, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = bg;
      ctx.stroke();
      ctx.fillStyle = theme === 'dark' ? '#0b0c10' : '#fff';
      ctx.textAlign = 'center';
      ctx.font = `700 8.5px ${FONT}`;
      ctx.fillText(initials(t.owner), x + H / 2, y + H / 2 + 0.5);
      ctx.font = `600 10.5px ${FONT}`;
      x -= 4;
    }
    if (t?.due) {
      const late = overdue(t);
      const label = fmtDate(t.due);
      const c = late ? (theme === 'dark' ? '#ff7088' : '#cf2a4a') : t.status === 'done' ? T.dim : T.text;
      const x0 = pill(ctx.measureText(label).width + 16, late ? c : rgba(T.text, 0.18));
      ctx.fillStyle = c;
      ctx.textAlign = 'left';
      ctx.fillText(label, x0 + 8, y + H / 2 + 0.5);
    }
    if (prog) {
      const label = `${prog.done}/${prog.total}`;
      const tw = ctx.measureText(label).width;
      const col = hue(n.color, theme);
      const x0 = pill(tw + 31, rgba(col, 0.55));
      const cx = x0 + 11,
        cy = y + H / 2,
        r = 5;
      ctx.lineWidth = 2;
      ctx.strokeStyle = rgba(col, 0.25);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      if (prog.done) {
        ctx.strokeStyle = col;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * prog.done) / prog.total);
        ctx.stroke();
      }
      ctx.fillStyle = prog.done === prog.total ? col : T.text;
      ctx.textAlign = 'left';
      ctx.fillText(label, x0 + 21, cy + 0.5);
    }
  }

  private pops = new Map<string, number>();
  /** A little bounce on a vote pill when someone votes. */
  pop(id: string) {
    this.pops.set(id, performance.now());
  }

  private social(ctx: CanvasRenderingContext2D, a: Anim, T: Palette, theme: Theme) {
    const n = a.n;
    const doc = store.doc;
    const th = threads(doc).get(n.id);
    const vs = n.kind === 'text' ? undefined : votes(doc).get(n.id);
    const count = vs?.length ?? 0;
    const showV = n.kind !== 'text' && showsVote(count);
    const showT = !!th && showsThread(th.resolved);
    if (!showV && !showT) return;
    const al = Math.max(0, Math.min(1, a.a));
    if (al < 0.05) return;
    const dark = theme === 'dark';
    const bg = dark ? '#171a26' : '#fffdf8';
    const ink = dark ? '#0b0c10' : '#ffffff';
    ctx.save();
    ctx.globalAlpha = al;
    ctx.translate(a.x, a.y);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    if (showT && th) {
      const b = commentBox(a, th.list.length);
      const x0 = b.x - b.w / 2,
        y0 = b.y - b.h / 2;
      const last = th.list[th.list.length - 1];
      const c = th.resolved ? T.dim : hue(last.color, theme);
      ctx.beginPath();
      ctx.roundRect(x0, y0, b.w, b.h, [b.h / 2, b.h / 2, b.h / 2, 3]);
      ctx.shadowColor = 'rgba(0,0,0,0.25)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = th.resolved ? bg : c;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      if (th.resolved) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = rgba(T.text, 0.25);
        ctx.stroke();
      }
      // a tiny speech glyph, then the count
      const gx = x0 + 9,
        gy = b.y;
      ctx.beginPath();
      ctx.roundRect(gx - 4.5, gy - 3.5, 9, 6.5, 2);
      ctx.moveTo(gx - 2.5, gy + 3);
      ctx.lineTo(gx - 3.5, gy + 5.5);
      ctx.lineTo(gx + 0.5, gy + 3);
      ctx.fillStyle = th.resolved ? T.dim : ink;
      ctx.fill();
      ctx.font = `700 10.5px ${FONT}`;
      ctx.fillStyle = th.resolved ? T.dim : ink;
      ctx.fillText(String(th.list.length), x0 + 9 + (b.w - 9) / 2, b.y + 0.5);
    }
    if (showV) {
      const b = voteBox({ w: a.w, h: a.h, kind: n.kind }, count);
      const t0 = this.pops.get(n.id);
      let k = 1;
      if (t0 !== undefined) {
        const p = (performance.now() - t0) / 420;
        if (p >= 1) this.pops.delete(n.id);
        else k = 1 + 0.32 * Math.sin(Math.PI * p) * (1 - p);
      }
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.scale(k, k);
      const mine = !!vs?.some((v) => v.by === room.me.id);
      const x0 = -b.w / 2;
      ctx.beginPath();
      ctx.roundRect(x0, -b.h / 2, b.w, b.h, b.h / 2);
      ctx.shadowColor = 'rgba(0,0,0,0.25)';
      ctx.shadowBlur = 8;
      ctx.shadowOffsetY = 2;
      ctx.fillStyle = mine ? T.accent : bg;
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      if (!mine) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = count ? rgba(T.text, 0.28) : rgba(T.text, 0.16);
        ctx.stroke();
      }
      const fg = mine ? ink : count ? T.text : T.dim;
      // up-arrow
      ctx.beginPath();
      ctx.moveTo(x0 + 9, 2.5);
      ctx.lineTo(x0 + 13, -3);
      ctx.lineTo(x0 + 17, 2.5);
      ctx.closePath();
      ctx.fillStyle = fg;
      ctx.fill();
      ctx.font = `700 10.5px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(String(count), x0 + 21, 0.5);
      const dots = Math.min(count, 4);
      if (dots && vs) {
        let dx = x0 + 21 + ctx.measureText(String(count)).width + 7;
        for (let i = 0; i < dots; i++) {
          ctx.beginPath();
          ctx.arc(dx + 3.5, 0, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = hue(vs[i].color, theme);
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = mine ? T.accent : bg;
          ctx.stroke();
          dx += 7;
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /** Confetti-ish sparks from a task's checkbox. */
  burst(id: string) {
    const a = this.anims.get(id);
    const n = store.doc.nodes[id];
    if (!a || !n) return;
    const sp = spec('topic', a.depth);
    const x = a.x - a.w / 2 + sp.px + sp.size * 0.5;
    const now = performance.now();
    const theme = store.ui.theme;
    for (let i = 0; i < 26; i++) {
      const ang = Math.random() * Math.PI * 2;
      const v = 80 + Math.random() * 220;
      this.sparks.push({ x, y: a.y, vx: Math.cos(ang) * v, vy: Math.sin(ang) * v - 60, t: now, c: hue(i % 3 === 0 ? n.color : (n.color + i) % 7, theme) });
    }
  }

  private text(ctx: CanvasRenderingContext2D, n: CNode, depth: number, w: number, h: number, color: string, T: Palette, z: number, strike = false) {
    const s = spec(n.kind, depth);
    const str = n.text || placeholder(n.kind, depth);
    if (!str) return;
    const inner =
      n.kind === 'topic' || n.kind === 'text'
        ? s.max
        : n.kind === 'diamond'
          ? w * 0.56
          : n.kind === 'ellipse'
            ? w * 0.74 - s.px
            : w - s.px * 2;
    const f = fontOf(s);
    const lines = wrap(str, f, Math.max(20, inner));
    const lh = s.size * s.lh;
    const total = lines.length * lh;
    ctx.fillStyle = n.text ? color : n.kind === 'topic' && depth === 0 ? rgba(T.ink, 0.5) : T.dim;
    const top = n.kind === 'sticky' ? -h / 2 + s.py : -total / 2;
    if (s.size * z < 3.2) {
      // level of detail: "greek" text into bars when it would be unreadable
      const g = ctx.globalAlpha;
      ctx.globalAlpha = g * 0.35;
      for (let i = 0; i < lines.length; i++) {
        const bw = Math.min(w - s.px, lines[i].length * s.size * 0.52);
        ctx.fillRect(-bw / 2, top + lh * i + lh * 0.3, bw, lh * 0.42);
      }
      ctx.globalAlpha = g;
      return;
    }
    ctx.font = f;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], 0, top + lh * (i + 0.5) + s.size * 0.05);
    if (strike) {
      ctx.strokeStyle = ctx.fillStyle as string;
      ctx.lineWidth = Math.max(1, s.size * 0.08);
      for (let i = 0; i < lines.length; i++) {
        const lw = ctx.measureText(lines[i]).width;
        const y = top + lh * (i + 0.5) + s.size * 0.08;
        ctx.beginPath();
        ctx.moveTo(-lw / 2, y);
        ctx.lineTo(lw / 2, y);
        ctx.stroke();
      }
    }
  }

  /* ------------------------------------------------------------ edges */

  private branch(ctx: CanvasRenderingContext2D, p: Anim, c: Anim, theme: Theme, al: number, onPath: number | undefined, pathLen: number, z: number) {
    const side = c.n.side ?? (c.x >= p.x ? 1 : -1);
    const pd = p.depth;
    const sx = p.x + side * Math.max(0, p.w / 2 - (pd === 0 ? 22 : 3));
    const sy = p.y;
    const ex = c.x - side * (c.w / 2 - 1);
    const ey = c.y;
    const w0 = pd === 0 ? 5.5 : pd === 1 ? 3.2 : 2.1;
    const w1 = pd === 0 ? 2.2 : 1.3;
    const B = branchPts(sx, sy, ex, ey);
    const N = 20;
    const L: number[] = [];
    const Rr: number[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const q = B(t);
      const l = Math.hypot(q.dx, q.dy) || 1;
      const ww = (w0 + (w1 - w0) * Math.pow(t, 0.7)) / 2;
      const nx = -q.dy / l,
        ny = q.dx / l;
      L.push(q.x + nx * ww, q.y + ny * ww);
      Rr.push(q.x - nx * ww, q.y - ny * ww);
    }
    ctx.beginPath();
    ctx.moveTo(L[0], L[1]);
    for (let i = 2; i < L.length; i += 2) ctx.lineTo(L[i], L[i + 1]);
    for (let i = Rr.length - 2; i >= 0; i -= 2) ctx.lineTo(Rr[i], Rr[i + 1]);
    ctx.closePath();
    const cp = hue(p.n.color, theme);
    const cc = hue(c.n.color, theme);
    const g = ctx.createLinearGradient(sx, sy, ex, ey);
    g.addColorStop(0, rgba(cp, pd === 0 ? 0.7 : 0.9));
    g.addColorStop(1, rgba(cc, 0.95));
    ctx.globalAlpha = al;
    ctx.fillStyle = g;
    ctx.fill();

    // a signal pulse travelling from the root to the selected topic
    if (onPath !== undefined) {
      const u = (this.time * 1.5) % (pathLen + 0.9);
      const t = u - onPath;
      if (t >= 0 && t <= 1) {
        const q = B(t);
        const r = 4.5 / Math.sqrt(Math.max(0.35, z));
        const k = z * this.cam.dpr;
        ctx.shadowColor = cc;
        ctx.shadowBlur = 18 * k;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }
    ctx.globalAlpha = 1;
  }

  private link(ctx: CanvasRenderingContext2D, a: Anim, b: Anim, col: string, al: number, selected: boolean, z: number) {
    const g = linkGeom(box(a), box(b));
    ctx.globalAlpha = al;
    ctx.lineCap = 'round';
    if (selected) {
      ctx.shadowColor = col;
      ctx.shadowBlur = 16 * z * this.cam.dpr;
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = selected ? 3 : 2;
    // marching dashes: connectors visibly "flow" from source to target
    ctx.setLineDash([9, 7]);
    ctx.lineDashOffset = -this.time * 26;
    ctx.beginPath();
    ctx.moveTo(g.sx, g.sy);
    ctx.quadraticCurveTo(g.cx, g.cy, g.ex, g.ey);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.shadowBlur = 0;
    const ang = Math.atan2(g.ey - g.cy, g.ex - g.cx);
    const L = 13;
    ctx.beginPath();
    ctx.moveTo(g.ex + Math.cos(ang) * 3, g.ey + Math.sin(ang) * 3);
    ctx.lineTo(g.ex - Math.cos(ang - 0.42) * L, g.ey - Math.sin(ang - 0.42) * L);
    ctx.quadraticCurveTo(g.ex - Math.cos(ang) * L * 0.6, g.ey - Math.sin(ang) * L * 0.6, g.ex - Math.cos(ang + 0.42) * L, g.ey - Math.sin(ang + 0.42) * L);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
    // origin dot
    ctx.beginPath();
    ctx.arc(g.sx, g.sy, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /* ------------------------------------------------------------ overlays */

  private overlays(ctx: CanvasRenderingContext2D, z: number, T: Palette, theme: Theme) {
    const doc = store.doc;
    const ui = store.ui;
    const u = 1 / z;
    const acc = T.accent;
    const hid = hiddenSet(doc);
    const now = performance.now();
    ctx.globalAlpha = 1;

    // selection
    ctx.strokeStyle = acc;
    ctx.lineWidth = 1.6 * u;
    for (const id of ui.selection) {
      const a = this.anims.get(id);
      if (a && !a.hidden) {
        const pad = 6 * u;
        const s = Math.max(0.001, a.a);
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.scale(s, s);
        if (a.n.kind === 'sticky') ctx.rotate(tilt(id));
        ctx.beginPath();
        ctx.roundRect(-a.w / 2 - pad, -a.h / 2 - pad, a.w + pad * 2, a.h + pad * 2, a.n.kind === 'topic' ? Math.min(a.h / 2 + pad, 18) : 10 * u);
        ctx.stroke();
        ctx.restore();
      }
      const st = doc.strokes[id];
      if (st) {
        const b = strokeBox(st);
        ctx.setLineDash([5 * u, 4 * u]);
        ctx.strokeRect(b.x0 - 5 * u, b.y0 - 5 * u, b.x1 - b.x0 + 10 * u, b.y1 - b.y0 + 10 * u);
        ctx.setLineDash([]);
      }
    }

    // collapse badges
    for (const [pid, ks] of kidsMap(doc)) {
      const n = doc.nodes[pid];
      const a = this.anims.get(pid);
      if (!a || !ks.length || hid.has(pid)) continue;
      if (!(n.collapsed || ix.hover === pid || ui.selection.includes(pid))) continue;
      const b = badgePos({ ...n, x: a.x, y: a.y, w: a.w });
      const col = hue(n.color, theme);
      const label = n.collapsed ? String(descendants(doc, pid).length) : '–';
      ctx.font = `700 ${10.5 * u}px "JetBrains Mono", monospace`;
      const tw = Math.max(18 * u, ctx.measureText(label).width + 10 * u);
      ctx.beginPath();
      ctx.roundRect(b.x - tw / 2, b.y - 9 * u, tw, 18 * u, 9 * u);
      ctx.fillStyle = n.collapsed ? col : T.node;
      ctx.fill();
      ctx.lineWidth = 1.5 * u;
      ctx.strokeStyle = col;
      ctx.stroke();
      ctx.fillStyle = n.collapsed ? (theme === 'dark' ? '#0a0b10' : '#fff') : col;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, b.x, b.y + 0.5 * u);
    }

    // handles
    if (ui.selection.length === 1 && !ui.editing && !ix.dragging.size && !ix.draft) {
      const n = doc.nodes[ui.selection[0]];
      const a = n && this.anims.get(n.id);
      if (n && a && !a.hidden && a.a > 0.6) {
        if (n.kind === 'topic') {
          const p = plusPos({ ...n, x: a.x, y: a.y, w: a.w }, z);
          const side = sideOf(n);
          const hot = ix.hoverHandle === 'plus';
          const r = (hot ? 12 : 10) * u;
          ctx.strokeStyle = rgba(acc, 0.5);
          ctx.lineWidth = 1.4 * u;
          ctx.setLineDash([3 * u, 3 * u]);
          ctx.beginPath();
          ctx.moveTo(a.x + side * (a.w / 2 + 6 * u), a.y);
          ctx.lineTo(p.x - side * r, p.y);
          ctx.stroke();
          ctx.setLineDash([]);
          if (hot) {
            ctx.shadowColor = acc;
            ctx.shadowBlur = 16 * z * this.cam.dpr;
          }
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fillStyle = acc;
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.strokeStyle = T.ink;
          ctx.lineWidth = 2 * u;
          ctx.beginPath();
          ctx.moveTo(p.x - r * 0.45, p.y);
          ctx.lineTo(p.x + r * 0.45, p.y);
          ctx.moveTo(p.x, p.y - r * 0.45);
          ctx.lineTo(p.x, p.y + r * 0.45);
          ctx.stroke();
        } else if (n.kind !== 'text') {
          for (const [cx, cy] of CORNERS) {
            const x = a.x + (cx * a.w) / 2;
            const y = a.y + (cy * a.h) / 2;
            ctx.beginPath();
            ctx.roundRect(x - 4.5 * u, y - 4.5 * u, 9 * u, 9 * u, 2.5 * u);
            ctx.fillStyle = T.node;
            ctx.fill();
            ctx.lineWidth = 1.6 * u;
            ctx.strokeStyle = acc;
            ctx.stroke();
          }
        }
      }
    }

    // alignment guides
    if (ix.guides.length) {
      ctx.strokeStyle = theme === 'dark' ? '#ff6bd5' : '#d6249f';
      ctx.lineWidth = 1 * u;
      ctx.setLineDash([4 * u, 4 * u]);
      ctx.beginPath();
      for (const g of ix.guides) {
        ctx.moveTo(g.x1, g.y1);
        ctx.lineTo(g.x2, g.y2);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // marquee
    if (ix.marquee) {
      const m = ix.marquee;
      const x = Math.min(m.x0, m.x1),
        y = Math.min(m.y0, m.y1);
      const w = Math.abs(m.x1 - m.x0),
        h = Math.abs(m.y1 - m.y0);
      ctx.fillStyle = rgba(acc, 0.07);
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = rgba(acc, 0.8);
      ctx.lineWidth = 1 * u;
      ctx.strokeRect(x, y, w, h);
    }

    // connector / branch being dragged out
    if (ix.draft) {
      const a = this.anims.get(ix.draft.from);
      if (a) {
        const tx = ix.draft.x,
          ty = ix.draft.y;
        const side = tx >= a.x ? 1 : -1;
        const sx = a.x + (side * a.w) / 2,
          sy = a.y;
        const B = branchPts(sx, sy, tx, ty);
        ctx.strokeStyle = acc;
        ctx.lineWidth = 2 * u;
        ctx.setLineDash([6 * u, 5 * u]);
        ctx.lineDashOffset = -this.time * 30 * u;
        ctx.beginPath();
        for (let i = 0; i <= 24; i++) {
          const q = B(i / 24);
          if (i) ctx.lineTo(q.x, q.y);
          else ctx.moveTo(q.x, q.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = acc;
        ctx.beginPath();
        ctx.arc(tx, ty, 5 * u, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // live pen stroke
    if (ix.pen && ix.pen.pts.length >= 3) {
      ctx.fillStyle = hue(ix.pen.color, theme);
      ctx.fill(strokePath(ix.pen.pts, ix.pen.size));
    }

    // laser pointer & eraser trails
    const trail = (pts: { x: number; y: number; t: number }[], life: number, color: string, width: number, glow: boolean) => {
      if (pts.length < 2) return;
      ctx.lineCap = 'round';
      if (glow) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 14 * z * this.cam.dpr;
      }
      for (let i = 1; i < pts.length; i++) {
        const age = (now - pts[i].t) / life;
        if (age >= 1) continue;
        ctx.globalAlpha = 1 - age;
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(0.5, (1 - age) * width) * u;
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    };
    while (ix.laser.length && now - ix.laser[0].t > 700) ix.laser.shift();
    while (ix.eraser.length && now - ix.eraser[0].t > 260) ix.eraser.shift();
    trail(ix.laser, 700, T.laser, 7, true);
    trail(ix.eraser, 260, theme === 'dark' ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.35)', 14, false);

    // task-done sparks
    if (this.sparks.length) {
      const life = 900;
      this.sparks = this.sparks.filter((p) => now - p.t < life);
      for (const p of this.sparks) {
        const t = (now - p.t) / 1000;
        const x = p.x + p.vx * t * (1 - t * 0.6);
        const y = p.y + p.vy * t + 260 * t * t;
        ctx.globalAlpha = 1 - (now - p.t) / life;
        ctx.fillStyle = p.c;
        ctx.beginPath();
        ctx.arc(x, y, 3.2 * Math.max(u, 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // collaborators: their selections, laser pointers and cursors
    if (!room.peers.size) return;
    for (const p of room.peers.values()) {
      const col = hue(p.color, theme);
      ctx.strokeStyle = col;
      for (const id of p.sel) {
        const a = this.anims.get(id);
        if (!a || a.hidden) continue;
        const editing = p.editing === id;
        const pad = (editing ? 10 : 8) * u;
        const s = Math.max(0.001, a.a);
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.scale(s, s);
        if (a.n.kind === 'sticky') ctx.rotate(tilt(id));
        ctx.globalAlpha = 0.95;
        ctx.lineWidth = (editing ? 2.2 : 1.6) * u;
        if (editing) {
          ctx.setLineDash([7 * u, 5 * u]);
          ctx.lineDashOffset = -now * 0.02 * u;
        }
        ctx.beginPath();
        ctx.roundRect(-a.w / 2 - pad, -a.h / 2 - pad, a.w + pad * 2, a.h + pad * 2, a.n.kind === 'topic' ? Math.min(a.h / 2 + pad, 20) : 12 * u);
        ctx.stroke();
        ctx.setLineDash([]);
        // a small flag with their name on the first thing they hold
        if (id === p.sel[0]) {
          ctx.scale(u / s, u / s);
          const label = editing ? `${p.name} · typing` : p.name;
          ctx.font = `600 11px ${FONT}`;
          const tw = ctx.measureText(label).width;
          const fx = (-a.w / 2 - pad) * (s / u);
          const fy = (-a.h / 2 - pad) * (s / u) - 20;
          ctx.globalAlpha = 1;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.roundRect(fx, fy, tw + 14, 18, [9, 9, 9, 2]);
          ctx.fill();
          ctx.fillStyle = theme === 'dark' ? '#0b0c10' : '#fff';
          ctx.fillText(label, fx + 7, fy + 13);
        }
        ctx.restore();
      }
      trail(p.laser, 700, col, 7, true);
    }
    for (const p of room.peers.values()) {
      if (p.a < 0.02) continue;
      const col = hue(p.color, theme);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(u, u);
      ctx.globalAlpha = Math.min(1, p.a);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 17);
      ctx.lineTo(4.8, 12.8);
      ctx.lineTo(8, 20);
      ctx.lineTo(11, 18.7);
      ctx.lineTo(7.9, 11.7);
      ctx.lineTo(14, 11.5);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.strokeStyle = theme === 'dark' ? '#07080d' : '#fff';
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.fill();
      ctx.font = `600 12px ${FONT}`;
      const tw = ctx.measureText(p.name).width;
      ctx.beginPath();
      ctx.roundRect(13, 19, tw + 16, 22, [4, 11, 11, 11]);
      ctx.fill();
      ctx.fillStyle = theme === 'dark' ? '#0b0c10' : '#fff';
      ctx.fillText(p.name, 21, 34.5);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /* ------------------------------------------------------------ minimap */

  private drawMini() {
    const c = this.mini!;
    const cw = c.clientWidth,
      ch = c.clientHeight;
    if (!cw || !ch) return;
    const dpr = this.dpr;
    if (c.width !== Math.round(cw * dpr)) {
      c.width = Math.round(cw * dpr);
      c.height = Math.round(ch * dpr);
    }
    const ctx = c.getContext('2d')!;
    const theme = store.ui.theme;
    const T = THEME[theme];
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    const vw = camera.w / camera.z,
      vh = camera.h / camera.z;
    const v = { x0: camera.x - vw / 2, y0: camera.y - vh / 2, x1: camera.x + vw / 2, y1: camera.y + vh / 2 };
    if (!this.miniFrozen) {
      const b = docBounds(store.doc) ?? v;
      const x0 = Math.min(b.x0, v.x0),
        y0 = Math.min(b.y0, v.y0),
        x1 = Math.max(b.x1, v.x1),
        y1 = Math.max(b.y1, v.y1);
      const s = Math.min((cw - 16) / (x1 - x0), (ch - 16) / (y1 - y0));
      this.miniMap = { s, ox: (cw - (x1 - x0) * s) / 2, oy: (ch - (y1 - y0) * s) / 2, bx: x0, by: y0 };
    }
    const { s, ox, oy, bx, by } = this.miniMap;
    const X = (x: number) => ox + (x - bx) * s;
    const Y = (y: number) => oy + (y - by) * s;
    for (const a of this.anims.values()) {
      if (a.a < 0.1) continue;
      ctx.globalAlpha = Math.min(1, a.a) * (a.n.kind === 'topic' ? 0.95 : 0.55);
      ctx.fillStyle = hue(a.n.color, theme);
      ctx.beginPath();
      ctx.roundRect(X(a.x - a.w / 2), Y(a.y - a.h / 2), Math.max(1.5, a.w * s), Math.max(1.5, a.h * s), 1.5);
      ctx.fill();
    }
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    for (const id in store.doc.strokes) {
      const st = store.doc.strokes[id];
      const p = st.pts;
      ctx.strokeStyle = hue(st.color, theme);
      ctx.beginPath();
      ctx.moveTo(X(p[0]), Y(p[1]));
      for (let i = 3; i < p.length; i += 9) ctx.lineTo(X(p[i]), Y(p[i + 1]));
      ctx.lineTo(X(p[p.length - 3]), Y(p[p.length - 2]));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = rgba(T.accent, 0.08);
    ctx.strokeStyle = T.accent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(X(v.x0), Y(v.y0), (v.x1 - v.x0) * s, (v.y1 - v.y0) * s, 3);
    ctx.fill();
    ctx.stroke();
  }

  miniToWorld(mx: number, my: number) {
    const { s, ox, oy, bx, by } = this.miniMap;
    return { x: (mx - ox) / s + bx, y: (my - oy) / s + by };
  }

  /* ------------------------------------------------------------ export */

  async exportPNG(): Promise<Blob | null> {
    const b = docBounds(store.doc);
    if (!b) return null;
    const pad = 80;
    const w = b.x1 - b.x0 + pad * 2;
    const h = b.y1 - b.y0 + pad * 2;
    const scale = Math.min(2, 8000 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    const ctx = c.getContext('2d')!;
    const saved = new Map([...this.anims].map(([id, a]) => [id, { ...a }]));
    this.settle();
    this.drawScene(ctx, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, z: 1, w, h, dpr: scale }, false);
    for (const [id, a] of saved) {
      const cur = this.anims.get(id);
      if (cur) Object.assign(cur, a, { n: cur.n });
    }
    return new Promise((r) => c.toBlob(r, 'image/png'));
  }
}
