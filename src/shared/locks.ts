// Browser locks held across awaits (docs/DESIGN.md §5.2, D36), for the panel and its workers.
// `navigator.locks.request` holds a lock while its callback's promise is pending; these helpers turn
// that into a handle to release. Chrome releases every lock of a page or a worker the moment it
// closes, is ended or crashes, with no timer.

export interface HeldLock {
  readonly name: string;
  /** Lets the lock go. Chrome frees it a moment later, not at once: see `freed`. */
  release(): void;
  /**
   * Settles once Chrome has freed the lock (the request's own promise). Another window told
   * before then could find the lock still taken and miss its turn (§5.7).
   */
  freed(): Promise<void>;
}

/** Asks for a lock; `onGrant` gets a handle, or null if `ifAvailable` found the lock taken. */
function ask(
  name: string,
  options: LockOptions,
  locks: LockManager,
  onGrant: (held: HeldLock | null) => void,
): Promise<void> {
  // Chrome calls back only after `request` has returned, so `settled` is set by then.
  let settled: Promise<void> = Promise.resolve();
  const asked = locks.request(name, options, (lock) => {
    if (lock === null) {
      onGrant(null);
      return undefined;
    }
    let release = (): void => undefined;
    const holding = new Promise<void>((resolve) => {
      release = resolve;
    });
    onGrant({ name, release: () => release(), freed: () => settled });
    return holding;
  });
  settled = asked.then(
    () => undefined,
    () => undefined,
  );
  return asked.then(() => undefined);
}

/** The lock now, or null if someone holds it (or, for a shared request, holds it exclusively). */
export function tryHold(
  name: string,
  mode: LockMode = 'exclusive',
  locks: LockManager = navigator.locks,
): Promise<HeldLock | null> {
  return new Promise((resolve, reject) => {
    ask(name, { mode, ifAvailable: true }, locks, resolve).catch(reject);
  });
}

/** The lock, waiting in Chrome's queue for it. Rejects with `AbortError` if `signal` aborts first. */
export function hold(
  name: string,
  mode: LockMode = 'exclusive',
  signal?: AbortSignal,
  locks: LockManager = navigator.locks,
): Promise<HeldLock> {
  return new Promise((resolve, reject) => {
    const options: LockOptions = signal === undefined ? { mode } : { mode, signal };
    ask(name, options, locks, (held) => {
      if (held !== null) resolve(held);
    }).catch(reject);
  });
}
