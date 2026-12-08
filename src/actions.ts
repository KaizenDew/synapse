/** High-level commands, shared by gestures, the keyboard, menus and the command palette. */
import { store } from './core/store';
import { camera } from './core/camera';
import * as D from './core/doc';
import { encodeDoc } from './core/share';
import { countOutline, demoFrames, insertOutline, parseOutline } from './core/outline';
import type { CNode, Doc, Kind } from './core/types';
import { ix } from './canvas/interaction';
import { R } from './canvas/renderer';
import * as T from './core/tasks';
import type { Status, Task } from './core/types';
import type { View } from './core/store';
import { room } from './collab/room';
import * as So from './core/social';
import type { Discuss } from './core/store';

const one = (): CNode | undefined => (store.ui.selection.length === 1 ? store.doc.nodes[store.ui.selection[0]] : undefined);

function center() {
  return ix.pointer ?? camera.toWorld(camera.w / 2, camera.h / 2);
}

function reveal(id: string) {
  requestAnimationFrame(() => {
    const n = store.doc.nodes[id];
    if (n) camera.reveal({ x0: n.x - n.w / 2, y0: n.y - n.h / 2, x1: n.x + n.w / 2, y1: n.y + n.h / 2 });
  });
}

/* ---------------------------------------------------------------- nodes */

export function makeNode(kind: Kind, x: number, y: number, w?: number, h?: number): CNode {
  const def: Record<Kind, [number, number]> = {
    topic: [0, 0],
    text: [0, 0],
    rect: [180, 108],
    ellipse: [170, 118],
    diamond: [180, 140],
    sticky: [210, 190],
  };
  const color = kind === 'topic' ? 0 : kind === 'text' ? 7 : kind === 'sticky' ? [3, 1, 2, 4, 5, 6][Math.floor(Math.random() * 6)] : store.ui.color;
  return D.sized({ id: D.uid(), kind, x, y, w: w ?? def[kind][0], h: h ?? def[kind][1], text: '', color, parent: null }, 0);
}

export function startEdit(id: string, seed: string | null = null, isNew = false) {
  if (!store.doc.nodes[id]) return;
  if (seed !== null) store.set(D.updateText(store.doc, id, seed), false);
  store.setUI({ editing: id, editSeed: seed, editNew: isNew, selection: [id], tool: 'select' });
}

export function finishEdit() {
  const id = store.ui.editing;
  if (!id) return;
  const n = store.doc.nodes[id];
  const wasNew = store.ui.editNew;
  store.setUI({ editing: null, editSeed: null, editNew: false });
  if (n && wasNew && !n.text.trim() && n.kind !== 'sticky') {
    // an untouched new node leaves no trace — not even in history
    const parent = n.parent;
    store.revert();
    store.select(parent && store.doc.nodes[parent] ? [parent] : []);
    return;
  }
  store.commit();
}

export function addChildOf(id: string) {
  const [d, nid] = D.addChild(store.doc, id);
  store.set(d, false);
  startEdit(nid, null, true);
  reveal(nid);
}

export function addSiblingOf(id: string) {
  const [d, nid] = D.addSibling(store.doc, id);
  store.set(d, false);
  startEdit(nid, null, true);
  reveal(nid);
}

export function newTopicAt(x: number, y: number) {
  const n = makeNode('topic', x, y);
  store.set(D.withNode(store.doc, n), false);
  startEdit(n.id, null, true);
}

export function newRootAtCenter() {
  const c = camera.toWorld(camera.w / 2, camera.h / 2);
  newTopicAt(c.x, c.y);
}

export function addLink(from: string, to: string) {
  const [d, id] = D.addLink(store.doc, from, to, store.doc.nodes[from]?.kind === 'topic' ? store.doc.nodes[from].color : store.ui.color);
  if (!id) return;
  store.set(d);
  store.select([id]);
}

export function deleteSelection() {
  const sel = store.ui.selection;
  if (!sel.length) return;
  const doc = store.doc;
  const n = sel.length === 1 ? doc.nodes[sel[0]] : undefined;
  const next = n?.parent && doc.nodes[n.parent] ? n.parent : null;
  store.set(D.removeItems(doc, sel));
  store.select(next ? [next] : []);
}

