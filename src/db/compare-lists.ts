// Two collection lists side by side (SRS F13 "Collections"; docs/DESIGN.md §7.6): their collections, and
// which products each holds where both runs read that. Membership rows say all of it in their keys, and
// the database keeps those in order, so both runs are read forward together, a step at a time.
import {
  compareCollections,
  membersRead,
  type ComparedCollection,
  type MemberChanges,
} from '../core/history/lists';
import type { CompareRules } from '../core/history/compare';
import type { NamedProduct } from '../core/export/changes';
import { collectionsOf } from './collections';
import { visibleSnapshot } from './history';
import { memberIdsOf } from './membership';
import type { StoreScanDb } from './open';
import type { CollectionListSnapshotRow, CollectionRow } from './schema';

/** Membership keys of each run read at once. */
export const MEMBER_STEP = 5000;

type MemberKey = [string, string, string];

/** One run's keys, a step at a time. */
class Members {
  private keys: MemberKey[] = [];
  private at = 0;
  private ended = false;

  constructor(
    private readonly db: StoreScanDb,
    private readonly snapshotId: string,
  ) {}

  get next(): MemberKey | undefined {
    return this.keys[this.at];
  }

  take(): void {
    this.at += 1;
  }

  /** Has the next key ready if there is one. The number of keys it had to read for that. */
  async ready(): Promise<number> {
    if (this.ended || this.next !== undefined) return 0;
    const from = this.keys.at(-1) ?? [this.snapshotId];
    this.keys = await this.db.getAllKeys(
      'memberships',
      IDBKeyRange.bound(from, [this.snapshotId, []], true),
      MEMBER_STEP,
    );
    this.at = 0;
    this.ended = this.keys.length < MEMBER_STEP;
    return this.keys.length;
  }
}

/** By collection, then by product: the order the keys have. */
const compareKeys = (a: MemberKey, b: MemberKey): number =>
  a[1] === b[1] ? (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0) : a[1] < b[1] ? -1 : 1;

/** The products that came into each collection or left it; a collection nothing moved in isn't here. */
async function memberChanges(
  db: StoreScanDb,
  beforeId: string,
  afterId: string,
  read: ReadonlySet<string>,
  onRead: (keys: number) => void,
): Promise<Map<string, { added: string[]; gone: string[] }>> {
  const [before, after] = [new Members(db, beforeId), new Members(db, afterId)];
  const found = new Map<string, { added: string[]; gone: string[] }>();
  const note = ([, collectionId, productId]: MemberKey, to: 'added' | 'gone'): void => {
    if (!read.has(collectionId)) return;
    const known = found.get(collectionId) ?? { added: [], gone: [] };
    known[to].push(productId);
    found.set(collectionId, known);
  };
  for (;;) {
    const keys = await Promise.all([before.ready(), after.ready()]);
    if (keys[0] + keys[1] > 0) onRead(keys[0] + keys[1]);
    if (before.next === undefined && after.next === undefined) return found;
    // Until one of the steps is used up and may have more.
    do {
      const [a, b] = [before.next, after.next];
      const order = a === undefined ? 1 : b === undefined ? -1 : compareKeys(a, b);
      if (order <= 0) before.take();
      if (order >= 0) after.take();
      if (order < 0 && a !== undefined) note(a, 'gone');
      if (order > 0 && b !== undefined) note(b, 'added');
    } while (before.next !== undefined && after.next !== undefined);
  }
}

export interface ComparedLists {
  collections: ComparedCollection[];
  members: ReadonlyMap<string, MemberChanges>;
  /** In both lists, but not all of its products were read in both. */
  unsure: number;
}

const asListed = (rows: readonly CollectionRow[]) =>
  rows.map(({ collectionId, record }) => ({ collectionId, record }));

