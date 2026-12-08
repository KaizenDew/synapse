import type { Doc } from './types';
import { sanitize } from './doc';

/**
 * Share-by-URL: the whole board is JSON → deflate-raw (native
 * CompressionStream) → base64url, stored in the URL fragment. Fragments are
 * never sent to a server, so a shared board stays between you and the link.
 */

const r1 = (v: number) => Math.round(v * 10) / 10;

function compact(doc: Doc) {
  return {
    v: 1,
    n: Object.values(doc.nodes).map((n) => {
      const o: Record<string, unknown> = { i: n.id, k: n.kind, x: r1(n.x), y: r1(n.y), t: n.text, c: n.color };
      if (n.kind !== 'topic' && n.kind !== 'text') (o.w = r1(n.w)), (o.h = r1(n.h));
      if (n.parent) o.p = n.parent;
      if (n.rank) o.r = n.rank;
      if (n.side) o.s = n.side;
      if (n.collapsed) o.f = 1;
      if (n.layout) o.l = n.layout;
      if (n.task) o.a = n.task;
      return o;
    }),
    l: Object.values(doc.links).map((l) => [l.id, l.from, l.to, l.color]),
    s: Object.values(doc.strokes).map((s) => [s.id, s.color, r1(s.size), s.pts.map((v, i) => (i % 3 === 2 ? Math.round(v * 100) / 100 : r1(v)))]),
    m: Object.values(doc.comments).map((c) => [c.id, c.node, c.by, c.name, c.color, c.text, c.at, c.resolved ? 1 : 0]),
    o: Object.values(doc.votes).map((v) => [v.node, v.by, v.name, v.color]),
  };
}

function expand(c: any): unknown {
  const nodes: Record<string, unknown> = {};
  for (const o of c.n ?? [])
    nodes[o.i] = { id: o.i, kind: o.k, x: o.x, y: o.y, w: o.w ?? 100, h: o.h ?? 40, text: o.t ?? '', color: o.c ?? 0, parent: o.p ?? null, rank: o.r ?? 0, side: o.s, collapsed: !!o.f, layout: o.l, task: o.a };
  const links: Record<string, unknown> = {};
  for (const [id, from, to, color] of c.l ?? []) links[id] = { id, from, to, color };
  const strokes: Record<string, unknown> = {};
  for (const [id, color, size, pts] of c.s ?? []) strokes[id] = { id, color, size, pts };
  const comments: Record<string, unknown> = {};
  for (const [id, node, by, name, color, text, at, r] of c.m ?? []) comments[id] = { id, node, by, name, color, text, at, resolved: r === 1 };
  const votes: Record<string, unknown> = {};
  for (const [node, by, name, color] of c.o ?? []) votes[`${node}.${by}`] = { id: `${node}.${by}`, node, by, name, color };
  return { nodes, links, strokes, comments, votes };
}

function toB64url(buf: Uint8Array) {
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export async function encodeDoc(doc: Doc): Promise<string> {
  const json = JSON.stringify(compact(doc));
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return toB64url(new Uint8Array(await new Response(stream).arrayBuffer()));
}

export async function decodeDoc(code: string): Promise<Doc> {
  const bytes = fromB64url(code);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const json = await new Response(stream).text();
  return sanitize(expand(JSON.parse(json)));
}
