// The Shopify import CSV (SRS F8 format 1; docs/DESIGN.md §8.1, §8.3, §8.5, §13.4): columns and
// spellings from the lock file, rows, parts, the import check, and what its report adds. Every file
// is read back with the upload tool's own parser. Products are made up.
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { ProductRecord } from '../../src/core/catalog/record';
import { csvRow, SHOPIFY_CSV } from '../../src/core/export/csv-writer';
import {
  importErrors,
  importProblems,
  newImportCheck,
  problemLines,
  remarkLines,
  type ImportCheck,
} from '../../src/core/export/import-check';
import { sourceAddresses, sourceHosts } from '../../src/core/export/links';
import { partNames } from '../../src/core/export/names';
import { importNotes, type ExportSource, type ImportSettings } from '../../src/core/export/notes';
import { exportReport } from '../../src/core/export/report';
import { imageAddress } from '../../src/core/export/image-address';
import { shopifyRows, type ShopifyFormat } from '../../src/core/export/shopify';
import { SHOPIFY_COLUMNS } from '../../src/core/export/shopify-columns';
import lock from '../../src/core/export/shopify-columns.lock.json';
import { ShopifyParts, type FinishedPart } from '../../src/core/export/shopify-parts';
import { checkPart } from '../../src/core/export/validate-part';
import { SHOPIFY_PART_BYTES } from '../../src/shared/limits';
import { STRINGS } from '../../src/shared/strings';
import { COLUMN_BY_HEADER } from '../../vendor/upload-tool-core/headers/columns';
import { parseBarcodes } from '../../vendor/upload-tool-core/normalize/values';
import { validateFile } from '../../vendor/upload-tool-core/pipeline/validate';

const ORIGIN = 'https://shop.example';
const AT = Date.UTC(2026, 11, 22, 9, 30);
const facts = { source: 'products.json' as const, fetchedAt: AT };
const format: ShopifyFormat = { headers: 'legacy', status: 'draft', origin: ORIGIN };

const cdn = (name: string): string => `https://cdn.shopify.com/s/files/1/0001/files/${name}`;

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
  images: [
    { id: '11', src: `//cdn.shopify.com/s/files/1/0001/files/a.jpg`, variantIds: [] },
    { id: '12', src: cdn('b.jpg'), alt: 'Back', variantIds: ['102'] },
    { id: '13', src: cdn('c.jpg'), variantIds: [] },
  ],
  variants: [
    {
      id: '101',
      options: ['M', 'Red'],
      sku: 'LS-M',
      barcode: '4006381333931',
      price: '64.80',
      compareAtPrice: '80.00',
      grams: 250,
      taxable: true,
      requiresShipping: true,
      imageId: '11',
      imageAlt: 'Front',
    },
    { id: '102', options: ['L', 'Red'], sku: 'LS-L', price: '70.00', taxable: false },
  ],
};
const mug: ProductRecord = {
  id: '2',
  handle: 'mug',
  title: 'Mug',
  tags: [],
  options: [],
  images: [],
  variants: [{ id: '201', options: [], price: '5.00' }],
};

/** A whole export: its parts as text, and its check. */
function exported(
  products: readonly ProductRecord[],
  over: Partial<ShopifyFormat> = {},
  limit = SHOPIFY_PART_BYTES,
) {
  const parts = new ShopifyParts({ ...format, ...over }, 'shop-example.myshopify.com', limit);
  const finished: FinishedPart[] = products.flatMap((product) => parts.add(product, facts));
  const last = parts.end();
  if (last !== null) finished.push(last);
  for (const part of finished) checkPart(parts.check, part);
  return { finished, check: parts.check, counts: parts.counts };
}

const textOf = (part: FinishedPart | undefined): string => new TextDecoder().decode(part?.bytes);
const rowsOf = (part: FinishedPart | undefined): Record<string, string>[] =>
  parse(textOf(part), { columns: true }) as Record<string, string>[];
