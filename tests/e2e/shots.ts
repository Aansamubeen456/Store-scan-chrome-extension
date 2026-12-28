// What the screenshot tests share (SRS F12): a browser with a window of its real size and its
// scrollbars, and a look at the pictures.
import { readFile } from 'node:fs/promises';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { launchExtension } from './extension';
import { PAGE_SWITCHES, test as base } from './page-fixture';

const S = STRINGS.screenshots;

export const launchInWindow = (): Promise<BrowserContext> =>
  launchExtension(PAGE_SWITCHES, undefined, '', {
    viewport: null,
    // Playwright hides scrollbars: ours have to be left out of a picture that has them.
    ignoreDefaultArgs: ['--hide-scrollbars'],
    permissions: ['clipboard-read', 'clipboard-write'],
  });

export const test = base.extend<{ context: BrowserContext }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures take an object pattern.
  context: async ({}, use) => {
    const context = await launchInWindow();
    await use(context);
    await context.close();
  },
});

export const section = (panel: Page) => panel.getByRole('region', { name: S.heading, exact: true });

/** A press that doesn't wait for the panel's tab to be drawn: the page has to stay in front. */
export const press = (panel: Page, name: string) =>
  section(panel).getByRole('button', { name, exact: true }).click();

export interface Seen {
  width: number;
  height: number;
  /** `r,g,b` down the picture's left and right edges, one for each run of the same colour. */
  left: string[];
  right: string[];
  /** Where the first run on the left ends. */
  firstEnds: number;
  /** How high each run on the left is. */
  heights: number[];
}

/** What a picture shows, read by the browser itself: in a page, or in the service worker. */
export const look = (where: Page | Worker, base64: string): Promise<Seen> =>
  (where as Page).evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([bytes]));
    const { width, height } = picture;
    const pen = new OffscreenCanvas(width, height).getContext('2d');
    if (pen === null) throw new Error('no canvas');
    pen.drawImage(picture, 0, 0);
    const runs = (x: number): { colours: string[]; heights: number[] } => {
      const { data: column } = pen.getImageData(x, 0, 1, height);
      const colours: string[] = [];
      const heights: number[] = [];
      for (let y = 0; y < height; y += 1) {
        const colour = [...column.subarray(y * 4, y * 4 + 3)].join();
        if (colour !== colours.at(-1)) heights.push(colours.push(colour) * 0);
        heights[heights.length - 1] = (heights.at(-1) ?? 0) + 1;
      }
      return { colours, heights };
    };
    const { colours: left, heights } = runs(0);
    const right = runs(width - 1).colours;
    return { width, height, left, right, firstEnds: heights[0] ?? 0, heights };
  }, base64);

export const band = (n: number): string => `${n * 6},${255 - n * 6},${(n * 37) % 256}`;
export const bands = (from: number, to: number): string[] =>
  Array.from({ length: to - from }, (_, n) => band((from + n) % 40));
export const hundreds = (count: number): number[] => Array.from({ length: count }, () => 100);

/** What the user would see changed: the text of the page and its styles, and where it is. */
export const stateOf = (page: Page) =>
  page.evaluate(() => ({
    html: document.documentElement.outerHTML,
    sheets: document.adoptedStyleSheets.length,
    top: scrollY,
    inner: document.querySelector('main')?.scrollTop,
  }));

export const saved = (panel: Page) => section(panel).getByText(/^Saved as /);

/** The newest file Chrome saved. */
export async function lastFile(panel: Page): Promise<Buffer> {
  const path = await panel.evaluate(
    async () =>
      (await chrome.downloads.search({ orderBy: ['-startTime'], state: 'complete', limit: 1 }))[0]
        ?.filename ?? '',
  );
  return readFile(path);
}

export const picture = async (panel: Page) =>
  look(panel, (await lastFile(panel)).toString('base64'));

export const sizeOf = (page: Page) =>
  page.evaluate(() => ({
    inner: innerWidth,
    width: (document.compatMode === 'BackCompat' ? document.body : document.documentElement)
      .clientWidth,
    height: innerHeight,
  }));
