// The exports' pure rules (SRS F8, F11; docs/DESIGN.md §8): the CSV writer and its two profiles, the
// analysis rows, the JSON file, file names, the gate on incomplete data and the report. Products
// are made up.
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { ANALYSIS_COLUMNS } from '../../src/core/export/analysis';
import { ExportText, type ExportCounts } from '../../src/core/export/build';
import { analysisProfile, csvRow, SHOPIFY_CSV } from '../../src/core/export/csv-writer';
import type { JsonMeta } from '../../src/core/export/json';
import { exportNames, localTime, namePart, utcOffset } from '../../src/core/export/names';
import { exportWarnings, needsExportAnyway, type ExportSource } from '../../src/core/export/notes';
import { exportReport, type ExportReportInput } from '../../src/core/export/report';
import {
  brokenCharacters,
  forReport,
  hasControlCharacter,
  hasInvisibleCharacter,
} from '../../src/core/export/text';
import type { ProductRecord } from '../../src/core/catalog/record';
import { EXPORT_NAMED_MAX } from '../../src/shared/limits';

const AT = Date.UTC(2026, 11, 22, 9, 30);
/** Pakistan, UTC+5: the tests give the same names and times on every computer. */
const PK = 300;

const shirt: ProductRecord = {
  id: '101',
  handle: 'lawn-shirt',
  title: 'Lawn shirt, "Summer"',
  vendor: 'Aansa',
  productType: 'Shirts',
  tags: ['new', 'lawn'],
  createdAt: '2026-01-01T00:30:00+05:00',
  publishedAt: '2026-01-02T10:00:00+05:00',
  options: [
    { name: 'Size', values: ['M', 'L'] },
    { name: 'Colour', values: ['Red'] },
  ],
  images: [{ src: 'https://cdn.shopify.com/a.jpg', variantIds: [] }],
  variants: [
    {
      id: '1001',
      options: ['M', 'Red'],
      sku: '00123',
      barcode: '4006381333931',
      price: '64.80',
      compareAtPrice: '80.00',
      available: true,
      grams: 250,
    },
    { id: '1002', options: ['L', 'Red'], sku: '-5', price: '70.00', available: false },
  ],
};
const facts = { source: 'products.json' as const, fetchedAt: AT };

const analysis = (separator: 'comma' | 'semicolon' = 'comma', currency: string | null = 'PKR') =>
  new ExportText({ format: 'analysis-csv', separator, currency });

const readBack = (text: string, delimiter = ','): Record<string, string>[] =>
  parse(text, { bom: true, columns: true, delimiter }) as Record<string, string>[];

describe('the one CSV writer (DESIGN §8.2)', () => {
  it('[D47] quotes only what needs it and doubles quotes; the Shopify profile changes nothing', () => {
    expect(csvRow(['a', 'b,c', 'say "hi"', 'two\nlines', '', ' x '], SHOPIFY_CSV)).toBe(
      'a,"b,c","say ""hi""","two\nlines",, x \n',
    );
    // Importing must give back exactly this text: no apostrophe, no byte order mark (B7).
    expect(csvRow(['=1+1', '-5', '@home', { decimal: '64.80' }], SHOPIFY_CSV)).toBe(
      '=1+1,-5,@home,64.80\n',
    );
    expect(SHOPIFY_CSV.bom).toBe(false);
  });

  it('[D47] the analysis profile disarms formulas, also after a tab or a line break', () => {
    const profile = analysisProfile('comma');
    expect(csvRow(['=1+1', '+1', '-5', '@a', '\tx', '\rx', 'a=b'], profile)).toBe(
      "'=1+1,'+1,'-5,'@a,'\tx,\"'\rx\",a=b\n",
    );
    expect(profile.bom).toBe(true);
  });

  it('[D48] semicolons bring decimal commas, as text only; other text keeps its points', () => {
    const profile = analysisProfile('semicolon');
    expect(csvRow([{ decimal: '64.80' }, { decimal: '1500' }, 'v1.5', 'a;b', 'c,d'], profile)).toBe(
      '64,80;1500;v1.5;"a;b";c,d\n',
    );
    // More digits than a number can hold stay exactly as written (P1).
    expect(csvRow([{ decimal: '12345678901234567890.10' }], profile)).toBe(
      '12345678901234567890,10\n',
    );
  });
});

