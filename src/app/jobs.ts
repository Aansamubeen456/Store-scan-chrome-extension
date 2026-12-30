// The job engine (docs/DESIGN.md §5; D34, D36, D37; SRS P2, P7). Jobs run only in the panel:
// each holds its browser locks while it runs, saves at checkpoints, and is paused when its panel
// closes (found at the next start-up, `pauseOrphanedJobs`). Each job type brings its own `run`.
import {
  JOB_KINDS,
  moved,
  newJob,
  resumeCheck,
  type JobCursor,
  type JobProgress,
  type JobReason,
  type JobRecord,
  type JobType,
  type ErrorSummary,
} from '../core/jobs/job';
import type { Settings } from '../core/settings/schema';
import {
  addJob,
  checkpoint as saveCheckpoint,
  getJob,
  JobNotRunning,
  jobsInState,
  jobsOfStore,
  moveJob,
  settleWaitingJobs,
} from '../db/jobs';
import { noteUse } from '../db/history';
import type { StoreScanDb } from '../db/open';
import type { StoreName } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { errorName } from '../shared/diagnostics';
import { SAVE_END_AGAIN_MS } from '../shared/limits';
import { isQuotaError } from '../shared/quota';
import { JobWaits, type JobWait, type OnWait } from './job-waits';
import { releaseAll, takeJobLocks, tryHold, type BlockedBy, type HeldLock } from './locks';

/** The channel every panel hears "jobs changed" on (§5.7). */
export const JOBS_CHANNEL = 'storescan:jobs';

export interface JobContext {
  /** The job as it was when this run started: its cursor says where to carry on from. */
  readonly job: JobRecord;
  /** Aborted when the job is paused or cancelled, here or in another window. */
  readonly signal: AbortSignal;
  /**
   * Saves data and the cursor in one transaction (§5.3). Throws `JobNotRunning` if the job was
   * paused or cancelled meanwhile; nothing is written then.
   */
  checkpoint<S extends StoreName>(
    stores: readonly S[],
    write: Parameters<typeof saveCheckpoint<S>>[3],
    update: { cursor: JobCursor; progress: JobProgress; errorSummary?: ErrorSummary },
  ): Promise<void>;
  /** Pauses the job itself, e.g. on a long wait from the store or when offline (§5.6). */
  pause(reason: JobReason): Promise<void>;
  /** Sends one of the job's requests, so that its row can say what it waits for (B7, §5.4). */
  watch<T>(send: (onWait: OnWait) => Promise<T>): Promise<T>;
}

/** How a run ended. A run that returns after its signal aborted is recorded as paused or cancelled. */
export type JobOutcome =
  | { state: 'completed' }
  | { state: 'completed_with_gaps'; reason: JobReason }
  | { state: 'failed'; reason: JobReason };

export type JobRun = (context: JobContext) => Promise<JobOutcome>;

/** How the snapshot lock is taken: shared by a reader, exclusively by a writer (D46). */
export type SnapshotUse = 'read' | 'write' | null;

export type StartResult =
  | { kind: 'running' }
  /** Waiting for a lock (§5.7); starts by itself when it frees up, while this panel is open. */
  | { kind: 'queued'; blockedBy: BlockedBy }
  /** Past its resume window or made by an older Store Scan: ended with gaps (§5.6, R220). */
  | { kind: 'ended'; reason: JobReason }
  /** Made by a newer Store Scan: left as it is (D62). */
  | { kind: 'newer-version' }
  /** Not in a state that can start (already running, finished, or gone). */
  | { kind: 'not-startable' };

interface Waiting {
  jobId: string;
  run: JobRun;
  snapshotUse: SnapshotUse;
}

interface Running {
  controller: AbortController;
  locks: HeldLock[];
  /** The job's `lastUsedAt` since it started: tells this run from a later one of the same job. */
  run: number;
}

/** How a run ended that the full disk had no room to note. */
interface UnsavedEnd {
  run: number;
  to: 'paused' | 'cancelled';
  reason: JobReason;
  at: number;
}

