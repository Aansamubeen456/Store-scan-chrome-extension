// The Shopify import CSV (SRS F8 format 1; docs/DESIGN.md §8.3): a product's rows, always together —
// the product with its first variant and picture, its other variants, then a row for each further
// picture. Prices, text and picture addresses are the store's own, exactly (P1, B7).
import type { ColumnKey } from '../../../vendor/upload-tool-core/headers/columns';
import type { ImageRecord, ProductRecord, VariantRecord } from '../catalog/record';
import type { Cell } from './csv-writer';
import { SHOPIFY_COLUMNS, SHOPIFY_VALUES, type HeaderSet } from './shopify-columns';

export interface ShopifyFormat {
  headers: HeaderSet;
  status: 'draft' | 'active';
  /** The source store's address: pictures it lists by path alone are on it. */
  origin: string;
}

type Row = Partial<Record<ColumnKey, string>>;

const V = SHOPIFY_VALUES;
/** Shopify takes three options; a fourth can only come from a broken answer, and is reported. */
export const SHOPIFY_OPTIONS_MAX = 3;
const OPTIONS = [1, 2, 3] as const;

/** `//cdn…` needs a scheme to be fetched, and a bare path its store; anything else is as given. */
export function imageAddress(src: string, origin: string): string {
  if (src.startsWith('//')) return `https:${src}`;
  return src.startsWith('/') ? `${origin}${src}` : src;
}

const yesNo = (value: boolean | undefined): string =>
  value === undefined ? '' : value ? V.yes : V.no;

/** A variant's own picture, named by the variant or by the picture (F8 edge cases). */
const imageOf = (product: ProductRecord, variant: VariantRecord): ImageRecord | undefined =>
  (variant.imageId === undefined
    ? undefined
    : product.images.find((image) => image.id === variant.imageId)) ??
  product.images.find((image) => image.variantIds.includes(variant.id));

/** `products.json` gives a picture's alt text only on a variant that shows it (F5). */
const altOf = (product: ProductRecord, image: ImageRecord): string =>
  image.alt ??
  (image.id === undefined
    ? undefined
    : product.variants.find(
        (variant) => variant.imageId === image.id && variant.imageAlt !== undefined,
      )?.imageAlt) ??
  '';

function imageCells(product: ProductRecord, at: number, origin: string): Row {
  const image = product.images[at];
  if (image === undefined) return {};
  return {
    imageUrl: imageAddress(image.src, origin),
    imagePosition: String(at + 1),
    imageAlt: altOf(product, image),
  };
}

function variantCells(product: ProductRecord, variant: VariantRecord, origin: string): Row {
  const image = imageOf(product, variant);
  const barcode = variant.barcode ?? '';
  return {
    sku: variant.sku ?? '',
    // One of the two is in the file, never both: Shopify refuses that (F8).
    barcodes: barcode,
    barcodeLegacy: barcode,
    price: variant.price ?? '',
    compareAtPrice: variant.compareAtPrice ?? '',
    chargeTax: yesNo(variant.taxable),
    requiresShipping: yesNo(variant.requiresShipping),
    // Not known from public data, but Shopify can refuse a blank one: its own defaults (R298).
    continueSelling: V.inventoryPolicy,
    fulfillmentService: V.fulfillmentService,
    weightGrams: variant.grams === undefined ? '' : String(variant.grams),
    weightUnit: variant.grams === undefined ? '' : V.weightUnit,
    variantImageUrl: image === undefined ? '' : imageAddress(image.src, origin),
  };
}

/** A product without options is written as Shopify does: "Title" / "Default Title" (F8). */
function optionCells(
  product: ProductRecord,
  variant: VariantRecord | undefined,
  first: boolean,
): Row {
  const plain = product.options.length === 0 && product.variants.length <= 1;
  const row: Row = {};
  for (const n of OPTIONS) {
    const name = plain && n === 1 ? 'Title' : (product.options[n - 1]?.name ?? '');
    if (first) row[`option${n}Name`] = name;
    row[`option${n}Value`] = plain && n === 1 ? 'Default Title' : (variant?.options[n - 1] ?? '');
  }
  return row;
}

/**
 * A product's rows. What describes the product is on its first row only, as in Shopify's template;
 * cost, SEO, category, gift card and stock are never public, so they stay blank.
 */
function rowsOf(product: ProductRecord, format: ShopifyFormat): Row[] {
  const [firstVariant, ...otherVariants] = product.variants;
  const rows: Row[] = [
    {
      handle: product.handle,
      title: product.title ?? '',
      description: product.bodyHtml ?? '',
      vendor: product.vendor ?? '',
      type: product.productType ?? '',
      tags: product.tags.join(V.tagSeparator),
      // Shopify publishes a product whose cell is blank, so it is always written (F8).
      published: V.no,
      status: V.status[format.status],
      ...optionCells(product, firstVariant, true),
      ...(firstVariant === undefined ? {} : variantCells(product, firstVariant, format.origin)),
      ...imageCells(product, 0, format.origin),
    },
  ];
  for (const variant of otherVariants) {
    rows.push({
      handle: product.handle,
      ...optionCells(product, variant, false),
      ...variantCells(product, variant, format.origin),
    });
  }
  for (let at = 1; at < product.images.length; at += 1) {
    rows.push({ handle: product.handle, ...imageCells(product, at, format.origin) });
  }
  return rows;
}

export const shopifyHeader = (headers: HeaderSet): Cell[] =>
  SHOPIFY_COLUMNS[headers].map(({ header }) => header);

export function shopifyRows(product: ProductRecord, format: ShopifyFormat): Cell[][] {
  const columns = SHOPIFY_COLUMNS[format.headers];
  return rowsOf(product, format).map((row) => columns.map(({ key }) => row[key] ?? ''));
}
