import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { store, useStore } from '../core/store';
import { camera } from '../core/camera';
import type { Tool } from '../core/types';
import { HUES, hue } from '../core/colors';
import { R } from '../canvas/renderer';
import { ix } from '../canvas/interaction';
import * as A from '../actions';
import { restoreBackup } from '../persist';
import { Icon } from './Icon';
import { RoomBar, useBoardWhere } from './Room';
import { threads } from '../core/social';

const TOOLS: { id: Tool; icon: string; label: string; key: string }[][] = [
  [
    { id: 'select', icon: 'select', label: 'Select', key: 'V' },
    { id: 'hand', icon: 'hand', label: 'Pan', key: 'H' },
  ],
  [
    { id: 'topic', icon: 'topic', label: 'Mind map topic', key: 'M' },
    { id: 'sticky', icon: 'sticky', label: 'Sticky note', key: 'S' },
    { id: 'rect', icon: 'rect', label: 'Rectangle', key: 'R' },
    { id: 'ellipse', icon: 'ellipse', label: 'Ellipse', key: 'O' },
    { id: 'diamond', icon: 'diamond', label: 'Decision', key: 'D' },
    { id: 'text', icon: 'text', label: 'Text', key: 'T' },
    { id: 'link', icon: 'arrow', label: 'Connector', key: 'A' },
  ],
  [
    { id: 'pen', icon: 'pen', label: 'Pen', key: 'P' },
    { id: 'eraser', icon: 'eraser', label: 'Eraser', key: 'E' },
    { id: 'laser', icon: 'laser', label: 'Laser pointer', key: 'L' },
  ],
];

/* ------------------------------------------------------------------ toolbar */

