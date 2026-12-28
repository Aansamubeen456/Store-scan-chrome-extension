// Two loads' products side by side (SRS F13; docs/DESIGN.md §7.6). Both are read in the order of their
// product ids, which the database keeps, so a product's two rows meet with only a step of each load
// in memory. Rows that name the same record hold the same data (D18): their records aren't read.
import type { SavedProduct } from './browse';
import type { StoreScanDb } from './open';
import type { SnapshotProductRow } from './schema';

/** Rows of each load read per transaction. */
export const COMPARE_STEP = 500;

export interface ComparedStep {
  /** In both, with different records. */
  both: { before: SavedProduct; after: SavedProduct }[];
  onlyBefore: SavedProduct[];
  onlyAfter: SavedProduct[];
  /** In both, with the same record. */
  same: number;
  /** Rows whose record is gone — which the writer never leaves (V41). */
  unread: number;
  /** Rows of both loads read so far. */
  done: number;
}

/** One load's rows, a step at a time, in the order of their product ids. */
class Rows {
  private rows: SnapshotProductRow[] = [];
  private at = 0;
  private last: string | null = null;
  private ended = false;

  constructor(private readonly snapshotId: string) {}

  /** The next row, or undefined: every row is used (`isOver`), or the next step is to be read. */
  get next(): SnapshotProductRow | undefined {
    return this.rows[this.at];
  }

  get isOver(): boolean {
    return this.ended && this.next === undefined;
  }

  take(): void {
    this.at += 1;
  }

  /** The rows it read, none if some are left or there are no more. */
  async read(
    getAll: (range: IDBKeyRange, count: number) => Promise<SnapshotProductRow[]>,
  ): Promise<number> {
    if (this.ended || this.next !== undefined) return 0;
    const from = this.last === null ? [this.snapshotId] : [this.snapshotId, this.last];
    this.rows = await getAll(IDBKeyRange.bound(from, [this.snapshotId, []], true), COMPARE_STEP);
    this.at = 0;
    this.last = this.rows.at(-1)?.productId ?? this.last;
    this.ended = this.rows.length < COMPARE_STEP;
    return this.rows.length;
  }
}

/** The caller holds both loads' snapshot locks, so neither changes between the steps (D46). */
export async function* comparedSteps(
  db: StoreScanDb,
  beforeId: string,
  afterId: string,
): AsyncGenerator<ComparedStep, void, undefined> {
  const [before, after] = [new Rows(beforeId), new Rows(afterId)];
  let done = 0;
  while (!before.isOver || !after.isOver) {
    const tx = db.transaction(['snapshotProducts', 'productRecords'], 'readonly');
    const rows = tx.objectStore('snapshotProducts');
    const getAll = (range: IDBKeyRange, count: number) => rows.getAll(range, count);
    const read = await Promise.all([before.read(getAll), after.read(getAll)]);
    done += read[0] + read[1];

    const pairs: [SnapshotProductRow | null, SnapshotProductRow | null][] = [];
    let same = 0;
    for (;;) {
      const [a, b] = [before.next, after.next];
      // One of them has to be read on before it is known what comes next.
      if ((a === undefined && !before.isOver) || (b === undefined && !after.isOver)) break;
      if (a === undefined && b === undefined) break;
      const first = a === undefined || (b !== undefined && b.productId < a.productId) ? b : a;
      const inBefore = a !== undefined && a.productId === first?.productId;
      const inAfter = b !== undefined && b.productId === first?.productId;
      if (inBefore) before.take();
      if (inAfter) after.take();
      if (inBefore && inAfter && a.hash === b.hash) same += 1;
      else pairs.push([inBefore ? a : null, inAfter ? b : null]);
    }

    const records = tx.objectStore('productRecords');
    const saved = async (row: SnapshotProductRow | null): Promise<SavedProduct | null> => {
      const record = row === null ? undefined : await records.get(row.hash);
      return row === null || record === undefined ? null : { row, product: record.product };
    };
    const found = await Promise.all(pairs.map(async ([a, b]) => Promise.all([saved(a), saved(b)])));
    await tx.done;

    const step: ComparedStep = {
      both: [],
      onlyBefore: [],
      onlyAfter: [],
      same,
      unread: 0,
      done,
    };
    found.forEach(([a, b], i) => {
      const [rowA, rowB] = pairs[i] ?? [null, null];
      if ((rowA !== null && a === null) || (rowB !== null && b === null)) step.unread += 1;
      else if (a !== null && b !== null) step.both.push({ before: a, after: b });
      else if (a !== null) step.onlyBefore.push(a);
      else if (b !== null) step.onlyAfter.push(b);
    });
    yield step;
  }
}
