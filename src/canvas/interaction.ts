/** Transient, per-frame interaction state shared by gestures and the renderer. */
export const ix = {
  hover: null as string | null,
  hoverHandle: null as null | 'plus' | 'badge' | 'resize',
  dragging: new Set<string>(),
  /** A pointer gesture is in progress. */
  busy: false,
  marquee: null as null | { x0: number; y0: number; x1: number; y1: number },
  guides: [] as { x1: number; y1: number; x2: number; y2: number }[],
  draft: null as null | { from: string; x: number; y: number },
  dropTarget: null as string | null,
  pen: null as null | { pts: number[]; color: number; size: number },
  laser: [] as { x: number; y: number; t: number }[],
  eraser: [] as { x: number; y: number; t: number }[],
  space: false,
  pointer: null as null | { x: number; y: number },
};
