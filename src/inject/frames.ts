// The page, one screen after another, for a screenshot of all of it or of one part (SRS F12; docs/DESIGN.md
// §10.2–§10.5): scrolls to where it is told, waits until what is there can be seen, and says where that
// really is.
// What follows the window is hidden or put in its place, or it would be on every screen. Everything
// changed is on the helper's undo list.
import { SHOT_SETTLE_MS, SHOT_WAIT_MS } from '../shared/limits';
import { anchorAt, layoutTop, movedBy, type Anchor } from './anchors';
import { Marks } from './marks';
import { openRoots, parentOf, type Box } from './places';
import { keepPlace, pause, scrollerOf, shown } from './scroll';
import { boxOf, cutTo, scrollerAround } from './target';
import type { UndoList } from './undo';
import { drawn, viewNow, type ViewNow } from './view';

export interface StepOrder {
  /** Where in the page, or in the part that is wanted, the screen is to begin. */
  top: number;
  /** The page begins anew: what follows the window belongs to its first screen. */
  first: boolean;
  /** Not on the first screen either (F12 "Hide fixed elements in every frame"). */
  hideFixed: boolean;
}

export interface StepNow extends ViewNow {
  /**
   * What part of the page is at the box's top edge, and how much there is in all. Of one part: counted
   * from its own top, and below 0 where that is further down.
   */
  top: number;
  total: number;
  /** The part of the window the page scrolls in; no wider than the part that is wanted. */
  boxLeft: number;
  boxTop: number;
  boxWidth: number;
  boxHeight: number;
  /** A box of its own rather than the whole window. */
  inner: boolean;
  /** One part of the page rather than all of it, and whether some of it can't be seen. */
  part: boolean;
  cut: boolean;
  /** How far the content above the last screen's end moved since. */
  shift: number;
  /** Images that hadn't loaded when their screen was taken, so far. */
  unloaded: number;
}

/** An element and whatever it is in. */
function around(element: Element): Set<Element> {
  const found = new Set<Element>([document.documentElement]);
  for (let at: Element | null = element; at !== null; at = parentOf(at)) found.add(at);
  if (document.body !== null) found.add(document.body);
  return found;
}

/** Some pages keep all they have in one element that follows the window, and move that about. */
function isThePage(element: Element): boolean {
  if (element.clientWidth * element.clientHeight < (innerWidth * innerHeight) / 2) return false;
  return element.querySelectorAll('*').length * 2 > document.querySelectorAll('*').length;
}

interface Followers {
  /** Always at the same place of the window. */
  fixed: Set<Element>;
  /** Only while its own place is out of sight. */
  sticky: Set<Element>;
}

/** What follows the window as the page is scrolled. `keep`: what the page is in, which never goes. */
function followers(keep: ReadonlySet<Element>): Followers {
  const found: Followers = { fixed: new Set(), sticky: new Set() };
  for (const root of openRoots()) {
    for (const element of root.querySelectorAll('*')) {
      const { position, zIndex } = getComputedStyle(element);
      if (position === 'sticky') found.sticky.add(element);
      if (position !== 'fixed' || keep.has(element)) continue;
      // Fixed to a part that moves, it moves with it.
      if (element instanceof HTMLElement && element.offsetParent !== null) continue;
      // Behind everything: the page's background.
      if (Number(zIndex) < 0 || isThePage(element)) continue;
      found.fixed.add(element);
    }
  }
  return found;
}

const page = (): Element => document.scrollingElement ?? document.documentElement;

/** For a picture of what is shown: without what follows the window, if that is asked for. */
export function hideFixed(undo: UndoList): void {
  new Marks(undo).set('hidden', followers(around(scrollerOf() ?? page())).fixed);
}

/** The pointer rests where the user drew: what lies there mustn't react to it in the picture. */
export function ignorePointer(undo: UndoList): void {
  new Marks(undo).set('untouched', new Set([document.documentElement]));
}

