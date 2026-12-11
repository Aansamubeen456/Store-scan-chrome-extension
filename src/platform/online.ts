// Whether Chrome thinks the computer is online (docs/DESIGN.md §5.4 "Offline"): a failed request
// doesn't use up its retries while offline, and a check waits for the `online` event.

export function isOnline(): boolean {
  return navigator.onLine;
}

/** Calls `onOnline` once, the next time Chrome reports the connection back. Returns a stop. */
export function whenOnline(onOnline: () => void): () => void {
  addEventListener('online', onOnline, { once: true });
  return () => removeEventListener('online', onOnline);
}
