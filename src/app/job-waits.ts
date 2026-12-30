// What a running load is waiting for (SRS B7 "slow store"; docs/DESIGN.md §5.4, §5.7), so that its row
// can say why nothing moves: the store asked us to wait, it didn't answer and is asked again, or an
// answer takes longer than 10 seconds. Held in memory by the panel that runs the job, never saved.
import { SLOW_ANSWER_MS } from '../shared/limits';

export type JobWait = { kind: 'limited'; until: number } | { kind: 'retry' } | { kind: 'slow' };

/** As the limiter says it before each of its waits (§5.4). */
export type OnWait = (reason: 'limited' | 'retry', until: number) => void;

interface Running {
  /** What each request that is out waits for; null while nothing is worth saying. */
  requests: Map<symbol, JobWait | null>;
  /**
   * The last answer took too long as well: said until one comes in time, or the note would come and go
   * with every page of a store that is always slow.
   */
  slow: boolean;
}

export class JobWaits {
  private readonly jobs = new Map<string, Running>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    private readonly changed: () => void,
    private readonly now: () => number = Date.now,
    private readonly slowAfterMs: number = SLOW_ANSWER_MS,
  ) {}

  /** The weightiest of what a job's requests wait for: the store's own wish first. */
  of(jobId: string): JobWait | null {
    const job = this.jobs.get(jobId);
    if (job === undefined) return null;
    const waits = [...job.requests.values()].filter((wait) => wait !== null);
    const limited = waits
      .filter((wait) => wait.kind === 'limited')
      .sort((a, b) => b.until - a.until)[0];
    return (
      limited ??
      waits.find(({ kind }) => kind === 'retry') ??
      (job.slow || waits.length > 0 ? { kind: 'slow' } : null)
    );
  }

  /** One of a job's requests, watched until it ends. */
  async watch<T>(jobId: string, send: (onWait: OnWait) => Promise<T>): Promise<T> {
    const job = this.jobs.get(jobId) ?? { requests: new Map(), slow: false };
    this.jobs.set(jobId, job);
    const request = Symbol('request');
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** When the attempt that is out began: a wait before it isn't the store being slow. */
    let since = 0;
    const stopTimer = (): void => {
      clearTimeout(timer);
      if (timer !== undefined) this.timers.delete(timer);
    };
    const note = (wait: JobWait | null): void => {
      const before = this.of(jobId);
      job.requests.set(request, wait);
      this.tell(jobId, before);
    };
    const later = (what: () => void, ms: number): void => {
      stopTimer();
      timer = setTimeout(what, Math.max(0, ms));
      this.timers.add(timer);
    };
    const attempt = (): void => {
      since = this.now();
      later(() => note({ kind: 'slow' }), this.slowAfterMs);
    };

    job.requests.set(request, null);
    attempt();
    try {
      return await send((reason, until) => {
        note(reason === 'limited' ? { kind: 'limited', until } : { kind: 'retry' });
        later(() => {
          // The wait is over, and its time is past. "It didn't answer" holds until it does.
          if (reason === 'limited') note(null);
          attempt();
        }, until - this.now());
      });
    } finally {
      stopTimer();
      const before = this.of(jobId);
      job.requests.delete(request);
      job.slow = this.now() - since >= this.slowAfterMs;
      this.tell(jobId, before);
    }
  }

  private tell(jobId: string, before: JobWait | null): void {
    const after = this.of(jobId);
    const same =
      before?.kind === after?.kind &&
      (before?.kind !== 'limited' || after?.kind !== 'limited' || before.until === after.until);
    if (!same) this.changed();
  }

  /** The job's run is over. */
  forget(jobId: string): void {
    this.jobs.delete(jobId);
  }

  close(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.jobs.clear();
  }
}