/** Encoded bytes, for limits that cut a part exactly where a test wants it. */
const header = csvRow(
  SHOPIFY_COLUMNS.legacy.map((column) => column.header),
  SHOPIFY_CSV,
).length;
const size = (product: ProductRecord): number =>
  new TextEncoder().encode(
    shopifyRows(product, format)
      .map((row) => csvRow(row, SHOPIFY_CSV))
      .join(''),
  ).length;
/** Only the cells that say something. */
const filled = (row: Record<string, string> | undefined): Record<string, string> =>
  Object.fromEntries(Object.entries(row ?? {}).filter(([, value]) => value !== ''));

describe('columns and spellings (DESIGN §8.3)', () => {
  it('[F8] the older header row is the real export’s, byte for byte, without the columns we leave out', () => {
    const { finished } = exported([mug]);
    const [header = ''] = textOf(finished[0]).split('\n');
    const sample = lock.sample.header.split(',');
    const kept = sample.filter((name) => !lock.sample.leftOut.columns.includes(name));
    expect(header).toBe(kept.join(','));
    expect(kept).toHaveLength(sample.length - lock.sample.leftOut.columns.length);
  });

  it('[F8] [D11] the current names are the upload tool’s, for the same columns, one barcode column', () => {
    const current = SHOPIFY_COLUMNS.current;
    for (const { header } of current) expect(COLUMN_BY_HEADER.get(header)?.header).toBe(header);
    expect(current.map(({ key }) => key).sort()).toEqual(
      SHOPIFY_COLUMNS.legacy.map(({ key }) => key).sort(),
    );
    for (const columns of Object.values(SHOPIFY_COLUMNS)) {
      expect(columns.filter(({ header }) => /barcode/i.test(header))).toHaveLength(1);
    }
  });
});

