// What changed in a store's collections between two lists (SRS F13 "Collections", F6; docs/DESIGN.md
// §7.6): each collection's own data, and which products it holds if both runs read that.
import { dayOf } from '../model/browse';
import type { CollectionRecord } from '../shopify/collections';
import type { MembershipReport } from '../catalog/membership';
import {
  CHANGE_GROUPS,
  groupOf,
  onlyIn,
  type ChangedItem,
  type ChangeGroup,
  type Comparison,
} from './changes';
import type { Change, CompareRules } from './compare';

/** The file an image's address names, which stays the same when only its version does not (R430). */
const fileOf = (src: string | undefined): string =>
  (src ?? '').split(/[?#]/, 1)[0]?.split('/').at(-1) ?? '';

/** What changed in a collection both lists have, without its products. */
export function collectionChanges(
  before: CollectionRecord,
  after: CollectionRecord,
  { alike }: CompareRules,
): Change[] {
  const changes: Change[] = [];
  const value = (
    field: 'handle' | 'title' | 'publishedAt' | 'productsCount',
    a: string | undefined,
    b: string | undefined,
  ): void => {
    if (!alike && (a === undefined || b === undefined)) return;
    if ((a ?? '') !== (b ?? '')) changes.push({ field, before: a || null, after: b || null });
  };
  value('handle', before.handle, after.handle);
  value('title', before.title, after.title);
  if ((before.descriptionHtml ?? '') !== (after.descriptionHtml ?? '')) {
    changes.push({ field: 'description' });
  }
  if (fileOf(before.imageSrc) !== fileOf(after.imageSrc))
    changes.push({ field: 'collectionImage' });
  value(
    'productsCount',
    before.productsCountReported?.toString(),
    after.productsCountReported?.toString(),
  );
  const [then, since] = [before, after].map(({ publishedAt }) => Date.parse(publishedAt ?? ''));
  if (Number.isFinite(then) && Number.isFinite(since) && then !== since) {
    value('publishedAt', before.publishedAt, after.publishedAt);
  }
  return changes;
}

/** A collection as a list holds it, in the list's order. */
export interface ListedOnce {
  collectionId: string;
  record: CollectionRecord;
}

/**
 * Whether a run read all of a collection's products (F6 step 4). It reads the list in its order, so
 * those it didn't reach are the last; one that isn't published lists none, which is all of them.
 */
export function membersRead(
  { membership }: { membership?: MembershipReport },
  { collectionId, listIndex }: { collectionId: string; listIndex: number },
): boolean {
  return (
    membership?.done === true &&
    listIndex < membership.collections - membership.notReached &&
    !membership.gaps.some((gap) => gap.collectionId === collectionId)
  );
}

/** The products that came into a collection and left it, by id. */
export interface MemberChanges {
  added: readonly string[];
  gone: readonly string[];
}

/** One collection of a comparison: in both lists, or in only one of them. */
export interface ComparedCollection {
  id: string;
  before: CollectionRecord | null;
  after: CollectionRecord | null;
  /** Its own changes, then those of what it holds. Empty for one that is in one list only. */
  changes: Change[];
}

/** Every collection of both lists: the later one's order, then those only in the earlier one. */
export function compareCollections(
  before: readonly ListedOnce[],
  after: readonly ListedOnce[],
  rules: CompareRules,
  members: (collectionId: string) => MemberChanges | undefined,
): ComparedCollection[] {
  const was = new Map(before.map(({ collectionId, record }) => [collectionId, record]));
  const compared = after.map(({ collectionId, record }): ComparedCollection => {
    const old = was.get(collectionId) ?? null;
    was.delete(collectionId);
    const { added = [], gone = [] } = members(collectionId) ?? {};
    return {
      id: collectionId,
      before: old,
      after: record,
      changes:
        old === null
          ? []
          : [
              ...collectionChanges(old, record, rules),
              ...(added.length === 0
                ? []
                : [{ field: 'membersAdded' as const, count: added.length }]),
              ...(gone.length === 0 ? [] : [{ field: 'membersGone' as const, count: gone.length }]),
            ],
    };
  });
  for (const [id, record] of was) compared.push({ id, before: record, after: null, changes: [] });
  return compared;
}

/** The counts and the list, as the panel shows them. `unsure`: see `Comparison.cut`. */
export function tallyCollections(
  compared: readonly ComparedCollection[],
  rules: CompareRules,
  unsure: number,
): Comparison {
  const items: ChangedItem[] = [];
  const counts: Comparison['counts'] = {};
  let same = 0;
  for (const { id, before, after, changes } of compared) {
    const record = after ?? before;
    if (record === null) continue;
    const parts = new Map<ChangeGroup, number>();
    if (before === null) parts.set(onlyIn('after', rules), 0);
    else if (after === null) parts.set(onlyIn('before', rules), 0);
    for (const change of changes) {
      parts.set(groupOf(change), 'count' in change ? change.count : 0);
    }
    if (parts.size === 0) {
      same += 1;
      continue;
    }
    for (const [group, n] of parts) {
      const known = (counts[group] ??= { items: 0, parts: 0 });
      known.items += 1;
      known.parts += n;
    }
    items.push({
      id,
      title: record.title ?? '',
      handle: record.handle,
      groups: CHANGE_GROUPS.filter((group) => parts.has(group)),
      ...(before === null || after === null
        ? { dates: { created: null, published: dayOf(record.publishedAt) } }
        : {}),
    });
  }
  return { items, counts, same, cut: unsure, unread: 0 };
}
