// Variants past 250 (SRS F5 step 2b, F5-FB; docs/DESIGN.md §6.2, §6.3): Shopify's product list and each
// product's `.js` stop at 250 variants without saying so. A product listed with exactly 250 is asked for
// at the Storefront API, whose pages go on to the last one. Only what the list lacks is added; the 250 it
// gave stay as they are. Pure: `app/asking-load.ts` makes the requests.
import { VARIANT_PAGES_MAX } from '../../shared/limits';
import { DEFAULT_MARKET, withoutFallbackImage, type GraphqlMarket } from '../shopify/graphql';
import { askFor, mustAsk, type AskingCursor, type FallbackAsk } from './asking';
import type { CatalogStop } from './load';
import type { ProductRecord, VariantRecord } from './record';

export interface VariantsCursor extends AskingCursor {
  /** Products listed with exactly 250 variants and not read further (F5 step 2b). */
  variantsMayBeCut: string[];
  /** Of those, the ones still to be asked for; null until every product is listed. */
  variantsToRead: string[] | null;
  /** Products whose variants past 250 were read and added. */
  variantsRead: number;
}

export const NO_VARIANTS_READ = {
  variantsMayBeCut: [] as string[],
  variantsToRead: null,
  variantsRead: 0,
};

/** The list came to its end, whole or at Shopify's own limit: the store still answers. */
const LIST_READ: readonly CatalogStop[] = ['last-page', 'page-cap', 'ignored-paging'];

/** Whether products are left whose further variants the load is still to ask for. */
export function variantsPending(cursor: {
  stop: CatalogStop | null;
  variantsMayBeCut?: readonly string[];
  variantsToRead?: readonly string[] | null;
}): boolean {
  if (cursor.stop === null || !LIST_READ.includes(cursor.stop)) return false;
  return (cursor.variantsToRead ?? cursor.variantsMayBeCut ?? []).length > 0;
}

/**
 * The question before the next product, or null when none is needed: at least two requests each, and
 * never more for one product than its 2,048 variants take.
 */
export function askForVariants(cursor: VariantsCursor, askAbove: number): FallbackAsk | null {
  const products = (cursor.variantsToRead ?? []).length;
  const least = products * 2;
  if (!mustAsk(cursor, Math.max(least, VARIANT_PAGES_MAX), askAbove)) return null;
  return { ...askFor(cursor, 'variants', least, null), products };
}

/**
 * Whose prices to ask for, best guess first (§6.3): under a market's address the visit's country, which
 * that address is for; at the root the store's default market, then the visit's country, in which the
 * list's prices may have been answered. The answer is used only when it repeats the list's own prices.
 */
export function variantMarkets(
  prefix: string,
  visit: GraphqlMarket | undefined,
): readonly GraphqlMarket[] {
  if (visit === undefined) return [DEFAULT_MARKET];
  // At the root the names are in the store's own language, whatever the visit's is.
  return prefix === '/' ? [DEFAULT_MARKET, { ...visit, language: null }] : [visit];
}

/** `"15"`, `"15.0"` and `"15.00"` are one amount, compared digit by digit (R270). */
function amountOf(price: string): string {
  const [whole = '', fraction = ''] = price.split('.');
  const digits = fraction.replace(/0+$/, '');
  return digits === '' ? whole : `${whole}.${digits}`;
}

/** An amount as this product's list writes it: without decimals when none of its prices has any. */
const inStyleOf = (price: string, whole: boolean): string =>
  whole && /^\d+\.0+$/.test(price) ? price.replace(/\.0+$/, '') : price;

export type MoreVariants =
  /** Every variant is in the record now; `added` 0: it has exactly 250. */
  | { kind: 'complete'; record: ProductRecord; added: number }
  /** The API's prices or option names aren't the list's: another market's, so nothing is taken (P1). */
  | { kind: 'other-market' }
  /** A variant the list has is gone from the API: the product changed since. */
  | { kind: 'changed' };

/**
 * Whether the variants read so far say what the list says of the same ones: the currency, the price and
 * the option values, which a market's address may translate. Asked after each page, so that a market
 * that isn't the list's costs one request.
 */
export function sameMarket(
  record: ProductRecord,
  currency: string | null,
  read: { variants: readonly VariantRecord[]; currencies: readonly string[] },
): boolean {
  const currencies = new Set(read.currencies);
  if (currencies.size > 1) return false;
  if (currency !== null && currencies.size === 1 && !currencies.has(currency)) return false;
  const listed = new Map(record.variants.map((variant) => [variant.id, variant]));
  return read.variants.every((variant) => {
    const known = listed.get(variant.id);
    if (known === undefined) return true;
    if (known.options.length !== variant.options.length) return false;
    if (known.options.some((value, at) => value !== variant.options[at])) return false;
    if (known.price === undefined || variant.price === undefined) {
      return known.price === variant.price;
    }
    return amountOf(known.price) === amountOf(variant.price);
  });
}

/**
 * Adds the variants the list lacks. The API must repeat every variant the list gave, in the same
 * currency, at the same prices and with the same option values: then those past 250 are what the list
 * would have said.
 */
export function addVariants(
  record: ProductRecord,
  currency: string | null,
  read: { variants: readonly VariantRecord[]; currencies: readonly string[] },
): MoreVariants {
  if (!sameMarket(record, currency, read)) return { kind: 'other-market' };
  const byId = new Map(read.variants.map((variant) => [variant.id, variant]));
  if (record.variants.some((variant) => !byId.has(variant.id))) return { kind: 'changed' };

  const known = new Set(record.variants.map((variant) => variant.id));
  const prices = record.variants.flatMap((variant) => variant.price ?? []);
  const whole = prices.length > 0 && prices.every((price) => !price.includes('.'));
  const first = record.images[0]?.id;
  const added = read.variants
    .filter((variant) => !known.has(variant.id))
    .map((raw) => {
      const variant = { ...withoutFallbackImage(raw, first) };
      if (variant.price !== undefined) variant.price = inStyleOf(variant.price, whole);
      if (variant.compareAtPrice !== undefined) {
        variant.compareAtPrice = inStyleOf(variant.compareAtPrice, whole);
      }
      return variant;
    });
  if (added.length === 0) return { kind: 'complete', record, added: 0 };
  const images = record.images.map((image) => {
    const more = added.flatMap((variant) =>
      image.id !== undefined &&
      variant.imageId === image.id &&
      !image.variantIds.includes(variant.id)
        ? [variant.id]
        : [],
    );
    return more.length === 0 ? image : { ...image, variantIds: [...image.variantIds, ...more] };
  });
  return {
    kind: 'complete',
    record: { ...record, variants: [...record.variants, ...added], images },
    added: added.length,
  };
}

/** The next product is settled: `complete`, or kept with its 250 and still marked. */
export function settleVariants<C extends VariantsCursor>(
  cursor: C,
  productId: string,
  result: 'added' | 'whole' | 'unread',
): C {
  return {
    ...cursor,
    variantsToRead: (cursor.variantsToRead ?? []).filter((id) => id !== productId),
    variantsMayBeCut:
      result === 'unread'
        ? cursor.variantsMayBeCut
        : cursor.variantsMayBeCut.filter((id) => id !== productId),
    variantsRead: cursor.variantsRead + (result === 'added' ? 1 : 0),
  };
}
