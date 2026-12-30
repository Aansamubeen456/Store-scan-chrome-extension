// The product list's statistics (SRS F7 "Stats panel"), over whichever rows the list shows. A price is
// the product's own, its lowest variant price; the lowest and highest are the store's exact text, and
// only a median between two prices is worked out (F7 allows that on the screen, never in a file).
import { TITLES, tallyOf, type BrowseItem, type Tally } from './browse';

/** How many vendors, types and tags are listed. */
export const STATS_TOP = 10;

export interface Top {
  /** The commonest first, with how many products have each. */
  values: [string, number][];
  /** How many more there are. */
  more: number;
  /** Products that have none. */
  without: number;
}

export interface ProductStats {
  products: number;
  /** Null when no product has a price. */
  price: { low: string; median: string; high: string } | null;
  withoutPrice: number;
  onSale: number;
  notAvailable: number;
  /** Products the store says nothing of: neither available nor not. */
  availabilityUnknown: number;
  vendors: Top;
  productTypes: Top;
  tags: Top;
  /** Every month from the first with a product to the last, by the store's own dates. */
  created: { months: { month: string; count: number }[]; undated: number };
}

const placesOf = (price: string): number => price.length - `${price}.`.indexOf('.') - 1;

/** The median: the store's own text, or halfway between two prices with as many decimals as they have. */
function medianOf(sorted: readonly { text: string; value: number }[]): string | null {
  const above = sorted[Math.floor(sorted.length / 2)];
  const below = sorted[Math.ceil(sorted.length / 2) - 1];
  if (above === undefined || below === undefined) return null;
  if (above.value === below.value) return below.text;
  const places = Math.max(placesOf(above.text), placesOf(below.text), 0);
  return ((above.value + below.value) / 2).toFixed(places);
}

function priceStats(items: readonly BrowseItem[]): ProductStats['price'] {
  const prices = items
    .flatMap(({ price, priceSort }) =>
      price === null || priceSort === null ? [] : [{ text: price.min, value: priceSort }],
    )
    .sort((a, b) => a.value - b.value);
  const [low, median, high] = [prices[0]?.text, medianOf(prices), prices.at(-1)?.text];
  return low === undefined || median === null || high === undefined ? null : { low, median, high };
}

function topOf({ counts, without }: Tally): Top {
  const values = [...counts].sort(
    ([a, x], [b, y]) => y - x || TITLES.compare(a, b) || (a < b ? -1 : 1),
  );
  return {
    values: values.slice(0, STATS_TOP),
    more: Math.max(0, values.length - STATS_TOP),
    without,
  };
}

/** `YYYY-MM` of a day the store can mean: a date of another century is a slip, not a month to draw. */
const MONTH = /^20\d{2}-(?:0[1-9]|1[0-2])/;

/**
 * The earliest day a product was created on, by the store's own dates (F2 "oldest product date"); null
 * when no product has a day the store can mean.
 */
export function oldestCreated(items: readonly BrowseItem[]): string | null {
  let oldest: string | null = null;
  for (const { createdDay: day } of items) {
    if (day === null || (oldest !== null && day >= oldest)) continue;
    if (MONTH.test(day) && !Number.isNaN(Date.parse(day))) oldest = day;
  }
  return oldest;
}

function createdStats(items: readonly BrowseItem[]): ProductStats['created'] {
  const counts = new Map<string, number>();
  let undated = 0;
  for (const { createdDay } of items) {
    const month = MONTH.exec(createdDay ?? '')?.[0];
    if (month === undefined) undated += 1;
    else counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  const months: ProductStats['created']['months'] = [];
  const named = [...counts.keys()].sort();
  const [first, last] = [named[0], named.at(-1)];
  if (first !== undefined && last !== undefined) {
    let [year, month] = first.split('-').map(Number) as [number, number];
    for (let name = first; name <= last;) {
      months.push({ month: name, count: counts.get(name) ?? 0 });
      [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
      name = `${year}-${String(month).padStart(2, '0')}`;
    }
  }
  return { months, undated };
}

export function statsOf(items: readonly BrowseItem[]): ProductStats {
  const having = (test: (item: BrowseItem) => boolean): number => items.filter(test).length;
  const { vendors, productTypes, tags } = tallyOf(items);
  return {
    products: items.length,
    price: priceStats(items),
    withoutPrice: having(({ price }) => price === null),
    onSale: having(({ onSale }) => onSale),
    notAvailable: having(({ availability }) => availability === 'not-available'),
    availabilityUnknown: having(({ availability }) => availability === 'unknown'),
    vendors: topOf(vendors),
    productTypes: topOf(productTypes),
    tags: topOf(tags),
    created: createdStats(items),
  };
}
