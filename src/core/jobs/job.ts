// The job record and its rules (docs/DESIGN.md §5.1, §5.3, §5.6; D34, D37; SRS P2, P7, R220).
// Pure logic: the panel's job engine (`app/jobs.ts`) and the database (`db/jobs.ts`) apply it.
import type { Settings } from '../settings/schema';
import { JOB_ERRORS_KEPT, RESUME_WINDOW_MS } from '../../shared/limits';

export type JobType =
  | 'profile'
  | 'catalog'
  | 'enrich'
  /** A load's products compared with the store's sitemap (F5 step 7, D92). */
  | 'verify'
  /** The products that comparison found missing, read into the load (F5 step 7, D92). */
  | 'missed'
  | 'collections-list'
  | 'collection'
  /** Which products each collection holds (F6 step 4; D77). */
  | 'membership'
  | 'export'
  | 'product-images'
  | 'page-images'
  | 'update-check';

/** §5.1: how a job carries on after a pause. */
export type ResumeRule =
  /** From its last checkpoint, within RESUME_WINDOW_MS of it (F5 step 6). */
  | 'window'
  /** From its last finished part (F9). */
  | 'by-part'
  /** Starts again from the beginning. */
  | 'restart'
  /** Run again; nothing is kept between runs. */
  | 're-run'
  | 'never';

export interface JobKind {
  /** Heavy jobs: one per store and two across all stores (D34). */
  heavy: boolean;
  resume: ResumeRule;
  needsTab: 'no' | 'at-start' | 'partly' | 'yes';
}

/** §5.1's table. */
export const JOB_KINDS: Readonly<Record<JobType, JobKind>> = {
  profile: { heavy: false, resume: 're-run', needsTab: 'at-start' },
  catalog: { heavy: true, resume: 'window', needsTab: 'no' },
  enrich: { heavy: true, resume: 'window', needsTab: 'no' },
  verify: { heavy: false, resume: 're-run', needsTab: 'no' },
  missed: { heavy: true, resume: 'window', needsTab: 'no' },
  'collections-list': { heavy: false, resume: 'window', needsTab: 'no' },
  collection: { heavy: true, resume: 'window', needsTab: 'no' },
  membership: { heavy: true, resume: 'window', needsTab: 'no' },
  export: { heavy: true, resume: 'restart', needsTab: 'no' },
  'product-images': { heavy: true, resume: 'by-part', needsTab: 'no' },
  'page-images': { heavy: true, resume: 'by-part', needsTab: 'partly' },
  'update-check': { heavy: false, resume: 'never', needsTab: 'no' },
};

/**
 * The format of each job type's cursor (R220). A change to a cursor's meaning bumps its number;
 * a paused job whose cursor has another number is never resumed with it (`resumeCheck`).
 */
export const CURSOR_VERSIONS: Readonly<Record<JobType, number>> = {
  profile: 1,
  // 2: a load goes on past its last page: further variants, products past 25,000, headless stores.
  catalog: 2,
  enrich: 1,
  verify: 1,
  missed: 1,
  'collections-list': 1,
  collection: 2,
  membership: 1,
  export: 1,
  'product-images': 1,
  'page-images': 1,
  'update-check': 1,
};

export type JobState =
  'queued' | 'running' | 'paused' | 'completed' | 'completed_with_gaps' | 'failed' | 'cancelled';

export const FINAL_STATES: ReadonlySet<JobState> = new Set([
  'completed',
  'completed_with_gaps',
  'failed',
  'cancelled',
]);

