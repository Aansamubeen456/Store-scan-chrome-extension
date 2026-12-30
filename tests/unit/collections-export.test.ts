// The collections list export's pure rules (SRS F6 "Collections export", F8 format 4; docs/DESIGN.md
// §8.4, §8.6): the CSV and JSON, the gate, and the report. Collections are made up.
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import {
  COLLECTION_COLUMNS,
  CollectionsText,
  listNeedsAnyway,
  listWarnings,
  type ListContent,
  type ListedCollection,
  type ListMeta,
  type ListSource,
} from '../../src/core/export/collections';
import { collectionsReport, type ListReportInput } from '../../src/core/export/collections-report';
import { exportNames, localTime } from '../../src/core/export/names';
import { STRINGS } from '../../src/shared/strings';

const AT = Date.UTC(2026, 11, 22, 9, 30);
const HOUR = 3_600_000;
/** Pakistan, UTC+5: the tests give the same names and times on every computer. */
const PK = 300;
const ORIGIN = 'https://shop.example';

const sale: ListedCollection = {
  record: {
    id: '501',
    handle: 'sale',
    title: 'Sale, "Summer"',
    descriptionHtml: '<p>-50% on lawn</p><p>Ends soon</p>',
    imageSrc: '//cdn.shopify.com/s/files/1/sale.jpg',
    imageAlt: 'Two shirts',
    productsCountReported: 118,
    publishedAt: '2026-01-02T03:04:05-05:00',
  },
  description: '-50% on lawn\nEnds soon',
  foundVia: 'list',
  reading: { products: 26, complete: true, at: AT - HOUR },
};
const shirts: ListedCollection = {
  record: { id: '502', handle: 'shirts', title: 'Shirts', productsCountReported: 600 },
  description: '',
  foundVia: 'list',
  reading: { products: 250, complete: false, at: AT },
};
const empty: ListedCollection = {
  record: { id: '503', handle: 'empty', productsCountReported: 0 },
  description: '',
  foundVia: 'list',
  reading: { products: 0, complete: true, at: AT },
};
const gifts: ListedCollection = {
  record: { id: '504', handle: 'gifts', title: 'Gifts' },
  description: '',
  foundVia: 'list',
  reading: null,
};
const ALL = [sale, shirts, empty, gifts];

const csv = (separator: 'comma' | 'semicolon' = 'comma'): ListContent => ({
  format: 'analysis-csv',
  separator,
  origin: ORIGIN,
  scannedAt: AT,
});

function written(content: ListContent, collections: readonly ListedCollection[] = ALL) {
  const text = new CollectionsText(content);
  const file = text.head() + collections.map((one) => text.collection(one)).join('') + text.tail();
  return { file, counts: text.counts };
}

describe('the collections CSV (SRS F6 "Collections export")', () => {
  it('[F6] [D47] one row per collection: the store’s count beside what was really loaded', () => {
    const { file } = written(csv());
    const rows = parse(file, { bom: true, columns: true }) as Record<string, string>[];
    expect(file.startsWith('\uFEFFHandle,Title,')).toBe(true);
    expect(Object.keys(rows[0] ?? {})).toEqual(COLLECTION_COLUMNS);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      Handle: 'sale',
      Title: 'Sale, "Summer"',
      // Plain text; the apostrophe keeps a spreadsheet from running it as a formula (§8.2).
      Description: "'-50% on lawn\nEnds soon",
      'Image URL': 'https://cdn.shopify.com/s/files/1/sale.jpg',
      'Products (store count)': '118',
      'Products loaded': '26',
      'All products loaded': 'Yes',
      'Products loaded at': localTime(AT - HOUR),
      'Found in': 'collections.json',
      Scanned: localTime(AT),
    });
    expect(rows[1]).toMatchObject({ 'Products loaded': '250', 'All products loaded': 'No' });
  });

  it('[F6] nothing known stays blank: never loaded isn’t zero, and no count isn’t either', () => {
    const rows = parse(written(csv('semicolon')).file, {
      bom: true,
      columns: true,
      delimiter: ';',
    }) as Record<string, string>[];
    expect(rows[2]).toMatchObject({
      Title: '',
      'Products (store count)': '0',
      'Products loaded': '0',
      'All products loaded': 'Yes',
    });
    expect(rows[3]).toMatchObject({
      'Image URL': '',
      'Products (store count)': '',
      'Products loaded': '',
      'All products loaded': '',
      'Products loaded at': '',
    });
  });

  it('[F6] counts what the report needs: loaded, not in full, and a different store count', () => {
    const { counts } = written(csv(), [
      ...ALL,
      { ...gifts, record: { id: '9', handle: 'odd', title: 'A\u2060B' }, description: 'x\uD800' },
    ]);
    expect(counts).toEqual({
      collections: 5,
      loaded: 3,
      partly: { count: 1, names: ['shirts: 250 loaded'] },
      differs: { count: 1, names: ['sale: the store says 118, 26 loaded'] },
      invisibleTitles: { count: 1, names: ['odd'] },
      brokenCharacters: 1,
      brokenIn: { count: 1, names: ['odd'] },
      controlIn: { count: 0, names: [] },
    });
  });
});

