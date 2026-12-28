// The images found on a page (SRS F10, F11; docs/DESIGN.md §9.2, §9.7): page data checked, one entry
// for each picture, filters that never hide an unknown size, and planning a save.
import { describe, expect, it } from 'vitest';
import {
  facetsOfFound,
  filterFound,
  foundFiltersOn,
  FoundImages,
  formatOf,
  NO_FOUND_FILTERS,
  pictureKey,
  readCoverage,
  type FoundFilters,
  type FoundImage,
} from '../../src/core/images/found';
import { readDataUrl } from '../../src/core/images/inline';
import {
  readImageScope,
  retryWays,
  unsaved,
  type ImageItem,
  type ImageReason,
} from '../../src/core/images/job';
import { manifestCsv } from '../../src/core/images/manifest';
import {
  countPageImages,
  iconIn,
  isRewritable,
  otherSiteOf,
  planPageImages,
} from '../../src/core/images/page-plan';
import { countItem, imageReport, noTotals } from '../../src/core/images/report';
import type { Rewrite } from '../../src/core/images/url-rules';
import { noNames } from '../../src/core/export/named';
import { STRINGS } from '../../src/shared/strings';

const ORIGIN = 'https://page.test';
const CDN = 'https://cdn.shopify.com/s/files/1/0001/files/';
const DOT = 'data:image/png;base64,iVBORw0KGgo=';

function found(...batch: unknown[]): FoundImage[] {
  const images = new FoundImages(ORIGIN);
  images.add(batch);
  return images.list();
}
const img = (url: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  source: 'img',
  addresses: [{ url }],
  hidden: false,
  ...more,
});

describe('page data is checked again', () => {
  it('[F10] leaves out what isn’t an image or an address, and never fails', () => {
    expect(
      found(
        null,
        7,
        {},
        [],
        img('javascript:alert(1)'),
        img('file:///c:/a.png'),
        img('data:text/html,hi'),
        img('blob:https://other.test/1'),
        img('https://user:pw@page.test/a.png'),
        img(`https://page.test/${'a'.repeat(9_000)}`),
        img('https://page.test/a.png', { source: 'made-up' }),
        { source: 'img', addresses: 'a' },
        { source: 'img', addresses: [7, { url: 7 }] },
      ),
    ).toEqual([]);
    const images = new FoundImages(ORIGIN);
    images.add('not a list');
    expect(images.list()).toEqual([]);
  });

  it('[F10] keeps what is usable of a strange one', () => {
    expect(
      found(
        img('https://page.test/a.png', {
          addresses: [
            { url: 'https://page.test/a.png', width: -4, height: 'x' },
            { url: 'nonsense' },
            { url: 'https://page.test/b.png', width: 1.5 },
          ],
          hidden: 'yes',
          alt: 7,
          loaded: 'javascript:1',
          tooLarge: 'maybe',
        }),
      ),
    ).toEqual([
      {
        key: 'page.test/a.png',
        url: 'https://page.test/a.png',
        others: ['https://page.test/b.png'],
        format: 'png',
        sources: ['img'],
        hidden: false,
        alt: '',
        host: 'page.test',
      },
    ]);
    expect(found(img('blob:https://page.test/1'))[0]).toMatchObject({ host: null });
  });

  it('[F10] reads a coverage made of nonsense as "cut short"', () => {
    expect(readCoverage({ elements: 5, total: 'x', ended: 'odd', frames: -1 })).toEqual({
      elements: 5,
      total: 0,
      ended: 'time',
      frames: 0,
      canvases: 0,
      closed: 0,
    });
    expect(readCoverage(null).ended).toBe('time');
    expect(readCoverage({ ended: 'done' }).ended).toBe('done');
  });
});

