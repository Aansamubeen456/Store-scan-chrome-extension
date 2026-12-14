// What the panel makes of a probe reading and of Chrome's refusals (SRS B5, F1, F2; DESIGN §4.4).
import { describe, expect, it } from 'vitest';
import { classifyPage } from '../../src/core/page/classify';
import { classifyRefusal } from '../../src/core/page/injection';
import { parseProbeResult, type ProbeResult } from '../../src/core/page/probe-result';

const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1,
  origin: 'https://shop.example',
  path: '/',
  contentType: 'text/html',
  readyState: 'complete',
  shopify: null,
  resources: [],
  shopDomains: [],
  truncated: false,
  ...over,
});

const reading = (over: Partial<ProbeResult> = {}): ProbeResult => ({
  origin: 'https://shop.example',
  path: '/',
  contentType: 'text/html',
  readyState: 'complete',
  shopify: null,
  resources: [],
  shopDomains: [],
  passwordForm: null,
  shopifyMeta: false,
  truncated: false,
  ...over,
});

describe('parseProbeResult', () => {
  it('[D14] refuses anything that is not a reading', () => {
    expect(parseProbeResult(null)).toBeNull();
    expect(parseProbeResult('x')).toBeNull();
    expect(parseProbeResult([])).toBeNull();
    expect(parseProbeResult(raw({ v: 2 }))).toBeNull();
    expect(parseProbeResult(raw({ origin: '' }))).toBeNull();
    expect(parseProbeResult(raw({ origin: 5 }))).toBeNull();
    expect(parseProbeResult(raw({ resources: 'x' }))).toBeNull();
    expect(parseProbeResult(raw({ shopDomains: {} }))).toBeNull();
  });

  it('[D14] drops each field of the wrong type or length on its own', () => {
    const result = parseProbeResult(
      raw({
        contentType: 7,
        shopify: {
          shop: 'a'.repeat(501),
          locale: 'en',
          designMode: 'yes',
          consentApi: 'true',
          theme: { name: 'Dawn', id: '12', theme_store_id: null, role: { evil: true } },
          currency: { active: 'USD', rate: 1 },
        },
        resources: ['https://a.example/x.js', 'javascript:alert(1)', 5, 'https://b.example'],
        shopDomains: ['shop.myshopify.com', 'evil.example', 'x.myshopify.com.evil.example'],
        truncated: 'yes',
      }),
    );
    expect(result).toEqual(
      reading({
        contentType: null,
        shopify: {
          consentApi: false,
          locale: 'en',
          theme: { name: 'Dawn', themeStoreId: null },
          currency: { active: 'USD' },
        },
        resources: ['https://a.example/x.js'],
        shopDomains: ['shop.myshopify.com'],
      }),
    );
  });

  it('[D14] caps the lists at their limits', () => {
    const many = Array.from({ length: 2_100 }, (_, i) => `https://a.example/${i}.js`);
    const shops = Array.from({ length: 20 }, (_, i) => `s${i}.myshopify.com`);
    const result = parseProbeResult(raw({ resources: many, shopDomains: shops }));
    expect(result?.resources).toHaveLength(2_000);
    expect(result?.shopDomains).toHaveLength(10);
  });
});

describe('parseProbeResult: the password form', () => {
  it('[D14] keeps the password form and meta tag facts as booleans only', () => {
    expect(
      parseProbeResult(raw({ passwordForm: { formType: true }, shopifyMeta: true })),
    ).toMatchObject({ passwordForm: { formType: true }, shopifyMeta: true });
    expect(
      parseProbeResult(raw({ passwordForm: { formType: 'yes' }, shopifyMeta: 'yes' })),
    ).toMatchObject({ passwordForm: { formType: false }, shopifyMeta: false });
    expect(parseProbeResult(raw({ passwordForm: [true] }))).toMatchObject({ passwordForm: null });
    // A reading without these fields (an older probe) has no password form.
    expect(parseProbeResult(raw())).toMatchObject({ passwordForm: null, shopifyMeta: false });
  });
});

