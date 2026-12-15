// The `storefrontGraphql` reader (SRS F5-FB (a) and the truncation fallback; docs/DESIGN.md §6.2,
// §6.3; D39, D40). The answer's shape is the one Shopify's Dawn demo store gave on 2026-12-15; every
// value here is made up.
import { describe, expect, it } from 'vitest';
import { limitedRequest, HostLimiter } from '../../src/core/net/limiter';
import {
  DEFAULT_MARKET,
  gidNumber,
  graphqlProblem,
  graphqlUrl,
  gramsOf,
  isGraphqlAnswer,
  isThrottled,
  nextPageSize,
  productsQueryBody,
  readGraphqlProductsPage,
  readGraphqlVariantsPage,
  smallerPageSize,
  variantsQueryBody,
} from '../../src/core/shopify/graphql';
import { withTwoDecimals } from '../../src/core/shopify/convert';
import { STOREFRONT_API_VERSION } from '../../src/core/shopify/versions';

const money = (amount: string, currencyCode = 'CAD') => ({ amount, currencyCode });

function rawVariant(id: number, size: string, extra: Record<string, unknown> = {}) {
  return {
    id: `gid://shopify/ProductVariant/${id}`,
    title: size,
    sku: `SKU-${size}`,
    barcode: '0123456789012',
    availableForSale: true,
    requiresShipping: true,
    taxable: true,
    weight: 0.25,
    weightUnit: 'KILOGRAMS',
    price: money('64.80'),
    compareAtPrice: null,
    selectedOptions: [
      { name: 'Colour', value: 'Blue' },
      { name: 'Size', value: size },
    ],
    image: { id: 'gid://shopify/ProductImage/502' },
    ...extra,
  };
}

function rawProduct(id = 7001, more: string | null = null) {
  return {
    id: `gid://shopify/Product/${id}`,
    handle: 'linen-shirt',
    title: 'Linen shirt',
    descriptionHtml: '<p>Hello</p>',
    vendor: 'Fixture',
    productType: 'Shirt',
    tags: ['a', 'b'],
    createdAt: '2026-01-01T00:00:00Z',
    publishedAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    // The product's own order: Size first, although each variant lists Colour first.
    options: [
      { name: 'Size', optionValues: [{ name: 'S' }, { name: 'L' }] },
      { name: 'Colour', optionValues: [{ name: 'Blue' }] },
    ],
    images: {
      nodes: [
        {
          id: 'gid://shopify/ProductImage/501',
          url: 'https://cdn.shopify.com/s/files/1/p1.jpg?v=1',
          altText: 'Front view',
          width: 800,
          height: 600,
        },
        {
          id: 'gid://shopify/ProductImage/502',
          url: 'https://cdn.shopify.com/s/files/1/p2.jpg?v=1',
          altText: null,
          width: 800,
          height: 600,
        },
      ],
    },
    variants: {
      pageInfo: { hasNextPage: more !== null, endCursor: more },
      nodes: [rawVariant(9001, 'S', { compareAtPrice: money('80.00') }), rawVariant(9002, 'L')],
    },
  };
}

const page = (nodes: unknown[], after: string | null = null, cost = 283) => ({
  data: { products: { pageInfo: { hasNextPage: after !== null, endCursor: after }, nodes } },
  extensions: { cost: { requestedQueryCost: cost } },
});

