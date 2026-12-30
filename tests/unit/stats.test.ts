// The product list's statistics (SRS F7 "Stats panel"). Products are made up.
import { describe, expect, it } from 'vitest';
import type { ProductRecord } from '../../src/core/catalog/record';
import { toBrowseItem, type BrowseItem } from '../../src/core/model/browse';
import { oldestCreated, statsOf } from '../../src/core/model/stats';
import { STRINGS } from '../../src/shared/strings';

const S = STRINGS.browse.stats;

let next = 0;
const item = (fields: Partial<ProductRecord> = {}): BrowseItem => {
  next += 1;
  return toBrowseItem(
    {
      id: String(next),
      handle: `p-${next}`,
      tags: [],
      options: [],
      variants: [],
      images: [],
      ...fields,
    },
    { fetchIndex: next },
  );
};
const priced = (...prices: string[]): BrowseItem =>
  item({ variants: prices.map((price, i) => ({ id: String(i), options: [], price })) });

describe('prices (F7)', () => {
  it('[F7] each product counts once, at its lowest variant price, in the store’s own text', () => {
    const stats = statsOf([priced('45.00', '20.00'), priced('9.5'), priced('1500'), item()]);
    // Not 45.00 nor 1500.00: the highest of the products' prices, as the store wrote it.
    expect(stats.price).toEqual({ low: '9.5', median: '20.00', high: '1500' });
    expect(stats.withoutPrice).toBe(1);
    expect(stats.products).toBe(4);
  });

  it('[F7] between two prices, the median is halfway, with as many decimals as they have', () => {
    const median = (...prices: string[]) => statsOf(prices.map((one) => priced(one))).price?.median;
    expect(median('10.00', '20.00')).toBe('15.00');
    expect(median('0.1', '0.20')).toBe('0.15');
    expect(median('100', '300')).toBe('200');
    expect(median('5.00', '7.00', '7.00', '100.00')).toBe('7.00');
    // As amounts, not as text.
    expect(median('9.00', '10.00', '100.00')).toBe('10.00');
    // One price, or two alike: the store's text as it is, not worked out again.
    expect(median('64.80')).toBe('64.80');
    expect(median('1', '12345678901234567.89', '12345678901234567.89')).toBe(
      '12345678901234567.89',
    );
    expect(median('5.00', '7', '7.00', '9.00')).toBe('7');
  });

  it('[F7] no price at all, and no product at all', () => {
    expect(statsOf([item()]).price).toBeNull();
    expect(statsOf([])).toEqual({
      products: 0,
      price: null,
      withoutPrice: 0,
      onSale: 0,
      notAvailable: 0,
      availabilityUnknown: 0,
      vendors: { values: [], more: 0, without: 0 },
      productTypes: { values: [], more: 0, without: 0 },
      tags: { values: [], more: 0, without: 0 },
      created: { months: [], undated: 0 },
    });
  });
});

describe('shares (F7)', () => {
  it('[F7] on sale and not available to buy, by the same definitions as the list', () => {
    const one = (compareAtPrice: string, available?: boolean) =>
      item({ variants: [{ id: '1', options: [], price: '10.00', compareAtPrice, available }] });
    const stats = statsOf([
      one('15.00', true),
      one('0.00', false),
      one('10.00', false),
      one('20.00'),
    ]);
    expect(stats).toMatchObject({ onSale: 2, notAvailable: 2, availabilityUnknown: 1 });
  });

  it('[F7] a few are never "0%", and nearly all never "100%"', () => {
    expect(S.share(1, 1_000)).toBe('1 (under 1%)');
    expect(S.share(999, 1_000)).toBe('999 (over 99%)');
    expect(S.share(0, 10)).toBe('0 (0%)');
    expect(S.share(10, 10)).toBe('10 (100%)');
    expect(S.share(1, 3)).toBe('1 (33%)');
    // The store says of no product whether it is available.
    expect(S.share(0, 0)).toBe('0 (0%)');
  });
});

describe('the commonest vendors, types and tags (F7)', () => {
  it('[F7] ten of each, the most products first, then by name; the rest is counted', () => {
    const vendors = Array.from({ length: 13 }, (_, n) =>
      Array.from({ length: n === 5 ? 3 : 1 }, () => item({ vendor: `Maker ${n}` })),
    ).flat();
    const { values, more, without } = statsOf([...vendors, item(), item({ vendor: '' })]).vendors;
    expect(values).toHaveLength(10);
    // "Maker 2" before "Maker 10".
    expect(values.slice(0, 4)).toEqual([
      ['Maker 5', 3],
      ['Maker 0', 1],
      ['Maker 1', 1],
      ['Maker 2', 1],
    ]);
    expect([more, without]).toEqual([3, 2]);
  });

  it('[F7] a tag written twice on a product counts once', () => {
    const { tags } = statsOf([item({ tags: ['new', 'new', 'Été'] }), item({ tags: ['new'] })]);
    expect(tags.values).toEqual([
      ['new', 2],
      ['Été', 1],
    ]);
  });
});

describe('the oldest product date (F2)', () => {
  it('[F2] is the earliest day a product was created on, by the store’s own dates', () => {
    expect(
      oldestCreated([
        item({ createdAt: '2026-05-01T00:00:00Z' }),
        // Still the 30th where the store is, though it is the 1st in UTC.
        item({ createdAt: '2019-11-30T23:59:00-08:00' }),
        item({ createdAt: '2019-12-01T00:10:00+05:00' }),
        // Published earlier than it was created: that isn't what is asked.
        item({ createdAt: '2026-06-01T00:00:00Z', publishedAt: '2015-01-01T00:00:00Z' }),
        item(),
      ]),
    ).toBe('2019-11-30');
  });

  it('[F2] a date that is a slip doesn’t count; none at all is none', () => {
    expect(
      oldestCreated([
        item({ createdAt: '0001-01-01T00:00:00Z' }),
        item({ createdAt: '1970-01-01T00:00:00Z' }),
        item({ createdAt: '2010-13-01T00:00:00Z' }),
        item({ createdAt: '2010-01-99T00:00:00Z' }),
        item({ createdAt: '2026-05-01T00:00:00Z' }),
      ]),
    ).toBe('2026-05-01');
    expect(oldestCreated([item()])).toBeNull();
    expect(oldestCreated([])).toBeNull();
  });
});

describe('products created per month (F7)', () => {
  it('[F7] by the store’s own dates, every month between the first and the last', () => {
    const { created } = statsOf([
      // The last minute of the month where the store is, whatever the time is here.
      item({ createdAt: '2025-11-30T23:59:00-08:00' }),
      item({ createdAt: '2026-02-01T00:10:00+05:00' }),
      item({ createdAt: '2026-02-20T00:10:00+05:00' }),
      item(),
    ]);
    expect(created.months).toEqual([
      { month: '2025-11', count: 1 },
      { month: '2025-12', count: 0 },
      { month: '2026-01', count: 0 },
      { month: '2026-02', count: 2 },
    ]);
    expect(created.undated).toBe(1);
  });

  it('[F7] a date that is a slip draws no empty centuries', () => {
    const { created } = statsOf([
      item({ createdAt: '0001-01-01T00:00:00Z' }),
      item({ createdAt: '2026-13-01T00:00:00Z' }),
      item({ createdAt: '9999-12-31T00:00:00Z' }),
      item({ createdAt: '2026-05-01T00:00:00Z' }),
    ]);
    expect(created).toEqual({ months: [{ month: '2026-05', count: 1 }], undated: 3 });
  });
});
