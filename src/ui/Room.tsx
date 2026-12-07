import { useEffect, useRef, useState } from 'react';
import { follow, room, setMyColor, setName, useRoom, type Peer } from '../collab/room';
import { hue } from '../core/colors';
import { useStore } from '../core/store';
import { copyInvite, keepCopy, leaveToSolo, startRoom } from '../persist';
import { Icon } from './Icon';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

function Avatar({ name, color, ring, onClick, tip, size = 30 }: { name: string; color: number; ring?: boolean; onClick?: () => void; tip?: string; size?: number }) {
  const theme = useStore((s) => s.ui.theme);
  return (
    <button
      className={'avatar' + (ring ? ' ring' : '')}
      style={{ ['--c' as string]: hue(color, theme), width: size, height: size }}
      onClick={onClick}
      data-tip={tip}
      aria-label={tip ?? name}
      tabIndex={onClick ? 0 : -1}
    >
      {initials(name)}
    </button>
  );
}

const STATUS = {
  live: 'Live',
  connecting: 'Connecting…',
  noserver: 'Local only',
  offline: 'Offline',
} as const;

/** The live-room cluster in the top-right corner. */
export function RoomBar() {
  const id = useRoom((r) => r.id);
  const status = useRoom((r) => r.status);
  const list = useRoom((r) => r.list);
  const me = useRoom((r) => r.me);
  const following = useRoom((r) => r.following);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  if (!id)
    return (
      <button className="live-btn panel" onClick={startRoom} data-tip="Start a live room and invite people">
        <span className="live-orb" />
        <span>Go live</span>
      </button>
    );

  const shown = list.slice(0, 4);
  const more = list.length - shown.length;
  return (
    <div className="menu-anchor">
      <div className={'room panel s-' + status} onPointerDown={(e) => e.stopPropagation()}>
        <button className="room-status" onClick={() => setOpen((o) => !o)} aria-label="Room menu" data-tip={`${STATUS[status]} · ${list.length + 1} here`}>
          <span className="dot" />
        </button>
        <div className="stack">
          <Avatar name={me.name} color={me.color} ring tip={`${me.name} (you)`} onClick={() => setOpen((o) => !o)} />
          {shown.map((p) => (
            <Avatar
              key={p.id}
              name={p.name}
              color={p.color}
              ring={following === p.id}
              tip={following === p.id ? `Following ${p.name} · Esc to stop` : `Follow ${p.name}`}
              onClick={() => follow(following === p.id ? null : p.id)}
            />
          ))}
          {more > 0 && (
            <button className="avatar more" onClick={() => setOpen(true)} aria-label={`${more} more`}>
              +{more}
            </button>
          )}
        </div>
        <button className="invite" onClick={() => copyInvite()} data-tip="Copy invite link">
          <Icon name="users" size={16} />
          <span>Invite</span>
        </button>
      </div>
      {open && <RoomMenu close={() => setOpen(false)} />}
    </div>
  );
}

function RoomMenu({ close }: { close: () => void }) {
  const list = useRoom((r) => r.list);
  const me = useRoom((r) => r.me);
  const status = useRoom((r) => r.status);
  const following = useRoom((r) => r.following);
  const theme = useStore((s) => s.ui.theme);
  const [name, setN] = useState(me.name);
  const input = useRef<HTMLInputElement>(null);

  const commitName = () => {
    if (name.trim()) setName(name);
    else setN(room.me.name);
  };

  const row = (p: Peer) => (
    <button
      key={p.id}
      className={'person' + (following === p.id ? ' on' : '')}
      onClick={() => {
        follow(following === p.id ? null : p.id);
        close();
      }}
    >
      <Avatar name={p.name} color={p.color} size={26} />
      <span>{p.name}</span>
      <em>{following === p.id ? 'following' : p.editing ? 'typing…' : 'follow'}</em>
      <Icon name="eye" size={15} />
    </button>
  );

  return (
    <div className="menu room-menu panel" onPointerDown={(e) => e.stopPropagation()}>
      <div className="rm-head">
        <span className={'rm-status s-' + status}>
          <span className="dot" />
          {STATUS[status]}
        </span>
        <span className="mono rm-id">{room.id}</span>
      </div>
      <div className="rm-me">
        <Avatar name={me.name} color={me.color} size={34} />
        <div className="rm-me-edit">
          <input
            ref={input}
            value={name}
            maxLength={24}
            onChange={(e) => setN(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') input.current?.blur();
              e.stopPropagation();
            }}
            aria-label="Your name"
            spellCheck={false}
          />
          <div className="rm-colors">
            {Array.from({ length: 7 }, (_, i) => (
              <button key={i} className={'sw' + (me.color === i ? ' on' : '')} style={{ background: hue(i, theme) }} onClick={() => setMyColor(i)} aria-label={`Color ${i + 1}`} />
            ))}
          </div>
        </div>
      </div>
      {list.length > 0 ? <div className="rm-people">{list.map(row)}</div> : <p className="rm-empty">Nobody else is here yet. Send the invite link and watch their cursor appear.</p>}
      <hr />
      <button className="menu-item" onClick={() => (copyInvite(), close())}>
        <Icon name="link2" size={16} />
        <span>Copy invite link</span>
      </button>
      <button className="menu-item" onClick={() => (keepCopy(), close())}>
        <Icon name="copy" size={16} />
        <span>Keep a private copy</span>
      </button>
      <button className="menu-item danger" onClick={() => (leaveToSolo(), close())}>
        <Icon name="logout" size={16} />
        <span>Leave room</span>
      </button>
    </div>
  );
}

/** A colored frame around the viewport while you follow someone. */
export function FollowFrame() {
  const following = useRoom((r) => r.following);
  const list = useRoom((r) => r.list);
  const theme = useStore((s) => s.ui.theme);
  const p = list.find((x) => x.id === following);
  if (!p) return null;
  return (
    <div className="follow-frame" style={{ ['--c' as string]: hue(p.color, theme) }}>
      <button onClick={() => follow(null)}>
        Following <b>{p.name}</b> <kbd>Esc</kbd>
      </button>
    </div>
  );
}

/** Brand subtitle: where the board lives. */
export function useBoardWhere() {
  const id = useRoom((r) => r.id);
  const n = useRoom((r) => r.list.length);
  if (!id) return 'saved locally';
  return n ? `live · ${n + 1} here` : 'live room';
}

