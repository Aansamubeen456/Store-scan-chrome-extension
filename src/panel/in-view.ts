/** How long a page that has just opened may go on filling up. */
const SETTLING_MS = 2_000;
const USER_ACTS = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;

/**
 * Brings the element into view, and again each time the page changes its height while it is still
 * loading: a page that is short at first can't scroll far enough. The user's first act ends it.
 */
export function bringIntoView(element: HTMLElement): void {
  const over = new AbortController();
  const resized = new ResizeObserver(() => element.scrollIntoView({ block: 'center' }));
  over.signal.addEventListener('abort', () => resized.disconnect());
  const stop = (): void => over.abort();
  for (const act of USER_ACTS) {
    window.addEventListener(act, stop, { signal: over.signal, passive: true });
  }
  setTimeout(stop, SETTLING_MS);
  element.scrollIntoView({ block: 'center' });
  resized.observe(document.body);
}
