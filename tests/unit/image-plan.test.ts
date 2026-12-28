// Planning, listing and reporting a job of product images (SRS F9, P2; docs/DESIGN.md §9.1, §9.2;
// D49), and what its saved cursor and scope must look like to be taken back.
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { ImageRecord, ProductRecord } from '../../src/core/catalog/record';
import type { ExportSource } from '../../src/core/export/notes';
import {
  firstImageCursor,
  readImageCursor,
  readImageScope,
  type ImageItem,
} from '../../src/core/images/job';
import { convertRules } from '../../src/core/images/convert';
import { fileOf, manifestCsv, reasonText } from '../../src/core/images/manifest';
import type { NamingRules } from '../../src/core/images/naming';
import {
  asSingleFiles,
  estimateImages,
  examplePath,
  ImageCounter,
  ImagePlanner,
  sumOf,
} from '../../src/core/images/plan';
import { countItem, imageReport, noTotals } from '../../src/core/images/report';
import { clampSettings } from '../../src/core/settings/schema';

const ORIGIN = 'https://shop.example';
const CDN = 'https://cdn.shopify.com/s/files/1/';
const RULES: NamingRules = { folders: 'perProduct', names: 'original', template: '{position}' };

const image = (src: string, some: Partial<ImageRecord> = {}): ImageRecord => ({
  src,
  variantIds: [],
  ...some,
});

const product = (id: string, images: ImageRecord[], some: Partial<ProductRecord> = {}) =>
  ({
    id,
    handle: `product-${id}`,
    title: `Product ${id}`,
    tags: [],
    options: [],
    variants: [],
    images,
    ...some,
  }) satisfies ProductRecord;

const shirt = product(
  '1',
  [
    image('//cdn.shopify.com/s/files/1/red.jpg?v=1', { id: 'i1', position: 1 }),
    image(`${CDN}blue.jpg`, { id: 'i2', position: 2, alt: 'Blue, from the front' }),
  ],
  {
    options: [
      { name: 'Color', values: ['Red', 'Blue'] },
      { name: 'Size', values: ['S', 'M'] },
    ],
    variants: [
      { id: 'v1', options: ['Red', 'S'], imageId: 'i1', imageAlt: 'Red shirt' },
      { id: 'v2', options: ['Red', 'M'], imageId: 'i1', imageAlt: 'Red shirt' },
      { id: 'v3', options: ['Blue', 'S'], imageId: 'i2' },
    ],
  },
);

