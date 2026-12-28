// The page's own images, read in the page (SRS F10; docs/DESIGN.md §9.7): what the helper finds in a
// real document, what it says it can't reach, and the reading of `srcset` and style values.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isHidden,
  readSrcset,
  readStyleImages,
  scanPage,
  type ScanCoverage,
  type ScanLimits,
  type ScannedImage,
} from '../../src/inject/scan';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const box = document.createElement('div');
document.body.append(box);
const heads: Element[] = [];
// The test page has an icon of its own.
for (const icon of document.head.querySelectorAll('link[rel~="icon"]')) icon.remove();

afterEach(() => {
  box.replaceChildren();
  for (const element of heads.splice(0)) element.remove();
});

function fill(element: Element | ShadowRoot, html: string): void {
  // eslint-disable-next-line no-restricted-syntax -- a test page of our own markup, not store HTML.
  element.innerHTML = html;
}
const show = (html: string): void => fill(box, html);

function toHead(html: string): void {
  const holder = document.createElement('template');
  fill(holder, html);
  heads.push(...holder.content.children);
  document.head.append(...heads);
}

async function scan(
  limits: Partial<ScanLimits> = {},
): Promise<{ images: ScannedImage[]; batches: number; coverage: ScanCoverage }> {
  const images: ScannedImage[] = [];
  let batches = 0;
  const coverage = await scanPage(
    (some) => {
      batches += 1;
      images.push(...some);
    },
    new AbortController().signal,
    limits,
  );
  return { images, batches, coverage };
}

const at = (path: string): string => new URL(path, document.baseURI).href;
const urls = ({ addresses }: ScannedImage): string[] => addresses.map(({ url }) => url);

describe('srcset and styles', () => {
  it('[F10] reads widths, densities, and addresses with commas in them', () => {
    expect(readSrcset('a.jpg 200w, b.jpg 1.5x,c.jpg')).toEqual([
      { text: 'a.jpg', width: 200 },
      { text: 'b.jpg', density: 1.5 },
      { text: 'c.jpg' },
    ]);
    expect(
      readSrcset('https://x.test/w_300,h_200/a.jpg 300w,\n https://x.test/b.jpg 600w'),
    ).toEqual([
      { text: 'https://x.test/w_300,h_200/a.jpg', width: 300 },
      { text: 'https://x.test/b.jpg', width: 600 },
    ]);
    expect(readSrcset('a.jpg 200w 100h, b.jpg, ')).toEqual([
      { text: 'a.jpg', width: 200 },
      { text: 'b.jpg' },
    ]);
    expect(readSrcset('')).toEqual([]);
  });

  it('[F10] reads every layer of a background, with all of an image-set in one', () => {
    show(
      `<i style='background-image: linear-gradient(red, blue), url("a,b.png"), image-set(url("c.png") 1x, url("d.png") 2x), url("e\\"f.png")'></i>`,
    );
    const [element] = box.children;
    if (element === undefined) throw new Error('nothing shown');
    expect(readStyleImages(getComputedStyle(element).backgroundImage)).toEqual([
      [{ text: at('a,b.png') }],
      [
        { text: at('c.png'), density: 1 },
        { text: at('d.png'), density: 2 },
      ],
      [{ text: at('e%22f.png') }],
    ]);
    expect(readStyleImages('none')).toEqual([]);
  });
});

