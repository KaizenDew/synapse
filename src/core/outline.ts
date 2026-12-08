import type { CNode, Doc, Stroke } from './types';
import { docBounds, emptyDoc, kids, layoutTree, sized, uid, withNode } from './doc';
import { addDays, setTask, today } from './tasks';
import { addComment, toggleVote } from './social';
import type { Task } from './types';

export interface ONode {
  text: string;
  children: ONode[];
}

/**
 * Parses indented text / Markdown (headings, bullets, numbered lists,
 * checkboxes) into a tree. Headings always nest above list items.
 */
export function parseOutline(src: string): ONode[] {
  const roots: ONode[] = [];
  const stack: { ind: number; node: ONode }[] = [];
  for (const raw of src.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const ws = raw.match(/^[\t ]*/)![0].replace(/\t/g, '    ').length;
    let t = raw.trim();
    let ind = 1000 + ws;
    const h = t.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      ind = h[1].length;
      t = h[2];
    } else t = t.replace(/^([-*+•–]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s+/, '');
    t = t
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/__(.+?)__/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .trim();
    if (!t) continue;
    const node: ONode = { text: t.slice(0, 400), children: [] };
    while (stack.length && stack[stack.length - 1].ind >= ind) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    stack.push({ ind, node });
  }
  return roots;
}

export const countOutline = (o: ONode[]): number => o.reduce((s, n) => s + 1 + countOutline(n.children), 0);

export function insertOutline(doc: Doc, roots: ONode[], x: number, y: number): [Doc, string] {
  const tree: ONode = roots.length === 1 ? roots[0] : { text: 'Ideas', children: roots };
  const nodes = { ...doc.nodes };
  const make = (o: ONode, parent: string | null, depth: number, color: number, rank: number): string => {
    const id = uid();
    nodes[id] = sized({ id, kind: 'topic', x, y, w: 0, h: 0, text: o.text, color, parent, rank }, depth);
    o.children.forEach((c, i) => make(c, id, depth + 1, depth === 0 ? 1 + (i % 6) : color, i + 1));
    return id;
  };
  const rid = make(tree, null, 0, 0, 0);
  return [layoutTree({ ...doc, nodes }, rid), rid];
}

/* ---------------------------------------------------------------- demo board */

const DEMO = `Synapse
  Think in branches
    Tab adds a child
    Enter adds a sibling
    Just start typing to rename
    Drag a topic onto another
  Move like water
    Scroll or pinch to zoom
    Space + drag to pan
    Shift + 1 fits everything
  Paste an outline
    Markdown lists become maps
    Try any bulleted list
  Time travel
    Every change is a frame
    Press play to watch this board being built
  Share by URL
    The board is compressed into the link
    No server, no account`;

function node(kind: CNode['kind'], x: number, y: number, w: number, h: number, text: string, color: number): CNode {
  return sized({ id: uid(), kind, x, y, w, h, text, color, parent: null }, 0);
}

