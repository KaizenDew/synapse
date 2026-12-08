import { useSyncExternalStore } from 'react';
import * as Y from 'yjs';
import YProvider from 'y-partyserver/provider';
import { IndexeddbPersistence } from 'y-indexeddb';
import { store } from '../core/store';
import { camera } from '../core/camera';
import { ix } from '../canvas/interaction';
import type { CNode, Doc } from '../core/types';
import { cleanTask } from '../core/tasks';
import { cleanComment, cleanVote } from '../core/social';
import { emptyDoc } from '../core/doc';

/**
 * Live rooms.
 *
 * The board stays an immutable `Doc` in the store; a Y.Doc mirrors it with
 * three maps (nodes, links, strokes: id → plain object, last writer wins per
 * item). Outgoing, every store change is diffed against `shadow` (the state
 * Yjs already has) by object identity — structural sharing makes that a
 * cheap walk over only the records that changed. Incoming, remote changes
 * are patched into both `shadow` and the store, reusing the same objects, so
 * they never echo back. Undo/redo inside a room uses a Y.UndoManager that
 * only tracks this user's changes, so you never undo a teammate's work.
 */

type Key = 'nodes' | 'links' | 'strokes' | 'comments' | 'votes';
const KEYS: Key[] = ['nodes', 'links', 'strokes', 'comments', 'votes'];
const LOCAL = { local: true };
const SEED = { seed: true };

export const SYNC_HOST: string = (import.meta.env.VITE_SYNC_HOST as string | undefined)?.trim() || '';
const PARTY = 'synapse-room';

export type Status = 'offline' | 'connecting' | 'live' | 'noserver';

export interface View {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
}

export interface Peer {
  id: number;
  name: string;
  color: number;
  /** smoothed cursor */
  x: number;
  y: number;
  tx: number;
  ty: number;
  /** cursor fade 0..1 */
  a: number;
  cursor: boolean;
  sel: string[];
  editing: string | null;
  view: View | null;
  laser: { x: number; y: number; t: number }[];
  lseq: number;
  /** last time the cursor moved (for the idle fade) */
  moved: number;
}

interface Me {
  /** Random, stable per browser: who wrote a comment or cast a vote. */
  id: string;
  name: string;
  color: number;
}

/* ------------------------------------------------------------------ identity */

const ADJ = ['Swift', 'Quiet', 'Bold', 'Lucid', 'Brave', 'Witty', 'Calm', 'Keen', 'Sunny', 'Nimble', 'Cosmic', 'Clever', 'Gentle', 'Vivid', 'Merry', 'Daring'];
const ANIMAL = ['Otter', 'Fox', 'Heron', 'Lynx', 'Panda', 'Koala', 'Falcon', 'Badger', 'Gecko', 'Orca', 'Raven', 'Moth', 'Bison', 'Ibis', 'Wombat', 'Marten'];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

function newMeId() {
  const a = new Uint8Array(10);
  crypto.getRandomValues(a);
  return [...a].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}

function loadMe(): Me {
  try {
    const m = JSON.parse(localStorage.getItem('synapse.me') ?? 'null');
    if (m && typeof m.name === 'string' && m.name.trim() && Number.isInteger(m.color)) {
      const me = { id: typeof m.id === 'string' && /^[a-z0-9]{6,24}$/.test(m.id) ? m.id : newMeId(), name: m.name.slice(0, 24), color: m.color % 7 };
      if (me.id !== m.id) localStorage.setItem('synapse.me', JSON.stringify(me));
      return me;
    }
  } catch {
    /* ignore */
  }
  const me = { id: newMeId(), name: `${pick(ADJ)} ${pick(ANIMAL)}`, color: Math.floor(Math.random() * 7) };
  try {
    localStorage.setItem('synapse.me', JSON.stringify(me));
  } catch {
    /* ignore */
  }
  return me;
}

/* ------------------------------------------------------------------ public state */

export const room = {
  id: null as string | null,
  status: 'offline' as Status,
  synced: false,
  me: loadMe(),
  peers: new Map<number, Peer>(),
  /** Stable list for React; replaced only when membership/identity changes. */
  list: [] as Peer[],
  following: null as number | null,
};