describe('the collections JSON', () => {
  const meta: ListMeta = {
    store: { host: 'shop.example', origin: ORIGIN },
    collections: 4,
    collectionsReported: 6,
    scan: {
      startedAt: new Date(AT - HOUR).toISOString(),
      finishedAt: new Date(AT).toISOString(),
      status: 'complete',
      sources: ['collections.json'],
      extensionVersion: '0.0.1',
    },
    requestMode: 'public',
    marketPrefix: '/',
    exportedAnyway: false,
  };
  const content: ListContent = {
    format: 'json',
    meta,
    exportedAt: AT,
    version: '0.0.2',
    origin: ORIGIN,
    scannedAt: AT,
  };

  it('[F6] reads back: the header, then each collection, with only what is known', () => {
    const read = JSON.parse(written(content).file) as { meta: object; collections: object[] };
    expect(read.meta).toEqual({
      format: 'store-scan-collections',
      formatVersion: 1,
      exportedAt: '2026-12-22T09:30:00.000Z',
      exportedBy: 'Store Scan 0.0.2',
      ...meta,
    });
    expect(read.collections[0]).toEqual({
      id: '501',
      handle: 'sale',
      title: 'Sale, "Summer"',
      // The store's HTML is never in the file, and no formula guard is needed (F2, F6).
      description: '-50% on lawn\nEnds soon',
      imageUrl: 'https://cdn.shopify.com/s/files/1/sale.jpg',
      imageAlt: 'Two shirts',
      publishedAt: '2026-01-02T03:04:05-05:00',
      productsCountReported: 118,
      productsLoaded: { count: 26, complete: true, at: '2026-12-22T08:30:00.000Z' },
      foundIn: 'collections.json',
    });
    expect(read.collections[3]).toEqual({
      id: '504',
      handle: 'gifts',
      title: 'Gifts',
      foundIn: 'collections.json',
    });
  });

  it('[F6] a file with no collections is still valid JSON', () => {
    expect(JSON.parse(written(content, []).file)).toMatchObject({ collections: [] });
  });
});

const source: ListSource = {
  id: 'l1',
  storeKey: 'shop.example',
  origin: ORIGIN,
  market: '/',
  status: 'complete',
  extensionVersion: '0.0.1',
  startedAt: AT - 60_000,
  finishedAt: AT,
  report: {
    reported: 6,
    received: 4,
    pagesRead: 1,
    failedPages: [],
    duplicates: 0,
    warnings: {},
    stop: 'last-page',
  },
};
const gaps: ListSource = {
  ...source,
  status: 'incomplete',
  report: {
    ...source.report,
    failedPages: [{ page: 2, reason: 'server-error' }],
    warnings: { 'collection-without-id': 2 },
  },
};
const input: ListReportInput = {
  files: ['shop.example_collections-list_2026-12-22-1430.csv'],
  format: 'analysis-csv',
  separator: 'comma',
  counts: written(csv()).counts,
  source,
  myshopifyDomain: null,
  exportedAt: AT,
  extensionVersion: '0.0.2',
};