describe('the analysis CSV (SRS F8 format 2)', () => {
  it('[F8] [D47] reads back: one row per variant, with F7’s sale, discount and availability', () => {
    const text = analysis();
    const file = text.head() + text.product(shirt, facts) + text.tail();
    expect(file.startsWith('\uFEFFHandle,Title,')).toBe(true);
    const rows = readBack(file);
    expect(Object.keys(rows[0] ?? {})).toEqual(ANALYSIS_COLUMNS);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      Handle: 'lawn-shirt',
      Title: 'Lawn shirt, "Summer"',
      'Option1 name': 'Size',
      'Option1 value': 'M',
      'Option2 name': 'Colour',
      'Option2 value': 'Red',
      'Option3 name': '',
      'Option3 value': '',
      SKU: '00123',
      Barcode: '4006381333931',
      Price: '64.80',
      'Compare-at price': '80.00',
      Currency: 'PKR',
      'On sale': 'Yes',
      'Discount %': '19',
      'Available to buy': 'Yes',
      'Weight (grams)': '250',
      Vendor: 'Aansa',
      Type: 'Shirts',
      Tags: 'new, lawn',
      // The store's own day, as its filters use (R279): in UTC this is still 2025-12-31.
      Created: '2026-01-01',
      Published: '2026-01-02',
      Source: 'products.json',
      Scanned: localTime(AT),
    });
    expect(rows[1]).toMatchObject({
      SKU: "'-5",
      'On sale': 'No',
      'Discount %': '',
      'Available to buy': 'No',
      'Weight (grams)': '',
    });
    expect(text.counts).toMatchObject({ products: 1, variants: 2, images: 1 });
  });

  it('[F8] [D48] with semicolons, prices use a decimal comma and still read back whole', () => {
    const text = analysis('semicolon');
    const [row] = readBack(text.head() + text.product(shirt, facts), ';');
    expect(row).toMatchObject({ Price: '64,80', 'Compare-at price': '80,00', 'Discount %': '19' });
  });

  it('[F8] says what it doesn’t know: no currency, price, availability or variant at all', () => {
    const text = analysis('comma', null);
    const bare: ProductRecord = { ...shirt, options: [], variants: [{ id: '1', options: [] }] };
    const [unknown] = readBack(text.head() + text.product(bare, facts));
    expect(unknown).toMatchObject({
      Price: '',
      Currency: 'not confirmed',
      'On sale': '',
      'Available to buy': '',
    });
    // Listed without variants: still a row, since the count includes it (P2).
    const none = analysis();
    expect(readBack(none.head() + none.product({ ...shirt, variants: [] }, facts))).toHaveLength(1);
  });

  it('[F8] [D78] names both sources when enrichment filled something, one when it didn’t', () => {
    const enriched = (fields: string[]) => ({
      ...facts,
      enriched: { source: 'product.js' as const, at: AT, fields },
    });
    const sourceOf = (fields: string[]) => {
      const text = analysis();
      return readBack(text.head() + text.product(shirt, enriched(fields)))[0]?.['Source'];
    };
    expect(sourceOf(['barcode'])).toBe('products.json + product.js');
    expect(sourceOf([])).toBe('products.json');
  });

  it('[F8] [F5] [P8] names the Storefront API too when variants past 250 came from there', () => {
    const sourceOf = (added: number, fields: string[] = []) => {
      const text = analysis();
      const all = {
        ...facts,
        moreVariants: { source: 'storefront-graphql' as const, at: AT, added },
        enriched: { source: 'product.js' as const, at: AT, fields },
      };
      return readBack(text.head() + text.product(shirt, all))[0]?.['Source'];
    };
    expect(sourceOf(350)).toBe('products.json + storefront-graphql');
    expect(sourceOf(350, ['barcode'])).toBe('products.json + storefront-graphql + product.js');
    // Asked, and there was nothing past 250: every value is the list's.
    expect(sourceOf(0)).toBe('products.json');
  });

  it('[F8] counts text that can’t be written as it is, or can’t be seen, by product (§8.7)', () => {
    expect(brokenCharacters('a\uD800b\uDC00')).toBe(2);
    expect(brokenCharacters('fine 😀')).toBe(0);
    expect(hasControlCharacter('a\u0000b')).toBe(true);
    expect(hasControlCharacter('tab\t and\r\nline')).toBe(false);
    expect(hasInvisibleCharacter('\u2063قميص\u2064')).toBe(true);

    const text = analysis();
    text.product({ ...shirt, handle: 'a', title: '\u2063x\uD800' }, facts);
    text.product({ ...shirt, handle: 'b', vendor: 'x\u0007' }, facts);
    text.product({ ...shirt, handle: 'c' }, { ...facts, variantsMayBeCut: true });
    expect(text.counts).toMatchObject({
      // Once per product, however many variant rows repeat the title.
      brokenCharacters: 1,
      brokenIn: { count: 1, names: ['a'] },
      invisibleTitles: { count: 1, names: ['a'] },
      controlIn: { count: 1, names: ['b'] },
      cutIn: { count: 1, names: ['c'] },
    });
  });

  it('[F8] names at most so many products for one reason, and counts them all', () => {
    const text = analysis();
    for (let i = 0; i <= EXPORT_NAMED_MAX; i += 1) {
      text.product({ ...shirt, handle: `p-${i}`, title: '\u2063' }, facts);
    }
    expect(text.counts.invisibleTitles.count).toBe(EXPORT_NAMED_MAX + 1);
    expect(text.counts.invisibleTitles.names).toHaveLength(EXPORT_NAMED_MAX);
  });
});

