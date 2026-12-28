// The locks of jobs and of saved loads (docs/DESIGN.md §5.2, D36), taken with the handles of
// `shared/locks.ts`.
import { heavySlotName, jobLockNames, snapshotLockName, type JobRecord } from '../core/jobs/job';
import { HEAVY_JOBS_MAX } from '../shared/limits';
import { tryHold, type HeldLock } from '../shared/locks';

export { hold, tryHold, type HeldLock } from '../shared/locks';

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
