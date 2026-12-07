import type { CNode, Kind } from './types';

export const FONT = '"Bricolage Grotesque", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

export interface Spec {
  size: number;
  weight: number;
  lh: number;
  px: number;
  py: number;
  /** Max text width for auto-sized nodes (0 = sized by the node). */
  max: number;
}

export function spec(kind: Kind, depth: number): Spec {
  if (kind === 'topic') {
    if (depth === 0) return { size: 26, weight: 700, lh: 1.15, px: 28, py: 17, max: 360 };
    if (depth === 1) return { size: 17, weight: 600, lh: 1.25, px: 18, py: 11, max: 280 };
    return { size: 14.5, weight: 500, lh: 1.3, px: 14, py: 8, max: 250 };
  }
  if (kind === 'text') return { size: 24, weight: 600, lh: 1.2, px: 4, py: 2, max: 640 };
  if (kind === 'sticky') return { size: 17, weight: 500, lh: 1.35, px: 20, py: 20, max: 0 };
  return { size: 16, weight: 500, lh: 1.3, px: 16, py: 12, max: 0 };
}

export const fontOf = (s: Spec) => `${s.weight} ${s.size}px ${FONT}`;

/** Room a task's checkbox takes at the start of a topic. */
export const checkW = (s: Spec) => Math.round(s.size * 1.1 + 8);

let mctx: CanvasRenderingContext2D | null = null;
const ctx = () => (mctx ??= document.createElement('canvas').getContext('2d')!);

const cache = new Map<string, string[]>();
export function clearTextCache() {
  cache.clear();
}

export function textWidth(s: string, font: string) {
  const c = ctx();
  c.font = font;
  return c.measureText(s).width;
}

/** Greedy word wrap with hard breaks for words longer than the line. Cached. */
export function wrap(text: string, font: string, max: number): string[] {
  const key = font + '|' + max + '|' + text;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = ctx();
  c.font = font;
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (max <= 0) {
      out.push(para);
      continue;
    }
    let line = '';
    for (const word of para.split(' ')) {
      const test = line ? line + ' ' + word : word;
      if (c.measureText(test).width <= max) {
        line = test;
        continue;
      }
      if (line) out.push(line);
      if (c.measureText(word).width <= max) {
        line = word;
        continue;
      }
      // break an over-long word into chunks
      let chunk = '';
      for (const ch of word) {
        if (c.measureText(chunk + ch).width > max && chunk) {
          out.push(chunk);
          chunk = ch;
        } else chunk += ch;
      }
      line = chunk;
    }
    out.push(line);
  }
  if (cache.size > 4000) cache.clear();
  cache.set(key, out);
  return out;
}

export function placeholder(kind: Kind, depth: number) {
  if (kind === 'topic') return depth === 0 ? 'Central idea' : 'New idea';
  if (kind === 'text') return 'Text';
  return '';
}

/** Auto-size for topics and free text. */
export function measure(n: CNode, depth: number): { w: number; h: number } {
  const s = spec(n.kind, depth);
  const f = fontOf(s);
  const lines = wrap(n.text || placeholder(n.kind, depth), f, s.max);
  let w = 0;
  for (const l of lines) w = Math.max(w, textWidth(l, f));
  w = Math.ceil(w + s.px * 2 + (n.kind === 'topic' && n.task ? checkW(s) : 0));
  const h = Math.ceil(lines.length * s.size * s.lh + s.py * 2);
  const minW = n.kind === 'topic' ? (depth === 0 ? 150 : 56) : 24;
  return { w: Math.max(w, minW), h };
}