/** Why a job is where it is (`stateReason`, §5.6): shown in plain words, never as a code. */
export type JobReason =
  | 'user-paused'
  | 'user-cancelled'
  | 'panel-closed'
  | 'store-limiting'
  | 'offline'
  | 'disk-full'
  | 'db-upgrade'
  | 'worker-crashed'
  | 'tab-hidden'
  | 'tab-closed'
  | 'access-ended'
  /** Access to another site its images are on was taken away (F11, §12.2). */
  | 'site-access-removed'
  /** The chosen folder is gone, or Chrome wants the user's OK for it again (F11, §9.4). */
  | 'folder-unavailable'
  | 'stopped-by-store'
  /** A plain 403 (§5.4): this address is refused, and another way in may still work. */
  | 'refused'
  | 'not-resumed-in-time'
  | 'older-version'
  | 'data-deleted'
  /** The store's product list couldn't be read at all (its first page failed). */
  | 'catalog-unavailable'
  /** A fallback (F5-FB) needs more than 50 requests: it waits for the user's OK. */
  | 'needs-approval'
  /** Storefront GraphQL gave no product list (F5-FB (a)). */
  | 'graphql-unavailable'
  /** The store's sitemap gave no product addresses (F5-FB (b)). */
  | 'sitemap-unavailable'
  /** A headless store (S4): neither the Storefront API nor the sitemap gave its products. */
  | 'headless-unavailable'
  /** The store's collection list couldn't be read at all (F6 step 1). */
  | 'collections-unavailable'
  /** A collection's product list couldn't be read at all (F6 step 2). */
  | 'collection-unavailable'
  /** A collection's product list answered 404: not published to the online store (F6). */
  | 'collection-not-published'
  /** The load a check or its missed products belong to is over a day old (F5 step 7, D92). */
  | 'load-too-old'
  /** The store's prices aren't, or may not be, in the load's currency (P8, D92). */
  | 'other-currency'
  /** Shopify's answer changed: the reader is off until the panel reopens (§6.7, D41). */
  | 'format-changed'
  | 'finished'
  | 'finished-with-gaps'
  | 'nothing-saved'
  /** The import check found problems: the export waits for "Save anyway" (F8, §8.5). */
  | 'import-errors'
  /** Chrome didn't finish saving an export's file, or the user cancelled the download (F8). */
  | 'download-failed'
  /** Several images in a row got no answer (F9): Resume tries them again. */
  | 'images-unreachable';

/** §5.6 (D37): the moves a job may make. A job is created queued or running. */
const MOVES: Readonly<Record<JobState, readonly JobState[]>> = {
  queued: ['running', 'cancelled'],
  running: ['paused', 'completed', 'completed_with_gaps', 'failed', 'cancelled'],
  paused: ['running', 'completed_with_gaps', 'cancelled'],
  completed: [],
  completed_with_gaps: [],
  failed: [],
  cancelled: [],
};

export function canMove(from: JobState, to: JobState): boolean {
  return MOVES[from].includes(to);
}

export interface JobProgress {
  done: number;
  total?: number;
  unit: string;
}

/** §5.1: counts per reason and the first 50 messages; each item's own result lives with the item. */
export interface ErrorSummary {
  countsByReason: Record<string, number>;
  first50: string[];
}

/** A job's cursor: per type, with the format number it was written in (R220). */
export interface JobCursor {
  v: number;
  [field: string]: unknown;
}

/** §5.1 (IndexedDB `jobs`). */
export interface JobRecord {
  id: string;
  type: JobType;
  storeKey: string;
  scope: unknown;
  state: JobState;
  stateReason?: JobReason;
  progress: JobProgress;
  cursor: JobCursor | null;
  errorSummary: ErrorSummary;
  /** The settings in force when the job started, kept for what it produces (F14). */
  settings: Settings;
  /** For display only: ownership is the `job:<id>` lock (§5.2). */
  owner: { windowId?: number };
  snapshotId?: string;
  /** The Store Scan version that started the job (R220). */
  extensionVersion: string;
  createdAt: number;
  startedAt?: number;
  /** The last checkpoint (§5.3): where the resume window counts from. */
  checkpointAt?: number;
  /** When a person last started, paused or resumed it. */
  lastUsedAt: number;
  finishedAt?: number;
}

export interface NewJob {
  id: string;
  type: JobType;
  storeKey: string;
  scope: unknown;
  settings: Settings;
  extensionVersion: string;
  snapshotId?: string;
  unit: string;
  windowId?: number;
  now: number;
}

export function newJob(input: NewJob): JobRecord {
  const job: JobRecord = {
    id: input.id,
    type: input.type,
    storeKey: input.storeKey,
    scope: input.scope,
    state: 'queued',
    progress: { done: 0, unit: input.unit },
    cursor: null,
    errorSummary: { countsByReason: {}, first50: [] },
    settings: input.settings,
    owner: input.windowId === undefined ? {} : { windowId: input.windowId },
    extensionVersion: input.extensionVersion,
    createdAt: input.now,
    lastUsedAt: input.now,
  };
  if (input.snapshotId !== undefined) job.snapshotId = input.snapshotId;
  return job;
}

