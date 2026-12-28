// Whether two saved loads can be compared, and what changed in one product between them (SRS F13
// "Change tracking"; docs/DESIGN.md §7.6). Only what a new visitor sees in the store counts, only what
// both loads could have seen, and never anything a load itself caused: another source's way of writing
// a price, a value enrichment filled in, a product a load with gaps may have missed.
import type { EnrichedField } from '../catalog/enrich';
import type { MembershipReport } from '../catalog/membership';
import type { ImageRecord, ProductRecord, ProductSource, VariantRecord } from '../catalog/record';
import { compareDecimal, isDecimal, variantOnSale } from '../model/definitions';

/** What of a load's header decides how it can be compared. */
interface LoadHeader {
  id: string;
  status: 'in-progress' | 'complete' | 'incomplete' | 'deleting';
  market: string;
  extensionVersion: string;
  startedAt: number;
  finishedAt: number;
}

export interface ComparedProducts extends LoadHeader {
  kind: 'catalog' | 'collection';
  currency: string | null;
  currencyConfirmed: boolean;
  source: readonly ProductSource[];
  collection?: { handle: string; id?: string };
  report: { variantsMayBeCut: readonly string[]; variantsUnread?: readonly string[] };
}

export interface ComparedList extends LoadHeader {
  kind: 'collection-list';
  /** Only a run that read which products each collection holds has one (F6 step 4). */
  membership?: Pick<MembershipReport, 'done'>;
}

export type ComparedLoad = ComparedProducts | ComparedList;

/** What isn't the same about how the two were loaded: said beside every change. */
export type LoadDifference = 'market' | 'source' | 'version';

/** How two loads are compared, the same for every product. */
export interface CompareRules {
  /** Loaded in the same way: a value only one of them has is then a change, not a gap. */
  alike: boolean;
  /**
   * What a product in only one of them means: it came or went (`sure`); or nothing, as a load had
   * gaps, or they looked in another market or another place.
   */
  presence: 'sure' | 'gaps' | 'other-way';
}

export type Comparability =
  | { kind: 'not-comparable'; why: 'currency' | 'other-data' }
  | {
      kind: 'comparable';
      differs: LoadDifference[];
      /** False: price changes are labelled "currency not confirmed". */
      currencyConfirmed: boolean;
      /** One began before the other was over, so there is no time between them. */
      overlap: boolean;
      rules: CompareRules;
      /**
       * Two collection lists: whether both read which products each collection holds, only one, or
       * neither. Compared only if both did (F13).
       */
      members?: 'both' | 'one' | 'none';
    };

/** A collection's `products.json` is the store's, for fewer products: the same reader (F6). */
const readerOf = (source: ProductSource): string =>
  source === 'collection-products.json' ? 'products.json' : source;

const readersOf = ({ source }: ComparedProducts): string =>
  [...new Set(source.map(readerOf))].sort().join();

export const isFinished = ({ status }: Pick<ComparedLoad, 'status'>): boolean =>
  status === 'complete' || status === 'incomplete';

/** Two loads of the same thing: the store's product list, one collection, or its collections (F13). */
export function sameData(a: ComparedLoad, b: ComparedLoad): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind !== 'collection' || b.kind !== 'collection') return true;
  const [one, other] = [a.collection, b.collection];
  if (one === undefined || other === undefined) return false;
  return one.id !== undefined && other.id !== undefined
    ? one.id === other.id
    : one.handle === other.handle;
}

/** Whether the list says which products each collection holds: its run is over (D77). */
export const readMembers = ({ membership }: ComparedList): boolean => membership?.done === true;

export function comparability(before: ComparedLoad, after: ComparedLoad): Comparability {
  if (!sameData(before, after)) return { kind: 'not-comparable', why: 'other-data' };
  const products =
    before.kind === 'collection-list' || after.kind === 'collection-list'
      ? null
      : ([before, after] as const);
  if (products !== null) {
    // Prices in two currencies say nothing about each other (R8).
    const [a, b] = products.map(({ currency }) => currency);
    if (a !== null && b !== null && a !== b) return { kind: 'not-comparable', why: 'currency' };
  }
  const differs: LoadDifference[] = [];
  if (before.market !== after.market) differs.push('market');
  if (products !== null && readersOf(products[0]) !== readersOf(products[1])) {
    differs.push('source');
  }
  if (before.extensionVersion !== after.extensionVersion) differs.push('version');
  const gaps = before.status !== 'complete' || after.status !== 'complete';
  const otherWay = differs.includes('market') || differs.includes('source');
  return {
    kind: 'comparable',
    differs,
    // A collection list holds no price.
    currencyConfirmed: products === null || products.every((one) => one.currencyConfirmed),
    overlap: after.startedAt < before.finishedAt,
    rules: {
      alike: differs.length === 0,
      presence: gaps ? 'gaps' : otherWay ? 'other-way' : 'sure',
    },
    ...(before.kind === 'collection-list' && after.kind === 'collection-list'
      ? { members: membersOf(before, after) }
      : {}),
  };
}

