// What changed between two loads, product by product: which kinds of change each has, and how many
// of each there are (SRS F13 "Comparison output"; docs/DESIGN.md §7.6). Its own values are not kept
// here: 25,000 changed products have to fit in the panel (B8), and the one the user opens is
// compared again from the saved data. Two collection lists end in the same shape (`lists.ts`).
import { compareDecimal, productPrice, type PriceRange } from '../model/definitions';
import { dayOf } from '../model/browse';
import { productChanges, type Change, type ComparedProduct, type CompareRules } from './compare';

/** The kinds of change, in the order they are listed. */
export const CHANGE_GROUPS = [
  /** The product came or went; `only-…` when that can't be said of it (`CompareRules.presence`). */
  'added',
  'gone',
  'only-after',
  'only-before',
  'price-down',
  'price-up',
  'sale-started',
  'sale-ended',
  'compare-at',
  'unavailable',
  'available',
  'variants-added',
  'variants-gone',
  /** A collection's products, and the store's own count of them. */
  'members-added',
  'members-gone',
  'count',
  'handle',
  'title',
  'description',
  'tags',
  'images',
  /** The rest: vendor, type, SKU, barcode, weight and so on. */
  'details',
] as const;
export type ChangeGroup = (typeof CHANGE_GROUPS)[number];

export function groupOf(change: Change): ChangeGroup {
  switch (change.field) {
    case 'price':
      return (compareDecimal(change.after ?? '', change.before ?? '') ?? 0) < 0
        ? 'price-down'
        : 'price-up';
    case 'onSale':
      return change.after === 'yes' ? 'sale-started' : 'sale-ended';
    case 'compareAtPrice':
      return 'compare-at';
    case 'available':
      return change.after === 'yes' ? 'available' : 'unavailable';
    case 'variantAdded':
      return 'variants-added';
    case 'variantGone':
      return 'variants-gone';
    case 'membersAdded':
      return 'members-added';
    case 'membersGone':
      return 'members-gone';
    case 'productsCount':
      return 'count';
    case 'collectionImage':
      return 'images';
    case 'handle':
    case 'title':
    case 'description':
    case 'tags':
    case 'images':
      return change.field;
    default:
      return 'details';
  }
}

/** What it says of something that only one of the loads has. */
export const onlyIn = (
  side: 'before' | 'after',
  { presence }: Pick<CompareRules, 'presence'>,
): ChangeGroup =>
  presence === 'sure'
    ? side === 'after'
      ? 'added'
      : 'gone'
    : side === 'after'
      ? 'only-after'
      : 'only-before';

/** A product or a collection with changes, as the list shows it. */
export interface ChangedItem {
  id: string;
  /** Its title and handle in the later load, if it is there. Empty when the store gave none. */
  title: string;
  handle: string;
  /** In the order of `CHANGE_GROUPS`. */
  groups: ChangeGroup[];
  /** The product's price before and after, when a variant's changed. */
  price?: { before: PriceRange | null; after: PriceRange | null };
  /** In one load only: the store's own dates for it. */
  dates?: { created: string | null; published: string | null };
  /** Another product, with another id, came or went under the same handle (F13 "Matching"). */
  sameHandle?: true;
}

/**
 * How often one kind of change was found: in how many products or collections, and in how many of
 * their parts — a product's variants, a collection's products.
 */
export interface GroupCount {
  items: number;
  /** 0 for a change that is the item's own. */
  parts: number;
}

export interface Comparison {
  /** In the later load's order; those only in the earlier one after them, in its order. */
  items: ChangedItem[];
  counts: Partial<Record<ChangeGroup, GroupCount>>;
  /** In both loads, with nothing changed. */
  same: number;
  /**
   * In both, but not all of it was read, so what came or went there isn't told: a product's variants
   * past 250, or a collection's products.
   */
  cut: number;
  /** Products a load names but whose data couldn't be read. */
  unread: number;
}

interface Placed {
  /** Its place in the load it is listed by. */
  at: number;
  shown: ChangedItem;
}

/** Adds up a comparison as its products come, in any order. */
export class Tally {
  private readonly now: Placed[] = [];
  private readonly before: Placed[] = [];
  private readonly counts: Partial<Record<ChangeGroup, GroupCount>> = {};
  private same = 0;
  private cutProducts = 0;
  private unread = 0;

  constructor(
    private readonly rules: CompareRules,
    /** Products whose variants past 250 weren't read (`cutProducts`). */
    private readonly cut: ReadonlySet<string>,
  ) {}

  /** The same data in both: nothing to read. */
  addSame(n: number): void {
    this.same += n;
  }

  addUnread(n: number): void {
    this.unread += n;
  }

  /** A product both loads have; `at`: its place in the later one. */
  addBoth(before: ComparedProduct, after: ComparedProduct, at: number): void {
    const { product } = after;
    const cut = this.cut.has(product.id);
    const changes = productChanges(before, after, this.rules, cut);
    if (cut) this.cutProducts += 1;
    if (changes.length === 0) {
      this.same += 1;
      return;
    }
    const variants = new Map<ChangeGroup, Set<string>>();
    for (const change of changes) {
      const group = groupOf(change);
      const known = variants.get(group) ?? new Set();
      if ('variant' in change && change.variant !== undefined) known.add(change.variant.id);
      variants.set(group, known);
    }
    const groups = CHANGE_GROUPS.filter((group) => variants.has(group));
    for (const group of groups) this.count(group, variants.get(group)?.size ?? 0);
    const priced = variants.has('price-down') || variants.has('price-up');
    this.now.push({
      at,
      shown: {
        id: product.id,
        title: product.title ?? '',
        handle: product.handle,
        groups,
        ...(priced
          ? { price: { before: productPrice(before.product), after: productPrice(product) } }
          : {}),
      },
    });
  }

  /** A product only one of the loads has; `at`: its place there. */
  addOne(side: 'before' | 'after', { product }: ComparedProduct, at: number): void {
    const group = onlyIn(side, this.rules);
    this.count(group, 0);
    (side === 'after' ? this.now : this.before).push({
      at,
      shown: {
        id: product.id,
        title: product.title ?? '',
        handle: product.handle,
        groups: [group],
        dates: { created: dayOf(product.createdAt), published: dayOf(product.publishedAt) },
      },
    });
  }

  end(): Comparison {
    const ordered = (placed: Placed[]): ChangedItem[] =>
      placed.sort((a, b) => a.at - b.at).map(({ shown }) => shown);
    const [now, before] = [ordered(this.now), ordered(this.before)];
    // One came as another with its handle went: a product made again rather than a new one.
    const came = new Map(
      now.filter(({ dates }) => dates !== undefined).map((product) => [product.handle, product]),
    );
    for (const product of before) {
      const again = came.get(product.handle);
      if (again === undefined) continue;
      again.sameHandle = true;
      product.sameHandle = true;
    }
    return {
      items: [...now, ...before],
      counts: this.counts,
      same: this.same,
      cut: this.cutProducts,
      unread: this.unread,
    };
  }

  private count(group: ChangeGroup, parts: number): void {
    const known = (this.counts[group] ??= { items: 0, parts: 0 });
    known.items += 1;
    known.parts += parts;
  }
}
