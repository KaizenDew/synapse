import { useStore, type View } from '../core/store';
import * as A from '../actions';
import { Icon } from './Icon';

const VIEWS: [View, string, string][] = [
  ['map', 'Map', 'map'],
  ['board', 'Board', 'board'],
  ['timeline', 'Timeline', 'timeline'],
];

/** Map / Board / Timeline: three ways to look at the same board. */
export function Views() {
  const view = useStore((s) => s.ui.view);
  const count = useStore((s) => {
    let c = 0;
    for (const id in s.doc.nodes) if (s.doc.nodes[id].task) c++;
    return c;
  });
  const i = VIEWS.findIndex((v) => v[0] === view);
  return (
    <div className="views panel" style={{ ['--i' as string]: i }}>
      <span className="views-ind" />
      {VIEWS.map(([v, label, icon], k) => (
        <button key={v} className={view === v ? 'on' : ''} onClick={() => A.setView(v)} data-tip={`${label} · Alt ${k + 1}`}>
          <Icon name={icon} size={16} />
          <span>{label}</span>
          {v === 'board' && count > 0 && <em className="mono">{count}</em>}
        </button>
      ))}
    </div>
  );
}
