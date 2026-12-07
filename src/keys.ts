import { room, stopFollow } from './collab/room';
import { store } from './core/store';
import type { Tool } from './core/types';
import * as A from './actions';
import { ix } from './canvas/interaction';

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  h: 'hand',
  m: 'topic',
  r: 'rect',
  o: 'ellipse',
  d: 'diamond',
  s: 'sticky',
  t: 'text',
  a: 'link',
  p: 'pen',
  e: 'eraser',
  l: 'laser',
};

export const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

export function onKeyDown(e: KeyboardEvent) {
  if (isTyping(e.target)) return;
  const ui = store.ui;
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  if (ui.help) {
    if (k === 'Escape' || k === '?') store.setUI({ help: false });
    return;
  }
  if (ui.palette) return;
  if (k === ' ') {
    ix.space = true;
    e.preventDefault();
    return;
  }

  if (mod) {
    switch (k.toLowerCase()) {
      case 'z':
        e.preventDefault();
        return e.shiftKey ? store.redo() : store.undo();
      case 'y':
        e.preventDefault();
        return store.redo();
      case 'k':
        e.preventDefault();
        return store.setUI({ palette: true });
      case 'a':
        e.preventDefault();
        return A.selectAll();
      case 'd':
        e.preventDefault();
        return A.duplicate();
      case 'c':
        if (ui.selection.length) e.preventDefault(), A.copy(false);
        return;
      case 'x':
        if (ui.selection.length) e.preventDefault(), A.copy(true);
        return;
      case 's':
        e.preventDefault();
        return store.toast('Saved — it always is, locally ✓');
      case 'e':
        e.preventDefault();
        return A.exportPNG();
      case '0':
        e.preventDefault();
        return A.zoomTo(1);
      case '=':
      case '+':
        e.preventDefault();
        return A.zoomStep(1);
      case '-':
        e.preventDefault();
        return A.zoomStep(-1);
    }
    return;
  }

  const sel = ui.selection;
  const one = sel.length === 1 ? store.doc.nodes[sel[0]] : undefined;

  if (e.shiftKey && (e.code === 'Digit1' || k === '!')) return A.fitAll();
  if (e.shiftKey && (e.code === 'Digit2' || k === '@')) return A.fitSelection();
  if (e.shiftKey && (e.code === 'Digit0' || k === ')')) return A.zoomTo(1);

  switch (k) {
    case 'Escape':
      if (room.following !== null) return stopFollow();
      if (sel.length) store.select([]);
      else store.setUI({ tool: 'select', timeline: false });
      return;
    case 'Delete':
    case 'Backspace':
      e.preventDefault();
      return A.deleteSelection();
    case 'Tab':
      e.preventDefault();
      if (one?.kind === 'topic') A.addChildOf(one.id);
      else if (!sel.length) A.newRootAtCenter();
      return;
    case 'Enter':
      e.preventDefault();
      if (one?.kind === 'topic' && !e.shiftKey) A.addSiblingOf(one.id);
      else if (one) A.startEdit(one.id);
      return;
    case 'F2':
      e.preventDefault();
      if (one) A.startEdit(one.id);
      return;
    case '/':
      if (one) {
        e.preventDefault();
        A.toggleCollapse(one.id);
        return;
      }
      break;
    case 'ArrowLeft':
    case 'ArrowRight':
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      const dx = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
      const dy = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
      if (e.altKey && dy) return A.reorderSel(dy as -1 | 1);
      if (e.shiftKey || (sel.length > 0 && !one)) return A.nudge(dx * (e.shiftKey ? 20 : 2), dy * (e.shiftKey ? 20 : 2));
      if (one) return A.navigate(dx, dy);
      return;
    }
  }

  // XMind-style: with one node selected, just start typing to replace its text.
  if (one && k.length === 1 && !e.altKey) {
    e.preventDefault();
    A.startEdit(one.id, k);
    return;
  }
  if (k === '?') return store.setUI({ help: true });
  const tool = TOOL_KEYS[k.toLowerCase()];
  if (tool && !e.altKey) store.setUI({ tool });
}

export function onKeyUp(e: KeyboardEvent) {
  if (e.key === ' ') ix.space = false;
}
