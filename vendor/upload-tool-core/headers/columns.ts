/**
 * The Shopify product CSV column catalog. Canonical names follow the current
 * Help Center template ("URL handle", "Price", "Product image URL"…); legacy
 * names ("Handle", "Variant Price", "Image Src"…) are accepted as aliases.
 *
 * Source: help.shopify.com/en/manual/products/import-export/using-csv
 * (checked 2026-11-18) plus the 61-column sample template.
 */

export type ColumnLevel = 'product' | 'variant' | 'image';

export interface ColumnDef {
  key: ColumnKey;
  header: string;
  aliases: readonly string[];
  level: ColumnLevel;
}

const defs = [
  // Product level (first row of a product)
  { key: 'title', header: 'Title', aliases: [], level: 'product' },
  { key: 'handle', header: 'URL handle', aliases: ['Handle'], level: 'product' },
  {
    key: 'description',
    header: 'Description',
    aliases: ['Body (HTML)', 'Body HTML'],
    level: 'product',
  },
  { key: 'vendor', header: 'Vendor', aliases: [], level: 'product' },
  {
    key: 'productCategory',
    header: 'Product category',
    aliases: ['Product Category'],
    level: 'product',
  },
  { key: 'type', header: 'Type', aliases: [], level: 'product' },
  { key: 'tags', header: 'Tags', aliases: [], level: 'product' },
  // Shopify imports a "Category" header as Collection.
  { key: 'collection', header: 'Collection', aliases: ['Category'], level: 'product' },
  {
    key: 'published',
    header: 'Published on online store',
    aliases: ['Published'],
    level: 'product',
  },
  { key: 'status', header: 'Status', aliases: [], level: 'product' },
  { key: 'giftCard', header: 'Gift card', aliases: ['Gift Card'], level: 'product' },
  { key: 'seoTitle', header: 'SEO title', aliases: ['SEO Title'], level: 'product' },
  {
    key: 'seoDescription',
    header: 'SEO description',
    aliases: ['SEO Description'],
    level: 'product',
  },
  {
    key: 'googleProductCategory',
    header: 'Google Shopping / Google product category',
    aliases: ['Google Shopping / Google Product Category'],
    level: 'product',
  },
  { key: 'option1Name', header: 'Option1 name', aliases: ['Option1 Name'], level: 'product' },
  { key: 'option2Name', header: 'Option2 name', aliases: ['Option2 Name'], level: 'product' },
  { key: 'option3Name', header: 'Option3 name', aliases: ['Option3 Name'], level: 'product' },
  {
    key: 'option1LinkedTo',
    header: 'Option1 Linked To',
    aliases: ['Option1 LinkedTo', 'Option1 linked to'],
    level: 'product',
  },
  {
    key: 'option2LinkedTo',
    header: 'Option2 Linked To',
    aliases: ['Option2 LinkedTo', 'Option2 linked to'],
    level: 'product',
  },
  {
    key: 'option3LinkedTo',
    header: 'Option3 Linked To',
    aliases: ['Option3 LinkedTo', 'Option3 linked to'],
    level: 'product',
  },

  // Variant level
  { key: 'option1Value', header: 'Option1 value', aliases: ['Option1 Value'], level: 'variant' },
  { key: 'option2Value', header: 'Option2 value', aliases: ['Option2 Value'], level: 'variant' },
  { key: 'option3Value', header: 'Option3 value', aliases: ['Option3 Value'], level: 'variant' },
  { key: 'sku', header: 'SKU', aliases: ['Variant SKU'], level: 'variant' },
  { key: 'barcodes', header: 'Barcodes', aliases: ['Variant Barcodes'], level: 'variant' },
  // Legacy single-barcode column. A file with both this and Barcodes fails in Shopify.
  { key: 'barcodeLegacy', header: 'Barcode', aliases: ['Variant Barcode'], level: 'variant' },
  { key: 'price', header: 'Price', aliases: ['Variant Price'], level: 'variant' },
  {
    key: 'compareAtPrice',
    header: 'Compare-at price',
    aliases: ['Variant Compare At Price'],
    level: 'variant',
  },
  { key: 'costPerItem', header: 'Cost per item', aliases: [], level: 'variant' },
  { key: 'chargeTax', header: 'Charge tax', aliases: ['Variant Taxable'], level: 'variant' },
  { key: 'taxCode', header: 'Tax code', aliases: ['Variant Tax Code'], level: 'variant' },
  {
    key: 'unitPriceTotalMeasure',
    header: 'Unit price total measure',
    aliases: [],
    level: 'variant',
  },
  {
    key: 'unitPriceTotalMeasureUnit',
    header: 'Unit price total measure unit',
    aliases: [],
    level: 'variant',
  },
  { key: 'unitPriceBaseMeasure', header: 'Unit price base measure', aliases: [], level: 'variant' },
  {
    key: 'unitPriceBaseMeasureUnit',
    header: 'Unit price base measure unit',
    aliases: [],
    level: 'variant',
  },
  {
    key: 'inventoryTracker',
    header: 'Inventory tracker',
    aliases: ['Variant Inventory Tracker'],
    level: 'variant',
  },
  {
    key: 'inventoryQuantity',
    header: 'Inventory quantity',
    aliases: ['Variant Inventory Qty'],
    level: 'variant',
  },
  {
    key: 'continueSelling',
    header: 'Continue selling when out of stock',
    aliases: ['Variant Inventory Policy'],
    level: 'variant',
  },
  {
    key: 'weightGrams',
    header: 'Weight value (grams)',
    aliases: ['Variant Grams'],
    level: 'variant',
  },
  {
    key: 'weightUnit',
    header: 'Weight unit for display',
    aliases: ['Variant Weight Unit'],
    level: 'variant',
  },
  {
    key: 'requiresShipping',
    header: 'Requires shipping',
    aliases: ['Variant Requires Shipping'],
    level: 'variant',
  },
  {
    key: 'fulfillmentService',
    header: 'Fulfillment service',
    aliases: ['Variant Fulfillment Service'],
    level: 'variant',
  },
  {
    key: 'variantImageUrl',
    header: 'Variant image URL',
    aliases: ['Variant Image'],
    level: 'variant',
  },
  { key: 'packedLength', header: 'Packed product length', aliases: [], level: 'variant' },
  { key: 'packedWidth', header: 'Packed product width', aliases: [], level: 'variant' },
  { key: 'packedHeight', header: 'Packed product height', aliases: [], level: 'variant' },
  { key: 'packedUnit', header: 'Packed product dimension unit', aliases: [], level: 'variant' },

  // Image level (one image per row)
  { key: 'imageUrl', header: 'Product image URL', aliases: ['Image Src'], level: 'image' },
  { key: 'imagePosition', header: 'Image position', aliases: ['Image Position'], level: 'image' },
  { key: 'imageAlt', header: 'Image alt text', aliases: ['Image Alt Text'], level: 'image' },
] as const;

