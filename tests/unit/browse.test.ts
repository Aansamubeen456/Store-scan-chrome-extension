// The product list's definitions, search, filters and sorts (SRS F7). Products are made up.
import { describe, expect, it } from 'vitest';
import type { ProductRecord, VariantRecord } from '../../src/core/catalog/record';
import {
  browse,
  facetsOf,
  filtersOn,
  membershipCounts,
  NO_FILTERS,
  toBrowseItem,
  type BrowseFilters,
  type BrowseItem,
  type Membership,
} from '../../src/core/model/browse';
import {
  compareDecimal,
  isDecimal,
  priceWithin,
  productAvailability,
  productDiscount,
  productOnSale,
  productPrice,
  variantOnSale,
} from '../../src/core/model/definitions';
import { productSearchText, queryWords, searchKey } from '../../src/core/model/search';

const variant = (fields: Partial<VariantRecord>): VariantRecord => ({
  id: String(Math.random()).slice(2),
  options: [],
  ...fields,
});

const product = (fields: Partial<ProductRecord>): ProductRecord => ({
  id: '1',
  handle: 'p',
  tags: [],
  options: [],
  variants: [],
  images: [],
  ...fields,
});

let next = 0;
const item = (fields: Partial<ProductRecord>): BrowseItem =>
  toBrowseItem(product({ id: String(++next), handle: `p-${next}`, ...fields }), {
    fetchIndex: next,
  });

describe('decimal prices, exactly (SRS F7, D38)', () => {
  it('[F7] compares as decimals, never as floating point', () => {
    expect(compareDecimal('1500', '1500.00')).toBe(0);
    expect(compareDecimal('64.8', '64.80')).toBe(0);
    expect(compareDecimal('9.99', '10')).toBeLessThan(0);
    expect(compareDecimal('100.01', '100.009')).toBeGreaterThan(0);
    expect(compareDecimal('007', '7')).toBe(0);
    // 0.1 + 0.2 isn't 0.3 in floating point; these strings are what stores write.
    expect(compareDecimal('0.30', '0.3')).toBe(0);
    expect(compareDecimal('12345678901234567890.01', '12345678901234567890.02')).toBeLessThan(0);
    expect(compareDecimal('-1', '1')).toBeNull();
    expect(compareDecimal('1e3', '1000')).toBeNull();
    expect(isDecimal('64.80')).toBe(true);
    expect(isDecimal('64.')).toBe(false);
    expect(isDecimal('')).toBe(false);
  });

  it('[F7] the product price is the lowest variant price, with the highest beside it', () => {
    const range = productPrice(
      product({
        variants: [
          variant({ price: '45.00' }),
          variant({ price: '20.00' }),
          variant({ price: '9.50' }),
          variant({ price: 'n/a' }),
        ],
      }),
    );
    expect(range).toEqual({ min: '9.50', max: '45.00' });
    expect(productPrice(product({ variants: [variant({})] }))).toBeNull();
  });

  it('[F7] a price bound is inclusive, and one that isn’t a decimal is ignored', () => {
    expect(priceWithin('20.00', '20', '45')).toBe(true);
    expect(priceWithin('45', '20', '45.00')).toBe(true);
    expect(priceWithin('19.99', '20', '')).toBe(false);
    expect(priceWithin('19.99', 'twenty', '')).toBe(true);
  });
});