describe('planning the images (F9, DESIGN §9.1 step 1)', () => {
  it('[F9] one item for each address, with where it goes, its variants and its alt text', () => {
    const { created, added } = new ImagePlanner(ORIGIN, RULES, 1).add([shirt]);
    expect(added).toEqual([]);
    expect(created).toEqual([
      {
        seq: 1,
        url: `${CDN}red.jpg?v=1`,
        places: [
          {
            productId: '1',
            handle: 'product-1',
            title: 'Product 1',
            position: 1,
            variants: 'Red / S; Red / M',
            alt: 'Red shirt',
            path: 'product-1/red',
          },
        ],
      },
      {
        seq: 2,
        url: `${CDN}blue.jpg`,
        places: [
          expect.objectContaining({ variants: 'Blue / S', alt: 'Blue, from the front' }) as object,
        ],
      },
    ]);
  });

  it('[F9] an address several products use is one item, also when they are planned apart', () => {
    const planner = new ImagePlanner(ORIGIN, RULES, 1);
    const shared = image(`${CDN}size-chart.png`, { position: 1 });
    const first = planner.add([product('1', [shared]), product('2', [shared])]);
    expect(first.created).toHaveLength(1);
    expect(first.created[0]?.places.map(({ path }) => path)).toEqual([
      'product-1/size-chart',
      'product-2/size-chart',
    ]);
    const second = planner.add([product('3', [shared, image(`${CDN}new.png`)])]);
    expect(second.added).toEqual([
      { seq: 1, places: [expect.objectContaining({ path: 'product-3/size-chart' }) as object] },
    ]);
    expect(second.created.map(({ seq }) => seq)).toEqual([2]);
  });

  it('[F11] an image on another site, or without a usable address, is skipped with the reason', () => {
    const { created } = new ImagePlanner(ORIGIN, RULES, 1).add([
      product('1', [
        image('https://img.example/a.jpg'),
        image('data:image/png;base64,AAAA'),
        image('/cdn/shop/files/own.png'),
      ]),
    ]);
    expect(created.map(({ skip }) => skip)).toEqual(['other-site', 'bad-address', undefined]);
    expect(created[2]?.url).toBe(`${ORIGIN}/cdn/shop/files/own.png`);
  });

  it('[F9] [F11] names from a template: the position keeps its zeros, a variant’s shared options', () => {
    const rules: NamingRules = { ...RULES, names: 'template', template: '{position}_{variant}' };
    const [red, blue] = new ImagePlanner(ORIGIN, rules, 1).add([shirt]).created;
    expect(red?.places[0]?.path).toBe('product-1/01_Red');
    expect(blue?.places[0]?.path).toBe('product-1/02_Blue S');
    const many = product(
      '9',
      Array.from({ length: 120 }, (_, i) => image(`${CDN}${i}.jpg`, { position: i + 1 })),
    );
    const { created } = new ImagePlanner(ORIGIN, { ...rules, template: '{position}' }, 1).add([
      many,
    ]);
    expect(created[0]?.places[0]?.path).toBe('product-9/001');
    expect(created[119]?.places[0]?.path).toBe('product-9/120');
  });

  it('[F9] a product without variants shows no "Default Title"; the dialog shows a first path', () => {
    const plain = product('1', [image(`${CDN}a.jpg`, { id: 'i' })], {
      variants: [{ id: 'v', options: ['Default Title'], imageId: 'i' }],
    });
    const [item] = new ImagePlanner(ORIGIN, RULES, 1).add([plain]).created;
    expect(item?.places[0]).toMatchObject({ variants: '' });
    expect(examplePath(plain, ORIGIN, RULES)).toBe('product-1/a');
    expect(examplePath(product('2', []), ORIGIN, RULES)).toBeNull();
  });

  it('[F9] the dialog counts what the job will ask for, by the same rules', () => {
    const products = [
      shirt,
      product('2', [image(`${CDN}red.jpg?v=1`), image('https://img.example/a.jpg')]),
      product('3', []),
      product('4', [image('ftp://a/b'), image(`${CDN}big.jpg`, { width: 1_000, height: 2_000 })]),
    ];
    const counter = new ImageCounter(ORIGIN);
    for (const one of products) counter.add(one);
    expect(counter.count).toEqual({
      products: 4,
      without: 1,
      own: { images: 3, repeats: 1, pixels: 2_000_000, unsized: 2 },
      others: { images: 1, repeats: 0, pixels: 0, unsized: 1 },
      sites: ['https://img.example'],
      badAddress: 1,
    });
    for (const others of [false, true]) {
      const planned = new ImagePlanner(ORIGIN, RULES, 1, others).add(products).created;
      expect(planned.filter(({ skip }) => skip === undefined)).toHaveLength(
        sumOf(counter.count, others).images,
      );
    }
    expect(sumOf(counter.count, true)).toEqual({
      images: 4,
      repeats: 1,
      pixels: 2_000_000,
      unsized: 3,
    });
  });

  it('[F11] one image used once is saved as it is; more go in a ZIP, unless single files are wanted', () => {
    expect(asSingleFiles('zip', { images: 1, repeats: 0 })).toBe(true);
    expect(asSingleFiles('zip', { images: 1, repeats: 1 })).toBe(false);
    expect(asSingleFiles('zip', { images: 2, repeats: 0 })).toBe(false);
    expect(asSingleFiles('individual', { images: 2, repeats: 0 })).toBe(true);
  });

  it('[F9] the size and time are rough: from the pixels, or half a megabyte each', () => {
    expect(estimateImages({ images: 10, pixels: 0, unsized: 10 }, undefined)).toEqual({
      bytes: 5_000_000,
      ms: 1_500,
    });
    // The images whose size is known stand for the others too; a slow line takes longer.
    expect(estimateImages({ images: 4, pixels: 8_000_000, unsized: 2 }, 8)).toEqual({
      bytes: 4_000_000,
      ms: 4_000,
    });
    expect(estimateImages({ images: 0, pixels: 0, unsized: 0 }, 10).bytes).toBe(0);
  });
});