describe('the gate, the name and the report of a list export', () => {
  it('[F8] [F6] an incomplete list needs "Export anyway"; a whole one doesn’t, whatever the store counts', () => {
    expect(listNeedsAnyway(source)).toBe(false);
    expect(listNeedsAnyway(gaps)).toBe(true);
    // A membership run still under way, whose list was read to its end first (D77).
    expect(listNeedsAnyway({ ...source, status: 'in-progress' })).toBe(false);
    expect(
      listNeedsAnyway({
        ...source,
        status: 'in-progress',
        report: { ...source.report, stop: null },
      }),
    ).toBe(true);
    expect(listWarnings(source)).toContain(STRINGS.collections.countDiffers);
    expect(listWarnings(gaps)[0]).toBe(STRINGS.export.incomplete);
  });

  it('[F8] the file is named without a currency: it holds no prices', () => {
    const names = exportNames(
      { host: 'shop.example', scope: 'collections-list', at: AT, extension: 'csv' },
      PK,
    );
    expect(names).toEqual({
      folder: 'StoreScan/shop.example/2026-12-22_1430_collections-list',
      data: 'shop.example_collections-list_2026-12-22-1430.csv',
      report: 'shop.example_collections-list_2026-12-22-1430_report.txt',
    });
  });

  it('[F8] [F6] the report says what the file holds and explains each count that differs', () => {
    expect(collectionsReport(input, PK)).toBe(`Store Scan export report
========================

File: shop.example_collections-list_2026-12-22-1430.csv
Format: CSV for a spreadsheet, one row per collection (comma)
Scope: every collection listed
Collections written: 4
Collections the store reports (a hint only): 6
Store: https://shop.example
myshopify.com address: not known
Exported: 2026-12-22 14:30 (UTC+05:00)
Exported by: Store Scan 0.0.2
Scan started: 2026-12-22 14:29 (UTC+05:00)
Scan last saved: 2026-12-22 14:30 (UTC+05:00)
Scanned by: Store Scan 0.0.1
Request mode: Loaded as a public visitor: no cookies, no sign-in.
Market and language: the store’s default (/)
Read from: the store’s collection list (collections.json)

Completeness
------------
Complete: every page was read, nothing is known to be missing.
Every page was read. The store’s own count is different: it also counts collections it doesn’t list to visitors.

Products of each collection
---------------------------
Products loaded: known for 3 of 4 collections.
Never loaded, so blank in the file: 1
Not every product loaded: 1
  - shirts: 250 loaded
Loaded in full, but the store’s own count is different (a hint only): 1
  - sale: the store says 118, 26 loaded

Text that needs care
--------------------
Nothing found.

Warnings shown before the export
--------------------------------
Every page was read. The store’s own count is different: it also counts collections it doesn’t list to visitors.
Only the collections the store lists are here, not ones it links only from its menus or sitemap.
This file can’t say which collections are automated: stores don’t publish that, or the rules.
`);
  });

  it('[F8] with gaps, it repeats every warning, says why values were left out, and "Export anyway"', () => {
    const report = collectionsReport(
      {
        ...input,
        format: 'json',
        source: {
          ...gaps,
          membership: {
            collections: 4,
            read: 2,
            notPublished: 0,
            notReached: 1,
            members: 276,
            gaps: [{ collectionId: '502', handle: 'shirts\nfake: line', reason: 'server-error' }],
            stop: null,
            done: true,
          },
        },
      },
      PK,
    );
    const shown = report.slice(report.indexOf('Warnings shown before the export'));
    for (const warning of listWarnings(gaps)) expect(shown).toContain(`\n${warning}\n`);
    expect(shown).toContain('You chose “Export anyway”.');
    expect(report).toContain('Format: JSON\n');
    expect(report).toContain('Pages that couldn’t be read: 2 (the store’s server had an error).');
    expect(report).toContain('  - Collections without an id or a handle: 2\n');
    expect(report).toContain('2 of 4 collections’ products were read in full.');
    expect(report).not.toContain('nothing is known to be missing');
    // Store text can't fake a report line (§8.6).
    expect(report).not.toContain('\nfake: line');
    expect(report).toContain('Not read in full: shirts\\nfake: line.\n');
  });
});