const meta: JsonMeta = {
  store: { host: 'shop.example', origin: 'https://shop.example' },
  scope: { kind: 'all' },
  products: 2,
  scan: {
    startedAt: new Date(AT).toISOString(),
    finishedAt: new Date(AT).toISOString(),
    status: 'complete',
    sources: ['products.json'],
    extensionVersion: '0.0.1',
    productsLoaded: 2,
    storeCount: 3,
  },
  requestMode: 'public',
  currency: { code: 'PKR', confirmed: true },
  marketPrefix: '/',
  exportedAnyway: false,
};

describe('the JSON export (SRS F8 format 3)', () => {
  it('[F8] reads back: the header, then every product exactly as saved', () => {
    const text = new ExportText({ format: 'json', meta, exportedAt: AT, version: '0.0.1' });
    const odd = { ...shirt, handle: 'odd', title: 'broken \uD800, line\nbreak' };
    const file =
      text.head() +
      text.product(shirt, facts) +
      text.product(odd, {
        ...facts,
        variantsMayBeCut: true,
        moreVariants: { source: 'storefront-graphql', at: AT, added: 3 },
        enriched: { source: 'product.js', at: AT, fields: ['barcode'] },
      }) +
      text.tail();
    const read = JSON.parse(file) as { meta: Record<string, unknown>; products: unknown[] };
    expect(read.meta).toEqual({
      format: 'store-scan-products',
      formatVersion: 1,
      exportedAt: '2026-12-22T09:30:00.000Z',
      exportedBy: 'Store Scan 0.0.1',
      ...meta,
    });
    const at = '2026-12-22T09:30:00.000Z';
    expect(read.products).toEqual([
      { ...shirt, source: 'products.json', fetchedAt: at },
      {
        ...odd,
        source: 'products.json',
        fetchedAt: at,
        variantsMayBeCut: true,
        moreVariants: { source: 'storefront-graphql', at, added: 3 },
        enriched: { source: 'product.js', at, fields: ['barcode'] },
      },
    ]);
    // Written as an escape, so nothing was swapped: nothing to report.
    expect(text.counts.brokenCharacters).toBe(0);
  });

  it('[F8] a file with no products is still valid JSON', () => {
    const text = new ExportText({ format: 'json', meta, exportedAt: AT, version: '0.0.1' });
    expect(JSON.parse(text.head() + text.tail())).toMatchObject({ products: [] });
  });
});

describe('file names (SRS F8, F11; DESIGN §8.6)', () => {
  it('[F8] name the store, scope, currency and local time, in a folder of their own', () => {
    expect(
      exportNames(
        { host: 'shop.example', scope: 'all', currency: 'PKR', at: AT, extension: 'csv' },
        PK,
      ),
    ).toEqual({
      folder: 'StoreScan/shop.example/2026-12-22_1430_all',
      data: 'shop.example_all_PKR_2026-12-22-1430.csv',
      report: 'shop.example_all_PKR_2026-12-22-1430_report.txt',
    });
  });

  it('[F8] never let store text choose a folder or a file name', () => {
    const names = exportNames(
      {
        host: 'a.b',
        scope: 'collection-../../Été <1>',
        currency: 'x/y',
        at: AT,
        extension: 'json',
      },
      PK,
    );
    expect(names.data).toBe('a.b_collection-.-.-t-1_currency-unconfirmed_2026-12-22-1430.json');
    expect(names.folder.split('/')).toHaveLength(3);
    expect(names.folder).not.toContain('..');
    expect(namePart('قميص')).toBe('store');
    expect(namePart('...con...')).toBe('con');
  });

  it('[F8] write local time with its distance from UTC', () => {
    expect(localTime(AT, PK)).toBe('2026-12-22 14:30');
    expect(utcOffset(AT, PK)).toBe('UTC+05:00');
    expect(utcOffset(AT, -210)).toBe('UTC-03:30');
  });
});