describe('rows (SRS F8 "Row order")', () => {
  it('[F8] variant n and picture n share row n, as Shopify’s admin writes them', () => {
    const rows = rowsOf(exported([shirt]).finished[0]);
    // Two variants and three pictures.
    expect(rows).toHaveLength(3);
    expect(filled(rows[0])).toEqual({
      Handle: 'lawn-shirt',
      Title: 'Lawn shirt, "Summer"',
      'Body (HTML)': '<p>Soft,\n"light" lawn.</p>',
      Vendor: 'Aansa',
      Type: 'Shirts',
      Tags: 'new, lawn',
      // Blank would publish the product, and an absent status would make it active.
      Published: 'false',
      Status: 'draft',
      'Option1 Name': 'Size',
      'Option1 Value': 'M',
      'Option2 Name': 'Colour',
      'Option2 Value': 'Red',
      'Variant SKU': 'LS-M',
      'Variant Barcodes': '4006381333931',
      'Variant Grams': '250',
      'Variant Weight Unit': 'g',
      'Variant Inventory Policy': 'deny',
      'Variant Fulfillment Service': 'manual',
      'Variant Price': '64.80',
      'Variant Compare At Price': '80.00',
      'Variant Requires Shipping': 'true',
      'Variant Taxable': 'true',
      'Image Src': cdn('a.jpg'),
      'Image Position': '1',
      'Image Alt Text': 'Front',
      'Variant Image': cdn('a.jpg'),
    });
    // What isn't known stays blank: this variant's weight, shipping and barcode.
    expect(filled(rows[1])).toEqual({
      Handle: 'lawn-shirt',
      'Option1 Value': 'L',
      'Option2 Value': 'Red',
      'Variant SKU': 'LS-L',
      'Variant Inventory Policy': 'deny',
      'Variant Fulfillment Service': 'manual',
      'Variant Price': '70.00',
      'Variant Taxable': 'false',
      'Variant Image': cdn('b.jpg'),
      'Image Src': cdn('b.jpg'),
      'Image Position': '2',
      'Image Alt Text': 'Back',
    });
    // No variant is left for the third picture: only the picture's own cells.
    expect(filled(rows[2])).toEqual({
      Handle: 'lawn-shirt',
      'Image Src': cdn('c.jpg'),
      'Image Position': '3',
    });
  });

  it('[F8] a product without options is "Title" / "Default Title"; Active is written when chosen', () => {
    const [row] = rowsOf(exported([mug], { status: 'active', headers: 'current' }).finished[0]);
    expect(filled(row)).toMatchObject({
      'URL handle': 'mug',
      'Option1 name': 'Title',
      'Option1 value': 'Default Title',
      Status: 'active',
      'Published on online store': 'false',
    });
  });

  it('[F8] a product without variants or pictures has its row; more variants than pictures too', () => {
    const rows = rowsOf(
      exported([
        { ...mug, variants: [] },
        { ...shirt, images: shirt.images.slice(0, 1) },
      ]).finished[0],
    );
    expect(rows.map((row) => [row['Handle'], row['Variant Price'], row['Image Position']])).toEqual(
      [
        ['mug', '', ''],
        ['lawn-shirt', '64.80', '1'],
        ['lawn-shirt', '70.00', ''],
      ],
    );
  });

  it('[F8] a barcode or SKU is written as it is: no apostrophe, and the list’s own signs escaped', () => {
    const odd = 'upc:12;3\\4';
    const { finished } = exported([
      {
        ...mug,
        variants: [{ id: '1', options: [], sku: '00131', barcode: '850033318005', price: '1.00' }],
      },
      { ...mug, handle: 'odd', variants: [{ id: '2', options: [], barcode: odd, price: '1.00' }] },
    ]);
    expect(rowsOf(finished[0])[0]).toMatchObject({
      'Variant SKU': '00131',
      'Variant Barcodes': '850033318005',
    });
    // The column takes several barcodes; the upload tool still reads this one as one.
    const read = validateFile(finished[0]?.bytes ?? new Uint8Array());
    const barcodes = read.products[1]?.variants[0]?.fields.barcodes;
    const parsed = parseBarcodes(barcodes?.state === 'value' ? barcodes.value : '');
    expect(parsed.ok ? parsed.value.map((barcode) => barcode.value) : parsed).toEqual([odd]);
  });

  it('[F8] [D79] what public data never gives keeps its column, always blank, and the dialog says so', () => {
    const [first] = shirt.variants;
    const known: ProductRecord = {
      ...shirt,
      options: [...shirt.options, { name: 'Fit', values: ['Slim'] }],
      variants: [{ ...first!, options: ['M', 'Red', 'Slim'], inventoryManagement: 'shopify' }],
    };
    const rows = rowsOf(exported([known]).finished[0]);
    const blank = SHOPIFY_COLUMNS.legacy
      .map((column) => column.header)
      .filter((name) => rows.every((row) => row[name] === ''));
    expect(blank).toEqual([
      'Product Category',
      'Variant Inventory Tracker',
      'Gift Card',
      'SEO Title',
      'SEO Description',
      'Variant Tax Code',
      'Cost per item',
    ]);
    // An import that overwrites a product empties these, so the warning has to name them (R300).
    for (const name of ['cost', 'SEO', 'category', 'tax code', 'stock tracking', 'barcode']) {
      expect(STRINGS.export.shopify.handles).toContain(name);
    }
  });

  it('[F8] an option the store itself calls "Title" keeps its values', () => {
    const wax: ProductRecord = {
      ...mug,
      options: [{ name: 'Title', values: ['Ski wax', 'Special ski wax'] }],
      variants: ['Ski wax', 'Special ski wax'].map((option, i) => ({
        id: String(i),
        options: [option],
        price: '24.95',
      })),
    };
    const { finished, check } = exported([wax]);
    expect(rowsOf(finished[0]).map((row) => [row['Option1 Name'], row['Option1 Value']])).toEqual([
      ['Title', 'Ski wax'],
      ['', 'Special ski wax'],
    ]);
    expect(check.errors.found).toEqual([]);
  });

  it('[F8] picture addresses get a scheme or their store, and are otherwise untouched', () => {
    expect(imageAddress('//cdn.shopify.com/a.jpg', ORIGIN)).toBe('https://cdn.shopify.com/a.jpg');
    expect(imageAddress('/cdn/shop/a b.jpg', ORIGIN)).toBe('https://shop.example/cdn/shop/a b.jpg');
    expect(imageAddress('https://x.test/É.jpg?v=1', ORIGIN)).toBe('https://x.test/É.jpg?v=1');
  });

  it('[F8] [D47] formula-like text is written as it is, and named', () => {
    const odd = {
      ...mug,
      title: '=1+1',
      variants: [{ id: '1', options: [], sku: '-5', price: '1' }],
    };
    const { finished, check } = exported([odd]);
    expect(rowsOf(finished[0])[0]).toMatchObject({ Title: '=1+1', 'Variant SKU': '-5' });
    expect(check.formulaLike.names).toEqual(['mug: Title', 'mug: Variant SKU']);
  });
});

