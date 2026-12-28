// The job engine (docs/DESIGN.md §5; D34, D36, D37; SRS P2, P7). Jobs run only in the panel:
// each holds its browser locks while it runs, saves at checkpoints, and is paused when its panel
// closes (found at the next start-up, `pauseOrphanedJobs`). Each job type brings its own `run`.
import {
  JOB_KINDS,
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
  moveJob,
  settleWaitingJobs,
} from '../db/jobs';
import type { StoreScanDb } from '../db/open';
import type { StoreName } from '../db/schema';
import { logDiagnostic } from '../platform/diagnostics';
import { errorName } from '../shared/diagnostics';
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
}

export interface EngineOptions {
  db: StoreScanDb;
  extensionVersion: string;
  now?: () => number;
  locks?: LockManager;
  /** Every panel's "jobs changed" messages; null where there is no BroadcastChannel. */
  channel?: BroadcastChannel | null;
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
    const moved = await moveJob(this.db, jobId, 'paused', reason, this.now(), {
      touch: reason === 'user-paused',
    });
    this.running.get(jobId)?.controller.abort(reason);
    this.changed();
    return moved !== null;
  }

  async cancel(jobId: string, reason: JobReason = 'user-cancelled'): Promise<boolean> {
    const moved = await moveJob(this.db, jobId, 'cancelled', reason, this.now(), {
      touch: reason === 'user-cancelled',
    });
    this.running.get(jobId)?.controller.abort(reason);
    this.dequeue(jobId);
    this.changed();
    return moved !== null;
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
    this.queue.splice(0);
    this.listeners.clear();
    this.channel?.removeEventListener('message', this.onMessage);
    if (this.ownsChannel) this.channel?.close();
  }

  private async tryStart(waiting: Waiting): Promise<StartResult> {
    const now = this.now();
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
    this.running.set(job.id, { controller, locks: taken.locks });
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
    };
    let outcome: JobOutcome | null = null;
    let threw = false;
    try {
      outcome = await run(context);
    } catch (error) {
      threw = !(error instanceof JobNotRunning) && !controller.signal.aborted;
    }
    try {
      if (!controller.signal.aborted) {
        if (outcome !== null) await this.finish(job.id, outcome);
        else if (threw) await this.finishAfterError(job.id);
      }
    } catch (error) {
      // The database closed under the job (an upgrade asked for in another window, §7.3): it
      // stays `running` in the database, and the next start-up pauses it (§4.6 step 3).
      logDiagnostic({ area: 'jobs', code: 'jobs.finish-failed', detail: errorName(error) });
    } finally {
      const entry = this.running.get(job.id);
      this.running.delete(job.id);
      // Others are told only once Chrome has really freed the locks: told sooner, a waiting job
      // could find them still taken and miss its turn (§5.7).
      if (entry !== undefined) await releaseAll(entry.locks);
      this.changed();
    }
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
 * past their window, or with an older cursor, end with gaps (§5.6, R220). Returns the number of
 * jobs changed.
 */
export async function pauseOrphanedJobs(
  db: StoreScanDb,
  now: number,
  locks: LockManager = navigator.locks,
): Promise<number> {
  let changed = 0;
  for (const job of await jobsInState(db, 'running')) {
    const own = await tryHold(`job:${job.id}`, 'exclusive', locks);
    if (own === null) continue;
    try {
      const paused = await moveJob(db, job.id, 'paused', 'panel-closed', now, {
        onlyFrom: 'running',
      });
      if (paused !== null) changed += 1;
    } finally {
      own.release();
    }
  }
  changed += (await settleWaitingJobs(db, now)).length;
  return changed;
}

/** Whether a job type is heavy (D34): one per store, two across all stores. */
export const isHeavy = (type: JobType): boolean => JOB_KINDS[type].heavy;
