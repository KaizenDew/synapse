import { useEffect, useRef, useState } from 'react';
import { store, useStore } from '../core/store';
import { hue } from '../core/colors';
import { room, useRoom } from '../collab/room';
import * as T from '../core/tasks';
import { updateText } from '../core/doc';
import type { CNode, Status, Task } from '../core/types';
import * as A from '../actions';
import { Icon } from './Icon';
import { DatePicker, OwnerPicker, StatusIcon } from './TaskUI';
import { SocialChips } from './Discuss';

export type Filter = 'all' | 'mine' | 'open';
type TaskNode = CNode & { task: Task };

export function useFilter() {
  const [f, setF] = useState<Filter>('all');
  return [f, setF] as const;
}

export function applyFilter(list: TaskNode[], f: Filter) {
  if (f === 'mine') return list.filter((t) => t.task.owner === room.me.name);
  if (f === 'open') return list.filter((t) => !t.task.owner);
  return list;
}

export function FilterBar({ f, setF }: { f: Filter; setF: (f: Filter) => void }) {
  const opts: [Filter, string][] = [
    ['all', 'Everyone'],
    ['mine', 'Mine'],
    ['open', 'Unassigned'],
  ];
  return (
    <div className="filters">
      {opts.map(([k, l]) => (
        <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export function Summary({ list }: { list: TaskNode[] }) {
  const done = list.filter((t) => t.task.status === 'done').length;
  const late = list.filter((t) => T.overdue(t.task)).length;
  const pct = list.length ? Math.round((done / list.length) * 100) : 0;
  return (
    <div className="summary">
      <div className="sum-bar">
        <i style={{ width: `${pct}%` }} />
      </div>
      <span className="mono">
        {done}/{list.length} done
        {late > 0 && <b className="late"> · {late} overdue</b>}
      </span>
    </div>
  );
}

const sortTasks = (a: TaskNode, b: TaskNode) => {
  const la = T.overdue(a.task) ? 0 : 1,
    lb = T.overdue(b.task) ? 0 : 1;
  if (la !== lb) return la - lb;
  const da = a.task.due ?? '9999',
    db = b.task.due ?? '9999';
  if (da !== db) return da < db ? -1 : 1;
  return a.text.localeCompare(b.text);
};

/** Who else has this task selected right now. */
function useWatchers(id: string) {
  const list = useRoom((r) => r.list);
  useRoom((r, v) => v); // re-render on presence changes
  return list.filter((p) => p.sel.includes(id));
}

interface Drag {
  id: string;
  from: Status;
  x: number;
  y: number;
  dx: number;
  dy: number;
  w: number;
  tilt: number;
  over: Status | null;
  started: boolean;
  /** where the press began */
  ox: number;
  oy: number;
}

export function Board() {
  const view = useStore((s) => s.ui.view);
  const nodes = useStore((s) => s.doc.nodes);
  const [f, setF] = useFilter();
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  useEffect(() => {
    if (!drag) return;
    let lastX = drag.x;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const started = d.started || Math.hypot(e.clientX - d.ox, e.clientY - d.oy) > 5;
      const col = (document.elementsFromPoint(e.clientX, e.clientY).find((el) => (el as HTMLElement).dataset?.col) as HTMLElement | undefined)?.dataset.col as Status | undefined;
      const v = e.clientX - lastX;
      lastX = e.clientX;
      setDrag({ ...d, started, x: e.clientX - d.dx, y: e.clientY - d.dy, over: col ?? null, tilt: d.tilt * 0.8 + Math.max(-8, Math.min(8, v * 0.6)) * 0.2 });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (!d.started) {
        store.select([d.id]);
        return;
      }
      if (d.over && d.over !== d.from) A.setStatus(d.id, d.over);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  if (view !== 'board') return null;
  const all = Object.values(nodes).filter(T.isTask);
  const list = applyFilter(all, f);
  const by: Record<Status, TaskNode[]> = { todo: [], doing: [], done: [] };
  for (const t of list) by[t.task.status].push(t);
  for (const s of T.STATUSES) by[s].sort(sortTasks);

  const startDrag = (e: React.PointerEvent, t: TaskNode) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, .pop')) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDrag({ id: t.id, from: t.task.status, x: r.left, y: r.top, dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, tilt: 0, over: t.task.status, started: false, ox: e.clientX, oy: e.clientY });
  };

  const dragged = drag?.started ? nodes[drag.id] : undefined;

  return (
    <div className={'view-panel kanban' + (drag?.started ? ' dragging' : '')}>
      <header className="view-head">
        <h2>Board</h2>
        <Summary list={list} />
        <FilterBar f={f} setF={setF} />
      </header>
      {all.length === 0 ? (
        <Empty />
      ) : (
        <div className="cols">
          {T.STATUSES.map((s) => (
            <section key={s} className={'col c-' + s + (drag?.started && drag.over === s && drag.from !== s ? ' over' : '')} data-col={s}>
              <h3>
                <StatusIcon status={s} size={15} />
                <span>{T.STATUS_LABEL[s]}</span>
                <em className="mono">{by[s].length}</em>
              </h3>
              <div className="cards" data-col={s}>
                {by[s].map((t, i) => (
                  <Card key={t.id} t={t} i={i} ghost={drag?.started && drag.id === t.id} onDown={(e) => startDrag(e, t)} />
                ))}
                {drag?.started && drag.over === s && drag.from !== s && <div className="drop-slot" />}
              </div>
              <AddTask status={s} owner={f === 'mine' ? room.me.name : undefined} />
            </section>
          ))}
        </div>
      )}
      {dragged && T.isTask(dragged) && drag && (
        <div className="card floating" style={{ left: drag.x, top: drag.y, width: drag.w, transform: `rotate(${drag.tilt}deg) scale(1.04)` }}>
          <CardBody t={dragged} />
        </div>
      )}
    </div>
  );
}

function Empty() {
  return (
    <div className="view-empty">
      <div className="ve-icon">
        <Icon name="board" size={28} />
      </div>
      <h3>No tasks yet</h3>
      <p>
        Pick any topic on the map and press <kbd>Ctrl</kbd> <kbd>Enter</kbd> to turn it into a task, or add one right here.
      </p>
      <AddTask status="todo" big />
    </div>
  );
}

function Card({ t, i, ghost, onDown }: { t: TaskNode; i: number; ghost?: boolean; onDown: (e: React.PointerEvent) => void }) {
  const selected = useStore((s) => s.ui.selection.includes(t.id));
  const watchers = useWatchers(t.id);
  const theme = useStore((s) => s.ui.theme);
  return (
    <article
      className={'card' + (ghost ? ' ghost' : '') + (selected ? ' sel' : '') + (t.task.status === 'done' ? ' done' : '')}
      style={{ ['--c' as string]: hue(t.color, theme), animationDelay: `${Math.min(i, 12) * 28}ms` }}
      onPointerDown={onDown}
      onDoubleClick={(e) => {
        if (!(e.target as HTMLElement).closest('button, input')) A.showOnMap(t.id);
      }}
    >
      <CardBody t={t} />
      {watchers.length > 0 && (
        <div className="watchers">
          {watchers.map((p) => (
            <span key={p.id} style={{ ['--c' as string]: hue(p.color, theme) }} data-tip={`${p.name} is here`}>
              {T.initials(p.name)}
            </span>
          ))}
        </div>
      )}
    </article>
  );
}

function CardBody({ t }: { t: TaskNode }) {
  const crumbs = T.crumbs(store.doc, t.id);
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(t.text);
  const save = () => {
    setEditing(false);
    const v = val.trim();
    if (v && v !== t.text) store.set(updateText(store.doc, t.id, v));
    else setVal(t.text);
  };
  return (
    <>
      <div className="card-top">
        <button className={'card-check s-' + t.task.status} onClick={() => A.cycleStatus(t.id)} aria-label="Next status" data-tip={T.STATUS_LABEL[T.NEXT[t.task.status]]}>
          <StatusIcon status={t.task.status} size={17} />
        </button>
        {editing ? (
          <input
            className="card-edit"
            autoFocus
            value={val}
            onChange={(e) => setVal(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') {
                setVal(t.text);
                setEditing(false);
              }
            }}
          />
        ) : (
          <span
            className="card-title"
            onDoubleClick={(e) => {
              e.stopPropagation();
              setVal(t.text);
              setEditing(true);
            }}
          >
            {t.text || 'Untitled'}
          </span>
        )}
        <button className="card-go" onClick={() => A.showOnMap(t.id)} data-tip="Show on the map">
          <Icon name="arrowUpRight" size={14} />
        </button>
      </div>
      {crumbs.length > 0 && <div className="crumbs">{crumbs.slice(-2).join('  ›  ')}</div>}
      <div className="card-foot">
        <OwnerPicker id={t.id} owner={t.task.owner} />
        <DatePicker id={t.id} value={t.task.due} field="due" />
        <span className="card-social">
          <SocialChips id={t.id} />
        </span>
      </div>
    </>
  );
}

function AddTask({ status, owner, big }: { status: Status; owner?: string; big?: boolean }) {
  const [open, setOpen] = useState(!!big);
  const [val, setVal] = useState('');
  const submit = () => {
    const id = A.addTask(val, { status, owner });
    setVal('');
    if (id) store.toast('Task added to the map too ✦');
  };
  if (!open)
    return (
      <button className="add-task" onClick={() => setOpen(true)}>
        <Icon name="plus" size={15} />
        <span>Add task</span>
      </button>
    );
  return (
    <form
      className={'add-form' + (big ? ' big' : '')}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        autoFocus={!big}
        value={val}
        placeholder="What needs doing?"
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape' && !big) setOpen(false);
        }}
        onBlur={() => !val && !big && setOpen(false)}
        maxLength={300}
      />
      <button type="submit" className="add-go" aria-label="Add">
        <Icon name="plus" size={15} />
      </button>
    </form>
  );
}
