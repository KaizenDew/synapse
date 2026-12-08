import { useRoom } from '../collab/room';
import { useEffect, useMemo, useRef, useState } from 'react';
import { store, useStore } from '../core/store';
import * as A from '../actions';
import { Icon } from './Icon';

/* ------------------------------------------------------------------ fuzzy */

/** Subsequence match with bonuses for word starts and runs. Returns matched indices. */
function fuzzy(q: string, s: string): { score: number; hits: number[] } | null {
  if (!q) return { score: 0, hits: [] };
  const ql = q.toLowerCase();
  const sl = s.toLowerCase();
  let qi = 0;
  let score = 0;
  let run = 0;
  const hits: number[] = [];
  for (let i = 0; i < sl.length && qi < ql.length; i++) {
    if (sl[i] === ql[qi]) {
      const start = i === 0 || /[\s\-/:]/.test(sl[i - 1]);
      run++;
      score += 1 + (start ? 3 : 0) + run * 0.6;
      hits.push(i);
      qi++;
    } else run = 0;
  }
  if (qi < ql.length) return null;
  return { score: score - s.length * 0.01, hits };
}

function Hl({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const set = new Set(hits);
  return (
    <>
      {[...text].map((c, i) =>
        set.has(i) ? (
          <mark key={i}>{c}</mark>
        ) : (
          <span key={i}>{c}</span>
        ),
      )}
    </>
  );
}

/* ------------------------------------------------------------------ palette */

export function Palette() {
  const open = useStore((s) => s.ui.palette);
  return open ? <PaletteInner /> : null;
}

interface Item {
  key: string;
  label: string;
  group: string;
  icon: string;
  keys?: string;
  run: () => void;
}

function PaletteInner() {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const close = () => store.setUI({ palette: false });

  const items = useMemo(() => {
    const cmds: Item[] = A.commands().map((c) => ({ key: c.id, label: c.label, group: 'Commands', icon: c.icon, keys: c.keys, run: c.run }));
    const nodes: Item[] = Object.values(store.doc.nodes)
      .filter((n) => n.text.trim())
      .map((n) => ({ key: 'n' + n.id, label: n.text.replace(/\s+/g, ' ').slice(0, 80), group: 'Jump to', icon: n.kind === 'topic' ? 'topic' : n.kind, run: () => A.jumpTo(n.id) }));
    const scored = [...cmds, ...(q ? nodes : nodes.slice(0, 6))]
      .map((it) => ({ it, m: fuzzy(q, it.label) }))
      .filter((x) => x.m)
      .sort((a, b) => (q ? b.m!.score - a.m!.score : 0));
    return scored.slice(0, 50);
  }, [q]);

  useEffect(() => setI(0), [q]);
  useEffect(() => {
    list.current?.querySelector('.pi.on')?.scrollIntoView({ block: 'nearest' });
  }, [i]);

  const run = (it: Item) => {
    close();
    requestAnimationFrame(() => it.run());
  };

  let lastGroup = '';
  return (
    <div className="scrim" onPointerDown={close}>
      <div className="palette panel" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <div className="pal-input">
          <Icon name="search" size={18} />
          <input
            autoFocus
            value={q}
            placeholder="Search commands or jump to any topic…"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              else if (e.key === 'ArrowDown') e.preventDefault(), setI((v) => Math.min(items.length - 1, v + 1));
              else if (e.key === 'ArrowUp') e.preventDefault(), setI((v) => Math.max(0, v - 1));
              else if (e.key === 'Enter' && items[i]) run(items[i].it);
            }}
          />
          <kbd>esc</kbd>
        </div>
        <div className="pal-list" ref={list}>
          {items.length === 0 && <div className="pal-empty">Nothing matches “{q}”</div>}
          {items.map(({ it, m }, idx) => {
            const head = it.group !== lastGroup ? (lastGroup = it.group) : null;
            return (
              <div key={it.key}>
                {head && <div className="pal-group">{head}</div>}
                <button className={'pi' + (idx === i ? ' on' : '')} onMouseMove={() => setI(idx)} onClick={() => run(it)}>
                  <Icon name={it.icon} size={16} />
                  <span className="pi-label">
                    <Hl text={it.label} hits={m!.hits} />
                  </span>
                  {it.keys && <kbd>{it.keys}</kbd>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ help */

const HELP: [string, [string, string][]][] = [
  [
    'Mind mapping',
    [
      ['Tab', 'Add a child topic'],
      ['Enter', 'Add a sibling'],
      ['Any key', 'Start typing to rename'],
      ['F2', 'Edit text'],
      ['/', 'Collapse / expand branch'],
      ['Alt ↑ ↓', 'Reorder among siblings'],
      ['← → ↑ ↓', 'Walk between nodes'],
      ['Drag ⊕', 'Pull a new branch out'],
      ['Drag onto topic', 'Re-parent a branch'],
    ],
  ],
  [
    'Canvas',
    [
      ['Double-click', 'New topic / edit'],
      ['Space + drag', 'Pan (or middle mouse)'],
      ['Ctrl + scroll', 'Zoom (pinch on trackpads)'],
      ['⇧ 1 / ⇧ 2', 'Fit all / fit selection'],
      ['⇧ 0', 'Zoom to 100%'],
      ['Ctrl K', 'Command palette'],
    ],
  ],
  [
    'Editing',
    [
      ['Ctrl Z / Ctrl ⇧ Z', 'Undo / redo'],
      ['Ctrl D', 'Duplicate'],
      ['Alt + drag', 'Drag a copy'],
      ['Ctrl C / V', 'Copy / paste'],
      ['Paste a list', 'Markdown outline → mind map'],
      ['Hold Ctrl', 'Disable smart guides while dragging'],
      ['Del', 'Delete'],
    ],
  ],
  [
    'Tools',
    [
      ['V  H', 'Select · Pan'],
      ['M  S  T', 'Topic · Sticky · Text'],
      ['R  O  D', 'Rectangle · Ellipse · Decision'],
      ['A', 'Connector'],
      ['P  E  L', 'Pen · Eraser · Laser'],
    ],
  ],
  [
    'Plan & decide',
    [
      ['Ctrl Enter', 'Make a task / next status'],
      ['Alt 1  2  3', 'Map · Board · Timeline'],
      ['Alt C', 'Comment on the selection'],
      ['Alt V', 'Vote for the selection'],
      ['Ctrl K → Templates', 'Retro, sprint plan, SWOT…'],
    ],
  ],
];

export function Help() {
  const open = useStore((s) => s.ui.help);
  if (!open) return null;
  const close = () => store.setUI({ help: false });
  return (
    <div className="scrim" onPointerDown={close}>
      <div className="help panel" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <header>
          <h2>Shortcuts</h2>
          <button className="ib" onClick={close} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="help-grid">
          {HELP.map(([title, rows]) => (
            <section key={title}>
              <h3>{title}</h3>
              {rows.map(([k, d]) => (
                <div className="help-row" key={k + d}>
                  <kbd>{k}</kbd>
                  <span>{d}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <footer>
          Custom Canvas2D renderer · spring physics · van Wijk smooth zoom · zero runtime deps beyond React.
        </footer>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ time machine */

export function Timeline() {
  const open = useStore((s) => s.ui.timeline);
  const len = useStore((s) => s.history.length);
  const cur = useStore((s) => s.cursor);
  const live = useRoom((r) => !!r.id);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      if (store.cursor >= store.history.length - 1) return setPlaying(false);
      store.travel(store.cursor + 1);
    }, 170);
    return () => clearInterval(id);
  }, [playing]);

  useEffect(() => {
    if (!open) setPlaying(false);
  }, [open]);

  const toggle = () => {
    if (!playing && store.cursor >= store.history.length - 1) store.travel(0);
    setPlaying((p) => !p);
  };

  const pct = len > 1 ? (cur / (len - 1)) * 100 : 100;
  return (
    <div className={'timeline panel' + (open ? ' open' : '')}>
      <button className="tl-play" onClick={toggle} aria-label={playing ? 'Pause' : 'Replay history'} data-tip={playing ? 'Pause' : 'Replay from the start'}>
        <Icon name={playing ? 'pause' : 'play'} size={16} />
      </button>
      <div className="tl-track" style={{ ['--p' as string]: `${pct}%`, ['--n' as string]: Math.min(len, 160) }}>
        <input
          type="range"
          min={0}
          max={Math.max(0, len - 1)}
          value={cur}
          onChange={(e) => {
            setPlaying(false);
            store.travel(+e.target.value);
          }}
          aria-label="History"
        />
      </div>
      <span className="tl-label mono">
        {String(cur + 1).padStart(2, '0')}
        <i>/</i>
        {String(len).padStart(2, '0')}
      </span>
      {live && cur < len - 1 && (
        <button
          className="tl-restore"
          onClick={() => {
            const d = store.history[store.cursor];
            setPlaying(false);
            store.travel(store.history.length - 1);
            store.set(d);
            store.setUI({ timeline: false });
            store.toast('Restored that version for everyone · undo brings it back');
          }}
          data-tip="Make this the live board for everyone"
        >
          <Icon name="restore" size={15} />
          <span>Restore</span>
        </button>
      )}
      <button className="ib" onClick={() => store.setUI({ timeline: false })} aria-label="Close time machine">
        <Icon name="x" size={15} />
      </button>
    </div>
  );
}