describe.each(['legacy', 'current'] as const)(
  'reading it back, %s names (DESIGN §13.4)',
  (headers) => {
    it('[F8] [D11] the upload tool reads the same products and finds no errors', () => {
      const { finished, check } = exported([shirt, mug], { headers });
      expect(check.errors.found).toEqual([]);
      const [part] = finished;
      const read = validateFile(part?.bytes ?? new Uint8Array());
      expect(read.products.map((product) => product.handle)).toEqual(['lawn-shirt', 'mug']);
      const [first] = read.products;
      expect(first?.fields.title.value).toBe(shirt.title);
      expect(first?.options.map((option) => option.name)).toEqual(['Size', 'Colour']);
      expect(
        first?.variants.map((variant) => [
          variant.options.map((option) => option.value).join('/'),
          variant.fields.price.value,
          variant.fields.sku.value,
        ]),
      ).toEqual([
        ['M/Red', '64.80', 'LS-M'],
        ['L/Red', '70.00', 'LS-L'],
      ]);
      // It lists the variants' own pictures again, after the product's.
      expect([...new Set(first?.images.map((image) => image.url))]).toEqual(
        ['a.jpg', 'b.jpg', 'c.jpg'].map(cdn),
      );
    });
  },
);

describe('parts (SRS F8 "15 MB per file"; DESIGN §8.1 step 4)', () => {
  // Two bytes each in UTF-8: counting characters would let a part grow past the limit.
  const many = Array.from({ length: 7 }, (_, i) => ({
    ...shirt,
    id: String(i),
    handle: `shirt-${i}`,
    bodyHtml: 'é'.repeat(500),
  }));

  it('[F8] cut between products, below the limit in encoded bytes, each with its own header', () => {
    const limit = header + size(many[0] ?? shirt) * 3 + 1;
    const { finished, check, counts } = exported(many, {}, limit);
    expect(check.parts.map((part) => part.products)).toEqual([3, 3, 1]);
    const handles = finished.map((part) => {
      expect(part.bytes.length).toBeLessThan(limit);
      return [...new Set(rowsOf(part).map((row) => row['Handle']))];
    });
    expect(handles.flat()).toEqual(many.map((product) => product.handle));
    expect(counts.products).toBe(7);
    // One byte less and three no longer fit.
    expect(exported(many, {}, limit - 1).check.parts.map((part) => part.products)).toEqual([
      2, 2, 2, 1,
    ]);
  });

  it('[F8] a product too large for any part gets one to itself, and is a problem to agree to', () => {
    const big = { ...mug, handle: 'big', bodyHtml: 'x'.repeat(5_000) };
    const { check } = exported([mug, big, { ...mug, handle: 'cup' }], {}, 2_000);
    expect(check.parts.map(({ products, tooLarge }) => [products, tooLarge])).toEqual([
      [1, null],
      [1, 'big'],
      [1, null],
    ]);
    expect(importProblems(check)).toBe(1);
    expect(problemLines(check)).toEqual([STRINGS.export.check.tooLarge(2, 'big')]);
  });

  it('[F8] names carry _partN only when there are several', () => {
    expect(partNames('a_all_PKR_x.csv', 1)).toEqual(['a_all_PKR_x.csv']);
    expect(partNames('a.b_all.csv', 2)).toEqual(['a.b_all_part1.csv', 'a.b_all_part2.csv']);
  });
});

