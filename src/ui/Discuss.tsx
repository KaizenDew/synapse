import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { store, useStore } from '../core/store';
import { hue } from '../core/colors';
import { useRoom } from '../collab/room';
import * as So from '../core/social';
import { initials } from '../core/tasks';
import type { CNode, Comment } from '../core/types';
import * as A from '../actions';
import { Icon } from './Icon';

const KIND_LABEL: Record<CNode['kind'], string> = { topic: 'topic', rect: 'box', ellipse: 'ellipse', diamond: 'decision', sticky: 'sticky', text: 'text' };
export const nodeTitle = (n?: CNode) => (n ? n.text.trim().split('\n')[0].slice(0, 80) || `Untitled ${KIND_LABEL[n.kind]}` : 'Deleted item');

/** Re-render every 30 s so "5m ago" stays true. */
function useTick() {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, []);
}

function Face({ name, color, size = 26 }: { name: string; color: number; size?: number }) {
  const theme = useStore((s) => s.ui.theme);
  return (
    <span className="owner-dot" style={{ width: size, height: size, ['--c' as string]: hue(color, theme), fontSize: size * 0.38 }}>
      {initials(name)}
    </span>
  );
}

/** Select a node from the panel and bring it into view. */
function goTo(id: string) {
  store.select([id]);
  if (store.ui.view === 'map') A.jumpTo(id);
}

export function Discuss() {
  const mode = useStore((s) => s.ui.discuss);
  const open = useStore((s) => {
    let n = 0;
    for (const t of So.threads(s.doc).values()) if (!t.resolved) n++;
    return n;
  });
  const voteTotal = useStore((s) => {
    let n = 0;
    for (const l of So.votes(s.doc).values()) n += l.length;
    return n;
  });
  if (!mode) return null;
  return (
    <aside className="discuss panel" onPointerDown={(e) => e.stopPropagation()} aria-label={mode === 'comments' ? 'Comments' : 'Votes'}>
      <header className="d-head">
        <div className="d-tabs" style={{ ['--i' as string]: mode === 'comments' ? 0 : 1 }}>
          <i className="d-ind" />
          <button className={mode === 'comments' ? 'on' : ''} onClick={() => A.openDiscuss('comments')}>
            <Icon name="chat" size={15} />
            <span>Comments</span>
            {open > 0 && <em>{open}</em>}
          </button>
          <button className={mode === 'votes' ? 'on' : ''} onClick={() => A.openDiscuss('votes')}>
            <Icon name="vote" size={15} />
            <span>Votes</span>
            {voteTotal > 0 && <em>{voteTotal}</em>}
          </button>
        </div>
        <button className="ib" onClick={() => store.setUI({ discuss: null })} aria-label="Close" data-tip="Close · Esc">
          <Icon name="x" size={16} />
        </button>
      </header>
      {mode === 'comments' ? <Comments /> : <Votes />}
    </aside>
  );
}

/* ---------------------------------------------------------------- comments */

type F = 'open' | 'resolved' | 'all';

function Comments() {
  useTick();
  const doc = useStore((s) => s.doc);
  const sel = useStore((s) => s.ui.selection);
  const [f, setF] = useState<F>('open');
  const th = So.threads(doc);
  const focus = sel.length === 1 && doc.nodes[sel[0]] ? sel[0] : null;
  const list = [...th.values()]
    .filter((t) => t.node !== focus && (f === 'all' || (f === 'open' ? !t.resolved : t.resolved)))
    .sort((a, b) => b.last - a.last);
  const total = th.size;

  return (
    <div className="d-body">
      {focus && <ThreadView key={focus} id={focus} />}
      {total > 0 && (
        <div className="d-sub">
          <span>{focus ? 'Other threads' : 'Threads'}</span>
          <div className="filters small">
            {(['open', 'resolved', 'all'] as F[]).map((k) => (
              <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>
                {k[0].toUpperCase() + k.slice(1)}
              </button>
            ))}
          </div>
        </div>
      )}
      {list.map((t) => (
        <ThreadCard key={t.node} t={t} />
      ))}
      {total > 0 && list.length === 0 && <p className="d-none">{f === 'open' ? 'Nothing open. Nice and tidy.' : 'Nothing here.'}</p>}
      {total === 0 && !focus && (
        <div className="d-empty">
          <div className="ve-icon">
            <Icon name="chat" size={26} />
          </div>
          <h3>Talk it through, right on the board</h3>
          <p>
            Select a topic, sticky or shape and press <kbd>Alt</kbd> <kbd>C</kbd> to start a thread. Everyone in the room sees it live.
          </p>
        </div>
      )}
    </div>
  );
}

