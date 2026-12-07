import { useEffect, useLayoutEffect, useRef } from 'react';
import { store, useStore } from '../core/store';
import { camera } from '../core/camera';
import { depthOf, updateText } from '../core/doc';
import { fontOf, placeholder, spec } from '../core/text';
import { THEME, hue } from '../core/colors';
import { R } from '../canvas/renderer';
import { tilt } from '../canvas/geometry';
import * as A from '../actions';

/**
 * In-place text editing: a transparent <textarea> that tracks the node's
 * animated position and the camera every frame, so you can keep typing while
 * the map re-flows and springs around you.
 */
export function TextEditor() {
  const editing = useStore((s) => s.ui.editing);
  return editing ? <Editor key={editing} id={editing} /> : null;
}

function Editor({ id }: { id: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current!;
    const n = store.doc.nodes[id];
    el.value = n?.text ?? '';
    el.focus({ preventScroll: true });
    if (store.ui.editSeed === null) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
  }, [id]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = ref.current;
      const n = store.doc.nodes[id];
      if (el && n) {
        const a = R.current?.anims.get(id);
        const depth = depthOf(store.doc, id);
        const s = spec(n.kind, depth);
        const theme = store.ui.theme;
        const p = camera.toScreen(a?.x ?? n.x, a?.y ?? n.y);
        const auto = n.kind === 'topic' || n.kind === 'text';
        const w = auto ? n.w + 6 : n.kind === 'diamond' ? n.w * 0.62 : n.kind === 'ellipse' ? n.w * 0.8 : n.w;
        el.style.width = `${w}px`;
        el.style.height = `${auto ? n.h : n.kind === 'sticky' ? n.h : Math.min(n.h, Math.max(s.size * s.lh + s.py * 2, el.scrollHeight))}px`;
        el.style.font = fontOf(s);
        el.style.lineHeight = String(s.lh);
        el.style.padding = `${s.py}px ${auto ? s.px - 3 : s.px}px`;
        el.style.textAlign = 'center';
        el.style.color =
          n.kind === 'sticky'
            ? '#16171d'
            : n.kind === 'topic' && depth === 0
              ? THEME[theme].ink
              : n.kind === 'text' && n.color !== 7
                ? hue(n.color, theme)
                : THEME[theme].text;
        el.placeholder = placeholder(n.kind, depth);
        const rot = n.kind === 'sticky' ? tilt(id) : 0;
        el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%) scale(${camera.z}) rotate(${rot}rad)`;
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [id]);

  const finish = () => {
    if (done.current) return;
    done.current = true;
    A.finishEdit();
  };

  return (
    <textarea
      ref={ref}
      className="editor"
      spellCheck={false}
      onInput={(e) => store.set(updateText(store.doc, id, e.currentTarget.value), false)}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        const n = store.doc.nodes[id];
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
          e.preventDefault();
          finish();
        } else if (e.key === 'Tab' && n?.kind === 'topic') {
          e.preventDefault();
          finish();
          if (store.doc.nodes[id]) (e.shiftKey ? A.addSiblingOf : A.addChildOf)(id);
        }
      }}
    />
  );
}