describe('one entry for each picture', () => {
  it('[F10] Shopify’s size parameters and old size names are the same picture; others aren’t', () => {
    const key = pictureKey(`${CDN}coat.jpg?v=12`);
    for (const same of [
      `${CDN}coat.jpg?v=12&width=600`,
      `${CDN}coat.jpg?width=300&height=20&crop=center&v=12`,
      `${CDN}coat_600x.jpg?v=12`,
      `${CDN}coat_600x400_crop_center@2x.jpg?v=12`,
      `${CDN}coat_large.jpg?v=12`,
      `http://cdn.shopify.com/s/files/1/0001/files/coat.jpg?v=12`,
      `${CDN}coat.jpg?v=12#x`,
    ]) {
      expect(pictureKey(same)).toBe(key);
    }
    expect(pictureKey(`${CDN}coat.jpg?v=13`)).not.toBe(key);
    expect(pictureKey(`${CDN}coat_blue.jpg?v=12`)).not.toBe(key);
    // Elsewhere nobody has checked what a parameter means.
    expect(pictureKey('https://x.test/a.jpg?width=1')).not.toBe(
      pictureKey('https://x.test/a.jpg?width=2'),
    );
    expect(pictureKey('https://x.test/i.svg#a')).not.toBe(pictureKey('https://x.test/i.svg#b'));
  });

  it('[F10] [F10-acceptance] found twice, it keeps the largest address, and is visible if one of them is', () => {
    const small = `${CDN}coat.jpg?v=1&width=300`;
    const large = `${CDN}coat.jpg?v=1&width=1600`;
    const [one, ...rest] = found(
      img(small, {
        addresses: [{ url: small, width: 300, height: 150 }],
        loaded: small,
        hidden: true,
      }),
      img(large, {
        source: 'background',
        addresses: [{ url: large, width: 1600, height: 800 }],
        alt: 'Coat',
      }),
    );
    expect(rest).toEqual([]);
    expect(one).toMatchObject({
      url: large,
      others: [small],
      width: 1600,
      height: 800,
      loaded: small,
      sources: ['img', 'background'],
      hidden: false,
      alt: 'Coat',
    });
  });

  it('[F10] prefers the safe address of two alike', () => {
    const [one] = found(img('http://x.test/a.png'), img('https://x.test/a.png'));
    expect(one).toMatchObject({ url: 'https://x.test/a.png', others: ['http://x.test/a.png'] });
  });

  it('[F10] the same drawing and the same data: image are listed once', () => {
    const drawing = (text: string) => ({ source: 'svg', addresses: [], hidden: false, svg: text });
    const images = found(
      drawing('<svg>a</svg>'),
      drawing('<svg>a</svg>'),
      drawing('<svg>b</svg>'),
      img(DOT),
      img(DOT),
      { source: 'svg', addresses: [], hidden: false, tooLarge: true },
    );
    expect(images.map(({ svg, url, tooLarge }) => svg ?? (url || tooLarge))).toEqual([
      '<svg>a</svg>',
      '<svg>b</svg>',
      DOT,
      true,
    ]);
  });

  it('[F10] says the type an address promises', () => {
    expect(formatOf('https://x.test/a.JPG?x=1')).toBe('jpeg');
    expect(formatOf('https://x.test/a')).toBe('unknown');
    expect(formatOf(DOT)).toBe('png');
    expect(formatOf('data:image/svg+xml;utf8,<svg/>')).toBe('svg');
    expect(formatOf('data:image/odd,x')).toBe('unknown');
  });
});

describe('filters', () => {
  const images = found(
    img('https://page.test/big.png', {
      addresses: [{ url: 'https://page.test/big.png', width: 900, height: 600 }],
    }),
    img('https://page.test/small.jpg', {
      addresses: [{ url: 'https://page.test/small.jpg', width: 90, height: 60 }],
      hidden: true,
    }),
    img('https://x.test/unknown.png', { source: 'background' }),
    img('https://page.test/wide', { addresses: [{ url: 'https://page.test/wide', width: 50 }] }),
    img(DOT),
  );
  const names = (some: Partial<FoundFilters>) => {
    const result = filterFound(images, { ...NO_FOUND_FILTERS, ...some });
    const name = ({ url }: FoundImage): string => url.split('/').pop() ?? '';
    return [result.images.map(name), result.unsized.map(name)];
  };

  it('[F10] a size filter never drops an image of unknown size in silence', () => {
    const dot = DOT.split('/').pop();
    expect(names({ minWidth: 500 })).toEqual([['big.png'], ['unknown.png', dot]]);
    expect(names({ minHeight: 50 })).toEqual([
      ['big.png', 'small.jpg'],
      ['unknown.png', 'wide', dot],
    ]);
    // Too narrow already: its height doesn't matter.
    expect(names({ minWidth: 60, minHeight: 50 })[1]).not.toContain('wide');
  });

  it('[F10] by type, where it was found, site, and whether it shows', () => {
    expect(names({ format: 'jpeg' })[0]).toEqual(['small.jpg']);
    expect(names({ format: 'unknown' })[0]).toEqual(['wide']);
    expect(names({ source: 'background' })[0]).toEqual(['unknown.png']);
    expect(names({ host: 'x.test' })[0]).toEqual(['unknown.png']);
    expect(names({ host: '' })[0]).toHaveLength(1);
    expect(names({ seen: 'hidden' })[0]).toEqual(['small.jpg']);
    expect(names({ seen: 'visible' })[0]).toHaveLength(4);
    expect(foundFiltersOn({ ...NO_FOUND_FILTERS, minWidth: 5, host: '' })).toBe(2);
  });

  it('[F10] offers what the page has, the most first', () => {
    const { formats, sources, hosts } = facetsOfFound(images);
    expect(formats[0]).toEqual(['png', 3]);
    expect(sources).toEqual([
      ['img', 4],
      ['background', 1],
    ]);
    expect(hosts).toEqual([
      ['page.test', 3],
      ['x.test', 1],
      ['', 1],
    ]);
  });
});