describe('the import check (DESIGN §8.5)', () => {
  it('[D11] finds what Shopify would refuse, and says where', () => {
    const { check } = exported([
      { ...mug, variants: [{ id: '1', options: [], price: 'free' }] },
      shirt,
    ]);
    expect(check.errors.count).toBe(1);
    expect(problemLines(check)[0]).toMatch(/^line 2, mug: .*free/);
  });

  it('[D11] one handle on two products is found across parts, whatever its capitals', () => {
    const { check } = exported([mug, shirt, { ...mug, handle: 'MUG', title: 'Other' }], {}, 1_200);
    expect(check.parts.length).toBeGreaterThan(1);
    expect(check.duplicateHandles.names).toEqual(['MUG']);
    expect(problemLines(check)).toContain(STRINGS.export.check.duplicate('MUG'));
  });

  it('[D11] a part the validator fails on is not checked, never passed', () => {
    const check: ImportCheck = newImportCheck();
    check.parts.push({ products: 1, bytes: 10, tooLarge: null, checked: false });
    checkPart(check, { number: 1, bytes: new Uint8Array() }, () => {
      throw new Error('broken');
    });
    expect(importProblems(check)).toBe(1);
    expect(problemLines(check)).toEqual([STRINGS.export.check.unchecked(1)]);
    // Too large as well: two things to know, so two problems.
    check.parts[0] = { products: 1, bytes: 10, tooLarge: 'big', checked: false };
    expect(problemLines(check)).toHaveLength(importProblems(check));
    expect(importProblems(check)).toBe(2);
  });

  it('[F8] names more than three options and pictures over 5000 pixels', () => {
    const { check } = exported([
      {
        ...mug,
        options: ['a', 'b', 'c', 'd'].map((name) => ({ name, values: ['1'] })),
        images: [
          { src: cdn('big.jpg'), width: 5001, height: 20, variantIds: [] },
          { src: cdn('ok.jpg'), width: 5000, height: 5000, variantIds: [] },
        ],
        variants: [{ id: '1', options: ['1', '1', '1', '1'], price: '1.00' }],
      },
    ]);
    expect(check.moreOptions.names).toEqual(['mug']);
    expect(check.largeImages.names).toEqual([`mug: 5001 × 20 ${cdn('big.jpg')}`]);
    // Both would go missing in the import: agreed to before anything is saved.
    expect(importErrors(check)).toBe(0);
    expect(importProblems(check)).toBe(2);
    expect(problemLines(check)).toEqual([
      STRINGS.export.check.moreOptions('mug'),
      STRINGS.export.check.largeImage(`mug: 5001 × 20 ${cdn('big.jpg')}`),
    ]);
  });

  it('[F8] [D11] the validator’s warnings hold nothing back, and each is kept to be shown', () => {
    const { check } = exported([{ ...mug, tags: ['été'] }]);
    expect(check.warnings.count).toBe(1);
    expect(importProblems(check)).toBe(0);
    expect(problemLines(check)).toEqual([]);
    expect(remarkLines(check)).toEqual([expect.stringMatching(/^line 2, mug: .*"été"/)]);
  });
});

describe('what stays with the source store (SRS F8 "Links back to the source store")', () => {
  it('[F8] finds links and pictures on its addresses however they are written, each once', () => {
    const hosts = sourceHosts('https://www.shop.example', 'shop-example.myshopify.com');
    const html = `
      <a href="https://shop.example/pages/size?a=1&amp;b=2">x</a> <a href='/products/mug'>y</a>
      <a href=https://shop-example.myshopify.com/cart>z</a> <a href="/products/mug">again</a>
      <a href="https://instagram.com/x">no</a> <a href="#top">no</a> <a href="mailto:a@b.c">no</a>
      <img src="//cdn.shopify.com/s/files/1/a.jpg" srcset="/cdn/shop/s.jpg 1x, /cdn/shop/l.jpg 2x">
      <img src="https://other.example/a.png">`;
    expect(sourceAddresses(html, 'https://www.shop.example', hosts)).toEqual({
      links: [
        'https://shop.example/pages/size?a=1&b=2',
        '/products/mug',
        'https://shop-example.myshopify.com/cart',
      ],
      images: ['//cdn.shopify.com/s/files/1/a.jpg', '/cdn/shop/s.jpg', '/cdn/shop/l.jpg'],
    });
  });
});

