// The page's window as it is now, for a screenshot (SRS F12; docs/DESIGN.md §10.2): how large it is
// laid out, what of that isn't scrollbar, and whether it is shown at all.

export interface ViewNow {
  url: string;
  title: string;
  /** Another tab, or a minimised window: there is nothing to take a picture of. */
  hidden: boolean;
  width: number;
  height: number;
  left: number;
  contentWidth: number;
  contentHeight: number;
  pinch: number;
  ratio: number;
}

/** A page element named "title" would stand in for it. */
export function titleNow(): string {
  const { title } = document;
  return typeof title === 'string' ? title.slice(0, 500) : '';
}

/** Two redraws from now what was changed last is on the screen. A hidden page draws nothing. */
export const drawn = (): Promise<void> =>
  new Promise((resolve) => {
    if (document.hidden) return resolve();
    const end = (): void => {
      document.removeEventListener('visibilitychange', end);
      resolve();
    };
    document.addEventListener('visibilitychange', end);
    requestAnimationFrame(() => requestAnimationFrame(end));
  });

export function viewNow(): ViewNow {
  const root = document.documentElement;
  // Without a doctype the window's size is the body's to say (CSSOM View).
  const inner = document.compatMode === 'BackCompat' ? (document.body ?? root) : root;
  const contentWidth = Math.min(innerWidth, inner.clientWidth || innerWidth);
  const contentHeight = Math.min(innerHeight, inner.clientHeight || innerHeight);
  // Chrome puts the scrollbar on the right, also where the text runs from there. A page may ask for
  // the same room on its left.
  const bothSides = getComputedStyle(root).scrollbarGutter.includes('both-edges');
  return {
    url: location.href,
    title: titleNow(),
    hidden: document.hidden,
    width: innerWidth,
    height: innerHeight,
    left: bothSides ? (innerWidth - contentWidth) / 2 : 0,
    contentWidth,
    contentHeight,
    pinch: visualViewport?.scale ?? 1,
    ratio: devicePixelRatio,
  };
}
