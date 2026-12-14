// The store profile and its home-page fallback (SRS F2; docs/DESIGN.md §6.5): values only from a
// source, each naming it; Shopify's object read from inline scripts without running them.
import { describe, expect, it } from 'vitest';
import { jsonTextAt, readEmbeddedShopify } from '../../src/core/shopify/embedded';
import { viewingRoot } from '../../src/core/shopify/prefix';
import { buildProfile, sameProfile } from '../../src/core/shopify/profile';
import { EMBEDDED_JSON_MAX_CHARS } from '../../src/shared/limits';

/** As a store's `content_for_header` writes it (spikes/results/matrix-check-*.json). */
const HEADER = [
  'var Shopify = Shopify || {};',
  'Shopify.shop = "fixture-store.myshopify.com";',
  'Shopify.locale = "en";',
  'Shopify.currency = {"active":"CAD","rate":"1.3618"};',
  'Shopify.country = "CA";',
  'Shopify.theme = {"name":"Dawn \\"copy\\" {1}","id":1234,"schema_name":"Dawn",' +
    '"schema_version":"15.2.0","theme_store_id":887,"role":"main"};',
  'Shopify.theme.handle = "null";',
  'Shopify.routes = Shopify.routes || {};',
  'Shopify.routes.root = "/en-ca/";',
].join('\n');

describe('jsonTextAt', () => {
  it('matches braces, skipping those inside strings and escaped quotes', () => {
    const text = 'x = {"a":"}{\\"","b":{"c":1}} trailing';
    expect(jsonTextAt(text, 4)).toBe('{"a":"}{\\"","b":{"c":1}}');
    expect(jsonTextAt('"a\\"b" rest', 0)).toBe('"a\\"b"');
  });

  it('gives up on unclosed or over-long values and on what is not an object or string', () => {
    expect(jsonTextAt('{"a":1', 0)).toBeNull();
    expect(jsonTextAt('"no end\n"', 0)).toBeNull();
    expect(jsonTextAt('window.x', 0)).toBeNull();
    const long = `{"a":"${'x'.repeat(EMBEDDED_JSON_MAX_CHARS)}"}`;
    expect(jsonTextAt(long, 0)).toBeNull();
  });
});

describe('readEmbeddedShopify', () => {
  it('[F2] reads the assignments a store writes, checked like the probe’s', () => {
    expect(readEmbeddedShopify(['other();', HEADER])).toEqual({
      shop: 'fixture-store.myshopify.com',
      locale: 'en',
      country: 'CA',
      routesRoot: '/en-ca/',
      currency: { active: 'CAD', rate: '1.3618' },
      theme: {
        name: 'Dawn "copy" {1}',
        id: 1234,
        schemaName: 'Dawn',
        schemaVersion: '15.2.0',
        themeStoreId: 887,
        role: 'main',
      },
      consentApi: false,
    });
  });

  it('[F2] never runs anything: a value that is not JSON is skipped', () => {
    const scripts = [
      'Shopify.shop = getShop(); Shopify.locale = window.lang;',
      'if (Shopify.shop == "x") {} Shopify.shop = "real.myshopify.com";',
    ];
    expect(readEmbeddedShopify(scripts)).toMatchObject({ shop: 'real.myshopify.com' });
  });

  it('[F2] a page that sets none of the fields gives nothing', () => {
    expect(readEmbeddedShopify([])).toBeNull();
    expect(readEmbeddedShopify(['var Shopify = {}; Shopify.designMode = true;'])).toBeNull();
    // Of the wrong type: dropped by the probe's checks, so nothing is left.
    expect(readEmbeddedShopify(['Shopify.shop = {"a":1}; Shopify.locale = 5;'])).toBeNull();
  });
});