function ThreadCard({ t }: { t: So.Thread }) {
  const n = useStore((s) => s.doc.nodes[t.node]);
  const last = t.list[t.list.length - 1];
  const people = [...new Map(t.list.map((c) => [c.by, c])).values()].slice(-3);
  return (
    <button className={'t-card' + (t.resolved ? ' resolved' : '')} onClick={() => goTo(t.node)}>
      <div className="t-top">
        <b>{nodeTitle(n)}</b>
        <span className="t-faces">
          {people.map((c) => (
            <Face key={c.by} name={c.name} color={c.color} size={18} />
          ))}
        </span>
      </div>
      <p>
        <strong>{last.name}</strong> {last.text}
      </p>
      <div className="t-meta mono">
        <span>
          {t.list.length} {t.list.length === 1 ? 'comment' : 'comments'}
        </span>
        <span>{So.ago(t.last)}</span>
        {t.resolved && (
          <span className="t-res">
            <Icon name="check" size={12} /> resolved
          </span>
        )}
      </div>
    </button>
  );
}

function ThreadView({ id }: { id: string }) {
  const n = useStore((s) => s.doc.nodes[id]);
  const t = useStore((s) => So.threads(s.doc).get(id));
  const list = useRef<HTMLDivElement>(null);
  const count = t?.list.length ?? 0;
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);
  return (
    <section className={'thread' + (t?.resolved ? ' resolved' : '')}>
      <div className="th-head">
        <span className="th-kind">{n ? KIND_LABEL[n.kind] : ''}</span>
        <b>{nodeTitle(n)}</b>
        {t && (
          <button className={'chip' + (t.resolved ? '' : ' res')} onClick={() => A.resolveThread(id, !t.resolved)} data-tip={t.resolved ? 'Reopen the thread' : 'Mark as resolved'}>
            <Icon name={t.resolved ? 'reopen' : 'check'} size={14} />
            <span>{t.resolved ? 'Reopen' : 'Resolve'}</span>
          </button>
        )}
      </div>
      {t && (
        <div className="msgs" ref={list}>
          {t.list.map((c, i) => (
            <Message key={c.id} c={c} chained={i > 0 && t.list[i - 1].by === c.by && c.at - t.list[i - 1].at < 5 * 60_000} />
          ))}
        </div>
      )}
      <Composer node={id} first={!t} />
    </section>
  );
}

function Message({ c, chained }: { c: Comment; chained: boolean }) {
  const me = useRoom((r) => r.me.id);
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(c.text);
  const mine = c.by === me;
  const save = () => {
    setEditing(false);
    if (val.trim() && val.trim() !== c.text) A.editComment(c.id, val);
    else setVal(c.text);
  };
  return (
    <div className={'msg' + (chained ? ' chained' : '') + (mine ? ' mine' : '')}>
      {!chained ? <Face name={c.name} color={c.color} /> : <span className="msg-gap" />}
      <div className="msg-body">
        {!chained && (
          <div className="msg-top">
            <b>{c.name}</b>
            <span className="mono">{So.ago(c.at)}</span>
          </div>
        )}
        {editing ? (
          <textarea
            className="msg-edit"
            autoFocus
            value={val}
            onChange={(e) => setVal(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), save());
              if (e.key === 'Escape') (setVal(c.text), setEditing(false));
            }}
            maxLength={2000}
          />
        ) : (
          <p>{c.text}</p>
        )}
      </div>
      {mine && !editing && (
        <div className="msg-tools">
          <button onClick={() => (setVal(c.text), setEditing(true))} aria-label="Edit" data-tip="Edit">
            <Icon name="edit" size={13} />
          </button>
          <button onClick={() => A.deleteComment(c.id)} aria-label="Delete" data-tip="Delete">
            <Icon name="trash" size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

function Composer({ node, first }: { node: string; first: boolean }) {
  const me = useRoom((r) => r.me);
  const [val, setVal] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = Math.min(140, el.scrollHeight) + 'px';
  }, [val]);
  const send = () => {
    if (!val.trim()) return;
    A.addComment(node, val);
    setVal('');
  };
  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <Face name={me.name} color={me.color} size={24} />
      <textarea
        ref={ta}
        value={val}
        rows={1}
        placeholder={first ? 'Start a thread…' : 'Reply…'}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), send());
          if (e.key === 'Escape') (e.currentTarget as HTMLTextAreaElement).blur();
        }}
        maxLength={2000}
        aria-label="Comment"
      />
      <button type="submit" className="send" disabled={!val.trim()} aria-label="Send">
        <Icon name="send" size={15} />
      </button>
    </form>
  );
}

