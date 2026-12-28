// The panel's side of a page's images (SRS F10; docs/DESIGN.md §4.3, §9.7): the list a scan fills, over
// a stand-in for the page's helper, and saving the images chosen, with the real ZIP worker, IndexedDB
// and drawing. The end-to-end tests use a real page and its real helper.
import { describe, expect, it, vi } from 'vitest';
import { PageImages, type PageImagesDeps, type PageScan } from '../../src/app/page-images';
import type { PageImagesStart } from '../../src/app/product-images';
import type { SiteAsk } from '../../src/app/site-access';
import { FoundImages, type FoundImage } from '../../src/core/images/found';
import type { InlineImage } from '../../src/core/images/inline';
import type { Outcome } from '../../src/core/net/limiter';
import { clampSettings, type Settings } from '../../src/core/settings/schema';
import { imageSize } from '../../src/core/images/size';
import type { Rewrite } from '../../src/core/images/url-rules';
import { getJob } from '../../src/db/jobs';
import { drawingSize } from '../../src/panel/dom/svg';
import type { HelperEvents } from '../../src/platform/helper';
import { STRINGS } from '../../src/shared/strings';
import { SAMPLES } from '../samples/images';
import {
  closePanel,
  file,
  imageJobs,
  jpegOf,
  open,
  reportOf,
  zipsOf,
  type Panel,
  type SavedFile,
} from './image-support';
import { stopped, testDb } from './support';

const PAGE = 'https://page.test';
const URL_OF_PAGE = `${PAGE}/look?a=1`;
const SVG = 'xmlns="http://www.w3.org/2000/svg"';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const COVERAGE = { elements: 9, total: 9, ended: 'done', frames: 0, canvases: 0, closed: 0 };

const img = (url: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  source: 'img',
  addresses: [{ url }],
  hidden: false,
  ...more,
});
const drawing = (svg: string): Record<string, unknown> => ({
  source: 'svg',
  addresses: [],
  hidden: false,
  svg,
});

