// Screenshots at the window's full width (SRS F12; docs/DESIGN.md §10.5, D65) with Chrome's real side
// panel, which closes for them and is opened again by a click on the icon.
import { readFile } from 'node:fs/promises';
import { expect, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { SidePanel } from '../perf/side-panel';
import { violations } from './axe';
import { pageUrl, test as base } from './extension';
import { openGallery } from './gallery';
import { clickIcon, openTab, unique } from './page-fixture';
import { pngOf } from './png';
import { GALLERY, STORES, startPageServer, type PageServer } from './server';
import {
  bands,
  launchInWindow,
  look,
  press,
  saved,
  section,
  stateOf,
  test as withTab,
} from './shots';

const S = STRINGS.screenshots;
const KEY = 'shot:full-width';

/** Everything of the extension that is there while no panel is: asked of its service worker. */
class Background {
  constructor(readonly worker: Worker) {}

  icon = (): Promise<string> => this.worker.evaluate(() => chrome.action.getBadgeText({}));
  title = (): Promise<string> => this.worker.evaluate(() => chrome.action.getTitle({}));
  hasDocument = (): Promise<boolean> => this.worker.evaluate(() => chrome.offscreen.hasDocument());
  record = (): Promise<unknown> =>
    this.worker.evaluate(async (key) => (await chrome.storage.session.get(key))[key] ?? null, KEY);

  /** The names it asks Chrome for: Playwright gives the files others. */
  async noteNames(): Promise<() => Promise<string[]>> {
    await this.worker.evaluate(() => {
      const names: string[] = [];
      Object.assign(globalThis, { shotNames: names });
      const download = chrome.downloads.download.bind(chrome.downloads);
      chrome.downloads.download = ((options: chrome.downloads.DownloadOptions) => {
        names.push(options.filename ?? '');
        return download(options);
      }) as typeof chrome.downloads.download;
    });
    return () =>
      this.worker.evaluate(() => (globalThis as unknown as { shotNames: string[] }).shotNames);
  }

  async lastFile(): Promise<string> {
    const path = await this.worker.evaluate(
      async () =>
        (await chrome.downloads.search({ orderBy: ['-startTime'], state: 'complete', limit: 1 }))[0]
          ?.filename ?? '',
    );
    return (await readFile(path)).toString('base64');
  }
}

/** A gallery page in front, and the real side panel beside it. */
class Desk {
  constructor(
    private readonly context: BrowserContext,
    readonly id: string,
    readonly server: PageServer,
  ) {}

  async open(path: string, before?: (page: Page) => Promise<void>, host: string = GALLERY) {
    const url = unique(this.server.url(host, path));
    const page = await openTab(this.context, 'about:blank');
    await before?.(page);
    await page.goto(url);
    await page.bringToFront();
    const alone = await page.evaluate(() => innerWidth);
    const click = async (): Promise<SidePanel> => {
      await clickIcon(this.context, this.id, url);
      const panel = await SidePanel.attach(this.context, pageUrl(this.id, 'panel/index.html'));
      await panel.shows('h2', S.heading);
      await panel.instrument();
      return panel;
    };
    const panel = await click();
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(alone);
    return { page, url, alone, panel, click };
  }

  /** Ticks the option, and presses: the panel is gone then. */
  async take(panel: SidePanel, button: string): Promise<void> {
    await panel.click(S.fullWidth);
    await panel.shows('#full-width-hint', S.fullWidthHint);
    // It has no time to answer.
    void panel.click(button).catch(() => undefined);
    await expect.poll(() => this.hasPanel(), { timeout: 10_000 }).toBe(false);
  }

  async hasPanel(): Promise<boolean> {
    const cdp = await this.context.browser()?.newBrowserCDPSession();
    const { targetInfos } = (await cdp?.send('Target.getTargets')) ?? { targetInfos: [] };
    await cdp?.detach();
    return targetInfos.some(({ url }) => url === pageUrl(this.id, 'panel/index.html'));
  }
}

const status = (panel: SidePanel) =>
  panel.run(() => {
    const element = document.querySelector<HTMLElement>('.shots [role="status"]');
    const { top = -1, bottom = -1 } = element?.getBoundingClientRect() ?? {};
    return { text: element?.innerText ?? '', isInView: top >= 0 && bottom <= innerHeight };
  });

const test = base.extend<{ back: Background; desk: Desk }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
  context: async ({}, use) => {
    const context = await launchInWindow();
    await use(context);
    await context.close();
  },
  back: async ({ serviceWorker }, use) => use(new Background(serviceWorker)),
  desk: async ({ context, extensionId }, use) => {
    const server = await startPageServer();
    // The welcome tab opens in front of whatever is there (F0).
    await expect
      .poll(() => context.pages().some((page) => page.url().endsWith('/welcome/index.html')))
      .toBe(true);
    const [first] = context.pages();
    for (const page of context.pages()) if (page !== first) await page.close();
    await use(new Desk(context, extensionId, server));
    await server.close();
  },
});
test.setTimeout(45_000);

