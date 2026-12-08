/**
 * Comments and votes. Both live in their own collections next to the nodes,
 * one record per message / per vote, so two people commenting or voting on
 * the same topic at the same moment never overwrite each other.
 */
import type { Comment, Doc, Vote } from './types';
import { uid } from './doc';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const fin = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

export function cleanComment(v: any): Comment | undefined {
  if (!v || typeof v !== 'object' || typeof v.id !== 'string' || typeof v.node !== 'string' || typeof v.by !== 'string') return undefined;
  const text = str(v.text, 2000).trim();
  if (!text || !fin(v.at)) return undefined;
  const c: Comment = { id: v.id, node: v.node, by: str(v.by, 40), name: str(v.name, 24) || 'Guest', color: Math.abs(Math.round(fin(v.color) ? v.color : 0)) % 7, text, at: v.at };
  if (v.resolved === true) c.resolved = true;
  return c;
}

export function cleanVote(v: any): Vote | undefined {
  if (!v || typeof v !== 'object' || typeof v.node !== 'string' || typeof v.by !== 'string') return undefined;
  if (v.id !== voteId(v.node, v.by)) return undefined;
  return { id: v.id, node: v.node, by: str(v.by, 40), name: str(v.name, 24) || 'Guest', color: Math.abs(Math.round(fin(v.color) ? v.color : 0)) % 7 };
}

export const voteId = (node: string, by: string) => `${node}.${by}`;

/* ---------------------------------------------------------------- indexes */

export interface Thread {
  node: string;
  list: Comment[];
  resolved: boolean;
  last: number;
}

const threadCache = new WeakMap<object, Map<string, Thread>>();
/** Threads by node id, oldest message first. Cached per `doc.comments`. */
export function threads(doc: Doc): Map<string, Thread> {
  let m = threadCache.get(doc.comments);
  if (m) return m;
  m = new Map();
  for (const c of Object.values(doc.comments)) {
    if (!doc.nodes[c.node]) continue;
    let t = m.get(c.node);
    if (!t) m.set(c.node, (t = { node: c.node, list: [], resolved: true, last: 0 }));
    t.list.push(c);
    if (!c.resolved) t.resolved = false;
    if (c.at > t.last) t.last = c.at;
  }
  for (const t of m.values()) t.list.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  threadCache.set(doc.comments, m);
  return m;
}

const voteCache = new WeakMap<object, Map<string, Vote[]>>();
/** Votes by node id. Cached per `doc.votes`. */
export function votes(doc: Doc): Map<string, Vote[]> {
  let m = voteCache.get(doc.votes);
  if (m) return m;
  m = new Map();
  for (const v of Object.values(doc.votes)) {
    if (!doc.nodes[v.node]) continue;
    const l = m.get(v.node);
    if (l) l.push(v);
    else m.set(v.node, [v]);
  }
  for (const l of m.values()) l.sort((a, b) => (a.name < b.name ? -1 : 1));
  voteCache.set(doc.votes, m);
  return m;
}

export const voteCount = (doc: Doc, id: string) => votes(doc).get(id)?.length ?? 0;

/* ---------------------------------------------------------------- edits */

interface Who {
  id: string;
  name: string;
  color: number;
}

export function addComment(doc: Doc, node: string, text: string, me: Who): Doc {
  const t = text.trim().slice(0, 2000);
  if (!t || !doc.nodes[node]) return doc;
  const c: Comment = { id: uid(), node, by: me.id, name: me.name, color: me.color, text: t, at: Date.now() };
  // replying to a resolved thread reopens it
  return setResolved({ ...doc, comments: { ...doc.comments, [c.id]: c } }, node, false);
}

export function editComment(doc: Doc, id: string, text: string): Doc {
  const c = doc.comments[id];
  const t = text.trim().slice(0, 2000);
  if (!c || !t || t === c.text) return doc;
  return { ...doc, comments: { ...doc.comments, [id]: { ...c, text: t } } };
}

export function deleteComment(doc: Doc, id: string): Doc {
  if (!doc.comments[id]) return doc;
  const comments = { ...doc.comments };
  delete comments[id];
  return { ...doc, comments };
}

export function setResolved(doc: Doc, node: string, resolved: boolean): Doc {
  let comments: Record<string, Comment> | null = null;
  for (const c of Object.values(doc.comments)) {
    if (c.node !== node || !!c.resolved === resolved) continue;
    comments ??= { ...doc.comments };
    const n = { ...c };
    if (resolved) n.resolved = true;
    else delete n.resolved;
    comments[c.id] = n;
  }
  return comments ? { ...doc, comments } : doc;
}

export function toggleVote(doc: Doc, node: string, me: Who): Doc {
  if (!doc.nodes[node]) return doc;
  const id = voteId(node, me.id);
  const v = { ...doc.votes };
  if (v[id]) delete v[id];
  else v[id] = { id, node, by: me.id, name: me.name, color: me.color };
  return { ...doc, votes: v };
}

export function clearVotes(doc: Doc, nodes?: Set<string>): Doc {
  const v: Record<string, Vote> = {};
  for (const [id, x] of Object.entries(doc.votes)) if (nodes && !nodes.has(x.node)) v[id] = x;
  return { ...doc, votes: v };
}

/** Drops comments and votes whose node no longer exists. */
export function pruneSocial(doc: Doc, gone: Set<string>): Doc {
  if (!gone.size) return doc;
  let comments: Record<string, Comment> | null = null;
  for (const c of Object.values(doc.comments))
    if (gone.has(c.node)) {
      comments ??= { ...doc.comments };
      delete comments[c.id];
    }
  let vs: Record<string, Vote> | null = null;
  for (const v of Object.values(doc.votes))
    if (gone.has(v.node)) {
      vs ??= { ...doc.votes };
      delete vs[v.id];
    }
  return comments || vs ? { ...doc, comments: comments ?? doc.comments, votes: vs ?? doc.votes } : doc;
}

/** "just now", "5m", "3h", "2d", or a date. */
export function ago(at: number, now = Date.now()) {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)}d`;
  const d = new Date(at);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