export interface EngineOptions {
  db: StoreScanDb;
  extensionVersion: string;
  now?: () => number;
  locks?: LockManager;
  /** Every panel's "jobs changed" messages; null where there is no BroadcastChannel. */
  channel?: BroadcastChannel | null;
  /** Jobs of a closed panel that start-up had no room to save as paused (`pauseOrphanedJobs`). */
  stopped?: readonly JobRecord[];
}

/** One per panel page. */
export class JobEngine {
  private readonly db: StoreScanDb;
  private readonly extensionVersion: string;
  private readonly now: () => number;
  private readonly locks: LockManager;
  private readonly channel: BroadcastChannel | null;
  private readonly queue: Waiting[] = [];
  private readonly running = new Map<string, Running>();
  private readonly listeners = new Set<() => void>();
  private readonly ownsChannel: boolean;
  /**
   * Runs that stopped here, or with a closed panel, while the disk had no room even to say so (§7.4):
   * the database still calls them running. This panel shows how they ended, and saves it once there is
   * room.
   */
  private readonly unsaved = new Map<string, UnsavedEnd>();
  private saveAgain: ReturnType<typeof setTimeout> | undefined;
  /** What the runs here wait for: only this panel's views hear of it (B7). */
  private readonly waits = new JobWaits(() => this.notifyLocal());
  private draining = false;
  /** A lock freed up while the queue was being tried: try it again before stopping (§5.7). */
  private drainAgain = false;

  constructor(options: EngineOptions) {
    this.db = options.db;
    this.extensionVersion = options.extensionVersion;
    this.now = options.now ?? Date.now;
    this.locks = options.locks ?? navigator.locks;
    this.ownsChannel = options.channel === undefined && typeof BroadcastChannel === 'function';
    this.channel =
      options.channel !== undefined
        ? options.channel
        : this.ownsChannel
          ? new BroadcastChannel(JOBS_CHANNEL)
          : null;
    this.channel?.addEventListener('message', this.onMessage);
    // Not "the panel was closed": it is the disk that keeps them from going on now.
    for (const { id, lastUsedAt } of options.stopped ?? [])
      this.keepUnsaved(id, lastUsedAt, 'paused', 'disk-full');
  }

  private readonly onMessage = (): void => {
    this.notifyLocal();
    void this.stopMovedRuns()
      .then(() => this.drain())
      .catch(() => undefined);
  };

  /** Called on any job change in any window. */
  follow(onChange: () => void): () => void {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  }

  /** Creates a job and starts it, or queues it while one of its locks is taken (§5.2, §5.7). */
  async start(
    input: {
      /** Known beforehand by a job that is noted elsewhere first (§12.2). */
      id?: string;
      type: JobType;
      storeKey: string;
      scope: unknown;
      settings: Settings;
      unit: string;
      snapshotId?: string;
      /** The job's items to start with, in order: their `jobId` and `seq` are set here. */
      items?: readonly Record<string, unknown>[];
    },
    run: JobRun,
    snapshotUse: SnapshotUse = null,
  ): Promise<{ job: JobRecord; result: StartResult }> {
    const { items = [], id = crypto.randomUUID(), ...fields } = input;
    const job = newJob({
      ...fields,
      id,
      extensionVersion: this.extensionVersion,
      now: this.now(),
    });
    await addJob(this.db, job, items);
    const result = await this.tryStart({ jobId: job.id, run, snapshotUse });
    this.changed();
    return { job, result };
  }

  /** Resume (a click): a paused or queued job carries on from its checkpoint, or ends (§5.6). */
  async resume(jobId: string, run: JobRun, snapshotUse: SnapshotUse = null): Promise<StartResult> {
    const result = await this.tryStart({ jobId, run, snapshotUse });
    this.changed();
    return result;
  }

  async pause(jobId: string, reason: JobReason = 'user-paused'): Promise<boolean> {
    const done = await this.end(jobId, 'paused', reason, reason === 'user-paused');
    this.running.get(jobId)?.controller.abort(reason);
    this.changed();
    return done;
  }

  async cancel(jobId: string, reason: JobReason = 'user-cancelled'): Promise<boolean> {
    const done = await this.end(jobId, 'cancelled', reason, reason === 'user-cancelled');
    this.running.get(jobId)?.controller.abort(reason);
    this.dequeue(jobId);
    this.changed();
    return done;
  }