export type ColumnKey = (typeof defs)[number]['key'];

export const COLUMNS: readonly ColumnDef[] = defs as readonly ColumnDef[];

export const COLUMN_BY_KEY: ReadonlyMap<ColumnKey, ColumnDef> = new Map(
  COLUMNS.map((c) => [c.key, c]),
);

/** Exact header text (canonical or alias) → column. */
export const COLUMN_BY_HEADER: ReadonlyMap<string, ColumnDef> = new Map(
  COLUMNS.flatMap((c) => [c.header, ...c.aliases].map((h) => [h, c] as const)),
);

/** Variant-level columns whose presence on a row makes it a variant row. */
export const VARIANT_SIGNAL_KEYS: readonly ColumnKey[] = [
  'option1Value',
  'option2Value',
  'option3Value',
  'sku',
  'barcodes',
  'barcodeLegacy',
  'price',
  'compareAtPrice',
  'costPerItem',
  'inventoryQuantity',
  'weightGrams',
];

export const OPTION_INDEXES = [1, 2, 3] as const;
export type OptionIndex = (typeof OPTION_INDEXES)[number];

export function optionNameKey(i: OptionIndex): ColumnKey {
  return `option${i}Name` as ColumnKey;
}
export function optionValueKey(i: OptionIndex): ColumnKey {
  return `option${i}Value` as ColumnKey;
}
export function optionLinkedKey(i: OptionIndex): ColumnKey {
  return `option${i}LinkedTo` as ColumnKey;
}

/** `Label (product.metafields.namespace.key)` */
const METAFIELD_HEADER = /^(.*?)\s*\(product\.metafields\.([^.()\s]+)\.([^()\s]+)\)\s*$/;

export interface MetafieldColumn {
  header: string;
  label: string;
  namespace: string;
  key: string;
}

export function parseMetafieldHeader(header: string): MetafieldColumn | null {
  const m = METAFIELD_HEADER.exec(header);
  if (!m) return null;
  return { header, label: (m[1] ?? '').trim(), namespace: m[2]!, key: m[3]! };
}

/** Markets columns: `Included / <Market>`, `Price / <Market>`, `Compare-at price / <Market>`. */
const MARKET_HEADER = /^(Included|Price|Compare[- ]at price|Compare At Price)\s*\/\s*(.+)$/i;

export function parseMarketHeader(header: string): { field: string; market: string } | null {
  const m = MARKET_HEADER.exec(header);
  return m ? { field: m[1]!, market: m[2]!.trim() } : null;
}

/** Other pass-through columns Shopify exports (Google Shopping, variant metafield exports…). */
export function isKnownPassThroughHeader(header: string): boolean {
  return /^Google Shopping \//i.test(header);
}