describe('buildProfile', () => {
  const meta = {
    name: 'Fixture Store',
    domain: 'shop.example',
    myshopifyDomain: 'fixture-store.myshopify.com',
    country: 'CA',
    currency: 'CAD',
    publishedProductsCount: 42,
    publishedCollectionsCount: 3,
  };
  const page = {
    shop: 'page-store.myshopify.com',
    country: 'US',
    locale: 'en',
    routesRoot: '/en-us/',
    currency: { active: 'USD', rate: '0.73' },
    theme: { name: 'Dawn' },
    consentApi: false,
  };

  it('[F2] store facts from /meta.json, this visit’s from the page, each with its source', () => {
    expect(buildProfile({ page, meta, home: null })).toEqual({
      name: { value: 'Fixture Store', source: 'meta' },
      domain: { value: 'shop.example', source: 'meta' },
      myshopifyDomain: { value: 'fixture-store.myshopify.com', source: 'meta' },
      country: { value: 'CA', source: 'meta' },
      marketCountry: { value: 'US', source: 'page' },
      baseCurrency: { value: 'CAD', source: 'meta' },
      viewingCurrency: { value: 'USD', source: 'page' },
      locale: { value: 'en', source: 'page' },
      marketRoot: { value: '/en-us/', source: 'page' },
      productCount: { value: 42, source: 'meta' },
      collectionCount: { value: 3, source: 'meta' },
      theme: { value: { name: 'Dawn' }, source: 'page' },
    });
  });

  it('[F2] /meta.json 404: the page alone; no counts, no store country', () => {
    const profile = buildProfile({ page, meta: null, home: null });
    expect(profile?.myshopifyDomain).toEqual({ value: 'page-store.myshopify.com', source: 'page' });
    expect(profile).not.toHaveProperty('productCount');
    expect(profile).not.toHaveProperty('country');
    expect(profile).not.toHaveProperty('baseCurrency');
  });

  it('[F2] the home page fills only what the page lacks', () => {
    const home = {
      locale: 'fr',
      currency: { active: 'EUR' },
      theme: { name: 'Sense' },
      consentApi: false,
    };
    const profile = buildProfile({ page: { consentApi: true }, meta: null, home });
    expect(profile).toEqual({
      viewingCurrency: { value: 'EUR', source: 'home' },
      locale: { value: 'fr', source: 'home' },
      theme: { value: { name: 'Sense' }, source: 'home' },
    });
    expect(buildProfile({ page, meta: null, home })?.locale).toEqual({
      value: 'en',
      source: 'page',
    });
  });

  it('[P1] a store name that is not a myshopify address is not shown', () => {
    const profile = buildProfile({
      page: { shop: 'evil.example', consentApi: false },
      meta: { myshopifyDomain: '<b>x</b>' },
      home: null,
    });
    expect(profile).toBeNull();
  });

  it('[F13] the same values from the same sources are the same profile', () => {
    const a = buildProfile({ page, meta, home: null });
    const b = buildProfile({ page: { ...page }, meta: { ...meta }, home: null });
    const c = buildProfile({ page, meta: { ...meta, publishedProductsCount: 43 }, home: null });
    expect(a && b && sameProfile(a, b)).toBe(true);
    expect(a && c && sameProfile(a, c)).toBe(false);
  });
});

describe('viewingRoot', () => {
  it('[D67] the page’s own market root, if it has the shape of one', () => {
    expect(viewingRoot('/', '/en-ca/')).toBe('/en-ca/');
    expect(viewingRoot('/products/x', '/')).toBe('/');
    expect(viewingRoot('/en-int/products/x', '/en-int/')).toBe('/en-int/');
  });

  it('[D67] otherwise the address’s first segment, when it looks like a market or language', () => {
    expect(viewingRoot('/en-pk/collections/all', undefined)).toBe('/en-pk/');
    expect(viewingRoot('/de', undefined)).toBe('/de/');
    expect(viewingRoot('/products/hat', undefined)).toBe('/');
    expect(viewingRoot('/booby-trap.html', undefined)).toBe('/');
    expect(viewingRoot('/', undefined)).toBe('/');
  });

  it('[§6.4] a store-written root of any other shape is not used', () => {
    expect(viewingRoot('/fr/', '//evil.example/')).toBe('/fr/');
    expect(viewingRoot('/', '/a/b/')).toBe('/');
    expect(viewingRoot('/', '/en-ca')).toBe('/');
    expect(viewingRoot('/', '/../')).toBe('/');
  });
});
