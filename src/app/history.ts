// Deleting history and the start-up clean-up of saved data (docs/DESIGN.md §4.6 step 4, §7.2,
// §7.4; SRS F13; D44, D46, V179). Each snapshot is deleted under its exclusive `snapshot:<id>`
// lock, so a delete waits for an export reading it or a scan writing it, in any window.
import { finishedJobExpired, snapshotLockName } from '../core/jobs/job';
import {
  allSnapshotKeys,
  allStoreKeys,
  deleteSnapshotRows,
  deleteStores,
  expiredSnapshots,
  snapshotsBeingDeleted,
  type SnapshotKey,
} from '../db/history';
import { allJobs, deleteJob, moveJob } from '../db/jobs';
import type { StoreScanDb } from '../db/open';
import { heldLockNames, hold, tryHold } from './locks';

export interface DeleteProgress {
  /** A running export or scan holds this snapshot: the delete waits for it (D46). */
  waiting: boolean;
  done: number;
  total: number;
}

/**
 * "Delete all history" (F13): every saved store and everything saved for it — what existed when
 * the user confirmed. Paused or queued jobs that wrote those snapshots are cancelled ("its data
 * was deleted"); a running one finishes first, because the delete waits for its lock.
 */
export async function deleteAllHistory(
  db: StoreScanDb,
  now: () => number,
  onProgress: (progress: DeleteProgress) => void = () => undefined,
  locks: LockManager = navigator.locks,
): Promise<void> {
  const snapshots = await allSnapshotKeys(db);
  const storeKeys = await allStoreKeys(db);
  let done = 0;
  for (const snapshot of snapshots) {
    await deleteUnderLock(db, snapshot, locks, (waiting) =>
      onProgress({ waiting, done, total: snapshots.length }),
    );
    done += 1;
    onProgress({ waiting: false, done, total: snapshots.length });
  }
  await deleteStores(db, storeKeys);
  await cancelJobsOf(db, new Set(snapshots.map((snapshot) => snapshot.id)), now());
}

async function deleteUnderLock(
  db: StoreScanDb,
  snapshot: SnapshotKey,
  locks: LockManager,
  onWaiting: (waiting: boolean) => void,
): Promise<void> {
  const name = snapshotLockName(snapshot.id);
  let lock = await tryHold(name, 'exclusive', locks);
  if (lock === null) {
    onWaiting(true);
    lock = await hold(name, 'exclusive', undefined, locks);
    onWaiting(false);
  }
  try {
    await deleteSnapshotRows(db, snapshot.id);
  } finally {
    lock.release();
  }
}

async function cancelJobsOf(db: StoreScanDb, deleted: Set<string>, now: number): Promise<void> {
  for (const job of await allJobs(db)) {
    if (job.snapshotId === undefined || !deleted.has(job.snapshotId)) continue;
    if (job.state === 'paused' || job.state === 'queued') {
      await moveJob(db, job.id, 'cancelled', 'data-deleted', now, { onlyFrom: job.state });
    }
  }
}

/**
 * Clean-up's work on saved data (§7.4), run under the `cleanup` lock: deletes left unfinished,
 * data kept while history was off and now past `deleteAfter`, and finished jobs past their
 * window. A store with a heavy job running is skipped, and so is any snapshot whose lock is
 * taken: the next clean-up gets to them.
 */
export async function cleanUpSavedData(
  db: StoreScanDb,
  now: number,
  locks: LockManager = navigator.locks,
): Promise<void> {
  const held = await heldLockNames(locks);
  const busy = (storeKey: string): boolean => held.has(`heavy:${storeKey}`);
  const targets = new Map<string, SnapshotKey>();
  for (const snapshot of await snapshotsBeingDeleted(db)) targets.set(snapshot.id, snapshot);
  for (const snapshot of await expiredSnapshots(db, now)) targets.set(snapshot.id, snapshot);

  for (const snapshot of targets.values()) {
    if (busy(snapshot.storeKey)) continue;
    const lock = await tryHold(snapshotLockName(snapshot.id), 'exclusive', locks);
    if (lock === null) continue;
    try {
      await deleteSnapshotRows(db, snapshot.id);
    } finally {
      lock.release();
    }
  }

  for (const job of await allJobs(db)) {
    if (finishedJobExpired(job, now)) await deleteJob(db, job.id);
  }
}
