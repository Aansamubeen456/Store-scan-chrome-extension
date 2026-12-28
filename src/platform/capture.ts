// Chrome's picture of a tab (SRS F12; docs/DESIGN.md §10.2; D52). Chrome takes whichever tab its window
// shows and can't be told which, so what is showing is checked just before and just after: a picture of
// another page, maybe a signed-in one, never gets past here.
import { activeTabId } from './tabs';

export type Capture =
  /** A PNG of the tab's whole window, as a `data:` address. */
  | { kind: 'taken'; picture: string }
  /** The window shows another tab, or nothing: minimised, or the tab is gone. */
  | { kind: 'not-shown' }
  /** The click's access is over, or Chrome says so for a moment (V133). */
  | { kind: 'refused' }
  /** More than two in a second. */
  | { kind: 'too-many' }
  /** Not allowed on this computer, by whoever manages its Chrome. */
  | { kind: 'forbidden' }
  | { kind: 'failed' };

/** The window that shows the tab now; null when none does. */
async function windowShowing(tabId: number): Promise<number | null> {
  try {
    const { windowId } = await chrome.tabs.get(tabId);
    const [{ state }, active] = await Promise.all([
      chrome.windows.get(windowId),
      activeTabId(windowId),
    ]);
    return active === tabId && state !== 'minimized' ? windowId : null;
  } catch {
    return null;
  }
}

/** Chrome's own words; there are no codes. */
function refusalOf(error: unknown): Capture {
  const words = error instanceof Error ? error.message : '';
  if (words.includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND')) return { kind: 'too-many' };
  if (words.includes('permission is required') || words.includes('Cannot access')) {
    return { kind: 'refused' };
  }
  if (words.includes('has been disabled')) return { kind: 'forbidden' };
  return { kind: 'failed' };
}

export async function captureTab(tabId: number): Promise<Capture> {
  const before = await windowShowing(tabId);
  if (before === null) return { kind: 'not-shown' };
  let taken: Capture;
  try {
    const picture = await chrome.tabs.captureVisibleTab(before, { format: 'png' });
    taken = picture.startsWith('data:image/png') ? { kind: 'taken', picture } : { kind: 'failed' };
  } catch (error) {
    taken = refusalOf(error);
  }
  return (await windowShowing(tabId)) === before ? taken : { kind: 'not-shown' };
}
