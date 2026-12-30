// Barcode and weight enrichment's rules (SRS F5 "Enrichment"; docs/DESIGN.md §6.2; D78): only
// blanks are filled, prices are only compared, and the run's cursor, question and report.
// Products are made up.
import { describe, expect, it } from 'vitest';
import {
  approvedEnrich,
  enrichAsk,
  enrichmentReport,
  enrichRecord,
  firstEnrichCursor,
  isEnrichComplete,
  mustAskEnrich,
  priceStyleOfRecord,
  readEnrichCursor,
  settleEnrichItem,
  stopEnrich,
  type EnrichCursor,
  type EnrichResult,
} from '../../src/core/catalog/enrich';
import type { ProductRecord } from '../../src/core/catalog/record';
import { readProductJs } from '../../src/core/shopify/product-js';

const listed: ProductRecord = {
  id: '101',
  handle: 'lawn-shirt',
  title: 'Lawn shirt',
  tags: [],
  options: [{ name: 'Size', values: ['M', 'L'] }],
  images: [],
  variants: [
    { id: '1001', options: ['M'], price: '1500.00', grams: 250 },
    { id: '1002', options: ['L'], price: '1700.00' },
  ],
};

/** The same product as its `.js` answers it: integer prices, `weight` in grams. */
const jsAnswer = (overrides: { price?: number; variants?: unknown[] } = {}) => ({
  id: 101,
  handle: 'lawn-shirt',
  title: 'Lawn shirt',
  options: [{ name: 'Size', position: 1, values: ['M', 'L'] }],
  images: [],
  variants: overrides.variants ?? [
    {
      id: 1001,
      option1: 'M',
      price: overrides.price ?? 150000,
      barcode: '4006381333931',
      weight: 300,
      inventory_management: 'shopify',
    },
    { id: 1002, option1: 'L', price: 170000, barcode: '', weight: 320, inventory_management: null },
  ],
});

const jsRecord = (value: unknown, style = priceStyleOfRecord(listed)): ProductRecord => {
  const read = readProductJs(value, style);
  if (read.product === null) throw new Error('not a product');
  return read.product.record;
};

describe('filling what the list left blank (SRS F5, DESIGN §6.2)', () => {
  it('[D78] fills a blank barcode, weight and stock tracker; never replaces a value or uses an empty barcode', () => {
    const result = enrichRecord(listed, jsRecord(jsAnswer()));
    if (result.kind !== 'compared') throw new Error(result.kind);
    expect(result.fields).toEqual(['barcode', 'grams', 'inventoryManagement']);
    expect(result.filled).toEqual({ barcode: 1, grams: 1, inventoryManagement: 1 });
    expect(result.record.variants).toEqual([
      // 250 g came with the list: it stays, though the `.js` says 300.
      {
        id: '1001',
        options: ['M'],
        price: '1500.00',
        grams: 250,
        barcode: '4006381333931',
        inventoryManagement: 'shopify',
      },
      // An empty barcode isn't one, and no tracker stays no tracker.
      { id: '1002', options: ['L'], price: '1700.00', grams: 320 },
    ]);
    expect(result.priceDiffers).toBe(false);
    expect(result.changed).toBe(false);
    // The saved record itself is untouched.
    expect(listed.variants[0]).not.toHaveProperty('barcode');
  });

  it('[D78] prices are only compared: a different one is reported and the list’s stays', () => {
    const result = enrichRecord(listed, jsRecord(jsAnswer({ price: 140000 })));
    if (result.kind !== 'compared') throw new Error(result.kind);
    expect(result.priceDiffers).toBe(true);
    expect(result.record.variants[0]?.price).toBe('1500.00');
  });

  it('[D78] a zero-decimal currency is compared on the list’s own writing (spike 13)', () => {
    const yen: ProductRecord = {
      ...listed,
      variants: [{ id: '1001', options: ['M'], price: '1500' }],
    };
    expect(priceStyleOfRecord(yen)).toBe('whole');
    const result = enrichRecord(
      yen,
      jsRecord(jsAnswer({ variants: [{ id: 1001, price: 150000 }] }), priceStyleOfRecord(yen)),
    );
    expect(result).toMatchObject({ kind: 'compared', priceDiffers: false });
  });

  it('[D78] nothing is taken from another product, and other variants mean the product changed', () => {
    expect(enrichRecord(listed, { ...jsRecord(jsAnswer()), id: '999' })).toEqual({
      kind: 'other-product',
    });
    const fewer = enrichRecord(
      listed,
      jsRecord(jsAnswer({ variants: [{ id: 1001, price: 150000, barcode: '123' }] })),
    );
    expect(fewer).toMatchObject({ kind: 'compared', changed: true, fields: ['barcode'] });
    // Nothing new: the very same record comes back, so its hash doesn't change.
    const same = enrichRecord(listed, listed);
    expect(same).toMatchObject({ kind: 'compared', fields: [] });
    if (same.kind === 'compared') expect(same.record).toBe(listed);
  });

  it('[D78] the `.js` reader keeps who tracks the stock', () => {
    expect(jsRecord(jsAnswer()).variants.map((variant) => variant.inventoryManagement)).toEqual([
      'shopify',
      undefined,
    ]);
  });
});