export function toggleCollapse(id: string) {
  const n = store.doc.nodes[id];
  if (!n || !D.kids(store.doc, id).length) return;
  const d = D.relayout(D.patch(store.doc, { [id]: { collapsed: !n.collapsed } }), id);
  store.set(d);
  if (!n.collapsed) {
    const hid = D.hiddenSet(d);
    if (store.ui.selection.some((s) => hid.has(s))) store.select([id]);
  }
}

export function setColor(i: number) {
  const doc = store.doc;
  const sel = store.ui.selection;
  store.setUI({ color: i });
  if (!sel.length) return;
  const p: Record<string, Partial<CNode>> = {};
  const links = { ...doc.links };
  const strokes = { ...doc.strokes };
  for (const id of sel) {
    const n = doc.nodes[id];
    if (n) {
      p[id] = { color: i };
      if (n.kind === 'topic') for (const d of D.descendants(doc, id)) if (doc.nodes[d].color === n.color) p[d] = { color: i };
    } else if (links[id]) links[id] = { ...links[id], color: i };
    else if (strokes[id]) strokes[id] = { ...strokes[id], color: i };
  }
  store.set({ ...D.patch(doc, p), links, strokes });
}

export function duplicate() {
  const sel = store.ui.selection;
  if (!sel.length) return;
  const [d, ids] = D.cloneItems(store.doc, store.doc, sel, 32, 32, true);
  store.set(d);
  store.select(ids);
}

export function selectAll() {
  const hid = D.hiddenSet(store.doc);
  store.select([...Object.keys(store.doc.nodes).filter((id) => !hid.has(id)), ...Object.keys(store.doc.strokes)]);
}

export function reorderSel(dir: -1 | 1) {
  const n = one();
  if (n?.kind === 'topic') store.set(D.reorder(store.doc, n.id, dir));
}

export function nudge(dx: number, dy: number) {
  const doc = store.doc;
  const p: Record<string, Partial<CNode>> = {};
  const strokes = { ...doc.strokes };
  for (const id of store.ui.selection) {
    const n = doc.nodes[id];
    if (n && !(n.kind === 'topic' && n.parent)) {
      for (const k of [id, ...(n.kind === 'topic' ? D.descendants(doc, id) : [])]) p[k] = { x: doc.nodes[k].x + dx, y: doc.nodes[k].y + dy };
    }
    const s = doc.strokes[id];
    if (s) strokes[id] = { ...s, pts: s.pts.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 1 ? v + dy : v)) };
  }
  store.set({ ...D.patch(doc, p), strokes });
}

/** Spatial keyboard navigation: pick the nearest node in the arrow's direction. */
export function navigate(dx: number, dy: number) {
  const n = one();
  if (!n) return;
  const hid = D.hiddenSet(store.doc);
  let best: CNode | null = null;
  let score = Infinity;
  for (const id in store.doc.nodes) {
    const c = store.doc.nodes[id];
    if (c.id === n.id || hid.has(id)) continue;
    const vx = c.x - n.x,
      vy = c.y - n.y;
    const along = vx * dx + vy * dy;
    if (along <= 4) continue;
    const perp = Math.abs(vx * dy - vy * dx);
    const s = along + perp * 2.2;
    if (s < score) (score = s), (best = c);
  }
  if (best) {
    store.select([best.id]);
    reveal(best.id);
  }
}

export function detach() {
  const n = one();
  if (!n?.parent) return;
  const oldRoot = D.rootOf(store.doc, n.id).id;
  let d = D.patch(store.doc, { [n.id]: { parent: null, side: undefined, x: n.x + (n.side ?? 1) * 160, y: n.y } });
  d = D.remeasure(d, [n.id, ...D.descendants(d, n.id)]);
  d = D.layoutTree(D.layoutTree(d, n.id), oldRoot);
  store.set(d);
  store.toast('Branch detached into its own map');
}

/* ---------------------------------------------------------------- layout & view */

