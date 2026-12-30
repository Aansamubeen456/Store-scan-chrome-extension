// Variants past 250 (SRS F5 step 2b; docs/DESIGN.md §6.2, §6.3): when the Storefront API's answer is of the
// list's own market, what is added to the product, and when the user is asked first. The loads are in
// `tests/browser/further-variants.test.ts`. Every value here is made up.
import { describe, expect, it } from 'vitest';
import type { ProductRecord, VariantRecord } from '../../src/core/catalog/record';
import {
  addVariants,
  askForVariants,
  sameMarket,
  settleVariants,
  variantMarkets,
  variantsPending,
  type VariantsCursor,
} from '../../src/core/catalog/variants';
import { firstCursor } from '../../src/core/catalog/load';

const variant = (n: number, more: Partial<VariantRecord> = {}): VariantRecord => ({
  id: String(n),
  options: [`V${n}`],
  price: '15.00',
  ...more,
});
const product = (more: Partial<ProductRecord> = {}): ProductRecord => ({
  id: '7',
  handle: 'tee',
  tags: [],
  options: [{ name: 'Size', values: ['V1', 'V2'] }],
  variants: [variant(1), variant(2)],
  images: [],
  ...more,
});
const read = (variants: VariantRecord[], currencies = ['PKR']) => ({ variants, currencies });
const cursorWith = (more: Partial<VariantsCursor>): VariantsCursor => ({
  ...firstCursor(null),
  ...more,
});

describe('variants past the 250 Shopify lists (SRS F5 step 2b)', () => {
  it('[F5] adds what the list lacks, after its own, and leaves those as they were', () => {
    const listed = product({ variants: [variant(1, { sku: 'A' }), variant(2)] });
    const result = addVariants(listed, 'PKR', read([variant(2), variant(1), variant(3)]));
    expect(result).toMatchObject({ kind: 'complete', added: 1 });
    if (result.kind !== 'complete') return;
    expect(result.record.variants).toEqual([variant(1, { sku: 'A' }), variant(2), variant(3)]);
    expect(listed.variants).toHaveLength(2);
    // Exactly 250: nothing to add, and the record is the very same.
    const whole = addVariants(listed, 'PKR', read([variant(1), variant(2)]));
    expect(whole).toEqual({ kind: 'complete', record: listed, added: 0 });
  });

  it('[F5] [P1] takes nothing from another market: another currency, price or language', () => {
    const others = [
      read([variant(1), variant(2), variant(3)], ['CAD']),
      read([variant(1), variant(2), variant(3)], ['PKR', 'CAD']),
      read([variant(1), variant(2, { price: '14.00' }), variant(3)]),
      read([variant(1), variant(2, { options: ['Groß'] }), variant(3)]),
      read([variant(1), variant(2, { options: ['V2', 'Red'] }), variant(3)]),
    ];
    for (const other of others) {
      expect(addVariants(product(), 'PKR', other)).toEqual({ kind: 'other-market' });
    }
    const { price: _price, ...unpriced } = variant(1);
    expect(sameMarket(product(), 'PKR', read([unpriced]))).toBe(false);
    // The load's own currency isn't confirmed: the prices and names still have to agree.
    expect(sameMarket(product(), null, read([variant(1)], ['CAD']))).toBe(true);
    // The amounts are the same however they are written.
    const written = product({
      variants: [variant(1, { price: '15' }), variant(2, { price: '1.5' })],
    });
    expect(
      sameMarket(
        written,
        'PKR',
        read([variant(1, { price: '15.0' }), variant(2, { price: '1.50' })]),
      ),
    ).toBe(true);
  });

  it('[F5] a variant the list has and the API lacks: the product changed, and stays as listed', () => {
    expect(addVariants(product(), 'PKR', read([variant(1), variant(3)]))).toEqual({
      kind: 'changed',
    });
  });

  it('[F5] prices are written as the list writes them, and images know their new variants', () => {
    const image = { id: '40', src: 'https://cdn.shopify.com/a.jpg', variantIds: ['1'] };
    const whole = product({
      variants: [variant(1, { price: '1500', imageId: '40' }), variant(2, { price: '200' })],
      images: [{ id: '39', src: 'https://cdn.shopify.com/0.jpg', variantIds: [] }, image],
    });
    const result = addVariants(
      whole,
      'PKR',
      read([
        variant(1, { price: '1500.0' }),
        variant(2, { price: '200.0' }),
        variant(3, { price: '99.0', compareAtPrice: '120.0', imageId: '40' }),
        variant(4, { price: '99.5' }),
      ]),
    );
    if (result.kind !== 'complete') throw new Error(result.kind);
    expect(result.record.variants[2]).toMatchObject({ price: '99', compareAtPrice: '120' });
    expect(result.record.variants[3]?.price).toBe('99.5');
    expect(result.record.images[1]?.variantIds).toEqual(['1', '3']);
  });

  it('[P8] under a market’s address the visit’s country; at the root the store’s own first', () => {
    const none = { country: null, language: null };
    const visit = { country: 'FR', language: 'FR' };
    expect(variantMarkets('/', undefined)).toEqual([none]);
    expect(variantMarkets('/en-fr/', undefined)).toEqual([none]);
    expect(variantMarkets('/en-fr/', visit)).toEqual([visit]);
    expect(variantMarkets('/', visit)).toEqual([none, { country: 'FR', language: null }]);
  });

  it('[F5-FB] asks for at least two requests a product, above the user’s own number', () => {
    const cursor = cursorWith({ variantsToRead: ['1', '2', '3'] });
    expect(askForVariants(cursor, 50)).toBeNull();
    expect(askForVariants(cursor, 5)).toMatchObject({ unit: 'variants', requests: 6, products: 3 });
    const many = Array.from({ length: 30 }, (_, n) => String(n));
    expect(askForVariants(cursorWith({ variantsToRead: many }), 50)).toMatchObject({
      requests: 60,
      products: 30,
    });
    expect(askForVariants(cursorWith({ variantsToRead: many, approved: true }), 50)).toBeNull();
    // One product can take nine: near the limit the question comes before it.
    expect(askForVariants(cursorWith({ variantsToRead: ['1'], requests: 45 }), 50)).not.toBeNull();
  });

  it('[F5] each product is settled once, and only an unread one stays marked', () => {
    let cursor = cursorWith({ variantsMayBeCut: ['1', '2', '3'], variantsToRead: ['1', '2', '3'] });
    cursor = settleVariants(cursor, '1', 'added');
    cursor = settleVariants(cursor, '2', 'whole');
    cursor = settleVariants(cursor, '3', 'unread');
    expect(cursor).toMatchObject({
      variantsMayBeCut: ['3'],
      variantsToRead: [],
      variantsRead: 1,
    });
  });

  it('[F5] only a list that was read to its end is followed by its variants', () => {
    const cut = { variantsMayBeCut: ['1'], variantsToRead: null };
    expect(variantsPending({ ...cut, stop: 'last-page' })).toBe(true);
    expect(variantsPending({ ...cut, stop: 'page-cap' })).toBe(true);
    expect(variantsPending({ ...cut, stop: 'stopped-by-store' })).toBe(false);
    expect(variantsPending({ ...cut, stop: 'refused' })).toBe(false);
    expect(variantsPending({ ...cut, stop: null })).toBe(false);
    expect(variantsPending({ stop: 'last-page', variantsMayBeCut: [] })).toBe(false);
  });
});
