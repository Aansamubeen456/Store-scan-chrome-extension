// Places in the page's content that say whether it moved (SRS F12 "Stitching without seams"; docs/
// DESIGN.md §10.4): an image that loads late above them pushes them down. Where an element is laid out
// is asked, not where it is drawn: a page moves things about as it is scrolled, without moving
// anything else.
import { parentOf } from './places';

export interface Anchor {
  element: HTMLElement;
  top: number;
}

/** Less than this is rounding. */
const MOVED = 2;

/** From the page's top, whatever moves it on the screen. */
export function layoutTop(element: HTMLElement): number {
  let top = element.offsetTop;
  for (let at = element.offsetParent; at instanceof HTMLElement; at = at.offsetParent) {
    top += at.offsetTop + at.clientTop;
  }
  return top;
}

/** Part of the page's flow: what follows the window says nothing about the page. */
function isInFlow(element: Element): boolean {
  for (let at: Element | null = element; at !== null; at = parentOf(at)) {
    if (['fixed', 'sticky'].includes(getComputedStyle(at).position)) return false;
  }
  return true;
}

/** The smallest part of the page's content at a point of the window; null where there is none. */
export function anchorAt(x: number, y: number): Anchor | null {
  for (const element of document.elementsFromPoint(x, y)) {
    if (!(element instanceof HTMLElement)) continue;
    // One that reaches far up may have been pushed about inside.
    if (element === document.body || element.offsetHeight > innerHeight) return null;
    if (isInFlow(element)) return { element, top: layoutTop(element) };
  }
  return null;
}

/** How far the content moved since: what most of them say. 0 when none is left to say. */
export function movedBy(anchors: readonly Anchor[]): number {
  const moves = anchors
    .filter(({ element }) => element.isConnected && element.getClientRects().length > 0)
    .map(({ element, top }) => layoutTop(element) - top)
    .sort((a, b) => a - b);
  const move = moves[moves.length >> 1] ?? 0;
  return Math.abs(move) < MOVED ? 0 : move;
}
