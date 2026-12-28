// Scrolling through a page so that it loads the images it keeps for later (SRS F10 "Auto-scroll";
// docs/DESIGN.md §4.4, §9.7). It never clicks anything, stops at the user's first touch of wheel, key
// or mouse, waits while the tab isn't shown, and always puts the page back where it was.
import {
  SCROLL_END_STEP_MS,
  SCROLL_END_STEPS,
  SCROLL_SCREENS_MAX,
  SCROLL_STEP_MS,
  SCROLL_TIME_MS,
} from '../shared/limits';
import { anchorAt, layoutTop, movedBy } from './anchors';
import { openRoots } from './places';
import type { UndoList } from './undo';

/**
 * `bottom`: the page stopped growing. `input`: the user took over. `stopped`: the panel's own button.
 * `nothing`: the page is all on the screen.
 */
export type ScrollEnd = 'bottom' | 'time' | 'screens' | 'input' | 'stopped' | 'nothing';

export interface ScrollProgress {
  screens: number;
  /** The tab isn't shown, and a page that isn't shown loads nothing. */
  waiting: boolean;
}

export interface ScrollLimits {
  timeMs: number;
  screens: number;
  stepMs: number;
  endSteps: number;
  endStepMs: number;
}

const LIMITS: ScrollLimits = {
  timeMs: SCROLL_TIME_MS,
  screens: SCROLL_SCREENS_MAX,
  stepMs: SCROLL_STEP_MS,
  endSteps: SCROLL_END_STEPS,
  endStepMs: SCROLL_END_STEP_MS,
};

/** Less than this part of a screen to scroll isn't worth it. */
const WORTH = 0.1;
/** A box this large, as a part of the screen, is what the page is read in; a smaller one is a list. */
const MAIN = 0.4;

export const canScroll = ({ scrollHeight, clientHeight }: Element): boolean =>
  clientHeight > 0 && scrollHeight - clientHeight > clientHeight * WORTH;

/**
 * Remembers what the user is looking at; the function returned goes back there. Not to the same
 * number: images that loaded meanwhile may have moved it.
 */
export function keepPlace(scroller: Element): () => void {
  const { scrollLeft: left, scrollTop: from } = scroller;
  const { left: x, width } = scroller.getBoundingClientRect();
  const middle = Math.min(innerWidth, Math.max(0, x) + width / 2);
  const anchors = [0.1, 0.3, 0.5].flatMap((down) => anchorAt(middle, innerHeight * down) ?? []);
  // A box takes what is in it along when it is pushed itself.
  const own = (): number => (scroller instanceof HTMLElement ? layoutTop(scroller) : 0);
  const was = own();
  return () => {
    // At the very top there is nothing above that could have pushed it.
    const top = from === 0 ? 0 : from + movedBy(anchors) - (own() - was);
    // `instant`: a page's own smooth scrolling would take its time.
    scroller.scrollTo({ left, top, behavior: 'instant' });
  };
}

/** Calls `act` once the user themself uses the page: wheel, press, touch or key. */
export function onUserInput(
  signal: AbortSignal,
  act: () => void,
  isUser: (event: Event) => boolean = ({ isTrusted }) => isTrusted,
): void {
  for (const type of ['wheel', 'pointerdown', 'mousedown', 'touchstart', 'keydown']) {
    window.addEventListener(type, (event) => void (isUser(event) && act()), {
      capture: true,
      passive: true,
      signal,
    });
  }
}

/** What scrolls: the page itself, or the large box some pages keep everything in (F10, F12). */
export function scrollerOf(): Element | null {
  const page = document.scrollingElement ?? document.documentElement;
  if (canScroll(page)) return page;
  let best: Element | null = null;
  let area = innerWidth * innerHeight * MAIN;
  for (const root of openRoots()) {
    for (const element of root.querySelectorAll('*')) {
      const size = element.clientWidth * element.clientHeight;
      if (size <= area || !canScroll(element)) continue;
      if (!['auto', 'scroll'].includes(getComputedStyle(element).overflowY)) continue;
      best = element;
      area = size;
    }
  }
  return best;
}

/** Ends early when `signal` does. */
export const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const end = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener('abort', end);
  });

/** Until the page's tab is shown. */
export const shown = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const end = (): void => {
      document.removeEventListener('visibilitychange', look);
      signal.removeEventListener('abort', end);
      resolve();
    };
    const look = (): void => {
      if (!document.hidden) end();
    };
    document.addEventListener('visibilitychange', look);
    signal.addEventListener('abort', end);
  });

export interface ScrollOrder {
  say(progress: ScrollProgress): void;
  /** Ends it all: nothing more is wanted. */
  stop: AbortSignal;
  /** Ends the scrolling only: what has loaded so far is enough. */
  enough: AbortSignal;
  undo: UndoList;
  limits?: Partial<ScrollLimits>;
  /** For tests: whose doing an event is. */
  isUser?: (event: Event) => boolean;
}

export async function scrollPage({
  say,
  stop,
  enough,
  undo,
  limits,
  isUser,
}: ScrollOrder): Promise<{ ended: ScrollEnd; screens: number }> {
  const { timeMs, screens: most, stepMs, endSteps, endStepMs } = { ...LIMITS, ...limits };
  const scroller = scrollerOf();
  if (scroller === null) return { ended: 'nothing', screens: 0 };
  const { scrollLeft: left } = scroller;
  // `instant`: a page's own smooth scrolling would still be under way at the next step.
  const go = (top: number): void => scroller.scrollTo({ left, top, behavior: 'instant' });
  const putBack = undo.add(keepPlace(scroller));
  const user = new AbortController();
  const listening = new AbortController();
  onUserInput(listening.signal, () => user.abort(), isUser);
  const over = AbortSignal.any([stop, enough, user.signal]);
  let screens = 0;
  let still = 0;
  let spent = 0;
  try {
    for (;;) {
      if (over.aborted) return { ended: user.signal.aborted ? 'input' : 'stopped', screens };
      if (document.hidden) {
        say({ screens, waiting: true });
        await shown(over);
        say({ screens, waiting: false });
        continue;
      }
      if (screens >= most) return { ended: 'screens', screens };
      if (spent >= timeMs) return { ended: 'time', screens };
      const began = performance.now();
      const { scrollTop: was, scrollHeight: height, clientHeight: view } = scroller;
      go(was + view);
      if (scroller.scrollTop > was) {
        screens += 1;
        still = 0;
        say({ screens, waiting: false });
        await pause(stepMs, over);
      } else {
        still += 1;
        // Some pages look for more only when they are scrolled, not when they are at their end.
        go(was - view / 2);
        await pause(50, over);
        if (!over.aborted) go(scroller.scrollHeight);
        await pause(endStepMs, over);
        if (scroller.scrollHeight > height + 1) still = 0;
        else if (still >= endSteps) return { ended: 'bottom', screens };
        say({ screens, waiting: false });
      }
      spent += performance.now() - began;
    }
  } finally {
    listening.abort();
    putBack();
  }
}
