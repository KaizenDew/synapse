import { useEffect, useRef, useState } from 'react';
import { useStore } from '../core/store';
import { hue } from '../core/colors';
import { useRoom } from '../collab/room';
import * as T from '../core/tasks';
import type { CNode, Status, Task } from '../core/types';
import * as A from '../actions';
import { Icon } from './Icon';

export function StatusIcon({ status, size = 16 }: { status: Status; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className={'st st-' + status}>
      <circle cx="8" cy="8" r="6.2" fill={status === 'done' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" />
      {status === 'doing' && <path d="M8 4.2a3.8 3.8 0 010 7.6z" fill="currentColor" />}
      {status === 'done' && <path d="M5.3 8.2l1.9 1.9 3.6-3.8" fill="none" stroke="var(--panel-solid)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

/** Everyone you could assign something to: you, people in the room, names already used on the board. */
export function usePeople() {
  const me = useRoom((r) => r.me);
  const list = useRoom((r) => r.list);
  const nodes = useStore((s) => s.doc.nodes);
  const out = new Map<string, number>();
  out.set(me.name, me.color);
  for (const p of list) if (!out.has(p.name)) out.set(p.name, p.color);
  for (const n of Object.values(nodes)) if (n.task?.owner && !out.has(n.task.owner)) out.set(n.task.owner, T.nameColor(n.task.owner));
  return [...out.entries()].map(([name, color]) => ({ name, color, me: name === me.name }));
}

export function ownerColor(name: string, people: { name: string; color: number }[]) {
  return people.find((p) => p.name === name)?.color ?? T.nameColor(name);
}

export function OwnerDot({ name, size = 22 }: { name?: string; size?: number }) {
  const theme = useStore((s) => s.ui.theme);
  const people = usePeople();
  if (!name)
    return (
      <span className="owner-dot empty" style={{ width: size, height: size }}>
        <Icon name="users" size={Math.round(size * 0.6)} />
      </span>
    );
  return (
    <span className="owner-dot" style={{ width: size, height: size, ['--c' as string]: hue(ownerColor(name, people), theme), fontSize: size * 0.4 }}>
      {T.initials(name)}
    </span>
  );
}

/** A small popover anchored to its trigger, closed by any outside press. */
function usePop() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return [open, setOpen] as const;
}

export function OwnerPicker({ id, owner, compact }: { id: string; owner?: string; compact?: boolean }) {
  const [open, setOpen] = usePop();
  const people = usePeople();
  const theme = useStore((s) => s.ui.theme);
  const [typed, setTyped] = useState('');
  const pick = (name?: string) => {
    A.patchTask(id, { owner: name });
    setOpen(false);
  };
  return (
    <span className="pop-anchor" onPointerDown={(e) => e.stopPropagation()}>
      <button className={'chip owner' + (compact ? ' compact' : '')} onClick={() => setOpen((o) => !o)} data-tip={owner ? `Assigned to ${owner}` : 'Assign'}>
        <OwnerDot name={owner} size={compact ? 20 : 18} />
        {!compact && <span>{owner ?? 'Assign'}</span>}
      </button>
      {open && (
        <div className="pop panel">
          {people.map((p) => (
            <button key={p.name} className={'pop-item' + (p.name === owner ? ' on' : '')} onClick={() => pick(p.name)}>
              <span className="owner-dot" style={{ width: 20, height: 20, ['--c' as string]: hue(p.color, theme), fontSize: 8 }}>
                {T.initials(p.name)}
              </span>
              <span>{p.name}</span>
              {p.me && <em>you</em>}
            </button>
          ))}
          <form
            className="pop-new"
            onSubmit={(e) => {
              e.preventDefault();
              if (typed.trim()) pick(typed.trim());
              setTyped('');
            }}
          >
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Someone else…" maxLength={24} onKeyDown={(e) => e.stopPropagation()} />
          </form>
          {owner && (
            <button className="pop-item dim" onClick={() => pick(undefined)}>
              <Icon name="x" size={14} />
              <span>Unassign</span>
            </button>
          )}
        </div>
      )}
    </span>
  );
}

export function DatePicker({ id, value, field, label = 'Due', compact }: { id: string; value?: string; field: 'due' | 'start'; label?: string; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const task = useStore((s) => s.doc.nodes[id]?.task);
  const late = field === 'due' && task ? T.overdue(task) : false;
  return (
    <span className="pop-anchor date-anchor" onPointerDown={(e) => e.stopPropagation()}>
      <button
        className={'chip date' + (late ? ' late' : '') + (value ? '' : ' unset') + (compact ? ' compact' : '')}
        onClick={() => {
          const el = input.current;
          if (!el) return;
          try {
            el.showPicker();
          } catch {
            el.focus();
          }
        }}
        data-tip={value ? `${label} ${value}` : `Set ${label.toLowerCase()} date`}
      >
        <Icon name="calendar" size={14} />
        {(value || !compact) && <span>{value ? T.fmtDate(value) : label}</span>}
      </button>
      <input
        ref={input}
        type="date"
        className="date-input"
        value={value ?? ''}
        onChange={(e) => A.patchTask(id, { [field]: e.target.value || undefined } as Partial<Task>)}
        tabIndex={-1}
        aria-label={`${label} date`}
      />
    </span>
  );
}

export function StatusButton({ n }: { n: CNode & { task: Task } }) {
  return (
    <button className={'chip status s-' + n.task.status} onClick={() => A.cycleStatus(n.id)} data-tip="Next status · Ctrl Enter">
      <StatusIcon status={n.task.status} size={15} />
      <span>{T.STATUS_LABEL[n.task.status]}</span>
    </button>
  );
}

/** The task part of the floating inspector. */
export function TaskControls({ n }: { n: CNode }) {
  if (!T.isTask(n))
    return (
      <button className="ib" onClick={A.toggleTaskSel} data-tip="Make it a task · Ctrl Enter">
        <Icon name="check" size={16} />
      </button>
    );
  return (
    <>
      <StatusButton n={n} />
      <OwnerPicker id={n.id} owner={n.task.owner} compact />
      <DatePicker id={n.id} value={n.task.due} field="due" compact />
      <button className="ib" onClick={A.toggleTaskSel} data-tip="No longer a task">
        <Icon name="x" size={15} />
      </button>
    </>
  );
}