const ls = new Set<() => void>();
let version = 0;
function bump() {
  version++;
  room.list = [...room.peers.values()];
  for (const l of ls) l();
}
const subscribe = (l: () => void) => {
  ls.add(l);
  return () => void ls.delete(l);
};

export function useRoom<T>(sel: (r: typeof room, v: number) => T): T {
  return useSyncExternalStore(subscribe, () => sel(room, version));
}

export const inviteUrl = (id = room.id) => `${location.origin}${location.pathname}#room=${id}`;
export const newRoomId = () => {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return [...a].map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
};
export const validRoomId = (s: string) => /^[a-z0-9-]{4,40}$/i.test(s);

export function setName(name: string) {
  const n = name.trim().slice(0, 24);
  if (!n) return;
  room.me = { ...room.me, name: n };
  saveMe();
}

export function setMyColor(color: number) {
  room.me = { ...room.me, color: color % 7 };
  saveMe();
}

function saveMe() {
  try {
    localStorage.setItem('synapse.me', JSON.stringify(room.me));
  } catch {
    /* ignore */
  }
  lastPresence = '';
  bump();
}

/* ------------------------------------------------------------------ validation */

const KINDS = new Set(['topic', 'rect', 'ellipse', 'diamond', 'sticky', 'text']);
const fin = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

/** Keep the peer's object (so identity diffs stay cheap) unless cleaning changed it. */
const same = <T,>(v: T, c: T | undefined) => (c && JSON.stringify(c) === JSON.stringify(v) ? v : c);

/** Peers are untrusted: anything malformed is treated as absent. */
function clean(k: Key, id: string, v: any): any {
  if (!v || typeof v !== 'object' || v.id !== id) return undefined;
  if (k === 'nodes') {
    if (!(KINDS.has(v.kind) && fin(v.x) && fin(v.y) && fin(v.w) && fin(v.h) && typeof v.text === 'string' && v.text.length <= 5000)) return undefined;
    if (v.task === undefined) return v;
    const t = v.kind === 'topic' ? cleanTask(v.task) : undefined;
    return t && JSON.stringify(t) === JSON.stringify(v.task) ? v : { ...v, task: t };
  }
  if (k === 'links') return typeof v.from === 'string' && typeof v.to === 'string' && fin(v.color) ? v : undefined;
  if (k === 'comments') return same(v, cleanComment(v));
  if (k === 'votes') return same(v, cleanVote(v));
  return Array.isArray(v.pts) && v.pts.length >= 3 && v.pts.length <= 30000 && fin(v.size) && fin(v.color) ? v : undefined;
}

/* ------------------------------------------------------------------ session */

interface Session {
  ydoc: Y.Doc;
  maps: Record<Key, Y.Map<any>>;
  idb: IndexeddbPersistence;
  provider: YProvider | null;
  um: Y.UndoManager;
  shadow: Doc;
  off: (() => void)[];
  timer: number;
}

let S: Session | null = null;
let lastPresence = '';
let lastLaserT = 0;
let lseq = 0;

function readY(maps: Record<Key, Y.Map<any>>): Doc {
  const d: Doc = emptyDoc();
  for (const k of KEYS)
    maps[k].forEach((v, id) => {
      const c = clean(k, id, v);
      if (c) (d[k] as Record<string, unknown>)[id] = c;
    });
  return d;
}

const isEmpty = (maps: Record<Key, Y.Map<any>>) => KEYS.every((k) => maps[k].size === 0);

function fixOrphans(d: Doc): Doc {
  let nodes: Record<string, CNode> | null = null;
  for (const id in d.nodes) {
    const n = d.nodes[id];
    if (n.parent && !d.nodes[n.parent]) {
      nodes ??= { ...d.nodes };
      nodes[id] = { ...n, parent: null };
    }
  }
  return nodes ? { ...d, nodes } : d;
}