export function Toolbar() {
  const tool = useStore((s) => s.ui.tool);
  const color = useStore((s) => s.ui.color);
  const theme = useStore((s) => s.ui.theme);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const ind = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const b = refs.current[tool];
    const i = ind.current;
    if (b && i) {
      i.style.transform = `translateX(${b.offsetLeft}px)`;
      i.style.width = `${b.offsetWidth}px`;
    }
  }, [tool]);

  const showInk = tool === 'pen';
  return (
    <div className="toolbar-wrap">
      <div className="toolbar panel" role="toolbar">
        <div className="tb-indicator" ref={ind} />
        {TOOLS.map((group, gi) => (
          <div className="tb-group" key={gi}>
            {group.map((t) => (
              <button
                key={t.id}
                ref={(el) => {
                  refs.current[t.id] = el;
                }}
                className={'tb-btn' + (tool === t.id ? ' on' : '')}
                onClick={() => store.setUI({ tool: t.id })}
                data-tip={`${t.label} · ${t.key}`}
                aria-label={t.label}
              >
                <Icon name={t.icon} size={19} />
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className={'ink-pop panel' + (showInk ? ' show' : '')}>
        {HUES.map((h, i) => (
          <button key={h.name} className={'swatch' + (color === i ? ' on' : '')} style={{ ['--c' as string]: hue(i, theme) }} onClick={() => store.setUI({ color: i })} aria-label={h.name} />
        ))}
        <span className="sep" />
        {[2, 4, 8].map((s) => (
          <PenSize key={s} size={s} />
        ))}
      </div>
    </div>
  );
}

function PenSize({ size }: { size: number }) {
  const cur = useStore((s) => s.ui.penSize);
  return (
    <button className={'pen-size' + (cur === size ? ' on' : '')} onClick={() => store.setUI({ penSize: size })} aria-label={`Pen size ${size}`}>
      <i style={{ width: size + 3, height: size + 3 }} />
    </button>
  );
}

/* ------------------------------------------------------------------ top bar */

export function TopBar() {
  const count = useStore((s) => Object.keys(s.doc.nodes).length);
  const theme = useStore((s) => s.ui.theme);
  const timeline = useStore((s) => s.ui.timeline);
  const discuss = useStore((s) => s.ui.discuss);
  const openThreads = useStore((s) => {
    let n = 0;
    for (const t of threads(s.doc).values()) if (!t.resolved) n++;
    return n;
  });
  const where = useBoardWhere();
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  const item = (icon: string, label: string, run: () => void, kbd?: string) => (
    <button
      className="menu-item"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => {
        setMenu(false);
        run();
      }}
    >
      <Icon name={icon} size={16} />
      <span>{label}</span>
      {kbd && <kbd>{kbd}</kbd>}
    </button>
  );

  return (
    <>
      <div className="brand panel">
        <Logo />
        <div className="brand-text">
          <b>Synapse</b>
          <span>
            {count} {count === 1 ? 'node' : 'nodes'} · {where}
          </span>
        </div>
      </div>
      <div className="actions">
        <button className="icon-btn panel" data-tip="Command palette · Ctrl K" onClick={() => store.setUI({ palette: true })} aria-label="Command palette">
          <Icon name="command" />
        </button>
        <button className={'icon-btn panel' + (timeline ? ' on' : '')} data-tip="Time machine" onClick={() => store.setUI({ timeline: !store.ui.timeline })} aria-label="Time machine">
          <Icon name="history" />
        </button>
        <button className={'icon-btn panel talk-btn' + (discuss ? ' on' : '')} data-tip="Comments & votes · Alt C" onClick={() => A.toggleDiscuss('comments')} aria-label="Comments and votes">
          <Icon name="chat" />
          {openThreads > 0 && <em className="dot-count">{openThreads}</em>}
        </button>
        <button className="icon-btn panel" data-tip={theme === 'dark' ? 'Light mode' : 'Dark mode'} onClick={A.toggleTheme} aria-label="Toggle theme">
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
        <div className="menu-anchor">
          <button
            className={'icon-btn panel' + (menu ? ' on' : '')}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setMenu((m) => !m)}
            aria-label="Menu"
          >
            <Icon name="dots" />
          </button>
          {menu && (
            <div className="menu panel" onPointerDown={(e) => e.stopPropagation()}>
              {item('image', 'Export PNG', A.exportPNG, 'Ctrl E')}
              {item('file', 'Export JSON', A.exportJSON)}
              {item('upload', 'Import JSON…', A.importJSON)}
              <hr />
              {item('template', 'Templates…', () => store.setUI({ templates: true }))}
              {item('sparkle', 'Load demo board', A.loadDemo)}
              {item('history', 'Restore previous board', restoreBackup)}
              {item('trash', 'New empty board', A.newBoard)}
              <hr />
              {item('help', 'Keyboard shortcuts', () => store.setUI({ help: true }), '?')}
            </div>
          )}
        </div>
        <RoomBar />
        <button className="share-btn" onClick={A.shareLink} data-tip="Copy a snapshot link (the board lives in the URL)">
          <Icon name="link2" size={16} />
          <span>Share</span>
        </button>
      </div>
    </>
  );
}

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path className="logo-path" d="M8 21c4 0 4-9 8.5-9S21 21 24 21" stroke="var(--accent)" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <circle cx="8" cy="21" r="3.4" fill="var(--accent)" />
      <circle cx="24" cy="21" r="3.4" fill="#9d8cff" />
      <circle className="logo-pulse" cx="16.5" cy="12" r="2.8" fill="#4fe0c8" />
    </svg>
  );
}

/* ------------------------------------------------------------------ zoom & history */

export function ZoomBar() {
  const label = useRef<HTMLButtonElement>(null);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  useEffect(() => {
    let raf = 0;
    let last = '';
    const loop = () => {
      const t = Math.round(camera.z * 100) + '%';
      if (t !== last && label.current) label.current.textContent = last = t;
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="zoombar">
      <div className="panel seg">
        <button onClick={() => A.zoomStep(-1)} aria-label="Zoom out" data-tip="Zoom out · Ctrl −">
          <Icon name="minus" size={16} />
        </button>
        <button ref={label} className="zoom-label mono" onClick={() => A.zoomTo(1)} data-tip="Reset to 100% · ⇧0">
          100%
        </button>
        <button onClick={() => A.zoomStep(1)} aria-label="Zoom in" data-tip="Zoom in · Ctrl +">
          <Icon name="plus" size={16} />
        </button>
        <button onClick={() => A.fitAll()} aria-label="Fit" data-tip="Fit everything · ⇧1">
          <Icon name="fit" size={16} />
        </button>
      </div>
      <div className="panel seg">
        <button disabled={!canUndo} onClick={() => store.undo()} aria-label="Undo" data-tip="Undo · Ctrl Z">
          <Icon name="undo" size={16} />
        </button>
        <button disabled={!canRedo} onClick={() => store.redo()} aria-label="Redo" data-tip="Redo · Ctrl ⇧ Z">
          <Icon name="redo" size={16} />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ minimap */

export function Minimap() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const t = setInterval(() => {
      if (R.current && ref.current && R.current.mini !== ref.current) R.current.mini = ref.current;
    }, 200);
    return () => {
      clearInterval(t);
      if (R.current) R.current.mini = null;
    };
  }, []);
  const go = (e: React.PointerEvent, smooth: boolean) => {
    const r = R.current;
    if (!r) return;
    const b = e.currentTarget.getBoundingClientRect();
    const w = r.miniToWorld(e.clientX - b.left, e.clientY - b.top);
    if (smooth) camera.flyTo(w.x, w.y, camera.z);
    else {
      camera.stop();
      camera.x = w.x;
      camera.y = w.y;
    }
  };
  return (
    <div className={'minimap panel' + (hidden ? ' collapsed' : '')}>
      <canvas
        ref={ref}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          if (R.current) R.current.miniFrozen = true;
          go(e, true);
        }}
        onPointerMove={(e) => {
          if (e.buttons) go(e, false);
        }}
        onPointerUp={() => {
          if (R.current) R.current.miniFrozen = false;
        }}
      />
      <button className="mini-toggle" onClick={() => setHidden((h) => !h)} aria-label="Toggle minimap">
        <Icon name={hidden ? 'plus' : 'minus'} size={12} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ toast & hint */

export function Toast() {
  const t = useStore((s) => s.ui.toast);
  return (
    <div className={'toast panel' + (t ? ' show' : '')} role="status">
      {t && (
        <span key={t.id} className="toast-in">
          {t.msg}
        </span>
      )}
    </div>
  );
}

export function Hint() {
  const [show, setShow] = useState(() => {
    try {
      return !localStorage.getItem('synapse.seen');
    } catch {
      return true;
    }
  });
  useEffect(() => {
    if (!show) return;
    const hide = () => {
      setShow(false);
      try {
        localStorage.setItem('synapse.seen', '1');
      } catch {
        /* ignore */
      }
    };
    const t = setTimeout(hide, 14000);
    const unsub = store.subscribe(() => {
      if (store.ui.editing || store.ui.tool !== 'select' || store.ui.palette) hide();
    });
    return () => {
      clearTimeout(t);
      unsub();
    };
  }, [show]);
  return (
    <div className={'hint panel' + (show ? ' show' : '')}>
      <span>
        <kbd>Double-click</kbd> to start a map
      </span>
      <span>
        <kbd>Tab</kbd> branch
      </span>
      <span>
        <kbd>Ctrl K</kbd> everything else
      </span>
      <span className="hint-play" onClick={() => store.setUI({ timeline: true })}>
        <Icon name="play" size={12} /> watch this board being built
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ tooltip */

/** One shared tooltip for every [data-tip] element — delayed in, instant once warm. */
export function Tooltip() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0;
    let warm = 0;
    let cur: HTMLElement | null = null;
    const el = ref.current!;
    const show = (t: HTMLElement) => {
      const r = t.getBoundingClientRect();
      el.textContent = t.dataset.tip ?? '';
      const below = r.top < 90;
      el.style.left = `${r.left + r.width / 2}px`;
      el.style.top = `${below ? r.bottom + 10 : r.top - 10}px`;
      el.dataset.below = below ? '1' : '';
      el.classList.add('show');
    };
    const over = (e: PointerEvent) => {
      const t = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null;
      if (t === cur) return;
      cur = t;
      clearTimeout(timer);
      if (!t) {
        el.classList.remove('show');
        warm = window.setTimeout(() => (warm = 0), 400);
        return;
      }
      if (e.pointerType === 'touch') return;
      timer = window.setTimeout(() => show(t), warm ? 0 : 450);
    };
    const down = () => {
      clearTimeout(timer);
      el.classList.remove('show');
    };
    window.addEventListener('pointerover', over);
    window.addEventListener('pointerdown', down);
    return () => {
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', down);
    };
  }, []);
  return <div ref={ref} className="tooltip" />;
}

/** Hides chrome while a gesture is running, so the canvas gets the stage. */
export function useBusy() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const b = ix.busy && (ix.dragging.size > 0 || !!ix.pen);
      setBusy((p) => (p === b ? p : b));
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);
  return busy;
}
