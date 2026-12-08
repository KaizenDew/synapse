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
  /** Topics only: makes the topic a task (shown on the board and timeline). */
  task?: Task;
}

export type Status = 'todo' | 'doing' | 'done';

export interface Task {
  status: Status;
  /** Display name of the person it is assigned to. */
  owner?: string;
  /** Local calendar dates, YYYY-MM-DD. */
  start?: string;
  due?: string;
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

/** One message in the thread attached to a node. */
export interface Comment {
  id: string;
  node: string;
  /** Stable id of the author's browser (there are no accounts). */
  by: string;
  name: string;
  color: number;
  text: string;
  /** Epoch milliseconds. */
  at: number;
  /** Threads are resolved as a whole: every message carries the flag. */
  resolved?: boolean;
}

/** One person's vote on one node. The id is `${node}.${by}`, so a person votes once per item. */
export interface Vote {
  id: string;
  node: string;
  by: string;
  name: string;
  color: number;
}

export interface Doc {
  nodes: Record<string, CNode>;
  links: Record<string, Link>;
  strokes: Record<string, Stroke>;
  comments: Record<string, Comment>;
  votes: Record<string, Vote>;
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
