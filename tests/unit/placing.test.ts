// The Shopify CSV's optional "Collection" column (SRS F6 "Migration warnings", F14, R62, R313–R316;
// docs/DESIGN.md §8.3): which collection a rule picks, where its name goes, and what the dialog and
// the report say about it. Files are read back with the upload tool's own validator. All made up.
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { MembershipReport } from '../../src/core/catalog/membership';
import type { ProductRecord } from '../../src/core/catalog/record';
import {
  importNotes,
  needsExportAnyway,
  type ExportSource,
  type ImportSettings,
} from '../../src/core/export/notes';
import {
  isPlacingComplete,
  placingOrder,
  sharedNames,
  type PlacingCollection,
  type PlacingRun,
} from '../../src/core/export/placing';
import { exportReport } from '../../src/core/export/report';
import { ShopifyParts } from '../../src/core/export/shopify-parts';
import { checkPart } from '../../src/core/export/validate-part';
import { STRINGS } from '../../src/shared/strings';
import { validateFile } from '../../vendor/upload-tool-core/pipeline/validate';

const S = STRINGS.export.shopify;
const AT = Date.UTC(2026, 11, 22, 9, 30);
const facts = { source: 'products.json' as const, fetchedAt: AT };

const one = (id: string, title: string, products = 1): PlacingCollection => ({
  id,
  handle: `c-${id}`,
  title,
  products,
});

const product = (id: string, variants = 1): ProductRecord => ({
  id,
  handle: `p-${id}`,
  title: `Product ${id}`,
  tags: [],
  options: [{ name: 'Size', values: Array.from({ length: variants }, (_, n) => `S${n}`) }],
  images: [],
  variants: Array.from({ length: variants }, (_, n) => ({
    id: `${id}${n}`,
    options: [`S${n}`],
    price: '5.00',
  })),
});

/** The one file these products make, with their collections by product id. */
function file(
  products: readonly ProductRecord[],
  placed: Record<string, PlacingCollection>,
  headers: 'legacy' | 'current' = 'legacy',
) {
  const format = { headers, status: 'draft' as const, origin: 'https://shop.example' };
  const parts = new ShopifyParts(format, null, undefined, new Map(Object.entries(placed)));
  for (const each of products) parts.add(each, facts);
  const last = parts.end();
  if (last === null) throw new Error('no file');
  checkPart(parts.check, last);
  const text = new TextDecoder().decode(last.bytes);
  return {
    text,
    bytes: last.bytes,
    rows: parse(text, { columns: true }) as Record<string, string>[],
    check: parts.check,
    counts: parts.counts,
  };
}

const run = (membership: Partial<MembershipReport> = {}): PlacingRun => ({
  id: 'run',
  finishedAt: AT,
  report: {
    reported: 3,
    received: 3,
    pagesRead: 1,
    failedPages: [],
    duplicates: 0,
    warnings: {},
    stop: 'last-page',
  },
  membership: {
    collections: 3,
    read: 3,
    notPublished: 0,
    notReached: 0,
    members: 4,
    gaps: [],
    stop: null,
    done: true,
    ...membership,
  },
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
    reported: 3,
    received: 3,
    pagesRead: 1,
    failedPages: [],
    duplicates: 0,
    variantsMayBeCut: [],
    warnings: {},
    stop: 'last-page',
    emptyButReported: false,
  },
};

const settings = (
  collectionColumn: ImportSettings['collectionColumn'] = 'mostSpecific',
): ImportSettings => ({
  csvHeaders: 'legacy',
  csvStatus: 'draft',
  collectionColumn,
  targetCurrency: '',
});

describe('which collection a product gets (SRS F6, R62)', () => {
  const titles = (list: readonly PlacingCollection[], rule: 'firstFound' | 'mostSpecific') =>
    placingOrder(list, rule).map(({ title }) => title);

  it('[F6] first found keeps the store’s order; most specific takes the smallest, then by name', () => {
    const list = [
      one('1', 'All', 90),
      one('2', 'sale 10', 4),
      one('3', 'Shirts', 30),
      one('4', 'Sale 9', 4),
      one('5', 'eid', 4),
    ];
    expect(titles(list, 'firstFound')).toEqual(['All', 'sale 10', 'Shirts', 'Sale 9', 'eid']);
    expect(titles(list, 'mostSpecific')).toEqual(['eid', 'Sale 9', 'sale 10', 'Shirts', 'All']);
    // The list itself is left as it was.
    expect(list[0]?.title).toBe('All');
  });

  it('[F6] a collection without a name can’t be written, so it claims no product', () => {
    const list = [one('1', '', 1), one('2', ' \n', 1), one('3', 'Shirts', 9)];
    expect(titles(list, 'mostSpecific')).toEqual(['Shirts']);
    expect(titles(list, 'firstFound')).toEqual(['Shirts']);
  });
});

