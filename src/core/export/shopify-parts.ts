// A Shopify import CSV cut into files Shopify takes (SRS F8 "Shopify limits"; docs/DESIGN.md §8.1
// step 4): whole products only, counted in encoded bytes, each part with its own header row. What
// the report says about the products is gathered on the way.
import { SHOPIFY_IMAGE_SIDE_MAX, SHOPIFY_PART_BYTES } from '../../shared/limits';
import type { ProductRecord } from '../catalog/record';
import type { ProductFacts } from './analysis';
import { countProduct, newCounts, textsOf, type ExportCounts } from './build';
import { csvRow, SHOPIFY_CSV } from './csv-writer';
import { newImportCheck, type ImportCheck } from './import-check';
import { sourceAddresses, sourceHosts } from './links';
import { nameIn, noNames } from './named';
import { countPlaced, type Placing } from './placing';
import { shopifyColumns, type ShopifyColumn } from './shopify-columns';
import { SHOPIFY_OPTIONS_MAX, shopifyRows, type ShopifyFormat } from './shopify';

/** Shopify's importer changes nothing, so these are reported instead (B7, §8.2). */
const STARTS_LIKE_FORMULA = /^[=+\-@]/;

/** A complete file, its number from 1. */
export interface FinishedPart {
  number: number;
  bytes: Uint8Array<ArrayBuffer>;
}

/** The store's text in a product's rows, each once. */
function* textsIn(product: ProductRecord): Generator<string> {
  yield* textsOf(product);
  yield product.bodyHtml ?? '';
  for (const image of product.images) yield image.alt ?? '';
}

export class ShopifyParts {
  readonly check: ImportCheck = newImportCheck();
  readonly counts: ExportCounts = { ...newCounts(), importCheck: this.check };
  private readonly encoder = new TextEncoder();
  private readonly columns: readonly ShopifyColumn[];
  private readonly header: Uint8Array;
  private readonly hosts: ReadonlySet<string>;
  private readonly handles = new Set<string>();
  private rows: Uint8Array[] = [];
  private bytes = 0;

  constructor(
    private readonly format: ShopifyFormat,
    myshopifyDomain: string | null,
    private readonly partBytes: number = SHOPIFY_PART_BYTES,
    /** Each product's collection (F6); null leaves the "Collection" column out. */
    private readonly placing: Placing | null = null,
  ) {
    this.columns = shopifyColumns(format.headers, placing !== null);
    if (placing !== null) this.check.placed = { used: new Map(), none: noNames() };
    const names = this.columns.map((column) => column.header);
    this.header = this.encoder.encode(csvRow(names, SHOPIFY_CSV));
    this.bytes = this.header.length;
    this.hosts = sourceHosts(format.origin, myshopifyDomain);
  }

  /** Adds a product; returns the parts it finished, each complete, for `checkPart` and saving. */
  add(product: ProductRecord, facts: ProductFacts): FinishedPart[] {
    const collection = this.placing?.get(product.id);
    const name = this.placing === null ? undefined : (collection?.title ?? '');
    countProduct(this.counts, product, facts, [...textsIn(product), name ?? '']);
    if (this.check.placed !== undefined) {
      countPlaced(this.check.placed, product.handle, collection);
    }
    const rows = shopifyRows(product, this.format, name);
    this.note(product, rows);
    const text = this.encoder.encode(rows.map((row) => csvRow(row, SHOPIFY_CSV)).join(''));
    const finished: FinishedPart[] = [];
    if (this.rows.length > 0 && this.bytes + text.length >= this.partBytes) {
      finished.push(this.cut(null));
    }
    this.rows.push(text);
    this.bytes += text.length;
    // Too large even alone: a part by itself, so it takes no other product down with it.
    if (this.rows.length === 1 && this.bytes >= this.partBytes) {
      finished.push(this.cut(product.handle));
    }
    return finished;
  }

  /** The last part; null if every product is in one already. */
  end(): FinishedPart | null {
    return this.rows.length > 0 || this.check.parts.length === 0 ? this.cut(null) : null;
  }

  private cut(tooLarge: string | null): FinishedPart {
    const bytes = new Uint8Array(this.bytes);
    let at = 0;
    for (const piece of [this.header, ...this.rows]) {
      bytes.set(piece, at);
      at += piece.length;
    }
    // The caller checks it next: until then it hasn't passed.
    this.check.parts.push({
      products: this.rows.length,
      bytes: this.bytes,
      tooLarge,
      checked: false,
    });
    this.rows = [];
    this.bytes = this.header.length;
    return { number: this.check.parts.length, bytes };
  }

  private note(product: ProductRecord, rows: ReturnType<typeof shopifyRows>): void {
    const { check } = this;
    const { handle } = product;
    const key = handle.toLowerCase();
    if (this.handles.has(key)) nameIn(check.duplicateHandles, handle);
    this.handles.add(key);
    if (product.options.length > SHOPIFY_OPTIONS_MAX) nameIn(check.moreOptions, handle);
    for (const image of product.images) {
      if (Math.max(image.width ?? 0, image.height ?? 0) > SHOPIFY_IMAGE_SIDE_MAX) {
        nameIn(
          check.largeImages,
          `${handle}: ${image.width ?? '?'} × ${image.height ?? '?'} ${image.src}`,
        );
      }
    }
    const columns = new Set<string>();
    for (const row of rows) {
      row.forEach((cell, at) => {
        const column = this.columns[at];
        if (typeof cell === 'string' && STARTS_LIKE_FORMULA.test(cell) && column !== undefined) {
          columns.add(column.header);
        }
      });
    }
    for (const column of columns) nameIn(check.formulaLike, `${handle}: ${column}`);
    if (product.bodyHtml === undefined) return;
    const { links, images } = sourceAddresses(product.bodyHtml, this.format.origin, this.hosts);
    for (const link of links) nameIn(check.sourceLinks, `${handle}: ${link}`);
    for (const image of images) nameIn(check.sourceImages, `${handle}: ${image}`);
  }
}
