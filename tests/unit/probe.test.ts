// The probe's reading code, run against stubbed page globals (docs/DESIGN.md §4.4, D14).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runProbe, type ProbeLimits } from '../../src/inject/probe';

const LIMITS: ProbeLimits = {
  budgetMs: 1_000,
  maxString: 500,
  maxResources: 2_000,
  maxShopDomains: 10,
  maxInlineScripts: 50,
  maxInlineChars: 50_000,
  maxForms: 50,
};

/** A form's attributes and which of the inputs the probe asks for it holds. */
interface FakeForm {
  method?: string;
  action?: string;
  password?: boolean;
  formType?: boolean;
}

const fakeForm = (form: FakeForm) => ({
  getAttribute: (name: string) =>
    name === 'method' ? (form.method ?? null) : name === 'action' ? (form.action ?? null) : null,
  querySelector: (selector: string) => {
    if (selector === 'input[type="password"]') return form.password ? {} : null;
    if (selector === 'input[name="form_type"][value="storefront_password"]') {
      return form.formType ? {} : null;
    }
    throw new Error(`unexpected selector ${selector}`);
  },
});

interface FakePage {
  href?: string;
  contentType?: string;
  resources?: string[];
  scripts?: { src: string; textContent: string }[];
  links?: string[];
  images?: string[];
  anchors?: string[];
  forms?: FakeForm[];
  /** Shopify's `shopify-s` / `shopify-y` meta tag. */
  shopifyMeta?: boolean;
}

