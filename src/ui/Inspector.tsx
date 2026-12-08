import { useEffect, useRef } from 'react';
import { store, useStore } from '../core/store';
import { camera } from '../core/camera';
import { HUES, hue } from '../core/colors';
import { kids } from '../core/doc';
import { R } from '../canvas/renderer';
import { ix } from '../canvas/interaction';
import * as A from '../actions';
import { Icon } from './Icon';
import { TaskControls } from './TaskUI';
import { SocialChips } from './Discuss';

/** A contextual bar that floats above the selection and follows it every frame. */
export function Inspector() {
  const sel = useStore((s) => s.ui.selection);
  const editing = useStore((s) => s.ui.editing);
  const doc = useStore((s) => s.doc);
  const theme = useStore((s) => s.ui.theme);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = ref.current;
      const r = R.current;
      if (el && r) {
        let x0 = Infinity,
          y0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity;
        for (const id of store.ui.selection) {
          const a = r.anims.get(id);
          if (a && !a.hidden) {
            x0 = Math.min(x0, a.x - a.w / 2);
            x1 = Math.max(x1, a.x + a.w / 2);
            y0 = Math.min(y0, a.y - a.h / 2);
            y1 = Math.max(y1, a.y + a.h / 2);
          }
          const l = store.doc.links[id];
          if (l) {
            const f = r.anims.get(l.from),
              t = r.anims.get(l.to);
            if (f && t) {
              x0 = Math.min(x0, (f.x + t.x) / 2);
              x1 = Math.max(x1, (f.x + t.x) / 2);
              y0 = Math.min(y0, (f.y + t.y) / 2);
              y1 = Math.max(y1, (f.y + t.y) / 2);
            }
          }
          const s = store.doc.strokes[id];
          if (s)
            for (let i = 0; i < s.pts.length; i += 3) {
              x0 = Math.min(x0, s.pts[i]);
              x1 = Math.max(x1, s.pts[i]);
              y0 = Math.min(y0, s.pts[i + 1]);
              y1 = Math.max(y1, s.pts[i + 1]);
            }
        }
        if (x0 !== Infinity) {
          const a = camera.toScreen(x0, y0);
          const b = camera.toScreen(x1, y1);
          const cx = Math.max(150, Math.min(camera.w - 150, (a.x + b.x) / 2));
          const above = a.y - 64 > 70;
          const y = above ? a.y - 18 : Math.min(camera.h - 70, b.y + 18);
          el.style.transform = `translate(${cx}px, ${y}px) translate(-50%, ${above ? '-100%' : '0'})`;
        }
        el.classList.toggle('busy', ix.busy && (ix.dragging.size > 0 || !!ix.marquee));
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);

  const one = sel.length === 1 ? doc.nodes[sel[0]] : undefined;
  const colors = new Set(
    sel.map((id) => doc.nodes[id]?.color ?? doc.links[id]?.color ?? doc.strokes[id]?.color).filter((c) => c !== undefined),
  );
  const current = colors.size === 1 ? [...colors][0] : -1;
  const hasKids = one ? kids(doc, one.id).length > 0 : false;
  const open = sel.length > 0 && !editing;

  return (
    <div ref={ref} className={'inspector panel' + (open ? ' open' : '')} onPointerDown={(e) => e.stopPropagation()}>
      <div className="swatches">
        {HUES.map((h, i) => (
          <button key={h.name} className={'swatch' + (current === i ? ' on' : '')} style={{ ['--c' as string]: hue(i, theme) }} onClick={() => A.setColor(i)} aria-label={h.name} data-tip={h.name} />
        ))}
      </div>
      <span className="sep" />
      {one?.kind === 'topic' && (
        <>
          <button className="ib" onClick={() => A.addChildOf(one.id)} data-tip="Add child · Tab">
            <Icon name="plus" size={16} />
          </button>
          {hasKids && (
            <button className="ib" onClick={() => A.toggleCollapse(one.id)} data-tip={(one.collapsed ? 'Expand' : 'Collapse') + ' · /'}>
              <Icon name={one.collapsed ? 'sparkle' : 'minus'} size={16} />
            </button>
          )}
          {!one.parent ? (
            <button className="ib" onClick={A.toggleLayout} data-tip="Balanced / one-sided">
              <Icon name="layout" size={16} />
            </button>
          ) : (
            <button className="ib" onClick={A.detach} data-tip="Detach branch">
              <Icon name="split" size={16} />
            </button>
          )}
        </>
      )}
      {one?.kind === 'topic' && (
        <>
          <span className="sep" />
          <TaskControls n={one} />
          <span className="sep" />
        </>
      )}
      {one && one.kind !== 'text' && (
        <>
          <SocialChips id={one.id} compact />
          <span className="sep" />
        </>
      )}
      {one && (
        <button className="ib" onClick={() => A.startEdit(one.id)} data-tip="Edit text · F2">
          <Icon name="text" size={16} />
        </button>
      )}
      <button className="ib" onClick={A.fitSelection} data-tip="Zoom to selection · ⇧2">
        <Icon name="focus" size={16} />
      </button>
      <button className="ib" onClick={A.duplicate} data-tip="Duplicate · Ctrl D">
        <Icon name="copy" size={16} />
      </button>
      <button className="ib danger" onClick={A.deleteSelection} data-tip="Delete · Del">
        <Icon name="trash" size={16} />
      </button>
    </div>
  );
}