describe('data: addresses', () => {
  it('[F10] are read without a request; a damaged one gives nothing', () => {
    expect(readDataUrl(DOT)).toMatchObject({ contentType: 'image/png' });
    expect(readDataUrl(DOT)?.bytes[1]).toBe(0x50);
    const text = readDataUrl('data:image/svg+xml;charset=utf-8,%3Csvg/%3E');
    expect(new TextDecoder().decode(text?.bytes)).toBe('<svg/>');
    expect(text?.contentType).toBe('image/svg+xml;charset=utf-8');
    expect(readDataUrl('data:image/png;base64,%41%41%3D%3D')?.bytes).toEqual(new Uint8Array(1));
    expect(readDataUrl('data:image/png;base64,***')).toBeNull();
    expect(readDataUrl('data:image/png')).toBeNull();
    expect(readDataUrl('https://x.test/')).toBeNull();
    expect(readDataUrl(`data:image/png;base64,${'A'.repeat(27_000_000)}`)).toBeNull();
  });
});

describe('planning a save', () => {
  const PAGE = { url: `${ORIGIN}/look?a=1`, title: 'Autumn: the look' };
  const RULES = { folders: 'flat', names: 'original', template: '{page}-{index}' } as const;
  const images = found(
    img(`${ORIGIN}/a.png`, { alt: 'Coat' }),
    img('blob:https://page.test/1'),
    img('https://x.test/a.png', { hidden: true }),
    img(`${CDN}b.jpg?v=1`),
    { source: 'svg', addresses: [], hidden: false, svg: '<svg/>' },
    img('https://page.test/i.svg#cart', { source: 'sprite' }),
    img(DOT, { tooLarge: true }),
    img('data:image/png;base64,***'),
  );
  const plan = (rules: Parameters<typeof planPageImages>[2] = RULES, others = true) =>
    planPageImages(images, PAGE, rules, others);

  it('[F10] [F11] names each image once, in the page’s order, and saves those of the page first', () => {
    const items = plan();
    expect(items.map(({ url, places: [place] }) => [url, place?.path, place?.position])).toEqual([
      ['blob:https://page.test/1', 'image-2', 2],
      [`${ORIGIN}/a.png`, 'a', 1],
      ['https://x.test/a.png', 'a-2', 3],
      [`${CDN}b.jpg?v=1`, 'b', 4],
      ['data:image/svg+xml', 'image-5', 5],
      ['https://page.test/i.svg#cart', 'i-cart', 6],
      ['data:image/png', 'image-7', 7],
      ['data:image/png', 'image-8', 8],
    ]);
    expect(items[4]?.held?.type).toBe('image/svg+xml');
    expect(items.map(({ status, reason }) => reason ?? status)).toEqual([
      ...Array<string>(6).fill('planned'),
      'page-too-large',
      'not-an-image',
    ]);
  });

  it('[F11] a template names the site, the page’s title, the text beside it and its number', () => {
    const paths = (template: string): (string | undefined)[] =>
      plan({ ...RULES, names: 'template', template }).map(({ places }) => places[0]?.path);
    expect(paths('{site} {page} {index}')[1]).toBe('page.test Autumn- the look 1');
    expect(paths('{alt}').slice(1, 3)).toEqual(['Coat', '3']);
    // A product's words mean nothing here.
    expect(paths('{handle}-{original}')[1]).toBe('{handle}-a');
  });

  it('[F11] images on other sites are left out when the user says so, and listed as such', () => {
    const [, , abroad] = plan(RULES, false);
    expect(abroad).toMatchObject({ status: 'skipped', reason: 'other-site', part: 1 });
    expect(images.map((image) => otherSiteOf(image, ORIGIN))).toEqual([
      null,
      null,
      'https://x.test',
      ...Array<null>(5).fill(null),
    ]);
    const count = countPageImages(images, ORIGIN);
    expect(count).toMatchObject({ sites: ['https://x.test'], blobs: 1, drawings: 2 });
    expect([count.own.images, count.others.images]).toEqual([7, 1]);
  });

  it('[F10] [F11] a URL rule’s address is planned beside the page’s own, and its site asked for', () => {
    const made = (url: string): Rewrite => ({ url, id: 'r', name: 'Originals' });
    const list = found(
      img(`${ORIGIN}/a-1x1.png`),
      img(`${ORIGIN}/b-1x1.png`),
      img('https://x.test/c-1x1.png'),
      img(`${ORIGIN}/i.svg#cart`, { source: 'sprite' }),
      img(DOT),
    );
    // An icon is found by its file's address, and a picture in the page has none.
    expect(list.map(isRewritable)).toEqual([true, true, true, false, false]);
    const rewrites = new Map([
      [`${ORIGIN}/a-1x1.png`, made(`${ORIGIN}/a.png`)],
      [`${ORIGIN}/b-1x1.png`, made('https://big.test/b.png')],
      ['https://x.test/c-1x1.png', made('https://big.test/c.png')],
      [`${ORIGIN}/i.svg#cart`, made(`${ORIGIN}/j.svg`)],
    ]);
    expect(countPageImages(list, ORIGIN, rewrites)).toMatchObject({
      own: { images: 4 },
      others: { images: 1 },
      moved: 1,
      sites: ['https://big.test', 'https://x.test'],
    });
    const planned = (others: boolean) =>
      planPageImages(list, PAGE, RULES, others, rewrites).map(({ rewrite, reason, places }) => [
        places[0]?.path,
        reason ?? rewrite?.how ?? rewrite?.url,
      ]);
    expect(planned(true).slice(0, 4)).toEqual([
      ['a-1x1', `${ORIGIN}/a.png`],
      ['b-1x1', 'https://big.test/b.png'],
      ['c-1x1', 'https://big.test/c.png'],
      ['i-cart', undefined],
    ]);
    expect(planned(false).slice(0, 3)).toEqual([
      ['a-1x1', `${ORIGIN}/a.png`],
      ['b-1x1', 'no-access'],
      ['c-1x1', 'other-site'],
    ]);
  });

  it('[F10] knows which icon of a file is meant', () => {
    const icon = (url: string, source = 'sprite') =>
      iconIn({
        url,
        places: [{ position: 1, alt: '', path: 'a', sources: [source as 'sprite'], hidden: false }],
      });
    expect(icon('https://x.test/i.svg#cart')).toBe('cart');
    expect(icon('https://x.test/i.svg#a%20b')).toBe('a b');
    expect(icon('https://x.test/i.svg#%E0')).toBe('%E0');
    expect(icon('https://x.test/i.svg')).toBeNull();
    expect(icon('https://x.test/i.svg#cart', 'img')).toBeNull();
  });
});