export interface JoinOpts {
  /** Board to put in the room if it turns out to be empty (the creator's board). */
  seed?: Doc;
  /** Called whenever a whole board was loaded, to frame it. */
  onBoard?: () => void;
}

export async function joinRoom(id: string, opts: JoinOpts = {}) {
  leaveRoom();
  room.id = id;
  room.synced = false;
  room.status = SYNC_HOST ? 'connecting' : 'noserver';
  bump();

  const ydoc = new Y.Doc();
  const maps = Object.fromEntries(KEYS.map((k) => [k, ydoc.getMap<any>(k)])) as Record<Key, Y.Map<any>>;
  const idb = new IndexeddbPersistence(`synapse.room.${id}`, ydoc);
  await Promise.race([idb.whenSynced, new Promise((r) => setTimeout(r, 1500))]);
  if (room.id !== id) {
    idb.destroy();
    ydoc.destroy();
    return;
  }

  if (opts.seed && isEmpty(maps))
    ydoc.transact(() => {
      for (const k of KEYS) for (const [rid, v] of Object.entries(opts.seed![k])) maps[k].set(rid, v);
    }, SEED);

  const startedEmpty = isEmpty(maps);
  const initial = readY(maps);
  store.reset([initial]);
  opts.onBoard?.();

  const um = new Y.UndoManager(KEYS.map((k) => maps[k]), {
    trackedOrigins: new Set([LOCAL]),
    captureTimeout: 3_600_000, // steps are cut explicitly at every store commit
  });
  const s: Session = { ydoc, maps, idb, provider: null, um, shadow: initial, off: [], timer: 0 };
  S = s;

  /* incoming ------------------------------------------------------------- */
  const pending = Object.fromEntries(KEYS.map((k) => [k, new Set<string>()])) as Record<Key, Set<string>>;
  for (const k of KEYS) {
    const obs = (ev: Y.YMapEvent<any>, tr: Y.Transaction) => {
      if (tr.origin === LOCAL) return;
      for (const key of ev.keysChanged) pending[k].add(key);
    };
    maps[k].observe(obs);
    s.off.push(() => maps[k].unobserve(obs));
  }
  const after = (tr: Y.Transaction) => {
    if (tr.origin === LOCAL || KEYS.every((k) => pending[k].size === 0)) return;
    const vals = KEYS.map((k) => {
      const m = new Map<string, any>();
      for (const key of pending[k]) m.set(key, clean(k, key, maps[k].get(key)));
      pending[k].clear();
      return [k, m] as const;
    });
    const patch = (d: Doc): Doc => {
      const out = { ...d };
      for (const [k, m] of vals) {
        if (!m.size) continue;
        const rec = { ...d[k] } as Record<string, unknown>;
        for (const [key, v] of m) {
          if (v) rec[key] = v;
          else delete rec[key];
        }
        (out as Record<Key, unknown>)[k] = rec;
      }
      return out;
    };
    // flush our own unsent edits first so the diff base stays exact
    if (s.timer) flush(false);
    s.shadow = patch(s.shadow);
    store.external((d) => fixOrphans(patch(d)), tr.origin === um);
  };
  ydoc.on('afterTransaction', after);
  s.off.push(() => ydoc.off('afterTransaction', after));

  /* outgoing ------------------------------------------------------------- */
  s.off.push(store.subscribe(onStore));

  /* per-user undo -------------------------------------------------------- */
  store.undoHook = {
    undo: () => um.undo(),
    redo: () => um.redo(),
    canUndo: () => um.canUndo(),
    canRedo: () => um.canRedo(),
  };
  const notify = () => store.notify();
  um.on('stack-item-added', notify);
  um.on('stack-item-popped', notify);
  um.on('stack-cleared', notify);

  /* network -------------------------------------------------------------- */
  if (!SYNC_HOST) return;
  const provider = new YProvider(SYNC_HOST, id, ydoc, { party: PARTY });
  s.provider = provider;
  provider.on('status', ({ status }: { status: string }) => {
    room.status = status === 'connected' ? 'live' : 'connecting';
    bump();
  });
  provider.on('sync', (synced: boolean) => {
    if (!synced || room.synced) return;
    room.synced = true;
    if (startedEmpty && !isEmpty(maps)) {
      // a fresh join: play the board in with the intro instead of a trickle
      const d = readY(maps);
      s.shadow = d;
      store.reset([d]);
      opts.onBoard?.();
    }
    bump();
  });

  const aw = provider.awareness;
  lastPresence = '';
  const onAw = () => syncPeers();
  aw.on('change', onAw);
  s.off.push(() => aw.off('change', onAw));
  const t = window.setInterval(publish, 50);
  s.off.push(() => clearInterval(t));
  publish();
}

