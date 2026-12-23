// The Shopify import CSV's optional "Collection" column (SRS F6 "Migration warnings", F14; docs/
// DESIGN.md §8.3): Shopify takes one collection for each product, so a rule picks it from the ones
// that list the product. Which those are comes from a finished membership run (F6 step 4).
import type { CollectionsListReport } from '../catalog/collections';
import { isMembershipComplete, type MembershipReport } from '../catalog/membership';
import type { Settings } from '../settings/schema';
import { nameIn, type Named } from './named';

export type PlacingRule = Exclude<Settings['collectionColumn'], 'none'>;

/** The membership run the column is filled from: its list snapshot's header (§7.2). */
export interface PlacingRun {
  id: string;
  finishedAt: number;
  report: CollectionsListReport;
  membership?: MembershipReport;
}

/** A collection as the run read it. */
export interface PlacingCollection {
  id: string;
  handle: string;
  title: string;
  /** How many products it was found to list, not the store's own count: that is a hint only. */
  products: number;
}

/** Each product's collection, by product id; none for a product no collection lists. */
export type Placing = ReadonlyMap<string, PlacingCollection>;

/** Every collection was read in full: only then is the rule's choice sure. */
export const isPlacingComplete = ({ report, membership }: PlacingRun): boolean =>
  membership !== undefined && isMembershipComplete(report, membership);

// One order on every computer: the same data always gives the same file.
const TITLES = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * The collections in the order they claim products, each product going to the first that lists it:
 * the store's own order, or the smallest first and equal ones by name (SRS R62). The column holds a
 * collection's name, so one without a name can't be written.
 */
export function placingOrder(
  collections: readonly PlacingCollection[],
  rule: PlacingRule,
): PlacingCollection[] {
  const named = collections.filter(({ title }) => title.trim() !== '');
  return rule === 'firstFound'
    ? named
    : named.sort((a, b) => a.products - b.products || TITLES.compare(a.title, b.title));
}

/** What the column holds in one export, for its report. */
export interface PlacedCounts {
  /** Each collection written, by its id; `products` counts the ones in this file. */
  used: Map<string, PlacingCollection>;
  /** Products no collection lists: their cell is blank. */
  none: Named;
}

export function countPlaced(
  counts: PlacedCounts,
  handle: string,
  collection: PlacingCollection | undefined,
): void {
  if (collection === undefined) return nameIn(counts.none, handle);
  const products = (counts.used.get(collection.id)?.products ?? 0) + 1;
  counts.used.set(collection.id, { ...collection, products });
}

/** Names that several of the used collections share: an import makes one collection of them. */
export function sharedNames({ used }: PlacedCounts): { title: string; handles: string[] }[] {
  const byName = new Map<string, string[]>();
  for (const { title, handle } of used.values()) {
    const name = title.trim();
    byName.set(name, [...(byName.get(name) ?? []), handle]);
  }
  return [...byName].flatMap(([title, handles]) =>
    handles.length > 1 ? [{ title, handles }] : [],
  );
}
