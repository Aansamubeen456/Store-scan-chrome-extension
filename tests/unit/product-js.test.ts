// The `productJs` reader (SRS F5 enrichment and fallback (b); docs/DESIGN.md §6.1, §6.2, §6.4; D39).
// The answer's shape is the one Shopify's Dawn demo store gave on 2026-12-15; every value here is
// made up.
import { describe, expect, it } from 'vitest';
import { readAnswer } from '../../src/core/net/answer';
import { fromMinorUnits } from '../../src/core/shopify/convert';
import {
  isProductJs,
  priceStyleOf,
  productJsUrl,
  readProductJs,
} from '../../src/core/shopify/product-js';

const ORIGIN = 'https://shop.example';

/** A product as `/products/{handle}.js` returns it. */
function rawJs(): Record<string, unknown> {
  const image = (id: number, n: number, variantIds: number[]) => ({
    id,
    product_id: 7001,
    position: n,
    created_at: '2026-01-01T00:00:00+05:00',
    updated_at: '2026-01-01T00:00:00+05:00',
    alt: n === 1 ? 'Front view' : null,
    width: 800,
    height: 600,
    src: `//cdn.shopify.com/s/files/1/p${n}.jpg?v=1`,
    variant_ids: variantIds,
  });
  return {
    id: 7001,
    title: 'Linen shirt',
    handle: 'linen-shirt',
    description: '<p>Hello</p>',
    published_at: '2026-01-02T03:04:05+05:00',
    created_at: '2026-01-01T00:00:00+05:00',
    vendor: 'Fixture',
    type: 'Shirt',
    tags: ['a', 'b'],
    price: 6480,
    available: true,
    compare_at_price: null,
    variants: [
      {
        id: 9001,
        title: 'Small',
        option1: 'Small',
        option2: null,
        option3: null,
        sku: 'SKU-S',
        requires_shipping: true,
        taxable: true,
        featured_image: image(501, 1, [9001]),
        available: true,
        name: 'Linen shirt - Small',
        public_title: 'Small',
        options: ['Small'],
        price: 6480,
        weight: 200,
        compare_at_price: 8000,
        inventory_management: 'shopify',
        barcode: '0123456789012',
        featured_media: { alt: null, id: 3001, position: 1 },
        quantity_rule: { min: 1, max: null, increment: 1 },
        requires_selling_plan: false,
        selling_plan_allocations: [],
      },
      {
        id: 9002,
        title: 'Large',
        option1: 'Large',
        option2: null,
        option3: null,
        sku: 'SKU-L',
        requires_shipping: true,
        taxable: true,
        featured_image: image(502, 2, [9002]),
        available: false,
        options: ['Large'],
        price: 6480,
        weight: 250,
        compare_at_price: null,
        barcode: '',
      },
    ],
    images: ['//cdn.shopify.com/s/files/1/p1.jpg?v=1', '//cdn.shopify.com/s/files/1/p2.jpg?v=1'],
    featured_image: '//cdn.shopify.com/s/files/1/p1.jpg?v=1',
    options: [{ name: 'Size', position: 1, values: ['Small', 'Large'] }],
    url: '/products/linen-shirt',
    media: [
      {
        alt: 'Front view',
        id: 3001,
        position: 1,
        preview_image: { aspect_ratio: 1.333, height: 600, width: 800, src: 'https://x' },
        aspect_ratio: 1.333,
        height: 600,
        media_type: 'image',
        src: 'https://cdn.shopify.com/s/files/1/p1.jpg?v=1',
        width: 800,
      },
      {
        alt: null,
        id: 3002,
        position: 2,
        media_type: 'video',
        src: 'https://cdn.shopify.com/v.mp4',
      },
      {
        alt: null,
        id: 3003,
        position: 3,
        height: 600,
        media_type: 'image',
        src: 'https://cdn.shopify.com/s/files/1/p2.jpg?v=1',
        width: 800,
      },
    ],
    requires_selling_plan: false,
    selling_plan_groups: [],
  };
}