export interface AreaNow {
  partLeft: number;
  partTop: number;
  partWidth: number;
  partHeight: number;
  /** Some of it is outside the window. */
  cut: boolean;
}

/** An area the user drew, in the window as it is now; null when none of it is there any more. */
export function areaNow(area: Box): AreaNow | null {
  const { left, contentWidth, contentHeight } = viewNow();
  const box = {
    left: area.left - scrollX,
    right: area.right - scrollX,
    top: area.top - scrollY,
    bottom: area.bottom - scrollY,
    cut: false,
  };
  cutTo(box, 'left', 'right', left, left + contentWidth);
  cutTo(box, 'top', 'bottom', 0, contentHeight);
  const partWidth = box.right - box.left;
  const partHeight = box.bottom - box.top;
  if (partWidth < 1 || partHeight < 1) return null;
  return { partLeft: box.left, partTop: box.top, partWidth, partHeight, cut: box.cut };
}

const endsOf = (animation: Animation): number =>
  Number(animation.effect?.getComputedTiming().endTime ?? Infinity);

const targetOf = ({ effect }: Animation): Element | null =>
  effect instanceof KeyframeEffect ? effect.target : null;

function isInView(element: Element): boolean {
  const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
  return (
    width > 0 && height > 0 && right > 0 && bottom > 0 && left < innerWidth && top < innerHeight
  );
}

/**
 * What is on the screen has loaded and stopped moving, or has had its time (F12, §10.2): the images that
 * haven't loaded even so. `part`: only what has to do with that counts.
 */
export async function settled(
  signal: AbortSignal,
  part: Element | null = null,
): Promise<HTMLImageElement[]> {
  const images = [...openRoots()]
    .flatMap((root) => [...root.querySelectorAll('img')])
    .filter(isInView)
    .filter((image) => part === null || around(image).has(part));
  const ending = document.getAnimations().filter((animation) => {
    const target = targetOf(animation);
    return (
      animation.playState === 'running' &&
      animation.timeline === document.timeline &&
      endsOf(animation) < Infinity &&
      target !== null &&
      isInView(target)
    );
  });
  const ready = Promise.allSettled([
    ...images.map((image) => image.decode()),
    ...ending.map(({ finished }) => finished),
    document.fonts.ready,
  ]);
  await Promise.all([
    pause(SHOT_SETTLE_MS, signal),
    Promise.race([ready, pause(SHOT_WAIT_MS, signal)]),
  ]);
  return images.filter((image) => !image.complete);
}

/** Every scroll position an element is seen through, put back as it was. */
function keepPlaces(scroller: Element): () => void {
  const places = [...around(scroller)]
    .filter((one) => one !== scroller && one !== page())
    .map((one) => ({ one, left: one.scrollLeft, top: one.scrollTop }));
  const back = [scroller, ...(scroller === page() ? [] : [page()])].map(keepPlace);
  return () => {
    for (const { one, left, top } of places) {
      if (one.scrollLeft !== left || one.scrollTop !== top) {
        one.scrollTo({ left, top, behavior: 'instant' });
      }
    }
    for (const go of back) go();
  };
}

interface Place {
  /** What part of the page, or of the part that is wanted, is at the box's top edge. */
  top: number;
  boxLeft: number;
  boxTop: number;
  boxWidth: number;
  boxHeight: number;
  total: number;
  cut: boolean;
}

export class PageFrames {
  private readonly scroller: Element;
  private readonly inner: boolean;
  /** What is wanted stays where it is in the window: nothing to scroll. */
  private readonly rests: boolean;
  private readonly keep: ReadonlySet<Element>;
  private readonly marks: Marks;
  private readonly unloaded = new Set<HTMLImageElement>();
  private anchors: Anchor[] = [];
  /** Where the part that is wanted was laid out when they were taken: it may move as a whole. */
  private laidOut = 0;

