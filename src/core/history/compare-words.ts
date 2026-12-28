// What a comparison says in words, the same on the screen, in the file and in its report (SRS F13).
import { STRINGS } from '../../shared/strings';
import type { ChangeGroup, GroupCount } from './changes';
import type { Comparability, ComparedLoad, CompareRules } from './compare';

const W = STRINGS.compare;

/** What the words depend on besides the change. */
export interface ChangeWords {
  /**
   * What the loads hold: the store's products, one collection's — a product comes into it, and isn't
   * newly public — or the store's collections.
   */
  of: 'products' | 'collection' | 'collections';
  /** Null: not confirmed for one of the loads, which every price then says. */
  currency: string | null;
  presence: CompareRules['presence'];
}

type Comparable = Extract<Comparability, { kind: 'comparable' }>;

export const wordsOf = (
  after: ComparedLoad,
  { currencyConfirmed, rules: { presence } }: Comparable,
): ChangeWords => ({
  of:
    after.kind === 'collection-list'
      ? 'collections'
      : after.kind === 'collection'
        ? 'collection'
        : 'products',
  currency: after.kind !== 'collection-list' && currencyConfirmed ? after.currency : null,
  presence,
});

export function groupText(group: ChangeGroup, { of, presence }: ChangeWords): string {
  switch (group) {
    case 'added':
      return of === 'collection' ? W.groups.inCollection : W.groups.added;
    case 'gone':
      return of === 'collection' ? W.groups.outOfCollection : W.groups.gone;
    case 'only-after':
      return presence === 'gaps' ? W.groups.notSeenBefore : W.groups.onlyAfter;
    case 'only-before':
      return presence === 'gaps' ? W.groups.notSeenAfter : W.groups.onlyBefore;
    case 'images':
      return of === 'collections' ? W.groups.image : W.groups.images;
    default:
      return W.groups[group];
  }
}

/** "Price lower: 6 products, 7 variants". */
export const countText = (name: string, { items, parts }: GroupCount, { of }: ChangeWords) =>
  of === 'collections'
    ? W.countCollections(name, items, parts)
    : W.countProducts(name, items, parts);

export const summaryText = (
  { items, same }: { items: ArrayLike<unknown>; same: number },
  { of }: ChangeWords,
): string =>
  of === 'collections'
    ? W.summaryCollections(items.length, same)
    : W.summaryProducts(items.length, same);

export const cutText = (n: number, { of }: ChangeWords): string =>
  of === 'collections' ? W.cutCollections(n) : W.cut(n);

/** What holds for every change: when it happened, and why some of it may mean nothing. */
export function comparisonNotes(
  before: ComparedLoad,
  after: ComparedLoad,
  { differs, currencyConfirmed, overlap, rules, members }: Comparable,
  time: (at: number) => string,
): string[] {
  const lists = after.kind === 'collection-list';
  const notes = [overlap ? W.overlap : W.window(time(before.finishedAt), time(after.startedAt))];
  for (const what of differs) {
    if (what === 'source') notes.push(W.differs.source);
    else if (what === 'market') {
      notes.push((lists ? W.differs.marketLists : W.differs.market)(before.market, after.market));
    } else notes.push(W.differs.version(before.extensionVersion, after.extensionVersion));
  }
  if (rules.presence === 'gaps') {
    const gaps = lists ? W.gapsLists : W.gaps;
    notes.push(gaps(before.status !== 'complete', after.status !== 'complete'));
  }
  if (!currencyConfirmed) notes.push(W.currency);
  if (members === 'one' || members === 'none') notes.push(W.members[members]);
  return notes;
}
