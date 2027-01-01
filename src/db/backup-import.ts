// A backup's lines saved as history again (SRS F13; docs/DESIGN.md §7.5), for the backup worker. The
// file is untrusted: every row is checked, and every product must still be what its hash was made of.
//
// All of it or nothing: a snapshot is written hidden, as one being deleted is (§7.2), and shown in one
// step once the whole file was read. An import that ends early leaves only what the next clean-up
// removes. Meanwhile this holds each one's lock, so no clean-up takes it for a delete left behind.
import { isComplete } from '../core/catalog/load';
import { recordHash, type ProductRecord } from '../core/catalog/record';
import { NotABackup, type BackupLine } from '../core/history/backup';
import { productRecord } from '../core/history/backup-checks';
import type { ImportedCounts } from '../core/history/backup-protocol';
import { readOrNull } from '../core/history/shape';
import { snapshotLockName } from '../core/jobs/job';
import { tryHold, type HeldLock } from '../shared/locks';
import {
  readCollectionRow,
  readMemberRow,
  readProductRow,
  readSnapshot,
  readStore,
  type Without,
} from './backup-rows';
import type { StoreScanDb } from './open';
import type {
  CollectionListSnapshotRow,
  CollectionRow,
  MembershipRow,
  ProductsSnapshotRow,
  ProfileSnapshotRow,
  SnapshotProductRow,
  SnapshotRow,
  StoreRow,
} from './schema';

/** Written in one transaction, at most. */
const ROWS = 500;
const CHARS = 4_000_000;

/** The snapshot whose lines are being read. */
interface Current {
  /** Null: here already, or refused. Its products may still be needed by a later load. */
  row: SnapshotRow | null;
  /** Rows saved so far. */
  products: number;
  members: number;
  collections: Set<string>;
  /** The last row's key: a row must come after it, so none is counted twice. */
  last: string;
  /** A row of a collection list that couldn't be read: half a list would say too little. */
  broken: boolean;
}

interface ReadProduct {
  row: Without<SnapshotProductRow>;
  /** Only where the file gives it. */
  record: ProductRecord | null;
}

/** Holds products alone, for the time of the import. */
const keeper = (id: string, storeKey: string): ProfileSnapshotRow => ({
  id,
  storeKey,
  kind: 'profile',
  market: null,
  currency: null,
  currencyConfirmed: false,
  locale: null,
  source: [],
  extensionVersion: '',
  startedAt: 0,
  finishedAt: 0,
  lastSeenAt: 0,
  status: 'deleting',
  pinned: 0,
  profile: {},
  fingerprintVersion: 0,
});

/** What is newer wins; the store was first seen when either says so. */
const merged = (known: StoreRow | undefined, row: StoreRow): StoreRow => {
  if (known === undefined) return row;
  const newer = row.lastUsedAt > known.lastUsedAt;
  return {
    ...(newer ? known : row),
    ...(newer ? row : known),
    firstSeen: Math.min(known.firstSeen, row.firstSeen),
  };
};

export class HistoryImport {
  readonly counts: ImportedCounts = {
    stores: 0,
    visits: 0,
    loads: 0,
    known: 0,
    damaged: 0,
    products: 0,
  };
  private readonly locks: HeldLock[] = [];
  private readonly stores: StoreRow[] = [];
  /** The snapshots to show at the end, as their headers will be. */
  private readonly taken = new Map<string, Partial<SnapshotRow>>();
  /** This store's products so far: each one's hash and its id. */
  private hashes = new Map<string, string>();
  private keeperId: string | null = null;
  /** The store the file being read is said to be of. */
  private storeKey = '';
  private store: StoreRow | null = null;
  private current: Current | null = null;
  private products: { row: unknown; record: unknown }[] = [];
  private chars = 0;
  private collections: CollectionRow[] = [];
  private members: MembershipRow[] = [];

  constructor(
    private readonly db: StoreScanDb,
    private readonly onProducts: (products: number) => void,
  ) {}

  /** Before each store's file. */
  startStore(storeKey: string): void {
    this.storeKey = storeKey;
    this.store = null;
    this.hashes = new Map();
    this.keeperId = null;
  }

  async line(line: BackupLine, chars: number): Promise<void> {
    if (line.kind === 'store') {
      const store = readOrNull((value) => readStore(value, this.storeKey), line.row);
      if (this.store !== null || store === null) throw new NotABackup();
      this.store = store;
      this.stores.push(store);
      return;
    }
    if (this.store === null) throw new NotABackup();
    if (line.kind === 'snapshot') {
      await this.endSnapshot();
      await this.startSnapshot(line.row);
      return;
    }
    const { current } = this;
    if (current === null) throw new NotABackup();
    if (line.kind === 'product') this.products.push(line);
    else if (current.row !== null) this.takeListRow(current, line);
    this.chars += chars;
    const rows = this.products.length + this.collections.length + this.members.length;
    if (rows >= ROWS || this.chars >= CHARS) await this.flush(current);
  }

