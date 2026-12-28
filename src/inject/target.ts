// The one part of the page a screenshot is of (SRS F12 "Element mode"; docs/DESIGN.md §10.5): what has to
// be scrolled to see all of it, and how much of it can be seen at all. Looked at anew each time: it
// may move, and the page may change what is around it.
import { parentOf, type Box } from './places';
import { canScroll } from './scroll';

const page = (): Element => document.scrollingElement ?? document.documentElement;

const isRoot = (element: Element): boolean =>
  element === document.documentElement ||
  // What the body says of scrolling is the window's to do, unless the page's root speaks for itself.
  (element === document.body &&
    getComputedStyle(document.documentElement).overflowY === 'visible') ||
  element === page();

/** Follows the window. One that is fixed to a part that moves has that as its `offsetParent`. */
const isFixed = (element: Element, { position }: CSSStyleDeclaration): boolean =>
  position === 'fixed' && !(element instanceof HTMLElement && element.offsetParent !== null);

/** What is scrolled to see more of it; null when it stays where it is whatever is scrolled. */
export function scrollerAround(element: Element): Element | null {
  for (let at: Element | null = element; at !== null && !isRoot(at); at = parentOf(at)) {
    const style = getComputedStyle(at);
    if (at !== element && ['auto', 'scroll'].includes(style.overflowY) && canScroll(at)) return at;
    if (isFixed(at, style)) return null;
  }
  return page();
}

/**
 * What of it can be seen when `scroller` is scrolled: its box, without what the parts around it hide.
 * From the window's corner; null when there is nothing to see. `cut`: some of it is hidden.
 */
export function boxOf(element: Element, scroller: Element | null): (Box & { cut: boolean }) | null {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const box = { left, right, top, bottom, cut: false };
  let { position } = getComputedStyle(element);
  for (let at = parentOf(element); at !== null && at !== scroller && !isRoot(at);) {
    const style = getComputedStyle(at);
    // A part placed by itself sticks out of whatever it isn't placed in.
    const holds =
      position === 'fixed'
        ? style.transform !== 'none'
        : position !== 'absolute' || style.position !== 'static' || style.transform !== 'none';
    if (holds && style.display !== 'contents') ({ position } = style);
    // One in the line of the text, or without a box, hides nothing: `overflow` isn't for it.
    if (holds && !['inline', 'contents'].includes(style.display)) {
      const edge = at.getBoundingClientRect();
      const x = edge.left + at.clientLeft;
      const y = edge.top + at.clientTop;
      if (style.overflowX !== 'visible') cutTo(box, 'left', 'right', x, x + at.clientWidth);
      if (style.overflowY !== 'visible') cutTo(box, 'top', 'bottom', y, y + at.clientHeight);
    }
    at = parentOf(at);
  }
  return box.right - box.left < 1 || box.bottom - box.top < 1 ? null : box;
}

/** Keeps what lies between. Less than a pixel is rounding. */
export function cutTo(
  box: Box & { cut: boolean },
  from: 'left' | 'top',
  to: 'right' | 'bottom',
  least: number,
  most: number,
): void {
  if (box[from] < least - 1 || box[to] > most + 1) box.cut = true;
  box[from] = Math.max(box[from], least);
  box[to] = Math.min(box[to], most);
}