function stubPage(page: FakePage = {}): void {
  const href = page.href ?? 'https://shop.example/products/a';
  const url = new URL(href);
  vi.stubGlobal('location', { origin: url.origin, pathname: url.pathname, href });
  vi.stubGlobal('document', {
    contentType: page.contentType ?? 'text/html',
    readyState: 'complete',
    scripts: page.scripts ?? [],
    images: (page.images ?? []).map((src) => ({ src, currentSrc: '' })),
    querySelectorAll: (selector: string) => {
      if (selector === 'link[href]') return (page.links ?? []).map((link) => ({ href: link }));
      if (selector === 'form') return (page.forms ?? []).map(fakeForm);
      return (page.anchors ?? []).map((link) => ({ getAttribute: () => link }));
    },
    querySelector: (selector: string) =>
      selector === 'meta[name="shopify-s"], meta[name="shopify-y"]' && page.shopifyMeta ? {} : null,
  });
  vi.stubGlobal('performance', {
    getEntriesByType: () => (page.resources ?? []).map((name) => ({ name })),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('runProbe', () => {
  it('reads the storefront fields from data properties', () => {
    stubPage();
    vi.stubGlobal('Shopify', {
      shop: 'fixture.myshopify.com',
      country: 'US',
      locale: 'en',
      routes: { root: '/en-us/' },
      theme: {
        name: 'Copy of Dawn',
        id: 1234,
        handle: 'dawn',
        role: 'main',
        schema_name: 'Dawn',
        schema_version: '15.0.0',
        theme_store_id: null,
      },
      // The live store keeps `rate` as a string (checked 2026-12-11).
      currency: { active: 'USD', rate: '1.0' },
    });
    const result = runProbe(LIMITS);
    expect(result).toMatchObject({
      v: 1,
      origin: 'https://shop.example',
      path: '/products/a',
      contentType: 'text/html',
      readyState: 'complete',
      truncated: false,
    });
    expect(result.shopify).toEqual({
      consentApi: false,
      shop: 'fixture.myshopify.com',
      country: 'US',
      locale: 'en',
      routesRoot: '/en-us/',
      theme: {
        name: 'Copy of Dawn',
        id: 1234,
        handle: 'dawn',
        role: 'main',
        schema_name: 'Dawn',
        schema_version: '15.0.0',
        theme_store_id: null,
      },
      currency: { active: 'USD', rate: '1.0' },
    });
  });

  it('[D14] never calls a getter or a page function', () => {
    stubPage();
    let calls = 0;
    const count =
      <T>(value: T) =>
      () => {
        calls += 1;
        return value;
      };
    const shopify = Object.create({ shop: 'inherited.myshopify.com' }) as Record<string, unknown>;
    Object.defineProperty(shopify, 'shop', { get: count('trap.myshopify.com'), enumerable: true });
    Object.defineProperty(shopify, 'designMode', { get: count(true), enumerable: true });
    shopify.routes = Object.defineProperty({}, 'root', { get: count('/') });
    shopify.locale = 'en';
    // A Proxy's traps do run page code (D14): a throwing trap is caught.
    shopify.theme = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('trap');
        },
      },
    );
    // Not a string, so never turned into one: its toString is never called.
    shopify.currency = { active: { toString: count('USD') }, rate: 'x'.repeat(501) };
    // The consent API holds visitor tokens: present or not, never read inside.
    shopify.customerPrivacy = Object.defineProperty({}, 'cachedToken', { get: count('token') });
    vi.stubGlobal('Shopify', shopify);

    const result = runProbe(LIMITS);
    expect(calls).toBe(0);
    expect(result.shopify).toEqual({
      consentApi: true,
      locale: 'en',
      theme: {},
      currency: {},
    });
  });

  it('[D14] skips a window.Shopify that is a getter', () => {
    stubPage();
    let calls = 0;
    Object.defineProperty(globalThis, 'Shopify', {
      configurable: true,
      get() {
        calls += 1;
        return { shop: 'trap.myshopify.com' };
      },
    });
    try {
      expect(runProbe(LIMITS).shopify).toBeNull();
      expect(calls).toBe(0);
    } finally {
      delete (globalThis as Record<string, unknown>).Shopify;
    }
  });

  it('skips strings over the limit instead of cutting them', () => {
    stubPage();
    vi.stubGlobal('Shopify', { shop: `${'a'.repeat(490)}.myshopify.com`, locale: 'en' });
    expect(runProbe(LIMITS).shopify).toEqual({ consentApi: false, locale: 'en' });
  });

  it('lists each web resource once, without its query or fragment', () => {
    stubPage({
      resources: [
        'https://cdn.shopify.com/s/files/1/a.jpg?v=1',
        'https://cdn.shopify.com/s/files/1/a.jpg?v=2#x',
        'data:image/png;base64,AAAA',
        'blob:https://shop.example/1',
      ],
      scripts: [
        { src: 'https://sdks.shopifycdn.com/buy-button/latest/buybutton.js', textContent: '' },
      ],
      links: ['/cdn/shop/t/1/assets/base.css?v=9'],
      images: ['//cdn.shopify.com/s/files/1/b.png'],
    });
    expect(runProbe(LIMITS).resources).toEqual([
      'https://cdn.shopify.com/s/files/1/a.jpg',
      'https://sdks.shopifycdn.com/buy-button/latest/buybutton.js',
      'https://shop.example/cdn/shop/t/1/assets/base.css',
      'https://cdn.shopify.com/s/files/1/b.png',
    ]);
  });

  it('stops at the resource limit and says so', () => {
    stubPage({ resources: Array.from({ length: 30 }, (_, i) => `https://a.example/${i}.js`) });
    const result = runProbe({ ...LIMITS, maxResources: 10 });
    expect(result.resources).toHaveLength(10);
    expect(result.truncated).toBe(true);
  });

  it('stops at its time budget and says so', () => {
    stubPage({ resources: Array.from({ length: 30 }, (_, i) => `https://a.example/${i}.js`) });
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 100));
    const result = runProbe({ ...LIMITS, budgetMs: 500 });
    expect(result.truncated).toBe(true);
    expect(result.resources.length).toBeLessThan(30);
    vi.restoreAllMocks();
  });

  it('finds myshopify.com names in links and inline scripts only', () => {
    stubPage({
      anchors: ['https://Linked-Shop.myshopify.com/products/a', '/cart'],
      scripts: [
        { src: '', textContent: "ShopifyBuy.buildClient({ domain: 'buy-shop.myshopify.com' })" },
        { src: 'https://x.example/app.js', textContent: 'src-shop.myshopify.com' },
        { src: '', textContent: 'again linked-shop.myshopify.com' },
      ],
    });
    expect(runProbe(LIMITS).shopDomains).toEqual([
      'linked-shop.myshopify.com',
      'buy-shop.myshopify.com',
    ]);
  });

  it('[F1] finds a password form posting to this site’s /password, and Shopify’s marks', () => {
    // Shopify's generic password page (store matrix row 6).
    stubPage({
      href: 'https://shop.example/password',
      forms: [{ method: 'post', action: '/password', password: true }],
      shopifyMeta: true,
    });
    expect(runProbe(LIMITS)).toMatchObject({
      passwordForm: { formType: false },
      shopifyMeta: true,
    });
    // A theme's password page: Shopify's storefront_password form, under a market prefix.
    stubPage({
      href: 'https://shop.example/en-gb/password',
      forms: [
        { method: 'get', action: '/search' },
        { method: 'POST', action: '/en-gb/password', password: true, formType: true },
      ],
    });
    expect(runProbe(LIMITS)).toMatchObject({
      passwordForm: { formType: true },
      shopifyMeta: false,
    });
  });

  it('[F1] skips forms that aren’t the store’s password form', () => {
    stubPage({
      href: 'https://shop.example/password',
      forms: [
        { method: 'get', action: '/password', password: true },
        { method: 'post', action: 'https://other.example/password', password: true },
        { method: 'post', action: '/account/login', password: true },
        { method: 'post', action: '/password' },
        { method: 'post', action: 'http://[bad', password: true },
      ],
    });
    expect(runProbe(LIMITS)).toMatchObject({ passwordForm: null, truncated: false });
  });

  it('stops at the form limit and says so', () => {
    stubPage({
      forms: [
        { method: 'post', action: '/a' },
        { method: 'post', action: '/password', password: true },
      ],
    });
    expect(runProbe({ ...LIMITS, maxForms: 1 })).toMatchObject({
      passwordForm: null,
      truncated: true,
    });
  });

  it('keeps what it read when the page breaks iteration', () => {
    stubPage({ resources: ['https://a.example/1.js'] });
    vi.stubGlobal('document', {
      contentType: 'text/html',
      readyState: 'complete',
      get scripts() {
        throw new Error('broken');
      },
      images: {
        [Symbol.iterator]() {
          throw new Error('broken');
        },
      },
      querySelectorAll() {
        throw new Error('broken');
      },
    });
    const result = runProbe(LIMITS);
    expect(result.resources).toEqual(['https://a.example/1.js']);
    expect(result.shopDomains).toEqual([]);
  });

  it('uses nothing from outside itself, so it can also be passed to Chrome as a function', () => {
    stubPage();
    vi.stubGlobal('Shopify', { shop: 'fixture.myshopify.com' });
    const standalone = new Function(`return (${runProbe.toString()});`)() as typeof runProbe;
    expect(standalone(LIMITS)).toEqual(runProbe(LIMITS));
  });
});
