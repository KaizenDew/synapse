/**
 * Ready-made boards for common team rituals. Each template is built around
 * (0, 0), then moved as a whole to free space beside what is already there.
 */
import { store } from './core/store';
import { camera } from './core/camera';
import * as D from './core/doc';
import { insertOutline, parseOutline } from './core/outline';
import { addDays, setTask, today } from './core/tasks';
import type { CNode, Doc, Kind, Task } from './core/types';

export interface Template {
  id: string;
  name: string;
  blurb: string;
  /** Accent color index for the gallery card. */
  color: number;
  build: (d: Doc) => [Doc, string[]];
}

/* ---------------------------------------------------------------- builders */

function shape(kind: Kind, x: number, y: number, w: number, h: number, text: string, color: number): CNode {
  return D.sized({ id: D.uid(), kind, x, y, w, h, text, color, parent: null }, 0);
}

function put(d: Doc, ns: CNode[]): [Doc, string[]] {
  const nodes = { ...d.nodes };
  for (const n of ns) nodes[n.id] = n;
  return [{ ...d, nodes }, ns.map((n) => n.id)];
}

/** A mind map from an outline. `tasks` maps a topic's text to task fields. */
function map(d: Doc, md: string, opts: { right?: boolean; tasks?: Record<string, Partial<Task>> } = {}): [Doc, string[]] {
  let [doc, rid] = insertOutline(d, parseOutline(md), 0, 0);
  if (opts.right) doc = D.layoutTree(D.patch(doc, { [rid]: { layout: 'right' } }), rid);
  const ids = [rid, ...D.descendants(doc, rid)];
  if (opts.tasks)
    for (const id of ids) {
      const t = opts.tasks[doc.nodes[id].text];
      if (t) doc = setTask(doc, id, { status: 'todo', ...t });
    }
  return [doc, ids];
}

/** Columns of frames, each with a heading and a few stickies. */
function columns(d: Doc, title: string, cols: { head: string; color: number; notes: string[] }[], h = 620): [Doc, string[]] {
  const W = 330,
    GAP = 40;
  const ns: CNode[] = [];
  const total = cols.length * W + (cols.length - 1) * GAP;
  ns.push(shape('text', 0, -h / 2 - 110, 0, 0, title, 7));
  cols.forEach((c, i) => {
    const cx = -total / 2 + W / 2 + i * (W + GAP);
    ns.push(shape('rect', cx, 0, W, h, '', c.color));
    ns.push(shape('text', cx, -h / 2 - 34, 0, 0, c.head, c.color));
    c.notes.forEach((t, j) => ns.push(shape('sticky', cx + (j % 2 ? 18 : -14), -h / 2 + 115 + j * 170, 230, 140, t, c.color)));
  });
  return put(d, ns);
}

const d = (n: number) => addDays(today(), n);

