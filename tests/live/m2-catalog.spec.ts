// M2 slice B's catalog load on live stores (SRS F5; docs/DESIGN.md §5, §6.4, §7.2, §12.3). The
// built extension runs in Playwright's Chromium in a visible window; each store gets a real toolbar
// click, then "Load all products", as a person would.
//
// Polite and private (docs/DESIGN.md §13.7): five stores from the store matrix, one at a time, a
// pause between them, each loaded once at the extension's own pace (2–4 requests at once). Only
// one large store gets the full 100 pages — the load spike 8 already made on another store. The
// browser profile is a temporary one, deleted when the run ends, so the products it saved go with
// it. A store's record keeps counts, request paths and statuses, timings and pass or fail — never
// a product, price or currency code. It is appended to tests/live/results/ (git-ignored).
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
import { isComplete, type CatalogReport } from '../../src/core/catalog/load';
import { recordHash, type ProductRecord } from '../../src/core/catalog/record';
import { STRINGS } from '../../src/shared/strings';
import { dist, pageUrl, serviceWorkerOf } from '../e2e/extension';
import { clickIcon } from '../e2e/page-fixture';

type Expect = 'complete' | 'page-cap' | 'empty-or-complete';

interface Site {
  url: string;
  /** The store matrix row (docs/MATRIX.md) and what the site checks. */
  why: string;
  expected: Expect;
  /**
   * Pause once this many products are saved, then resume; with `closeAt`, close the store's tab
   * once that many are saved and let the load go on (D56).
   */
  interrupt?: { pauseAt: number; closeAt?: number };
}

const SITES: Site[] = [
  {
    url: 'https://theme-dawn-demo.myshopify.com/',
    why: 'row 1: 32 products, one page; /cart.js readable only with the click (V135)',
    expected: 'complete',
  },
  {
    url: 'https://store.yuimanakazato.com/en',
    why: 'rows 4 and 10: JPY, loaded under the language prefix /en/',
    expected: 'complete',
  },
  {
    url: 'https://denimtears.com/',
    why: 'Finding 4: reports more products than it lists here (F5-FB, R204, R260)',
    expected: 'empty-or-complete',
  },
  {
    url: 'https://www.reebok.ae/',
    why: 'row 1b: about 1,400 products, several pages in parallel; paused after page 1',
    expected: 'complete',
    interrupt: { pauseAt: 1 },
  },
  {
    url: 'https://kith.com/',
    why: 'row 2: more than 25,000 (page cap); paused, resumed, then its tab closed',
    expected: 'page-cap',
    interrupt: { pauseAt: 2_500, closeAt: 10_000 },
  },
];

/** `LIVE_SITES=host,host`: run only these stores (a rerun spares the others a second load). */
const ONLY = (process.env.LIVE_SITES ?? '').split(',').filter(Boolean);
const CHOSEN =
  ONLY.length === 0 ? SITES : SITES.filter((site) => ONLY.includes(new URL(site.url).host));

const PAUSE_MS = 5_000;
const FINAL = ['completed', 'completed_with_gaps', 'failed', 'cancelled'];

interface SeenRequest {
  kind: 'cart' | 'products' | 'other';
  path: string;
  page: number | null;
  at: number;
  status: number | null;
  failure: string | null;
  cookie: boolean;
  referer: boolean;
  sameOrigin: boolean;
}

/** What the test reads back from the extension's own database for one job. */
interface Load {
  job: {
    state: string;
    stateReason: string | null;
    done: number;
    errorCounts: Record<string, number>;
  } | null;
  snapshot: {
    status: string;
    currencyConfirmed: boolean;
    /** Compared with the page's currency in memory; never saved. */
    currency: string | null;
    market: string;
    requestMode: string;
    source: string;
    report: CatalogReport;
  } | null;
  rows: {
    count: number;
    fetchIndexInOrder: boolean;
    idsUnique: boolean;
    idsAreDigits: boolean;
    pagesNeverGoBack: boolean;
    allFromProductsJson: boolean;
    withoutRecord: number;
  };
  /** Up to 30 records, spread over the load, to hash again here (D43); dropped after. */
  sample: { hash: string; product: ProductRecord }[];
}

