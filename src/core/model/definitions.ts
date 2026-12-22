// What a price, a sale, a discount and "available to buy" mean (SRS F7 definitions; docs/DESIGN.md
// §8.4): the list, its filters, the stats and the exports all use these, so a file and the screen
// always agree. Prices stay the store's exact decimal strings (D38); comparing them is exact, digit
// by digit. Floating-point numbers come in only for sorting and for a discount shown on screen.
import type { ProductRecord, VariantRecord } from '../catalog/record';

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** Whether `text` is a plain non-negative decimal (`1500`, `64.80`), as prices are written. */
export function isDecimal(text: string): boolean {
  return DECIMAL.test(text);
}

/**
 * Compares two non-negative decimal strings exactly: negative if `a` < `b`, 0 if equal (`"1500"`
 * equals `"1500.00"`), positive if greater; null if either isn't a plain decimal.
 */
export function compareDecimal(a: string, b: string): number | null {
  const left = DECIMAL.exec(a);
  const right = DECIMAL.exec(b);
  if (left === null || right === null) return null;
  const whole = (digits: string): string => digits.replace(/^0+(?=\d)/, '');
  const [aWhole, bWhole] = [whole(left[1] ?? '0'), whole(right[1] ?? '0')];
  if (aWhole.length !== bWhole.length) return aWhole.length - bWhole.length;
  if (aWhole !== bWhole) return aWhole < bWhole ? -1 : 1;
  const places = Math.max(left[2]?.length ?? 0, right[2]?.length ?? 0);
  const aPart = (left[2] ?? '').padEnd(places, '0');
  const bPart = (right[2] ?? '').padEnd(places, '0');
  return aPart === bPart ? 0 : aPart < bPart ? -1 : 1;
}

/** A variant's price if it is a plain decimal; anything else counts as no price. */
function priceOf(variant: VariantRecord): string | null {
  return variant.price !== undefined && isDecimal(variant.price) ? variant.price : null;
}

/** The product's prices: the lowest variant price, and the highest for the range ("20–45"). */
export interface PriceRange {
  min: string;
  max: string;
}

/** The product price (F7): the lowest variant price, with the highest beside it; null if none. */
export function productPrice(product: ProductRecord): PriceRange | null {
  let range: PriceRange | null = null;
  for (const variant of product.variants) {
    const price = priceOf(variant);
    if (price === null) continue;
    if (range === null) {
      range = { min: price, max: price };
      continue;
    }
    if ((compareDecimal(price, range.min) ?? 0) < 0) range.min = price;
    if ((compareDecimal(price, range.max) ?? 0) > 0) range.max = price;
  }
  return range;
}

/**
 * On sale (F7): compare-at > price > 0. A compare-at of "0.00", an empty one, or one no higher than
 * the price is not a sale — stores leave all three behind.
 */
export function variantOnSale(variant: VariantRecord): boolean {
  const price = priceOf(variant);
  const compareAt = variant.compareAtPrice;
  if (price === null || compareAt === undefined || !isDecimal(compareAt)) return false;
  return (compareDecimal(price, '0') ?? 0) > 0 && (compareDecimal(compareAt, price) ?? 0) > 0;
}

/** A variant's discount, (compare-at − price) / compare-at, as a fraction; null if not on sale. */
export function variantDiscount(variant: VariantRecord): number | null {
  if (!variantOnSale(variant)) return null;
  const price = Number(variant.price);
  const compareAt = Number(variant.compareAtPrice);
  return (compareAt - price) / compareAt;
}

/** A discount as shown and exported: whole percent, so a file and the screen agree (F7, F8). */
export const discountPercent = (fraction: number): number => Math.round(fraction * 100);

export function productOnSale(product: ProductRecord): boolean {
  return product.variants.some(variantOnSale);
}

/** A product's discount (F7): its highest variant discount; null if no variant is on sale. */
export function productDiscount(product: ProductRecord): number | null {
  let best: number | null = null;
  for (const variant of product.variants) {
    const discount = variantDiscount(variant);
    if (discount !== null && (best === null || discount > best)) best = discount;
  }
  return best;
}

/**
 * Shopify's `available` flag, read as F7 defines it: true when stock is tracked and present, or the
 * store sells when out of stock, or stock isn't tracked — so "available to buy", never "in stock".
 * `unknown` when no variant carries the flag.
 */
export type Availability = 'available' | 'not-available' | 'unknown';

export function productAvailability(product: ProductRecord): Availability {
  if (product.variants.some((variant) => variant.available === true)) return 'available';
  if (product.variants.some((variant) => variant.available === false)) return 'not-available';
  return 'unknown';
}

/**
 * Whether a price lies within the bounds, both included; an empty bound is open. A bound that isn't
 * a plain decimal is ignored (the panel says so).
 */
export function priceWithin(price: string, min: string, max: string): boolean {
  if (min !== '' && isDecimal(min) && (compareDecimal(price, min) ?? -1) < 0) return false;
  if (max !== '' && isDecimal(max) && (compareDecimal(price, max) ?? 1) > 0) return false;
  return true;
}