describe('the "Collection" column (SRS F6, F8; DESIGN §8.3)', () => {
  it.each(['legacy', 'current'] as const)(
    '[F6] [F8] [D11] %s names: last column, on the product’s first row, as the upload tool reads it',
    (headers) => {
      const shirts = one('1', 'Shirts, "Summer"');
      const made = file([product('1', 3), product('2')], { 1: shirts }, headers);
      const [header = ''] = made.text.split('\n');
      expect(header.trimEnd().split(',').at(-1)).toBe('Collection');
      expect(made.rows.map((row) => row['Collection'])).toEqual(['Shirts, "Summer"', '', '', '']);
      const read = validateFile(made.bytes);
      expect(read.findings.filter(({ severity }) => severity === 'error')).toEqual([]);
      expect(read.products.map(({ fields }) => fields.collection)).toMatchObject([
        { state: 'value', value: 'Shirts, "Summer"' },
        { state: 'blank' },
      ]);
    },
  );

  it('[F6] there is no such column unless a rule was chosen', () => {
    const format = {
      headers: 'legacy' as const,
      status: 'draft' as const,
      origin: 'https://x.test',
    };
    const parts = new ShopifyParts(format, null);
    parts.add(product('1'), facts);
    expect(new TextDecoder().decode(parts.end()?.bytes)).not.toContain('Collection');
    expect(parts.check.placed).toBeUndefined();
  });

  it('[F6] [D11] a name over Shopify’s 255 characters is a problem to agree to', () => {
    const { check } = file([product('1')], { 1: one('1', 'x'.repeat(256)) });
    expect(check.errors.count).toBe(1);
    expect(check.errors.found[0]?.handle).toBe('p-1');
  });

  it('[F8] a name that needs care is counted like the product’s other text', () => {
    const { check, counts } = file([product('1')], { 1: one('1', '=Sale \u0007 \ud800') });
    expect(check.formulaLike.names).toEqual(['p-1: Collection']);
    expect(counts.brokenCharacters).toBe(1);
    expect(counts.controlIn.names).toEqual(['p-1']);
  });
});

describe('what the dialog and the report say about it (SRS F6, F8)', () => {
  it('[F6] none: products go in no collection; a rule: what an import does with the names', () => {
    const none = importNotes(source, settings('none'));
    expect(none).toContain(S.collections);
    expect(none).not.toContain(S.placedReplaces);
    for (const rule of ['firstFound', 'mostSpecific'] as const) {
      const lines = importNotes(source, settings(rule), run());
      for (const line of [S.placed(rule), S.placedCreates, S.placedReplaces, S.placedRefused]) {
        expect(lines).toContain(line);
      }
      expect(lines).not.toContain(S.collections);
      expect(lines).not.toContain(S.placedIncomplete);
    }
    expect(S.placed('firstFound')).not.toBe(S.placed('mostSpecific'));
  });

  it('[F6] [F8] a run that didn’t read every collection needs "Export anyway"', () => {
    expect(needsExportAnyway(source)).toBe(false);
    expect(needsExportAnyway(source, run())).toBe(false);
    const gaps = [{ handle: 'c-2', collectionId: '2', failedPages: [], reason: 'not-found' }];
    for (const partial of [
      run({ notReached: 1, stop: 'pages-failing' }),
      run({ gaps: gaps as unknown as MembershipReport['gaps'] }),
      { id: 'run', finishedAt: AT, report: run().report },
    ]) {
      expect(isPlacingComplete(partial)).toBe(false);
      expect(needsExportAnyway(source, partial)).toBe(true);
      expect(importNotes(source, settings(), partial)).toContain(S.placedIncomplete);
    }
  });

  it('[F6] [F8] the report names the collections used, the products without one, and shared names', () => {
    const made = file([product('1'), product('2'), product('3'), product('4')], {
      1: one('1', 'Sale\nErrors: 0', 9),
      2: one('1', 'Sale\nErrors: 0', 9),
      3: one('2', 'Eid', 5),
    });
    const input = {
      files: ['x.csv'],
      format: 'shopify-csv' as const,
      separator: 'comma' as const,
      importSettings: settings(),
      scope: 'all' as const,
      planned: 4,
      counts: made.counts,
      source,
      myshopifyDomain: null,
      exportedAt: AT,
      extensionVersion: '0.0.2',
    };
    const text = exportReport({ ...input, run: run() }, 300);
    expect(text).toContain('Collection of each product\n--------------------------\n');
    expect(text).toContain('Read from the store, finished: 2026-12-22 14:30');
    expect(text).toContain(`${STRINGS.collections.membershipRead(3, 3)}\n`);
    // How many of this file's products, not the collection's size; store text stays on its line.
    expect(text).toContain(
      'Collections named in the file: 2\n  - Sale\\nErrors: 0 (c-1): 2 products\n  - Eid (c-2): 1 product\n',
    );
    expect(text).not.toContain('\nErrors: 0');
    expect(text).toContain('Products in no collection, so left blank: 1\n  - p-4\n');
    expect(text).not.toContain('Names shared');
    for (const line of importNotes(source, settings(), run()))
      expect(text).toContain(`\n${line}\n`);
    expect(text).not.toContain('You chose “Export anyway”.');
    const partial = exportReport({ ...input, run: run({ notReached: 1 }) }, 300);
    expect(partial).toContain('You chose “Export anyway”.');

    const twins = file([product('1'), product('2')], { 1: one('1', 'Sale'), 2: one('2', 'Sale ') });
    expect(sharedNames(twins.check.placed!)).toEqual([{ title: 'Sale', handles: ['c-1', 'c-2'] }]);
    expect(exportReport({ ...input, counts: twins.counts, run: run() }, 300)).toContain(
      'makes into one: 1\n  - Sale: c-1, c-2\n',
    );
  });
});