  /** `part`: only this of the page (F12 "Element mode"). */
  constructor(
    undo: UndoList,
    private readonly part: Element | null = null,
  ) {
    const box = part === null ? scrollerOf() : scrollerAround(part);
    this.rests = part !== null && box === null;
    this.scroller = box ?? page();
    this.inner = this.scroller !== page();
    this.keep = around(part ?? this.scroller);
    // Undone last, once everything looks as it did.
    undo.add(keepPlaces(this.scroller));
    this.marks = new Marks(undo);
    this.marks.set('scroller', new Set([this.scroller]));
    this.marks.set('untouched', new Set([document.documentElement]));
  }

  /** What is at the box's top edge now; null when the part that is wanted is gone. */
  get top(): number | null {
    return this.place()?.top ?? null;
  }

  /**
   * Null when `signal` ended it. `waiting`: nobody is looking at the page, so it draws nothing.
   * `gone`: the part that is wanted isn't there any more, or can't be seen.
   */
  async step(
    order: StepOrder,
    signal: AbortSignal,
    waiting: () => void,
  ): Promise<StepNow | 'gone' | null> {
    if (document.hidden) {
      waiting();
      await shown(signal);
    }
    if (signal.aborted) return null;
    if (order.first) {
      this.anchors = [];
      this.unloaded.clear();
    }
    this.settle(order);
    // The box it is in may itself be out of sight.
    if (order.first && this.part !== null && this.inner) {
      this.scroller.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
    this.go(order, 0);
    await drawn();
    if (signal.aborted) return null;
    for (const image of await settled(signal, this.part)) this.unloaded.add(image);
    if (signal.aborted) return null;
    // Scrolling may have made something follow the window that didn't before, or let go of it.
    if (this.settle(order)) await drawn();
    // Not at the first try: something of the page's was still moving it.
    if (this.go(order, 1)) await drawn();
    if (signal.aborted) return null;
    const place = this.place();
    if (place === null) return 'gone';
    const shift = movedBy(this.anchors);
    const { laidOut } = this;
    this.laidOut = this.layout();
    // The part that is wanted takes what is in it along: only what moves inside it is a shift.
    const own = this.anchors.length === 0 ? 0 : this.laidOut - laidOut;
    this.anchors = this.anchorsIn(place);
    return {
      ...viewNow(),
      ...place,
      inner: this.inner,
      part: this.part !== null,
      shift: shift - own,
      unloaded: this.unloaded.size,
    };
  }

  /** Hides, puts in place and stops what would be on several screens; whether anything changed. */
  private settle({ first, hideFixed: always }: StepOrder): boolean {
    const { fixed, sticky } = followers(this.keep);
    // One we put in its place says no more that it is sticky.
    const inFlow = new Set([...sticky, ...this.stillThere('inFlow')]);
    const still = this.stillThere('still');
    for (const animation of document.getAnimations()) {
      const target = targetOf(animation);
      // Those that end are waited for: stopped half-way, a part that fades in would never be seen.
      if (target === null || !(animation instanceof CSSAnimation)) continue;
      if (animation.timeline === document.timeline && endsOf(animation) === Infinity) {
        still.add(target);
      }
    }
    const changes = [
      this.marks.set('hidden', this.toHide(fixed, first && !always)),
      this.marks.set('inFlow', inFlow),
      this.marks.set('still', still),
    ];
    return changes.includes(true);
  }

  /** On the first screen what stays in place is shown, unless it only lies over the part wanted. */
  private toHide(fixed: Set<Element>, shownOnce: boolean): Set<Element> {
    if (!shownOnce) return fixed;
    const { part } = this;
    return part === null
      ? new Set()
      : new Set([...fixed].filter((element) => !around(element).has(part)));
  }

  private stillThere(mark: 'inFlow' | 'still'): Set<Element> {
    const found = new Set<Element>();
    for (const root of openRoots()) {
      for (const element of root.querySelectorAll('*')) {
        if (this.marks.has(mark, element)) found.add(element);
      }
    }
    return found;
  }

  /** Where the part that is wanted is in the page, whatever moves it on the screen. */
  private layout(): number {
    let at = this.part;
    // A drawing has no such place, but what it is in does.
    while (at !== null && !(at instanceof HTMLElement)) at = parentOf(at);
    return at === null ? 0 : layoutTop(at);
  }

  private place(): Place | null {
    const { top, ...box } = this.box();
    if (this.part === null) {
      // As far as it can be seen: the end of a box may lie below the window's edge.
      const { scrollHeight, clientHeight, scrollTop } = this.scroller;
      const total = scrollHeight - clientHeight + (top - scrollTop) + box.boxHeight;
      return { ...box, top, total, cut: false };
    }
    const { boxLeft, boxTop, boxWidth, boxHeight } = box;
    const seen = this.part.isConnected ? boxOf(this.part, this.rests ? null : this.scroller) : null;
    if (seen === null) return null;
    cutTo(seen, 'left', 'right', boxLeft, boxLeft + boxWidth);
    if (this.rests) cutTo(seen, 'top', 'bottom', boxTop, boxTop + boxHeight);
    const width = seen.right - seen.left;
    const total = seen.bottom - seen.top;
    if (width < 1 || total < 1) return null;
    return {
      top: boxTop - seen.top,
      boxLeft: seen.left,
      boxTop,
      boxWidth: width,
      boxHeight,
      total,
      cut: seen.cut,
    };
  }

  /** The part of the window the page scrolls in, and what is at its top edge. */
  private box() {
    const { scrollTop } = this.scroller;
    const { left, contentWidth, contentHeight } = viewNow();
    if (!this.inner) {
      return {
        boxLeft: left,
        boxTop: 0,
        boxWidth: contentWidth,
        boxHeight: contentHeight,
        top: scrollTop,
      };
    }
    const { clientLeft, clientTop, clientWidth, clientHeight } = this.scroller;
    const edge = this.scroller.getBoundingClientRect();
    const x = edge.left + clientLeft;
    const y = edge.top + clientTop;
    const boxLeft = Math.max(0, x);
    const boxTop = Math.max(0, y);
    return {
      boxLeft,
      boxTop,
      boxWidth: Math.max(1, Math.min(contentWidth, x + clientWidth) - boxLeft),
      boxHeight: Math.max(1, Math.min(contentHeight, y + clientHeight) - boxTop),
      top: scrollTop + boxTop - y,
    };
  }

  /** Scrolls to the nearest place there is; false when it is there already, or less than `slack` off. */
  private go({ top, first }: StepOrder, slack: number): boolean {
    const now = this.place();
    if (now === null || this.rests) return false;
    const { scroller, part } = this;
    const { scrollTop, scrollLeft, scrollHeight, clientHeight } = scroller;
    // All of it is on the screen: it stays as the user saw it.
    const isSeen = now.top <= 0.5 && now.total <= now.top + now.boxHeight + 0.5;
    if (part !== null && first && isSeen) return false;
    const wanted = Math.min(Math.max(scrollTop + top - now.top, 0), scrollHeight - clientHeight);
    const left = part === null ? 0 : scrollLeft;
    if (Math.abs(wanted - scrollTop) <= slack && scrollLeft === left) return false;
    // `instant`: a page's own smooth scrolling would still be under way at the picture.
    scroller.scrollTo({ left, top: wanted, behavior: 'instant' });
    return true;
  }

  /** Near the end of this screen: where the next one has to go on. */
  private anchorsIn({ boxLeft, boxTop, boxWidth, boxHeight }: Place): Anchor[] {
    const found: Anchor[] = [];
    // What doesn't feel the pointer isn't found at a point either.
    this.marks.set('untouched', new Set());
    for (const across of [0.25, 0.5, 0.75]) {
      for (const up of [4, 40, 120, 240]) {
        if (up >= boxHeight) break;
        const anchor = anchorAt(boxLeft + boxWidth * across, boxTop + boxHeight - up);
        if (anchor === null) continue;
        found.push(anchor);
        break;
      }
    }
    this.marks.set('untouched', new Set([document.documentElement]));
    return found;
  }
}
