// A comparison as a file, and the report beside it (SRS F13 "Comparison export", F8; docs/DESIGN.md
// §7.6, §8.2, §8.6). The store and its products are made up.
import { describe, expect, it } from 'vitest';
import {
  ChangesText,
  type ChangesContent,
  type ChangesFormat,
  type FileChange,
} from '../../src/core/export/changes';
import { changesReport } from '../../src/core/export/changes-report';
import type { ChangeGroup, Comparison } from '../../src/core/history/changes';
import type { Change, ComparedList, ComparedProducts } from '../../src/core/history/compare';
import type { ChangeWords } from '../../src/core/history/compare-words';
import { localTime } from '../../src/core/export/names';
import { STRINGS } from '../../src/shared/strings';

const AT = { before: Date.UTC(2026, 11, 3, 9), after: Date.UTC(2026, 11, 10, 9) };
const LOAD = {
  startedAt: '2026-12-03T08:59:00.000Z',
  finishedAt: '2026-12-03T09:00:00.000Z',
  status: 'complete',
  marketPrefix: '/',
  extensionVersion: '1.0.0',
  count: 12,
};

const content = (
  format: ChangesFormat,
  fields: Partial<ChangesContent> = {},
  words: Partial<ChangeWords> = {},
): ChangesContent => {
  const all: ChangeWords = { of: 'products', currency: 'USD', presence: 'sure', ...words };
  return {
    format,
    separator: 'comma',
    words: all,
    group: null,
    between: AT,
    meta: {
      store: { host: 'shop.example', origin: 'https://shop.example' },
      compared: { kind: all.of },
      changes: 'all',
      earlierLoad: LOAD,
      laterLoad: LOAD,
    },
    exportedAt: Date.UTC(2026, 11, 24),
    version: '1.0.0',
    ...fields,
  };
};
const SHIRT = { id: '7', handle: 'shirt', title: 'Shirt' };
const M = { id: '71', name: 'M' };
const asChanges = (changes: Change[]): FileChange[] => changes.map((change) => ({ change }));

/** Each row without the two times, which are the same on all of them. */
function rows(input: ChangesContent, changes: FileChange[]): string[] {
  const file = new ChangesText(input);
  const times = `,${localTime(AT.before)},${localTime(AT.after)}`;
  return file
    .item(SHIRT, changes)
    .trimEnd()
    .split('\n')
    .map((row) => {
      expect(row.endsWith(times)).toBe(true);
      return row.slice(0, -times.length);
    });
}

