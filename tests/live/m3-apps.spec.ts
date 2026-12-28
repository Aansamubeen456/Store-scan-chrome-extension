// M3 slice A's app detection on live stores (SRS F4; docs/DESIGN.md §4.4, §13.7, V344). The built
// extension runs in Playwright's Chromium in a visible window; each store gets a real toolbar click
// on its home page, then one of its product pages is opened, as a shopper would.
//
// What the panel shows is compared with what Chrome itself saw the page ask for: an app of our list
// whose file was requested by the page, and which the panel doesn't show, is a miss.
//
// Polite and private (docs/DESIGN.md §13.7): stores from the store matrix, one at a time, a pause
// between them, two pages each, no cookie banner accepted. The record keeps app names, script
// hosts, extension and frame address shapes and counts — never page content, and no address of the
// store's own. It is appended to tests/live/results/ (git-ignored).
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { readFingerprintList } from '../../src/core/fingerprints/list';
import { detectApps, extensionOf } from '../../src/core/fingerprints/match';
import { STRINGS } from '../../src/shared/strings';
import { dist, pageUrl, serviceWorkerOf } from '../e2e/extension';
import { clickIcon } from '../e2e/page-fixture';

const SITES = [
  'https://theme-dawn-demo.myshopify.com/', // row 1: Shopify's own demo, few or no apps
  'https://kotn.com/', // rows 3, 4
  'https://www.goodamerican.com/', // row 3
  'https://www.princesspolly.com.au/', // row 2b
  'https://www.justmylook.com/', // row 2b
  'https://www.showpo.com/', // row 7: headless
];
/** `LIVE_SITES=host,host`: run only these stores; `LIVE_PAGES=home`: only their home pages. */
const ONLY = (process.env.LIVE_SITES ?? '').split(',').filter(Boolean);
const CHOSEN = ONLY.length === 0 ? SITES : SITES.filter((url) => ONLY.includes(new URL(url).host));

const PAUSE_MS = 3_000;
const WORDS = STRINGS.apps;

const reading = readFingerprintList(JSON.parse(readFileSync('data/fingerprints.json', 'utf8')));
if (reading.kind !== 'ok') throw new Error(reading.reason);
const LIST = reading.list;

/** What Chrome saw a page ask for: origin + path, by the frame that asked. */
interface Asked {
  scripts: Set<string>;
  others: Set<string>;
  inFrames: Set<string>;
}
interface PageRecord {
  page: 'home' | 'product';
  state: string;
  shown: string[];
  /** Apps of our list whose files the page itself, or a frame in it, asked for. */
  asked: string[];
  askedInFrames: string[];
  missed: string[];
  unrecognised: string[];
  extensions: string[];
  frames: string[];
  scriptTags: number;
  truncated: boolean;
  resources: number;
  /** Chrome's own list of what the page loaded, which it stops filling at 250 by default. */
  timed: number;
  /** Hosts the page asked for a script that the panel names nowhere: a gap in the reading. */
  unseen: string[];
  /** What Shopify's pixel sandbox loaded, in any frame. */
  pixels: string[];
}

let context: BrowserContext;
let panel: Page;
let extensionId: string;

test.beforeAll(async () => {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: false,
    args: [
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
      '--enable-unsafe-extension-debugging',
    ],
  });
  extensionId = new URL((await serviceWorkerOf(context)).url()).host;
  await expect
    .poll(() => context.pages().some((page) => page.url().endsWith('/welcome/index.html')))
    .toBe(true);
  panel = await context.newPage();
  for (const page of context.pages()) if (page !== panel) await page.close();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  await panel.evaluate(() => chrome.sidePanel.setOptions({ enabled: false }));
});
test.afterAll(async () => {
  await context?.close();
});

const bare = (address: string): string => {
  const url = new URL(address);
  return url.origin + url.pathname;
};

function follow(store: Page): { asked: Asked; clear(): void } {
  const asked: Asked = { scripts: new Set(), others: new Set(), inFrames: new Set() };
  store.on('request', (request) => {
    if (!/^https?:/.test(request.url())) return;
    let top: boolean;
    try {
      top = request.frame() === store.mainFrame();
    } catch {
      return; // A service worker's request: no page shows it.
    }
    const address = bare(request.url());
    if (!top) asked.inFrames.add(address);
    else if (request.resourceType() === 'script') asked.scripts.add(address);
    else asked.others.add(address);
  });
  return {
    asked,
    clear() {
      for (const set of Object.values(asked) as Set<string>[]) set.clear();
    },
  };
}

/** Our own matcher on what Chrome saw, by id. */
const idsIn = (origin: string, scripts: Iterable<string>, others: Iterable<string> = []) =>
  detectApps(
    {
      origin,
      scripts: [...scripts],
      others: [...others],
      scriptTags: [],
      globals: [],
      markers: [],
      links: [],
      truncated: false,
    },
    LIST,
  ).apps.map(({ app }) => app.id);

/** An address without what names one store or one visit. */
const shape = (address: string, own: string): string =>
  address
    .replace(own, '<store>')
    // A pixel's frame repeats the page's own path at its end.
    .replace(/(\/sandbox\/[a-z]+\/).*$/, '$1…')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '<uuid>')
    .replace(/[0-9a-f]{12,}/gi, '<hex>')
    .replace(/\d{4,}/g, '<n>');