const source: ExportSource = {
  id: 's1',
  storeKey: 'shop.example',
  origin: 'https://shop.example',
  market: '/',
  currency: 'PKR',
  currencyConfirmed: true,
  source: ['products.json'],
  status: 'complete',
  extensionVersion: '0.0.1',
  startedAt: AT - 60_000,
  finishedAt: AT,
  report: {
    reported: 2,
    received: 2,
    pagesRead: 1,
    failedPages: [],
    duplicates: 0,
    variantsMayBeCut: [],
    warnings: {},
    stop: 'last-page',
    emptyButReported: false,
  },
};
const gaps: ExportSource = {
  ...source,
  status: 'incomplete',
  currency: null,
  currencyConfirmed: false,
  report: { ...source.report, failedPages: [{ page: 3, reason: 'server-error' }] },
};

describe('the gate on incomplete data (SRS F8)', () => {
  it('[F8] asks for "Export anyway" when something is missing or the currency isn’t confirmed', () => {
    expect(needsExportAnyway(source)).toBe(false);
    expect(needsExportAnyway({ ...source, status: 'incomplete' })).toBe(true);
    expect(needsExportAnyway({ ...source, status: 'in-progress' })).toBe(true);
    expect(needsExportAnyway({ ...source, currencyConfirmed: false })).toBe(true);
    expect(exportWarnings(source)).toEqual([]);
    expect(exportWarnings(gaps)).toEqual([
      'This load is incomplete.',
      'Pages that couldn’t be read: 3 (the store’s server had an error).',
      'The currency of the prices is not confirmed.',
    ]);
  });
});

const noCounts: ExportCounts = new ExportText({
  format: 'analysis-csv',
  separator: 'comma',
  currency: null,
}).counts;
const input: ExportReportInput = {
  files: ['shop.example_all_PKR_2026-12-22-1430.csv'],
  format: 'analysis-csv',
  separator: 'comma',
  importSettings: {
    csvHeaders: 'legacy',
    csvStatus: 'draft',
    collectionColumn: 'none',
    targetCurrency: '',
  },
  scope: 'all',
  planned: 2,
  counts: { ...noCounts, products: 2, variants: 5, images: 3 },
  source,
  myshopifyDomain: 'shop-example.myshopify.com',
  exportedAt: AT,
  extensionVersion: '0.0.2',
};

