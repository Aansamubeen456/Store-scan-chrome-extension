// What a running load waits for (SRS B7 "slow store"; docs/DESIGN.md §5.4): when its row says so, and
// when it stops saying so. Clocks are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobWaits, type OnWait } from '../../src/app/job-waits';
import { SLOW_ANSWER_MS } from '../../src/shared/limits';

const JOB = 'job-1';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-30T10:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

/** A request that is out until the test answers it. */
function ask(waits: JobWaits, jobId = JOB): { onWait: OnWait; answer(): Promise<void> } {
  let onWait!: OnWait;
  let done!: () => void;
  const sent = waits.watch(jobId, (say) => {
    onWait = say;
    return new Promise<void>((resolve) => (done = resolve));
  });
  return {
    onWait: (reason, until) => onWait(reason, until),
    answer: () => {
      done();
      return sent;
    },
  };
}

function waitsAndChanges(): { waits: JobWaits; changed: ReturnType<typeof vi.fn<() => void>> } {
  const changed = vi.fn<() => void>();
  return { waits: new JobWaits(changed), changed };
}

describe('a slow store (B7)', () => {
  it('[F5] says nothing of an answer that comes in time, and tells nobody', async () => {
    const { waits, changed } = waitsAndChanges();
    const request = ask(waits);
    vi.advanceTimersByTime(SLOW_ANSWER_MS - 1);
    expect(waits.of(JOB)).toBeNull();
    await request.answer();
    vi.advanceTimersByTime(SLOW_ANSWER_MS);
    expect(waits.of(JOB)).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });

  it('[F5] says so after 10 seconds, and until an answer comes in time again', async () => {
    const { waits, changed } = waitsAndChanges();
    const first = ask(waits);
    vi.advanceTimersByTime(SLOW_ANSWER_MS);
    expect(waits.of(JOB)).toEqual({ kind: 'slow' });
    expect(changed).toHaveBeenCalledTimes(1);
    await first.answer();
    // The next page is asked for: the note stays, instead of coming and going with every page.
    expect(waits.of(JOB)).toEqual({ kind: 'slow' });
    const second = ask(waits);
    vi.advanceTimersByTime(SLOW_ANSWER_MS + 5_000);
    await second.answer();
    expect(waits.of(JOB)).toEqual({ kind: 'slow' });
    expect(changed).toHaveBeenCalledTimes(1);

    const third = ask(waits);
    vi.advanceTimersByTime(300);
    await third.answer();
    expect(waits.of(JOB)).toBeNull();
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('[F5] a wait the store asked for isn’t slowness: it is said until it is over', async () => {
    const { waits } = waitsAndChanges();
    const request = ask(waits);
    const until = Date.now() + 60_000;
    request.onWait('limited', until);
    expect(waits.of(JOB)).toEqual({ kind: 'limited', until });
    vi.advanceTimersByTime(59_999);
    expect(waits.of(JOB)).toEqual({ kind: 'limited', until });
    vi.advanceTimersByTime(1);
    expect(waits.of(JOB)).toBeNull();
    vi.advanceTimersByTime(2_000);
    await request.answer();
    expect(waits.of(JOB)).toBeNull();
  });

  it('[F5] no answer: said through the next attempt, which can be slow in its turn', async () => {
    const { waits } = waitsAndChanges();
    const request = ask(waits);
    vi.advanceTimersByTime(3_000);
    request.onWait('retry', Date.now() + 1_000);
    expect(waits.of(JOB)).toEqual({ kind: 'retry' });
    vi.advanceTimersByTime(1_000 + SLOW_ANSWER_MS - 1);
    expect(waits.of(JOB)).toEqual({ kind: 'retry' });
    vi.advanceTimersByTime(1);
    expect(waits.of(JOB)).toEqual({ kind: 'slow' });
    await request.answer();
  });

  it('[F5] of several requests at once, the store’s own wish comes first, and the latest of them', async () => {
    const { waits } = waitsAndChanges();
    const slow = ask(waits);
    vi.advanceTimersByTime(SLOW_ANSWER_MS);
    const failing = ask(waits);
    failing.onWait('retry', Date.now() + 1_000);
    expect(waits.of(JOB)).toEqual({ kind: 'retry' });
    const [early, late] = [ask(waits), ask(waits)];
    const until = Date.now() + 30_000;
    late.onWait('limited', until);
    early.onWait('limited', until - 5_000);
    expect(waits.of(JOB)).toEqual({ kind: 'limited', until });
    for (const one of [early, late, failing, slow]) await one.answer();
    expect(waits.of(JOB)).toEqual({ kind: 'slow' });
  });

  it('[F5] is each job’s own, and gone when its run is over', async () => {
    const { waits, changed } = waitsAndChanges();
    const request = ask(waits);
    vi.advanceTimersByTime(SLOW_ANSWER_MS);
    expect(waits.of('job-2')).toBeNull();
    waits.forget(JOB);
    expect(waits.of(JOB)).toBeNull();
    // An answer that comes afterwards brings nothing back.
    await request.answer();
    expect(waits.of(JOB)).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('[F5] a request that throws is over too', async () => {
    const { waits } = waitsAndChanges();
    await expect(waits.watch(JOB, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    vi.advanceTimersByTime(SLOW_ANSWER_MS * 2);
    expect(waits.of(JOB)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