function membersOf(before: ComparedList, after: ComparedList): 'both' | 'one' | 'none' {
  const read = [before, after].filter(readMembers).length;
  return read === 2 ? 'both' : read === 1 ? 'one' : 'none';
}

/** Products of either load whose variants past 250 weren't read: one missing there means nothing. */
export const cutProducts = (...loads: Pick<ComparedProducts, 'report'>[]): Set<string> =>
  new Set(
    loads.flatMap(({ report }) => [...report.variantsMayBeCut, ...(report.variantsUnread ?? [])]),
  );

/** A saved product with how it was read (`db/browse.ts` gives this). */
export interface ComparedProduct {
  product: ProductRecord;
  row: { source: ProductSource; enriched?: { fields: readonly EnrichedField[] } };
}

/** A variant as a change names it. */
export interface ChangedVariant {
  id: string;
  name: string;
}

export type ValueField =
  | 'handle'
  | 'title'
  | 'vendor'
  | 'productType'
  | 'options'
  | 'publishedAt'
  | 'price'
  | 'compareAtPrice'
  | 'onSale'
  | 'available'
  | 'variantName'
  | 'sku'
  | 'barcode'
  | 'grams'
  | 'inventoryManagement'
  | 'requiresShipping'
  | 'taxable'
  /** A collection's: the store's own count of its products, a hint only (F6). */
  | 'productsCount';

export type Change =
  /** Null: none. Yes and no are `yes` and `no`. */
  | { field: ValueField; variant?: ChangedVariant; before: string | null; after: string | null }
  | { field: 'tags'; added: string[]; gone: string[] }
  | { field: 'images'; added: number; gone: number; replaced: number; moved: boolean }
  /** Only that it changed: text isn't compared in v1 (F13). */
  | { field: 'description' | 'variantOrder' | 'collectionImage' }
  /** How many products came into a collection, or left it. */
  | { field: 'membersAdded' | 'membersGone'; count: number }
  | { field: 'variantImage' | 'variantAdded' | 'variantGone'; variant: ChangedVariant };

export const variantName = (variant: VariantRecord): string =>
  variant.options.length > 0 ? variant.options.join(' / ') : (variant.title ?? '');

/** No compare-at price: none given, one that isn't a price, or the "0.00" stores leave behind. */
function compareAtOf({ compareAtPrice }: VariantRecord): string | null {
  if (compareAtPrice === undefined || !isDecimal(compareAtPrice)) return null;
  return compareDecimal(compareAtPrice, '0') === 0 ? null : compareAtPrice;
}

const sameAmount = (a: string | null, b: string | null): boolean =>
  a === null || b === null ? a === b : compareDecimal(a, b) === 0;

const yesNo = (value: boolean): string => (value ? 'yes' : 'no');

