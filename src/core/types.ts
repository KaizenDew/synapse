export type Kind = 'topic' | 'rect' | 'ellipse' | 'diamond' | 'sticky' | 'text';

/** A node on the canvas. `x`/`y` is the CENTER of the node in world units. */
export interface CNode {
  id: string;
  kind: Kind;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: number;
  /** Mind-map parent (topics only). */
  parent?: string | null;
  /** Ordering among siblings. */
  rank?: number;
  /** Which side of the root this branch grows towards (written by the layout). */
  side?: 1 | -1;
  collapsed?: boolean;
  /** Root-only: how its children are arranged. */
  layout?: 'balanced' | 'right';
}

/** A free connector (arrow) between any two nodes. */
export interface Link {
  id: string;
  from: string;
  to: string;
  color: number;
}

/** Freehand ink. `pts` is a flat [x, y, pressure, x, y, pressure, ...] array. */
export interface Stroke {
  id: string;
  pts: number[];
  color: number;
  size: number;
}

export interface Doc {
  nodes: Record<string, CNode>;
  links: Record<string, Link>;
  strokes: Record<string, Stroke>;
}

export type Tool =
  | 'select'
  | 'hand'
  | 'topic'
  | 'rect'
  | 'ellipse'
  | 'diamond'
  | 'sticky'
  | 'text'
  | 'link'
  | 'pen'
  | 'eraser'
  | 'laser';

export type Theme = 'dark' | 'light';
