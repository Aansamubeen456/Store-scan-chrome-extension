// An export file's text, product by product (docs/DESIGN.md §8.1, §8.4), with what its report has
// to say about it. No database and no files here: the worker feeds it and stores what it returns.
import type { ProductRecord } from '../catalog/record';
import { ANALYSIS_COLUMNS, analysisRows, type ProductFacts } from './analysis';
import { analysisProfile, BYTE_ORDER_MARK, csvRow, type CsvProfile } from './csv-writer';
import type { ImportCheck } from './import-check';
import { JSON_TAIL, jsonHead, jsonProduct, type JsonMeta } from './json';
import { nameIn, noNames, type Named } from './named';
import type { ShopifyFormat } from './shopify';
import { brokenCharacters, hasControlCharacter, hasInvisibleCharacter } from './text';

export type ExportFormat = 'shopify-csv' | 'analysis-csv' | 'json';

/** What the file holds, apart from the products themselves. */
export type ExportContent =
  | { format: 'analysis-csv'; separator: 'comma' | 'semicolon'; currency: string | null }
  | { format: 'json'; meta: JsonMeta; exportedAt: number; version: string }
  | { format: 'shopify-csv'; shopify: ShopifyFormat; myshopifyDomain: string | null };

/** The formats that are one file, written by `ExportText`; the Shopify CSV has parts. */
export type TextContent = Exclude<ExportContent, { format: 'shopify-csv' }>;

export interface ExportCounts {
  products: number;
  variants: number;
  images: number;
  /** Asked for, but not in the saved data. */
  missing: number;
  /** Listed with exactly 250 variants: Shopify may have cut the rest (F5 step 2b). */
  cutIn: Named;
  /** Titles with characters that can't be seen (R214): written as they are. */
  invisibleTitles: Named;
  /** Broken characters UTF-8 can't hold, written as U+FFFD (§8.7). */
  brokenCharacters: number;
  brokenIn: Named;
  /** Control characters, kept (§8.7). */
  controlIn: Named;
  /** Only for the Shopify CSV: its parts and what an import would meet. */
  importCheck?: ImportCheck;
}

export const newCounts = (): ExportCounts => ({
  products: 0,
  variants: 0,
  images: 0,
  missing: 0,
  cutIn: noNames(),
  invisibleTitles: noNames(),
  brokenCharacters: 0,
  brokenIn: noNames(),
  controlIn: noNames(),
});

/**
 * Counts a product going into the file. `texts`: its store text there, each once; none for JSON,
 * which writes broken and control characters as escapes, so nothing is swapped or can break.
 */
export function countProduct(
  counts: ExportCounts,
  product: ProductRecord,
  facts: ProductFacts,
  texts: Iterable<string> = [],
): void {
  counts.products += 1;
  counts.variants += product.variants.length;
  counts.images += product.images.length;
  if (facts.variantsMayBeCut === true) nameIn(counts.cutIn, product.handle);
  if (hasInvisibleCharacter(product.title ?? '')) nameIn(counts.invisibleTitles, product.handle);
  let broken = 0;
  let control = false;
  for (const text of texts) {
    broken += brokenCharacters(text);
    control ||= hasControlCharacter(text);
  }
  counts.brokenCharacters += broken;
  if (broken > 0) nameIn(counts.brokenIn, product.handle);
  if (control) nameIn(counts.controlIn, product.handle);
}

/** The store's text that an analysis row holds, each once. */
export function* textsOf(product: ProductRecord): Generator<string> {
  yield product.handle;
  yield product.title ?? '';
  yield product.vendor ?? '';
  yield product.productType ?? '';
  yield* product.tags;
  for (const option of product.options) yield option.name;
  for (const variant of product.variants) {
    yield* variant.options;
    yield variant.sku ?? '';
    yield variant.barcode ?? '';
  }
}

export class ExportText {
  readonly counts: ExportCounts = newCounts();
  private readonly profile: CsvProfile | null;

  constructor(private readonly content: TextContent) {
    this.profile = content.format === 'analysis-csv' ? analysisProfile(content.separator) : null;
  }

  head(): string {
    if (this.content.format === 'json') {
      return jsonHead(this.content.meta, this.content.exportedAt, this.content.version);
    }
    const profile = this.profile ?? analysisProfile(this.content.separator);
    return `${profile.bom ? BYTE_ORDER_MARK : ''}${csvRow(ANALYSIS_COLUMNS, profile)}`;
  }

  product(product: ProductRecord, facts: ProductFacts): string {
    const { counts } = this;
    const first = counts.products === 0;
    if (this.content.format === 'json') {
      countProduct(counts, product, facts);
      return jsonProduct(product, facts, first);
    }
    countProduct(counts, product, facts, textsOf(product));
    const profile = this.profile ?? analysisProfile(this.content.separator);
    return analysisRows(product, facts, this.content.currency)
      .map((cells) => csvRow(cells, profile))
      .join('');
  }

  tail(): string {
    return this.content.format === 'json' ? JSON_TAIL : '';
  }
}