describe('the list a scan fills', () => {
  interface Asked {
    tabId: number;
    events: HelperEvents;
    sent: Record<string, unknown>[];
    closed: boolean;
  }

  /** The panel's lists over made-up tabs. */
  function lists(deps: Partial<PageImagesDeps> = {}) {
    const tabs: Asked[] = [];
    const pages = new PageImages({
      access: { hasEnded: () => false },
      sites: { list: () => [] },
      drawingSize,
      silenceMs: 5_000,
      open: (tabId, events) => {
        const tab: Asked = { tabId, events, sent: [], closed: false };
        tabs.push(tab);
        return Promise.resolve({
          kind: 'open',
          port: {
            send: (message) => void tab.sent.push(message),
            close: () => {
              tab.closed = true;
            },
          },
        });
      },
      ...deps,
    });
    const say = (tab: Asked, message: Record<string, unknown>): void =>
      tab.events.message({
        id: tab.sent.findLast(({ type }) => type === 'scan')?.['id'],
        ...message,
      });
    /** A whole scan of a page with these images. */
    const scan = async (tabId: number, ...images: unknown[]): Promise<Asked> => {
      await pages.scan(tabId);
      const tab = tabs.findLast((one) => one.tabId === tabId);
      if (tab === undefined) throw new Error('no helper was asked for');
      say(tab, { type: 'page', url: URL_OF_PAGE, title: 'Look' });
      say(tab, { type: 'images', images });
      say(tab, { type: 'done', coverage: COVERAGE });
      return tab;
    };
    const now = (tabId = 1): PageScan => {
      const found = pages.of(tabId);
      if (found === null) throw new Error('no list');
      return found;
    };
    return { pages, tabs, say, scan, now };
  }

  it('[F10] [D13] fills while the page answers, and says which page it was, and when', async () => {
    const { pages, tabs, say, now } = lists();
    const seen: string[] = [];
    pages.follow(() => seen.push(pages.of(1)?.state ?? 'none'));
    await pages.scan(1);
    const [tab] = tabs;
    if (tab === undefined) throw new Error('no helper');
    expect(now()).toMatchObject({ state: 'scanning', images: [] });
    say(tab, { type: 'page', url: URL_OF_PAGE, title: 'Look' });
    say(tab, { type: 'images', images: [img(`${PAGE}/a.png`)] });
    expect(now()).toMatchObject({
      state: 'scanning',
      url: URL_OF_PAGE,
      origin: PAGE,
      title: 'Look',
    });
    expect(now().images).toHaveLength(1);
    say(tab, { type: 'images', images: [img(`${PAGE}/b.png`)] });
    say(tab, { type: 'done', coverage: COVERAGE });
    expect(now()).toMatchObject({ state: 'done', coverage: COVERAGE, changed: false });
    expect(now().images.map(({ url }) => url)).toEqual([`${PAGE}/a.png`, `${PAGE}/b.png`]);
    expect(seen[0]).toBe('scanning');
    expect(seen.at(-1)).toBe('done');
  });

  it('[F10] says "Page changed" and keeps the list until the user scans again', async () => {
    const { pages, scan, now, tabs } = lists();
    const tab = await scan(1, img(`${PAGE}/a.png`));
    tab.events.message({ type: 'moved' });
    expect(now()).toMatchObject({ changed: true });
    expect(now().images).toHaveLength(1);
    // The page is left altogether.
    tab.events.closed();
    expect(now()).toMatchObject({ state: 'done', changed: true });
    expect(now().images).toHaveLength(1);
    await scan(1, img(`${PAGE}/b.png`), img(`${PAGE}/c.png`));
    expect(tabs).toHaveLength(2);
    expect(now()).toMatchObject({ changed: false });
    expect(now().images).toHaveLength(2);
    pages.close();
  });

  it('[F10] answers to an earlier scan change nothing', async () => {
    const { pages, tabs, say, now } = lists();
    await pages.scan(1);
    await pages.scan(1);
    const [tab] = tabs;
    if (tab === undefined) throw new Error('no helper');
    expect(tabs).toHaveLength(1);
    const [first, second] = tab.sent.map(({ id }) => id);
    say(tab, { type: 'page', url: URL_OF_PAGE, title: '', id: second });
    say(tab, { type: 'images', images: [img(`${PAGE}/old.png`)], id: first });
    say(tab, { type: 'done', coverage: COVERAGE, id: first });
    expect(now()).toMatchObject({ state: 'scanning', images: [] });
  });

  it('[F10] each tab has a list of its own; a closed tab’s goes, and only the last few stay', async () => {
    const { pages, scan } = lists();
    const first = await scan(1, img(`${PAGE}/a.png`));
    await scan(2);
    pages.forget(1);
    expect(pages.of(1)).toBeNull();
    expect(first.closed).toBe(true);
    expect(pages.of(2)?.state).toBe('done');
    for (const tabId of [3, 4, 5, 6, 7]) await scan(tabId);
    expect([2, 3, 7].map((tabId) => pages.of(tabId) === null)).toEqual([true, false, false]);
  });

  it('[F10] a page Chrome keeps us out of, one of the disk, and one that never answers', async () => {
    const refused = lists({ open: () => Promise.resolve({ kind: 'refused' }) });
    await refused.pages.scan(1);
    expect(refused.now()).toMatchObject({ state: 'failed', why: 'refused' });

    const local = lists();
    await local.pages.scan(1);
    local.say(local.tabs[0] as Asked, { type: 'page', url: 'file:///C:/a.html', title: '' });
    expect(local.now()).toMatchObject({ state: 'failed', why: 'refused' });

    const silent = lists({ silenceMs: 20 });
    await silent.pages.scan(1);
    await vi.waitFor(() =>
      expect(silent.now()).toMatchObject({ state: 'failed', why: 'no-answer' }),
    );
    expect(silent.tabs[0]?.sent.at(-1)).toEqual({ type: 'stop' });
    // What came before the silence is kept, and nobody says the page was read to its end.
    await silent.pages.scan(1);
    const [tab] = silent.tabs;
    if (tab === undefined) throw new Error('no helper');
    silent.say(tab, { type: 'page', url: URL_OF_PAGE, title: '' });
    silent.say(tab, { type: 'images', images: [img(`${PAGE}/a.png`)] });
    await vi.waitFor(() => expect(silent.now()).toMatchObject({ state: 'done', coverage: null }));
  });

  it('[F10] [D55] choosing on the page: the list before stays until something else was read', async () => {
    const { pages, scan, say, now } = lists({ silenceMs: 30 });
    const tab = await scan(1, img(`${PAGE}/a.png`));
    const steps: (string | undefined)[] = [];
    pages.follow(() => steps.push(pages.stepOf(1)?.kind));
    await pages.scan(1, { by: 'element' });
    expect(tab.sent.at(-1)).toMatchObject({
      type: 'scan',
      scroll: false,
      within: { by: 'element', words: { hint: expect.stringMatching(/Esc/) } },
    });
    expect(pages.stepOf(1)).toEqual({ kind: 'choosing', by: 'element', ready: false });
    say(tab, { type: 'choosing' });
    expect(pages.stepOf(1)).toEqual({ kind: 'choosing', by: 'element', ready: true });
    // The user may take as long as they like.
    await new Promise((wait) => setTimeout(wait, 60));
    expect(pages.stepOf(1)?.kind).toBe('choosing');
    pages.press(1, 'ArrowUp');
    expect(tab.sent.at(-1)).toEqual({ type: 'key', key: 'ArrowUp' });
    pages.press(1, 'Escape');
    expect(tab.sent.at(-1)).toEqual({ type: 'stop' });
    expect(pages.stepOf(1)).toBeNull();
    // Too late: it was called off.
    say(tab, { type: 'page', url: URL_OF_PAGE, title: '', within: { by: 'element', name: 'ul' } });
    expect(now().images).toHaveLength(1);
    expect(now().within).toEqual({ by: 'page' });

    // Called off on the page itself.
    await pages.scan(1, { by: 'area' });
    say(tab, { type: 'choosing' });
    say(tab, { type: 'cancelled' });
    expect(pages.stepOf(1)).toBeNull();
    expect(now().images).toHaveLength(1);

    await pages.scan(1, { by: 'element' });
    say(tab, { type: 'choosing' });
    say(tab, {
      type: 'page',
      url: URL_OF_PAGE,
      title: '',
      within: { by: 'element', name: 'ul#a' },
    });
    say(tab, { type: 'done', coverage: COVERAGE });
    expect(pages.stepOf(1)).toBeNull();
    expect(now()).toMatchObject({
      state: 'done',
      within: { by: 'element', name: 'ul#a' },
      images: [],
    });
    expect(steps).toContain('choosing');
  });

  it('[F10] a selector that isn’t one, a page that says nothing, and one that goes: each is said', async () => {
    const { pages, tabs, say, scan, now } = lists({ silenceMs: 30 });
    const tab = await scan(1, img(`${PAGE}/a.png`));
    await pages.scan(1, { by: 'selector', selector: 'p >', scroll: true });
    expect(tab.sent.at(-1)).toMatchObject({
      within: { by: 'selector', selector: 'p >' },
      scroll: true,
    });
    say(tab, { type: 'bad-selector' });
    expect(pages.stepOf(1)).toEqual({ kind: 'failed', why: 'bad-selector' });
    expect(now().images).toHaveLength(1);

    await pages.scan(1, { by: 'area' });
    await vi.waitFor(() => expect(pages.stepOf(1)).toEqual({ kind: 'failed', why: 'no-answer' }));
    expect(tab.sent.at(-1)).toEqual({ type: 'stop' });
    expect(now().images).toHaveLength(1);

    await pages.scan(1, { by: 'area' });
    say(tab, { type: 'choosing' });
    tab.events.closed();
    expect(pages.stepOf(1)).toBeNull();
    expect(now()).toMatchObject({ state: 'done', changed: true });
    expect(tabs).toHaveLength(1);

    const refused = lists({ open: () => Promise.resolve({ kind: 'refused' }) });
    await refused.pages.scan(1, { by: 'element' });
    expect(refused.pages.stepOf(1)).toEqual({ kind: 'failed', why: 'refused' });
    expect(refused.pages.of(1)).toBeNull();
  });

  it('[F10] scrolling first: how far it is, waiting without an end, and what ended it', async () => {
    const { pages, scan, say, now } = lists({ silenceMs: 40 });
    const tab = await scan(1);
    await pages.scan(1, { by: 'page', scroll: true });
    expect(pages.stepOf(1)).toEqual({ kind: 'scrolling', screens: 0, waiting: false });
    say(tab, { type: 'scrolling', screens: 4, waiting: false });
    expect(pages.stepOf(1)).toEqual({ kind: 'scrolling', screens: 4, waiting: false });
    // The tab isn't shown: that isn't the page not answering.
    say(tab, { type: 'scrolling', screens: 4, waiting: true });
    await new Promise((wait) => setTimeout(wait, 80));
    expect(pages.stepOf(1)).toEqual({ kind: 'scrolling', screens: 4, waiting: true });
    pages.enough(1);
    expect(tab.sent.at(-1)).toEqual({ type: 'enough' });
    say(tab, { type: 'scrolled', screens: 5, ended: 'stopped' });
    say(tab, { type: 'page', url: URL_OF_PAGE, title: '' });
    say(tab, { type: 'done', coverage: COVERAGE });
    expect(now()).toMatchObject({ state: 'done', scrolled: { screens: 5, ended: 'stopped' } });
    // Not said again of a list that was made without it.
    await scan(1);
    expect(now().scrolled).toBeNull();
  });

  it('[F10] asks the page about a rule’s selectors once, and a page that is gone matches none', async () => {
    const { pages, scan } = lists({ silenceMs: 30 });
    const tab = await scan(1);
    const answer = (found: unknown): void =>
      tab.events.message({ type: 'matches', id: tab.sent.at(-1)?.['id'], found });
    const first = pages.matching(1, ['.a', '.b', '.a']);
    expect(tab.sent.at(-1)).toMatchObject({ type: 'matches', selectors: ['.a', '.b'] });
    answer([true, false]);
    expect(await first).toEqual([true, false, true]);
    const asked = tab.sent.length;
    expect(await pages.matching(1, ['.b', '.a'])).toEqual([false, true]);
    expect(tab.sent).toHaveLength(asked);
    // Nonsense, no answer, and no page: nothing matches, and nothing waits for ever.
    const odd = pages.matching(1, ['.c']);
    answer('yes');
    expect(await odd).toEqual([false]);
    expect(await pages.matching(1, ['.d'])).toEqual([false]);
    const last = pages.matching(1, ['.e', '.a']);
    tab.events.closed();
    expect(await last).toEqual([false, true]);
    expect(await pages.matching(9, ['.a'])).toEqual([false]);
  });

  it('[F10] tries one address for a URL rule: an image with its size, or nothing', async () => {
    const asked: string[] = [];
    const { pages } = lists({
      request: (url) => {
        asked.push(url);
        return Promise.resolve(
          url.endsWith('a.png')
            ? file(SAMPLES.png as Uint8Array<ArrayBuffer>, 'image/png')
            : url.endsWith('page')
              ? file(new TextEncoder().encode('<html>') as Uint8Array<ArrayBuffer>, 'text/html')
              : ({ kind: 'not-available', status: 404, poweredBy: null } as Outcome),
        );
      },
    });
    const { signal } = new AbortController();
    expect(await pages.tryAddress(`${PAGE}/a.png`, PAGE, signal)).toEqual({
      type: 'png',
      size: imageSize(SAMPLES.png, 'png'),
      bytes: SAMPLES.png.byteLength,
    });
    expect(await pages.tryAddress(`${PAGE}/page`, PAGE, signal)).toBeNull();
    expect(await pages.tryAddress(`${PAGE}/b.png`, PAGE, signal)).toBeNull();
    expect(asked).toHaveLength(3);
  });

  it('[F10] measures only when asked, only what it may read, one request each', async () => {
    const asked: string[] = [];
    const { pages, scan, now } = lists({
      sites: { list: () => ['https://granted.test'] },
      request: (url) => {
        asked.push(url);
        return Promise.resolve(
          url.endsWith('broken.png')
            ? ({ kind: 'not-available', status: 404, poweredBy: null } as Outcome)
            : url.endsWith('.svg')
              ? file(
                  new TextEncoder().encode(
                    `<svg ${SVG} width="30" height="20"/>`,
                  ) as Uint8Array<ArrayBuffer>,
                  'image/svg+xml',
                )
              : file(SAMPLES.png as Uint8Array<ArrayBuffer>, 'image/png'),
        );
      },
    });
    await scan(
      1,
      img(`${PAGE}/a.png`),
      img(`${PAGE}/known.png`, {
        addresses: [{ url: `${PAGE}/known.png`, width: 5, height: 4 }],
      }),
      img(`${PAGE}/broken.png`),
      img(`${PAGE}/d.svg`),
      img('https://granted.test/b.png'),
      img('https://elsewhere.test/c.png'),
      img(GIF),
      drawing(`<svg ${SVG} width="7" height="3"/>`),
    );
    expect(asked).toEqual([]);
    const { images, origin } = now();
    expect(images.map((image) => pages.canRead(image, origin))).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
    ]);
    await pages.measure(1, new Set(images.map(({ key }) => key)));
    expect(asked.toSorted()).toEqual([
      'https://granted.test/b.png',
      `${PAGE}/a.png`,
      `${PAGE}/broken.png`,
      `${PAGE}/d.svg`,
    ]);
    const png = imageSize(SAMPLES.png, 'png');
    expect(now().measuring).toBeNull();
    expect(now().images.map(({ width, height }) => [width, height])).toEqual([
      [png?.width, png?.height],
      [5, 4],
      [undefined, undefined],
      [30, 20],
      [png?.width, png?.height],
      [undefined, undefined],
      [1, 1],
      [7, 3],
    ]);
  });

  it('[F10] measuring can be stopped; what it learned stays', async () => {
    let letGo = (): void => undefined;
    const waiting = new Promise<void>((done) => (letGo = done));
    const { pages, scan, now } = lists({
      request: async (url) => {
        if (!url.endsWith('1.png')) await waiting;
        return file(SAMPLES.png as Uint8Array<ArrayBuffer>, 'image/png');
      },
    });
    await scan(1, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => img(`${PAGE}/${n}.png`)));
    const measured = pages.measure(1, new Set(now().images.map(({ key }) => key)));
    await vi.waitFor(() => expect(now().measuring?.done).toBe(1));
    pages.stopMeasuring(1);
    expect(now().measuring).toBeNull();
    letGo();
    await measured;
    expect(now().images.filter(({ width }) => width !== undefined)).toHaveLength(1);
  });

  it('[F10] [D32] an image only the page has: from the helper, else in the page’s own world', async () => {
    const inPage = vi.fn(() => Promise.resolve({ kind: 'read' as const, value: GIF as unknown }));
    const { pages, scan } = lists({ inPage: inPage as unknown as PageImagesDeps['inPage'] });
    const blob = `blob:${PAGE}/1`;
    const tab = await scan(1, img(blob));
    const { signal } = new AbortController();
    const answered = (message: Record<string, unknown>): void =>
      tab.events.message({ id: tab.sent.at(-1)?.['id'], ...message });

    const first = pages.readBlob(blob, signal);
    expect(tab.sent.at(-1)).toMatchObject({ type: 'blob', url: blob });
    answered({ type: 'blob', data: GIF });
    expect(await first).toMatchObject({ contentType: 'image/gif' });
    expect(inPage).not.toHaveBeenCalled();

    const large = pages.readBlob(blob, signal);
    answered({ type: 'no-blob', why: 'too-large' });
    expect(await large).toBe('too-large');

    const second = pages.readBlob(blob, signal);
    answered({ type: 'no-blob', why: 'gone' });
    expect(await second).toMatchObject({ contentType: 'image/gif' });
    expect(inPage).toHaveBeenCalledTimes(1);

    // Never one of this page's, and none once the page has gone.
    expect(await pages.readBlob(`blob:${PAGE}/other`, signal)).toBe('gone');
    const last = pages.readBlob(blob, signal);
    tab.events.closed();
    expect(await last).toBe('gone');
    expect(await pages.readBlob(blob, signal)).toBe('gone');
    expect(inPage).toHaveBeenCalledTimes(1);
  });
});

