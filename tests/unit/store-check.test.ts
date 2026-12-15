// The `/meta.json` reader and the S3–S6 decision (SRS B5, F1 step 2c, F2 step 2; docs/DESIGN.md
// §5.4, §5.5, §6.1, §6.7). The answer below is hand-made with the 16 keys the store matrix saw;
// recorded answers replace it with the fixture recorder (§13.3, M2).
import { describe, expect, it } from 'vitest';
import type { PageReading } from '../../src/core/page/classify';
import type { Outcome } from '../../src/core/net/limiter';
import { isMetaAnswer, META_KEYS, metaUrl, readMeta } from '../../src/core/shopify/meta';
import { checkPage, checkStore } from '../../src/core/shopify/store-check';

const META = {
  id: 61234567890,
  name: 'Fixture Shop',
  city: 'Lahore',
  province: 'Punjab',
  country: 'PK',
  currency: 'PKR',
  domain: 'shop.example',
  url: 'https://shop.example',
  myshopify_domain: 'fixture-shop.myshopify.com',
  description: 'A shop made up for tests.',
  ships_to_countries: ['PK', 'AE'],
  money_format: 'Rs.{{amount}}',
  published_collections_count: 12,
  published_products_count: 340,
  shopify_pay_enabled_card_brands: [],
  offers_shop_pay_installments: false,
};

type Strength = Extract<PageReading, { kind: 'shopify' }>['strength'];
const reading = (strength: Strength): Extract<PageReading, { kind: 'shopify' }> => ({
  kind: 'shopify',
  strength,
  signals: [],
  shop: strength === 'store' ? 'fixture-shop.myshopify.com' : null,
  truncated: false,
});
const check = (strength: Strength, outcome: Outcome, path = '/') =>
  checkStore(reading(strength), path, outcome);

describe('meta reader', () => {
  it('[F2] asks at the origin root, never under a market prefix', () => {
    expect(metaUrl('https://shop.example')).toBe('https://shop.example/meta.json');
    expect(metaUrl('http://shop.test:5173')).toBe('http://shop.test:5173/meta.json');
  });

  it('[F2] reads all 16 keys, each optional', () => {
    expect(META_KEYS).toHaveLength(16);
    expect(readMeta(META)).toEqual({
      meta: {
        id: '61234567890',
        name: 'Fixture Shop',
        city: 'Lahore',
        province: 'Punjab',
        country: 'PK',
        currency: 'PKR',
        domain: 'shop.example',
        url: 'https://shop.example',
        myshopifyDomain: 'fixture-shop.myshopify.com',
        description: 'A shop made up for tests.',
        shipsToCountries: ['PK', 'AE'],
        moneyFormat: 'Rs.{{amount}}',
        publishedCollectionsCount: 12,
        publishedProductsCount: 340,
        shopifyPayEnabledCardBrands: [],
        offersShopPayInstallments: false,
      },
      warnings: [],
    });
    expect(readMeta({ name: 'Only a name' })).toEqual({
      meta: { name: 'Only a name' },
      warnings: [],
    });
  });

  it('[F2] a value of the wrong type is left out with a warning, never corrected', () => {
    expect(
      readMeta({
        name: 7,
        published_products_count: -1,
        ships_to_countries: ['PK', 3],
        id: 2 ** 60,
        currency: 'EUR',
        extra: 'ignored',
      }),
    ).toEqual({
      meta: { currency: 'EUR' },
      warnings: ['id', 'name', 'published_products_count', 'ships_to_countries'],
    });
  });

  it('[D41] an answer without any known key is a changed format, not an empty store', () => {
    for (const value of [{}, [], null, 'text', { errors: 'Not found' }]) {
      expect(isMetaAnswer(value)).toBe(false);
      expect(readMeta(value)).toBeNull();
    }
    // Keys inherited from the prototype don't count.
    expect(isMetaAnswer(Object.create({ name: 'x' }))).toBe(false);
  });

  it('[F2] [D38] the store’s text is kept whole, however long', () => {
    const description = 'x'.repeat(100_000);
    expect(readMeta({ description })?.meta.description).toHaveLength(100_000);
  });
});

