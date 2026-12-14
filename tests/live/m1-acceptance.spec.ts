// M1's acceptance check on live stores (SRS B13 M1: S0–S5 on matrix stores, S5 on a development
// store we own; S6 is covered by the hand-made pages in tests/e2e). The built extension runs in
// Playwright's Chromium in a visible window; each site gets a real toolbar click, and the panel
// tab stands in for the side panel, as in tests/e2e.
//
// Polite and private (docs/DESIGN.md §13.7): one site at a time, a pause between sites, and the
// extension's own requests counted. The profile rows and theme labels the panel shows are checked,
// never saved: a site's record keeps only the states shown, the extension's request addresses and
// pass or fail. It is appended to tests/live/results/ (git-ignored) as soon as the site finishes: a
// failed check restarts Playwright's worker, so nothing is kept in memory across sites.
import { appendFileSync, mkdirSync } from 'node:fs';
import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type ConsoleMessage,
  type Page,
  type Request,
  type Response as PlaywrightResponse,
} from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { dist, pageUrl, serviceWorkerOf } from '../e2e/extension';
import { clickIcon } from '../e2e/page-fixture';

type State = 'S0' | 'S2' | 'S3' | 'S4' | 'S5';

interface Site {
  url: string;
  expected: State;
  /** The store matrix row (docs/MATRIX.md) and what the site checks. */
  why: string;
}

const SITES: Site[] = [
  { url: 'https://chromewebstore.google.com/', expected: 'S0', why: 'Chrome Web Store' },
  { url: 'https://woocommerce.com/', expected: 'S2', why: 'row 12, WordPress + WooCommerce' },
  { url: 'https://kapten-son.com/', expected: 'S2', why: 'not Shopify (matrix, also checked)' },
  { url: 'https://theme-dawn-demo.myshopify.com/', expected: 'S3', why: 'row 1, Dawn 887' },
  { url: 'https://www.reebok.ae/', expected: 'S3', why: 'row 1b, renamed copy of Dawn' },
  { url: 'https://kith.com/', expected: 'S3', why: 'row 2, more than 25,000 products' },
  { url: 'https://www.shoepalace.com/', expected: 'S3', why: 'row 2b, Modular 849' },
  { url: 'https://www.madewithmanners.com/', expected: 'S3', why: 'row 3, Horizon 2481' },
  { url: 'https://www.goodamerican.com/', expected: 'S3', why: 'row 3, market path /en-pk' },
  { url: 'https://www.originals.co.il/', expected: 'S3', why: 'row 13, Hebrew' },
  { url: 'https://francfranc.com/', expected: 'S3', why: 'row 10, JPY' },
  { url: 'https://www.princesspolly.com/', expected: 'S3', why: 'row 9, sent to .com.au' },
  { url: 'https://hydrogen.shop/', expected: 'S4', why: 'row 7, Shopify’s Hydrogen demo' },
  { url: 'https://www.skims.com/', expected: 'S4', why: 'row 7, Hydrogen' },
  { url: 'https://mejuri.com/', expected: 'S4', why: 'row 7, Hydrogen' },
  { url: 'https://aansa-dev.myshopify.com/', expected: 'S5', why: 'row 6, our development store' },
];

const PAUSE_MS = 3_000;
const SETTLE_MS = 45_000;

/** What the page's own `window.Shopify` says, read by the test (not the extension) to compare. */
interface PageShopify {
  shop?: unknown;
  currency?: unknown;
  country?: unknown;
  locale?: unknown;
  routesRoot?: unknown;
  theme?: Record<string, unknown>;
}

/** A site's saved record: states, the extension's requests, pass or fail — no store values. */
interface Result {
  site: string;
  why: string;
  expected: State;
  /** Origin and path the tab ended on (no query). */
  landedOn: string | null;
  /** What the panel showed once the tab was in front, before the click. */
  beforeClick: string;
  s1BeforeClick: boolean;
  shown: string;
  /** States the panel showed after the click, in order (repeats dropped). */
  timeline: string[];
  /** Main-frame navigations of the site's tab after the click (origin and path). */
  navigations: string[];
  requests: {
    method: string;
    address: string;
    status: number | null;
    /** The next hop of a redirect, as DevTools reports it; with no answer it was never sent. */
    redirectHop: boolean;
    failure: string | null;
  }[];
  consoleErrors: number;
  failed: string[];
}

/** Progress in the terminal; nothing printed is saved. */
const report = (line: string) => process.stdout.write(`${line}\n`);
let context: BrowserContext;
let panel: Page;
let extensionId: string;

