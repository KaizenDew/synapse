import { useLayoutEffect, useRef, useState } from 'react';
import { store, useStore } from '../core/store';
import { hue } from '../core/colors';
import { useRoom } from '../collab/room';
import * as T from '../core/tasks';
import { rootOf } from '../core/doc';
import type { CNode, Task } from '../core/types';
import * as A from '../actions';
import { Icon } from './Icon';
import { applyFilter, FilterBar, Summary, useFilter } from './Board';
import { OwnerDot, StatusIcon } from './TaskUI';

type TaskNode = CNode & { task: Task };
const LEFT = 280;
const ROW = 40;
const ZOOMS = [18, 34, 56];

interface BarDrag {
  id: string;
  mode: 'move' | 'start' | 'end';
  ox: number;
  start: string;
  due: string;
  moved: boolean;
}

export function TimelineView() {
  const view = useStore((s) => s.ui.view);
  const nodes = useStore((s) => s.doc.nodes);
  const theme = useStore((s) => s.ui.theme);
  const sel = useStore((s) => s.ui.selection);
  const peers = useRoom((r) => r.list);
  useRoom((_, v) => v);
  const [f, setF] = useFilter();
  const [zi, setZi] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<BarDrag | null>(null);
  const DW = ZOOMS[zi];
  const now = T.today();

  const all = Object.values(nodes).filter(T.isTask);
  const list = applyFilter(all, f);
  let lo = T.addDays(now, -14);
  let hi = T.addDays(now, 42);
  for (const t of list) {
    const s = t.task.start ?? t.task.due;
    if (s && T.addDays(s, -7) < lo) lo = T.addDays(s, -7);
    if (t.task.due && T.addDays(t.task.due, 14) > hi) hi = T.addDays(t.task.due, 14);
  }
  // start on a Monday
  const lod = T.fromISO(lo);
  lo = T.addDays(lo, -((lod.getDay() + 6) % 7));
  const days = T.diffDays(lo, hi) + 1;
  const dayList = Array.from({ length: days }, (_, i) => T.addDays(lo, i));
  const xOf = (d: string) => T.diffDays(lo, d) * DW;
  const todayX = xOf(now);

  // groups by mind map (root)
  const doc = store.doc;
  const groups = new Map<string, TaskNode[]>();
  for (const t of list) {
    const r = rootOf(doc, t.id).id;
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(t);
  }
  for (const g of groups.values())
    g.sort((a, b) => {
      const sa = a.task.start ?? a.task.due ?? '9999',
        sb = b.task.start ?? b.task.due ?? '9999';
      return sa === sb ? a.text.localeCompare(b.text) : sa < sb ? -1 : 1;
    });

  useLayoutEffect(() => {
    if (view !== 'timeline' || !scroller.current) return;
    scroller.current.scrollLeft = Math.max(0, todayX - 3 * DW);
  }, [view, zi]); // eslint-disable-line react-hooks/exhaustive-deps

  if (view !== 'timeline') return null;

  const onBarDown = (e: React.PointerEvent, t: TaskNode, mode: BarDrag['mode']) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const due = t.task.due ?? t.task.start!;
    drag.current = { id: t.id, mode, ox: e.clientX, start: t.task.start ?? due, due, moved: false };
    store.select([t.id]);
  };
  const onBarMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const n = Math.round((e.clientX - d.ox) / DW);
    if (!n && !d.moved) return;
    d.moved = true;
    let s = d.start,
      u = d.due;
    if (d.mode === 'move') (s = T.addDays(s, n)), (u = T.addDays(u, n));
    else if (d.mode === 'start') s = T.addDays(s, n) > u ? u : T.addDays(s, n);
    else u = T.addDays(u, n) < s ? s : T.addDays(u, n);
    const cur = store.doc.nodes[d.id]?.task;
    if (cur?.start !== s || cur?.due !== u) A.patchTask(d.id, { start: s, due: u }, false);
  };
  const onBarUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) store.commit();
  };

  const schedule = (e: React.MouseEvent, t: TaskNode) => {
    if (t.task.due || t.task.start) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const day = T.addDays(lo, Math.floor((e.clientX - r.left) / DW));
    A.patchTask(t.id, { start: day, due: T.addDays(day, 2) });
  };

  const months: { label: string; x: number; w: number }[] = [];
  for (const d of dayList) {
    const dt = T.fromISO(d);
    if (dt.getDate() === 1 || d === lo) months.push({ label: `${T.monthName(dt.getMonth())} ${dt.getFullYear()}`, x: xOf(d), w: 0 });
  }
  months.forEach((m, i) => (m.w = (i + 1 < months.length ? months[i + 1].x : days * DW) - m.x));

  return (
    <div className="view-panel tl-view">
      <header className="view-head">
        <h2>Timeline</h2>
        <Summary list={list} />
        <FilterBar f={f} setF={setF} />
        <div className="tl-zoom">
          <button onClick={() => setZi((z) => Math.max(0, z - 1))} disabled={zi === 0} aria-label="Zoom out">
            <Icon name="minus" size={14} />
          </button>
          <button onClick={() => scroller.current?.scrollTo({ left: Math.max(0, todayX - 3 * DW), behavior: 'smooth' })}>Today</button>
          <button onClick={() => setZi((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zi === ZOOMS.length - 1} aria-label="Zoom in">
            <Icon name="plus" size={14} />
          </button>
        </div>
      </header>
      {all.length === 0 ? (
        <div className="view-empty">
          <div className="ve-icon">
            <Icon name="timeline" size={28} />
          </div>
          <h3>Nothing to schedule yet</h3>
          <p>
            Turn topics into tasks with <kbd>Ctrl</kbd> <kbd>Enter</kbd>, then drag their bars here to plan who does what, and when.
          </p>
        </div>
      ) : (
        <div className="gantt" ref={scroller} style={{ ['--dw' as string]: `${DW}px` }}>
          <div className="g-inner" style={{ width: LEFT + days * DW }}>
            <div className="g-head">
              <div className="g-corner">Task</div>
              <div className="g-scale" style={{ width: days * DW }}>
                <div className="g-months">
                  {months.map((m) => (
                    <span key={m.x} style={{ left: m.x, width: m.w }}>
                      <b>{m.label}</b>
                    </span>
                  ))}
                </div>
                <div className="g-days">
                  {dayList.map((d, i) => {
                    const dt = T.fromISO(d);
                    const we = dt.getDay() === 0 || dt.getDay() === 6;
                    const show = DW >= 30 || dt.getDay() === 1;
                    return (
                      <span key={d} className={(we ? 'we' : '') + (d === now ? ' now' : '')} style={{ left: i * DW, width: DW }}>
                        {show ? dt.getDate() : ''}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="g-body">
              <div className="g-grid" style={{ width: days * DW }}>
                {dayList.map((d, i) => {
                  const wd = T.fromISO(d).getDay();
                  return wd === 0 || wd === 6 ? <i key={d} style={{ left: i * DW, width: DW }} /> : null;
                })}
                <b className="g-today" style={{ left: todayX + DW / 2 }} />
              </div>
              {[...groups.entries()].map(([rid, ts]) => {
                const r = nodes[rid];
                const done = ts.filter((t) => t.task.status === 'done').length;
                return (
                  <div key={rid} className="g-group">
                    <div className="g-row g-ghead" style={{ height: ROW - 8 }}>
                      <div className="g-label" style={{ ['--c' as string]: hue(r?.color ?? 1, theme) }}>
                        <i className="g-swatch" />
                        <b>{r?.text || 'Untitled map'}</b>
                        <em className="mono">
                          {done}/{ts.length}
                        </em>
                      </div>
                    </div>
                    {ts.map((t) => {
                      const s = t.task.start ?? t.task.due;
                      const u = t.task.due ?? t.task.start;
                      const watchers = peers.filter((p) => p.sel.includes(t.id));
                      const c = hue(t.color, theme);
                      return (
                        <div key={t.id} className={'g-row' + (sel.includes(t.id) ? ' sel' : '')} style={{ height: ROW }}>
                          <div className="g-label" onClick={() => store.select([t.id])} onDoubleClick={() => A.showOnMap(t.id)}>
                            <button className={'card-check s-' + t.task.status} onClick={(e) => (e.stopPropagation(), A.cycleStatus(t.id))} aria-label="Next status">
                              <StatusIcon status={t.task.status} size={15} />
                            </button>
                            <span className={'g-title' + (t.task.status === 'done' ? ' done' : '')}>{t.text || 'Untitled'}</span>
                            <OwnerDot name={t.task.owner} size={20} />
                          </div>
                          <div className={'g-lane' + (s ? '' : ' unset')} onClick={(e) => schedule(e, t)} data-tip={s ? undefined : 'Click a day to schedule'}>
                            {s && u && (
                              <div
                                className={'g-bar s-' + t.task.status + (T.overdue(t.task) ? ' late' : '') + (watchers.length ? ' watched' : '')}
                                style={{
                                  left: xOf(s) + 2,
                                  width: (T.diffDays(s, u) + 1) * DW - 4,
                                  ['--c' as string]: c,
                                  ['--w' as string]: watchers.length ? hue(watchers[0].color, theme) : c,
                                }}
                                onPointerDown={(e) => onBarDown(e, t, 'move')}
                                onPointerMove={onBarMove}
                                onPointerUp={onBarUp}
                                onDoubleClick={() => A.showOnMap(t.id)}
                                data-tip={`${T.fmtDate(s)} → ${T.fmtDate(u)}`}
                              >
                                <span className="h l" onPointerDown={(e) => onBarDown(e, t, 'start')} onPointerMove={onBarMove} onPointerUp={onBarUp} />
                                <span className="g-bar-label">{t.text}</span>
                                <span className="h r" onPointerDown={(e) => onBarDown(e, t, 'end')} onPointerMove={onBarMove} onPointerUp={onBarUp} />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