/** A store's saved record: counts and pass or fail — no store values. */
interface Result {
  site: string;
  why: string;
  landedOn: string | null;
  shown: string;
  prefixAsked: string | null;
  loadMs: number | null;
  final: { state: string | null; reason: string | null };
  report: Omit<CatalogReport, 'variantsMayBeCut'> & { variantsMayBeCut: number };
  currencyConfirmed: boolean | null;
  matchesViewingCurrency: boolean | null;
  requests: {
    cart: number;
    productPages: number;
    highestPage: number;
    other: number;
    statuses: Record<string, number>;
    failures: number;
    withCookie: number;
    withReferer: number;
    /** Which requests showed a referrer header, to tell a sent one from Chrome's draft headers. */
    refererOn: {
      kind: string;
      page: number | null;
      status: number | null;
      failure: string | null;
    }[];
    otherOrigin: number;
    maxInFlight: number;
  };
  interrupt: {
    pausedAfter: number;
    startedWhilePaused: number;
    resumed: boolean;
    closedTabAfter: number;
    productPagesAfterClose: number;
  } | null;
  longTasks: { over100ms: number; maxMs: number; totalMs: number };
  hashesChecked: number;
  consoleErrors: number;
  failed: string[];
}

const report = (line: string) => process.stdout.write(`${line}\n`);
let context: BrowserContext;
let panel: Page;
let extensionId: string;

test.beforeAll(async () => {
  // '' = a temporary profile, deleted when the context closes: the loaded products go with it.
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
  // Open the panel's tab first: closing the window's last tab can close the window itself.
  panel = await context.newPage();
  for (const page of context.pages()) if (page !== panel) await page.close();
  await panel.goto(pageUrl(extensionId, 'panel/index.html'));
  await expect(panel.getByText(STRINGS.notConnected)).toBeVisible();
  // The real side panel would load each store a second time (tests/e2e/page-fixture.ts).
  await panel.evaluate(() => chrome.sidePanel.setOptions({ enabled: false }));
});

test.afterAll(async () => {
  await context?.close();
});

function save(result: Result): void {
  mkdirSync('tests/live/results', { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  appendFileSync(
    `tests/live/results/m2-catalog-${day}.jsonl`,
    `${JSON.stringify({ at: new Date().toISOString(), ...result })}\n`,
  );
}

/** The newest catalog job of a store, read from the extension's database. */
async function jobOf(
  storeKey: string,
): Promise<{ id: string; state: string; reason: string | null; done: number } | null> {
  return panel.evaluate(async (key) => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const open = indexedDB.open('storescan');
      open.onsuccess = () => done(open.result);
      open.onerror = () => fail(open.error);
    });
    const jobs = await new Promise<Record<string, unknown>[]>((done, fail) => {
      const read = db.transaction('jobs').objectStore('jobs').index('storeKey').getAll(key);
      read.onsuccess = () => done(read.result as Record<string, unknown>[]);
      read.onerror = () => fail(read.error);
    });
    db.close();
    const newest = jobs
      .filter((job) => job.type === 'catalog')
      .sort((a, b) => (b.createdAt as number) - (a.createdAt as number))[0];
    if (newest === undefined) return null;
    return {
      id: newest.id as string,
      state: newest.state as string,
      reason: (newest.stateReason as string | undefined) ?? null,
      done: (newest.progress as { done: number }).done,
    };
  }, storeKey);
}

