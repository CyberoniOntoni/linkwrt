// Selecting with a finger, as in other apps of a phone: hold a word, drag on to take more, and
// move the two handles afterwards. xterm.js itself only knows the mouse.
import type { Terminal } from '@xterm/xterm';

/** Shorter than the 500 ms after which Android opens its own menu. */
const HOLD_MS = 400;
/** A finger that moves more than this in that time scrolls. */
const STILL_PX = 10;
/** So close to the top or the bottom it scrolls on. */
const EDGE_PX = 18;
const EDGE_MS = 80;
/** The part of a handle that takes the finger, and the drop that shows. */
const HANDLE_PX = 44;
const DROP_PX = 20;

/** From one cell up to another one, which is not in it. A cell is its line times the width, plus its column. */
export interface Span {
  from: number;
  to: number;
}

/** The word at a column, from what each cell of the line holds; a cell between words is one by itself. */
export function wordAt(cells: readonly string[], column: number, separators: string): Span {
  const word = (i: number): boolean => {
    const text = cells[i];
    // the second half of a wide letter is empty, and part of it
    return text !== undefined && text !== ' ' && (text === '' || !separators.includes(text));
  };
  if (!word(column)) return { from: column, to: column + 1 };
  let from = column;
  let to = column + 1;
  while (word(from - 1)) from--;
  while (word(to)) to++;
  return { from, to };
}

/** The held word and everything up to the finger. */
export function reach(word: Span, cell: number): Span {
  return { from: Math.min(word.from, cell), to: Math.max(word.to, cell + 1) };
}

/** Between the handle that stays and the one that moves; never nothing. */
export function between(fixed: number, moved: number): Span {
  if (fixed === moved) return { from: fixed, to: fixed + 1 };
  return { from: Math.min(fixed, moved), to: Math.max(fixed, moved) };
}

function makeHandle(end: 'start' | 'end'): HTMLElement {
  const handle = document.createElement('div');
  handle.dataset['handle'] = end;
  handle.setAttribute('aria-hidden', 'true');
  handle.hidden = true;
  Object.assign(handle.style, {
    position: 'absolute',
    zIndex: '10',
    width: `${String(HANDLE_PX)}px`,
    height: `${String(HANDLE_PX)}px`,
    touchAction: 'none',
  });
  const drop = document.createElement('div');
  Object.assign(drop.style, {
    position: 'absolute',
    top: '0',
    [end === 'start' ? 'right' : 'left']: '0',
    width: `${String(DROP_PX)}px`,
    height: `${String(DROP_PX)}px`,
    background: 'var(--term-cyan)',
    borderRadius: end === 'start' ? '50% 0 50% 50%' : '0 50% 50% 50%',
  });
  handle.append(drop);
  return handle;
}