export function leaveRoom() {
  const s = S;
  S = null;
  if (s) {
    if (s.timer) clearTimeout(s.timer);
    for (const f of s.off) f();
    s.um.destroy();
    s.provider?.destroy();
    s.idb.destroy();
    s.ydoc.destroy();
  }
  store.undoHook = null;
  room.id = null;
  room.status = 'offline';
  room.synced = false;
  room.following = null;
  room.peers.clear();
  bump();
  store.notify();
}

/* ------------------------------------------------------------------ outgoing */

function onStore() {
  const s = S;
  if (!s) return;
  // the time machine is a private preview in a room: closing it returns to the live board
  if (store.pastView) {
    if (!store.ui.timeline) store.travel(store.history.length - 1);
    return;
  }
  if (store.doc === s.shadow) return;
  // an empty topic that was just spawned is held back until it has a name
  if (store.ui.editing && store.ui.editNew) return;
  if (!store.dirty) flush(true);
  else if (!s.timer) s.timer = window.setTimeout(() => flush(false), 40);
}

let flushing = false;

function flush(boundary: boolean) {
  const s = S;
  if (!s || flushing) return;
  if (s.timer) clearTimeout(s.timer);
  s.timer = 0;
  const d = store.doc;
  const a = s.shadow;
  if (d !== a && !store.pastView) {
    // set first: Yjs/UndoManager events fired inside the transaction can re-enter onStore
    s.shadow = d;
    flushing = true;
    try {
      s.ydoc.transact(() => {
      for (const k of KEYS) {
        const pa = a[k] as Record<string, unknown>;
        const pb = d[k] as Record<string, unknown>;
        if (pa === pb) continue;
        const m = s.maps[k];
        for (const id in pb) if (pb[id] !== pa[id]) m.set(id, pb[id]);
        for (const id in pa) if (!(id in pb)) m.delete(id);
      }
      }, LOCAL);
    } finally {
      flushing = false;
    }
  }
  if (boundary) s.um.stopCapturing();
}

/** Push the present board to the room (used after leaving the time machine). */
export function resync() {
  if (S) flush(true);
}

/* ------------------------------------------------------------------ presence */

const r1 = (v: number) => Math.round(v * 10) / 10;

function publish() {
  const p = S?.provider;
  if (!p) return;
  const ptr = ix.pointer;
  const laser: number[] = [];
  for (const q of ix.laser)
    if (q.t > lastLaserT) {
      laser.push(r1(q.x), r1(q.y));
      lastLaserT = q.t;
    }
  if (laser.length) lseq++;
  const state = {
    user: room.me,
    cursor: ptr ? [r1(ptr.x), r1(ptr.y)] : null,
    sel: store.ui.selection.slice(0, 60),
    editing: store.ui.editing,
    view: [r1(camera.x), r1(camera.y), Math.round(camera.z * 1000) / 1000, Math.round(camera.w), Math.round(camera.h)],
    laser,
    lseq,
  };
  const json = JSON.stringify(state);
  if (json === lastPresence) return;
  lastPresence = json;
  p.awareness.setLocalState(state);
}