/** Everything the checks need about one job's load, read in the panel; only counts come back. */
async function readLoad(jobId: string): Promise<Load> {
  return panel.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((done, fail) => {
      const open = indexedDB.open('storescan');
      open.onsuccess = () => done(open.result);
      open.onerror = () => fail(open.error);
    });
    const ask = <T>(request: IDBRequest): Promise<T> =>
      new Promise((done, fail) => {
        request.onsuccess = () => done(request.result as T);
        request.onerror = () => fail(request.error);
      });
    const store = (name: string) => db.transaction(name).objectStore(name);
    const job = await ask<Record<string, unknown> | undefined>(store('jobs').get(id));
    const snapshotId = job?.snapshotId as string | undefined;
    const header =
      snapshotId === undefined
        ? undefined
        : await ask<Record<string, unknown> | undefined>(store('snapshots').get(snapshotId));
    const rows =
      snapshotId === undefined
        ? []
        : await ask<Record<string, unknown>[]>(
            store('snapshotProducts')
              .index('snapshotFetchIndex')
              .getAll(IDBKeyRange.bound([snapshotId, -Infinity], [snapshotId, Infinity])),
          );
    const hashes = new Set(await ask<string[]>(store('productRecords').getAllKeys()));
    const ids = rows.map((row) => row.productId as string);
    const step = Math.max(1, Math.floor(rows.length / 30));
    const sample: { hash: string; product: unknown }[] = [];
    for (let i = 0; i < rows.length && sample.length < 30; i += step) {
      const hash = rows[i]?.hash as string;
      const record = await ask<{ product: unknown } | undefined>(store('productRecords').get(hash));
      if (record) sample.push({ hash, product: record.product });
    }
    db.close();
    const errorSummary = (job?.errorSummary ?? {}) as { countsByReason?: Record<string, number> };
    return {
      job:
        job === undefined
          ? null
          : {
              state: job.state as string,
              stateReason: (job.stateReason as string | undefined) ?? null,
              done: (job.progress as { done: number }).done,
              errorCounts: errorSummary.countsByReason ?? {},
            },
      snapshot:
        header === undefined
          ? null
          : {
              status: header.status as string,
              currencyConfirmed: header.currencyConfirmed === true,
              currency: typeof header.currency === 'string' ? header.currency : null,
              market: header.market as string,
              requestMode: header.requestMode as string,
              source: header.source as string,
              report: header.report as never,
            },
      rows: {
        count: rows.length,
        fetchIndexInOrder: rows.every((row, i) => row.fetchIndex === i),
        idsUnique: new Set(ids).size === ids.length,
        idsAreDigits: ids.every((value) => /^\d{1,20}$/.test(value)),
        pagesNeverGoBack: rows.every(
          (row, i) => i === 0 || (row.page as number) >= (rows[i - 1]?.page as number),
        ),
        allFromProductsJson: rows.every((row) => row.source === 'products.json'),
        withoutRecord: rows.filter((row) => !hashes.has(row.hash as string)).length,
      },
      sample: sample as never,
    };
  }, jobId);
}