const over = (back: Background, badge = S.icon.done) =>
  expect.poll(back.icon, { timeout: 30_000, intervals: [50] }).toBe(badge);
/** Per cent of the page, at least. */
const under = (back: Background, least: number) =>
  expect
    .poll(async () => Number.parseInt(await back.icon(), 10) || 0, {
      timeout: 20_000,
      intervals: [50],
    })
    .toBeGreaterThanOrEqual(least);

test('[F12] [D65] [D13] the whole page as wide as the window, and the next panel says how it went', async ({
  desk,
  back,
}) => {
  const names = await back.noteNames();
  const { page, alone, panel, click } = await desk.open('/long.html?with=fixed,sticky&');
  await page.evaluate(() => scrollTo(0, 1_200));
  const before = await stateOf(page);
  const asked = desk.server.seen.length;
  await desk.take(panel, S.savePage);
  await under(back, 20);
  expect(await back.title()).toBe(S.icon.takingTitle);
  expect(await back.hasDocument()).toBe(true);
  await over(back);
  expect(await back.title()).toBe(S.icon.doneTitle);
  expect(await back.hasDocument()).toBe(false);
  expect(await desk.hasPanel()).toBe(false);

  const { inner, content } = await page.evaluate(() => ({
    inner: innerWidth,
    content: document.documentElement.clientWidth,
  }));
  expect(inner).toBe(alone);
  const seen = await look(back.worker, await back.lastFile());
  expect([seen.width, seen.height]).toEqual([content, 4_030]);
  expect(seen.left.slice(5)).toEqual(bands(3, 40));
  expect(await names()).toEqual([
    expect.stringMatching(
      /^StoreScan\/gallery\.test-\d+\/screenshots\/gallery\.test-\d+_Long_[\d-]+\.png$/,
    ),
  ]);
  expect(await stateOf(page)).toEqual(before);
  expect(desk.server.seen.slice(asked)).toEqual([]);

  const again = await click();
  await again.shows('.shots [role="status"]', S.laidOut(alone));
  const shown = await status(again);
  expect(shown.text).toMatch(/^Saved as /);
  // Without looking for it.
  expect(shown.isInView).toBe(true);
  // And now nothing but this panel knows of it (P3).
  await expect.poll(back.icon).toBe('');
  expect(await back.title()).toBe(STRINGS.appName);
  expect(await back.record()).toBeNull();
});

test('[F12] [D65] on a store, the next panel opens at Screenshots, with how it went in view', async ({
  desk,
  back,
}) => {
  const { sections, catalog } = STRINGS;
  const { panel, click } = await desk.open('/store.html', undefined, STORES.online);
  await panel.click(sections.names.screenshots);
  await desk.take(panel, S.save);
  await over(back);

  const again = await click();
  await again.shows('.shots [role="status"]', 'Saved as ');
  await again.shows('[role="tab"][aria-selected="true"]', sections.names.screenshots);
  await expect.poll(async () => (await status(again)).isInView).toBe(true);
  // Only that tab shows: the others are a press away.
  const visible = (text: string) =>
    again.run(
      (wanted) =>
        [...document.querySelectorAll('button')].some(
          (one) => one.textContent.trim() === wanted && one.checkVisibility(),
        ),
      text,
    );
  expect(await visible(S.save)).toBe(true);
  expect(await visible(catalog.load)).toBe(false);
});