const place = (path: string, some: object = {}) => ({
  productId: '1',
  handle: path.split('/')[0] ?? '',
  title: 'Shirt',
  position: 1,
  variants: '',
  alt: '',
  path,
  ...some,
});

const saved = (seq: number, some: Partial<ImageItem> = {}): ImageItem => ({
  seq,
  url: `${CDN}${seq}.jpg`,
  places: [place(`a/${seq}`)],
  status: 'saved',
  part: 1,
  type: 'webp',
  bytes: 1_000,
  sha256: 'ab',
  ...some,
});

const rowsOf = (csv: string): Record<string, string>[] =>
  parse(csv, { bom: true, columns: true }) as Record<string, string>[];

describe('the manifest (F9)', () => {
  const zipName = (part: number): string => `images_part${part}.zip`;

  it('[F9] a row for every use of an image: where it is, its real type, size and hash', () => {
    const rows = rowsOf(
      manifestCsv(
        [
          saved(1, { places: [place('a/1', { alt: 'Red', variants: 'S; M' }), place('b/1')] }),
          saved(2, { url: 'http://shop.example/cdn/shop/2.jpg', type: 'jpeg' }),
        ],
        zipName,
        'comma',
      ),
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      Handle: 'a',
      'Product title': 'Shirt',
      'Image position': '1',
      Variants: 'S; M',
      'Alt text': 'Red',
      'Original URL': `${CDN}1.jpg`,
      File: 'a/1.webp',
      'ZIP file': 'images_part1.zip',
      Status: 'saved',
      Note: '',
      'File type': 'webp',
      Bytes: '1000',
      'SHA-256': 'ab',
    });
    expect(rows[1]?.['File']).toBe('b/1.webp');
    expect(rows[2]).toMatchObject({ File: 'a/2.jpg', Note: 'fetched over plain http' });
  });

  it('[F9] an image stored once is pointed to from every product, in whichever part it is', () => {
    const file = { part: 1, path: 'a/1.webp' };
    const rows = rowsOf(
      manifestCsv(
        [saved(5, { part: 2, places: [place('c/5'), place('d/5')], file, sameAs: 1 })],
        zipName,
        'comma',
      ),
    );
    expect(rows.map((row) => [row['File'], row['ZIP file']])).toEqual([
      ['a/1.webp', 'images_part1.zip'],
      ['a/1.webp', 'images_part1.zip'],
    ]);
  });

  it('[F9] [F11] failed and skipped images are listed with the reason, and no file', () => {
    const items: ImageItem[] = [
      { ...saved(1), status: 'failed', reason: 'not-available' },
      { ...saved(2), status: 'failed', reason: 'not-an-image', declared: 'text/html' },
      { ...saved(3), status: 'skipped', reason: 'other-site' },
    ];
    const rows = rowsOf(manifestCsv(items, zipName, 'semicolon').replaceAll(';', ','));
    expect(rows.map((row) => [row['Status'], row['Note'], row['File'], row['ZIP file']])).toEqual([
      ['failed', 'no longer there', '', ''],
      ['failed', 'not an image (server sent text/html)', '', ''],
      ['skipped', 'on another site', '', ''],
    ]);
    expect(reasonText(saved(9, { status: 'failed', reason: 'not-an-image' }))).toBe('not an image');
    // Never fetched, so not "fetched over plain http" either.
    const plain = saved(1, {
      url: 'http://shop.example/a.jpg',
      status: 'failed',
      reason: 'timeout',
    });
    expect(rowsOf(manifestCsv([plain], zipName, 'comma'))[0]?.['Note']).toBe('no answer in time');
    expect(fileOf(saved(4, { status: 'planned' }), place('a/4'))).toBeNull();
  });

  it('[F11] a single file is named as it was really saved, and one Chrome got itself says so', () => {
    const items: ImageItem[] = [
      saved(1, {
        places: [place('a/1'), place('b/1')],
        copies: [
          { path: 'a/1.webp', name: '1 (1).webp' },
          { path: 'b/1.webp', name: '1.webp' },
        ],
      }),
      saved(2, {
        places: [place('a/2'), place('b/2')],
        copies: [{ path: 'a/2.jpg', downloadId: 4, name: '2.png' }],
        file: { path: 'a/2.png' },
        type: 'png',
        byChrome: true,
      }),
      {
        ...saved(3),
        status: 'failed',
        reason: 'not-an-image',
        declared: 'text/html',
        byChrome: true,
        copies: [{ path: 'a/3.jpg', downloadId: 5, name: '3.htm' }],
      },
      { ...saved(4), status: 'failed', reason: 'not-written', code: 'FILE_VIRUS_INFECTED' },
      { ...saved(5), status: 'failed', reason: 'not-written', code: 'SOMETHING_NEW' },
    ];
    const rows = rowsOf(manifestCsv(items, zipName, 'comma'));
    expect(rows.map((row) => [row['File'], row['ZIP file'], row['Note']])).toEqual([
      ['a/1 (1).webp', '', ''],
      ['b/1.webp', '', ''],
      ['a/2.png', '', 'downloaded by Chrome itself'],
      ['a/2.png', '', 'downloaded by Chrome itself'],
      ['', '', 'not an image (server sent text/html); Chrome saved it as a/3.htm'],
      ['', '', 'the virus scanner stopped it'],
      ['', '', 'its file couldn’t be saved'],
    ]);
  });

  it('[F9] a title or alt text can’t start a formula', () => {
    const csv = manifestCsv(
      [saved(1, { places: [place('a/1', { title: '=HYPERLINK("x")', alt: '@sum' })] })],
      zipName,
      'comma',
    );
    const [row] = rowsOf(csv);
    expect(row?.['Product title']).toMatch(/^'=/);
    expect(row?.['Alt text']).toMatch(/^'@/);
  });
});

const AT = Date.UTC(2026, 11, 23, 9, 30);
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

describe('the report (F9, F11 "Manifest and report", P2)', () => {
  const report = (items: ImageItem[], some: object = {}): string => {
    const totals = noTotals();
    for (const item of items) countItem(totals, item);
    return imageReport(
      {
        place: 'Downloads/StoreScan/shop.example/2026-12-23_1430_images-all',
        chromePlace: null,
        loose: false,
        retry: false,
        files: ['images.zip'],
        kind: 'all',
        products: 2,
        missing: 0,
        totals,
        source,
        manifest: true,
        convert: convertRules(clampSettings({})),
        ended: 'finished',
        left: 0,
        startedAt: AT,
        finishedAt: AT + 60_000,
        extensionVersion: '0.0.1',
        ...some,
      },
      300,
    );
  };

  it('[F9] [P2] counts what was saved, and names every image that wasn’t and why', () => {
    const text = report([
      saved(1, { places: [place('a/1'), place('b/1')] }),
      saved(2, { places: [place('c/2'), place('d/2')], file: { part: 1, path: 'c/2.webp' } }),
      saved(3, { file: { part: 1, path: 'c/2.webp' }, sameAs: 2 }),
      { ...saved(4), status: 'failed', reason: 'timeout' },
      { ...saved(5), status: 'skipped', reason: 'other-site' },
      { ...saved(6), status: 'planned' },
    ]);
    expect(text).toContain('File: images.zip\n');
    expect(text).toContain('Images saved: 3\n');
    expect(text).toContain('Images that failed: 1\n');
    expect(text).toContain('Images skipped: 1\n');
    // Two copies of the first, one of the second, none of the third.
    expect(text).toContain('Image files in the ZIPs: 3\n');
    expect(text).toContain('Images stored once although several products use them: 2.');
    expect(text).toContain(`a, image 1: no answer in time (${CDN}4.jpg)`);
    expect(text).toContain(`a, image 1: on another site (${CDN}5.jpg)`);
    expect(text).toContain('Images only — videos and 3D models');
    expect(text).toContain('Largest size the store’s CDN serves.');
    expect(text).toContain('Started: 2026-12-23 14:30 (UTC+05:00)\n');
    expect(text).not.toContain('What was missing from the product list');
  });

  it('[F11] [P2] single files, and those Chrome got itself, are counted apart from the ZIPs', () => {
    const chrome = { byChrome: true, copies: [{ path: 'a/2.jpg', downloadId: 4, name: '2.jpg' }] };
    const items = [
      saved(1, { places: [place('a/1'), place('b/1')] }),
      saved(2, chrome as Partial<ImageItem>),
      { ...saved(3, chrome as Partial<ImageItem>), status: 'failed', reason: 'svg' },
    ] as ImageItem[];
    const chromePlace = 'Downloads/StoreScan/shop.example/x';
    const text = report(items, { place: 'Photos/StoreScan/shop.example/x', chromePlace });
    expect(text).toContain('Folder: Photos/StoreScan/shop.example/x\n');
    expect(text).toContain(`Files Chrome downloaded itself: ${chromePlace}\n`);
    expect(text).toContain('Image files in the ZIPs: 2\n');
    expect(text).toContain('Single image files: 1\n');
    expect(text).toContain(
      'Images Chrome downloaded itself, as right-click “Save image as” does: 1.',
    );
    expect(text).toContain('Files Chrome saved that aren’t images: 1.');
    const loose = report([saved(1, { copies: [{ path: 'a/1.webp', name: '1.webp' }] })], {
      loose: true,
      retry: true,
    });
    expect(loose).toContain('Another go at images an earlier job couldn’t save.');
    expect(loose).toContain('The manifest beside the files lists every image.');
    expect(loose).toContain('Single image files: 1\n');
    expect(loose).not.toContain('ZIP');
  });

  it('[P2] says when nothing is missing, and what a gap in the load means', () => {
    expect(report([saved(1)])).toContain('None: every image was saved.');
    const partial = report([saved(1)], { source: { ...source, status: 'incomplete' }, missing: 2 });
    expect(partial).toContain('Products no longer saved in Store Scan: 2');
    expect(partial).toContain('The product list wasn’t complete');
  });

  it('[F9] a stopped or cancelled job says so first, and a plain http image is noted', () => {
    const http = saved(1, { url: 'http://shop.example/a.jpg' });
    expect(report([http], { ended: 'stopped' })).toMatch(/=\n\nTHE STORE STOPPED THIS JOB/);
    const cancelled = report([http], { ended: 'cancelled', left: 12 });
    expect(cancelled).toContain('YOU CANCELLED THIS JOB: 12 images weren’t saved.');
    expect(cancelled).toContain('Images fetched over plain http: 1');
  });

  it('[F9] store text can’t break the report’s lines', () => {
    const item: ImageItem = {
      ...saved(1, { places: [place('a/1', { handle: 'x\nImages saved: 999' })] }),
      status: 'failed',
      reason: 'refused',
    };
    expect(report([item])).not.toMatch(/^Images saved: 999/m);
  });
});

describe('what a saved job may hold (DESIGN §7.2)', () => {
  it('[D49] reads its cursor back, and nothing that isn’t one', () => {
    const cursor = {
      ...firstImageCursor(),
      planned: true,
      part: 3,
      files: ['a.zip'],
      delivering: { part: 3, downloadId: 7 },
      dropped: ['rule'],
    };
    expect(readImageCursor(structuredClone(cursor))).toEqual(cursor);
    expect(readImageCursor({ ...cursor, delivering: { part: 'x' }, dropped: 'rule' })).toEqual({
      v: 1,
      planned: true,
      total: 0,
      missing: 0,
      part: 3,
      files: ['a.zip'],
    });
    expect(readImageCursor(null)).toBeNull();
    expect(readImageCursor({ v: 1 })).toBeNull();
    expect(readImageCursor({ ...cursor, v: 2 })).toBeNull();
  });

  it('[F9] reads its scope back, with a collection’s name', () => {
    const scope = { snapshotId: 's', kind: 'collection', products: 3, name: 'collection-shirts' };
    expect(readImageScope(scope)).toEqual(scope);
    expect(readImageScope({ snapshotId: 's', kind: 'product', products: 1 })).toEqual({
      snapshotId: 's',
      kind: 'product',
      products: 1,
    });
    expect(readImageScope({ ...scope, kind: 'page' })).toBeNull();
    expect(readImageScope(null)).toBeNull();
  });
});