describe('the CSV of a comparison (F13 "Comparison export")', () => {
  it('[F13] [F8] starts as every spreadsheet file does, with a column for each fact', () => {
    expect(new ChangesText(content('analysis-csv')).head()).toBe(
      '\uFEFFChange,Product ID,Variant ID,Handle,Title,Variant,Field,Old value,New value,Currency,Earlier load finished,Later load started\n',
    );
    const semicolon = new ChangesText(content('analysis-csv', { separator: 'semicolon' }));
    expect(semicolon.item(SHIRT, asChanges([PRICE]))).toContain(';Price;20,00;18,00;USD;');
  });

  const PRICE: Change = { field: 'price', variant: M, before: '20.00', after: '18.00' };

  it('[F13] one row per change, with the old and the new value; the currency beside prices only', () => {
    const changes: Change[] = [
      { field: 'title', before: 'Shirt, old', after: 'Shirt' },
      { field: 'description' },
      { field: 'tags', added: ['new', 'red'], gone: ['old'] },
      { field: 'images', added: 2, gone: 1, replaced: 0, moved: true },
      PRICE,
      { field: 'compareAtPrice', variant: M, before: null, after: '30.00' },
      { field: 'onSale', variant: M, before: 'no', after: 'yes' },
      { field: 'grams', variant: M, before: '200', after: null },
      { field: 'variantGone', variant: { id: '72', name: 'L' } },
    ];
    expect(rows(content('analysis-csv'), asChanges(changes))).toEqual([
      'Title changed,7,,shirt,Shirt,,Title,"Shirt, old",Shirt,',
      'Description changed,7,,shirt,Shirt,,Description,,,',
      'Tags changed,7,,shirt,Shirt,,Tags added,,"new, red",',
      'Tags changed,7,,shirt,Shirt,,Tags no longer there,old,,',
      'Images changed,7,,shirt,Shirt,,Images added,,2,',
      'Images changed,7,,shirt,Shirt,,Images no longer there,1,,',
      'Images changed,7,,shirt,Shirt,,Order of the images,,,',
      'Price lower,7,71,shirt,Shirt,M,Price,20.00,18.00,USD',
      'Compare-at price changed,7,71,shirt,Shirt,M,Compare-at price,,30.00,USD',
      'Sale started,7,71,shirt,Shirt,M,On sale,No,Yes,',
      'Other details changed,7,71,shirt,Shirt,M,Weight,200,,',
      'Variants no longer listed,7,72,shirt,Shirt,L,,,,',
    ]);
    const unsure = rows(content('analysis-csv', {}, { currency: null }), asChanges([PRICE]));
    expect(unsure[0]).toContain('20.00,18.00,not confirmed');
  });

  it('[F13] a value a spreadsheet would run as a formula is made plain (B7)', () => {
    const changes: Change[] = [
      { field: 'sku', variant: M, before: '-1+2', after: '=HYPERLINK("x")' },
    ];
    expect(rows(content('analysis-csv'), asChanges(changes))).toEqual([
      `Other details changed,7,71,shirt,Shirt,M,SKU,'-1+2,"'=HYPERLINK(""x"")",`,
    ]);
  });

  it('[F13] in words as careful as the screen’s: a collection’s products, and loads with gaps', () => {
    const only = (group: ChangeGroup, words: Partial<ChangeWords>) =>
      rows(content('analysis-csv', {}, words), [{ group }])[0]?.split(',')[0];
    expect(only('gone', {})).toBe('No longer public');
    expect(only('gone', { of: 'collection' })).toBe('No longer in this collection');
    expect(only('only-before', { presence: 'gaps' })).toBe(
      'Not seen in the later load (a load had gaps)',
    );
  });

  it('[F13] one kind of change only, and nothing for a product without it', () => {
    const file = new ChangesText(content('analysis-csv', { group: 'price-down' }));
    const title: Change = { field: 'title', before: 'A', after: 'Shirt' };
    expect(
      file
        .item(SHIRT, asChanges([title, PRICE]))
        .trimEnd()
        .split('\n'),
    ).toHaveLength(1);
    expect(file.item(SHIRT, asChanges([title]))).toBe('');
    expect(file.counts).toMatchObject({ rows: 1, items: 1 });
  });

  it('[F13] [F6] collections: a row for every product that came in or went out, by name if known', () => {
    const file = content('analysis-csv', {}, { of: 'collections', currency: null });
    expect(new ChangesText(file).head()).toContain(
      'Change,Collection ID,Handle,Title,Field,Old value,New value,Product ID,Product handle,Product title,',
    );
    const changes: FileChange[] = [
      { change: { field: 'productsCount', before: '12', after: '13' } },
      { change: { field: 'collectionImage' } },
      { group: 'members-added', product: { id: '9', handle: 'coat', title: 'Coat' } },
      { group: 'members-gone', product: { id: '8' } },
    ];
    expect(rows(file, changes)).toEqual([
      'Store’s own product count changed,7,shirt,Shirt,"Products, by the store’s own count",12,13,,,',
      'Image changed,7,shirt,Shirt,Image,,,,,',
      'Products came in,7,shirt,Shirt,,,,9,coat,Coat',
      'Products went out,7,shirt,Shirt,,,,8,,',
    ]);
  });
});

describe('the JSON of a comparison (F13)', () => {
  const written = (input: ChangesContent, items: FileChange[][]) => {
    const file = new ChangesText(input);
    const texts = items.map((changes) => file.item(SHIRT, changes)).filter((text) => text !== '');
    const body = texts.map((text, i) => file.between(i === 0) + text).join('');
    return JSON.parse(file.head() + body + file.tail()) as {
      meta: Record<string, unknown>;
      changes: Record<string, unknown>[];
    };
  };

  it('[F13] the same changes under fixed names, with what was compared', () => {
    const { meta, changes } = written(content('json'), [
      asChanges([
        { field: 'price', variant: M, before: '20.00', after: '18.00' },
        { field: 'tags', added: ['new'], gone: [] },
      ]),
      [{ group: 'gone' }],
    ]);
    expect(meta).toMatchObject({
      format: 'store-scan-changes',
      formatVersion: 1,
      store: { host: 'shop.example' },
      compared: { kind: 'products' },
      changes: 'all',
      earlierLoad: LOAD,
    });
    const shirt = { productId: '7', handle: 'shirt', title: 'Shirt' };
    expect(changes).toEqual([
      {
        change: 'price-down',
        ...shirt,
        variantId: '71',
        variant: 'M',
        field: 'price',
        before: '20.00',
        after: '18.00',
      },
      { change: 'tags', ...shirt, field: 'tags', added: ['new'], gone: [] },
      { change: 'gone', ...shirt },
    ]);
  });

  it('[F13] a collection’s products; and a file without a single change is still whole', () => {
    const lists = content('json', {}, { of: 'collections', currency: null });
    expect(
      written(lists, [[{ group: 'members-gone', product: { id: '8', title: 'Hat' } }]]).changes,
    ).toEqual([
      {
        change: 'members-gone',
        collectionId: '7',
        handle: 'shirt',
        title: 'Shirt',
        productId: '8',
        productTitle: 'Hat',
      },
    ]);
    expect(written(lists, []).changes).toEqual([]);
  });
});

