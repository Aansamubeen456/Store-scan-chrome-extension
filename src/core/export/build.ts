// An export file's text, product by product (docs/DESIGN.md §8.1, §8.4), with what its report has
// to say about it. No database and no files here: the worker feeds it and stores what it returns.
import type { ProductRecord } from '../catalog/record';
import { EXPORT_NAMED_MAX } from '../../shared/limits';
import { ANALYSIS_COLUMNS, analysisRows, type ProductFacts } from './analysis';
import { analysisProfile, BYTE_ORDER_MARK, csvRow, type CsvProfile } from './csv-writer';
import { JSON_TAIL, jsonHead, jsonProduct, type JsonMeta } from './json';
import { brokenCharacters, hasControlCharacter, hasInvisibleCharacter } from './text';

export type ExportFormat = 'analysis-csv' | 'json';

/** What the file holds, apart from the products themselves. */
export type ExportContent =
  | { format: 'analysis-csv'; separator: 'comma' | 'semicolon'; currency: string | null }
  | { format: 'json'; meta: JsonMeta; exportedAt: number; version: string };

/** Products named for one reason, the first of them by handle. */
export interface NamedProducts {
  count: number;
  handles: string[];
}

export interface ExportCounts {
  products: number;
  variants: number;
  images: number;
  /** Asked for, but not in the saved data. */
  missing: number;
  /** Listed with exactly 250 variants: Shopify may have cut the rest (F5 step 2b). */
  cutIn: NamedProducts;
  /** Titles with characters that can't be seen (R214): written as they are. */
  invisibleTitles: NamedProducts;
  /** Broken characters UTF-8 can't hold, written as U+FFFD (§8.7). */
  brokenCharacters: number;
  brokenIn: NamedProducts;
  /** Control characters, kept (§8.7). */
  controlIn: NamedProducts;
}

const none = (): NamedProducts => ({ count: 0, handles: [] });

function name(list: NamedProducts, handle: string): void {
  list.count += 1;
  if (list.handles.length < EXPORT_NAMED_MAX) list.handles.push(handle);
}

/** The store's text that an analysis row holds, each once. */
function* textsOf(product: ProductRecord): Generator<string> {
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
  readonly counts: ExportCounts = {
    products: 0,
    variants: 0,
    images: 0,
    missing: 0,
    cutIn: none(),
    invisibleTitles: none(),
    brokenCharacters: 0,
    brokenIn: none(),
    controlIn: none(),
  };
  private readonly profile: CsvProfile | null;

  constructor(private readonly content: ExportContent) {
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
    counts.products += 1;
    counts.variants += product.variants.length;
    counts.images += product.images.length;
    if (facts.variantsMayBeCut === true) name(counts.cutIn, product.handle);
    if (hasInvisibleCharacter(product.title ?? '')) name(counts.invisibleTitles, product.handle);
    // JSON writes both kinds as escapes, so nothing in it is swapped or can break a reader.
    if (this.content.format === 'json') return jsonProduct(product, facts, first);

    let broken = 0;
    let control = false;
    for (const text of textsOf(product)) {
      broken += brokenCharacters(text);
      control ||= hasControlCharacter(text);
    }
    counts.brokenCharacters += broken;
    if (broken > 0) name(counts.brokenIn, product.handle);
    if (control) name(counts.controlIn, product.handle);
    const profile = this.profile ?? analysisProfile(this.content.separator);
    return analysisRows(product, facts, this.content.currency)
      .map((cells) => csvRow(cells, profile))
      .join('');
  }

  tail(): string {
    return this.content.format === 'json' ? JSON_TAIL : '';
  }
}
