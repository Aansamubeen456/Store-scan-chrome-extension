// Jobs that paused themselves and carry on by themselves while the panel is open (docs/DESIGN.md
// §5.4, §5.6): once the host's wait is over, and only once — limited again, the job waits for a
// click — or when Chrome is back online.
import type { JobReason } from '../core/jobs/job';
import { whenOnline } from '../platform/online';

export class SelfResume {
  private readonly waits = new Map<string, () => void>();
  /** When a job waiting on the store resumes by itself, for the jobs list. */
  private readonly resumesAt = new Map<string, number>();
  private readonly resumedAfterWait = new Set<string>();

  constructor(private readonly resume: (jobId: string) => Promise<unknown>) {}

  /** A run paused itself: `until` is when the host said it may be asked again. */
  readonly later = (jobId: string, reason: JobReason, until: number | null): void => {
    this.forget(jobId);
    const resume = (): void => {
      this.waits.delete(jobId);
      this.resumesAt.delete(jobId);
      void this.resume(jobId);
    };
    if (reason === 'offline') {
      this.waits.set(jobId, whenOnline(resume));
    } else if (reason === 'store-limiting' && until !== null) {
      if (this.resumedAfterWait.has(jobId)) return;
      this.resumedAfterWait.add(jobId);
      const timer = setTimeout(resume, Math.max(0, until - Date.now()));
      this.waits.set(jobId, () => clearTimeout(timer));
      this.resumesAt.set(jobId, until);
    }
  };

  /** When a job paused by a host's wait resumes by itself, or null. */
  timeOf(jobId: string): number | null {
    return this.resumesAt.get(jobId) ?? null;
  }

  forget(jobId: string): void {
    this.waits.get(jobId)?.();
    this.waits.delete(jobId);
    this.resumesAt.delete(jobId);
  }

  close(): void {
    for (const stop of this.waits.values()) stop();
    this.waits.clear();
    this.resumesAt.clear();
  }
}
