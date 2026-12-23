// The re-import check's own comparison (docs/qa/m2-acceptance.md; SRS F8 acceptance, R248): what
// Store Scan writes, beside a made-up copy of what Shopify's admin would export after importing it.
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { compareImport } from '../../scripts/import-compare.ts';
import type { ProductRecord } from '../../src/core/catalog/record';
import { csvRow, SHOPIFY_CSV } from '../../src/core/export/csv-writer';
import { ShopifyParts } from '../../src/core/export/shopify-parts';

const picture = (name: string) => `https://cdn.shopify.com/s/files/1/0001/files/${name}.jpg`;

const shirt: ProductRecord = {
  id: '1',
  handle: 'lawn-shirt',
  title: 'Lawn shirt, "Summer"',
  bodyHtml: '<p>Soft,\n"light" lawn.</p>',
  vendor: 'Aansa',
  productType: 'Shirts',
  tags: ['new', 'lawn'],
  options: [
    { name: 'Size', values: ['M', 'L'] },
    { name: 'Colour', values: ['Red'] },
  ],
  images: ['a', 'b', 'c'].map((name, n) => ({
    id: `1${n}`,
    src: picture(name),
    alt: `Picture ${name}`,
    variantIds: [],
  })),
  variants: [
    { id: '101', options: ['M', 'Red'], sku: '00123', price: '64.80', grams: 250, imageId: '11' },
    { id: '102', options: ['L', 'Red'], sku: 'LS-L', price: '70.00', compareAtPrice: '80.00' },
  ],
};
const mug: ProductRecord = {
  id: '2',
  handle: 'mug',
  title: 'Mug',
  tags: [],
  options: [],
  images: [],
  variants: [{ id: '201', options: [], price: '5.00', barcode: '4006381333931' }],
};

function written(headers: 'legacy' | 'current' = 'legacy'): string {
  const parts = new ShopifyParts(
    { headers, status: 'draft', origin: 'https://shop.example' },
    null,
  );
  for (const product of [shirt, mug]) {
    parts.add(product, { source: 'products.json', fetchedAt: 0 });
  }
  return new TextDecoder().decode(parts.end()?.bytes);
}

type Row = Record<string, string>;

/** The same products as the admin writes them: its own spellings, addresses and other products. */
function exported(change: (rows: Row[]) => Row[] | void = () => undefined): string {
  const rows = (parse(written(), { columns: true }) as Row[]).map((row) => ({
    ...row,
    Tags: (row['Tags'] ?? '').split(', ').sort().join(', '),
    'Variant SKU': (row['Variant SKU'] ?? '').replace(/^(?=\d+$)/, "'"),
    'Variant Barcodes': (row['Variant Barcodes'] ?? '').replace(/^(?=\d+$)/, "'"),
    'Variant Price': (row['Variant Price'] ?? '').replace(/0$/, ''),
    'Image Src': (row['Image Src'] ?? '').replace('/0001/', '/0999/'),
    'Variant Image': (row['Variant Image'] ?? '').replace('/0001/', '/0999/'),
    'SEO Title': 'Filled by Shopify',
  }));
  const blank = Object.fromEntries(Object.keys(rows[0] ?? {}).map((name) => [name, '']));
  const all = [
    { ...blank, Handle: 'was-there', Title: 'Was there', 'Variant Price': '1.00' },
    ...rows,
  ];
  const result = change(all) ?? all;
  return [Object.keys(blank), ...result.map((row) => Object.values(row))]
    .map((cells) => csvRow(cells, SHOPIFY_CSV))
    .join('');
}

const at = (rows: Row[], handle: string, n = 0): Row =>
  rows.filter((row) => row['Handle'] === handle)[n] ?? {};

describe('comparing a re-import (SRS F8 acceptance)', () => {
  it('[F8] the admin’s own spellings, picture addresses and other products are no difference', () => {
    expect(compareImport(written(), exported())).toEqual({ products: 2, required: [], other: [] });
  });

  it.each<[string, (rows: Row[]) => Row[] | void, string]>([
    ['a missing product', (rows) => rows.filter((row) => row['Handle'] !== 'mug'), 'mug: not in'],
    ['a title', (rows) => void (at(rows, 'mug')['Title'] = 'Cup'), 'mug: Title was "Mug"'],
    ['an option', (rows) => void (at(rows, 'lawn-shirt')['Option1 Name'] = 'S'), 'Option1 Name'],
    [
      'a price',
      (rows) => void (at(rows, 'mug')['Variant Price'] = '5.01'),
      'Variant Price was "5.00"',
    ],
    [
      'a compare-at price',
      (rows) => void (at(rows, 'lawn-shirt', 1)['Variant Compare At Price'] = ''),
      'lawn-shirt, L / Red: Variant Compare At Price',
    ],
    [
      'a variant',
      (rows) => void (at(rows, 'lawn-shirt', 1)['Option1 Value'] = 'XL'),
      'lawn-shirt, L / Red: this variant isn’t in Shopify’s export',
    ],
    [
      'a lost picture',
      (rows) => void (at(rows, 'lawn-shirt', 2)['Image Src'] = ''),
      'lawn-shirt: 3 pictures in the file, 2 in Shopify',
    ],
    [
      'a variant’s picture',
      (rows) => void (at(rows, 'lawn-shirt')['Variant Image'] = ''),
      'lawn-shirt, M / Red: Its picture was "picture 2", Shopify has "none"',
    ],
  ])('[F8] finds %s that must be the same', (_, change, line) => {
    const { required } = compareImport(written(), exported(change));
    expect(required.join('\n')).toContain(line);
  });

  it('[F8] other differences are listed apart; the newer column names are refused', () => {
    const { required, other } = compareImport(
      written(),
      exported((rows) => void (at(rows, 'lawn-shirt')['Variant Grams'] = '0')),
    );
    expect(required).toEqual([]);
    expect(other).toEqual(['lawn-shirt, M / Red: Variant Grams was "250", Shopify has "0"']);
    expect(() => compareImport(written('current'), exported())).toThrow('older column names');
  });
});