test('[F12] what is shown, with what the page loads only for its new width', async ({
  desk,
  back,
}) => {
  const { page, panel, alone } = await desk.open('/bands.html', async (fresh) => {
    await fresh.route('**/wide.png', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      await route.fulfill({ contentType: 'image/png', body: pngOf(40, 40, 200) });
    });
  });
  await page.evaluate((width) => {
    const picture = document.createElement('picture');
    const source = document.createElement('source');
    source.media = `(min-width: ${width}px)`;
    source.srcset = '/wide.png';
    const image = document.createElement('img');
    image.style.cssText = 'position: absolute; left: 0; top: 0; width: 40px; height: 40px';
    picture.append(source, image);
    document.body.prepend(picture);
  }, alone);
  await desk.take(panel, S.save);
  await over(back);
  const seen = await look(back.worker, await back.lastFile());
  expect(seen.width).toBe(await page.evaluate(() => document.documentElement.clientWidth));
  expect(seen.left[0]).toBe('200,200,200');
  expect(seen.firstEnds).toBe(40);
});

test('[F12] a click on the icon ends it there, and so does using the page', async ({
  desk,
  back,
}) => {
  const names = await back.noteNames();
  const { page, panel, click } = await desk.open('/long.html?');
  const before = await stateOf(page);
  await desk.take(panel, S.savePage);
  await under(back, 20);
  const second = await click();
  await second.shows('.shots [role="status"]', S.ends.stopped);
  expect(await stateOf(page)).toEqual(before);
  await expect.poll(back.icon).toBe('');

  await desk.take(second, S.savePage);
  await under(back, 20);
  await page.mouse.move(100, 100);
  await page.mouse.wheel(0, 50);
  await over(back);
  const third = await click();
  await third.shows('.shots [role="status"]', S.ends.input);
  expect(await names()).toEqual(Array(2).fill(expect.stringMatching(/_incomplete\.png$/)));
});

test('[F12] [D65] [D13] Chrome ends the service worker meanwhile: the page is itself again', async ({
  context,
  extensionId,
  desk,
  back,
}) => {
  const { page, panel, click } = await desk.open('/long.html?with=fixed&');
  await page.evaluate(() => scrollTo(0, 700));
  const before = await stateOf(page);
  await desk.take(panel, S.savePage);
  await under(back, 30);
  expect(await stateOf(page)).not.toEqual(before);
  const documents = async (): Promise<number> => {
    const cdp = await context.browser()?.newBrowserCDPSession();
    const { targetInfos } = (await cdp?.send('Target.getTargets')) ?? { targetInfos: [] };
    await cdp?.detach();
    const address = pageUrl(extensionId, 'offscreen/index.html');
    return targetInfos.filter(({ url }) => url === address).length;
  };
  expect(await documents()).toBe(1);
  const cdp = await context.browser()?.newBrowserCDPSession();
  const { targetInfos } = (await cdp?.send('Target.getTargets')) ?? { targetInfos: [] };
  const worker = targetInfos.find(({ type }) => type === 'service_worker');
  await cdp?.send('Target.closeTarget', { targetId: worker?.targetId ?? '' });
  await cdp?.detach();
  await expect.poll(() => stateOf(page)).toEqual(before);
  await expect.poll(documents).toBe(0);
  const again = await click();
  await again.shows('.shots [role="status"]', S.failures.interrupted);
});

withTab(
  '[F12] the option, and one that is ended from a panel that is open',
  async ({ context, extensionId, panel, server }) => {
    await openGallery(context, extensionId, panel, server, '/long.html?bands=80&');
    const buttons = [...Object.values(S.savePart), S.copy];
    for (const name of buttons) {
      await expect(section(panel).getByRole('button', { name })).toBeEnabled();
    }
    await section(panel).getByLabel(S.fullWidth).check();
    await expect(section(panel).getByText(S.fullWidthHint)).toBeVisible();
    // They need the panel.
    for (const name of buttons) {
      await expect(section(panel).getByRole('button', { name })).toBeDisabled();
    }
    expect(await violations(panel)).toEqual([]);
    await press(panel, S.savePage);
    await expect(section(panel).getByText(/^Screen [2-9] of /)).toBeVisible({ timeout: 15_000 });
    await press(panel, S.stop);
    await expect(saved(panel)).toBeVisible();
    await expect(section(panel).getByText(S.ends.stopped)).toBeVisible();
  },
);
