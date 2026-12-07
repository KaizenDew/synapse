import { routePartykitRequest } from 'partyserver';
import { YServer } from 'y-partyserver';
import * as Y from 'yjs';

/**
 * One Durable Object per room. y-partyserver speaks the Yjs sync and
 * awareness protocols over WebSockets; we only add persistence: the whole
 * Y.Doc is stored as a single update, split into chunks so big boards
 * (lots of ink) stay under the per-value storage limit.
 */
const CHUNK = 96 * 1024;

export class SynapseRoom extends YServer {
  static callbackOptions = { debounceWait: 1500, debounceMaxWait: 8000, timeout: 10000 };

  async onLoad() {
    const n = (await this.ctx.storage.get<number>('chunks')) ?? 0;
    if (!n) return;
    const keys = Array.from({ length: n }, (_, i) => `c${i}`);
    const parts = await this.ctx.storage.get<Uint8Array>(keys);
    const size = keys.reduce((a, k) => a + (parts.get(k)?.byteLength ?? 0), 0);
    const buf = new Uint8Array(size);
    let o = 0;
    for (const k of keys) {
      const p = parts.get(k);
      if (!p) return; // incomplete write, start from what clients bring
      buf.set(new Uint8Array(p), o);
      o += p.byteLength;
    }
    Y.applyUpdate(this.document, buf);
  }

  async onSave() {
    const u = Y.encodeStateAsUpdate(this.document);
    const n = Math.ceil(u.byteLength / CHUNK);
    const prev = (await this.ctx.storage.get<number>('chunks')) ?? 0;
    const entries: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) entries[`c${i}`] = u.slice(i * CHUNK, (i + 1) * CHUNK);
    entries.chunks = n;
    const keys = Object.keys(entries);
    for (let i = 0; i < keys.length; i += 120) {
      const batch: Record<string, unknown> = {};
      for (const k of keys.slice(i, i + 120)) batch[k] = entries[k];
      await this.ctx.storage.put(batch);
    }
    if (prev > n) await this.ctx.storage.delete(Array.from({ length: prev - n }, (_, i) => `c${n + i}`));
  }
}

interface Env {
  SynapseRoom: DurableObjectNamespace<SynapseRoom>;
  ALLOWED_ORIGINS?: string;
}

const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('Origin') ?? '';
    const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (origin && !LOCAL.test(origin) && !allowed.includes(origin)) return new Response('Origin not allowed', { status: 403 });
    const url = new URL(req.url);
    if (url.pathname === '/' || url.pathname === '/health') return new Response('synapse sync ✦ ok');
    const room = url.pathname.split('/')[3] ?? '';
    if (!/^[a-z0-9-]{4,40}$/i.test(room)) return new Response('Bad room', { status: 400 });
    return (await routePartykitRequest(req, env as unknown as Record<string, unknown>)) ?? new Response('Not found', { status: 404 });
  },
};