/** The demo board, as a list of history frames — so "replay" shows it being built. */
export function demoFrames(): Doc[] {
  const [full, rid] = insertOutline(emptyDoc(), parseOutline(DEMO), 0, 0);
  const order: string[] = [];
  const q = [rid];
  while (q.length) {
    const id = q.shift()!;
    order.push(id);
    q.push(...kids(full, id).map((k) => k.id));
  }
  const frames: Doc[] = [];
  let nodes: Record<string, CNode> = {};
  for (const id of order) {
    nodes = { ...nodes, [id]: full.nodes[id] };
    frames.push(layoutTree({ ...emptyDoc(), nodes }, rid));
  }
  let d = frames[frames.length - 1];
  const b = docBounds(d)!;
  const push = (nd: Doc) => {
    d = nd;
    frames.push(d);
  };

  const title = node('text', 0, b.y0 - 130, 0, 0, 'A canvas for thinking out loud.', 7);
  push(withNode(d, title));

  // hand-drawn underline, generated with a little wobble and pressure
  const pts: number[] = [];
  const tw = title.w * 0.46;
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    pts.push(-tw + t * tw * 2, title.y + 30 + Math.sin(t * Math.PI * 1.3) * 5 - t * 4, 0.35 + Math.sin(t * Math.PI) * 0.65);
  }
  const ink: Stroke = { id: uid(), pts, color: 0, size: 6 };
  push({ ...d, strokes: { [ink.id]: ink } });

  const sticky = node(
    'sticky',
    b.x1 - 60,
    b.y0 - 150,
    220,
    190,
    "Hi! I'm a sticky note.\n\nPress Ctrl/⌘ + K to find every command.",
    3,
  );
  push(withNode(d, sticky));

  const fy = b.y1 + 190;
  const r = node('rect', -330, fy, 190, 96, 'An idea', 2);
  const dm = node('diamond', 0, fy, 200, 130, 'Worth it?', 4);
  const el = node('ellipse', 330, fy, 190, 104, 'Ship it ✦', 0);
  push(withNode(d, r));
  push(withNode(d, dm));
  push(withNode(d, el));

  const link = (from: string, to: string, color: number) => {
    const id = uid();
    push({ ...d, links: { ...d.links, [id]: { id, from, to, color } } });
  };
  link(r.id, dm.id, 2);
  link(dm.id, el.id, 0);
  link(sticky.id, rid, 3);

  // a small plan whose topics are tasks: open the Board or Timeline to see it from other angles
  const PLAN = `# Launch plan
- Research
  - Interview 5 users
  - Competitor teardown
- Build
  - Canvas engine
  - Live rooms
  - Polish the details
- Ship
  - Write the README
  - Deploy to Pages`;
  const [pd, pid] = insertOutline(d, parseOutline(PLAN), 0, fy + 420);
  push(pd);
  const t0 = today();
  const plan: Record<string, Task> = {
    'Interview 5 users': { status: 'done', owner: 'Ada', start: addDays(t0, -9), due: addDays(t0, -5) },
    'Competitor teardown': { status: 'done', owner: 'Kai', start: addDays(t0, -7), due: addDays(t0, -4) },
    'Canvas engine': { status: 'doing', owner: 'Noor', start: addDays(t0, -4), due: addDays(t0, 3) },
    'Live rooms': { status: 'doing', owner: 'Kai', start: addDays(t0, -1), due: addDays(t0, 6) },
    'Polish the details': { status: 'todo', start: addDays(t0, 5), due: addDays(t0, 9) },
    'Write the README': { status: 'todo', owner: 'Ada', due: addDays(t0, 10) },
    'Deploy to Pages': { status: 'todo', owner: 'Noor', start: addDays(t0, 11), due: addDays(t0, 12) },
  };
  let td = d;
  for (const n of Object.values(td.nodes)) if (plan[n.text]) td = setTask(td, n.id, plan[n.text]);
  void pid;
  push(td);

  // a little conversation, so comments and votes show up on first look
  const byText = (t: string) => Object.values(td.nodes).find((n) => n.text === t)?.id;
  const ada = { id: 'demoada', name: 'Ada', color: 2 },
    kai = { id: 'demokai', name: 'Kai', color: 4 },
    noor = { id: 'demonoor', name: 'Noor', color: 3 };
  const now = Date.now();
  let sd = td;
  const say = (node: string | undefined, who: typeof ada, text: string, minsAgo: number) => {
    if (!node) return;
    sd = addComment(sd, node, text, who);
    const id = Object.keys(sd.comments).find((k) => !td.comments[k] && sd.comments[k].text === text)!;
    sd = { ...sd, comments: { ...sd.comments, [id]: { ...sd.comments[id], at: now - minsAgo * 60_000 } } };
  };
  const polish = byText('Polish the details');
  say(polish, kai, 'Can we fit the empty states in here too?', 95);
  say(polish, noor, 'Yes, and the keyboard hints. I can pair on it Thursday.', 40);
  say(byText('Live rooms'), ada, 'Tested with 6 people, cursors feel great 🎉', 180);
  for (const [t, who] of [
    ['Live rooms', ada],
    ['Live rooms', noor],
    ['Live rooms', kai],
    ['Polish the details', kai],
    ['Canvas engine', noor],
  ] as const) {
    const id = byText(t);
    if (id) sd = toggleVote(sd, id, who);
  }
  push(sd);
  return frames;
}