async function record(kind: PageRecord['page'], store: Page, asked: Asked): Promise<PageRecord> {
  const { origin, host } = new URL(store.url());
  const section = panel.getByRole('region', { name: WORDS.heading });
  const state = await panel.locator('.panel__state h2').first().innerText();
  await panel.getByRole('tab', { name: STRINGS.sections.names.apps }).click();
  // The second look, or a page we never got.
  await expect(section).toContainText(/found on this page/, { timeout: 30_000 });
  await expect(section).not.toContainText(WORDS.secondLook, { timeout: 30_000 });
  await expect(section).not.toContainText(WORDS.lookingAgain, { timeout: 10_000 });
  const read = await section.evaluate((element) => ({
    apps: [...element.querySelectorAll(':scope > .apps__list > .apps__app')].map((app) => ({
      name: app.querySelector('.profile__value')?.textContent ?? '',
      about: app.querySelector('div')?.textContent ?? '',
      evidence: [...app.querySelectorAll('.apps__evidence li')].map((li) => li.textContent ?? ''),
    })),
    unrecognised: [...element.querySelectorAll('.apps__unrecognised > .apps__list > li')].map(
      (li) =>
        `${li.querySelector('.profile__value')?.textContent} = ${li.querySelector('.apps__evidence li')?.textContent}`,
    ),
    text: element.textContent ?? '',
  }));
  const idOf = (name: string) => LIST.apps.find((app) => app.name === name)?.id ?? name;
  const shownIds = read.apps.map(({ name }) => idOf(name));
  const askedIds = idsIn(origin, asked.scripts, asked.others);
  const all = [...asked.scripts, ...asked.others];
  return {
    page: kind,
    state,
    shown: read.apps.map(
      ({ name, about, evidence }) =>
        `${idOf(name)} | ${about.split(' · ')[1] ?? ''} | ${evidence.map((one) => shape(one, host)).join(' ; ')}`,
    ),
    asked: askedIds,
    askedInFrames: idsIn(origin, asked.inFrames),
    missed: askedIds.filter((id) => !shownIds.includes(id)),
    unrecognised: read.unrecognised.map((one) => shape(one, host)),
    extensions: [
      ...new Set(
        all
          .filter((address) => extensionOf(address, host) !== null)
          // The part that names the extension is Shopify's, not the store's: kept as it is.
          .map((address) => address.split('/').slice(-3).join('/')),
      ),
    ],
    frames: [
      ...new Set(
        store
          .frames()
          .filter((frame) => frame !== store.mainFrame() && /^https?:/.test(frame.url()))
          .map((frame) => shape(bare(frame.url()), host)),
      ),
    ],
    scriptTags: await store.evaluate(
      () =>
        [...document.scripts].filter(
          (script) => script.src === '' && (script.textContent ?? '').includes('asyncLoad'),
        ).length,
    ),
    truncated: read.text.includes(WORDS.truncated),
    resources: all.length,
    timed: await store.evaluate(() => performance.getEntriesByType('resource').length),
    unseen: [...new Set([...asked.scripts].map((address) => new URL(address).host))].filter(
      (name) =>
        name !== host &&
        !/(^|\.)(shopify\.com|shopifycdn\.com|shopifysvc\.com|shop\.app)$/.test(name) &&
        !read.text.includes(name),
    ),
    pixels: [
      ...new Set(
        [...all, ...asked.inFrames]
          .filter((address) => /\/(web-pixels|wpm)@/.test(address))
          .map((address) => shape(address, host)),
      ),
    ],
  };
}

for (const site of CHOSEN) {
  test(new URL(site).host, async () => {
    test.setTimeout(150_000);
    const panelAsked: string[] = [];
    const errors: string[] = [];
    const onRequest = (request: { url(): string }) => {
      if (/^https?:/.test(request.url())) panelAsked.push(new URL(request.url()).pathname);
    };
    const onConsole = (message: { type(): string; text(): string }) => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 160));
    };
    panel.on('request', onRequest);
    panel.on('console', onConsole);
    const store = await context.newPage();
    const { asked, clear } = follow(store);
    const pages: PageRecord[] = [];
    let problem: string | null = null;
    try {
      const answer = await store.goto(site, { waitUntil: 'load', timeout: 60_000 });
      if (!answer?.ok()) throw new Error(`the home page answered ${answer?.status()}`);
      await store.bringToFront();
      await clickIcon(context, extensionId, store.url());
      pages.push(await record('home', store, asked));
      const product = await store.evaluate(
        () =>
          [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/products/"]')]
            .map((anchor) => anchor.href)
            .find((href) => new URL(href).origin === location.origin) ?? null,
      );
      if (product !== null && process.env.LIVE_PAGES !== 'home') {
        await store.waitForTimeout(PAUSE_MS);
        clear();
        await store.goto(product, { waitUntil: 'load', timeout: 60_000 });
        pages.push(await record('product', store, asked));
      }
    } catch (error) {
      problem = String(error).slice(0, 300);
    }
    panel.off('request', onRequest);
    panel.off('console', onConsole);
    mkdirSync('tests/live/results', { recursive: true });
    const at = new Date().toISOString();
    appendFileSync(
      `tests/live/results/m3-apps-${at.slice(0, 10)}.jsonl`,
      `${JSON.stringify({ at, site: new URL(site).host, problem, panelAsked, errors, pages })}\n`,
    );
    await store.close();
    await panel.waitForTimeout(PAUSE_MS);
    expect(problem).toBeNull();
    expect(errors).toEqual([]);
    // Playwright names the address a redirect points to; Store Scan never asks for it (D20), which
    // the end-to-end tests check at the server.
    expect(panelAsked.every((path) => /(^|\/)meta\.json$/.test(path) || path === '/')).toBe(true);
    expect(pages.flatMap(({ page, missed }) => missed.map((id) => `${page}: ${id}`))).toEqual([]);
  });
}
