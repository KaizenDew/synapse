import { useEffect } from 'react';
import { store, useStore } from '../core/store';
import { hue } from '../core/colors';
import { insertTemplate, TEMPLATES } from '../templates';
import { Icon } from './Icon';

/** A tiny drawing of what each template looks like. */
function Preview({ id }: { id: string }) {
  const r = (x: number, y: number, w: number, h: number, o = 1, rx = 3) => <rect x={x} y={y} width={w} height={h} rx={rx} opacity={o} />;
  const tree = (x: number, y: number, kids: number[], right: boolean) => (
    <>
      {kids.map((ky, i) => (
        <g key={i}>
          <path d={`M${x + 22} ${y} C ${x + 40} ${y}, ${x + 34} ${ky}, ${x + 52} ${ky}`} fill="none" stroke="currentColor" strokeWidth="2" opacity=".55" />
          {r(x + 52, ky - 5, 30, 10, 0.7, 5)}
          {!right && (
            <>
              <path d={`M${x - 22} ${y} C ${x - 40} ${y}, ${x - 34} ${ky}, ${x - 52} ${ky}`} fill="none" stroke="currentColor" strokeWidth="2" opacity=".55" />
              {r(x - 82, ky - 5, 30, 10, 0.7, 5)}
            </>
          )}
        </g>
      ))}
      {r(x - 22, y - 8, 44, 16, 1, 8)}
    </>
  );
  let body;
  switch (id) {
    case 'brainstorm':
      body = (
        <>
          <ellipse cx="80" cy="50" rx="26" ry="15" />
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
            return <g key={i}>{r(80 + Math.cos(a) * 56 - 9, 50 + Math.sin(a) * 34 - 7, 18, 14, 0.7, 2)}</g>;
          })}
        </>
      );
      break;
    case 'retro':
      body = (
        <>
          {[0, 1, 2].map((i) => (
            <g key={i}>
              <rect x={18 + i * 44} y="14" width="38" height="74" rx="4" fill="none" stroke="currentColor" strokeWidth="1.6" opacity=".6" />
              {r(24 + i * 44, 22, 26, 18, 0.8, 2)}
              {r(28 + i * 44, 46, 26, 18, 0.6, 2)}
            </g>
          ))}
        </>
      );
      break;
    case 'swot':
      body = (
        <>
          {[0, 1, 2, 3].map((i) => (
            <g key={i}>
              <rect x={42 + (i % 2) * 40} y={10 + (i > 1 ? 1 : 0) * 40} width="36" height="36" rx="4" fill="none" stroke="currentColor" strokeWidth="1.6" opacity=".6" />
              {r(52 + (i % 2) * 40, 24 + (i > 1 ? 1 : 0) * 40, 16, 12, 0.75, 2)}
            </g>
          ))}
        </>
      );
      break;
    case 'sprint':
      body = tree(40, 50, [20, 40, 60, 80], true);
      break;
    case 'roadmap':
      body = tree(40, 50, [24, 50, 76], true);
      break;
    default:
      body = tree(80, 50, [28, 50, 72], false);
  }
  return (
    <svg viewBox="0 0 160 100" className="tpl-svg" fill="currentColor" aria-hidden>
      {body}
    </svg>
  );
}

export function Templates() {
  const open = useStore((s) => s.ui.templates);
  const theme = useStore((s) => s.ui.theme);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && store.setUI({ templates: false });
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);
  if (!open) return null;
  const close = () => store.setUI({ templates: false });
  return (
    <div className="scrim" onPointerDown={close}>
      <div className="templates panel" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Templates">
        <header>
          <div>
            <h2>Start from a template</h2>
            <p>It's added next to your board, so nothing gets replaced.</p>
          </div>
          <button className="ib" onClick={close} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="tpl-grid">
          {TEMPLATES.map((t, i) => (
            <button key={t.id} className="tpl" style={{ ['--c' as string]: hue(t.color, theme), animationDelay: `${i * 35}ms` }} onClick={() => insertTemplate(t.id)}>
              <div className="tpl-pic">
                <Preview id={t.id} />
              </div>
              <b>{t.name}</b>
              <span>{t.blurb}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
