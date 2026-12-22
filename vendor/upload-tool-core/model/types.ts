import type { ColumnKey } from '../headers/columns';

/**
 * The four states of a cell. `absent` = the column isn't in the file;
 * `blank` = empty cell (means "no change" on updates); `clear` = the
 * explicit {{CLEAR}} token; `value` = anything else.
 */
export type CellState = 'absent' | 'blank' | 'value' | 'clear';

export interface Cell {
  state: CellState;
  /** Cell text as read (after accepted fixes). */
  raw: string;
  /** Trimmed text ('' unless state is 'value'). */
  value: string;
  line: number;
  /** Header as written in the file ('' when absent). */
  column: string;
}

export const ABSENT: Cell = Object.freeze({
  state: 'absent',
  raw: '',
  value: '',
  line: 0,
  column: '',
}) as Cell;

export const PRODUCT_FIELDS = [
  'title',
  'description',
  'vendor',
  'productCategory',
  'type',
  'tags',
  'collection',
  'published',
  'status',
  'giftCard',
  'seoTitle',
  'seoDescription',
  'googleProductCategory',
] as const satisfies readonly ColumnKey[];
export type ProductField = (typeof PRODUCT_FIELDS)[number];

export const VARIANT_FIELDS = [
  'sku',
  'barcodes',
  'barcodeLegacy',
  'price',
  'compareAtPrice',
  'costPerItem',
  'chargeTax',
  'taxCode',
  'unitPriceTotalMeasure',
  'unitPriceTotalMeasureUnit',
  'unitPriceBaseMeasure',
  'unitPriceBaseMeasureUnit',
  'inventoryTracker',
  'inventoryQuantity',
  'continueSelling',
  'weightGrams',
  'weightUnit',
  'requiresShipping',
  'fulfillmentService',
  'variantImageUrl',
  'packedLength',
  'packedWidth',
  'packedHeight',
  'packedUnit',
] as const satisfies readonly ColumnKey[];
export type VariantField = (typeof VARIANT_FIELDS)[number];

export interface OptionDef {
  index: 1 | 2 | 3;
  name: string;
  /** e.g. "product.metafields.shopify.color-pattern" */
  linkedTo?: string;
  line: number;
}

export interface OptionValue {
  name: string;
  value: string;
}

export interface VariantDraft {
  line: number;
  /** Option values in option order; "Title"/"Default Title" when the product has no options. */
  options: OptionValue[];
  /** The option value cells, parallel to `options`. */
  optionCells: Cell[];
  /** Order-independent, case-insensitive key: "color=green|size=small". */
  signature: string;
  /** Option indexes that have a name but no value on this row. */
  missingOptionValues: number[];
  fields: Record<VariantField, Cell>;
}

export interface ImageDraft {
  line: number;
  url: string;
  column: string;
  position?: Cell;
  alt?: Cell;
  /** 'variant' = from the "Variant image URL" column of a variant row. */
  source: 'product' | 'variant';
}

export interface MetafieldDraft {
  namespace: string;
  key: string;
  label: string;
  cell: Cell;
}

export interface ProductDraft {
  /** Lower-case handle used as the product's identity. */
  handle: string;
  handleSource: 'csv' | 'generated';
  /** Line of the row that holds the product-level fields. */
  line: number;
  lines: number[];
  contiguous: boolean;
  fields: Record<ProductField, Cell>;
  options: OptionDef[];
  /** True when the CSV defines no options (single "Default Title" variant). */
  defaultOnly: boolean;
  variants: VariantDraft[];
  images: ImageDraft[];
  metafields: MetafieldDraft[];
  /** Google Shopping and other pass-through columns (first non-blank value). */
  passThrough: Record<string, Cell>;
}

export function variantSignature(options: readonly OptionValue[]): string {
  return options
    .map((o) => `${o.name.trim().toLowerCase()}=${o.value.trim().toLowerCase()}`)
    .sort()
    .join('|');
}
