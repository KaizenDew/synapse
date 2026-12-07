import type { CNode, Doc, Status, Task } from './types';
import { depthOf, relayout, sized, withNode } from './doc';

export const STATUSES: Status[] = ['todo', 'doing', 'done'];
export const STATUS_LABEL: Record<Status, string> = { todo: 'To do', doing: 'In progress', done: 'Done' };
export const NEXT: Record<Status, Status> = { todo: 'doing', doing: 'done', done: 'todo' };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Defensive parse: anything malformed becomes undefined. */
export function cleanTask(t: unknown): Task | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const r = t as Record<string, unknown>;
  if (!STATUSES.includes(r.status as Status)) return undefined;
  const out: Task = { status: r.status as Status };
  if (typeof r.owner === 'string' && r.owner.trim()) out.owner = r.owner.trim().slice(0, 24);
  if (typeof r.start === 'string' && DATE.test(r.start)) out.start = r.start;
  if (typeof r.due === 'string' && DATE.test(r.due)) out.due = r.due;
  if (out.start && out.due && out.start > out.due) out.start = out.due;
  return out;
}

export const isTask = (n: CNode | undefined): n is CNode & { task: Task } => !!n && n.kind === 'topic' && !!n.task;

/** Replace (or remove) a topic's task. Re-measures, since the checkbox takes room. */
export function setTask(doc: Doc, id: string, task: Task | undefined): Doc {
  const n = doc.nodes[id];
  if (!n || n.kind !== 'topic') return doc;
  const t = task ? cleanTask(task) : undefined;
  const next: CNode = { ...n };
  if (t) next.task = t;
  else delete next.task;
  return relayout(withNode(doc, sized(next, depthOf(doc, id))), id);
}

export function patchTask(doc: Doc, id: string, p: Partial<Task>): Doc {
  const n = doc.nodes[id];
  if (!n || n.kind !== 'topic') return doc;
  const t = { ...(n.task ?? { status: 'todo' as Status }), ...p };
  for (const k of Object.keys(p) as (keyof Task)[]) if (p[k] === undefined) delete t[k];
  return setTask(doc, id, t);
}

export function tasks(doc: Doc): (CNode & { task: Task })[] {
  return Object.values(doc.nodes).filter(isTask);
}

const progCache = new WeakMap<object, Map<string, { done: number; total: number }>>();
/** For every topic that has tasks below it: how many of them are done. */
export function progress(doc: Doc) {
  const hit = progCache.get(doc.nodes);
  if (hit) return hit;
  const m = new Map<string, { done: number; total: number }>();
  for (const t of tasks(doc)) {
    let p = t.parent ? doc.nodes[t.parent] : undefined;
    let guard = 0;
    while (p && guard++ < 200) {
      const e = m.get(p.id) ?? { done: 0, total: 0 };
      e.total++;
      if (t.task.status === 'done') e.done++;
      m.set(p.id, e);
      p = p.parent ? doc.nodes[p.parent] : undefined;
    }
  }
  progCache.set(doc.nodes, m);
  return m;
}

/** Root › … › parent, for showing a task out of context. */
export function crumbs(doc: Doc, id: string): string[] {
  const out: string[] = [];
  let p = doc.nodes[id]?.parent ? doc.nodes[doc.nodes[id].parent!] : undefined;
  let guard = 0;
  while (p && guard++ < 50) {
    out.unshift(p.text || 'Untitled');
    p = p.parent ? doc.nodes[p.parent] : undefined;
  }
  return out;
}


/* ------------------------------------------------------------------ dates */

const pad = (v: number) => String(v).padStart(2, '0');
export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromISO = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const today = () => toISO(new Date());
export const addDays = (s: string, n: number) => {
  const d = fromISO(s);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
export const diffDays = (a: string, b: string) => Math.round((fromISO(b).getTime() - fromISO(a).getTime()) / 86400000);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthName = (m: number) => MON[m];
export function fmtDate(s: string) {
  const d = fromISO(s);
  const diff = diffDays(today(), s);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return `${MON[d.getMonth()]} ${d.getDate()}`;
}
export const overdue = (t: Task) => !!t.due && t.status !== 'done' && t.due < today();

/* ------------------------------------------------------------------ people */

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** A stable color for a name that isn't online right now. */
export function nameColor(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 7;
}