/** The caller holds both lists' snapshot locks. `onRead`: entries of both read since the last call. */
export async function compareLists(
  db: StoreScanDb,
  before: CollectionListSnapshotRow,
  after: CollectionListSnapshotRow,
  rules: CompareRules,
  onRead: (entries: number) => void,
): Promise<ComparedLists> {
  const [was, now] = await Promise.all([collectionsOf(db, before.id), collectionsOf(db, after.id)]);
  onRead(was.length + now.length);
  let members: Awaited<ReturnType<typeof memberChanges>> = new Map();
  let unsure = 0;
  if (before.membership?.done === true && after.membership?.done === true) {
    const readBefore = new Set(
      was.filter((row) => membersRead(before, row)).map(({ collectionId }) => collectionId),
    );
    const inBoth = new Set(was.map(({ collectionId }) => collectionId));
    const read = new Set<string>();
    for (const row of now) {
      if (!inBoth.has(row.collectionId)) continue;
      if (readBefore.has(row.collectionId) && membersRead(after, row)) read.add(row.collectionId);
      else unsure += 1;
    }
    members = await memberChanges(db, before.id, after.id, read, onRead);
  }
  const collections = compareCollections(asListed(was), asListed(now), rules, (id) =>
    members.get(id),
  );
  return { collections, members, unsure };
}

/** One collection in both lists, with the products that moved; null if neither has it any more. */
export async function compareOneCollection(
  db: StoreScanDb,
  before: CollectionListSnapshotRow,
  after: CollectionListSnapshotRow,
  collectionId: string,
  rules: CompareRules,
): Promise<{ compared: ComparedCollection; members: MemberChanges | 'unread' | null } | null> {
  const [was, now] = await Promise.all(
    [before, after].map(({ id }) => db.get('collections', [id, collectionId])),
  );
  let members: MemberChanges | 'unread' | null = null;
  const bothRuns = before.membership?.done === true && after.membership?.done === true;
  if (bothRuns && was !== undefined && now !== undefined) {
    if (membersRead(before, was) && membersRead(after, now)) {
      const [old, current] = await Promise.all([
        memberIdsOf(db, before.id, collectionId),
        memberIdsOf(db, after.id, collectionId),
      ]);
      const [inOld, inCurrent] = [new Set(old), new Set(current)];
      members = {
        added: current.filter((id) => !inOld.has(id)),
        gone: old.filter((id) => !inCurrent.has(id)),
      };
    } else members = 'unread';
  }
  const [compared] = compareCollections(
    was === undefined ? [] : asListed([was]),
    now === undefined ? [] : asListed([now]),
    rules,
    () => (members === 'unread' ? undefined : (members ?? undefined)),
  );
  return compared === undefined ? null : { compared, members };
}

/** Products read per transaction to name them. */
const NAMES_STEP = 500;

/**
 * Products by name, from the store's saved product lists, the newest first: a membership run keeps
 * only ids (D77), and a product that left may be in an older list only. What none has stays an id.
 */
export class ProductNames {
  private readonly known = new Map<string, NamedProduct>();
  private lists: Promise<string[]> | null = null;

  constructor(
    private readonly db: StoreScanDb,
    private readonly storeKey: string,
  ) {}

  async of(ids: readonly string[]): Promise<NamedProduct[]> {
    this.lists ??= this.listIds();
    let missing = ids.filter((id) => !this.known.has(id));
    for (const listId of await this.lists) {
      if (missing.length === 0) break;
      for (let at = 0; at < missing.length; at += NAMES_STEP) {
        await this.read(listId, missing.slice(at, at + NAMES_STEP));
      }
      missing = missing.filter((id) => !this.known.has(id));
    }
    for (const id of missing) this.known.set(id, { id });
    return ids.map((id) => this.known.get(id) ?? { id });
  }

  private async read(listId: string, ids: readonly string[]): Promise<void> {
    const tx = this.db.transaction(['snapshotProducts', 'productRecords'], 'readonly');
    await Promise.all(
      ids.map(async (id) => {
        const row = await tx.objectStore('snapshotProducts').get([listId, id]);
        if (row === undefined) return;
        const record = await tx.objectStore('productRecords').get(row.hash);
        if (record === undefined) return;
        const { handle, title } = record.product;
        this.known.set(id, { id, handle, ...(title === undefined ? {} : { title }) });
      }),
    );
    await tx.done;
  }

  private async listIds(): Promise<string[]> {
    const rows = await this.db.getAllFromIndex(
      'snapshots',
      'storeKindFinished',
      IDBKeyRange.bound(
        [this.storeKey, 'catalog', -Infinity],
        [this.storeKey, 'catalog', Infinity],
      ),
    );
    const now = Date.now();
    return rows
      .filter((row) => visibleSnapshot(row, now))
      .map(({ id }) => id)
      .reverse();
  }
}
