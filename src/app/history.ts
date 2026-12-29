// Deleting history and the start-up clean-up of saved data (docs/DESIGN.md §4.6 step 4, §7.2,
// §7.4; SRS F13; D44, D46, V179). Each snapshot is deleted under its exclusive `snapshot:<id>`
// lock, so a delete waits for an export reading it or a scan writing it, in any window.
import {
  FINAL_STATES,
  finishedJobExpired,
  snapshotLockName,
  type JobRecord,
} from '../core/jobs/job';
import { forgetStoresInLog } from '../db/diagnostics';
import {
  allSnapshotKeys,
  allStoreKeys,
  deleteSnapshotRows,
  deleteStores,
  expiredSnapshots,
  snapshotsBeingDeleted,
  type SnapshotKey,
} from '../db/history';
import { allJobs, deleteJob, jobsOfStore, moveJob } from '../db/jobs';
import type { StoreScanDb } from '../db/open';
import { isQuotaError } from '../shared/quota';
import { heldLockNames, hold, tryHold } from './locks';

export interface DeleteProgress {
  /** A running export or scan holds this snapshot: the delete waits for it (D46). */
  waiting: boolean;
  done: number;
  total: number;
}

type OnProgress = (progress: DeleteProgress) => void;

/**
 * "Delete all history" (F13): every saved store and everything saved for it — what existed when
 * the user confirmed. Its paused and queued jobs are cancelled first, and every job that is over goes
 * with it (R421); a running one finishes, because the delete waits for its lock.
 */
export async function deleteAllHistory(
  db: StoreScanDb,
  now: () => number,
  onProgress: OnProgress = () => undefined,
  locks: LockManager = navigator.locks,
): Promise<void> {
  const snapshots = await allSnapshotKeys(db);
  const storeKeys = await allStoreKeys(db);
  const gone = new Set([...storeKeys, ...snapshots.map(({ storeKey }) => storeKey)]);
  await deleteOf(db, gone, snapshots, now, onProgress, locks);
  await forgetStoresInLog(db, null);
}

/** One store with all that is kept of it (F13), in the same way. */
export async function deleteStoreHistory(
  db: StoreScanDb,
  storeKey: string,
  now: () => number,
  onProgress: OnProgress = () => undefined,
  locks: LockManager = navigator.locks,
): Promise<void> {
  const snapshots = (await allSnapshotKeys(db)).filter((one) => one.storeKey === storeKey);
  await deleteOf(db, new Set([storeKey]), snapshots, now, onProgress, locks);
  await forgetStoresInLog(db, new Set([storeKey]));
}

async function deleteOf(
  db: StoreScanDb,
  storeKeys: ReadonlySet<string>,
  snapshots: readonly SnapshotKey[],
  now: () => number,
  onProgress: OnProgress,
  locks: LockManager,
): Promise<void> {
  const asked = now();
  // First, so that no window starts one of them while the delete is under way.
  for (const storeKey of storeKeys)
    await cancelWaitingJobsOf(db, storeKey, asked, now(), locks, 'leave');
  await deleteSnapshots(db, snapshots, onProgress, locks);
  await deleteStores(db, [...storeKeys]);
  for (const storeKey of storeKeys) await forgetJobsOf(db, storeKey, asked, now(), locks);
}

/**
 * Some of a store's loads (F13). The store stays, and so do its jobs that are over: only those still
 * waiting to read or write this data are cancelled ("its data was deleted").
 */
export async function deleteLoads(
  db: StoreScanDb,
  loads: readonly SnapshotKey[],
  now: () => number,
  onProgress: OnProgress = () => undefined,
  locks: LockManager = navigator.locks,
): Promise<void> {
  await deleteSnapshots(db, loads, onProgress, locks);
  const deleted = new Set(loads.map(({ id }) => id));
  for (const job of await allJobs(db)) {
    // Left waiting, it says that its data was deleted when the user resumes it.
    if (job.snapshotId !== undefined && deleted.has(job.snapshotId))
      await cancelIfWaiting(db, job, now(), locks, 'leave');
  }
}

/** Deletes left behind, and what an import that ended early had written (§7.5), without waiting for a clean-up. */
export async function finishDeletes(
  db: StoreScanDb,
  locks: LockManager = navigator.locks,
): Promise<void> {
  await deleteSnapshots(db, await snapshotsBeingDeleted(db), () => undefined, locks);
}

async function deleteSnapshots(
  db: StoreScanDb,
  snapshots: readonly SnapshotKey[],
  onProgress: OnProgress,
  locks: LockManager,
): Promise<void> {
  const total = snapshots.length;
  let done = 0;
  for (const snapshot of snapshots) {
    await deleteUnderLock(db, snapshot, locks, (waiting) => onProgress({ waiting, done, total }));
    done += 1;
    onProgress({ waiting: false, done, total });
  }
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

/**
 * What becomes of a job when the disk has no room to say that it was cancelled (§7.2): a delete never
 * stops at that. Nor could a window start the job then, which has to be saved too.
 */
type NoRoom = 'leave' | 'delete';

async function cancelIfWaiting(
  db: StoreScanDb,
  job: JobRecord,
  now: number,
  locks: LockManager,
  noRoom: NoRoom,
): Promise<void> {
  if (FINAL_STATES.has(job.state)) return;
  // Called running, and nobody runs it: its panel closed, or the disk had no room to say that it
  // paused (§7.4).
  const own = job.state === 'running' ? await tryHold(`job:${job.id}`, 'exclusive', locks) : null;
  if (job.state === 'running' && own === null) return;
  try {
    await moveJob(db, job.id, 'cancelled', 'data-deleted', now, { onlyFrom: job.state });
  } catch (error) {
    if (!isQuotaError(error)) throw error;
    if (noRoom === 'delete') await deleteJob(db, job.id, { onlyFrom: job.state });
  } finally {
    own?.release();
  }
}

async function cancelWaitingJobsOf(
  db: StoreScanDb,
  storeKey: string,
  asked: number,
  now: number,
  locks: LockManager,
  noRoom: NoRoom,
): Promise<void> {
  for (const job of await jobsOfStore(db, storeKey)) {
    if (job.createdAt <= asked) await cancelIfWaiting(db, job, now, locks, noRoom);
  }
}

/**
 * The records of a deleted store's jobs, from before the user asked: they name its products and its
 * files. One that paused while the delete waited for it is cancelled here.
 */
async function forgetJobsOf(
  db: StoreScanDb,
  storeKey: string,
  asked: number,
  now: number,
  locks: LockManager,
): Promise<void> {
  await cancelWaitingJobsOf(db, storeKey, asked, now, locks, 'delete');
  for (const { id, state, createdAt } of await jobsOfStore(db, storeKey)) {
    if (createdAt <= asked && FINAL_STATES.has(state)) await deleteJob(db, id);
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
