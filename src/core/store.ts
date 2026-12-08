import { useSyncExternalStore } from 'react';
import type { Doc, Theme, Tool } from './types';
import { emptyDoc } from './doc';

export type View = 'map' | 'board' | 'timeline';
export type Discuss = 'comments' | 'votes';

export interface UI {
  view: View;
  tool: Tool;
  selection: string[];
  editing: string | null;
  /** First keystroke when editing was started by typing. */
  editSeed: string | null;
  /** The node being edited was just created — drop it if left empty. */
  editNew: boolean;
  theme: Theme;
  color: number;
  penSize: number;
  palette: boolean;
  help: boolean;
  timeline: boolean;
  /** The side panel for comments or vote results, if open. */
  discuss: Discuss | null;
  templates: boolean;
  toast: { id: number; msg: string } | null;
}

/** Lets a live room take over undo/redo (per-user undo instead of snapshot undo). */
export interface UndoHook {
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
}

const savedTheme = (): Theme => {
  try {
    const t = localStorage.getItem('synapse.theme');
    if (t === 'dark' || t === 'light') return t;
  } catch {
    /* private mode */
  }
  return 'dark';
};

/**
 * A tiny external store. The document is immutable; history is simply an
 * array of document snapshots (structural sharing keeps it cheap), so undo,
 * redo and the time machine are all just "point at another snapshot".
 */
class Store {
  doc: Doc = emptyDoc();
  history: Doc[] = [this.doc];
  cursor = 0;
  /** Bumped when a whole new board is loaded (lets the renderer replay its intro). */
  epoch = 0;
  ui: UI = {
    view: 'map',
    tool: 'select',
    selection: [],
    editing: null,
    editSeed: null,
    editNew: false,
    theme: savedTheme(),
    color: 1,
    penSize: 4,
    palette: false,
    help: false,
    timeline: false,
    discuss: null,
    templates: false,
    toast: null,
  };
  undoHook: UndoHook | null = null;
  private ls = new Set<() => void>();

  subscribe = (l: () => void) => {
    this.ls.add(l);
    return () => void this.ls.delete(l);
  };

  private emit() {
    for (const l of this.ls) l();
  }

  notify() {
    this.emit();
  }

  get canUndo() {
    return this.undoHook ? this.dirty || this.undoHook.canUndo() : this.cursor > 0 || this.dirty;
  }

  get canRedo() {
    return this.undoHook ? this.undoHook.canRedo() : this.cursor < this.history.length - 1;
  }

  /** True when the time machine is showing the past rather than the live board. */
  get pastView() {
    return this.cursor < this.history.length - 1;
  }

  /**
   * Merge a change that came from somewhere else (a collaborator, or per-user
   * undo) into the newest snapshot. `asStep` records it as its own frame in
   * the time machine. If you are looking at the past, the present is updated
   * underneath you and you see it when you return.
   */
  external(fn: (d: Doc) => Doc, asStep = false) {
    const last = this.history.length - 1;
    const live = this.cursor === last;
    const base = this.history[last];
    const next = fn(base);
    this.history = this.history.slice();
    if (asStep && next !== base) {
      this.history.push(next);
      const shifted = this.history.length > 500;
      if (shifted) this.history.shift();
      if (live) this.cursor = this.history.length - 1;
      else if (shifted) this.cursor = Math.max(0, this.cursor - 1);
    } else this.history[last] = next;
    if (live) this.doc = this.doc === base ? next : fn(this.doc);
    const ed = this.ui.editing;
    if (ed && !this.doc.nodes[ed]) this.ui = { ...this.ui, editing: null };
    this.prune();
    this.emit();
  }

  get dirty() {
    return this.doc !== this.history[this.cursor];
  }

  /** Replace the document. `commit` decides whether this is an undo step. */
  set(doc: Doc, commit = true) {
    this.doc = doc;
    if (commit) this.push();
    this.emit();
  }

  commit() {
    if (!this.dirty) return;
    this.push();
    this.emit();
  }

  /** Throw away uncommitted changes. */
  revert() {
    this.doc = this.history[this.cursor];
    this.prune();
    this.emit();
  }

  private push() {
    if (!this.dirty) return;
    this.history = this.history.slice(0, this.cursor + 1);
    this.history.push(this.doc);
    if (this.history.length > 500) this.history.shift();
    this.cursor = this.history.length - 1;
  }

  reset(frames: Doc[]) {
    this.history = frames.length ? frames : [emptyDoc()];
    this.cursor = this.history.length - 1;
    this.doc = this.history[this.cursor];
    this.epoch++;
    this.ui = { ...this.ui, selection: [], editing: null };
    this.emit();
  }

  /** Swap the present snapshot in place (no new undo step), e.g. after fonts load. */
  replacePresent(doc: Doc) {
    this.history = this.history.slice();
    this.history[this.cursor] = doc;
    this.doc = doc;
    this.emit();
  }

  undo() {
    if (this.undoHook) {
      if (this.dirty) this.revert();
      else this.undoHook.undo();
      return;
    }
    if (this.dirty) this.doc = this.history[this.cursor];
    else if (this.cursor > 0) this.doc = this.history[--this.cursor];
    else return;
    this.ui = { ...this.ui, editing: null };
    this.prune();
    this.emit();
  }

  redo() {
    if (this.undoHook) return this.undoHook.redo();
    if (this.cursor >= this.history.length - 1) return;
    this.doc = this.history[++this.cursor];
    this.prune();
    this.emit();
  }

  travel(i: number) {
    i = Math.max(0, Math.min(this.history.length - 1, i));
    this.cursor = i;
    this.doc = this.history[i];
    this.ui = { ...this.ui, editing: null };
    this.prune();
    this.emit();
  }

  private prune() {
    const d = this.doc;
    const sel = this.ui.selection.filter((id) => d.nodes[id] || d.links[id] || d.strokes[id]);
    if (sel.length !== this.ui.selection.length) this.ui = { ...this.ui, selection: sel };
  }

  setUI(p: Partial<UI>) {
    this.ui = { ...this.ui, ...p };
    this.emit();
  }

  select(ids: string[]) {
    const cur = this.ui.selection;
    if (cur.length === ids.length && cur.every((v, i) => v === ids[i])) return;
    this.setUI({ selection: ids });
  }

  toast(msg: string) {
    const id = Date.now() + Math.random();
    this.setUI({ toast: { id, msg } });
    setTimeout(() => {
      if (this.ui.toast?.id === id) this.setUI({ toast: null });
    }, 2600);
  }
}

export const store = new Store();

export function useStore<T>(sel: (s: Store) => T): T {
  return useSyncExternalStore(store.subscribe, () => sel(store));
}