  /** Pauses or cancels a job; one of this panel's own also when the disk has no room to save it. */
  private async end(
    jobId: string,
    to: UnsavedEnd['to'],
    reason: JobReason,
    touch: boolean,
  ): Promise<boolean> {
    try {
      const saved = await moveJob(this.db, jobId, to, reason, this.now(), { touch });
      this.unsaved.delete(jobId);
      return saved !== null;
    } catch (error) {
      const run = (this.running.get(jobId) ?? this.unsaved.get(jobId))?.run;
      if (!isQuotaError(error) || run === undefined) throw error;
      this.keepUnsaved(jobId, run, to, reason);
      return true;
    }
  }

  private keepUnsaved(jobId: string, run: number, to: UnsavedEnd['to'], reason: JobReason): void {
    this.unsaved.set(jobId, { run, to, reason, at: this.now() });
    this.saveAgain ??= setTimeout(() => void this.saveEnds(), SAVE_END_AGAIN_MS);
  }

  /** Tries again to save how runs ended, until each is saved or the panel closes. */
  private async saveEnds(): Promise<void> {
    let saved = false;
    for (const jobId of [...this.unsaved.keys()]) {
      try {
        await this.saveEnd(jobId);
        saved = true;
      } catch (error) {
        if (!isQuotaError(error)) this.giveUp(jobId, error);
      }
    }
    this.saveAgain =
      this.unsaved.size === 0
        ? undefined
        : setTimeout(() => void this.saveEnds(), SAVE_END_AGAIN_MS);
    if (saved) this.changed();
  }

  private async saveEnd(jobId: string): Promise<void> {
    const end = this.unsaved.get(jobId);
    if (end === undefined) return;
    // Moved, deleted or even resumed in another window meanwhile: that stands.
    await moveJob(this.db, jobId, end.to, end.reason, end.at, {
      onlyFrom: 'running',
      onlyRun: end.run,
    });
    if (this.unsaved.get(jobId) === end) this.unsaved.delete(jobId);
  }

  /** The database closed (§7.3): the next start-up pauses the job (§4.6 step 3). */
  private giveUp(jobId: string, error: unknown): void {
    this.unsaved.delete(jobId);
    logDiagnostic({ area: 'jobs', code: 'jobs.finish-failed', detail: errorName(error) });
  }

  /** A store's jobs as this panel knows them: also how one ended that isn't saved yet. */
  async jobsOf(storeKey: string): Promise<JobRecord[]> {
    return (await jobsOfStore(this.db, storeKey)).map((job) => this.known(job));
  }

  async job(jobId: string): Promise<JobRecord | null> {
    const job = await getJob(this.db, jobId);
    return job === null ? null : this.known(job);
  }

  private known(job: JobRecord): JobRecord {
    const end = this.unsaved.get(job.id);
    if (end === undefined || job.state !== 'running' || job.lastUsedAt !== end.run) return job;
    return moved(job, end.to, end.reason, end.at) ?? job;
  }

  /** What a job running in this panel waits for, or null (B7). */
  waitOf(jobId: string): JobWait | null {
    return this.waits.of(jobId);
  }

  /** Something would pause if this panel were closed. */
  get hasRuns(): boolean {
    return this.running.size > 0;
  }

  isRunningHere(jobId: string): boolean {
    return this.running.has(jobId);
  }

  /** Stops this panel's runs (page hiding); their state stays as saved, like a closed panel. */
  stopAll(): void {
    for (const { controller } of this.running.values()) controller.abort('panel-closed');
  }

  /** Stops the runs, forgets the queue and stops listening, as when the panel's page goes away. */
  close(): void {
    this.stopAll();
    this.waits.close();
    this.unsaved.clear();
    clearTimeout(this.saveAgain);
    this.queue.splice(0);
    this.listeners.clear();
    this.channel?.removeEventListener('message', this.onMessage);
    if (this.ownsChannel) this.channel?.close();
  }