describe('checkStore', () => {
  const json = (value: unknown, poweredBy: string | null = 'Shopify'): Outcome => ({
    kind: 'json',
    value,
    poweredBy,
  });

  it('[F1] S3: an answer with known keys proves an online store, whatever the page showed', () => {
    for (const strength of ['store', 'headless', 'possible'] as const) {
      expect(check(strength, json(META))).toMatchObject({ state: 'online', problem: null });
    }
  });

  it('[F2] a store page whose details are missing is still S3, profiled from the page', () => {
    expect(check('store', { kind: 'not-available', status: 404, poweredBy: null })).toEqual({
      state: 'online',
      meta: null,
      problem: 'not-available',
      warnings: [],
    });
    expect(check('store', { kind: 'refused' })).toMatchObject({ problem: 'refused' });
    expect(check('store', { kind: 'unexpected-answer' })).toMatchObject({ problem: 'changed' });
    expect(check('store', json({ errors: 'x' }))).toMatchObject({ problem: 'changed' });
    expect(check('store', { kind: 'unexpected-page' })).toMatchObject({
      problem: 'unexpected-page',
    });
  });

  it('[F1] S4: no details on a headless page; "possibly" unless Shopify is named', () => {
    const hydrogen: Outcome = {
      kind: 'not-available',
      status: 404,
      poweredBy: 'Shopify, Oxygen, Hydrogen',
    };
    const silent: Outcome = { kind: 'not-available', status: 404, poweredBy: null };
    expect(check('headless', silent)).toEqual({ state: 'headless', confirmed: true });
    expect(check('possible', hydrogen)).toEqual({ state: 'headless', confirmed: true });
    expect(check('possible', silent)).toEqual({ state: 'headless', confirmed: false });
    // A Hydrogen store that redirected its details into a market path (store matrix row 7).
    expect(check('headless', { kind: 'redirected' })).toEqual({
      state: 'headless',
      confirmed: true,
    });
  });

  it('[F1] S5: 401, the password page, or a redirect while the page shows /password', () => {
    expect(check('store', { kind: 'password' })).toEqual({ state: 'password' });
    expect(check('store', { kind: 'redirected' }, '/password')).toEqual({ state: 'password' });
    expect(check('store', { kind: 'redirected' }, '/en-gb/password')).toEqual({
      state: 'password',
    });
  });

  it('[F1] [D69] S5 from the page alone: the store’s password page needs no request', () => {
    const page = { ...reading('store'), signals: ['password-page' as const] };
    expect(checkPage(page)).toEqual({ state: 'password' });
    expect(checkPage({ ...page, signals: ['store-object', 'password-page'] })).toEqual({
      state: 'password',
    });
    // Any other store page is decided by its /meta.json answer.
    expect(checkPage({ ...page, signals: ['store-object'] })).toBeNull();
    expect(checkPage(reading('store'))).toBeNull();
  });

  it('[F1] S6: a challenge, a 430, or 429s that don’t clear', () => {
    expect(check('store', { kind: 'challenge' })).toEqual({
      state: 'limited',
      reason: 'challenge',
      until: null,
    });
    expect(check('headless', { kind: 'blocked' })).toMatchObject({ reason: 'blocked' });
    expect(check('store', { kind: 'paused', until: 42 })).toEqual({
      state: 'limited',
      reason: 'rate-limited',
      until: 42,
    });
  });

  it('[D20] an online store whose details go elsewhere says so; nothing is followed', () => {
    expect(check('store', { kind: 'redirected' })).toEqual({ state: 'redirected' });
  });

  it('[F1] a check that couldn’t finish is never read as a state', () => {
    expect(check('store', { kind: 'offline' })).toEqual({ state: 'unchecked', reason: 'offline' });
    expect(check('store', { kind: 'failed', last: 'timeout' })).toEqual({
      state: 'unchecked',
      reason: 'failed',
    });
    expect(check('store', { kind: 'too-large' })).toEqual({
      state: 'unchecked',
      reason: 'too-large',
    });
  });
});