describe('the report beside it (F8 "report.txt contents")', () => {
  const load = (fields: Partial<ComparedProducts> = {}): ComparedProducts => ({
    id: 'a',
    kind: 'catalog',
    status: 'complete',
    market: '/',
    currency: 'USD',
    currencyConfirmed: true,
    source: ['products.json'],
    extensionVersion: '1.0.0',
    startedAt: AT.before - 60_000,
    finishedAt: AT.before,
    report: { variantsMayBeCut: [] },
    ...fields,
  });
  const comparison: Comparison = {
    items: [{ id: '7', title: 'Shirt', handle: 'shirt', groups: ['price-down'] }],
    counts: { 'price-down': { items: 1, parts: 2 } },
    same: 11,
    cut: 1,
    unread: 0,
  };

  it('[F13] [F8] both loads, every count, and why some of it may mean nothing', () => {
    const input = content('analysis-csv', { group: 'price-down' }, { presence: 'gaps' });
    const file = new ChangesText(input);
    file.item(
      { ...SHIRT, title: 'Sh\uD800irt' },
      asChanges([{ field: 'price', variant: M, before: '20.00', after: '18.00' }]),
    );
    const text = changesReport(
      {
        files: ['changes.csv'],
        content: input,
        counts: file.counts,
        comparison,
        before: load(),
        after: load({ status: 'incomplete', startedAt: AT.after, finishedAt: AT.after + 60_000 }),
        how: {
          kind: 'comparable',
          differs: [],
          currencyConfirmed: true,
          overlap: false,
          rules: { alike: true, presence: 'gaps' },
        },
        myshopifyDomain: null,
      },
      0,
    );
    expect(text).toContain('Changes: Only “Price lower”');
    expect(text).toContain('Changes written: 1');
    expect(text).toContain('Store: https://shop.example');
    expect(text).toContain('Scan last saved: 2026-12-03 09:00 (UTC+00:00)\nHow it ended: complete');
    expect(text).toContain('How it ended: incomplete');
    expect(text).toContain(
      `${STRINGS.export.report.read}: ${STRINGS.catalog.source['products.json']}`,
    );
    expect(text).toContain('1 product came, went or changed. 11 products stayed the same.');
    expect(text).toContain('Price lower: 1 product, 2 variants');
    expect(text).toContain(STRINGS.compare.cut(1));
    expect(text).toContain('Changes between 2026-12-03 09:00 (UTC+00:00) and 2026-12-10 09:00');
    expect(text).toContain(STRINGS.compare.gaps(false, true));
    expect(text).toContain('Broken characters written as U+FFFD: 1, in entries: 1');
  });

  it('[F13] [F6] collection lists have no currency, and say what wasn’t compared', () => {
    const input = content('json', {}, { of: 'collections', currency: null });
    const list = (at: number): ComparedList => ({
      id: 'l',
      kind: 'collection-list',
      status: 'complete',
      market: '/fr/',
      extensionVersion: '1.0.0',
      startedAt: at,
      finishedAt: at,
    });
    const text = changesReport({
      files: ['c.json'],
      content: input,
      counts: new ChangesText(input).counts,
      comparison: { ...comparison, counts: { count: { items: 1, parts: 0 } }, cut: 0 },
      before: list(AT.before),
      after: list(AT.after),
      how: {
        kind: 'comparable',
        differs: [],
        currencyConfirmed: true,
        overlap: false,
        rules: { alike: true, presence: 'sure' },
        members: 'one',
      },
      myshopifyDomain: 'made-up.myshopify.com',
    });
    expect(text).not.toContain('Currency');
    expect(text).toContain('It holds: 12 collections');
    expect(text).toContain('Store’s own product count changed: 1 collection');
    expect(text).toContain(STRINGS.compare.members.one);
    expect(text).toContain(STRINGS.export.report.textFine);
    expect(text).toContain('made-up.myshopify.com');
  });
});