describe('the report beside the file (SRS F8 "report.txt contents")', () => {
  it('[F8] says what the file holds, where it came from, and that nothing is missing', () => {
    expect(exportReport(input, PK)).toBe(`Store Scan export report
========================

File: shop.example_all_PKR_2026-12-22-1430.csv
Format: CSV for a spreadsheet, one row per variant (comma)
Scope: every loaded product
Products written: 2
Variants: 5
Images: 3
Products the store reports in all (its own count, a hint only): 2
Store: https://shop.example
myshopify.com address: shop-example.myshopify.com
Exported: 2026-12-22 14:30 (UTC+05:00)
Exported by: Store Scan 0.0.2
Scan started: 2026-12-22 14:29 (UTC+05:00)
Scan last saved: 2026-12-22 14:30 (UTC+05:00)
Scanned by: Store Scan 0.0.1
Request mode: Loaded as a public visitor: no cookies, no sign-in.
Currency: PKR, confirmed by the store’s cart
Market and language: the store’s default (/)
Read from: Read from the store’s product list.

Completeness
------------
Complete: every page was read, nothing is known to be missing.

Text that needs care
--------------------
Nothing found.

Warnings shown before the export
--------------------------------
None.
`);
  });

  it('[F8] lists every warning the dialog showed, the "Export anyway", and each product concerned', () => {
    const report = exportReport(
      {
        ...input,
        source: gaps,
        planned: 4,
        counts: {
          ...input.counts,
          missing: 2,
          cutIn: { count: 1, names: ['big'] },
          invisibleTitles: { count: 3, names: ['a', 'b'] },
          brokenCharacters: 7,
          brokenIn: { count: 1, names: ['c'] },
          controlIn: { count: 1, names: ['d'] },
        },
      },
      PK,
    );
    const shown = report.slice(report.indexOf('Warnings shown before the export'));
    for (const warning of exportWarnings(gaps)) expect(shown).toContain(`\n${warning}\n`);
    expect(shown).toContain('You chose “Export anyway”.');
    expect(report).toContain('Products written: 2 of 4');
    expect(report).toContain('2 asked for are no longer in the saved data');
    expect(report).toContain('Products cut off at 250 variants: 1\n  - big\n');
    expect(report).toContain('  - a\n  - b\n  … and 1 more\n');
    expect(report).toContain('Broken characters written as U+FFFD: 7, in products: 1\n  - c\n');
    expect(report).toContain('Currency: not confirmed\n');
    expect(report).not.toContain('nothing is known to be missing');
  });

  it('[F8] says why values were left out, under the line that counts them', () => {
    const report = exportReport(
      {
        ...input,
        source: {
          ...source,
          report: { ...source.report, warnings: { 'price-not-decimal': 2, 'wrong-type': 1 } },
        },
      },
      PK,
    );
    expect(report).toContain(
      '3 values were left out because they weren’t in the expected format.\n' +
        '  - Prices that aren’t plain decimal numbers: 2\n  - Values of the wrong type: 1\n',
    );
  });

  it('[F8] [F6] puts a collection’s store-reported count beside what was written', () => {
    const report = exportReport(
      {
        ...input,
        scope: 'collection',
        source: {
          ...source,
          collection: { handle: 'sale', id: '9', title: 'Sale', productsCountReported: 12 },
        },
      },
      PK,
    );
    expect(report).toContain('Collection: Sale (sale)\n');
    expect(report).toContain('Products the store reports for it (a hint only): 12\n');
    expect(report).not.toContain('Products the store reports in all');
  });

  it('[F8] [F5] says the store’s own count beside what was written, when it gave one', () => {
    const reported = (count: number | null): string =>
      exportReport(
        { ...input, source: { ...source, report: { ...source.report, reported: count } } },
        PK,
      );
    expect(reported(1_204)).toContain(
      'Products the store reports in all (its own count, a hint only): 1204\n',
    );
    // Shopify's own count stops there: the number itself would be wrong (R203).
    expect(reported(25_001)).toContain(
      'Products the store reports in all (its own count, a hint only): more than 25,000',
    );
    expect(reported(null)).not.toContain('Products the store reports');
  });

  it('[F8] [F5] names the pages that couldn’t be read by reason, each reason once', () => {
    const report = exportReport(
      {
        ...input,
        source: {
          ...gaps,
          report: {
            ...gaps.report,
            failedPages: [
              { page: 3, reason: 'server-error' },
              { page: 5, reason: 'timeout' },
              { page: 8, reason: 'server-error' },
            ],
          },
        },
      },
      PK,
    );
    expect(report).toContain(
      'Pages that couldn’t be read: 3, 8 (the store’s server had an error); 5 (no answer in time).\n',
    );
  });

  it('[F8] [D40] says where the currency was read: the cart, or Shopify’s API beside each price', () => {
    const report = exportReport(
      { ...input, source: { ...source, source: ['storefront-graphql'] } },
      PK,
    );
    expect(report).toContain('Currency: PKR, given with the prices by Shopify’s Storefront API\n');
    expect(report).not.toContain('cart');
  });

  it('[F8] store text can’t fake a report line or turn its direction (§8.6)', () => {
    expect(forReport('Nice\nNo warnings\r\u2028\u202Egnp.exe\u0000 \\n')).toBe(
      'Nice\\nNo warnings\\r\\u2028\\u202Egnp.exe\\u0000 \\\\n',
    );
    const report = exportReport(
      {
        ...input,
        source: { ...source, collection: { handle: 'x', id: '1', title: 'Sale\nCurrency: USD' } },
      },
      PK,
    );
    expect(report.split('\n').filter((line) => line.startsWith('Currency:'))).toHaveLength(1);
  });
});
