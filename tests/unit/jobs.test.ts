import { describe, expect, it } from 'vitest';
import {
  addError,
  canMove,
  CURSOR_VERSIONS,
  finishedJobExpired,
  JOB_KINDS,
  jobLockNames,
  moved,
  newJob,
  resumeCheck,
  settleWaiting,
  type JobRecord,
  type JobState,
} from '../../src/core/jobs/job';
import { clampSettings } from '../../src/core/settings/schema';
import { RESUME_WINDOW_MS } from '../../src/shared/limits';

const HOUR = 60 * 60 * 1000;

function job(fields: Partial<JobRecord> = {}): JobRecord {
  return {
    ...newJob({
      id: 'j1',
      type: 'catalog',
      storeKey: 'shop.example',
      scope: { kind: 'all' },
      settings: clampSettings({}),
      extensionVersion: '0.0.1',
      unit: 'pages',
      now: 1_000,
    }),
    ...fields,
  };
}

const STATES: JobState[] = [
  'queued',
  'running',
  'paused',
  'completed',
  'completed_with_gaps',
  'failed',
  'cancelled',
];

describe('job states (DESIGN §5.6)', () => {
  it('[D37] allows exactly the moves of the state table', () => {
    const allowed = STATES.flatMap((from) =>
      STATES.filter((to) => canMove(from, to)).map((to) => `${from}→${to}`),
    );
    expect(allowed).toEqual([
      'queued→running',
      'queued→cancelled',
      'running→paused',
      'running→completed',
      'running→completed_with_gaps',
      'running→failed',
      'running→cancelled',
      'paused→running',
      'paused→completed_with_gaps',
      'paused→cancelled',
    ]);
  });

  it('[D37] a final state never moves again, and every final move stamps finishedAt', () => {
    const done = moved(job({ state: 'running' }), 'completed', 'finished', 5_000);
    expect(done).toMatchObject({ state: 'completed', stateReason: 'finished', finishedAt: 5_000 });
    expect(moved(done as JobRecord, 'running', undefined, 6_000)).toBeNull();
    expect(moved(done as JobRecord, 'paused', 'user-paused', 6_000)).toBeNull();
  });

  it('[D37] the first start stamps startedAt; a later resume keeps it and clears the reason', () => {
    const first = moved(job(), 'running', undefined, 2_000) as JobRecord;
    expect(first.startedAt).toBe(2_000);
    const paused = moved(first, 'paused', 'panel-closed', 3_000) as JobRecord;
    expect(paused.stateReason).toBe('panel-closed');
    const again = moved(paused, 'running', undefined, 4_000) as JobRecord;
    expect(again.startedAt).toBe(2_000);
    expect(again.stateReason).toBeUndefined();
  });
});

describe('resuming (DESIGN §5.3, §5.6; SRS F5 step 6, R220)', () => {
  const cursor = { v: CURSOR_VERSIONS.catalog, page: 7 };

  it('[D37] a catalog job resumes from its checkpoint within 24 h of it, not of its start', () => {
    const paused = job({ state: 'paused', startedAt: 0, checkpointAt: 30 * HOUR, cursor });
    expect(resumeCheck(paused, 30 * HOUR + RESUME_WINDOW_MS)).toEqual({
      kind: 'resume',
      from: 'checkpoint',
    });
    expect(resumeCheck(paused, 30 * HOUR + RESUME_WINDOW_MS + 1)).toEqual({ kind: 'too-late' });
  });

  it('[D37] past its window a paused job ends with gaps when read; nothing waits on a timer', () => {
    const paused = job({ state: 'paused', checkpointAt: 0, cursor });
    expect(settleWaiting(paused, RESUME_WINDOW_MS)).toBeNull();
    expect(settleWaiting(paused, RESUME_WINDOW_MS + 1)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'not-resumed-in-time',
    });
  });

  it('[D37] [D70] a cursor in an older format ends the job with gaps; a newer one is left alone', () => {
    const older = job({ state: 'paused', checkpointAt: 0, cursor: { v: cursor.v - 1, page: 7 } });
    expect(resumeCheck(older, 1)).toEqual({ kind: 'older-version' });
    expect(settleWaiting(older, 1)).toMatchObject({
      state: 'completed_with_gaps',
      stateReason: 'older-version',
    });
    const newer = job({ state: 'paused', checkpointAt: 0, cursor: { v: cursor.v + 1, page: 7 } });
    expect(resumeCheck(newer, RESUME_WINDOW_MS * 10)).toEqual({ kind: 'newer-version' });
    expect(settleWaiting(newer, RESUME_WINDOW_MS * 10)).toBeNull();
  });

  it('[D70] an export starts again from the beginning, however old its cursor', () => {
    const exportJob = job({ type: 'export', state: 'paused', checkpointAt: 0, cursor: { v: 0 } });
    expect(resumeCheck(exportJob, RESUME_WINDOW_MS * 10)).toEqual({
      kind: 'resume',
      from: 'start',
    });
  });

  it('[D37] only a waiting job can be resumed', () => {
    expect(resumeCheck(job({ state: 'running', cursor }), 0)).toEqual({ kind: 'not-waiting' });
    expect(resumeCheck(job({ state: 'cancelled', cursor }), 0)).toEqual({ kind: 'not-waiting' });
  });

  it('finished jobs are cleaned up 24 h after they finish', () => {
    const finished = job({ state: 'completed', finishedAt: 0 });
    expect(finishedJobExpired(finished, RESUME_WINDOW_MS)).toBe(false);
    expect(finishedJobExpired(finished, RESUME_WINDOW_MS + 1)).toBe(true);
    expect(finishedJobExpired(job({ state: 'paused', finishedAt: 0 }), RESUME_WINDOW_MS * 9)).toBe(
      false,
    );
  });
});

describe('heavy jobs and their locks (DESIGN §5.1, §5.2)', () => {
  it('[D34] catalog, collection, membership, enrich and export jobs are heavy; a collections list is not', () => {
    const heavy = Object.entries(JOB_KINDS)
      .filter(([, kind]) => kind.heavy)
      .map(([type]) => type)
      .sort();
    expect(heavy).toEqual([
      'catalog',
      'collection',
      'compare',
      'enrich',
      'export',
      'membership',
      'page-images',
      'product-images',
      'screenshot',
    ]);
  });

  it('[D36] a heavy job takes its store lock; a light one only its own', () => {
    expect(jobLockNames({ id: 'a', type: 'catalog', storeKey: 's.example' })).toEqual({
      job: 'job:a',
      heavy: 'heavy:s.example',
    });
    expect(jobLockNames({ id: 'b', type: 'collections-list', storeKey: 's.example' })).toEqual({
      job: 'job:b',
      heavy: null,
    });
  });
});

describe('error summary (DESIGN §5.1)', () => {
  it('counts every error by reason but keeps only the first 50 messages', () => {
    let summary = { countsByReason: {}, first50: [] as string[] };
    for (let n = 0; n < 60; n += 1)
      summary = addError(summary, n % 2 ? 'timeout' : '404', `page ${n}`);
    expect(summary.countsByReason).toEqual({ timeout: 30, '404': 30 });
    expect(summary.first50).toHaveLength(50);
    expect(summary.first50.at(-1)).toBe('page 49');
  });
});