describe('saving images of a page (SRS F10, F11)', () => {
  const test = testDb();
  const { openPanel } = imageJobs(test);

  function foundIn(...batch: unknown[]): FoundImage[] {
    const found = new FoundImages(PAGE);
    found.add(batch);
    return found.list();
  }

  async function save(
    panel: Panel,
    images: readonly FoundImage[],
    settings: Partial<Settings> = {},
    some: Partial<PageImagesStart> = {},
  ): Promise<string> {
    const page = { url: URL_OF_PAGE, title: 'Look', at: Date.now() };
    const result = await panel.images.startPage(
      { page, images, agreed: false, ...some },
      clampSettings({ notifyWhenFinished: false, ...settings }),
    );
    if (result.kind !== 'running') throw new Error(`the job did not start: ${result.kind}`);
    const jobs = await test.db.getAllFromIndex('jobs', 'storeKey', 'page.test');
    const job = jobs.toSorted((a, b) => b.createdAt - a.createdAt)[0];
    if (job === undefined) throw new Error('no job');
    return job.id;
  }
  const text = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);
  const svgFile = (inside: string): Outcome =>
    file(
      new TextEncoder().encode(
        `<svg ${SVG} viewBox="0 0 4 2">${inside}</svg>`,
      ) as Uint8Array<ArrayBuffer>,
      'image/svg+xml',
    );

  it('[F10] [F11] a ZIP with every kind of image a page has, in the page’s order', async () => {
    const readBlob = vi.fn((): Promise<InlineImage> =>
      Promise.resolve({ bytes: SAMPLES.png as Uint8Array<ArrayBuffer>, contentType: 'image/png' }),
    );
    const panel = openPanel(
      (url) =>
        url.endsWith('.svg') ? svgFile('<script>1</script><rect onclick="1"/>') : file(jpegOf(url)),
      { readBlob },
    );
    const id = await save(
      panel,
      foundIn(
        img(`${PAGE}/a.png`, { alt: 'Coat' }),
        img(GIF),
        drawing(`<svg ${SVG}><script>1</script><circle r="2"/></svg>`),
        img(`${PAGE}/logo.svg`),
        img(`blob:${PAGE}/1`, { hidden: true }),
      ),
    );
    const job = await stopped(test.db, id);
    expect(job).toMatchObject({
      type: 'page-images',
      storeKey: 'page.test',
      state: 'completed',
      progress: { done: 5, total: 5 },
    });
    expect(panel.asked.toSorted()).toEqual([`${PAGE}/a.png`, `${PAGE}/logo.svg`]);
    expect(readBlob).toHaveBeenCalledTimes(1);
    const [zip] = zipsOf(panel.saved);
    expect(zip?.name).toMatch(/^StoreScan\/page\.test\/[\d_-]+_images-page\//);
    const { files, manifest } = await open(zip as SavedFile);
    expect([...files.keys()].toSorted()).toEqual([
      'a.jpg',
      'image-2.gif',
      'image-3.svg',
      'image-5.png',
      'logo.svg',
    ]);
    // What is saved is the cleaned drawing, whether the page or the server had it.
    expect(text(files.get('image-3.svg'))).toContain('<circle r="2"');
    expect(text(files.get('logo.svg'))).toContain('<rect');
    for (const name of ['image-3.svg', 'logo.svg']) {
      expect(text(files.get(name))).not.toMatch(/script|onclick/);
    }
    expect(manifest.map((row) => [row['Image'], row['File'], row['Hidden on page']])).toEqual(
      expect.arrayContaining([
        ['1', 'a.jpg', 'no'],
        ['5', 'image-5.png', 'yes'],
      ]),
    );
    expect(await reportOf(panel.saved)).toContain(URL_OF_PAGE);
  });

  it('[F11] [D24] drawings as pictures: 1,024 wide without a size of their own', async () => {
    const panel = openPanel(() => svgFile('<rect width="4" height="2" fill="red"/>'));
    const images = foundIn(
      drawing(`<svg ${SVG} width="24" height="12"><rect width="9" height="9"/></svg>`),
      img(`${PAGE}/wide.svg`),
    );
    await stopped(test.db, await save(panel, images, { imageFormat: 'png' }));
    const { files } = await open(zipsOf(panel.saved)[0] as SavedFile);
    const sizes = Object.fromEntries(
      [...files].map(([path, bytes]) => [path, imageSize(bytes as Uint8Array<ArrayBuffer>, 'png')]),
    );
    expect(sizes).toEqual({
      'image-1.png': { width: 24, height: 12 },
      'wide.png': { width: 1024, height: 512 },
    });
  });

  it('[F10] icons of one file: one request, a file each, with nothing of the others', async () => {
    const panel = openPanel(() =>
      svgFile(
        '<symbol id="cart"><path d="M1 1"/></symbol><symbol id="heart"><path d="M2 2"/></symbol>',
      ),
    );
    const sprite = (id: string) => img(`${PAGE}/icons.svg#${id}`, { source: 'sprite' });
    const id = await save(panel, foundIn(sprite('cart'), sprite('heart'), sprite('gone')));
    expect(await stopped(test.db, id)).toMatchObject({ state: 'completed_with_gaps' });
    expect(panel.asked).toEqual([`${PAGE}/icons.svg`]);
    const { files, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect([...files.keys()].toSorted()).toEqual(['icons-cart.svg', 'icons-heart.svg']);
    expect(text(files.get('icons-cart.svg'))).toContain('M1 1');
    expect(text(files.get('icons-cart.svg'))).not.toContain('M2 2');
    expect(manifest.find(({ Status }) => Status === 'failed')?.['Note']).toBe(
      'SVG refused: it can’t be read as a drawing',
    );
  });

  it('[F10] images that refuse, or whose page has gone, are listed with why; the rest is saved', async () => {
    const answers: Record<string, Outcome> = {
      '/private.png': { kind: 'password' } as unknown as Outcome,
      '/guarded.png': { kind: 'refused', status: 403, poweredBy: null } as unknown as Outcome,
      '/entities.svg': file(
        new TextEncoder().encode(
          `<!DOCTYPE svg [<!ENTITY a "b">]><svg ${SVG}>&a;</svg>`,
        ) as Uint8Array<ArrayBuffer>,
        'image/svg+xml',
      ),
    };
    const panel = openPanel((url) => answers[new URL(url).pathname] ?? file(jpegOf(url)));
    const images = foundIn(
      img(`${PAGE}/private.png`),
      img(`${PAGE}/guarded.png`),
      img(`${PAGE}/entities.svg`),
      img(`blob:${PAGE}/1`),
      img(`${PAGE}/fine.png`),
      img('https://elsewhere.test/a.png'),
    );
    const job = await stopped(test.db, await save(panel, images));
    expect(job.state).toBe('completed_with_gaps');
    const { manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(
      Object.fromEntries(manifest.map((row) => [row['Image'], `${row['Status']}: ${row['Note']}`])),
    ).toEqual({
      '1': 'failed: needs your sign-in to this site',
      '2': 'failed: the site blocks downloads from outside its pages',
      '3': 'failed: SVG refused: declares entities',
      '4': 'failed: no longer available on the page',
      '5': 'saved: ',
      '6': 'skipped: on another site',
    });
    expect(panel.asked.some((url) => url.includes('elsewhere'))).toBe(false);
  });

  it('[F10] [S6] a bot check on one site ends what is asked of that site, not the job', async () => {
    const panel = openPanel((url) =>
      url.startsWith(PAGE) ? ({ kind: 'challenge' } as unknown as Outcome) : file(jpegOf(url)),
    );
    const cdn = 'https://cdn.shopify.com/s/files/1/a.png';
    const images = foundIn(
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => img(`${PAGE}/${n}.png`)),
      img(cdn),
    );
    const job = await stopped(test.db, await save(panel, images));
    expect(job.state).toBe('completed_with_gaps');
    expect((await open(zipsOf(panel.saved)[0] as SavedFile)).paths).toEqual(['a.jpg']);
    expect(panel.asked.filter((url) => url.startsWith(PAGE)).length).toBeLessThan(9);
  });

  it('[F10] [F11] the same bytes from two addresses are saved once, whatever the setting says', async () => {
    const panel = openPanel(() => file(jpegOf('same')));
    await stopped(
      test.db,
      await save(panel, foundIn(img(`${PAGE}/a.png`), img(`${PAGE}/b.png`)), {
        duplicateImages: 'everyFolder',
      }),
    );
    const { files, manifest } = await open(zipsOf(panel.saved)[0] as SavedFile);
    expect(files.size).toBe(1);
    expect(new Set(manifest.map(({ File }) => File)).size).toBe(1);
    expect(manifest).toHaveLength(2);
  });

  it('[F11] images on other sites are asked about, then read like the page’s own', async () => {
    const used: SiteAsk[] = [];
    const panel = openPanel(undefined, {
      sites: {
        use: (ask, _job, begin) => {
          used.push(ask);
          return begin();
        },
        readable: (origins) => Promise.resolve(new Set(origins)),
        follow: () => () => undefined,
      },
    });
    const ask: SiteAsk = {
      origins: ['https://elsewhere.test'],
      mine: new Set(['https://elsewhere.test']),
      granted: Promise.resolve(true),
    };
    const id = await save(
      panel,
      foundIn(img('https://elsewhere.test/a.png'), img(`${PAGE}/b.png`)),
      {},
      { sites: { ask, remember: false } },
    );
    expect(await stopped(test.db, id)).toMatchObject({ state: 'completed' });
    expect(used).toEqual([ask]);
    expect((await open(zipsOf(panel.saved)[0] as SavedFile)).paths.toSorted()).toEqual([
      'a.jpg',
      'b.jpg',
    ]);
  });

  describe('with URL rules', () => {
    const GONE = { kind: 'not-available', status: 404, poweredBy: null } as Outcome;
    const rewrite = (url: string, id = 'big'): Rewrite => ({ url, id, name: id });
    const small = (n: number): string => `${PAGE}/${n}-1x1.png`;
    const large = (n: number): string => `${PAGE}/${n}.png`;
    const numbers = [1, 2, 3, 4, 5, 6, 7, 8];
    const all = (): FoundImage[] => foundIn(...numbers.map((n) => img(small(n))));
    const rules = new Map(numbers.map((n) => [small(n), rewrite(large(n))]));
    const rowsOfZip = async (panel: Panel): Promise<Record<string, string>[]> =>
      (await open(zipsOf(panel.saved).at(-1) as SavedFile)).manifest;

    it('[F10] saves from the address the rule made; where that has no image, from the page’s own', async () => {
      const panel = openPanel((url) =>
        url === large(5)
          ? GONE
          : url === large(6)
            ? file(new TextEncoder().encode('<html>') as Uint8Array<ArrayBuffer>, 'text/html')
            : file(jpegOf(url)),
      );
      const id = await save(panel, all(), {}, { rewrites: rules });
      expect(await stopped(test.db, id)).toMatchObject({ state: 'completed' });
      expect(panel.asked.toSorted()).toEqual(
        [...numbers.map(large), small(5), small(6)].toSorted(),
      );
      const { files } = await open(zipsOf(panel.saved)[0] as SavedFile);
      expect(text(files.get('1-1x1.jpg'))).toContain(large(1));
      expect(text(files.get('5-1x1.jpg'))).toContain(small(5));
      const rows = await rowsOfZip(panel);
      expect(rows.map((row) => [row['Rewritten URL'], row['URL rule'], row['Note']])).toEqual(
        numbers.map((n) => [
          large(n),
          'big',
          n === 5 || n === 6 ? STRINGS.images.manifest.notRewritten.failed : '',
        ]),
      );
      const report = await reportOf(panel.saved);
      expect(report).toContain(STRINGS.images.report.rewritten(6));
      expect(report).toContain(STRINGS.images.report.notRewritten(2));
    });

    it('[F10] a rule that doesn’t work costs one request, not one for each image', async () => {
      let letGo = (): void => undefined;
      const held = new Promise<void>((done) => (letGo = done));
      const panel = openPanel(async (url) => {
        if (url.includes('1x1')) return file(jpegOf(url));
        await held;
        return GONE;
      });
      const id = await save(panel, all(), {}, { rewrites: rules });
      // The others wait for the first to show whether it works.
      await vi.waitFor(() => expect(panel.asked).toHaveLength(1));
      await new Promise((wait) => setTimeout(wait, 50));
      expect(panel.asked).toHaveLength(1);
      letGo();
      expect(await stopped(test.db, id)).toMatchObject({ state: 'completed' });
      expect(panel.asked.filter((url) => !url.includes('1x1'))).toHaveLength(1);
      expect(panel.asked).toHaveLength(1 + numbers.length);
      const notes = (await rowsOfZip(panel)).map(({ Note }) => Note);
      const { failed, dropped } = STRINGS.images.manifest.notRewritten;
      expect(notes.filter((note) => note === failed)).toHaveLength(1);
      expect(notes.filter((note) => note === dropped)).toHaveLength(numbers.length - 1);
    });

    it('[F10] an original over 100 MB is left for the page’s own; the rule still works for the rest', async () => {
      const panel = openPanel((url) =>
        url === large(1) ? ({ kind: 'too-large' } as unknown as Outcome) : file(jpegOf(url)),
      );
      const id = await save(panel, all(), {}, { rewrites: rules });
      expect(await stopped(test.db, id)).toMatchObject({ state: 'completed' });
      expect(panel.asked.toSorted()).toEqual([...numbers.map(large), small(1)].toSorted());
    });

    it('[F10] [D49] what was learned of a rule is still known after the panel was closed', async () => {
      const panel = openPanel((url, signal) =>
        url.includes('1x1')
          ? new Promise<Outcome>((resolve) =>
              signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
            )
          : GONE,
      );
      const id = await save(panel, all(), {}, { rewrites: rules });
      await vi.waitFor(async () =>
        expect((await getJob(test.db, id))?.cursor).toMatchObject({ dropped: ['big'] }),
      );
      await closePanel(test, panel);
      const next = openPanel();
      await next.images.resume(id);
      expect(await stopped(test.db, id)).toMatchObject({ state: 'completed' });
      expect(next.asked.toSorted()).toEqual(numbers.map(small));
    });

    it('[F10] [F11] a rule that leads to another site needs access to it, and never costs the image', async () => {
      const elsewhere = 'https://big.test/a.png';
      const own = foundIn(img(`${PAGE}/a.png`));
      const made = new Map([[`${PAGE}/a.png`, rewrite(elsewhere)]]);
      const without = openPanel();
      await stopped(test.db, await save(without, own, {}, { rewrites: made }));
      expect(without.asked).toEqual([`${PAGE}/a.png`]);

      const ask: SiteAsk = {
        origins: ['https://big.test'],
        mine: new Set(),
        granted: Promise.resolve(true),
      };
      const sites = { sites: { ask, remember: false }, rewrites: made };
      const withAccess = openPanel(undefined, {
        sites: {
          use: (_ask, _job, begin) => begin(),
          readable: (origins) => Promise.resolve(new Set(origins)),
          follow: () => () => undefined,
        },
      });
      await stopped(test.db, await save(withAccess, own, {}, sites));
      expect(withAccess.asked).toEqual([elsewhere]);

      // Refused by the user: Chrome's own route isn't tried for an address nobody knows to work.
      const refused = openPanel();
      await stopped(test.db, await save(refused, own, {}, sites));
      expect(refused.asked).toEqual([`${PAGE}/a.png`]);
      expect(await reportOf(refused.saved)).toContain(STRINGS.images.report.notRewritten(1));
    });
  });

  it('[F11] one image is one file; above the user’s own number it asks first', async () => {
    const panel = openPanel();
    const [one] = foundIn(img(`${PAGE}/a.png`));
    if (one === undefined) throw new Error('nothing found');
    await stopped(test.db, await save(panel, [one]));
    expect(zipsOf(panel.saved)).toEqual([]);
    expect(panel.saved.some(({ name }) => name.endsWith('/a.jpg'))).toBe(true);
    const many = foundIn(...Array.from({ length: 101 }, (_, n) => img(`${PAGE}/${n}.png`)));
    const page = { url: URL_OF_PAGE, title: 'Look', at: Date.now() };
    const settings = clampSettings({ askBeforeImages: 100 });
    expect(await panel.images.startPage({ page, images: many, agreed: false }, settings)).toEqual({
      kind: 'needs-ok',
    });
  });

  it('[F10] [D49] a closed panel loses nothing the page held itself: Resume saves it', async () => {
    const answers = vi.fn(
      (_url: string, signal: AbortSignal | undefined) =>
        new Promise<Outcome>((resolve) =>
          signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' })),
        ),
    );
    const first = openPanel(answers);
    const id = await save(first, foundIn(img(`${PAGE}/a.png`), img(GIF), drawing(`<svg ${SVG}/>`)));
    await vi.waitFor(() => expect(answers).toHaveBeenCalled());
    await closePanel(test, first);
    const second = openPanel();
    await second.images.resume(id);
    expect(await stopped(test.db, id)).toMatchObject({ state: 'completed' });
    expect((await open(zipsOf(second.saved)[0] as SavedFile)).paths.toSorted()).toEqual([
      'a.jpg',
      'image-2.gif',
      'image-3.svg',
    ]);
    // The files kept for it are let go of.
    const items = (await test.db.getAll('jobItems')).filter(({ jobId }) => jobId === id);
    expect(items).toHaveLength(4);
    expect(items.filter((item) => 'held' in item)).toEqual([]);
  });

  it('[F11] "Retry failed" names the files as before, in a job of the same page', async () => {
    let there = false;
    const panel = openPanel((url) =>
      url.endsWith('b.png') && !there
        ? ({ kind: 'not-available', status: 404, poweredBy: null } as Outcome)
        : file(jpegOf(url)),
    );
    const id = await save(panel, foundIn(img(`${PAGE}/a.png`), img(`${PAGE}/b.png`)));
    await stopped(test.db, id);
    there = true;
    expect(await panel.images.retry(id, 'again')).toMatchObject({ kind: 'running' });
    const jobs = await test.db.getAllFromIndex('jobs', 'storeKey', 'page.test');
    const again = jobs.find((job) => job.id !== id);
    if (again === undefined) throw new Error('no second job');
    expect(await stopped(test.db, again.id)).toMatchObject({
      type: 'page-images',
      state: 'completed',
    });
    expect(panel.saved.some(({ name }) => /b\.jpg$|_retry\.zip$/.test(name))).toBe(true);
    expect((await getJob(test.db, again.id))?.snapshotId).toBeUndefined();
  });
});
