// The hand-off from the service worker to the side panel after a click (docs/DESIGN.md §4.2).

/** Which tab the user clicked, in which window, and when. */
export interface ConnectHandoff {
  tabId: number;
  windowId: number;
  at: number;
}

export interface ConnectMessage extends ConnectHandoff {
  type: 'connect';
}

/** `chrome.storage.session` key: one hand-off per window, since there is one panel per window. */
export function connectKey(windowId: number): string {
  return `connect:${windowId}`;
}

const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

/** Messages and stored values are checked before use, never trusted by shape (§4.3). */
export function isConnectHandoff(value: unknown): value is ConnectHandoff {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    isId(record.tabId) &&
    isId(record.windowId) &&
    typeof record.at === 'number' &&
    Number.isFinite(record.at)
  );
}

export function isConnectMessage(value: unknown): value is ConnectMessage {
  return isConnectHandoff(value) && (value as { type?: unknown }).type === 'connect';
}

/** The newer of two hand-offs: a message and the stored value can arrive in either order. */
export function newerHandoff(current: ConnectHandoff | null, next: ConnectHandoff): ConnectHandoff {
  return current !== null && current.at >= next.at ? current : next;
}
