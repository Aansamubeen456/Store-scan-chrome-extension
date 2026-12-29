// Jobs and their items in IndexedDB (docs/DESIGN.md §5.1, §5.3, §7.2). A state change re-reads
// the job inside its transaction, so a move §5.6 doesn't allow (the job moved meanwhile, in
// another window) changes nothing. Transactions wait on nothing but the database (§7.2, V40).
import {
  FINAL_STATES,
  moved,
  settleWaiting,
  type JobCursor,
  type JobProgress,
  type JobReason,
  type JobRecord,
  type JobState,
  type ErrorSummary,
} from '../core/jobs/job';
import type { StoreScanDb } from './open';
import type { StoreName } from './schema';

const itemsOf = (jobId: string): IDBKeyRange => IDBKeyRange.bound([jobId], [jobId, []]);

type MoveTx = ReturnType<typeof moveTx>;
const moveTx = (db: StoreScanDb) => db.transaction(['jobs', 'snapshots'], 'readwrite');

/**
 * A job that ends while its snapshot still says "in progress" — cancelled, not resumed in time,
 * stopped by an error — leaves that snapshot incomplete, in the same transaction (§5.6: partial
 * data stays, marked incomplete). A run that finishes marks its snapshot itself.
 */
async function endSnapshot(tx: MoveTx, job: JobRecord, now: number): Promise<void> {
  if (!FINAL_STATES.has(job.state) || job.snapshotId === undefined) return;
  const snapshots = tx.objectStore('snapshots');
  const row = await snapshots.get(job.snapshotId);
  if (row !== undefined && row.kind !== 'profile' && row.status === 'in-progress') {
    await snapshots.put({ ...row, status: 'incomplete', finishedAt: now });
  }
}

/**
 * Adds a job, with the items it starts with (an enrichment's chosen products, §7.2) in the same
 * transaction: a job is never seen without them.
 */
export async function addJob(
  db: StoreScanDb,
  job: JobRecord,
  items: readonly Record<string, unknown>[] = [],
): Promise<void> {
  if (items.length === 0) {
    await db.add('jobs', job);
    return;
  }
  const tx = db.transaction(['jobs', 'jobItems'], 'readwrite');
  const rows = tx.objectStore('jobItems');
  await Promise.all([
    tx.objectStore('jobs').add(job),
    ...items.map((item, seq) => rows.put({ ...item, jobId: job.id, seq })),
  ]);
  await tx.done;
}

export async function getJob(db: StoreScanDb, id: string): Promise<JobRecord | null> {
  return (await db.get('jobs', id)) ?? null;
}

export async function jobsInState(db: StoreScanDb, state: JobState): Promise<JobRecord[]> {
  return await db.getAllFromIndex('jobs', 'state', state);
}

export async function jobsOfStore(db: StoreScanDb, storeKey: string): Promise<JobRecord[]> {
  return await db.getAllFromIndex('jobs', 'storeKey', storeKey);
}

export async function allJobs(db: StoreScanDb): Promise<JobRecord[]> {
  return await db.getAll('jobs');
}

/**
 * Moves a job (§5.6). Returns the job as saved, or null if it is gone or the move isn't allowed
 * from the state it is in now. `touch`: a person did this (Pause, Resume, Cancel). `onlyRun`: only
 * the run that began then, not one resumed since: a job's `lastUsedAt` changes with every start.
 */
export async function moveJob(
  db: StoreScanDb,
  id: string,
  to: JobState,
  reason: JobReason | undefined,
  now: number,
  options: { touch?: boolean; onlyFrom?: JobState; onlyRun?: number } = {},
): Promise<JobRecord | null> {
  const tx = moveTx(db);
  const jobs = tx.objectStore('jobs');
  const current = await jobs.get(id);
  let next: JobRecord | null = null;
  if (
    current !== undefined &&
    (options.onlyFrom === undefined || current.state === options.onlyFrom) &&
    (options.onlyRun === undefined || current.lastUsedAt === options.onlyRun)
  ) {
    next = moved(current, to, reason, now);
    if (next !== null) {
      if (options.touch === true) next.lastUsedAt = now;
      await jobs.put(next);
      await endSnapshot(tx, next, now);
    }
  }
  await tx.done;
  return next;
}

/**
 * A paused job past its resume window, or with a cursor from an older Store Scan, ends with gaps
 * when it is read (§5.6, R220). Returns the jobs that changed.
 */
export async function settleWaitingJobs(db: StoreScanDb, now: number): Promise<JobRecord[]> {
  const tx = moveTx(db);
  const jobs = tx.objectStore('jobs');
  const changed: JobRecord[] = [];
  for (const job of await jobs.index('state').getAll('paused')) {
    const next = settleWaiting(job, now);
    if (next !== null) {
      await jobs.put(next);
      await endSnapshot(tx, next, now);
      changed.push(next);
    }
  }
  await tx.done;
  return changed;
}

export interface CheckpointUpdate {
  cursor: JobCursor;
  progress: JobProgress;
  errorSummary?: ErrorSummary;
}

export class JobNotRunning extends Error {
  override name = 'JobNotRunning';
}

/**
 * A checkpoint (§5.3): the job's data and its cursor in one transaction, so a crash never leaves
 * the cursor ahead of the data. `write` only issues database requests on the transaction it is
 * given. If the job is no longer running (paused, cancelled, in another window), the whole
 * transaction is rolled back and `JobNotRunning` is thrown: nothing is written.
 */
export async function checkpoint<S extends StoreName>(
  db: StoreScanDb,
  jobId: string,
  stores: readonly S[],
  write: (tx: ReturnType<typeof checkpointTx<S>>) => Promise<unknown> | void,
  update: CheckpointUpdate,
  now: number,
): Promise<JobRecord> {
  const tx = checkpointTx(db, stores);
  // When `write` gives up (its snapshot is gone, the disk is full) its own error is the one to
  // report; the rolled back transaction's promise must not become an unhandled one beside it.
  tx.done.catch(() => undefined);
  const jobs = tx.objectStore('jobs');
  const job = await jobs.get(jobId);
  if (job === undefined || job.state !== 'running') {
    tx.abort();
    throw new JobNotRunning(jobId);
  }
  await write(tx);
  const next: JobRecord = {
    ...job,
    cursor: update.cursor,
    progress: update.progress,
    errorSummary: update.errorSummary ?? job.errorSummary,
    checkpointAt: now,
  };
  await jobs.put(next);
  await tx.done;
  return next;
}

function checkpointTx<S extends StoreName>(db: StoreScanDb, stores: readonly S[]) {
  return db.transaction(['jobs', ...stores] as ('jobs' | S)[], 'readwrite');
}

/** Deletes a job and every one of its items; with `onlyFrom`, unless it moved meanwhile. */
export async function deleteJob(
  db: StoreScanDb,
  id: string,
  { onlyFrom }: { onlyFrom?: JobState } = {},
): Promise<void> {
  const tx = db.transaction(['jobs', 'jobItems'], 'readwrite');
  const jobs = tx.objectStore('jobs');
  if (onlyFrom === undefined || (await jobs.get(id))?.state === onlyFrom) {
    await tx.objectStore('jobItems').delete(itemsOf(id));
    await jobs.delete(id);
  }
  await tx.done;
}

export async function countJobItems(db: StoreScanDb, jobId: string): Promise<number> {
  return db.count('jobItems', itemsOf(jobId));
}