/* ---------------------------------------------------------------- votes */

function Votes() {
  const doc = useStore((s) => s.doc);
  const sel = useStore((s) => s.ui.selection);
  const me = useRoom((r) => r.me.id);
  const theme = useStore((s) => s.ui.theme);
  const vs = So.votes(doc);
  const ranked = [...vs.entries()].sort((a, b) => b[1].length - a[1].length || nodeTitle(doc.nodes[a[0]]).localeCompare(nodeTitle(doc.nodes[b[0]])));
  const max = ranked[0]?.[1].length ?? 0;
  const voters = new Set<string>();
  let mine = 0;
  for (const l of vs.values())
    for (const v of l) {
      voters.add(v.by);
      if (v.by === me) mine++;
    }
  const total = [...vs.values()].reduce((s, l) => s + l.length, 0);
  // ties share a place
  let place = 0,
    prev = -1;

  return (
    <div className="d-body">
      <div className="v-intro">
        <Icon name="sparkle" size={16} />
        <p>
          <b>Dot voting is on.</b> While this panel is open, everything on the board shows a vote button. Click it, or press <kbd>Alt</kbd> <kbd>V</kbd>, to vote. One vote per item each.
        </p>
      </div>
      {total > 0 ? (
        <>
          <div className="d-sub">
            <span className="mono">
              {total} {total === 1 ? 'vote' : 'votes'} · {voters.size} {voters.size === 1 ? 'person' : 'people'} · {mine} yours
            </span>
          </div>
          <ol className="v-list">
            {ranked.map(([id, l], i) => {
              const n = doc.nodes[id];
              if (l.length !== prev) (place = i + 1), (prev = l.length);
              const voted = l.some((v) => v.by === me);
              return (
                <li key={id} className={(sel.includes(id) ? 'sel ' : '') + (place === 1 ? 'top' : '')} style={{ ['--c' as string]: hue(n?.color ?? 0, theme) }}>
                  <button className="v-row" onClick={() => goTo(id)}>
                    <span className="v-place mono">{place}</span>
                    <span className="v-main">
                      <b>{nodeTitle(n)}</b>
                      <span className="v-bar">
                        <i style={{ width: `${(l.length / max) * 100}%` }} />
                      </span>
                      <span className="t-faces">
                        {l.slice(0, 8).map((v) => (
                          <Face key={v.by} name={v.name} color={v.color} size={16} />
                        ))}
                        {l.length > 8 && <em className="mono">+{l.length - 8}</em>}
                      </span>
                    </span>
                  </button>
                  <button className={'v-btn' + (voted ? ' on' : '')} onClick={() => A.toggleVote(id)} aria-label={voted ? 'Take back your vote' : 'Vote'} data-tip={voted ? 'Take back your vote' : 'Vote'}>
                    <Icon name="vote" size={14} />
                    <span className="mono">{l.length}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <button className="v-clear" onClick={A.clearVotes}>
            <Icon name="trash" size={14} />
            <span>Clear all votes</span>
          </button>
        </>
      ) : (
        <div className="d-empty">
          <div className="ve-icon">
            <Icon name="vote" size={26} />
          </div>
          <h3>No votes yet</h3>
          <p>Brainstorm first, then let everyone pick their favorites. The results rank themselves here as votes come in.</p>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- small pieces used elsewhere */

/** Vote and comment counts for a board card or the inspector. */
export function SocialChips({ id, compact }: { id: string; compact?: boolean }) {
  const t = useStore((s) => So.threads(s.doc).get(id));
  const vs = useStore((s) => So.votes(s.doc).get(id));
  const me = useRoom((r) => r.me.id);
  const mine = !!vs?.some((v) => v.by === me);
  const showVote = useStore((s) => s.ui.discuss === 'votes') || !!vs?.length || compact;
  return (
    <>
      {showVote && (
        <button className={'chip vote' + (mine ? ' on' : '') + (compact ? ' compact' : '')} onClick={() => A.toggleVote(id)} data-tip={mine ? 'Take back your vote · Alt V' : 'Vote · Alt V'}>
          <Icon name="vote" size={13} />
          <span className="mono">{vs?.length ?? 0}</span>
        </button>
      )}
      {(t || compact) && (
        <button className={'chip talk' + (t && !t.resolved ? ' live' : '') + (compact ? ' compact' : '')} onClick={() => A.openThread(id)} data-tip={t ? `${t.list.length} ${t.list.length === 1 ? 'comment' : 'comments'}` : 'Comment · Alt C'}>
          <Icon name="chat" size={13} />
          {t ? <span className="mono">{t.list.length}</span> : null}
        </button>
      )}
    </>
  );
}