describe('classifyPage', () => {
  it('[F2] an online store exposes its myshopify.com name', () => {
    expect(
      classifyPage(
        reading({
          shopify: { consentApi: true, shop: 'fixture.myshopify.com' },
          resources: ['https://shop.example/cdn/shop/t/1/assets/base.css'],
        }),
      ),
    ).toEqual({
      kind: 'shopify',
      strength: 'store',
      signals: ['store-object', 'consent-api', 'cdn-files'],
      shop: 'fixture.myshopify.com',
      truncated: false,
    });
  });

  it('[F2] a Shopify.shop that is not a myshopify.com name is not a store signal', () => {
    expect(
      classifyPage(reading({ shopify: { consentApi: false, shop: 'evil.example' } })).kind,
    ).toBe('not-shopify');
  });

  it('[F2] Shopify’s own scripts without Shopify.shop mean a headless store', () => {
    for (const address of [
      'https://cdn.shopify.com/oxygen-v2/24658/abc/build/root.js',
      'https://cdn.shopify.com/shopifycloud/consent-tracking-api/v0.1/consent.js',
      'https://monorail-edge.shopifysvc.com/v1/produce',
    ]) {
      expect(classifyPage(reading({ resources: [address] }))).toMatchObject({
        kind: 'shopify',
        strength: 'headless',
        shop: null,
      });
    }
    expect(classifyPage(reading({ shopify: { consentApi: true } }))).toMatchObject({
      strength: 'headless',
      signals: ['consent-api'],
    });
  });

  it('[F2] product images or a myshopify link alone only make a store possible', () => {
    expect(
      classifyPage(reading({ resources: ['https://cdn.shopify.com/s/files/1/0/a.jpg'] })),
    ).toMatchObject({ kind: 'shopify', strength: 'possible', signals: ['cdn-files'] });
    expect(classifyPage(reading({ shopDomains: ['brand.myshopify.com'] }))).toMatchObject({
      strength: 'possible',
      signals: ['myshopify-address'],
      // A link is not the store's own name.
      shop: null,
    });
  });

  it('[F2] Shopify’s marketing files are not a store signal', () => {
    expect(
      classifyPage(
        reading({
          resources: ['https://cdn.shopify.com/shopify-marketing_assets/static/logo.svg'],
        }),
      ),
    ).toEqual({ kind: 'not-shopify', truncated: false });
  });

  it('[F2] a Buy Button script without a storefront is labelled, with its linked store', () => {
    const buyButton = 'https://sdks.shopifycdn.com/buy-button/latest/buy-button-storefront.min.js';
    expect(
      classifyPage(reading({ resources: [buyButton], shopDomains: ['brand.myshopify.com'] })),
    ).toEqual({ kind: 'buy-button', linkedShop: 'brand.myshopify.com' });
    expect(classifyPage(reading({ resources: [buyButton] }))).toEqual({
      kind: 'buy-button',
      linkedShop: null,
    });
    // On an online store the Buy Button is just one more script.
    expect(
      classifyPage(
        reading({
          resources: [buyButton],
          shopify: { consentApi: false, shop: 'fixture.myshopify.com' },
        }),
      ),
    ).toMatchObject({ kind: 'shopify', strength: 'store' });
  });

  it('[F2] the Shopify admin is recognised by its host, or by /admin with a Shopify signal', () => {
    expect(
      classifyPage(reading({ origin: 'https://admin.shopify.com', path: '/store/x' })),
    ).toEqual({ kind: 'shopify-admin' });
    const store = { consentApi: false, shop: 'fixture.myshopify.com' };
    expect(classifyPage(reading({ path: '/admin', shopify: store })).kind).toBe('shopify-admin');
    expect(classifyPage(reading({ path: '/admin/products', shopify: store })).kind).toBe(
      'shopify-admin',
    );
    // Another site's /admin is just a page; /administrators is not /admin.
    expect(classifyPage(reading({ path: '/admin' })).kind).toBe('not-shopify');
    expect(classifyPage(reading({ path: '/administrators', shopify: store })).kind).toBe('shopify');
  });

  it('[F2] the theme editor is recognised by Shopify.designMode', () => {
    expect(
      classifyPage(
        reading({ shopify: { consentApi: false, shop: 'a.myshopify.com', designMode: true } }),
      ),
    ).toEqual({ kind: 'theme-editor' });
    expect(
      classifyPage(
        reading({ shopify: { consentApi: false, shop: 'a.myshopify.com', designMode: false } }),
      ).kind,
    ).toBe('shopify');
  });

  it('[F1] a PDF is restricted, whatever else the reading has', () => {
    expect(
      classifyPage(
        reading({
          contentType: 'application/pdf',
          shopify: { consentApi: false, shop: 'a.myshopify.com' },
        }),
      ),
    ).toEqual({ kind: 'pdf' });
  });

  it('[F1] [D69] Shopify’s generic password page: no window.Shopify, still a store (S5)', () => {
    // Our development store's page (store matrix row 6): a form posting to /password and the
    // shopify-s / shopify-y meta tags, nothing else of Shopify's.
    const generic = { path: '/password', passwordForm: { formType: false }, shopifyMeta: true };
    expect(classifyPage(reading(generic))).toEqual({
      kind: 'shopify',
      strength: 'store',
      signals: ['password-page'],
      shop: null,
      truncated: false,
    });
    expect(classifyPage(reading({ ...generic, path: '/en-gb/password/' }))).toMatchObject({
      signals: ['password-page'],
    });
  });

  it('[F1] [D69] a theme’s password page has both the store object and the password page', () => {
    expect(
      classifyPage(
        reading({
          path: '/password',
          passwordForm: { formType: true },
          shopify: { consentApi: false, shop: 'fixture.myshopify.com' },
        }),
      ),
    ).toMatchObject({ strength: 'store', signals: ['store-object', 'password-page'] });
  });

  it('[F1] a password form alone, or Shopify’s marks off /password, is not a password page', () => {
    // Any site may have a password form at /password.
    expect(
      classifyPage(reading({ path: '/password', passwordForm: { formType: false } })).kind,
    ).toBe('not-shopify');
    // The marks, but no password form posting to /password.
    expect(classifyPage(reading({ path: '/password', shopifyMeta: true })).kind).toBe(
      'not-shopify',
    );
    // The form and a mark, on another page.
    expect(
      classifyPage(
        reading({ path: '/account/login', passwordForm: { formType: true }, shopifyMeta: true }),
      ).kind,
    ).toBe('not-shopify');
    expect(
      classifyPage(reading({ path: '/my-password', passwordForm: { formType: true } })).kind,
    ).toBe('not-shopify');
  });

  it('[F1] a page without signals is not Shopify, and says when the reading was cut short', () => {
    expect(classifyPage(reading({ truncated: true }))).toEqual({
      kind: 'not-shopify',
      truncated: true,
    });
  });
});

