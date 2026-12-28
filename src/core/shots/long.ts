// A picture of the whole page, or of one part of it, out of many of its window (SRS F12 "Stitching without
// seams", "Element mode"; docs/DESIGN.md §10.2, §10.4, §10.5): which rows of each belong to it, by where the page really was rather than
// where it was sent, and when it is finished. Rows are counted in the picture's own pixels, so nothing
// is ever rounded twice.
import { boxIn, frameOf, readView, type PageView, type PixelBox } from './frame';

/** What the page's helper says of one screen. In the page's pixels. */
export interface ScreenNow {
  view: PageView;
  /** What part of the page is at the box's top edge, and how much there is in all. Of one part of the
   * page: counted from its own top, so below 0 where it begins further down. */
  top: number;
  total: number;
  /** The part of the window the page scrolls in. */
  box: PixelBox;
  /** A box of its own rather than the whole window. */
  inner: boolean;
  /** Only one part of the page is wanted, and whether some of that can't be seen. */
  part: boolean;
  cut: boolean;
  /** How far the content above the last screen's end moved since. */
  shift: number;
  /** Images that hadn't loaded when their screen was taken, so far. */
  unloaded: number;
}

const LENGTH_MAX = 100_000_000;

const within = (value: unknown, least: number, most = LENGTH_MAX): value is number =>
  typeof value === 'number' && value >= least && value <= most;

/** Page data: null when it can't be true. */
export function readScreen(fields: Readonly<Record<string, unknown>>): ScreenNow | null {
  const view = readView(fields);
  const { top, total, boxLeft: x, boxTop: y, boxWidth, boxHeight, shift, unloaded } = fields;
  const part = fields['part'] === true;
  if (view === null || !within(top, part ? -LENGTH_MAX : 0) || !within(total, 1)) return null;
  if (!within(x, 0, view.width) || !within(y, 0, view.height)) return null;
  if (!within(boxWidth, 1) || !within(boxHeight, 1)) return null;
  if (!within(shift, -LENGTH_MAX) || !within(unloaded, 0)) return null;
  const box = { x, y, width: boxWidth, height: boxHeight };
  const flags = { inner: fields['inner'] === true, part, cut: fields['cut'] === true };
  return { view, top, total, box, ...flags, shift, unloaded };
}

/** The size of Chrome's picture, from the head of its PNG; null when it isn't one. */
export function sizeOfPicture(address: string): { width: number; height: number } | null {
  const [, head = ''] = /^data:image\/png;base64,([A-Za-z0-9+/]{32})/.exec(address) ?? [];
  if (head === '') return null;
  const bytes = Uint8Array.from(atob(head), (letter) => letter.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  if (view.getUint32(12) !== 0x49484452) return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

export type Placed =
  /** These rows of the picture go below what there is. */
  | { kind: 'piece'; piece: PixelBox }
  /** The window or its zoom isn't what it was: the pieces wouldn't fit together. */
  | { kind: 'changed' }
  /** The page isn't where it was sent, and what lies between is missing. */
  | { kind: 'stuck' };

interface Begun {
  scale: number;
  windowWidth: number;
  x: number;
  width: number;
  /** Rows in one screen. */
  rows: number;
}

export class LongPicture {
  private begun: Begun | null = null;
  /** The first row of the page's content that isn't in the picture yet. */
  private at = 0;
  /** By how much what follows has moved down since it was begun. */
  private moved = 0;

  /** `screens`: no longer than this many (F12 "Memory and length"). */
  constructor(private readonly screens: number) {}

  get scale(): number {
    return this.begun?.scale ?? 1;
  }

  /** Where the next screen is to begin. Rounded up the page: rather a row twice than one missing. */
  get next(): number {
    return Math.max(0, Math.floor(this.at / this.scale) + this.moved);
  }

  /** Content came in above: what comes next lies further down now, or further up. */
  follow(shift: number): void {
    this.moved += shift;
  }

  place(now: ScreenNow, picture: { width: number; height: number }): Placed {
    const { view, inner, part } = now;
    const frame = frameOf(picture, view);
    const { scale } = frame;
    const { x, y, width, height } = inner || part ? boxIn(now.box, frame) : frame;
    const { begun } = this;
    if (begun === null) {
      this.begun = { scale, windowWidth: view.width, x, width, rows: height };
      // Wherever the page is: one that can't be scrolled has only this screen.
      this.at = part ? Math.max(0, this.rowOf(now)) : this.rowOf(now);
    } else {
      const same = Math.abs(scale - begun.scale) < 0.001 && view.width === begun.windowWidth;
      // One part may move about as a whole, as long as it stays as wide.
      if (!same || width !== begun.width || (x !== begun.x && !part)) return { kind: 'changed' };
    }
    const missing = this.rowOf(now) - this.at;
    // One row off is Chrome's rounding.
    const skip = missing === 1 ? 0 : -missing;
    // Below one part of the page is something else.
    const left = part ? this.rowsIn(now) - this.at : height;
    const rows = Math.min(height - skip, left);
    if (skip < 0 || rows < 1) {
      if (begun === null) this.begun = null;
      return { kind: 'stuck' };
    }
    this.at += rows;
    // What is above a box that scrolls by itself is in the first screen alone.
    const lead = begun === null && !part ? y : 0;
    return { kind: 'piece', piece: { x, y: y + skip - lead, width, height: rows + lead } };
  }

  /** All of the page is in it. */
  isWhole(now: ScreenNow): boolean {
    // A page's height is rounded; one part of it ends where it ends.
    return this.at >= this.rowsIn(now) - (now.part ? 0 : Math.ceil(this.scale));
  }

  /** How high the picture will be, as the page is now. */
  rowsOf(now: ScreenNow): number {
    const { rows = 1 } = this.begun ?? {};
    return Math.min(Math.max(this.at, this.rowsIn(now)), (this.screens + 1) * rows);
  }

  /** As long as it may be. */
  isFull(): boolean {
    return this.begun !== null && this.at >= this.screens * this.begun.rows;
  }

  /** How many screens it has, and how many it will have as the page is now. */
  progress({ total }: ScreenNow): { done: number; of: number } {
    const { rows = 1 } = this.begun ?? {};
    const done = Math.max(1, Math.ceil(this.at / rows));
    const all = Math.ceil(((total - this.moved) * this.scale - 1) / rows);
    return { done, of: Math.max(done, Math.min(this.screens, all)) };
  }

  private rowsIn({ total }: ScreenNow): number {
    return Math.round((total - this.moved) * this.scale);
  }

  private rowOf({ top }: ScreenNow): number {
    return Math.round((top - this.moved) * this.scale);
  }
}