export const TEMPLATES: Template[] = [
  {
    id: 'brainstorm',
    name: 'Brainstorm',
    blurb: 'A question in the middle, ideas around it. Then dot-vote the best ones.',
    color: 3,
    build: (doc) => {
      const ns: CNode[] = [shape('ellipse', 0, 0, 360, 200, 'What should we build next?', 1)];
      const ideas = ['Faster onboarding', 'Offline mode', 'Templates for teams', 'Mobile app', 'Integrations', 'Dark launch to 10%'];
      ideas.forEach((t, i) => {
        const a = (i / ideas.length) * Math.PI * 2 - Math.PI / 2;
        ns.push(shape('sticky', Math.cos(a) * 440, Math.sin(a) * 330, 210, 150, t, [3, 2, 4, 5, 6, 1][i]));
      });
      ns.push(shape('text', 0, 520, 0, 0, 'Add ideas with S · open Votes and press Alt V to vote', 7));
      return put(doc, ns);
    },
  },
  {
    id: 'retro',
    name: 'Retrospective',
    blurb: 'Went well, to improve, action items. Vote on what to fix first.',
    color: 2,
    build: (doc) =>
      columns(doc, 'Sprint retrospective', [
        { head: 'Went well', color: 2, notes: ['Shipped live rooms on time', 'Pairing on the hard parts'] },
        { head: 'To improve', color: 4, notes: ['Too many meetings on Monday', 'Flaky end-to-end tests'] },
        { head: 'Action items', color: 1, notes: ['Move planning to Tuesday', 'Quarantine flaky tests'] },
      ]),
  },
  {
    id: 'sprint',
    name: 'Sprint plan',
    blurb: 'A goal and a backlog of tasks with dates, ready for the board and timeline.',
    color: 1,
    build: (doc) =>
      map(
        doc,
        `# Sprint 1
## Goal
- Ship the first public beta
## Backlog
- Sign-up flow
- Billing page
- Onboarding emails
## Quality
- Fix top 5 bugs
- Load test the API
## Release
- Release notes
- Launch post`,
        {
          right: true,
          tasks: {
            'Sign-up flow': { start: d(0), due: d(3) },
            'Billing page': { start: d(2), due: d(6) },
            'Onboarding emails': { start: d(5), due: d(8) },
            'Fix top 5 bugs': { start: d(1), due: d(9) },
            'Load test the API': { start: d(7), due: d(9) },
            'Release notes': { start: d(10), due: d(11) },
            'Launch post': { start: d(11), due: d(12) },
          },
        },
      ),
  },
  {
    id: 'roadmap',
    name: 'Roadmap',
    blurb: 'Now, next, later. Simple enough to keep honest.',
    color: 5,
    build: (doc) =>
      map(
        doc,
        `# Product roadmap
## Now
- Real-time collaboration
- Task board and timeline
## Next
- Comments and voting
- Templates
## Later
- Accounts and permissions
- AI assistant
- Integrations`,
        { right: true },
      ),
  },
  {
    id: 'swot',
    name: 'SWOT analysis',
    blurb: 'Strengths, weaknesses, opportunities and threats in four squares.',
    color: 6,
    build: (doc) => {
      const S = 420,
        G = 24;
      const q = [
        ['Strengths', 2, 'Fast, delightful canvas'],
        ['Weaknesses', 4, 'No accounts yet'],
        ['Opportunities', 1, 'Remote teams need one shared place'],
        ['Threats', 5, 'Big incumbents'],
      ] as const;
      const ns: CNode[] = [shape('text', 0, -S - G / 2 - 70, 0, 0, 'SWOT analysis', 7)];
      q.forEach(([head, c, note], i) => {
        const cx = (i % 2 ? 1 : -1) * (S / 2 + G / 2);
        const cy = (i < 2 ? -1 : 1) * (S / 2 + G / 2);
        ns.push(shape('rect', cx, cy, S, S, '', c));
        ns.push(shape('text', cx, cy - S / 2 + 36, 0, 0, head, c));
        ns.push(shape('sticky', cx, cy + 30, 220, 150, note, c));
      });
      return put(doc, ns);
    },
  },
  {
    id: 'meeting',
    name: 'Meeting notes',
    blurb: 'Agenda, notes, decisions, and action items that become tasks.',
    color: 4,
    build: (doc) =>
      map(
        doc,
        `# Weekly sync
## Agenda
- Wins of the week
- Blockers
- Next steps
## Notes
- Write as we go
## Decisions
- Decide one thing, write it here
## Action items
- Share the recording
- Follow up on blockers`,
        { tasks: { 'Share the recording': { due: d(1) }, 'Follow up on blockers': { due: d(3) } } },
      ),
  },
];

/** Insert a template beside whatever is on the board, select it and fly there. */
export function insertTemplate(id: string) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return;
  const before = store.doc;
  const [built, ids] = t.build(D.emptyDoc());
  const b = D.docBounds(built)!;
  const have = D.docBounds(before);
  const ox = have ? have.x1 + 320 - b.x0 : -(b.x0 + b.x1) / 2;
  const oy = have ? (have.y0 + have.y1) / 2 - (b.y0 + b.y1) / 2 : -(b.y0 + b.y1) / 2;
  const [doc, newIds] = D.cloneItems(built, before, ids, ox, oy, false);
  store.set(doc);
  store.setUI({ templates: false, view: 'map', tool: 'select' });
  store.select(newIds);
  requestAnimationFrame(() => {
    const all = new Set(newIds.flatMap((i) => [i, ...D.descendants(store.doc, i)]));
    const nb = D.docBounds(store.doc, all);
    if (nb) camera.fit(nb, { maxZ: 1.1 });
  });
  store.toast(`${t.name} added ✦`);
}