describe('storefrontGraphql', () => {
  it('[F5] [D40] asks the pinned version at the origin’s root, with the market as variables', () => {
    expect(graphqlUrl('https://shop.example')).toBe(
      `https://shop.example/api/${STOREFRONT_API_VERSION}/graphql.json`,
    );
    const body = JSON.parse(productsQueryBody(10, null, DEFAULT_MARKET)) as {
      query: string;
      variables: Record<string, unknown>;
    };
    expect(body.query).toContain('@inContext(country: $country, language: $language)');
    expect(body.variables).toEqual({
      first: 10,
      after: null,
      variants: 100,
      images: 250,
      country: null,
      language: null,
    });
    const more = JSON.parse(
      variantsQueryBody('7001', 'cursor-1', { country: 'FR', language: 'FR' }),
    ).variables as Record<string, unknown>;
    expect(more).toEqual({
      id: 'gid://shopify/Product/7001',
      first: 250,
      after: 'cursor-1',
      country: 'FR',
      language: 'FR',
    });
  });

  it('[F5] [D39] converts a product: exact ids, option order, barcodes, grams, updated date', () => {
    const read = readGraphqlProductsPage(page([rawProduct()], 'next-1'));
    expect(read).toMatchObject({ listed: 1, failed: 0, after: 'next-1', cost: 283, warnings: {} });
    const [product] = read.products;
    expect(product).toMatchObject({ currency: 'CAD', mixedCurrency: false, moreVariants: null });
    expect(product?.record).toEqual({
      id: '7001',
      handle: 'linen-shirt',
      title: 'Linen shirt',
      bodyHtml: '<p>Hello</p>',
      vendor: 'Fixture',
      productType: 'Shirt',
      tags: ['a', 'b'],
      createdAt: '2026-01-01T00:00:00Z',
      publishedAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      options: [
        { name: 'Size', position: 1, values: ['S', 'L'] },
        { name: 'Colour', position: 2, values: ['Blue'] },
      ],
      variants: [
        {
          id: '9001',
          title: 'S',
          options: ['S', 'Blue'],
          sku: 'SKU-S',
          barcode: '0123456789012',
          price: '64.80',
          compareAtPrice: '80.00',
          available: true,
          grams: 250,
          requiresShipping: true,
          taxable: true,
          imageId: '502',
        },
        {
          id: '9002',
          title: 'L',
          options: ['L', 'Blue'],
          sku: 'SKU-L',
          barcode: '0123456789012',
          price: '64.80',
          available: true,
          grams: 250,
          requiresShipping: true,
          taxable: true,
          imageId: '502',
        },
      ],
      images: [
        {
          id: '501',
          src: 'https://cdn.shopify.com/s/files/1/p1.jpg?v=1',
          position: 1,
          variantIds: [],
          width: 800,
          height: 600,
          alt: 'Front view',
        },
        {
          id: '502',
          src: 'https://cdn.shopify.com/s/files/1/p2.jpg?v=1',
          position: 2,
          variantIds: ['9001', '9002'],
          width: 800,
          height: 600,
        },
      ],
    });
  });

  it('[F5] [D73] a link to the first image is left blank: Shopify’s fallback looks the same (§6.2)', () => {
    const raw = rawProduct();
    raw.variants.nodes[0] = rawVariant(9001, 'S', {
      image: { id: 'gid://shopify/ProductImage/501' },
    });
    const [product] = readGraphqlProductsPage(page([raw])).products;
    expect(product?.record.variants.map((variant) => variant.imageId)).toEqual([undefined, '502']);
    expect(product?.record.images.map((image) => image.variantIds)).toEqual([[], ['9002']]);
  });

  it('[F5] a weight that isn’t whole grams is counted when left blank; 0 is 0 g in any unit (V254)', () => {
    const raw = rawProduct();
    raw.variants.nodes[0] = rawVariant(9001, 'S', { weight: 35.27, weightUnit: 'GRAMS' });
    raw.variants.nodes[1] = rawVariant(9002, 'L', { weight: 0, weightUnit: 'POUNDS' });
    const read = readGraphqlProductsPage(page([raw]));
    expect(read.products[0]?.record.variants.map((variant) => variant.grams)).toEqual([
      undefined,
      0,
    ]);
    expect(read.warnings).toEqual({ 'weight-not-grams': 1 });
  });

  it('[F5] [D39] ids past 2^53 stay exact; only the expected type is read', () => {
    expect(gidNumber('gid://shopify/Product/9007199254740993', 'Product')).toBe('9007199254740993');
    expect(gidNumber('gid://shopify/ProductVariant/1', 'Product')).toBeUndefined();
    expect(gidNumber('gid://shopify/Product/12?x=1', 'Product')).toBe('12');
    expect(gidNumber(12, 'Product')).toBeUndefined();
  });

  it('[F5] grams from grams or kilograms, by shifting digits; pounds and ounces stay blank', () => {
    expect(gramsOf(0.3, 'KILOGRAMS')).toBe(300);
    expect(gramsOf(1.25, 'KILOGRAMS')).toBe(1250);
    expect(gramsOf(250, 'GRAMS')).toBe(250);
    expect(gramsOf(0.5, 'GRAMS')).toBeUndefined();
    expect(gramsOf(1.2345, 'KILOGRAMS')).toBeUndefined();
    expect(gramsOf(1, 'POUNDS')).toBeUndefined();
    expect(gramsOf(1, 'OUNCES')).toBeUndefined();
    expect(gramsOf(-1, 'GRAMS')).toBeUndefined();
  });

  it('[F5] [D39] writes each amount with two decimals, only ever adding zeros (§6.2, V253)', () => {
    const raw = rawProduct();
    raw.variants.nodes[0] = rawVariant(9001, 'M', {
      price: money('120.0'),
      compareAtPrice: money('129.955'),
    });
    // A zero-decimal currency's amounts too, as `.js` writes them without a `products.json` page.
    raw.variants.nodes[1] = rawVariant(9002, 'L', { price: money('1500.0') });
    const [product] = readGraphqlProductsPage(page([raw])).products;
    expect(product?.record.variants.map((variant) => variant.price)).toEqual(['120.00', '1500.00']);
    expect(product?.record.variants[0]?.compareAtPrice).toBe('129.955');
    expect(withTwoDecimals('7')).toBe('7.00');
    expect(withTwoDecimals('64.80')).toBe('64.80');
  });

  it('[F5] a product priced in two currencies is marked, not mixed (§6.3)', () => {
    const raw = rawProduct();
    raw.variants.nodes[1] = rawVariant(9002, 'L', { price: money('50.00', 'EUR') });
    const [product] = readGraphqlProductsPage(page([raw])).products;
    expect(product?.mixedCurrency).toBe(true);
  });

  it('[F5] more variants than one query holds: the product says where to go on', () => {
    const [product] = readGraphqlProductsPage(page([rawProduct(7001, 'v-cursor')])).products;
    expect(product?.moreVariants).toBe('v-cursor');
    const more = readGraphqlVariantsPage(
      {
        data: {
          product: {
            id: 'gid://shopify/Product/7001',
            variants: {
              pageInfo: { hasNextPage: false, endCursor: 'v-end' },
              nodes: [rawVariant(9003, 'M')],
            },
          },
        },
      },
      ['Size', 'Colour'],
    );
    expect(more).toMatchObject({ currencies: ['CAD'], after: null, warnings: {} });
    expect(more.variants.map((variant) => [variant.id, variant.options])).toEqual([
      ['9003', ['M', 'Blue']],
    ]);
  });

  it('[F5] [D40] errors in a 200: complexity, throttling, partial data, errors only', () => {
    const error = (code: string) => ({ message: code, extensions: { code } });
    expect(graphqlProblem({ errors: [error('MAX_COMPLEXITY_EXCEEDED')] })).toBe('too-complex');
    expect(isThrottled({ errors: [error('THROTTLED')] })).toBe(true);
    expect(isThrottled(page([]))).toBe(false);
    expect(graphqlProblem({ data: null, errors: [error('INTERNAL_SERVER_ERROR')] })).toBe(
      'errors-only',
    );
    expect(graphqlProblem({ errors: [{ message: 'no code' }] })).toBe('errors-only');
    // Partial data: the good records are kept, the rest counted as failed.
    const partial = { ...page([rawProduct(1), null, rawProduct(3)]), errors: [error('X')] };
    expect(graphqlProblem(partial)).toBeNull();
    const read = readGraphqlProductsPage(partial);
    expect(read.products.map((product) => product.record.id)).toEqual(['1', '3']);
    expect(read.failed).toBe(1);
    expect(isGraphqlAnswer({ data: null, errors: [] })).toBe(true);
    expect(isGraphqlAnswer({ products: [] })).toBe(false);
  });

  it('[F5] [D40] THROTTLED is a 429 to the limiter: waited out, then asked again', async () => {
    const limiter = new HostLimiter('store', 4);
    const answers = [
      {
        kind: 'json' as const,
        value: { errors: [{ extensions: { code: 'THROTTLED' } }] },
        poweredBy: null,
      },
      { kind: 'json' as const, value: page([]), poweredBy: null },
    ];
    const waits: number[] = [];
    let now = 0;
    const outcome = await limitedRequest({
      limiter,
      attempt: () => Promise.resolve(answers.shift() ?? { kind: 'network-error' }),
      throttled: isThrottled,
      accept: isGraphqlAnswer,
      now: () => now,
      sleep: (ms) => {
        waits.push(ms);
        now += ms;
        return Promise.resolve(true);
      },
      random: () => 0.5,
      online: () => true,
    });
    expect(outcome.kind).toBe('json');
    expect(waits).toEqual([60_000]);
  });

  it('[F5] page size follows the reported cost, at most doubling; halves on complexity', () => {
    // 25 products cost 283 on the Dawn demo store: 900 / 11.3 → 79 fit, but at most 50 next.
    expect(nextPageSize(25, 283)).toBe(50);
    expect(nextPageSize(50, 900)).toBe(50);
    expect(nextPageSize(50, 1800)).toBe(25);
    expect(nextPageSize(200, 300)).toBe(250);
    expect(nextPageSize(10, null)).toBe(10);
    expect(smallerPageSize(10)).toBe(5);
    expect(smallerPageSize(1)).toBeNull();
  });

  it('[F5] records but none usable: the format changed (§6.7)', () => {
    const read = readGraphqlProductsPage(page([{ id: 'not-a-gid', handle: 'x' }]));
    expect(read.formatChanged).toBe(true);
    expect(read.warnings).toEqual({ 'product-without-id': 1 });
    expect(readGraphqlProductsPage(page([])).formatChanged).toBe(false);
  });
});
