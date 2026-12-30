// What a live picture shows: things (a device, the router, the internet), the lines between them and
// what moves along them. A page describes its settings as a scene once for what is saved and once for
// the form; the difference between the two is the preview. Plain data, so ui/tests can check it.

export type Tone = 'default' | 'primary' | 'info' | 'success' | 'warning' | 'destructive' | 'muted';

export type IconName =
  | 'device'
  | 'phone'
  | 'laptop'
  | 'plug'
  | 'port'
  | 'wifi'
  | 'home'
  | 'router'
  | 'internet'
  | 'server'
  | 'shield'
  | 'vpn'
  | 'settings'
  | 'users';

export interface SceneNode {
  id: string;
  /** Its place from left to right (top to bottom on a phone), from 0. */
  col: number;
  icon: IconName;
  label: string;
  sub?: string | undefined;
  tone?: Tone | undefined;
}

export interface SceneLink {
  /** Two scenes' lines with the same id are the same line: put what makes it another one in it. */
  id: string;
  from: string;
  to: string;
  tone?: Tone | undefined;
  /** What moves on it: nothing, a little, or a lot. */
  flow?: 'none' | 'calm' | 'busy' | undefined;
  /** Answers move the other way too. */
  back?: boolean | undefined;
  /** It stops half-way, and does not arrive. */
  blocked?: boolean | undefined;
  label?: string | undefined;
}

export interface Scene {
  nodes: SceneNode[];
  links: SceneLink[];
  /** The picture in a sentence or two. */
  text: string;
}

export type Change = 'same' | 'new' | 'gone';
export type Drawn<T> = T & { change: Change };

export interface DrawnScene {
  nodes: Drawn<SceneNode>[];
  links: Drawn<SceneLink>[];
  text: string;
}

const same = <T extends object>(list: readonly T[]): Drawn<T>[] => list.map((x) => ({ ...x, change: 'same' }));

export function asIs(s: Scene): DrawnScene {
  return { nodes: same(s.nodes), links: same(s.links), text: s.text };
}

/** Whether a save would change the picture: an edit it does not show needs no preview. */
export function differs(now: Scene, next: Scene): boolean {
  return JSON.stringify(now) !== JSON.stringify(next);
}

/**
 * The picture after a save: what `next` has, marked new where `now` does not have it, and what only
 * `now` has, marked gone. A line that goes another way or stops somewhere else counts as new.
 */
export function preview(now: Scene, next: Scene): DrawnScene {
  const nodeBefore = new Set(now.nodes.map((n) => n.id));
  const linkBefore = new Map(now.links.map((l) => [l.id, l]));
  const nodes = next.nodes.map((n): Drawn<SceneNode> => ({ ...n, change: nodeBefore.has(n.id) ? 'same' : 'new' }));
  const links = next.links.map((l): Drawn<SceneLink> => {
    const before = linkBefore.get(l.id);
    const kept =
      before?.from === l.from &&
      before.to === l.to &&
      (before.blocked === true) === (l.blocked === true) &&
      before.label === l.label;
    return { ...l, change: kept ? 'same' : 'new' };
  });
  const nodeIds = new Set(next.nodes.map((n) => n.id));
  const linkIds = new Set(next.links.map((l) => l.id));
  return {
    nodes: [...nodes, ...now.nodes.filter((n) => !nodeIds.has(n.id)).map((n): Drawn<SceneNode> => ({ ...n, change: 'gone' }))],
    links: [...links, ...now.links.filter((l) => !linkIds.has(l.id)).map((l): Drawn<SceneLink> => ({ ...l, change: 'gone' }))],
    text: next.text,
  };
}

// ---- where everything goes ----

export interface Point {
  x: number;
  y: number;
}
export interface Placed {
  /** Side by side, or on top of each other where there is no room. */
  across: boolean;
  width: number;
  height: number;
  at: Map<string, Point>;
}

/** Half an icon's box, and the height of an icon with its two lines of text. */
export const HALF = 22;
export const TEXT = 38;
const ROW = HALF * 2 + TEXT + 14;
/** This much room for each column, or the picture stands up. */
const COLUMN = 128;
/** From one row to the next when it stands up: the line between them needs room. */
const STEP = ROW + 34;

export function place(nodes: readonly SceneNode[], width: number): Placed {
  const cols = [...new Set(nodes.map((n) => n.col))].sort((a, b) => a - b);
  const across = width >= cols.length * COLUMN;
  const most = Math.max(1, ...cols.map((c) => nodes.filter((n) => n.col === c).length));
  const height = across ? Math.max(1, most) * ROW : Math.max(1, cols.length) * STEP - (STEP - ROW);
  const at = new Map<string, Point>();
  cols.forEach((c, i) => {
    const here = nodes.filter((n) => n.col === c);
    here.forEach((n, j) => {
      at.set(
        n.id,
        across
          ? { x: ((i + 0.5) * width) / cols.length, y: ((j + 0.5) * height) / here.length - TEXT / 2 }
          : { x: ((j + 0.5) * width) / here.length, y: i * STEP + HALF + 6 },
      );
    });
  });
  return { across, width, height, at };
}

export type Curve = readonly [Point, Point, Point, Point];

/** The line between two things, from the edge of one icon to the edge of the other. */
export function curve(a: Point, b: Point, across: boolean): Curve {
  // two things in one column (or one row, standing up) are joined the short way
  if (across && a.x !== b.x) {
    const d = b.x >= a.x ? 1 : -1;
    const x0 = a.x + d * (HALF + 4);
    const x1 = b.x - d * (HALF + 4);
    const bend = (x1 - x0) / 2;
    return [
      { x: x0, y: a.y },
      { x: x0 + bend, y: a.y },
      { x: x1 - bend, y: b.y },
      { x: x1, y: b.y },
    ];
  }
  if (!across && a.y === b.y) return curve(a, b, true);
  const down = b.y >= a.y;
  const y0 = down ? a.y + HALF + TEXT : a.y - HALF - 4;
  const y1 = down ? b.y - HALF - 4 : b.y + HALF + TEXT;
  const bend = (y1 - y0) / 2;
  return [
    { x: a.x, y: y0 },
    { x: a.x, y: y0 + bend },
    { x: b.x, y: y1 - bend },
    { x: b.x, y: y1 },
  ];
}

const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** The first part of a curve, up to t, and the rest of it. */
export function split([a, b, c, d]: Curve, t: number): [Curve, Curve] {
  const ab = mix(a, b, t);
  const bc = mix(b, c, t);
  const cd = mix(c, d, t);
  const abc = mix(ab, bc, t);
  const bcd = mix(bc, cd, t);
  const mid = mix(abc, bcd, t);
  return [
    [a, ab, abc, mid],
    [mid, bcd, cd, d],
  ];
}

const n = (v: number): string => v.toFixed(1);
export function pathOf([a, b, c, d]: Curve): string {
  return `M${n(a.x)} ${n(a.y)}C${n(b.x)} ${n(b.y)} ${n(c.x)} ${n(c.y)} ${n(d.x)} ${n(d.y)}`;
}