for (const site of CHOSEN) {
  test(`${site.expected}: ${site.url} (${site.why})`, async () => {
    test.setTimeout(site.interrupt?.closeAt === undefined ? 150_000 : 420_000);
    const result: Result = {
      site: site.url,
      why: site.why,
      landedOn: null,
      shown: 'not reached',
      prefixAsked: null,
      loadMs: null,
      final: { state: null, reason: null },
      report: {
        reported: null,
        received: 0,
        pagesRead: 0,
        failedPages: [],
        duplicates: 0,
        variantsMayBeCut: 0,
        warnings: {},
        stop: null,
        emptyButReported: false,
      },
      currencyConfirmed: null,
      matchesViewingCurrency: null,
      requests: {
        cart: 0,
        productPages: 0,
        highestPage: 0,
        other: 0,
        statuses: {},
        failures: 0,
        withCookie: 0,
        withReferer: 0,
        refererOn: [],
        otherOrigin: 0,
        maxInFlight: 0,
      },
      interrupt: null,
      longTasks: { over100ms: 0, maxMs: 0, totalMs: 0 },
      hashesChecked: 0,
      consoleErrors: 0,
      failed: [],
    };
    const check = (name: string, ok: boolean) => {
      if (!ok) result.failed.push(name);
      expect.soft(ok, name).toBe(true);
    };

    const seen: SeenRequest[] = [];
    const byRequest = new Map<Request, SeenRequest>();
    const headerReads: Promise<void>[] = [];
    let inFlight = 0;
    let storeOrigin = '';
    const onRequest = (request: Request) => {
      if (!/^https?:/.test(request.url())) return;
      const url = new URL(request.url());
      const kind = url.pathname.endsWith('/cart.js')
        ? 'cart'
        : url.pathname.endsWith('/products.json')
          ? 'products'
          : 'other';
      const entry: SeenRequest = {
        kind,
        path: url.pathname,
        page: kind === 'products' ? Number(url.searchParams.get('page')) : null,
        at: Date.now(),
        status: null,
        failure: null,
        cookie: false,
        referer: false,
        sameOrigin: url.origin === storeOrigin,
      };
      seen.push(entry);
      byRequest.set(request, entry);
      if (kind === 'products') {
        inFlight += 1;
        result.requests.maxInFlight = Math.max(result.requests.maxInFlight, inFlight);
      }
      headerReads.push(
        request.allHeaders().then(
          (headers) => {
            entry.cookie = 'cookie' in headers;
            entry.referer = 'referer' in headers;
          },
          () => undefined,
        ),
      );
    };
    const settle = (request: Request, status: number | null, failure: string | null) => {
      const entry = byRequest.get(request);
      if (entry === undefined || entry.status !== null || entry.failure !== null) return;
      entry.status = status;
      entry.failure = failure;
      if (entry.kind === 'products') inFlight -= 1;
    };
    const onResponse = (response: PlaywrightResponse) =>
      settle(response.request(), response.status(), null);
    const onRequestFailed = (request: Request) =>
      settle(request, null, request.failure()?.errorText ?? 'failed');
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() !== 'error') return;
      if (message.text().startsWith('Failed to load resource:')) return;
      result.consoleErrors += 1;
      report(`  panel console error: ${message.text().slice(0, 200)}`);
    };

    const page = await context.newPage();
    let pageOpen = true;
    try {
      await page.goto(site.url, { waitUntil: 'load', timeout: 45_000 }).catch(() => undefined);
      await page.bringToFront();
      const landed = new URL(page.url());
      result.landedOn = `${landed.origin}${landed.pathname}`;
      storeOrigin = landed.origin;
      const storeKey = landed.host;
      const viewingCurrency = await page
        .evaluate(
          () =>
            (window as unknown as { Shopify?: { currency?: { active?: unknown } } }).Shopify
              ?.currency?.active,
        )
        .catch(() => undefined);
      await expect(panel.getByText(STRINGS.notConnected)).toBeVisible({ timeout: 15_000 });
      await clickIcon(context, extensionId, page.url());
      await expect(panel.getByRole('heading', { name: STRINGS.storeOnline })).toBeVisible({
        timeout: 45_000,
      });
      result.shown = 'S3';

      // The panel asks which prefix only when the page is under one; the default is "as viewing".
      const viewing = panel.getByRole('radio', { name: /As you’re viewing/ });
      if ((await viewing.count()) > 0) {
        check('"as you’re viewing" is the default', await viewing.isChecked());
        result.prefixAsked = (await viewing.innerText().catch(() => '')) || 'viewing';
      }

      await panel.evaluate(() => {
        const box = window as unknown as { longTasks: number[] };
        box.longTasks = [];
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) box.longTasks.push(entry.duration);
        }).observe({ type: 'longtask', buffered: false });
      });
      panel.on('request', onRequest);
      panel.on('response', onResponse);
      panel.on('requestfailed', onRequestFailed);
      panel.on('console', onConsole);

      const startedAt = Date.now();
      await panel.getByRole('tab', { name: STRINGS.sections.names.products }).click();
      await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
      let job = await expect
        .poll(() => jobOf(storeKey), { timeout: 15_000 })
        .not.toBeNull()
        .then(() => jobOf(storeKey));
      const jobId = job?.id ?? '';
      const jobs = panel.locator('.jobs');

      const ended = async (timeout: number) =>
        expect
          .poll(
            async () => {
              const now = await jobOf(storeKey);
              return now !== null && (FINAL.includes(now.state) || now.state === 'paused');
            },
            { timeout },
          )
          .toBe(true)
          .catch(() => undefined);
      const saved = async () => (await jobOf(storeKey))?.done ?? 0;
      const interrupt = site.interrupt;
      if (interrupt !== undefined) {
        await expect.poll(saved, { timeout: 120_000 }).toBeGreaterThanOrEqual(interrupt.pauseAt);
        await jobs.getByRole('button', { name: STRINGS.jobs.pause }).click();
        await expect.poll(async () => (await jobOf(storeKey))?.state).toBe('paused');
        const pausedAt = Date.now();
        const pausedAfter = await saved();
        await panel.waitForTimeout(4_000);
        const startedWhilePaused = seen.filter(
          (one) => one.kind === 'products' && one.at > pausedAt + 500,
        ).length;
        check('nothing is requested while paused', startedWhilePaused === 0);
        check('nothing is saved while paused', (await saved()) === pausedAfter);
        await jobs.getByRole('button', { name: STRINGS.jobs.resume }).click();
        // The click moves the job on a moment later: wait for that before waiting for its end.
        await expect.poll(async () => (await jobOf(storeKey))?.state).not.toBe('paused');
        result.interrupt = {
          pausedAfter,
          startedWhilePaused,
          resumed: false,
          closedTabAfter: 0,
          productPagesAfterClose: 0,
        };
        if (interrupt.closeAt === undefined) {
          await ended(120_000);
          result.interrupt.resumed = (await saved()) > pausedAfter;
        } else {
          result.interrupt.resumed = await expect
            .poll(saved, { timeout: 120_000 })
            .toBeGreaterThanOrEqual(interrupt.closeAt)
            .then(
              () => true,
              () => false,
            );
          result.interrupt.closedTabAfter = await saved();
          const closedAt = Date.now();
          await page.close();
          pageOpen = false;
          await ended(240_000);
          result.interrupt.productPagesAfterClose = seen.filter(
            (one) => one.kind === 'products' && one.at > closedAt,
          ).length;
        }
        check('the load goes on after Resume', result.interrupt.resumed);
      } else {
        await ended(120_000);
      }
      result.loadMs = Date.now() - startedAt;
      job = await jobOf(storeKey);
      // A store that limits us pauses the load; cancel it rather than let it resume by itself.
      if (job?.state === 'paused') {
        await jobs
          .getByRole('button', { name: STRINGS.jobs.cancel })
          .click()
          .catch(() => undefined);
      }

      await Promise.all(headerReads);
      const load = await readLoad(jobId);
      result.final = { state: load.job?.state ?? null, reason: load.job?.stateReason ?? null };
      const snapshot = load.snapshot;
      if (snapshot !== null) {
        const { variantsMayBeCut, ...rest } = snapshot.report;
        result.report = { ...rest, variantsMayBeCut: variantsMayBeCut.length };
        result.currencyConfirmed = snapshot.currencyConfirmed;
      }
      const longTasks = await panel.evaluate(
        () => (window as unknown as { longTasks: number[] }).longTasks,
      );
      result.longTasks = {
        over100ms: longTasks.filter((ms) => ms > 100).length,
        maxMs: Math.round(Math.max(0, ...longTasks)),
        totalMs: Math.round(longTasks.reduce((sum, ms) => sum + ms, 0)),
      };

      const pages = seen.filter((one) => one.kind === 'products');
      result.requests = {
        ...result.requests,
        cart: seen.filter((one) => one.kind === 'cart').length,
        productPages: pages.length,
        highestPage: Math.max(0, ...pages.map((one) => one.page ?? 0)),
        other: seen.filter((one) => one.kind === 'other').length,
        failures: seen.filter((one) => one.failure !== null).length,
        withCookie: seen.filter((one) => one.cookie).length,
        withReferer: seen.filter((one) => one.referer).length,
        refererOn: seen
          .filter((one) => one.referer)
          .map(({ kind, page: number, status, failure }) => ({
            kind,
            page: number,
            status,
            failure,
          })),
        otherOrigin: seen.filter((one) => !one.sameOrigin).length,
      };
      for (const one of seen) {
        const key = String(one.status ?? one.failure ?? 'none');
        result.requests.statuses[key] = (result.requests.statuses[key] ?? 0) + 1;
      }

      // Requests: polite, private, and only the store's own lists (F5, P9, B8).
      check('one /cart.js request', result.requests.cart === 1);
      check('no other kind of request', result.requests.other === 0);
      check('every request on the store’s own origin', result.requests.otherOrigin === 0);
      check('no cookies sent', result.requests.withCookie === 0);
      // A request that got an answer was sent as shown; one cut off may show Chrome's draft headers.
      check(
        'no referrer sent',
        seen.every((one) => !one.referer || one.status === null),
      );
      check('at most 4 product pages at once', result.requests.maxInFlight <= 4);
      check('never past page 100', result.requests.highestPage <= 100);
      check(
        'no 429, 430 or 403',
        !seen.some((one) => one.status === 429 || one.status === 430 || one.status === 403),
      );
      const prefix = snapshot?.market ?? '/';
      check(
        'every request under the pinned prefix',
        seen.every((one) => one.path.startsWith(prefix)),
      );
      if (site.url.endsWith('/en')) check('loaded under /en/', prefix === '/en/');

      // The saved load (D37, D43, §7.2).
      check('a snapshot was saved', snapshot !== null);
      check('loaded as a public visitor', snapshot?.requestMode === 'public');
      check('rows match the count', load.rows.count === result.report.received);
      check('job progress matches the count', load.job?.done === result.report.received);
      check('store order has no gaps', load.rows.fetchIndexInOrder);
      check('each product once', load.rows.idsUnique);
      check('ids kept as digit strings', load.rows.idsAreDigits);
      check('pages saved in order', load.rows.pagesNeverGoBack);
      check('every row from products.json', load.rows.allFromProductsJson);
      check('every row has its record', load.rows.withoutRecord === 0);
      let rehashed = 0;
      for (const { hash, product } of load.sample) {
        if ((await recordHash(product)) === hash) rehashed += 1;
      }
      result.hashesChecked = load.sample.length;
      check('sampled records hash to their keys', rehashed === load.sample.length);
      // Each page once, plus its retries (an answer other than 200, or none), at most 3 asked
      // for past the page that stopped the load, and those cut off by the pause.
      const notOk = pages.filter((one) => one.status !== 200).length;
      check(
        'no page asked for twice without a reason',
        result.requests.productPages <=
          result.report.pagesRead + result.report.failedPages.length + notOk + 3,
      );

      // The currency (F5 step 0): confirmed by /cart.js, compared with what the page shows.
      result.matchesViewingCurrency =
        typeof viewingCurrency === 'string' && snapshot?.currency != null
          ? snapshot.currency === viewingCurrency
          : null;

      // What the load ended as.
      const complete = snapshot !== null && isComplete(snapshot.report);
      if (site.expected === 'complete') {
        check('complete', complete && load.job?.state === 'completed');
      } else if (site.expected === 'page-cap') {
        check('stopped at the page cap', result.report.stop === 'page-cap');
        check('finished with gaps', load.job?.state === 'completed_with_gaps');
        check(
          '25,000 rows less duplicates',
          result.report.received + result.report.duplicates === 25_000,
        );
      } else {
        check(
          'complete, or empty while the store reports products',
          (complete && load.job?.state === 'completed') ||
            (result.report.emptyButReported && load.job?.state === 'completed_with_gaps'),
        );
      }

      // The panel says what the database says, while it still shows the store.
      if (pageOpen && snapshot !== null) {
        const latest = panel.locator('.catalog__latest');
        await expect(latest).toBeVisible();
        const text = await latest.innerText();
        check(
          'panel count matches',
          text.includes(STRINGS.catalog.count(result.report.received, result.report.reported)),
        );
        check(
          'panel status matches',
          text.includes(complete ? STRINGS.catalog.complete : STRINGS.catalog.incomplete),
        );
        check(
          'panel currency line matches',
          snapshot.currencyConfirmed
            ? text.includes('Public prices in ')
            : text.includes(STRINGS.catalog.currencyUnconfirmed),
        );
      }
      check('no console errors in the panel', result.consoleErrors === 0);
    } finally {
      panel.off('request', onRequest);
      panel.off('response', onResponse);
      panel.off('requestfailed', onRequestFailed);
      panel.off('console', onConsole);
      if (pageOpen) await page.close();
      save(result);
      report(
        `  ${site.url} → ${result.final.state ?? 'not finished'} (${result.report.received} of ${result.report.reported ?? '?'}, ${result.loadMs ?? '?'} ms)${result.failed.length ? `; failed: ${result.failed.join(', ')}` : ''}`,
      );
      await panel.waitForTimeout(PAUSE_MS);
    }
  });
}