describe('a page’s job, list and report', () => {
  const page = {
    url: `${ORIGIN}/look`,
    title: 'Look\nImages saved: 999',
    at: Date.UTC(2026, 11, 24),
  };
  const place = {
    position: 3,
    alt: 'Coat',
    path: 'a',
    sources: ['img', 'meta'],
    hidden: true,
  } as const;
  const item = (some: Partial<ImageItem>): ImageItem => ({
    seq: 1,
    url: `${ORIGIN}/a.png`,
    places: [{ ...place, sources: [...place.sources] }],
    status: 'saved',
    part: 1,
    type: 'png',
    bytes: 10,
    sha256: 'ab',
    ...some,
  });

  it('[F10] comes back from the database as it went in; a broken one is refused', () => {
    const scope = { kind: 'page', products: 0, page } as const;
    expect(readImageScope(scope)).toEqual(scope);
    expect(readImageScope({ ...scope, snapshotId: 's' })).toEqual(scope);
    expect(readImageScope({ kind: 'page', products: 0 })).toBeNull();
    expect(readImageScope({ ...scope, page: { url: 'x', title: '', at: 1 } })).toBeNull();
    expect(readImageScope({ kind: 'all', products: 0, page })).toBeNull();
  });

  it('[F11] the list says where on the page each image was, its size and its file', () => {
    const csv = manifestCsv(
      [
        item({ size: { width: 30, height: 20 } }),
        item({ seq: 2, url: 'data:image/svg+xml', type: 'svg' }),
        item({ seq: 3, status: 'failed', reason: 'refused', code: 'SIGN_IN' }),
      ],
      () => 'images.zip',
      'comma',
      page,
    );
    const M = STRINGS.images.manifest;
    const [head, first, second, third] = csv.replace('\uFEFF', '').split(/\r?\n/);
    expect(head).toBe(M.pageColumns.join(','));
    expect(first).toBe(
      `${page.url},3,image; sharing picture,yes,Coat,${ORIGIN}/a.png,,,a.png,images.zip,saved,,png,10,30 × 20,ab`,
    );
    expect(second).toContain(`,${M.inPage},,,a.svg,`);
    expect(third).toContain(`failed,${STRINGS.images.writeReasons.SIGN_IN}`);
  });

  it('[F10] the list and the report say which address a URL rule made, and why another was used', () => {
    const rewrite = { url: 'http://big.test/a.png', id: 'r', name: '=Originals' };
    const items = [
      item({ rewrite: { ...rewrite, how: 'used' } }),
      ...(['failed', 'dropped', 'no-access'] as const).map((how, at) =>
        item({ seq: at + 2, rewrite: { ...rewrite, how } }),
      ),
      item({ seq: 9 }),
    ];
    const M = STRINGS.images.manifest;
    const lines = manifestCsv(items, () => 'images.zip', 'comma', page)
      .split(/\r?\n/)
      .slice(1);
    // The user's own text can't start a formula either.
    expect(lines[0]).toContain(`,${ORIGIN}/a.png,${rewrite.url},'=Originals,a.png,`);
    expect(lines[0]).toContain(M.plainHttp);
    expect(lines[1]).toContain(M.notRewritten.failed);
    expect(lines[2]).toContain(M.notRewritten.dropped);
    expect(lines[3]).toContain(M.notRewritten['no-access']);
    // The page's own address was used, which is a safe one.
    expect(lines[1]).not.toContain(M.plainHttp);
    expect(lines[4]).toContain(`,${ORIGIN}/a.png,,,a.png,`);
    const totals = noTotals();
    for (const one of items) countItem(totals, one);
    expect(totals).toMatchObject({ rewritten: 1, notRewritten: 3, plainHttp: 1 });
    // Kept for when the job goes on, or is tried again.
    expect(unsaved(item({ rewrite }))).toMatchObject({ rewrite });
  });

  it('[F10] [F11] the report names the page, and its title can’t add a line of its own', () => {
    const totals = noTotals();
    for (const one of [
      item({}),
      item({ seq: 2, type: 'svg' }),
      item({ seq: 3, status: 'failed', reason: 'page-gone', url: 'blob:https://page.test/1' }),
    ]) {
      countItem(totals, one);
    }
    const text = imageReport(
      {
        place: 'Downloads/x',
        chromePlace: null,
        files: ['x.zip'],
        loose: false,
        retry: false,
        kind: 'page',
        products: 0,
        missing: 0,
        totals: { ...totals, kept: noNames() },
        source: null,
        page,
        manifest: true,
        convert: { format: 'original', maxSide: 0, quality: 90, background: '#ffffff' },
        ended: 'finished',
        left: 0,
        startedAt: page.at,
        finishedAt: page.at,
        extensionVersion: '1.0.0',
      },
      0,
    );
    const R = STRINGS.images.report;
    expect(text).toContain(`${R.page}: ${page.url}`);
    expect(text).toContain(R.scopes.page);
    expect(text).toContain(R.drawings(1));
    expect(text).toContain(STRINGS.pageImages.colours);
    expect(text).toContain(
      R.pageOne(3, 'blob:https://page.test/1', STRINGS.images.reasons['page-gone']),
    );
    expect(text).not.toContain(`${R.products}:`);
    expect(text).not.toContain(`${R.store}:`);
    expect(text.split('\n').filter((line) => line.startsWith(R.saved))).toEqual([`${R.saved}: 2`]);
  });

  it('[F11] another go is offered only where it can help', () => {
    const ways = (reason: ImageReason) => retryWays(item({ status: 'failed', reason }));
    for (const reason of [
      'page-gone',
      'page-too-large',
      'svg-entities',
      'svg-unreadable',
    ] as const) {
      expect(ways(reason)).toEqual({ again: false, chrome: false });
    }
    expect(ways('refused')).toEqual({ again: true, chrome: true });
    const held = new Blob(['x']);
    expect(unsaved(item({ held }))).toMatchObject({ seq: 1, held });
    expect(unsaved(item({ held }))).not.toHaveProperty('status');
  });
});