describe('on sale, discount and available to buy (SRS F7 definitions)', () => {
  it('[F7] on sale only when compare-at > price > 0; messy compare-at values are not sales', () => {
    expect(variantOnSale(variant({ price: '80.00', compareAtPrice: '100.00' }))).toBe(true);
    expect(variantOnSale(variant({ price: '80.00', compareAtPrice: '0.00' }))).toBe(false);
    expect(variantOnSale(variant({ price: '80.00', compareAtPrice: '' }))).toBe(false);
    expect(variantOnSale(variant({ price: '80.00', compareAtPrice: '80' }))).toBe(false);
    expect(variantOnSale(variant({ price: '80.00', compareAtPrice: '70.00' }))).toBe(false);
    expect(variantOnSale(variant({ price: '0.00', compareAtPrice: '10.00' }))).toBe(false);
    expect(variantOnSale(variant({ price: '80.00' }))).toBe(false);
  });

  it('[F7] a product’s discount is its highest variant discount', () => {
    const p = product({
      variants: [
        variant({ price: '90', compareAtPrice: '100' }),
        variant({ price: '50', compareAtPrice: '100' }),
        variant({ price: '10', compareAtPrice: '0.00' }),
      ],
    });
    expect(productOnSale(p)).toBe(true);
    expect(productDiscount(p)).toBeCloseTo(0.5);
    expect(productDiscount(product({ variants: [variant({ price: '10' })] }))).toBeNull();
  });

  it('[F7] available to buy is Shopify’s flag on any variant; no flag at all is unknown', () => {
    expect(
      productAvailability(
        product({ variants: [variant({ available: false }), variant({ available: true })] }),
      ),
    ).toBe('available');
    expect(productAvailability(product({ variants: [variant({ available: false })] }))).toBe(
      'not-available',
    );
    expect(productAvailability(product({ variants: [variant({})] }))).toBe('unknown');
  });
});

describe('search (SRS F7, R214)', () => {
  it('[F7] ignores case and accents, and full-width letters', () => {
    expect(searchKey('Café CRÈME')).toBe('cafe creme');
    expect(searchKey('ＳＨＩＲＴ')).toBe('shirt');
    expect(searchKey('İstanbul')).toBe('istanbul');
  });

  it('[F7] ignores invisible format characters and Arabic and Urdu vowel marks', () => {
    // U+2063 sat between the words of a translated Arabic title (spike 14).
    expect(searchKey('قميص⁣ أبيض')).toBe(searchKey('قميص أبيض'));
    // Urdu with and without its optional vowel marks (zabar, zer).
    expect(searchKey('کُرتا سَفید')).toBe(searchKey('کرتا سفید'));
  });

  it('[F7] keeps marks that are part of a letter elsewhere', () => {
    expect(searchKey('が')).not.toBe(searchKey('か'));
    expect(searchKey('कि')).not.toBe(searchKey('क'));
  });

  it('[F7] searches title, handle, vendor, type, tags and SKUs; every word must match', () => {
    const text = productSearchText(
      product({
        title: 'Lawn Kurta',
        handle: 'lawn-kurta-blue',
        vendor: 'Kasur Looms',
        productType: 'Shirt',
        tags: ['Summer'],
        variants: [variant({ sku: 'KL-001' })],
      }),
    );
    for (const query of ['kurta', 'BLUE', 'kasur', 'shirt', 'summer', 'kl-001', 'lawn looms']) {
      const words = queryWords(query);
      expect(
        words.every((word) => text.includes(word)),
        query,
      ).toBe(true);
    }
    expect(queryWords('lawn silk').every((word) => text.includes(word))).toBe(false);
    // No match across two fields: the title's end and the handle's start.
    expect(text.includes(searchKey('kurta lawn'))).toBe(false);
  });
});

