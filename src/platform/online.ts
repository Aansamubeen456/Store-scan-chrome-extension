// Whether Chrome thinks the computer is online (docs/DESIGN.md §5.4 "Offline"): a failed request
// doesn't use up its retries while offline, and a check waits for the `online` event.

export function isOnline(): boolean {
  return navigator.onLine;
}

/** Chrome's own rough idea of the download speed, in megabits a second; undefined without one. */
export function connectionMbps(): number | undefined {
  const { connection } = navigator as Navigator & { connection?: { downlink?: number } };
  return connection?.downlink;
}

/** Calls `onOnline` once, the next time Chrome reports the connection back. Returns a stop. */
export function whenOnline(onOnline: () => void): () => void {
  addEventListener('online', onOnline, { once: true });
  return () => removeEventListener('online', onOnline);
}