/** An image's file, which is the same whichever of the store's addresses names it. */
const fileOf = ({ src }: ImageRecord): string =>
  (src.split(/[?#]/, 1)[0] ?? '').split('/').at(-1) ?? '';

function imageChange(
  before: readonly ImageRecord[],
  after: readonly ImageRecord[],
  sameReader: boolean,
): Change | null {
  const left = new Set(before.keys());
  const find = (matches: (image: ImageRecord) => boolean): number | undefined => {
    for (const index of left) {
      const image = before[index];
      if (image !== undefined && matches(image)) return index;
    }
    return undefined;
  };
  // By id first, for all of them, then by file (F13): one read without ids would otherwise take
  // the place of another.
  const placeOf = new Map<ImageRecord, number>();
  const take = (image: ImageRecord, index: number | undefined): void => {
    if (index === undefined) return;
    left.delete(index);
    placeOf.set(image, index);
  };
  for (const image of after) {
    if (image.id !== undefined)
      take(
        image,
        find((other) => other.id === image.id),
      );
  }
  for (const image of after) {
    if (!placeOf.has(image))
      take(
        image,
        find((other) => fileOf(other) === fileOf(image)),
      );
  }
  let replaced = 0;
  let moved = false;
  let last = -1;
  for (const image of after) {
    const place = placeOf.get(image);
    if (place === undefined) continue;
    const old = before[place];
    if (sameReader && old !== undefined && fileOf(old) !== fileOf(image)) replaced += 1;
    if (place < last) moved = true;
    last = place;
  }
  const added = after.length - placeOf.size;
  if (added === 0 && left.size === 0 && replaced === 0 && !moved) return null;
  return { field: 'images', added, gone: left.size, replaced, moved };
}

/** Whether variants in both have changed places. Only `products.json` gives a place (V256). */
function orderChanged(pairs: readonly (readonly [VariantRecord, VariantRecord])[]): boolean {
  if (pairs.some(([a, b]) => a.position === undefined || b.position === undefined)) return false;
  const byNow = pairs.toSorted(([, a], [, b]) => (a.position ?? 0) - (b.position ?? 0));
  return byNow.some(([a], i) => i > 0 && (byNow[i - 1]?.[0].position ?? 0) > (a.position ?? 0));
}

/**
 * What changed in a product both loads have, product first, then its variants in the later load's
 * order; empty if nothing did. `updated_at` is never among it (F13), nor a value only one of the
 * two ways of loading gives.
 */
export function productChanges(
  before: ComparedProduct,
  after: ComparedProduct,
  { alike }: CompareRules,
  /** Its variants past 250 weren't read (`cutProducts`). */
  cut: boolean,
): Change[] {
  const changes: Change[] = [];
  const [old, now] = [before.product, after.product];
  const sameReader = readerOf(before.row.source) === readerOf(after.row.source);
  const bothMayBlank = alike && sameReader;

  const value = (
    field: ValueField,
    a: string | undefined,
    b: string | undefined,
    variant?: ChangedVariant,
  ): void => {
    if (!bothMayBlank && (a === undefined || b === undefined)) return;
    if ((a ?? '') === (b ?? '')) return;
    changes.push({
      field,
      ...(variant === undefined ? {} : { variant }),
      before: a === undefined || a === '' ? null : a,
      after: b === undefined || b === '' ? null : b,
    });
  };
  /** Left out unless both were enriched, or neither has a value from it (R290). */
  const fromEnriching = (field: EnrichedField): boolean =>
    [before, after].some(({ row }) => row.enriched?.fields.includes(field) === true) &&
    [before, after].some(({ row }) => row.enriched === undefined);

  value('handle', old.handle, now.handle);
  value('title', old.title, now.title);
  value('vendor', old.vendor, now.vendor);
  value('productType', old.productType, now.productType);
  const names = ({ options }: ProductRecord): string => options.map(({ name }) => name).join(' / ');
  value('options', names(old), names(now));
  // Moments, never text: one source writes them in UTC, another in the store's time zone (R270).
  const [then, since] = [Date.parse(old.publishedAt ?? ''), Date.parse(now.publishedAt ?? '')];
  if (Number.isFinite(then) && Number.isFinite(since) && then !== since) {
    value('publishedAt', old.publishedAt, now.publishedAt);
  }
  // Each source writes the same description in its own way.
  if (sameReader && (old.bodyHtml ?? '') !== (now.bodyHtml ?? '')) {
    changes.push({ field: 'description' });
  }
  const [oldTags, nowTags] = [new Set(old.tags), new Set(now.tags)];
  const added = [...nowTags].filter((tag) => !oldTags.has(tag));
  const gone = [...oldTags].filter((tag) => !nowTags.has(tag));
  if (added.length > 0 || gone.length > 0) changes.push({ field: 'tags', added, gone });
  const images = imageChange(old.images, now.images, sameReader);
  if (images !== null) changes.push(images);

  const was = new Map(old.variants.map((variant) => [variant.id, variant]));
  const pairs: [VariantRecord, VariantRecord][] = [];
  const comes: VariantRecord[] = [];
  for (const variant of now.variants) {
    const other = was.get(variant.id);
    if (other === undefined) comes.push(variant);
    else pairs.push([other, variant]);
    was.delete(variant.id);
  }
  if (sameReader && orderChanged(pairs)) changes.push({ field: 'variantOrder' });
  for (const [a, b] of pairs) {
    const variant = { id: b.id, name: variantName(b) };
    const [oldPrice, price] = [a.price ?? '', b.price ?? ''];
    if (isDecimal(oldPrice) && isDecimal(price)) {
      if (!sameAmount(oldPrice, price)) value('price', oldPrice, price, variant);
      const [wasOn, isOn] = [variantOnSale(a), variantOnSale(b)];
      if (wasOn !== isOn) value('onSale', yesNo(wasOn), yesNo(isOn), variant);
    }
    // Every source gives it, or says there is none.
    const [oldAmount, amount] = [compareAtOf(a), compareAtOf(b)];
    if (!sameAmount(oldAmount, amount)) {
      value('compareAtPrice', oldAmount ?? '', amount ?? '', variant);
    }
    if (a.available !== undefined && b.available !== undefined && a.available !== b.available) {
      value('available', yesNo(a.available), yesNo(b.available), variant);
    }
    value('variantName', variantName(a), variantName(b), variant);
    value('sku', a.sku, b.sku, variant);
    if (!fromEnriching('barcode')) value('barcode', a.barcode, b.barcode, variant);
    if (!fromEnriching('grams')) {
      value('grams', a.grams?.toString(), b.grams?.toString(), variant);
    }
    if (!fromEnriching('inventoryManagement')) {
      value('inventoryManagement', a.inventoryManagement, b.inventoryManagement, variant);
    }
    for (const field of ['requiresShipping', 'taxable'] as const) {
      const [x, y] = [a[field], b[field]];
      if (x !== undefined && y !== undefined) value(field, yesNo(x), yesNo(y), variant);
    }
    // GraphQL leaves a link to the first image out (D73), so another first image would show here.
    if (sameReader && before.row.source !== 'storefront-graphql' && a.imageId !== b.imageId) {
      changes.push({ field: 'variantImage', variant });
    }
  }
  if (!cut) {
    const named = (variant: VariantRecord): ChangedVariant => ({
      id: variant.id,
      name: variantName(variant),
    });
    for (const variant of comes) changes.push({ field: 'variantAdded', variant: named(variant) });
    for (const variant of was.values()) {
      changes.push({ field: 'variantGone', variant: named(variant) });
    }
  }
  return changes;
}