export function tidy() {
  let d = store.doc;
  const p: Record<string, Partial<CNode>> = {};
  for (const id in d.nodes) {
    const n = d.nodes[id];
    if (n.kind === 'topic' && n.parent && !d.nodes[n.parent]?.parent) p[id] = { side: undefined };
  }
  d = D.relayoutAll(D.patch(d, p));
  store.set(d);
  store.toast('Tidied up ✦');
}

export function toggleLayout() {
  const n = one();
  const root = n?.kind === 'topic' ? D.rootOf(store.doc, n.id) : Object.values(store.doc.nodes).find((x) => x.kind === 'topic' && !x.parent);
  if (!root) return;
  const layout = root.layout === 'right' ? undefined : 'right';
  const p: Record<string, Partial<CNode>> = { [root.id]: { layout } };
  for (const k of D.kids(store.doc, root.id)) p[k.id] = { side: undefined };
  store.set(D.layoutTree(D.patch(store.doc, p), root.id));
  store.toast(layout === 'right' ? 'Layout: one-sided tree' : 'Layout: balanced map');
}

export function fitAll(instant = false) {
  const b = D.docBounds(store.doc);
  if (b) camera.fit(b, { instant });
  else camera.flyTo(0, 0, 1, instant);
}

export function fitSelection() {
  const b = D.docBounds(store.doc, new Set(store.ui.selection));
  if (b) camera.fit(b, { maxZ: 1.6 });
  else fitAll();
}

export const zoomTo = (z: number) => camera.zoomBy(camera.w / 2, camera.h / 2, z / camera.z);
export const zoomStep = (dir: 1 | -1) => camera.zoomBy(camera.w / 2, camera.h / 2, dir > 0 ? 1.25 : 0.8);

export function jumpTo(id: string) {
  const n = store.doc.nodes[id];
  if (!n) return;
  store.select([id]);
  camera.flyTo(n.x, n.y, Math.max(camera.z, 0.9));
}

/* ---------------------------------------------------------------- boards */

export function newBoard() {
  store.set(D.emptyDoc());
  store.toast('Fresh canvas. Undo brings the old one back.');
}

export function loadDemo() {
  store.reset(demoFrames());
  requestAnimationFrame(() => fitAll(true));
}

export function toggleTheme() {
  store.setUI({ theme: store.ui.theme === 'dark' ? 'light' : 'dark' });
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export async function exportPNG() {
  const blob = await R.current?.exportPNG();
  if (!blob) return store.toast('Nothing to export yet');
  download(blob, 'synapse-board.png');
  store.toast('Exported PNG');
}

export function exportJSON() {
  download(new Blob([JSON.stringify({ synapse: 1, doc: store.doc }, null, 1)], { type: 'application/json' }), 'synapse-board.json');
  store.toast('Exported JSON');
}

export function importJSON() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text());
      const doc = D.sanitize(raw.doc ?? raw);
      store.set(doc);
      requestAnimationFrame(() => fitAll());
      store.toast(`Imported ${Object.keys(doc.nodes).length} nodes`);
    } catch {
      store.toast("That file doesn't look like a Synapse board");
    }
  };
  input.click();
}

export async function shareLink() {
  const code = await encodeDoc(store.doc);
  const url = `${location.origin}${location.pathname}#b=${code}`;
  const kb = (url.length / 1024).toFixed(1);
  try {
    await navigator.clipboard.writeText(url);
    store.toast(`Link copied · ${kb} KB · the board lives in the URL`);
  } catch {
    window.prompt('Copy this link:', url);
  }
}

/* ---------------------------------------------------------------- clipboard */

let internalClip: D.Payload | null = null;

export async function copy(cut: boolean) {
  const sel = store.ui.selection;
  if (!sel.length) return;
  const p = D.makePayload(store.doc, sel);
  internalClip = p;
  try {
    await navigator.clipboard.writeText(JSON.stringify(p));
  } catch {
    /* internal clipboard still works */
  }
  if (cut) deleteSelection();
  store.toast(cut ? 'Cut' : 'Copied');
}

