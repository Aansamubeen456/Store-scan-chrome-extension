// The items of an image job (SRS F9; docs/DESIGN.md §7.2, §9.1 step 8; D49): one row per address,
// in the job's order. An image written into a ZIP part is `in-part` until Chrome has saved that
// part; then the whole part becomes `saved` in one transaction with the cursor.
import {
  countRetry,
  noRetry,
  readImageCursor,
  unsaved,
  type ImageItem,
  type ImageStatus,
} from '../core/images/job';
import type { PlanStep } from '../core/images/plan';
import { DELETE_CHUNK_ROWS } from '../shared/limits';
import type { StoreScanDb } from './open';
import type { StoreScanDB } from './schema';
import type { IDBPObjectStore } from 'idb';

/** Item 0 holds the products asked for and the folder chosen, if any; the images follow. */
export const FIRST_IMAGE_SEQ = 1;

export interface JobStart {
  productIds?: readonly string[];
  /** The job's own: choosing another one later never moves a paused job's files. */
  folder?: FileSystemDirectoryHandle;
}

export async function jobStart(db: StoreScanDb, jobId: string): Promise<JobStart> {
  const row = await db.get('jobItems', [jobId, 0]);
  const productIds = row?.['productIds'];
  const folder = row?.['folder'];
  const start: JobStart = {};
  if (Array.isArray(productIds))
    start.productIds = productIds.filter((id) => typeof id === 'string');
  if (folder instanceof FileSystemDirectoryHandle) start.folder = folder;
  return start;
}

type ItemStore = IDBPObjectStore<StoreScanDB, ('jobs' | 'jobItems')[], 'jobItems', 'readwrite'>;

const read = (row: unknown): ImageItem => row as ImageItem;

const imagesOf = (jobId: string): IDBKeyRange =>
  IDBKeyRange.bound([jobId, FIRST_IMAGE_SEQ], [jobId, []]);

const withStatus = (jobId: string, status: ImageStatus): IDBKeyRange =>
  IDBKeyRange.only([jobId, status]);

/** Writes one step of the plan. An address that can't be asked for goes in the first manifest. */
export async function writePlan(items: ItemStore, jobId: string, step: PlanStep): Promise<void> {
  for (const { skip, ...image } of step.created) {
    const item: ImageItem =
      skip === undefined
        ? { ...image, status: 'planned' }
        : { ...image, status: 'skipped', reason: skip, part: 1 };
    void items.put({ ...item, jobId });
  }
  for (const { seq, places } of step.added) {
    const row = await items.get([jobId, seq]);
    if (row === undefined) continue;
    const item = read(row);
    void items.put({ ...row, places: [...item.places, ...places] });
  }
}

export function writeItems(items: ItemStore, jobId: string, rows: readonly ImageItem[]): void {
  for (const row of rows) void items.put({ ...row, jobId });
}

/** A delivered part: every image in it is saved now. */
export async function savePart(items: ItemStore, jobId: string, part: number): Promise<void> {
  for (const row of await items.index('jobPart').getAll([jobId, part])) {
    if (read(row).status !== 'in-part') continue;
    const { held: _saved, ...rest } = row;
    void items.put({ ...rest, seq: row.seq, jobId, status: 'saved' });
  }
}

/** A plan that was cut off is made again from its start. */
export async function clearPlan(db: StoreScanDb, jobId: string): Promise<void> {
  await db.delete('jobItems', imagesOf(jobId));
}

/** The next images to fetch, in order. */
export async function plannedImages(
  db: StoreScanDb,
  jobId: string,
  count: number,
): Promise<ImageItem[]> {
  const rows = await db.getAllFromIndex(
    'jobItems',
    'jobStatus',
    withStatus(jobId, 'planned'),
    count,
  );
  return rows.map(read);
}

export async function countImageItems(
  db: StoreScanDb,
  jobId: string,
  status: ImageStatus,
): Promise<number> {
  return db.countFromIndex('jobItems', 'jobStatus', withStatus(jobId, status));
}

/** Everything a part's manifest lists: what is in it, and what failed while it was built. */
export async function partItems(
  db: StoreScanDb,
  jobId: string,
  part: number,
): Promise<ImageItem[]> {
  const rows = await db.getAllFromIndex('jobItems', 'jobPart', [jobId, part]);
  return rows.map(read);
}

/**
 * A part that was never saved starts again: its images, and those that failed meanwhile, are
 * planned once more. What was skipped stays skipped.
 */
export async function restartPart(db: StoreScanDb, jobId: string, part: number): Promise<void> {
  const tx = db.transaction('jobItems', 'readwrite');
  for (const row of await tx.store.index('jobPart').getAll([jobId, part])) {
    const item = read(row);
    const { status, byChrome } = item;
    // A file Chrome downloaded itself isn't in the part.
    if (byChrome === true || (status !== 'in-part' && status !== 'failed')) continue;
    void tx.store.put({ ...unsaved(item), status: 'planned', jobId });
  }
  await tx.done;
}

/** The images a stopped job never reached, listed as such in its last manifest (P2). */
export async function skipRest(items: ItemStore, jobId: string, part: number): Promise<void> {
  for (const row of await items.index('jobStatus').getAll(withStatus(jobId, 'planned'))) {
    void items.put({ ...row, status: 'skipped', reason: 'not-reached', part });
  }
}

/** Every image of the job, in order, a few hundred at a time. */
export async function* imageItems(
  db: StoreScanDb,
  jobId: string,
): AsyncGenerator<ImageItem, void, undefined> {
  let from: IDBKeyRange = imagesOf(jobId);
  for (;;) {
    const rows = (await db.getAll('jobItems', from, DELETE_CHUNK_ROWS)).map(read);
    yield* rows;
    const last = rows.at(-1);
    if (last === undefined || rows.length < DELETE_CHUNK_ROWS) return;
    from = IDBKeyRange.bound([jobId, last.seq], [jobId, []], true);
  }
}

/**
 * Changes an ended job's images — taken over by a retry, a wrong file deleted — and counts again what
 * its row offers, in one transaction.
 */
export async function changeEnded(
  db: StoreScanDb,
  jobId: string,
  change: (item: ImageItem) => ImageItem,
): Promise<void> {
  const tx = db.transaction(['jobs', 'jobItems'], 'readwrite');
  const job = await tx.objectStore('jobs').get(jobId);
  const cursor = readImageCursor(job?.cursor ?? null);
  const retry = noRetry();
  for (
    let row = await tx.objectStore('jobItems').openCursor(imagesOf(jobId));
    row !== null;
    row = await row.continue()
  ) {
    const item = read(row.value);
    const next = change(item);
    if (next !== item) void row.update({ ...next, jobId });
    countRetry(retry, next);
  }
  if (job !== undefined && cursor !== null) {
    void tx.objectStore('jobs').put({ ...job, cursor: { ...cursor, retry } });
  }
  await tx.done;
}