describe('classifyRefusal', () => {
  it('[F1] Chrome’s own pages, extension pages, blank tabs and files are restricted (S0)', () => {
    for (const message of [
      'Cannot access a chrome:// URL',
      'Cannot access a chrome-extension:// URL of different extension',
      'Cannot access contents of url "chrome-extension://abc/panel/index.html". Extension manifest must request permission to access this host.',
      'Cannot access contents of url "chrome-error://chromewebdata/". Extension manifest must request permission to access this host.',
      'The extensions gallery cannot be scripted.',
      'Cannot access contents of url "file:///C:/a.html". Extension manifest must request permission to access this host.',
      'Cannot access contents of url "about:blank". Extension manifest must request permission to access this host.',
      'Frame with ID 0 is showing error page',
    ]) {
      expect(classifyRefusal(message), message).toBe('restricted');
    }
  });

  it('[F1] anything else means "click the icon" (S1)', () => {
    for (const message of [
      'Cannot access contents of the page. Extension manifest must request permission to access the respective host.',
      'Cannot access contents of url "https://shop.example/". Extension manifest must request permission to access this host.',
      'Something Chrome says in a later version',
    ]) {
      expect(classifyRefusal(message), message).toBe('not-connected');
    }
  });

  it('[F1] a closed tab or a removed frame is noticed', () => {
    expect(classifyRefusal('No tab with id: 12.')).toBe('gone');
    expect(classifyRefusal('Frame with ID 0 was removed.')).toBe('gone');
  });
});