  private async tryStart(waiting: Waiting): Promise<StartResult> {
    const now = this.now();
    // The disk may have room by now; if not, it can't start either.
    await this.saveEnd(waiting.jobId);
    const job = await getJob(this.db, waiting.jobId);
    if (job === null || (job.state !== 'queued' && job.state !== 'paused')) {
      this.dequeue(waiting.jobId);
      return { kind: 'not-startable' };
    }
    const check = resumeCheck(job, now);
    if (check.kind === 'newer-version') return { kind: 'newer-version' };
    if (check.kind === 'too-late' || check.kind === 'older-version') {
      const reason: JobReason = check.kind === 'too-late' ? 'not-resumed-in-time' : 'older-version';
      await moveJob(this.db, job.id, 'completed_with_gaps', reason, now, { onlyFrom: 'paused' });
      this.dequeue(job.id);
      return { kind: 'ended', reason };
    }

    const snapshotMode =
      waiting.snapshotUse === null ? null : waiting.snapshotUse === 'read' ? 'shared' : 'exclusive';
    const taken = await takeJobLocks(job, snapshotMode, this.locks);
    if (taken.kind === 'blocked') {
      if (!this.queue.some((entry) => entry.jobId === job.id)) this.queue.push(waiting);
      return { kind: 'queued', blockedBy: taken.by };
    }
    this.dequeue(job.id);

    const started = await moveJob(this.db, job.id, 'running', undefined, this.now(), {
      touch: true,
      onlyFrom: job.state,
    }).catch(async (error: unknown) => {
      // Not saved as running (a full disk): it isn't started, so it mustn't keep its store blocked.
      await releaseAll(taken.locks);
      throw error;
    });
    if (started === null) {
      await releaseAll(taken.locks);
      return { kind: 'not-startable' };
    }
    const controller = new AbortController();
    this.running.set(job.id, { controller, locks: taken.locks, run: started.lastUsedAt });
    void this.execute(started, waiting.run, controller);
    return { kind: 'running' };
  }

  private async execute(job: JobRecord, run: JobRun, controller: AbortController): Promise<void> {
    const context: JobContext = {
      job,
      signal: controller.signal,
      checkpoint: async (stores, write, update) => {
        await saveCheckpoint(this.db, job.id, stores, write, update, this.now());
        // Every panel shows the progress (§5.7).
        this.changed();
      },
      pause: async (reason) => {
        await this.pause(job.id, reason);
      },
      watch: (send) => this.waits.watch(job.id, send),
    };
    let outcome: JobOutcome | null = null;
    let threw = false;
    let full = false;
    // Beside the run, which must hear a cancel from its first step on.
    void this.noteUse(job);
    try {
      outcome = await run(context);
    } catch (error) {
      full = isQuotaError(error);
      threw = !(error instanceof JobNotRunning) && !controller.signal.aborted;
    }
    try {
      if (!controller.signal.aborted) {
        if (outcome !== null) await this.finish(job.id, outcome);
        else if (full) await this.pause(job.id, 'disk-full');
        else if (threw) await this.finishAfterError(job.id);
      }
    } catch (error) {
      // No room to note the end: paused, and Resume finishes it (§7.4).
      if (isQuotaError(error)) this.keepUnsaved(job.id, job.lastUsedAt, 'paused', 'disk-full');
      else this.giveUp(job.id, error);
    } finally {
      const entry = this.running.get(job.id);
      this.running.delete(job.id);
      this.waits.forget(job.id);
      // Others are told only once Chrome has really freed the locks: told sooner, a waiting job
      // could find them still taken and miss its turn (§5.7).
      if (entry !== undefined) await releaseAll(entry.locks);
      this.changed();
      // Last, so that nothing waits for it.
      void this.noteUse(job);
    }
  }

  /** A job on saved products uses them, when it starts and when it ends (F13 "last use", §7.4). */
  private async noteUse(job: JobRecord): Promise<void> {
    if (job.snapshotId === undefined) return;
    // A full disk or a closed database: the end stays where it was, and the job goes on.
    await noteUse(this.db, [job.snapshotId], this.now()).catch(() => undefined);
  }