/** Needs `term.open()` first. Gives back how to stop it. */
export function touchSelect(term: Terminal): () => void {
  const root = term.element;
  const screen = root?.querySelector<HTMLElement>('.xterm-screen');
  // the handles may stick out of the text a little
  const frame = root?.parentElement?.parentElement;
  if (root === undefined || screen === null || screen === undefined || frame === null || frame === undefined)
    return () => undefined;

  const handles = { start: makeHandle('start'), end: makeHandle('end') };
  frame.append(handles.start, handles.end);

  /** The selection is a finger's, so it has handles. */
  let byFinger = false;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let down: { x: number; y: number } | undefined;
  /** While a finger selects: what it takes when it is at a point. */
  let take: ((x: number, y: number) => Span) | undefined;
  let finger = { x: 0, y: 0 };
  let edge: ReturnType<typeof setInterval> | undefined;

  const size = (): { left: number; top: number; width: number; height: number } => {
    const box = screen.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width / term.cols, height: box.height / term.rows };
  };
  const within = (n: number, most: number): number => Math.min(most, Math.max(0, n));
  const lineAt = (y: number): number => {
    const s = size();
    return term.buffer.active.viewportY + within(Math.floor((y - s.top) / s.height), term.rows - 1);
  };
  const cellAt = (x: number, y: number): number => {
    const s = size();
    return lineAt(y) * term.cols + within(Math.floor((x - s.left) / s.width), term.cols - 1);
  };
  /** The nearest place between two cells. */
  const gapAt = (x: number, y: number): number => {
    const s = size();
    return lineAt(y) * term.cols + within(Math.round((x - s.left) / s.width), term.cols);
  };
  const select = (span: Span): void => {
    term.select(span.from % term.cols, Math.floor(span.from / term.cols), span.to - span.from);
  };
  const selected = (): Span | undefined => {
    const at = term.getSelectionPosition();
    if (at === undefined) return undefined;
    return { from: at.start.y * term.cols + at.start.x, to: at.end.y * term.cols + at.end.x };
  };

  const place = (handle: HTMLElement, end: 'start' | 'end', line: number, column: number): void => {
    const row = line - term.buffer.active.viewportY;
    handle.hidden = row < 0 || row >= term.rows;
    if (handle.hidden) return;
    const s = size();
    const box = frame.getBoundingClientRect();
    // under the last line there is no room, so it stands on top of it
    const up = row === term.rows - 1;
    const x = s.left - box.left + column * s.width;
    const y = s.top - box.top + (up ? row * s.height - HANDLE_PX : (row + 1) * s.height);
    handle.style.left = `${String(end === 'start' ? x - HANDLE_PX : x)}px`;
    handle.style.top = `${String(y)}px`;
    handle.style.transform = up ? 'scaleY(-1)' : '';
  };
  const show = (): void => {
    const span = selected();
    if (span === undefined || !byFinger) {
      byFinger = false;
      handles.start.hidden = handles.end.hidden = true;
      return;
    }
    place(handles.start, 'start', Math.floor(span.from / term.cols), span.from % term.cols);
    // the end of a full line is behind its last letter, not before the next line
    const last = span.to - 1;
    place(handles.end, 'end', Math.floor(last / term.cols), (last % term.cols) + 1);
  };

  const follow = (): void => {
    if (take !== undefined) select(take(finger.x, finger.y));
  };
  const start = (how: (x: number, y: number) => Span): void => {
    take = how;
    byFinger = true;
    follow();
    edge = setInterval(() => {
      const s = size();
      const above = finger.y < s.top + EDGE_PX;
      const under = finger.y > s.top + term.rows * s.height - EDGE_PX;
      if (!above && !under) return;
      term.scrollLines(above ? -1 : 1);
      follow();
    }, EDGE_MS);
  };
  const stop = (): void => {
    clearTimeout(hold);
    clearInterval(edge);
    hold = undefined;
    take = undefined;
    down = undefined;
  };
  /** A program that takes the mouse, such as htop, has its own use for a finger. */
  const own = (): boolean => term.modes.mouseTrackingMode === 'none';

  const touch = (e: TouchEvent): void => {
    stop();
    const one = e.touches[0];
    if (one === undefined || e.touches.length !== 1 || !own()) return;
    down = finger = { x: one.clientX, y: one.clientY };
    hold = setTimeout(() => {
      hold = undefined;
      const cell = cellAt(finger.x, finger.y);
      const first = cell - (cell % term.cols);
      const line = term.buffer.active.getLine(first / term.cols);
      const cells = Array.from({ length: term.cols }, (_, i) => {
        const c = line?.getCell(i);
        return c === undefined || (c.getChars() === '' && c.getWidth() !== 0) ? ' ' : c.getChars();
      });
      const word = wordAt(cells, cell - first, term.options.wordSeparator ?? ' ');
      const held = { from: first + word.from, to: first + word.to };
      start((x, y) => reach(held, cellAt(x, y)));
    }, HOLD_MS);
  };
  const move = (e: TouchEvent): void => {
    const one = e.touches[0];
    if (one === undefined || down === undefined) return;
    if (take === undefined) {
      if (Math.hypot(one.clientX - down.x, one.clientY - down.y) > STILL_PX) clearTimeout(hold);
      return;
    }
    // it selects, so the text does not scroll with it
    e.preventDefault();
    e.stopPropagation();
    finger = { x: one.clientX, y: one.clientY };
    follow();
  };
  const up = (e: TouchEvent): void => {
    // or the browser makes a click of it, which takes the selection away
    if (take !== undefined) e.preventDefault();
    stop();
  };
  const menu = (e: Event): void => {
    if (down === undefined) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const grab =
    (end: 'start' | 'end') =>
    (e: TouchEvent): void => {
      const one = e.touches[0];
      const span = selected();
      if (one === undefined || span === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      stop();
      // the finger holds the drop, which is beside the line that it means
      const s = size();
      const cell = end === 'start' ? span.from : span.to - 1;
      const row = Math.floor(cell / term.cols) - term.buffer.active.viewportY;
      const dx = s.left + ((cell % term.cols) + (end === 'start' ? 0 : 1)) * s.width - one.clientX;
      const dy = s.top + (row + 0.5) * s.height - one.clientY;
      const fixed = end === 'start' ? span.to : span.from;
      down = finger = { x: one.clientX, y: one.clientY };
      start((x, y) => between(fixed, gapAt(x + dx, y + dy)));
    };
  const grabStart = grab('start');
  const grabEnd = grab('end');

  root.addEventListener('touchstart', touch, { capture: true, passive: true });
  root.addEventListener('touchmove', move, { capture: true, passive: false });
  root.addEventListener('touchend', up, { capture: true, passive: false });
  root.addEventListener('touchcancel', stop, { capture: true });
  root.addEventListener('contextmenu', menu, { capture: true });
  for (const [handle, begin] of [
    [handles.start, grabStart],
    [handles.end, grabEnd],
  ] as const) {
    handle.addEventListener('touchstart', begin, { passive: false });
    handle.addEventListener('touchmove', move, { passive: false });
    handle.addEventListener('touchend', up, { passive: false });
    handle.addEventListener('touchcancel', stop);
  }
  const heard = [term.onSelectionChange(show), term.onRender(show), term.onResize(show)];
  return () => {
    stop();
    for (const h of heard) h.dispose();
    root.removeEventListener('touchstart', touch, { capture: true });
    root.removeEventListener('touchmove', move, { capture: true });
    root.removeEventListener('touchend', up, { capture: true });
    root.removeEventListener('touchcancel', stop, { capture: true });
    root.removeEventListener('contextmenu', menu, { capture: true });
    handles.start.remove();
    handles.end.remove();
  };
}