function insertPayload(p: D.Payload) {
  const src = D.payloadDoc(p);
  const b = D.docBounds(src);
  const at = center();
  const dx = b ? at.x - (b.x0 + b.x1) / 2 : 0;
  const dy = b ? at.y - (b.y0 + b.y1) / 2 : 0;
  const top = [...p.nodes.filter((n) => !n.parent || !src.nodes[n.parent]).map((n) => n.id), ...p.strokes.map((s) => s.id)];
  const [d, ids] = D.cloneItems(src, store.doc, top, dx, dy, false);
  store.set(d);
  store.select(ids);
}

export function pasteText(text: string) {
  const t = text.trim();
  if (!t) return;
  if (t.startsWith('{')) {
    try {
      const p = JSON.parse(t);
      if (p?.synapse === 1 && Array.isArray(p.nodes)) return insertPayload(p);
    } catch {
      /* not ours */
    }
  }
  if (internalClip && t === JSON.stringify(internalClip)) return insertPayload(internalClip);
  const roots = parseOutline(t);
  const count = countOutline(roots);
  const at = center();
  if (count >= 2) {
    const [d, rid] = insertOutline(store.doc, roots, at.x, at.y);
    store.set(d);
    store.select([rid]);
    const b = D.docBounds(d, new Set([rid, ...D.descendants(d, rid)]));
    if (b) camera.fit(b, { maxZ: 1.1 });
    store.toast(`Outline → mind map · ${count} topics`);
    return;
  }
  const n = one();
  if (n?.kind === 'topic') {
    const [d, nid] = D.addChild(store.doc, n.id, t.slice(0, 500));
    store.set(d);
    store.select([nid]);
    return;
  }
  const nn = makeNode('topic', at.x, at.y);
  store.set(D.withNode(store.doc, D.sized({ ...nn, text: t.slice(0, 500) }, 0)));
  store.select([nn.id]);
}

export function pasteInternal() {
  if (internalClip) insertPayload(internalClip);
}

/* ---------------------------------------------------------------- palette */

export interface Command {
  id: string;
  label: string;
  keys?: string;
  icon: string;
  run: () => void;
}

export function commands(): Command[] {
  const t = (tool: Parameters<typeof store.setUI>[0]['tool']) => () => store.setUI({ tool });
  const sel = one();
  const list: Command[] = [
    { id: 'topic', label: 'New central topic', keys: 'Dbl-click', icon: 'topic', run: newRootAtCenter },
    { id: 'fit', label: 'Zoom to fit everything', keys: '⇧1', icon: 'fit', run: () => fitAll() },
    { id: 'fitsel', label: 'Zoom to selection', keys: '⇧2', icon: 'focus', run: fitSelection },
    { id: 'z100', label: 'Zoom to 100%', keys: '⇧0', icon: 'search', run: () => zoomTo(1) },
    { id: 'tidy', label: 'Tidy up all mind maps', icon: 'sparkle', run: tidy },
    { id: 'layout', label: 'Toggle balanced / one-sided layout', icon: 'layout', run: toggleLayout },
    { id: 'time', label: 'Open the time machine', icon: 'clock', run: () => store.setUI({ timeline: true }) },
    { id: 'v-map', label: 'View: Mind map', keys: 'Alt 1', icon: 'map', run: () => setView('map') },
    { id: 'v-board', label: 'View: Task board (kanban)', keys: 'Alt 2', icon: 'board', run: () => setView('board') },
    { id: 'v-time', label: 'View: Timeline', keys: 'Alt 3', icon: 'timeline', run: () => setView('timeline') },
    { id: 'task', label: 'Make selection a task / next status', keys: 'Ctrl Enter', icon: 'check', run: advanceSel },
    { id: 'comment', label: 'Comment on selection', keys: 'Alt C', icon: 'chat', run: commentSel },
    { id: 'vote', label: 'Vote for selection', keys: 'Alt V', icon: 'vote', run: voteSel },
    { id: 'p-comments', label: 'Show all comments', icon: 'chat', run: () => openDiscuss('comments') },
    { id: 'p-votes', label: 'Dot voting: show results', icon: 'vote', run: () => openDiscuss('votes') },
    { id: 'templates', label: 'Insert a template…', icon: 'template', run: () => store.setUI({ templates: true }) },
    { id: 'share', label: 'Copy share link', icon: 'link2', run: shareLink },
    { id: 'png', label: 'Export as PNG', keys: 'Ctrl E', icon: 'image', run: exportPNG },
    { id: 'json', label: 'Export as JSON', icon: 'file', run: exportJSON },
    { id: 'import', label: 'Import JSON…', icon: 'upload', run: importJSON },
    { id: 'theme', label: 'Toggle light / dark', icon: store.ui.theme === 'dark' ? 'sun' : 'moon', run: toggleTheme },
    { id: 'all', label: 'Select all', keys: 'Ctrl A', icon: 'select', run: selectAll },
    { id: 'demo', label: 'Load the demo board', icon: 'sparkle', run: loadDemo },
    { id: 'new', label: 'New empty board', icon: 'trash', run: newBoard },
    { id: 'help', label: 'Keyboard shortcuts', keys: '?', icon: 'help', run: () => store.setUI({ help: true }) },
    { id: 't-pen', label: 'Tool: Pen', keys: 'P', icon: 'pen', run: t('pen') },
    { id: 't-laser', label: 'Tool: Laser pointer', keys: 'L', icon: 'laser', run: t('laser') },
    { id: 't-sticky', label: 'Tool: Sticky note', keys: 'S', icon: 'sticky', run: t('sticky') },
    { id: 't-link', label: 'Tool: Connector', keys: 'A', icon: 'arrow', run: t('link') },
  ];
  if (sel?.kind === 'topic') {
    list.unshift(
      { id: 'child', label: 'Add child topic', keys: 'Tab', icon: 'plus', run: () => addChildOf(sel.id) },
      { id: 'collapse', label: sel.collapsed ? 'Expand branch' : 'Collapse branch', keys: '/', icon: 'minus', run: () => toggleCollapse(sel.id) },
    );
    if (sel.parent) list.unshift({ id: 'detach', label: 'Detach branch into its own map', icon: 'split', run: detach });
  }
  return list;
}