const source: ExportSource = {
  id: 's1',
  storeKey: 'shop.example',
  origin: ORIGIN,
  market: '/',
  currency: 'PKR',
  currencyConfirmed: true,
  source: ['products.json'],
  status: 'complete',
  extensionVersion: '0.0.1',
  startedAt: AT - 60_000,
  finishedAt: AT,
  report: {
    reported: 2,
    received: 2,
    pagesRead: 1,
    failedPages: [],
    duplicates: 0,
    variantsMayBeCut: [],
    warnings: {},
    stop: 'last-page',
    emptyButReported: false,
  },
};
const settings: ImportSettings = {
  csvHeaders: 'legacy',
  csvStatus: 'draft',
  collectionColumn: 'none',
  targetCurrency: '',
};

describe('what the dialog warns of, and the report repeats (SRS F8, F6)', () => {
  const S = STRINGS.export.shopify;

  it('[F8] [F6] currency, drafts or active, matching handles, pictures, collections, language', () => {
    const plain = importNotes(source, settings);
    for (const line of [S.unchanged, S.drafts, S.handles, S.images, S.collections]) {
      expect(plain).toContain(line);
    }
    const target = (code: string, over: Partial<ExportSource> = {}): string[] =>
      importNotes({ ...source, ...over }, { ...settings, targetCurrency: code });
    expect(target('PKR')).toContain(S.sameCurrency('PKR'));
    expect(target('USD')).toContain(S.otherCurrency('USD', 'PKR'));
    expect(target('USD', { currencyConfirmed: false })).toContain(S.unknownCurrency('USD'));
    const active = importNotes({ ...source, market: '/fr/' }, { ...settings, csvStatus: 'active' });
    expect(active).toContain(S.active);
    expect(active).not.toContain(S.drafts);
    expect(active).toContain(S.translated('/fr/'));
  });

  it('[F8] [D11] the report lists the files, the check with its rules’ commit, and what stays behind', () => {
    // Store text can't write lines of its own into the report (DESIGN §8.6).
    const linked = {
      ...mug,
      bodyHtml: '<a href="/pages/care">Care\n</a><a href="/x\nErrors: 0">x</a>',
    };
    const twice = { ...mug, title: 'Other' };
    const { check, counts } = exported([shirt, linked, twice], {}, header + size(shirt) + 1);
    const report = (over: object = {}): string =>
      exportReport(
        {
          files: check.parts.map((_, i) => `x_part${i + 1}.csv`),
          format: 'shopify-csv',
          separator: 'comma',
          importSettings: settings,
          scope: 'all',
          planned: 3,
          counts,
          source,
          myshopifyDomain: null,
          exportedAt: AT,
          extensionVersion: '0.0.2',
          ...over,
        },
        300,
      );
    const text = report();
    expect(text).toContain('Format: Shopify import CSV, older column names, status draft\n');
    expect(text).toContain('File: x_part1.csv\nFile: x_part2.csv\n');
    expect(text).toContain(`Part 1: ${check.parts[0]?.products} product`);
    expect(text).toMatch(/Checked with the rules of shopify-upload-tool, commit [0-9a-f]{7}\./);
    expect(text).toContain('  - Two products have the handle mug');
    expect(text).toContain('You chose “Save anyway”.');
    expect(text).toContain('Links in descriptions to the source store: 2\n  - mug: /pages/care\n');
    expect(text).not.toContain('\nErrors: 0');
    for (const line of importNotes(source, settings)) expect(text).toContain(`\n${line}\n`);
    expect(text).not.toContain('Export incomplete');
    // Cancelled after the first part (§8.1): said before anything else.
    expect(report({ files: ['x_part1.csv'], unfinishedOf: 2 }).split('\n')[3]).toBe(
      'Export incomplete — part 1 of 2 written. Don’t import these files.',
    );
  });
});