describe('filters and sorts (SRS F7)', () => {
  const items = [
    item({
      title: 'Banana shirt',
      vendor: 'A',
      productType: 'Shirt',
      tags: ['cotton'],
      createdAt: '2026-01-10T09:00:00+05:00',
      publishedAt: '2026-01-11T09:00:00+05:00',
      variants: [
        variant({ price: '1000.00', compareAtPrice: '2000.00', available: true }),
        variant({ price: '3000.00', available: false }),
      ],
      images: [{ src: 'https://cdn.shopify.com/a.jpg', variantIds: [] }],
    }),
    item({
      title: 'apple scarf',
      vendor: 'B',
      productType: 'Scarf',
      tags: ['silk', 'cotton'],
      createdAt: '2026-03-01T00:30:00+05:00',
      variants: [variant({ price: '500.00', available: false })],
    }),
    item({
      title: '',
      vendor: 'A',
      variants: [variant({ price: '2500.00', compareAtPrice: '2600.00' })],
      images: [
        { src: 'https://cdn.shopify.com/b.jpg', variantIds: [] },
        { src: 'https://cdn.shopify.com/c.jpg', variantIds: [] },
      ],
    }),
  ];
  const titles = (shown: BrowseItem[]) => shown.map((one) => one.title);
  const only = (filters: Partial<BrowseFilters>) =>
    titles(browse(items, '', { ...NO_FILTERS, ...filters }, 'store'));

  it('[F7] each filter alone', () => {
    expect(only({ vendor: 'A' })).toEqual(['Banana shirt', '']);
    expect(only({ productType: 'Scarf' })).toEqual(['apple scarf']);
    expect(only({ tag: 'cotton' })).toEqual(['Banana shirt', 'apple scarf']);
    expect(only({ availability: 'available' })).toEqual(['Banana shirt']);
    expect(only({ availability: 'not-available' })).toEqual(['apple scarf']);
    // Any variant in range: Banana's second variant is 3000.
    expect(only({ priceMin: '2800', priceMax: '3000' })).toEqual(['Banana shirt']);
    expect(only({ priceMin: 'cheap' })).toHaveLength(3);
    expect(only({ onSale: true })).toEqual(['Banana shirt', '']);
    expect(only({ discountMin: 10 })).toEqual(['Banana shirt']);
    expect(only({ createdFrom: '2026-02-01' })).toEqual(['apple scarf']);
    expect(only({ createdTo: '2026-01-10' })).toEqual(['Banana shirt']);
    expect(only({ publishedFrom: '2026-01-01' })).toEqual(['Banana shirt']);
    expect(only({ variants: 'several' })).toEqual(['Banana shirt']);
    expect(only({ variants: 'one' })).toEqual(['apple scarf', '']);
    expect(only({ images: 'none' })).toEqual(['apple scarf']);
    expect(only({ images: 'several' })).toEqual(['']);
  });

  it('[F7] "at least N %" keeps what the list shows as N % or more, whatever the arithmetic', () => {
    const shownAt = (price: string, compareAtPrice: string, discountMin: number): boolean =>
      browse(
        [item({ variants: [variant({ price, compareAtPrice })] })],
        '',
        { ...NO_FILTERS, discountMin },
        'store',
      ).length === 1;
    // 1 − 6.4 ÷ 8 is a little under 0.2 in floating point: still 20 %.
    expect(shownAt('6.40', '8.00', 20)).toBe(true);
    for (let percent = 1; percent < 100; percent += 1) {
      for (const compareAt of [8, 10, 30, 70, 100, 2999]) {
        const price = ((compareAt * (100 - percent)) / 100).toFixed(2);
        const label = `${price} of ${compareAt}`;
        expect(shownAt(price, compareAt.toFixed(2), percent), label).toBe(true);
        expect(shownAt(price, compareAt.toFixed(2), percent + 1), label).toBe(false);
      }
    }
    // Shown as 20 %, so kept at 20; shown as 19 %, so not.
    expect(shownAt('80.40', '100.00', 20)).toBe(true);
    expect(shownAt('80.60', '100.00', 20)).toBe(false);
  });

  it('[F7] filters combine with AND, and with the search', () => {
    expect(only({ vendor: 'A', onSale: true, images: 'some' })).toEqual(['Banana shirt', '']);
    expect(only({ vendor: 'A', onSale: true, images: 'several' })).toEqual(['']);
    expect(only({ tag: 'cotton', availability: 'not-available' })).toEqual(['apple scarf']);
    expect(titles(browse(items, 'COTTON shirt', NO_FILTERS, 'store'))).toEqual(['Banana shirt']);
    expect(filtersOn({ ...NO_FILTERS, vendor: 'A', onSale: true })).toBe(2);
    expect(filtersOn(NO_FILTERS)).toBe(0);
  });

  it('[F7] the store’s day is the one written in its timestamp, not this computer’s', () => {
    // 00:30 in Pakistan is the evening before in UTC; the store's records say March 1.
    expect(only({ createdFrom: '2026-03-01', createdTo: '2026-03-01' })).toEqual(['apple scarf']);
  });

  it('[F7] a row’s thumbnail is its first image', () => {
    expect(items.map((one) => one.thumb)).toEqual([
      'https://cdn.shopify.com/a.jpg',
      null,
      'https://cdn.shopify.com/b.jpg',
    ]);
  });

  it('[F7] sorts put a missing value last and keep store order between equals', () => {
    const sorted = (sort: Parameters<typeof browse>[3]) =>
      titles(browse(items, '', NO_FILTERS, sort));
    expect(sorted('store')).toEqual(['Banana shirt', 'apple scarf', '']);
    expect(sorted('price-low')).toEqual(['apple scarf', 'Banana shirt', '']);
    expect(sorted('price-high')).toEqual(['', 'Banana shirt', 'apple scarf']);
    expect(sorted('title')).toEqual(['apple scarf', 'Banana shirt', '']);
    expect(sorted('created-new')).toEqual(['apple scarf', 'Banana shirt', '']);
    expect(sorted('created-old')).toEqual(['Banana shirt', 'apple scarf', '']);
    expect(sorted('published-new')).toEqual(['Banana shirt', 'apple scarf', '']);
    expect(sorted('discount')).toEqual(['Banana shirt', '', 'apple scarf']);
    expect(sorted('variants')).toEqual(['Banana shirt', 'apple scarf', '']);
  });

  it('[D77] the collection filter keeps the collection’s products; its order sorts them', () => {
    const [banana, apple, untitled] = items.map((one) => one.id) as [string, string, string];
    // The collection lists the untitled product first, then Banana; a product not loaded last.
    const membership: Membership = new Map([
      [
        'c1',
        new Map([
          [untitled, 0],
          ['999', 1],
          [banana, 2],
        ]),
      ],
      ['c2', new Map([[apple, 0]])],
    ]);
    const inC1 = { ...NO_FILTERS, collection: 'c1' };
    expect(titles(browse(items, '', inC1, 'store', membership))).toEqual(['Banana shirt', '']);
    expect(titles(browse(items, '', inC1, 'collection', membership))).toEqual(['', 'Banana shirt']);
    // Combined with the other filters, and counted as one filter on.
    expect(titles(browse(items, '', { ...inC1, images: 'several' }, 'store', membership))).toEqual([
      '',
    ]);
    expect(filtersOn(inC1)).toBe(1);
    // Without the membership, a chosen collection matches nothing; without a collection chosen,
    // "collection order" is store order.
    expect(browse(items, '', inC1, 'store', null)).toEqual([]);
    expect(titles(browse(items, '', NO_FILTERS, 'collection', membership))).toEqual([
      'Banana shirt',
      'apple scarf',
      '',
    ]);
    // Counts are of loaded products; a product the collections list but the list doesn't hold is
    // counted once, however many collections list it.
    expect(membershipCounts(items, membership)).toEqual({
      counts: new Map([
        ['c1', 2],
        ['c2', 1],
      ]),
      notLoaded: 1,
    });
  });

  it('[F7] the vendor, type and tag choices are the loaded values with their counts', () => {
    expect(facetsOf(items)).toEqual({
      vendors: [
        ['A', 2],
        ['B', 1],
      ],
      productTypes: [
        ['Scarf', 1],
        ['Shirt', 1],
      ],
      tags: [
        ['cotton', 2],
        ['silk', 1],
      ],
    });
  });
});