function syncPeers() {
  const p = S?.provider;
  if (!p) return;
  const aw = p.awareness;
  const now = performance.now();
  let changed = false;
  const seen = new Set<number>();
  aw.getStates().forEach((st: any, cid: number) => {
    if (cid === aw.clientID || !st?.user) return;
    seen.add(cid);
    const name = typeof st.user.name === 'string' ? st.user.name.slice(0, 24) : 'Guest';
    const color = Number.isInteger(st.user.color) ? Math.abs(st.user.color) % 7 : 0;
    let peer = room.peers.get(cid);
    const c = Array.isArray(st.cursor) && fin(st.cursor[0]) && fin(st.cursor[1]) ? st.cursor : null;
    if (!peer) {
      peer = { id: cid, name, color, x: c?.[0] ?? 0, y: c?.[1] ?? 0, tx: 0, ty: 0, a: 0, cursor: false, sel: [], editing: null, view: null, laser: [], lseq: -1, moved: now };
      room.peers.set(cid, peer);
      changed = true;
    }
    if (peer.name !== name || peer.color !== color) {
      peer.name = name;
      peer.color = color;
      changed = true;
    }
    if (c) {
      if (c[0] !== peer.tx || c[1] !== peer.ty) peer.moved = now;
      if (!peer.cursor) {
        peer.x = c[0];
        peer.y = c[1];
      }
      peer.tx = c[0];
      peer.ty = c[1];
    }
    peer.cursor = !!c;
    const sel: string[] = Array.isArray(st.sel) ? st.sel.filter((x: unknown) => typeof x === 'string').slice(0, 60) : [];
    const editing = typeof st.editing === 'string' ? st.editing : null;
    // the board and timeline show who is looking at what, so they need to re-render
    if (editing !== peer.editing || sel.length !== peer.sel.length || sel.some((x, i) => x !== peer.sel[i])) changed = true;
    peer.sel = sel;
    peer.editing = editing;
    const v = st.view;
    peer.view = Array.isArray(v) && v.length === 5 && v.every(fin) && v[2] > 0 && v[3] > 0 && v[4] > 0 ? { x: v[0], y: v[1], z: v[2], w: v[3], h: v[4] } : null;
    if (st.lseq !== peer.lseq) {
      if (peer.lseq !== -1 && Array.isArray(st.laser))
        for (let i = 0; i + 1 < st.laser.length && i < 400; i += 2)
          if (fin(st.laser[i]) && fin(st.laser[i + 1])) peer.laser.push({ x: st.laser[i], y: st.laser[i + 1], t: now + (i / 2) * 6 });
      peer.lseq = st.lseq;
    }
  });
  for (const id of [...room.peers.keys()])
    if (!seen.has(id)) {
      room.peers.delete(id);
      if (room.following === id) room.following = null;
      changed = true;
    }
  if (changed) bump();
}

/* ------------------------------------------------------------------ follow */

export function follow(id: number | null) {
  room.following = id !== null && room.peers.has(id) ? id : null;
  bump();
}

export function stopFollow() {
  if (room.following !== null) follow(null);
}

/** Called by the renderer every frame. */
export function tickPeers(dt: number) {
  if (!room.peers.size) return;
  const k = 1 - Math.exp(-dt * 18);
  const now = performance.now();
  for (const p of room.peers.values()) {
    p.x += (p.tx - p.x) * k;
    p.y += (p.ty - p.y) * k;
    const idle = now - p.moved > 12000;
    const target = p.cursor && !idle ? 1 : 0;
    p.a += (target - p.a) * (1 - Math.exp(-dt * 8));
    while (p.laser.length && now - p.laser[0].t > 700) p.laser.shift();
  }
  const f = room.following !== null ? room.peers.get(room.following) : undefined;
  if (f?.view) {
    const v = f.view;
    const tz = Math.max(camera.min, Math.min(camera.max, Math.min(camera.w / (v.w / v.z), camera.h / (v.h / v.z))));
    const e = 1 - Math.exp(-dt * 7);
    camera.vx = camera.vy = 0;
    camera.x += (v.x - camera.x) * e;
    camera.y += (v.y - camera.y) * e;
    camera.z += (tz - camera.z) * e;
  }
}

if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__synapseRoom = () => S;
// a hot-reloaded module must not leave its old session subscribed to the store
import.meta.hot?.dispose(() => leaveRoom());
