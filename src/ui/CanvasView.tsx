import { useEffect, useRef } from 'react';
import { R, Renderer } from '../canvas/renderer';
import { Gestures } from '../canvas/gestures';

export function CanvasView() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const r = new Renderer(canvas);
    R.current = r;
    r.resize(canvas.clientWidth, canvas.clientHeight);
    const ro = new ResizeObserver(() => r.resize(canvas.clientWidth, canvas.clientHeight));
    ro.observe(canvas);
    const g = new Gestures(canvas);
    return () => {
      ro.disconnect();
      g.destroy();
      r.destroy();
      if (R.current === r) R.current = null;
    };
  }, []);
  return <canvas ref={ref} className="board" aria-label="Infinite canvas" />;
}
