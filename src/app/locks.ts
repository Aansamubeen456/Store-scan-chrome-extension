// Browser locks held across awaits (docs/DESIGN.md §5.2, D36). `navigator.locks.request` holds a
// lock while its callback's promise is pending; these helpers turn that into a handle to release.
// Chrome releases every lock of a page the moment it closes or crashes, with no timer.
import { heavySlotName, jobLockNames, snapshotLockName, type JobRecord } from '../core/jobs/job';
import { HEAVY_JOBS_MAX } from '../shared/limits';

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

export async function heldLockNames(locks: LockManager = navigator.locks): Promise<Set<string>> {
  const snapshot = await locks.query();
  return new Set((snapshot.held ?? []).map((lock) => lock.name ?? '').filter(Boolean));
}

/** Releases in reverse order; settles once Chrome has freed every one. */
export function releaseAll(held: readonly HeldLock[]): Promise<void> {
  for (const lock of [...held].reverse()) lock.release();
  return Promise.all(held.map((lock) => lock.freed())).then(() => undefined);
}

/** Which lock kept a job from starting (§5.7: shown while it waits). */
export type BlockedBy = 'job' | 'store' | 'slots' | 'snapshot';

export type JobLocks = { kind: 'held'; locks: HeldLock[] } | { kind: 'blocked'; by: BlockedBy };

/**
 * A job's locks, each taken only if free, in the fixed order of §5.2: `job:<id>`, then for a
 * heavy job `heavy:<storeKey>` and a free `heavy-slot:<n>`, then `snapshot:<id>` (shared to read
 * it, exclusive to write it). If one is taken, everything taken so far is released, so two panels
 * can never block each other forever.
 */
export async function takeJobLocks(
  job: Pick<JobRecord, 'id' | 'type' | 'storeKey' | 'snapshotId'>,
  snapshotMode: LockMode | null,
  locks: LockManager = navigator.locks,
): Promise<JobLocks> {
  const held: HeldLock[] = [];
  const blocked = async (by: BlockedBy): Promise<JobLocks> => {
    await releaseAll(held);
    return { kind: 'blocked', by };
  };
  const names = jobLockNames(job);

  const own = await tryHold(names.job, 'exclusive', locks);
  if (own === null) return blocked('job');
  held.push(own);

  if (names.heavy !== null) {
    const store = await tryHold(names.heavy, 'exclusive', locks);
    if (store === null) return blocked('store');
    held.push(store);
    let slot: HeldLock | null = null;
    for (let n = 0; n < HEAVY_JOBS_MAX && slot === null; n += 1) {
      slot = await tryHold(heavySlotName(n), 'exclusive', locks);
    }
    if (slot === null) return blocked('slots');
    held.push(slot);
  }

  if (job.snapshotId !== undefined && snapshotMode !== null) {
    const snapshot = await tryHold(snapshotLockName(job.snapshotId), snapshotMode, locks);
    if (snapshot === null) return blocked('snapshot');
    held.push(snapshot);
  }
  return { kind: 'held', locks: held };
}