  async endStore(): Promise<void> {
    await this.endSnapshot();
  }

  /** Shows all of it at once. */
  async commit(): Promise<void> {
    const { counts } = this;
    const tx = this.db.transaction(['stores', 'snapshots'], 'readwrite');
    const stores = tx.objectStore('stores');
    const snapshots = tx.objectStore('snapshots');
    const gained = new Set<string>();
    for (const [id, shown] of this.taken) {
      const row = await snapshots.get(id);
      // Deleted in another window since.
      if (row === undefined) continue;
      await snapshots.put({ ...row, ...shown } as SnapshotRow);
      counts[row.kind === 'profile' ? 'visits' : 'loads'] += 1;
      gained.add(row.storeKey);
    }
    for (const store of this.stores) {
      const known = await stores.get(store.storeKey);
      if (known === undefined) gained.add(store.storeKey);
      await stores.put(merged(known, store));
    }
    await tx.done;
    counts.stores = gained.size;
  }

  /** Once it is over, whichever way: what is still hidden can go now. */
  release(): void {
    for (const lock of this.locks) lock.release();
  }

  private async startSnapshot(value: unknown): Promise<void> {
    const current: Current = {
      row: null,
      products: 0,
      members: 0,
      collections: new Set(),
      last: '',
      broken: false,
    };
    this.current = current;
    const row = readOrNull((one) => readSnapshot(one, this.storeKey), value);
    if (row === null) {
      this.counts.damaged += 1;
      return;
    }
    if (this.taken.has(row.id)) throw new NotABackup();
    if (!(await this.addHidden(row))) {
      this.counts.known += 1;
      return;
    }
    current.row = row;
  }

  /** False if a snapshot of that id is here. */
  private async addHidden(row: SnapshotRow): Promise<boolean> {
    const lock = await tryHold(snapshotLockName(row.id));
    if (lock === null) return false;
    if ((await this.db.getKey('snapshots', row.id)) !== undefined) {
      lock.release();
      return false;
    }
    this.locks.push(lock);
    await this.db.add('snapshots', { ...row, status: 'deleting' });
    return true;
  }

  private takeListRow(current: Current, line: BackupLine): void {
    if (current.row?.kind !== 'collection-list') throw new NotABackup();
    if (current.broken) return;
    const snapshotId = current.row.id;
    if (line.kind === 'collection') {
      const row = readOrNull(readCollectionRow, line.row);
      if (row !== null && row.collectionId > current.last && current.members === 0) {
        current.last = row.collectionId;
        current.collections.add(row.collectionId);
        this.collections.push({ snapshotId, ...row });
        return;
      }
    } else {
      const row = readOrNull(readMemberRow, line.row);
      if (row !== null && current.collections.has(row.collectionId)) {
        // A space sorts before every digit, so this keeps the order of the two ids.
        const key = `${row.collectionId} ${row.productId}`;
        if (current.members === 0 || key > current.last) {
          current.last = key;
          current.members += 1;
          this.members.push({ snapshotId, ...row });
          return;
        }
      }
    }
    current.broken = true;
  }

  private async endSnapshot(): Promise<void> {
    const { current } = this;
    if (current === null) return;
    await this.flush(current);
    this.current = null;
    if (current.row === null) return;
    const shown = this.shown(current, current.row);
    if (shown === null) this.counts.damaged += 1;
    else this.taken.set(current.row.id, shown);
  }

  /** The header's own fields again, saying what is really there; null if that can't be said. */
  private shown(current: Current, row: SnapshotRow): Partial<SnapshotRow> | null {
    if (row.kind === 'profile') return { status: row.status };
    if (row.kind === 'collection-list') return this.shownList(current, row);
    const missing = row.report.received - current.products;
    if (missing < 0) return null;
    this.counts.products += missing;
    return this.shownProducts(current, row, missing);
  }

  private shownList(current: Current, row: CollectionListSnapshotRow): Partial<SnapshotRow> | null {
    const whole =
      !current.broken &&
      current.collections.size === row.report.received &&
      current.members === (row.membership?.members ?? 0);
    return whole ? { status: row.status } : null;
  }