  private async finish(jobId: string, outcome: JobOutcome): Promise<void> {
    const reason: JobReason = outcome.state === 'completed' ? 'finished' : outcome.reason;
    await moveJob(this.db, jobId, outcome.state, reason, this.now(), { onlyFrom: 'running' });
  }

  /** An unexpected error: with something saved the job ends with gaps, else it failed (§5.6). */
  private async finishAfterError(jobId: string): Promise<void> {
    const job = await getJob(this.db, jobId);
    if (job === null || job.state !== 'running') return;
    const saved = job.checkpointAt !== undefined;
    await moveJob(
      this.db,
      jobId,
      saved ? 'completed_with_gaps' : 'failed',
      saved ? 'finished-with-gaps' : 'nothing-saved',
      this.now(),
      { onlyFrom: 'running' },
    );
  }

  /**
   * Queued jobs are tried in the order they were started, when a lock frees up (§5.7). A job
   * whose locks are still taken doesn't hold back one whose locks are free. A lock that frees up
   * while the queue is being tried may come after its job's turn, so the queue is tried again.
   */
  private async drain(): Promise<void> {
    if (this.draining) {
      this.drainAgain = true;
      return;
    }
    this.draining = true;
    let moved = false;
    try {
      do {
        this.drainAgain = false;
        for (const waiting of [...this.queue]) {
          const result = await this.tryStart(waiting);
          if (result.kind !== 'queued') moved = true;
        }
      } while (this.drainAgain);
    } finally {
      this.draining = false;
    }
    if (moved) {
      this.channel?.postMessage('changed');
      this.notifyLocal();
    }
  }

  /** A job paused or cancelled in another window stops here at once, not at its next checkpoint. */
  private async stopMovedRuns(): Promise<void> {
    for (const [jobId, { controller }] of this.running) {
      const job = await getJob(this.db, jobId);
      if (job === null || job.state !== 'running')
        controller.abort(job?.stateReason ?? 'data-deleted');
    }
  }

  private dequeue(jobId: string): void {
    const index = this.queue.findIndex((entry) => entry.jobId === jobId);
    if (index >= 0) this.queue.splice(index, 1);
  }

  /** Every panel reads the jobs again: also for a change made to one that has ended. */
  changed(): void {
    this.channel?.postMessage('changed');
    this.notifyLocal();
    // A queue that can't be read (the database closed, §7.3) is tried again at the next change.
    void this.drain().catch(() => undefined);
  }

  private notifyLocal(): void {
    for (const listener of this.listeners) listener();
  }
}

/**
 * Start-up step 3 (§4.6, §5.2): a `running` job whose panel closed or crashed holds no lock any
 * more. Taking its `job:<id>` lock proves nobody runs it — a window that does still holds it — and
 * holding it while the job is marked paused means no window can start it in between. Paused jobs
 * past their window, or with an older cursor, end with gaps (§5.6, R220).
 *
 * `stopped`: those the full disk had no room to mark, for the panel's engine to speak for (§7.4).
 */
export async function pauseOrphanedJobs(
  db: StoreScanDb,
  now: number,
  locks: LockManager = navigator.locks,
): Promise<{ changed: number; stopped: JobRecord[] }> {
  let changed = 0;
  const stopped: JobRecord[] = [];
  for (const job of await jobsInState(db, 'running')) {
    const own = await tryHold(`job:${job.id}`, 'exclusive', locks);
    if (own === null) continue;
    try {
      const paused = await moveJob(db, job.id, 'paused', 'panel-closed', now, {
        onlyFrom: 'running',
      });
      if (paused !== null) changed += 1;
    } catch (error) {
      if (!isQuotaError(error)) throw error;
      stopped.push(job);
    } finally {
      own.release();
    }
  }
  try {
    changed += (await settleWaitingJobs(db, now)).length;
  } catch (error) {
    // No room for that either: Resume ends such a job as well (§5.6).
    if (!isQuotaError(error)) throw error;
  }
  return { changed, stopped };
}

/** Whether a job type is heavy (D34): one per store, two across all stores. */
export const isHeavy = (type: JobType): boolean => JOB_KINDS[type].heavy;