export function hasContent(d: Doc = store.doc) {
  return Object.keys(d.nodes).length + Object.keys(d.strokes).length > 0;
}

/* ---------------------------------------------------------------- tasks & views */

export function setView(v: View) {
  if (store.ui.editing) finishEdit();
  store.setUI({ view: v });
}

/** Turn the selected topics into tasks, or back into plain topics if they all already are. */
export function toggleTaskSel() {
  const ids = store.ui.selection.filter((id) => store.doc.nodes[id]?.kind === 'topic');
  if (!ids.length) return store.toast('Select a mind-map topic to make it a task');
  const all = ids.every((id) => T.isTask(store.doc.nodes[id]));
  let d = store.doc;
  for (const id of ids) d = T.setTask(d, id, all ? undefined : (d.nodes[id].task ?? { status: 'todo' }));
  store.set(d);
}

export function setStatus(id: string, status: Status) {
  const n = store.doc.nodes[id];
  if (!n || n.kind !== 'topic' || n.task?.status === status) return;
  store.set(T.patchTask(store.doc, id, { status }));
  if (status === 'done') celebrate(id);
}

export function cycleStatus(id: string) {
  const n = store.doc.nodes[id];
  if (!T.isTask(n)) return;
  setStatus(id, T.NEXT[n.task.status]);
}

/** Ctrl+Enter: make the selection tasks, or move them one status forward. */
export function advanceSel() {
  const ids = store.ui.selection.filter((id) => store.doc.nodes[id]?.kind === 'topic');
  if (!ids.length) return;
  if (!ids.every((id) => T.isTask(store.doc.nodes[id]))) return toggleTaskSel();
  for (const id of ids) cycleStatus(id);
}

export function patchTask(id: string, p: Partial<Task>, commit = true) {
  store.set(T.patchTask(store.doc, id, p), commit);
}

export const myName = () => room.me.name;

