// The collections list export (SRS F6 "Collections export", F8 format 4; docs/DESIGN.md §8.4): one
// row, or one JSON line, per collection the store lists, with the store's own product count beside
// the number Store Scan really loaded. No prices, so no currency. No database and no DOM here: the
// job (`app/collections-export.ts`) brings each collection with its description as plain text.
import { isListComplete, type CollectionsListReport } from '../catalog/collections';
import { listLines } from '../catalog/lines';
import type { CollectionRecord } from '../shopify/collections';
import { STRINGS } from '../../shared/strings';
import { analysisProfile, BYTE_ORDER_MARK, csvRow, type Cell } from './csv-writer';
import { JSON_TAIL, jsonFileHead } from './json';
import { nameIn, noNames, type Named } from './named';
import { localTime } from './names';
import { imageAddress } from './image-address';
import { countTexts, newTextCounts, type TextCounts } from './text';

/** The list file has no Shopify format: Shopify can't import collections from a file. */
export type ListFormat = 'analysis-csv' | 'json';

/** What an export needs to know about the list it writes: a list snapshot's header (§7.2). */
export interface ListSource {
  id: string;
  storeKey: string;
  origin: string;
  market: string;
  status: 'in-progress' | 'complete' | 'incomplete' | 'deleting';
  extensionVersion: string;
  startedAt: number;
  finishedAt: number;
  report: CollectionsListReport;
}

/** The latest reading of a collection's products: its own load, or the membership run's (F6). */
export interface CollectionReading {
  products: number;
  /** Read to the last page, with none missing. */
  complete: boolean;
  at: number;
}

export interface ListedCollection {
  record: CollectionRecord;
  /** The description as plain text (F2, F6); empty when there is none. */
  description: string;
  foundVia: 'list';
  /** Null: its products were never loaded. */
  reading: CollectionReading | null;
}

/** A list with something missing is exported only with "Export anyway" (F8 "Gate"). */
export const listNeedsAnyway = (source: ListSource): boolean => !isListComplete(source.report);

/** Shown for every export of the list, with nothing wrong. */
export const listFacts = (source: ListSource, times: [string, string]): string[] => [
  STRINGS.export.language(source.market),
  STRINGS.export.scanned(...times),
];

/** What the user should know before exporting; the report repeats each line. */
export function listWarnings(source: ListSource): string[] {
  const E = STRINGS.export;
  return [
    ...(listNeedsAnyway(source)
      ? [source.status === 'in-progress' ? E.unfinished : E.incomplete]
      : []),
    ...listLines(source.report),
    STRINGS.collections.onlyListed,
    E.collections.automated,
  ];
}

/** Where a collection was found, as the address read. */
const FOUND: Readonly<Record<ListedCollection['foundVia'], string>> = { list: 'collections.json' };

export const COLLECTION_COLUMNS: readonly string[] = [
  'Handle',
  'Title',
  'Description',
  'Image URL',
  'Products (store count)',
  'Products loaded',
  'All products loaded',
  'Products loaded at',
  'Found in',
  'Scanned',
];

const number = (value: number | undefined): Cell =>
  value === undefined ? '' : { decimal: String(value) };

export interface ListMeta {
  store: { host: string; origin: string };
  /** Collections the file is for. */
  collections: number;
  /** The store's own count of its collections, a hint only (F6 step 1). */
  collectionsReported: number | null;
  /** ISO times in UTC. */
  scan: {
    startedAt: string;
    finishedAt: string;
    status: string;
    sources: readonly string[];
    extensionVersion: string;
  };
  requestMode: 'public';
  marketPrefix: string;
  /** Exported although something was missing: the user chose "Export anyway". */
  exportedAnyway: boolean;
}

export type ListContent = { origin: string; scannedAt: number } & (
  | { format: 'analysis-csv'; separator: 'comma' | 'semicolon' }
  | { format: 'json'; meta: ListMeta; exportedAt: number; version: string }
);

export interface ListCounts extends TextCounts {
  collections: number;
  /** Collections whose products were loaded, in full or not. */
  loaded: number;
  /** Loaded, but not every page of them. */
  partly: Named;
  /** Loaded in full, and the store's own count says otherwise. */
  differs: Named;
}

/** The list file's text, collection by collection, with what its report has to say about it. */
export class CollectionsText {
  readonly counts: ListCounts = {
    ...newTextCounts(),
    collections: 0,
    loaded: 0,
    partly: noNames(),
    differs: noNames(),
  };

  constructor(private readonly content: ListContent) {}

  head(): string {
    const { content } = this;
    if (content.format === 'json') {
      const { meta, exportedAt, version } = content;
      return jsonFileHead('store-scan-collections', 'collections', meta, exportedAt, version);
    }
    const profile = analysisProfile(content.separator);
    return `${profile.bom ? BYTE_ORDER_MARK : ''}${csvRow(COLLECTION_COLUMNS, profile)}`;
  }

  collection(one: ListedCollection): string {
    const { content } = this;
    const first = this.counts.collections === 0;
    this.count(one);
    if (content.format === 'json') return `${first ? '\n' : ',\n'}${this.json(one)}`;
    return csvRow(this.cells(one), analysisProfile(content.separator));
  }

  tail(): string {
    return this.content.format === 'json' ? JSON_TAIL : '';
  }

  private image({ record }: ListedCollection): string {
    return record.imageSrc === undefined ? '' : imageAddress(record.imageSrc, this.content.origin);
  }

  private count(one: ListedCollection): void {
    const { counts } = this;
    const { record, reading } = one;
    counts.collections += 1;
    // JSON writes broken and control characters as escapes: nothing is swapped, nothing breaks.
    const texts =
      this.content.format === 'json'
        ? []
        : [record.handle, record.title ?? '', one.description, this.image(one)];
    countTexts(counts, record.handle, record.title ?? '', texts);
    if (reading === null) return;
    counts.loaded += 1;
    const reported = record.productsCountReported;
    if (!reading.complete) {
      nameIn(
        counts.partly,
        STRINGS.export.collections.report.partlyOne(record.handle, reading.products),
      );
    } else if (reported !== undefined && reported !== reading.products) {
      nameIn(
        counts.differs,
        STRINGS.export.collections.report.differsOne(record.handle, reported, reading.products),
      );
    }
  }

  private cells(one: ListedCollection): Cell[] {
    const { record, reading } = one;
    return [
      record.handle,
      record.title ?? '',
      one.description,
      this.image(one),
      number(record.productsCountReported),
      number(reading?.products),
      reading === null ? '' : reading.complete ? 'Yes' : 'No',
      reading === null ? '' : localTime(reading.at),
      FOUND[one.foundVia],
      localTime(this.content.scannedAt),
    ];
  }

  private json(one: ListedCollection): string {
    const { record, reading } = one;
    return JSON.stringify({
      id: record.id,
      handle: record.handle,
      title: record.title,
      ...(record.descriptionHtml === undefined ? {} : { description: one.description }),
      ...(record.imageSrc === undefined ? {} : { imageUrl: this.image(one) }),
      imageAlt: record.imageAlt,
      publishedAt: record.publishedAt,
      productsCountReported: record.productsCountReported,
      ...(reading === null
        ? {}
        : {
            productsLoaded: {
              count: reading.products,
              complete: reading.complete,
              at: new Date(reading.at).toISOString(),
            },
          }),
      foundIn: FOUND[one.foundVia],
    });
  }
}