const SETTLING: readonly string[] = [STRINGS.checking, STRINGS.reading, STRINGS.waiting];

/** The state the panel shows, or null while it is still working. */
async function shownState(): Promise<{ shown: string; texts: string[] } | null> {
  const texts: string[] = await panel
    .locator('.panel__state')
    .locator('h2, p')
    .allInnerTexts()
    .catch(() => []);
  if (texts.length === 0 || texts.some((text) => SETTLING.includes(text))) return null;
  const has = (text: string) => texts.includes(text);
  const shown = has(STRINGS.restricted)
    ? 'S0'
    : has(STRINGS.notConnected)
      ? 'S1'
      : has(STRINGS.notShopify)
        ? 'S2'
        : has(STRINGS.storeOnline)
          ? 'S3'
          : has(STRINGS.storeHeadless.confirmed) || has(STRINGS.storeHeadless.possible)
            ? 'S4'
            : has(STRINGS.storePassword)
              ? 'S5'
              : has(STRINGS.storeLimited)
                ? 'S6'
                : `other: ${texts[0] ?? ''}`;
  return { shown, texts };
}

const addressOf = (url: string): string => {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
};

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
  // The welcome tab opens on install (F0); close it so the panel follows only the sites' tabs.
  await expect
    .poll(() => context.pages().some((page) => page.url().endsWith('/welcome/index.html')))
    .toBe(true);
  for (const page of context.pages()) await page.close();
  panel = await context.newPage();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // The real side panel would check each store a second time (tests/e2e/page-fixture.ts).
  await panel.evaluate(() => chrome.sidePanel.setOptions({ enabled: false }));
});

test.afterAll(async () => {
  await context?.close();
});