/** Where a task created from the board or timeline goes: under the root that holds most tasks. */
function taskHome(): string {
  const doc = store.doc;
  const count = new Map<string, number>();
  for (const t of T.tasks(doc)) {
    const r = D.rootOf(doc, t.id).id;
    count.set(r, (count.get(r) ?? 0) + 1);
  }
  let best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!best) {
    const roots = Object.values(doc.nodes).filter((n) => n.kind === 'topic' && !n.parent);
    best = roots.sort((a, b) => D.descendants(doc, b.id).length - D.descendants(doc, a.id).length)[0]?.id;
  }
  if (best) return best;
  const b = D.docBounds(doc);
  const n = { ...makeNode('topic', b ? b.x0 : 0, b ? b.y1 + 260 : 0), text: 'Tasks', color: 1, parent: null };
  store.set(D.withNode(doc, D.sized(n, 0)), false);
  return n.id;
}

export function addTask(text: string, p: Partial<Task> = {}): string | null {
  text = text.trim();
  if (!text) return null;
  const home = taskHome();
  const [d, id] = D.addChild(store.doc, home, text);
  store.set(T.setTask(d, id, { status: 'todo', ...p }));
  return id;
}

/** Leave the board/timeline and fly to a task on the map, unfolding branches that hide it. */
export function showOnMap(id: string) {
  let d = store.doc;
  const hid = D.hiddenSet(d);
  if (hid.has(id)) {
    const p: Record<string, Partial<CNode>> = {};
    let q = d.nodes[id]?.parent ? d.nodes[d.nodes[id].parent!] : undefined;
    while (q) {
      if (q.collapsed) p[q.id] = { collapsed: false };
      q = q.parent ? d.nodes[q.parent] : undefined;
    }
    d = D.relayout(D.patch(d, p), id);
    store.set(d);
  }
  store.setUI({ view: 'map' });
  requestAnimationFrame(() => jumpTo(id));
}

/** A tiny burst of particles when a task is finished. */
function celebrate(id: string) {
  R.current?.burst(id);
}

/* ---------------------------------------------------------------- comments & votes */

const me = () => room.me;

export function toggleDiscuss(k: Discuss) {
  store.setUI({ discuss: store.ui.discuss === k ? null : k });
}

export function openDiscuss(k: Discuss) {
  store.setUI({ discuss: k });
}

/** Select a node and open its thread in the comments panel. */
export function openThread(id: string) {
  store.select([id]);
  store.setUI({ discuss: 'comments' });
}

/** Alt C: open the thread of the selected node (or the panel itself). */
export function commentSel() {
  const sel = store.ui.selection.filter((id) => store.doc.nodes[id]);
  if (sel.length > 1) store.select([sel[0]]);
  store.setUI({ discuss: 'comments' });
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus());
}

export function addComment(node: string, text: string) {
  const d = So.addComment(store.doc, node, text, me());
  if (d !== store.doc) store.set(d);
}

export function editComment(id: string, text: string) {
  store.set(So.editComment(store.doc, id, text));
}

export function deleteComment(id: string) {
  store.set(So.deleteComment(store.doc, id));
}

export function resolveThread(node: string, resolved: boolean) {
  store.set(So.setResolved(store.doc, node, resolved));
  if (resolved) store.toast('Thread resolved ✓');
}

export function toggleVote(id: string) {
  const had = !!store.doc.votes[So.voteId(id, me().id)];
  store.set(So.toggleVote(store.doc, id, me()));
  if (!had) R.current?.pop(id);
}

/** Alt V: vote for every selected item (or take the votes back if they all have yours). */
export function voteSel() {
  const ids = store.ui.selection.filter((id) => store.doc.nodes[id] && store.doc.nodes[id].kind !== 'text');
  if (!ids.length) return store.toast('Select a topic, shape or sticky to vote for it');
  const mine = (id: string) => !!store.doc.votes[So.voteId(id, me().id)];
  const all = ids.every(mine);
  let d = store.doc;
  for (const id of ids) if (all || !mine(id)) d = So.toggleVote(d, id, me());
  store.set(d);
  if (!all) for (const id of ids) R.current?.pop(id);
}

export function clearVotes() {
  if (!Object.keys(store.doc.votes).length) return;
  store.set(So.clearVotes(store.doc));
  store.toast('Votes cleared — undo brings them back');
}