describe('productJs', () => {
  it('[F5] builds the address under the pinned prefix; a handle can’t leave it', () => {
    expect(productJsUrl(ORIGIN, '/', 'linen-shirt')).toBe(`${ORIGIN}/products/linen-shirt.js`);
    expect(productJsUrl(ORIGIN, '/en-ca/', 'linen-shirt')).toBe(
      `${ORIGIN}/en-ca/products/linen-shirt.js`,
    );
    // Store data is encoded, so `/`, `?`, `#` and `..` stay inside the handle.
    expect(productJsUrl(ORIGIN, '/', 'a/../../admin')).toBe(
      `${ORIGIN}/products/a%2F..%2F..%2Fadmin.js`,
    );
    expect(productJsUrl(ORIGIN, '/', 'x?y#z')).toBe(`${ORIGIN}/products/x%3Fy%23z.js`);
    expect(productJsUrl(ORIGIN, '/', '..')).toBe(`${ORIGIN}/products/...js`);
    expect(productJsUrl(ORIGIN, '/', '')).toBeNull();
  });

  it('[F5] [V231] is read from a `text/javascript` answer, only where `.js` was asked for', () => {
    const answer = {
      kind: 'answer' as const,
      status: 200,
      headers: {
        contentType: 'text/javascript; charset=utf-8',
        retryAfter: null,
        cfMitigated: null,
        poweredBy: null,
        apiVersion: null,
      },
      body: JSON.stringify(rawJs()),
    };
    const read = readAnswer(answer, 0, 'ajax');
    expect(read.kind).toBe('json');
    expect(isProductJs(read.kind === 'json' ? read.value : null)).toBe(true);
    expect(readAnswer(answer, 0, 'json').kind).toBe('unexpected-answer');
    expect(isProductJs({ products: [] })).toBe(false);
    expect(isProductJs({ id: 1 })).toBe(false);
  });

  it('[F5] [D39] converts one product: barcodes, grams, alt text, image ids from the variants', () => {
    const { product, warnings } = readProductJs(rawJs(), 'two-decimals');
    expect(warnings).toEqual({});
    expect(product?.variantsMayBeCut).toBe(false);
    expect(product?.record).toEqual({
      id: '7001',
      handle: 'linen-shirt',
      title: 'Linen shirt',
      bodyHtml: '<p>Hello</p>',
      vendor: 'Fixture',
      productType: 'Shirt',
      tags: ['a', 'b'],
      createdAt: '2026-01-01T00:00:00+05:00',
      publishedAt: '2026-01-02T03:04:05+05:00',
      options: [{ name: 'Size', position: 1, values: ['Small', 'Large'] }],
      variants: [
        {
          id: '9001',
          title: 'Small',
          options: ['Small'],
          sku: 'SKU-S',
          barcode: '0123456789012',
          inventoryManagement: 'shopify',
          price: '64.80',
          compareAtPrice: '80.00',
          available: true,
          grams: 200,
          requiresShipping: true,
          taxable: true,
          imageId: '501',
          imageAlt: 'Front view',
        },
        {
          id: '9002',
          title: 'Large',
          options: ['Large'],
          sku: 'SKU-L',
          barcode: '',
          price: '64.80',
          available: false,
          grams: 250,
          requiresShipping: true,
          taxable: true,
          imageId: '502',
        },
      ],
      // Images only: the video in `media` isn't a product image.
      images: [
        {
          id: '501',
          src: 'https://cdn.shopify.com/s/files/1/p1.jpg?v=1',
          width: 800,
          height: 600,
          alt: 'Front view',
          position: 1,
          variantIds: ['9001'],
        },
        {
          id: '502',
          src: 'https://cdn.shopify.com/s/files/1/p2.jpg?v=1',
          width: 800,
          height: 600,
          position: 3,
          variantIds: ['9002'],
        },
      ],
    });
  });

  it('[F5] [D39] prices are divided on their digits, never in floating point', () => {
    expect(fromMinorUnits(6480, 'two-decimals')).toBe('64.80');
    expect(fromMinorUnits(5, 'two-decimals')).toBe('0.05');
    expect(fromMinorUnits(0, 'two-decimals')).toBe('0.00');
    // A float would give 1.1500000000000001 × 100 = 114.99999999999999 on the way back.
    expect(fromMinorUnits(115, 'two-decimals')).toBe('1.15');
    expect(fromMinorUnits(900719925474099, 'two-decimals')).toBe('9007199254740.99');
    // JPY: 100 × the `products.json` price (spike 13), written without decimals (§6.2).
    expect(fromMinorUnits(150000, 'whole')).toBe('1500');
    expect(fromMinorUnits(150050, 'whole')).toBe('1500.50');
    expect(fromMinorUnits(-1, 'two-decimals')).toBeUndefined();
    expect(fromMinorUnits(1.5, 'two-decimals')).toBeUndefined();
    expect(priceStyleOf(['1500'])).toBe('whole');
    expect(priceStyleOf(['64.80'])).toBe('two-decimals');
    expect(priceStyleOf([])).toBeNull();
  });

  it('[F5] older answers: option names only, plain image addresses, no `media`', () => {
    const raw = rawJs();
    raw.options = ['Size'];
    delete raw.media;
    const record = readProductJs(raw, 'two-decimals').product?.record;
    expect(record?.options).toEqual([{ name: 'Size', position: 1, values: ['Small', 'Large'] }]);
    // Kept as the store wrote them: the export writes `https:` (SRS F8).
    expect(record?.images.map((image) => [image.id, image.src, image.position])).toEqual([
      ['501', '//cdn.shopify.com/s/files/1/p1.jpg?v=1', 1],
      ['502', '//cdn.shopify.com/s/files/1/p2.jpg?v=1', 2],
    ]);
  });

  it('[F5] wrong types are left out and counted; no id or handle means no product', () => {
    const raw = rawJs();
    const [first] = raw.variants as Record<string, unknown>[];
    if (first === undefined) throw new Error('fixture');
    first.price = '64.80';
    first.weight = -3;
    first.barcode = 12;
    const { product, warnings } = readProductJs(raw, 'two-decimals');
    expect(product?.record.variants[0]).not.toHaveProperty('price');
    expect(product?.record.variants[0]).not.toHaveProperty('grams');
    expect(product?.record.variants[0]).not.toHaveProperty('barcode');
    expect(warnings).toEqual({ 'price-not-decimal': 1, 'grams-out-of-range': 1, 'wrong-type': 1 });
    expect(readProductJs({ ...rawJs(), handle: '' }, 'two-decimals')).toEqual({
      product: null,
      warnings: { 'product-without-id': 1 },
    });
  });

  it('[F5] 250 variants may have been cut, as in `products.json`', () => {
    const raw = rawJs();
    raw.variants = Array.from({ length: 250 }, (_, n) => ({ id: 10_000 + n, price: 100 }));
    expect(readProductJs(raw, 'two-decimals').product?.variantsMayBeCut).toBe(true);
  });
});