function save(result: Result): void {
  mkdirSync('tests/live/results', { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const line = JSON.stringify({ at: new Date().toISOString(), ...result });
  appendFileSync(`tests/live/results/m1-acceptance-${day}.jsonl`, `${line}\n`);
}

for (const site of SITES) {
  test(`${site.expected}: ${site.url} (${site.why})`, async () => {
    const result: Result = {
      site: site.url,
      why: site.why,
      expected: site.expected,
      landedOn: null,
      beforeClick: 'not read',
      s1BeforeClick: false,
      shown: 'not reached',
      timeline: [],
      navigations: [],
      requests: [],
      consoleErrors: 0,
      failed: [],
    };
    // Read to check, never saved: the panel's profile rows and theme labels, the page's own values.
    const profile: Record<string, string> = {};
    let themeLines: string[];
    let pageShopify: PageShopify | null;
    const check = (name: string, ok: boolean) => {
      if (!ok) result.failed.push(name);
      expect.soft(ok, name).toBe(true);
    };

    const onRequest = (request: Request) => {
      if (!/^https?:/.test(request.url())) return;
      result.requests.push({
        method: request.method(),
        address: addressOf(request.url()),
        status: null,
        redirectHop: request.redirectedFrom() !== null,
        failure: null,
      });
    };
    const onRequestFailed = (request: Request) => {
      const entry = result.requests.find(
        (seen) => seen.address === addressOf(request.url()) && seen.failure === null,
      );
      if (entry) entry.failure = request.failure()?.errorText ?? 'failed';
    };
    const onResponse = (response: PlaywrightResponse) => {
      if (!/^https?:/.test(response.url())) return;
      const entry = result.requests.find(
        (seen) => seen.address === addressOf(response.url()) && seen.status === null,
      );
      if (entry) entry.status = response.status();
    };
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() !== 'error') return;
      // Chrome's own line for an HTTP error status (a headless store's 404): already in requests.
      if (message.text().startsWith('Failed to load resource:')) return;
      result.consoleErrors += 1;
      report(`  panel console error on ${site.url}: ${message.text().slice(0, 200)}`);
    };
    panel.on('request', onRequest);
    panel.on('response', onResponse);
    panel.on('requestfailed', onRequestFailed);
    panel.on('console', onConsole);

    const page = await context.newPage();
    try {
      await page.goto(site.url, { waitUntil: 'load', timeout: 45_000 }).catch(() => undefined);
      await page.bringToFront();
      result.landedOn = addressOf(page.url());

      // S1 until the icon is clicked. Chrome names the Web Store in its refusal, so the panel can
      // say S0 there before any click.
      const before = site.expected === 'S0' ? ['S0', 'S1'] : ['S1'];
      await expect
        .poll(
          async () => {
            result.beforeClick = (await shownState())?.shown ?? 'still working';
            return before.includes(result.beforeClick);
          },
          { timeout: 15_000 },
        )
        .toBe(true)
        .then(
          () => (result.s1BeforeClick = true),
          () => undefined,
        );
      check('S1 before the click', result.s1BeforeClick);

      pageShopify = await page
        .evaluate(() => {
          const shopify = (window as unknown as { Shopify?: unknown }).Shopify;
          if (typeof shopify !== 'object' || shopify === null) return null;
          const s = shopify as Record<string, unknown>;
          const bag = (value: unknown) =>
            typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
          const theme = bag(s.theme);
          return {
            shop: s.shop,
            currency: bag(s.currency).active,
            country: s.country,
            locale: s.locale,
            routesRoot: bag(s.routes).root,
            theme: {
              name: theme.name,
              schema_name: theme.schema_name,
              schema_version: theme.schema_version,
              theme_store_id: theme.theme_store_id,
              role: theme.role,
            },
          };
        })
        .catch(() => null);

      result.requests.length = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) result.navigations.push(addressOf(frame.url()));
      });
      await clickIcon(context, extensionId, page.url());

      let settled: { shown: string; texts: string[] } | null = null;
      await expect
        .poll(
          async () => {
            settled = await shownState();
            const now = settled?.shown ?? 'working';
            if (result.timeline.at(-1) !== now) result.timeline.push(now);
            return settled !== null && settled.shown !== 'S1';
          },
          { timeout: SETTLE_MS },
        )
        .toBe(true)
        .catch(() => undefined);
      const final = (settled ?? (await shownState())) as { shown: string; texts: string[] } | null;
      result.shown = final?.shown ?? 'still working';
      // The profile and theme render with the check; give React a moment, then read them.
      await panel.waitForTimeout(500);
      for (const row of await panel.locator('.profile__row').all()) {
        const label = await row.locator('dt').innerText();
        profile[label] = await row.locator('dd').innerText();
      }
      themeLines = await panel
        .getByRole('region', { name: STRINGS.theme.heading })
        .locator('li')
        .allInnerTexts();

      check(`shows ${site.expected}`, result.shown === site.expected);

      // A redirect the extension doesn't follow (fetch `redirect: "manual"`) still shows its next
      // hop in DevTools, with no answer; tests/e2e D20 shows the server never receives it.
      const sent = result.requests.filter((r) => !(r.redirectHop && r.status === null));
      const meta = sent.filter((r) => r.address.endsWith('/meta.json'));
      const home = sent.filter((r) => new URL(r.address).pathname.match(/^\/[\w-]*\/?$/));
      const others = sent.filter((r) => !meta.includes(r) && !home.includes(r));
      // The matrix's S5 store shows its password page, which decides S5 by itself (SRS D69).
      if (site.expected === 'S0' || site.expected === 'S2' || site.expected === 'S5') {
        check('no request from the extension', result.requests.length === 0);
      } else {
        check('one /meta.json request', meta.length === 1);
        check('at most one home-page request', home.length <= 1);
        check('no other request', others.length === 0);
      }

      const theme = pageShopify?.theme;
      if (site.expected === 'S3') {
        check('product count shown', 'Products (store-reported)' in profile);
        check('collection count shown', 'Collections (store-reported)' in profile);
        check(
          'every profile value names its source or says unknown',
          Object.values(profile).every(
            (text) => /\([^)]+\)$/.test(text) || text === STRINGS.profile.unknown,
          ),
        );
        if (typeof theme?.schema_name === 'string') {
          const version =
            typeof theme.schema_version === 'string' ? theme.schema_version : undefined;
          check(
            'theme line matches the page’s Shopify.theme',
            themeLines[0] ===
              `${STRINGS.theme.reports(theme.schema_name, version)} (${STRINGS.profile.source.page})`,
          );
        }
        const currency = pageShopify?.currency;
        if (typeof currency === 'string') {
          check(
            'viewing currency matches the page',
            profile[STRINGS.profile.label.viewingCurrency] ===
              `${currency} (${STRINGS.profile.source.page})`,
          );
        }
      }
      if (site.expected === 'S4') {
        check('headless theme label', themeLines.join('|') === STRINGS.theme.headless);
      }
      check('no console errors in the panel', result.consoleErrors === 0);
    } finally {
      panel.off('request', onRequest);
      panel.off('response', onResponse);
      panel.off('requestfailed', onRequestFailed);
      panel.off('console', onConsole);
      await page.close();
      save(result);
      report(
        `  ${site.url} → ${result.shown}${result.failed.length ? `; failed: ${result.failed.join(', ')}` : ''}`,
      );
      await panel.waitForTimeout(PAUSE_MS);
    }
  });
}