describe('what the scan finds', () => {
  it('[F10] one entry for an image in many sizes, the largest first', async () => {
    show(
      '<img alt=" A coat " srcset="/x/s.jpg 200w, /x/l.jpg 1600w" src="/x/f.jpg" sizes="50px">' +
        '<picture><source srcset="/x/p.webp 900w"><img src="/x/p.jpg"></picture>',
    );
    const { images } = await scan();
    expect(images).toHaveLength(2);
    expect(images[0]).toMatchObject({ source: 'img', alt: 'A coat' });
    expect(images[0]?.addresses.slice(0, 2)).toEqual([
      { url: at('/x/l.jpg'), width: 1600 },
      { url: at('/x/s.jpg'), width: 200 },
    ]);
    expect(images[1]?.addresses[0]).toEqual({ url: at('/x/p.webp'), width: 900 });
    expect(urls(images[1] as ScannedImage)).toContain(at('/x/p.jpg'));
  });

  it('[F10] knows the size and address of an image the page has loaded', async () => {
    show(`<img src="${PNG}">`);
    await box.querySelector('img')?.decode();
    const { images } = await scan();
    expect(images).toEqual([
      {
        source: 'img',
        addresses: [{ url: PNG, width: 1, height: 1 }],
        loaded: PNG,
        sized: true,
        hidden: false,
      },
    ]);
  });

  it('[F10] images loaded late: their own address, not the dot holding their place', async () => {
    show(
      `<img src="${PNG}" data-src="/x/late.jpg">` +
        '<img src="/x/tiny.jpg" data-srcset="/x/600.jpg 600w, /x/1200.jpg 1200w">' +
        '<img data-src="/x/a_{width}x.jpg" data-widths="[180, 720, 1080]">' +
        '<div data-bg="/x/wall.webp">.</div><div data-src="carousel">.</div>',
    );
    const { images } = await scan();
    expect(images.map((image) => [image.source, urls(image)[0]])).toEqual([
      ['lazy', at('/x/late.jpg')],
      ['lazy', at('/x/1200.jpg')],
      ['lazy', at('/x/a_1080x.jpg')],
      ['lazy', at('/x/wall.webp')],
    ]);
    expect(urls(images[0] as ScannedImage)).toEqual([at('/x/late.jpg')]);
  });

  it('[F10] backgrounds, also of ::before, posters, links to images and image buttons', async () => {
    show(
      '<style>.b::before { content: ""; background: url("/x/before.png") }</style>' +
        '<p style="background: url(/x/a.png), url(/x/b.png)">.</p><p class="b">.</p>' +
        '<video poster="/x/poster.jpg"></video><input type="image" src="/x/go.gif">' +
        '<a href="/x/big.JPG?v=1#top">big</a><a href="/x/page.html">page</a><a href="/x/">none</a>',
    );
    const { images } = await scan();
    expect(images.map((image) => [image.source, urls(image)[0]])).toEqual([
      ['background', at('/x/a.png')],
      ['background', at('/x/b.png')],
      ['background', at('/x/before.png')],
      ['poster', at('/x/poster.jpg')],
      ['img', at('/x/go.gif')],
      ['link', at('/x/big.JPG?v=1#top')],
    ]);
    expect(images.at(-1)?.hidden).toBe(true);
  });

  it('[F10] site icons and sharing pictures, one entry for an Open Graph image', async () => {
    toHead(
      '<link rel="shortcut icon" href="/x/i.ico"><link rel="apple-touch-icon" sizes="180x180" href="/x/t.png">' +
        '<link rel="stylesheet" href="data:text/css,"><meta property="og:image" content="http://x.test/o.jpg">' +
        '<meta property="og:image:secure_url" content="https://x.test/o.jpg">' +
        '<meta property="og:image:width" content="1200"><meta name="twitter:image" content="/x/tw.jpg">',
    );
    const { images } = await scan();
    expect(images.map((image) => [image.source, image.addresses, image.hidden])).toEqual([
      ['icon', [{ url: at('/x/i.ico') }], true],
      ['icon', [{ url: at('/x/t.png'), width: 180 }], true],
      [
        'meta',
        [
          { url: 'https://x.test/o.jpg', width: 1200 },
          { url: 'http://x.test/o.jpg', width: 1200 },
        ],
        true,
      ],
      ['meta', [{ url: at('/x/tw.jpg') }], true],
    ]);
  });

  it('[F10] inside open shadow roots; closed ones, canvases and frames are only counted', async () => {
    show('<div id="open"></div><canvas></canvas><iframe width="20" height="20"></iframe>');
    const root = box.querySelector('#open')?.attachShadow({ mode: 'open' });
    if (root === undefined) throw new Error('no shadow root');
    fill(root, '<div><img src="/x/inside.png"></div>');
    vi.stubGlobal('chrome', {
      dom: { openOrClosedShadowRoot: () => ({}) },
    });
    customElements.define('closed-part', class extends HTMLElement {});
    box.append(document.createElement('closed-part'));
    try {
      const { images, coverage } = await scan();
      expect(images.map(urls)).toEqual([[at('/x/inside.png')]]);
      expect(coverage).toMatchObject({ ended: 'done', canvases: 1, frames: 1, closed: 1 });
      expect(coverage.elements).toBe(coverage.total);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('[F10] only web, data: and blob: addresses, against the page’s base, and never too long', async () => {
    toHead('<base href="https://base.test/a/">');
    const blob = URL.createObjectURL(new Blob(['x']));
    show(
      '<img src="javascript:alert(1)"><img src="file:///c:/x.png"><img src="data:text/html,x">' +
        `<img src="https://x.test/${'a'.repeat(9_000)}.png"><img src="b.png"><img src="${blob}">` +
        '<img src="http://[bad"><img src="">',
    );
    const { images } = await scan();
    expect(images.map((image) => urls(image)[0])).toEqual(['https://base.test/a/b.png', blob]);
  });

  it('[F10] an element that breaks when it is read costs only itself', async () => {
    show('<img src="/x/a.png"><form><input name="getAttribute"></form><img src="/x/b.png">');
    const [, form] = box.children;
    Object.defineProperty(form, 'localName', {
      get: () => {
        throw new Error('booby trap');
      },
    });
    const { images } = await scan();
    expect(images).toHaveLength(2);
  });
});

describe('drawings', () => {
  const textOf = (images: ScannedImage[]): string => images[0]?.svg ?? '';

  it('[F10] a drawing with the page’s colours and its own size, without its class', async () => {
    show(
      '<style>.cart { color: rgb(1, 2, 3); fill: currentcolor }</style>' +
        '<svg class="cart" width="24" height="12" viewBox="0 0 2 1"><title> Cart </title><path d="M0 0"/></svg>',
    );
    const { images } = await scan();
    expect(images[0]).toMatchObject({
      source: 'svg',
      addresses: [],
      alt: 'Cart',
      width: 24,
      height: 12,
      hidden: false,
    });
    expect(textOf(images)).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(textOf(images)).toContain('color="rgb(1, 2, 3)"');
    expect(textOf(images)).toContain('fill="rgb(1, 2, 3)"');
    expect(textOf(images)).not.toContain('class=');
    // The page's own drawing is as it was.
    expect(box.querySelector('svg')?.getAttribute('class')).toBe('cart');
  });

  it('[F10] an icon from a sheet on the page becomes a file of its own; the sheet isn’t listed', async () => {
    show(
      '<svg style="display:none"><symbol id="s" viewBox="0 0 4 4"><path fill="url(#g)" d="M0 0h4v4z"/></symbol>' +
        '<linearGradient id="g"><stop offset="0"/></linearGradient><symbol id="t"><path d="M9 9"/></symbol></svg>' +
        '<svg width="4" height="4"><use href="#s"/></svg>',
    );
    const { images } = await scan();
    expect(images).toHaveLength(1);
    expect(images[0]?.source).toBe('sprite');
    const file = new DOMParser().parseFromString(textOf(images), 'image/svg+xml');
    expect(file.querySelector('defs #s path')).not.toBeNull();
    expect(file.querySelector('defs #g stop')).not.toBeNull();
    expect(file.querySelector('#t')).toBeNull();
  });

  it('[F10] [P1] reading a drawing doesn’t load the pictures in it again', async () => {
    show(
      '<svg style="display:none"><symbol id="s"><image href="/x/part.png"/></symbol></svg>' +
        '<svg width="4" height="4"><image href="/x/own.png"/><use href="#s"/></svg>',
    );
    await new Promise((done) => setTimeout(done, 200));
    performance.clearResourceTimings();
    const { images } = await scan();
    const drawing = images.find(({ svg }) => svg !== undefined)?.svg;
    expect(drawing).toContain('/x/own.png');
    expect(drawing).toContain('/x/part.png');
    await new Promise((done) => setTimeout(done, 200));
    expect(performance.getEntriesByType('resource').map(({ name }) => name)).toEqual([]);
  });

  it('[F10] an icon kept in another file is listed by its address, with nothing asked for', async () => {
    show('<svg width="4" height="4"><use xlink:href="/x/icons.svg#heart"/></svg>');
    const { images } = await scan();
    expect(images.map((image) => [image.source, urls(image)])).toEqual([
      ['sprite', [at('/x/icons.svg#heart')]],
    ]);
    expect(
      performance.getEntriesByType('resource').some(({ name }) => name.includes('icons')),
    ).toBe(false);
  });
});

describe('hidden on the page', () => {
  const only = (html: string): Element => {
    show(html);
    const found = box.querySelector('.me');
    if (found === null) throw new Error('nothing to look at');
    return found;
  };
  const SIZE = 'display:inline-block;width:20px;height:20px';

  it.each([
    ['display: none', `<b class="me" style="display:none">.</b>`],
    ['visibility', `<b class="me" style="${SIZE};visibility:hidden">.</b>`],
    ['no size', `<b class="me"></b>`],
    ['left of the page', `<b class="me" style="${SIZE};position:absolute;left:-99px">.</b>`],
    [
      'another slide of a carousel',
      `<p style="width:20px;overflow:hidden;white-space:nowrap;font-size:0"><b style="${SIZE}">.</b><b class="me" style="${SIZE}">.</b></p>`,
    ],
    [
      'folded away',
      `<p style="height:0;overflow:clip;margin:0"><b class="me" style="${SIZE}">.</b></p>`,
    ],
  ])('[F10] %s', (_what, html) => {
    expect(isHidden(only(html))).toBe(true);
  });

  it.each([
    ['in plain sight', `<b class="me" style="${SIZE}">.</b>`],
    ['transparent for now', `<b class="me" style="${SIZE};opacity:0">.</b>`],
    ['far down the page', `<b class="me" style="${SIZE};position:absolute;top:9000px">.</b>`],
    [
      'where the user can scroll to',
      `<p style="width:20px;overflow:auto;white-space:nowrap;font-size:0"><b style="${SIZE}">.</b><b class="me" style="${SIZE}">.</b></p>`,
    ],
  ])('[F10] visible: %s', (_what, html) => {
    expect(isHidden(only(html))).toBe(false);
  });
});

describe('limits', () => {
  it('[F10] stops when its time is up and says how much it saw', async () => {
    show('<i></i>'.repeat(400) + '<img src="/x/last.png">');
    const now = vi.spyOn(performance, 'now');
    let clock = 0;
    now.mockImplementation(() => (clock += 1));
    try {
      const { images, coverage } = await scan({ budgetMs: 50 });
      expect(coverage.ended).toBe('time');
      expect(coverage.elements).toBeLessThan(coverage.total);
      expect(images).toEqual([]);
    } finally {
      now.mockRestore();
    }
  });

  it('[F10] lets the page work in between, and hands images over in batches', async () => {
    show('<img src="/x/a.png">'.repeat(1_200));
    let turns = 0;
    const timer = setInterval(() => (turns += 1), 0);
    const { images, batches, coverage } = await scan({ sliceMs: 1 });
    clearInterval(timer);
    expect(images).toHaveLength(1_200);
    expect(batches).toBe(3);
    expect(coverage.ended).toBe('done');
    expect(turns).toBeGreaterThan(0);
  });

  it('[F10] no more images than the limit, and says so', async () => {
    show('<img src="/x/a.png">'.repeat(30));
    const { images, coverage } = await scan({ images: 10 });
    expect(images).toHaveLength(10);
    expect(coverage.ended).toBe('images');
  });

  it('[F10] an image the page holds that is too large is listed without its contents', async () => {
    show(`<img src="${PNG}"><img src="${PNG}">`);
    const { images } = await scan({ inlineChars: PNG.length + 10 });
    expect(images[0]?.tooLarge).toBeUndefined();
    expect(images[1]).toMatchObject({ tooLarge: true });
    expect(images[1]?.addresses[0]?.url).toHaveLength(100);
  });

  it('[F10] stopped, it hands over nothing more', async () => {
    show('<img src="/x/a.png">'.repeat(2_000));
    const stop = new AbortController();
    let count = 0;
    const done = scanPage((some) => (count += some.length), stop.signal, { sliceMs: 0 });
    stop.abort();
    await done;
    expect(count).toBe(0);
  });
});
