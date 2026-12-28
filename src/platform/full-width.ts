// What Chrome does for "Capture at full width" (SRS F12; docs/DESIGN.md §10.5, D65), apart from the
// offscreen document: closing the panel, the order for it, the icon, and what is left for the next panel.
import {
  FULL_WIDTH_KEY,
  isFullWidthRecord,
  readFullWidthMessage,
  type FullWidthAnswer,
  type FullWidthMessage,
  type FullWidthOrder,
  type FullWidthRecord,
} from '../shared/full-width';
import { PROTOCOL_VERSION } from '../shared/protocol';

/** Chrome says that it is closed before the page has the room: see `app/full-width.ts`. */
export async function closePanel(windowId: number): Promise<void> {
  await chrome.sidePanel.close({ windowId }).catch(() => undefined);
}

/** Asked by the panel. It may be closed before there is an answer. */
export async function orderFullWidth(order: FullWidthOrder): Promise<FullWidthAnswer | 'failed'> {
  const message: FullWidthMessage = { v: PROTOCOL_VERSION, type: 'full-width', ...order };
  try {
    const answer: unknown = await chrome.runtime.sendMessage(message);
    return answer === 'begun' || answer === 'busy' ? answer : 'failed';
  } catch {
    return 'failed';
  }
}

export async function stopFullWidth(): Promise<void> {
  const message: FullWidthMessage = { v: PROTOCOL_VERSION, type: 'full-width-stop' };
  await chrome.runtime.sendMessage(message).catch(() => undefined);
}

/** In the service worker, before anything is awaited: Chrome starts it for a message like these. */
export function followFullWidthOrders(on: {
  /** False while another one is under way. */
  begin(order: FullWidthOrder): boolean;
  stop(): void;
}): void {
  chrome.runtime.onMessage.addListener((value: unknown, sender, answer: (now: unknown) => void) => {
    // Our own pages only: what runs in a store's page has that page's address (§11.8, D54).
    const own = sender.url?.startsWith(chrome.runtime.getURL('')) === true;
    if (sender.id !== chrome.runtime.id || !own) return;
    const message = readFullWidthMessage(value);
    if (message === null) return;
    if (message.type === 'full-width-stop') {
      on.stop();
      answer(true);
      return;
    }
    const now: FullWidthAnswer = on.begin(message) ? 'begun' : 'busy';
    answer(now);
  });
}

/** Dark, with white on it: readable on a light and on a dark toolbar. */
const BADGE = { back: '#1f2328', text: '#ffffff' };

/** On the icon, in every window. `text`: a badge has room for four letters. */
export async function showOnIcon(text: string, title: string): Promise<void> {
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({ color: BADGE.back }),
    chrome.action.setBadgeTextColor({ color: BADGE.text }),
    chrome.action.setBadgeText({ text }),
    chrome.action.setTitle({ title }),
  ]).catch(() => undefined);
}

export async function writeFullWidthRecord(record: FullWidthRecord): Promise<void> {
  await chrome.storage.session.set({ [FULL_WIDTH_KEY]: record });
}

export async function readFullWidthRecord(): Promise<FullWidthRecord | null> {
  const value: unknown = (await chrome.storage.session.get(FULL_WIDTH_KEY))[FULL_WIDTH_KEY];
  return isFullWidthRecord(value) ? value : null;
}

export async function dropFullWidthRecord(): Promise<void> {
  await chrome.storage.session.remove(FULL_WIDTH_KEY);
}

/** Calls `onRecord` with what there is, and with each change of it. */
export function followFullWidthRecord(onRecord: (record: FullWidthRecord) => void): () => void {
  let changed = false;
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    const change = area === 'session' ? changes[FULL_WIDTH_KEY] : undefined;
    if (change === undefined) return;
    changed = true;
    if (isFullWidthRecord(change.newValue)) onRecord(change.newValue);
  };
  chrome.storage.onChanged.addListener(listener);
  void readFullWidthRecord()
    .then((record) => {
      // What came meanwhile is newer.
      if (!changed && record !== null) onRecord(record);
    })
    .catch(() => undefined);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Chrome ends a service worker that calls none of its functions for 30 seconds. */
const AWAKE_MS = 20_000;

/** Keeps it running while a page isn't shown, or a file is asked a place for. Returns what ends it. */
export function keepAwake(): () => void {
  const timer = setInterval(() => void chrome.runtime.getPlatformInfo(), AWAKE_MS);
  return () => clearInterval(timer);
}