/** Counts an error by its reason; keeps its message while fewer than 50 are kept. */
export function addError(summary: ErrorSummary, reason: string, message: string): ErrorSummary {
  const countsByReason = {
    ...summary.countsByReason,
    [reason]: (summary.countsByReason[reason] ?? 0) + 1,
  };
  const first50 =
    summary.first50.length < JOB_ERRORS_KEPT ? [...summary.first50, message] : summary.first50;
  return { countsByReason, first50 };
}

/** Moves a job, or returns null if §5.6 doesn't allow the move from where it is now. */
export function moved(
  job: JobRecord,
  to: JobState,
  reason: JobReason | undefined,
  now: number,
): JobRecord | null {
  if (!canMove(job.state, to)) return null;
  const next: JobRecord = { ...job, state: to };
  if (reason === undefined) delete next.stateReason;
  else next.stateReason = reason;
  if (to === 'running' && job.startedAt === undefined) next.startedAt = now;
  if (FINAL_STATES.has(to)) next.finishedAt = now;
  return next;
}

/** Where the resume window counts from: the last checkpoint, else the start (§5.3). */
export function resumeAnchor(job: JobRecord): number {
  return job.checkpointAt ?? job.startedAt ?? job.createdAt;
}

export type ResumeCheck =
  | { kind: 'resume'; from: 'checkpoint' | 'start' }
  /** Not resumed within its window: it ends with gaps, and only "Start fresh" is offered (§5.6). */
  | { kind: 'too-late' }
  /** Its cursor was written by an older Store Scan in a format this one doesn't read (R220). */
  | { kind: 'older-version' }
  /** Its cursor comes from a newer Store Scan: left exactly as it is, never changed (D62). */
  | { kind: 'newer-version' }
  /** Not paused or queued. */
  | { kind: 'not-waiting' };

/** A job whose cursor a newer Store Scan wrote: left exactly as it is (D62, D70). */
export function madeByNewer(job: Pick<JobRecord, 'type' | 'cursor'>): boolean {
  return job.cursor !== null && job.cursor.v > CURSOR_VERSIONS[job.type];
}

/**
 * Whether a waiting job can carry on, and from where. Read whenever jobs are listed or resumed:
 * nothing waits on a timer (no `alarms` permission, B9), like expired data (D44).
 */
export function resumeCheck(job: JobRecord, now: number): ResumeCheck {
  if (job.state !== 'paused' && job.state !== 'queued') return { kind: 'not-waiting' };
  if (job.cursor === null) return { kind: 'resume', from: 'start' };
  const current = CURSOR_VERSIONS[job.type];
  if (job.cursor.v > current) return { kind: 'newer-version' };
  const rule = JOB_KINDS[job.type].resume;
  if (rule === 'restart' || rule === 're-run' || rule === 'never') {
    return { kind: 'resume', from: 'start' };
  }
  if (job.cursor.v < current) return { kind: 'older-version' };
  if (rule === 'window' && now - resumeAnchor(job) > RESUME_WINDOW_MS) return { kind: 'too-late' };
  return { kind: 'resume', from: 'checkpoint' };
}

/**
 * What a waiting job becomes when it is read (§5.6): one past its window, or with an older
 * cursor, ends with gaps — its partial data stays, labelled. Anything else is left as it is.
 */
export function settleWaiting(job: JobRecord, now: number): JobRecord | null {
  if (job.state !== 'paused') return null;
  const check = resumeCheck(job, now);
  if (check.kind === 'too-late')
    return moved(job, 'completed_with_gaps', 'not-resumed-in-time', now);
  if (check.kind === 'older-version')
    return moved(job, 'completed_with_gaps', 'older-version', now);
  return null;
}

/** §7.4: a finished job's record is cleaned up once it can no longer be looked back on. */
export function finishedJobExpired(job: JobRecord, now: number): boolean {
  return FINAL_STATES.has(job.state) && now - (job.finishedAt ?? job.lastUsedAt) > RESUME_WINDOW_MS;
}

/** The browser lock names a job takes, in the fixed order of §5.2. */
export function jobLockNames(job: Pick<JobRecord, 'id' | 'type' | 'storeKey'>): {
  job: string;
  heavy: string | null;
} {
  return {
    job: `job:${job.id}`,
    heavy: JOB_KINDS[job.type].heavy ? `heavy:${job.storeKey}` : null,
  };
}

export const heavySlotName = (slot: number): string => `heavy-slot:${slot}`;
export const snapshotLockName = (snapshotId: string): string => `snapshot:${snapshotId}`;
