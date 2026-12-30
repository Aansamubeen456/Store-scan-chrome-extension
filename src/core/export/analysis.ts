// The analysis CSV (SRS F8 format 2; docs/DESIGN.md §8.4): one row per variant, flat, for a
// spreadsheet. What a sale, a discount and "available to buy" mean comes from F7's definitions, so
// the file and the screen always agree.
import type { ProductRecord, ProductSource, VariantRecord } from '../catalog/record';
import { dayOf } from '../model/browse';
import { discountPercent, isDecimal, variantDiscount, variantOnSale } from '../model/definitions';
import type { Cell } from './csv-writer';
import { localTime } from './names';

/** What a product's row on the snapshot adds to its record. */
export interface ProductFacts {
  source: ProductSource;
  fetchedAt: number;
  /** Fields F5's enrichment filled from the product's own `.js` (D78). */
  enriched?: { source: ProductSource; at: number; fields: readonly string[] };
  /** Variants past the 250 the list gave, and where they came from (F5 step 2b). */
  moreVariants?: { source: ProductSource; at: number; added: number };
  variantsMayBeCut?: true;
}

export const ANALYSIS_COLUMNS: readonly string[] = [
  'Handle',
  'Title',
  'Option1 name',
  'Option1 value',
  'Option2 name',
  'Option2 value',
  'Option3 name',
  'Option3 value',
  'SKU',
  'Barcode',
  'Price',
  'Compare-at price',
  'Currency',
  'On sale',
  'Discount %',
  'Available to buy',
  'Weight (grams)',
  'Vendor',
  'Type',
  'Tags',
  'Created',
  'Published',
  'Source',
  'Scanned',
];

/** A price as the store wrote it; one that isn't a plain decimal stays text. */
const money = (value: string | undefined): Cell =>
  value === undefined || value === '' ? '' : isDecimal(value) ? { decimal: value } : value;

const yesNo = (value: boolean | undefined): string =>
  value === undefined ? '' : value ? 'Yes' : 'No';

/** Every source of the product's values: its load's, its further variants', enrichment's (P8). */
function sourceOf(facts: ProductFacts): string {
  const { source, moreVariants, enriched } = facts;
  const sources = [source];
  if (moreVariants !== undefined && moreVariants.added > 0) sources.push(moreVariants.source);
  if (enriched !== undefined && enriched.fields.length > 0) sources.push(enriched.source);
  return [...new Set(sources)].join(' + ');
}

function options(product: ProductRecord, variant: VariantRecord | null): Cell[] {
  const cells: Cell[] = [];
  for (let i = 0; i < 3; i += 1) {
    cells.push(product.options[i]?.name ?? '', variant?.options[i] ?? '');
  }
  return cells;
}

/**
 * A product's rows, one per variant in the store's order. A product listed without variants still
 * gets one row: it is in the count, so it must be in the file (P2).
 */
export function analysisRows(
  product: ProductRecord,
  facts: ProductFacts,
  currency: string | null,
): Cell[][] {
  const variants: (VariantRecord | null)[] =
    product.variants.length > 0 ? product.variants : [null];
  return variants.map((variant) => {
    const discount = variant === null ? null : variantDiscount(variant);
    return [
      product.handle,
      product.title ?? '',
      ...options(product, variant),
      variant?.sku ?? '',
      variant?.barcode ?? '',
      money(variant?.price),
      money(variant?.compareAtPrice),
      currency ?? 'not confirmed',
      // Without a price nothing can be said about a sale.
      variant?.price === undefined ? '' : yesNo(variantOnSale(variant)),
      discount === null ? '' : { decimal: String(discountPercent(discount)) },
      yesNo(variant?.available),
      variant?.grams === undefined ? '' : { decimal: String(variant.grams) },
      product.vendor ?? '',
      product.productType ?? '',
      product.tags.join(', '),
      dayOf(product.createdAt) ?? '',
      dayOf(product.publishedAt) ?? '',
      sourceOf(facts),
      localTime(facts.fetchedAt),
    ];
  });
}