const compared = (fields: ('barcode' | 'grams')[], priceDiffers = false): EnrichResult => ({
  kind: 'compared',
  enriched: {
    kind: 'compared',
    record: listed,
    fields,
    filled: {
      barcode: fields.includes('barcode') ? 2 : 0,
      grams: fields.includes('grams') ? 1 : 0,
      inventoryManagement: 0,
    },
    priceDiffers,
    changed: false,
  },
});

const failed = (reason: 'server-error' | 'not-available' | 'unusable-handle'): EnrichResult => ({
  kind: 'failed',
  reason,
});

describe('the run, product by product (SRS F5)', () => {
  it('[D78] counts each product; a 404 or an unusable handle never stops it, two failures in a row do', () => {
    let cursor = firstEnrichCursor(6);
    for (const result of [
      compared(['barcode', 'grams'], true),
      compared([]),
      failed('not-available'),
      failed('server-error'),
      failed('unusable-handle'),
    ]) {
      cursor = settleEnrichItem(cursor, result);
    }
    expect(cursor).toMatchObject({ nextItem: 5, failedInARow: 1, stop: null });
    expect(cursor.counts).toEqual({
      checked: 2,
      filledProducts: 1,
      barcode: 2,
      grams: 1,
      inventoryManagement: 0,
      priceDiffers: 1,
      changed: 0,
      replaced: 0,
      notFound: 1,
      failed: 2,
    });
    expect(settleEnrichItem(cursor, failed('server-error')).stop).toBe('products-failing');
    expect(settleEnrichItem(cursor, compared([])).stop).toBe('last-product');
    expect(settleEnrichItem(cursor, { kind: 'other-product' }).counts.replaced).toBe(1);
  });

  it('[D78] asks first above the setting, once; the question counts the products left and the pace so far', () => {
    const cursor = firstEnrichCursor(1_200);
    expect(mustAskEnrich(cursor, 1_000)).toBe(true);
    expect(mustAskEnrich(cursor, 1_200)).toBe(false);
    expect(mustAskEnrich(firstEnrichCursor(0), 0)).toBe(false);
    expect(enrichAsk(cursor)).toEqual({
      unit: 'enrichment',
      requests: 1_200,
      perRequest: null,
      timeMs: null,
    });
    const asked: EnrichCursor = {
      ...cursor,
      nextItem: 200,
      requests: 200,
      waitedMs: 100_000,
      ask: enrichAsk({ ...cursor, nextItem: 200, requests: 200, waitedMs: 100_000 }),
    };
    expect(asked.ask).toMatchObject({ requests: 1_000, timeMs: 500_000 });
    const resumed = approvedEnrich(asked);
    expect(resumed).toMatchObject({ approved: true, ask: null });
    expect(mustAskEnrich(resumed, 0)).toBe(false);
  });

  it('[D78] reads its saved cursor back, and refuses one it didn’t write', () => {
    const cursor = settleEnrichItem(firstEnrichCursor(3), compared(['barcode']));
    expect(readEnrichCursor(JSON.parse(JSON.stringify(cursor)))).toEqual(cursor);
    expect(readEnrichCursor({ ...cursor, v: 99 })).toBeNull();
    expect(readEnrichCursor({ ...cursor, counts: { ...cursor.counts, failed: -1 } })).toBeNull();
    expect(readEnrichCursor({ ...cursor, approved: 'yes' })).toBeNull();
  });

  it('[D78] complete only when every chosen product was read; a stopped run keeps its counts', () => {
    let cursor = firstEnrichCursor(2);
    cursor = settleEnrichItem(cursor, compared(['barcode']));
    cursor = settleEnrichItem(cursor, compared([]));
    expect(isEnrichComplete(enrichmentReport('job', cursor, 5))).toBe(true);
    const gone = settleEnrichItem(
      settleEnrichItem(firstEnrichCursor(2), compared([])),
      failed('not-available'),
    );
    const report = enrichmentReport('job', gone, 5);
    expect(report).toMatchObject({ jobId: 'job', listed: 2, at: 5, checked: 1, notFound: 1 });
    expect(isEnrichComplete(report)).toBe(false);
    const stopped = stopEnrich(
      settleEnrichItem(firstEnrichCursor(3), compared([])),
      'stopped-by-store',
    );
    expect(enrichmentReport('job', stopped, 5)).toMatchObject({
      stop: 'stopped-by-store',
      checked: 1,
    });
    expect(firstEnrichCursor(0).stop).toBe('last-product');
  });
});