  /** A product left out is a gap like any other: nothing may read it as gone from the store (F13). */
  private shownProducts(
    { products }: Current,
    { status, report }: ProductsSnapshotRow,
    missing: number,
  ): Partial<SnapshotRow> {
    // What a check of the whole load found says nothing about what is left of it.
    const { check: _check, ...unchecked } = report;
    const told =
      missing === 0
        ? report
        : {
            ...unchecked,
            received: products,
            failedProducts: (report.failedProducts ?? 0) + missing,
          };
    return {
      status: status === 'complete' && !isComplete(told) ? 'incomplete' : status,
      report: told,
    };
  }

  private async flush(current: Current): Promise<void> {
    const { products, collections, members } = this;
    this.products = [];
    this.collections = [];
    this.members = [];
    this.chars = 0;
    if (products.length > 0) await this.saveProducts(current, products);
    if (collections.length > 0 || members.length > 0) {
      const tx = this.db.transaction(['collections', 'memberships'], 'readwrite');
      await Promise.all([
        ...collections.map((row) => tx.objectStore('collections').add(row)),
        ...members.map((row) => tx.objectStore('memberships').add(row)),
        tx.done,
      ]);
    }
  }

  private async saveProducts(
    current: Current,
    lines: readonly { row: unknown; record: unknown }[],
  ): Promise<void> {
    if (current.row?.kind === 'profile' || current.row?.kind === 'collection-list') {
      throw new NotABackup();
    }
    const read: ReadProduct[] = [];
    for (const product of await Promise.all(lines.map(readProduct))) {
      if (product === null) continue;
      const { row, record } = product;
      if (record !== null) this.hashes.set(row.hash, row.productId);
      // Named without its record: the file must have given it before.
      else if (this.hashes.get(row.hash) !== row.productId) continue;
      read.push(product);
    }
    if (current.row === null) await this.keep(read);
    else current.products += await this.addProducts(current, current.row.id, read);
    this.onProducts(lines.length);
  }

  /** Returns how many it saved. */
  private async addProducts(
    current: Current,
    snapshotId: string,
    products: readonly ReadProduct[],
  ): Promise<number> {
    const tx = this.db.transaction(['snapshotProducts', 'productRecords'], 'readwrite');
    const records = tx.objectStore('productRecords');
    const inOrder = products.filter(({ row }) => {
      const after = row.productId > current.last;
      if (after) current.last = row.productId;
      return after;
    });
    const saved = await Promise.all([
      ...inOrder.map(async ({ row, record }) => {
        if (record !== null) await records.put({ hash: row.hash, product: record });
        // Deleted in another window since, with the last load that held it.
        else if ((await records.getKey(row.hash)) === undefined) return 0;
        await tx.objectStore('snapshotProducts').add({ snapshotId, ...row });
        return 1;
      }),
      tx.done.then(() => 0),
    ]);
    return saved.reduce((sum, one) => sum + one, 0);
  }

  /**
   * The file gives a product once, with the first load that has it. When that load isn't taken, a later
   * one may still need it: it is kept with a snapshot that is never shown.
   */
  private async keep(products: readonly ReadProduct[]): Promise<void> {
    const lacking: ReadProduct[] = [];
    for (const product of products) {
      if (product.record === null) continue;
      if ((await this.db.getKey('productRecords', product.row.hash)) === undefined) {
        lacking.push(product);
      }
    }
    if (lacking.length === 0) return;
    if (this.keeperId === null) {
      this.keeperId = crypto.randomUUID();
      await this.addHidden(keeper(this.keeperId, this.storeKey));
    }
    const snapshotId = this.keeperId;
    const tx = this.db.transaction(['snapshotProducts', 'productRecords'], 'readwrite');
    await Promise.all([
      ...lacking.flatMap(({ row, record }) => [
        record === null
          ? undefined
          : tx.objectStore('productRecords').put({ hash: row.hash, product: record }),
        // By its hash: two loads can hold one product as it was at two times.
        tx.objectStore('snapshotProducts').put({ ...row, snapshotId, productId: row.hash }),
      ]),
      tx.done,
    ]);
  }
}

/** Null unless both can be read and the record is what its hash was made of (D43). */
async function readProduct({
  row: value,
  record: given,
}: {
  row: unknown;
  record: unknown;
}): Promise<ReadProduct | null> {
  const row = readOrNull(readProductRow, value);
  if (row === null) return null;
  if (given === undefined) return { row, record: null };
  const record = readOrNull(productRecord, given);
  const same =
    record !== null && record.id === row.productId && (await recordHash(record)) === row.hash;
  return same ? { row, record } : null;
}
