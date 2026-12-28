// M2 slice D's collections on live stores (SRS F6; docs/DESIGN.md §5.1, §6.1, §6.4, §7.2, §13.7).
// The built extension runs in Playwright's Chromium in a visible window; each store gets a real
// toolbar click, then "Load the collection list", then "Load products" on a few collections, as a
// person would.
//
// Polite and private (docs/DESIGN.md §13.7, V265): two stores from the store matrix, one at a
// time, a pause between them; each list loaded once, and at most three collections per store —
// the smallest by the store's own count. The check itself reads the store's sitemap index and at
// most two `sitemap_collections_N.xml` files, as any visitor may, to see whether the sitemap names
// collections the list doesn't (SRS F6 edge cases). Handles and titles stay in memory: a store's
// record keeps counts, request paths and statuses, and pass or fail. It is appended to
// tests/live/results/ (git-ignored). The browser profile is a temporary one, deleted with what it
// saved when the run ends.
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

interface Site {
  url: string;
  /** The store matrix row (docs/MATRIX.md) and what the site checks. */
  why: string;
}

const SITES: Site[] = [
  {
    url: 'https://theme-dawn-demo.myshopify.com/',
    why: 'row 1: 14 collections, counts that differ from what a collection lists (2026-12-15)',
  },
  {
    url: 'https://store.yuimanakazato.com/en',
    why: 'rows 4 and 10: collections read under the language prefix /en/',
  },
];

/** `LIVE_SITES=host,host`: run only these stores. */
const ONLY = (process.env.LIVE_SITES ?? '').split(',').filter(Boolean);
const CHOSEN =
  ONLY.length === 0 ? SITES : SITES.filter((site) => ONLY.includes(new URL(site.url).host));

/** Collections loaded per store, the smallest by the store's own count (V265). */
const COLLECTIONS_LOADED = 3;
/** `sitemap_collections_N.xml` files the check reads at most, per store. */
const SITEMAP_FILES = 2;
const PAUSE_MS = 5_000;
const FINAL = ['completed', 'completed_with_gaps', 'failed', 'cancelled'];

type Kind = 'list' | 'cart' | 'collection-products' | 'other';

interface SeenRequest {
  kind: Kind;
  path: string;
  at: number;
  status: number | null;
  failure: string | null;
  cookie: boolean;
  referer: boolean;
  sameOrigin: boolean;
}

/** A collection as the check reads it back; the handle stays in memory, never in the record. */
interface Listed {
  handle: string;
  id: string;
  listIndex: number;
  storeCount: number | null;
  hasTitle: boolean;
}

interface ListRead {
  job: { id: string; state: string; reason: string | null; done: number } | null;
  snapshot: {
    status: string;
    market: string;
    requestMode: string;
    report: {
      reported: number | null;
      received: number;
      pagesRead: number;
      failedPages: unknown[];
      duplicates: number;
      warnings: Record<string, number>;
      stop: string | null;
    };
  } | null;
  rows: Listed[];
}

interface CollectionRead {
  state: string | null;
  reason: string | null;
  snapshot: {
    kind: string;
    status: string;
    source: string[];
    reported: number | null;
    received: number;
    stop: string | null;
    failedPages: number;
  } | null;
  rows: {
    count: number;
    fetchIndexInOrder: boolean;
    idsUnique: boolean;
    allFromCollection: boolean;
    withoutRecord: number;
  };
}

/** A store's saved record: counts and pass or fail — no store values. */
interface Result {
  site: string;
  why: string;
  shown: string;
  prefix: string | null;
  list: {
    final: { state: string | null; reason: string | null };
    ms: number | null;
    reported: number | null;
    received: number;
    pagesRead: number;
    failedPages: number;
    duplicates: number;
    warnings: Record<string, number>;
    stop: string | null;
    withoutTitle: number;
    withoutStoreCount: number;
    listsAll: boolean;
  };
  sitemap: {
    files: number;
    named: number;
    inBoth: number;
    onlyInSitemap: number;
    onlyInList: number;
    requests: number;
    statuses: Record<string, number>;
  } | null;
  collections: {
    storeCount: number | null;
    final: { state: string | null; reason: string | null };
    ms: number;
    loaded: number;
    status: string | null;
    stop: string | null;
    failedPages: number;
    sameAsStoreCount: boolean | null;
  }[];
  requests: {
    byKind: Record<Kind, number>;
    statuses: Record<string, number>;
    withCookie: number;
    otherOrigin: number;
    notUnderPrefix: number;
    maxInFlight: number;
  };
  consoleErrors: number;
  failed: string[];
}

const report = (line: string) => process.stdout.write(`${line}\n`);
let context: BrowserContext;
let panel: Page;
let extensionId: string;

test.beforeAll(async () => {
  // '' = a temporary profile, deleted when the context closes: what it saved goes with it.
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
    `tests/live/results/m2-collections-${day}.jsonl`,
    `${JSON.stringify({ at: new Date().toISOString(), ...result })}\n`,
  );
}

/** The newest job of `type` for a store, read from the extension's database. */
async function jobOf(
  storeKey: string,
  type: string,
): Promise<{ id: string; state: string; reason: string | null; done: number } | null> {
  return panel.evaluate(
    async ([key, wanted]) => {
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
        .filter((job) => job.type === wanted)
        .sort((a, b) => (b.createdAt as number) - (a.createdAt as number))[0];
      if (newest === undefined) return null;
      return {
        id: newest.id as string,
        state: newest.state as string,
        reason: (newest.stateReason as string | undefined) ?? null,
        done: (newest.progress as { done: number }).done,
      };
    },
    [storeKey, type] as const,
  );
}

/** Waits until the store's newest job of `type` (other than `after`) has ended. */
async function ended(storeKey: string, type: string, after: string | null): Promise<void> {
  await expect
    .poll(
      async () => {
        const job = await jobOf(storeKey, type);
        return (
          job !== null && job.id !== after && (FINAL.includes(job.state) || job.state === 'paused')
        );
      },
      { timeout: 120_000 },
    )
    .toBe(true)
    .catch(() => undefined);
}

/** The list job's snapshot and its collections, read in the panel. */
async function readList(jobId: string): Promise<ListRead> {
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
            store('collections').getAll(IDBKeyRange.bound([snapshotId], [snapshotId, []])),
          );
    db.close();
    return {
      job:
        job === undefined
          ? null
          : {
              id,
              state: job.state as string,
              reason: (job.stateReason as string | undefined) ?? null,
              done: (job.progress as { done: number }).done,
            },
      snapshot:
        header === undefined
          ? null
          : {
              status: header.status as string,
              market: header.market as string,
              requestMode: header.requestMode as string,
              report: header.report as never,
            },
      rows: rows
        .map((row) => {
          const record = row.record as Record<string, unknown>;
          return {
            handle: record.handle as string,
            id: row.collectionId as string,
            listIndex: row.listIndex as number,
            storeCount:
              typeof record.productsCountReported === 'number'
                ? record.productsCountReported
                : null,
            hasTitle: typeof record.title === 'string' && record.title !== '',
          };
        })
        .sort((a, b) => a.listIndex - b.listIndex),
    };
  }, jobId);
}

/** One collection job's snapshot and rows, read in the panel; only counts come back. */
async function readCollection(jobId: string): Promise<CollectionRead> {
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
    db.close();
    const ids = rows.map((row) => row.productId as string);
    const reportOf = (header?.report ?? {}) as Record<string, unknown>;
    return {
      state: (job?.state as string | undefined) ?? null,
      reason: (job?.stateReason as string | undefined) ?? null,
      snapshot:
        header === undefined
          ? null
          : {
              kind: header.kind as string,
              status: header.status as string,
              source: header.source as string[],
              reported: (reportOf.reported as number | null) ?? null,
              received: reportOf.received as number,
              stop: (reportOf.stop as string | null) ?? null,
              failedPages: (reportOf.failedPages as unknown[]).length,
            },
      rows: {
        count: rows.length,
        fetchIndexInOrder: rows.every((row, i) => row.fetchIndex === i),
        idsUnique: new Set(ids).size === ids.length,
        allFromCollection: rows.every((row) => row.source === 'collection-products.json'),
        withoutRecord: rows.filter((row) => !hashes.has(row.hash as string)).length,
      },
    };
  }, jobId);
}

/** Collection handles a sitemap file names: `/collections/{handle}` addresses only. */
function handlesIn(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].flatMap((match) => {
    try {
      const path = new URL(match[1] as string).pathname;
      const found = /\/collections\/([^/]+)\/?$/.exec(path);
      return found ? [decodeURIComponent(found[1] as string)] : [];
    } catch {
      return [];
    }
  });
}

for (const site of CHOSEN) {
  test(`collections: ${site.url} (${site.why})`, async () => {
    test.setTimeout(300_000);
    const result: Result = {
      site: site.url,
      why: site.why,
      shown: 'not reached',
      prefix: null,
      list: {
        final: { state: null, reason: null },
        ms: null,
        reported: null,
        received: 0,
        pagesRead: 0,
        failedPages: 0,
        duplicates: 0,
        warnings: {},
        stop: null,
        withoutTitle: 0,
        withoutStoreCount: 0,
        listsAll: false,
      },
      sitemap: null,
      collections: [],
      requests: {
        byKind: { list: 0, cart: 0, 'collection-products': 0, other: 0 },
        statuses: {},
        withCookie: 0,
        otherOrigin: 0,
        notUnderPrefix: 0,
        maxInFlight: 0,
      },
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
      const kind: Kind = url.pathname.endsWith('/collections.json')
        ? 'list'
        : url.pathname.endsWith('/cart.js')
          ? 'cart'
          : /\/collections\/[^/]+\/products\.json$/.test(url.pathname)
            ? 'collection-products'
            : 'other';
      const entry: SeenRequest = {
        kind,
        path: url.pathname,
        at: Date.now(),
        status: null,
        failure: null,
        cookie: false,
        referer: false,
        sameOrigin: url.origin === storeOrigin,
      };
      seen.push(entry);
      byRequest.set(request, entry);
      if (kind === 'list' || kind === 'collection-products') {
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
      if (entry.kind === 'list' || entry.kind === 'collection-products') inFlight -= 1;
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
    try {
      await page.goto(site.url, { waitUntil: 'load', timeout: 45_000 }).catch(() => undefined);
      await page.bringToFront();
      const landed = new URL(page.url());
      storeOrigin = landed.origin;
      const storeKey = landed.host;
      await expect(panel.getByText(STRINGS.notConnected)).toBeVisible({ timeout: 15_000 });
      await clickIcon(context, extensionId, page.url());
      await expect(panel.getByRole('heading', { name: STRINGS.storeOnline })).toBeVisible({
        timeout: 45_000,
      });
      result.shown = 'S3';

      panel.on('request', onRequest);
      panel.on('response', onResponse);
      panel.on('requestfailed', onRequestFailed);
      panel.on('console', onConsole);

      // 1. The list (F6 step 1).
      const section = panel.getByRole('region', { name: STRINGS.collections.heading });
      const listStarted = Date.now();
      await panel.getByRole('tab', { name: STRINGS.sections.names.collections }).click();
      await section.getByRole('button', { name: STRINGS.collections.load }).click();
      await ended(storeKey, 'collections-list', null);
      result.list.ms = Date.now() - listStarted;
      const listJob = await jobOf(storeKey, 'collections-list');
      const list = await readList(listJob?.id ?? '');
      result.list.final = { state: list.job?.state ?? null, reason: list.job?.reason ?? null };
      const listReport = list.snapshot?.report;
      if (listReport !== undefined) {
        result.list = {
          ...result.list,
          reported: listReport.reported,
          received: listReport.received,
          pagesRead: listReport.pagesRead,
          failedPages: listReport.failedPages.length,
          duplicates: listReport.duplicates,
          warnings: listReport.warnings,
          stop: listReport.stop,
        };
      }
      result.prefix = list.snapshot?.market ?? null;
      result.list.withoutTitle = list.rows.filter((row) => !row.hasTitle).length;
      result.list.withoutStoreCount = list.rows.filter((row) => row.storeCount === null).length;
      result.list.listsAll = list.rows.some((row) => row.handle === 'all');

      check('the list completed', list.job?.state === 'completed');
      check('its snapshot is complete', list.snapshot?.status === 'complete');
      check('loaded as a public visitor', list.snapshot?.requestMode === 'public');
      check('rows match the count', list.rows.length === result.list.received);
      check('job progress matches the count', list.job?.done === result.list.received);
      check(
        'list order has no gaps',
        list.rows.every((row, i) => row.listIndex === i),
      );
      check(
        'each collection once',
        new Set(list.rows.map((row) => row.id)).size === list.rows.length,
      );
      check(
        'ids kept as digit strings',
        list.rows.every((row) => /^\d{1,20}$/.test(row.id)),
      );
      if (site.url.endsWith('/en')) check('read under /en/', result.prefix === '/en/');

      const shownList = await section.locator('.collections__latest').innerText();
      check(
        'panel count matches',
        shownList.includes(STRINGS.collections.count(result.list.received, result.list.reported)),
      );
      check('panel status matches', shownList.includes(STRINGS.catalog.complete));
      check(
        'the Products section shows no load',
        (await panel.locator('.catalog__latest').count()) === 0,
      );

      // 2. A few collections, the smallest by the store's count (F6 step 2).
      const chosen = list.rows
        .filter((row) => row.storeCount !== null && row.storeCount > 0 && row.handle !== 'all')
        .sort((a, b) => (a.storeCount ?? 0) - (b.storeCount ?? 0) || a.listIndex - b.listIndex)
        .slice(0, COLLECTIONS_LOADED);
      let previous: string | null = null;
      for (const one of chosen) {
        const item = section.locator('.collections__item').filter({
          has: panel.locator('span.panel__muted').getByText(one.handle, { exact: true }),
        });
        const filter = section.getByRole('searchbox', { name: STRINGS.collections.filter });
        await filter.fill(one.handle);
        const started = Date.now();
        await item.first().getByRole('button', { name: STRINGS.collections.loadOneShort }).click();
        await ended(storeKey, 'collection', previous);
        const job = await jobOf(storeKey, 'collection');
        previous = job?.id ?? null;
        const read = await readCollection(job?.id ?? '');
        const loaded = read.snapshot?.received ?? 0;
        result.collections.push({
          storeCount: one.storeCount,
          final: { state: read.state, reason: read.reason },
          ms: Date.now() - started,
          loaded,
          status: read.snapshot?.status ?? null,
          stop: read.snapshot?.stop ?? null,
          failedPages: read.snapshot?.failedPages ?? 0,
          sameAsStoreCount: read.snapshot === null ? null : loaded === one.storeCount,
        });
        const n = result.collections.length;
        if (read.reason === 'collection-not-published') {
          check(`collection ${n}: a 404 saves nothing`, read.snapshot === null);
          continue;
        }
        check(`collection ${n}: completed`, read.state === 'completed');
        check(`collection ${n}: a collection snapshot`, read.snapshot?.kind === 'collection');
        check(
          `collection ${n}: from its own products.json`,
          read.snapshot?.source.length === 1 &&
            read.snapshot.source[0] === 'collection-products.json',
        );
        check(`collection ${n}: no store count trusted`, read.snapshot?.reported === null);
        check(`collection ${n}: rows match`, read.rows.count === loaded);
        check(`collection ${n}: its order has no gaps`, read.rows.fetchIndexInOrder);
        check(`collection ${n}: each product once`, read.rows.idsUnique);
        check(`collection ${n}: every row from the collection`, read.rows.allFromCollection);
        check(`collection ${n}: every row has its record`, read.rows.withoutRecord === 0);
        const shown = await item.first().innerText();
        check(
          `collection ${n}: the panel says what was loaded`,
          shown.includes(
            loaded === 0
              ? STRINGS.collections.noProducts
              : STRINGS.collections.loaded(loaded, read.snapshot?.status === 'complete'),
          ),
        );
      }
      await section
        .getByRole('searchbox', { name: STRINGS.collections.filter })
        .fill('')
        .catch(() => undefined);

      // 3. Requests: polite, private, and only the store's own lists (F6, P9).
      await Promise.all(headerReads);
      for (const one of seen) {
        result.requests.byKind[one.kind] += 1;
        const key = `${one.kind} ${one.status ?? one.failure ?? 'none'}`;
        result.requests.statuses[key] = (result.requests.statuses[key] ?? 0) + 1;
      }
      const prefix = result.prefix ?? '/';
      result.requests.withCookie = seen.filter((one) => one.cookie).length;
      result.requests.otherOrigin = seen.filter((one) => !one.sameOrigin).length;
      result.requests.notUnderPrefix = seen.filter((one) => !one.path.startsWith(prefix)).length;
      check('no other kind of request', result.requests.byKind.other === 0);
      check('one /cart.js per collection loaded', result.requests.byKind.cart === chosen.length);
      check('every request on the store’s own origin', result.requests.otherOrigin === 0);
      check('every request under the pinned prefix', result.requests.notUnderPrefix === 0);
      check('no cookies sent', result.requests.withCookie === 0);
      check(
        'no referrer sent',
        seen.every((one) => !one.referer || one.status === null),
      );
      check('at most 4 pages at once', result.requests.maxInFlight <= 4);
      check(
        'no 429, 430 or 403',
        !seen.some((one) => one.status === 429 || one.status === 430 || one.status === 403),
      );
      check(
        'the list asked for its pages only',
        result.requests.byKind.list === result.list.pagesRead + result.list.failedPages,
      );
      check('no console errors in the panel', result.consoleErrors === 0);

      // 4. What the sitemap names that the list doesn't (SRS F6 edge cases, V265). The check's
      // own requests, from the store's page, without cookies; not counted above.
      const sitemap = await page.evaluate(
        async ({ origin, files }) => {
          const statuses: Record<string, number> = {};
          let requests = 0;
          const get = async (url: string): Promise<string | null> => {
            requests += 1;
            try {
              const answer = await fetch(url, {
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
              });
              statuses[answer.status] = (statuses[answer.status] ?? 0) + 1;
              return answer.ok ? await answer.text() : null;
            } catch {
              statuses.failed = (statuses.failed ?? 0) + 1;
              return null;
            }
          };
          const index = await get(`${origin}/sitemap.xml`);
          const locs = [...(index ?? '').matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(
            (match) => match[1] as string,
          );
          // The store's own files, not a market or language copy (`/en-fr/sitemap_…`).
          const own = locs.filter((loc) => {
            try {
              return /^\/sitemap_collections_\d+\.xml/.test(new URL(loc).pathname);
            } catch {
              return false;
            }
          });
          const texts: string[] = [];
          for (const loc of own.slice(0, files)) {
            const text = await get(loc);
            if (text !== null) texts.push(text);
          }
          return { files: own.length, texts, requests, statuses };
        },
        { origin: storeOrigin, files: SITEMAP_FILES },
      );
      const named = new Set(sitemap.texts.flatMap(handlesIn));
      const listed = new Set(list.rows.map((row) => row.handle));
      result.sitemap = {
        files: sitemap.files,
        named: named.size,
        inBoth: [...named].filter((handle) => listed.has(handle)).length,
        onlyInSitemap: [...named].filter((handle) => !listed.has(handle)).length,
        onlyInList: [...listed].filter((handle) => !named.has(handle)).length,
        requests: sitemap.requests,
        statuses: sitemap.statuses,
      };
    } finally {
      panel.off('request', onRequest);
      panel.off('response', onResponse);
      panel.off('requestfailed', onRequestFailed);
      panel.off('console', onConsole);
      await page.close().catch(() => undefined);
      save(result);
      report(
        `  ${site.url} → list ${result.list.final.state ?? 'not finished'} (${result.list.received} of ${result.list.reported ?? '?'}); ${result.collections.length} collections loaded; sitemap only ${result.sitemap?.onlyInSitemap ?? '?'}, list only ${result.sitemap?.onlyInList ?? '?'}${result.failed.length ? `; failed: ${result.failed.join(', ')}` : ''}`,
      );
      report(JSON.stringify(result, null, 1));
      await panel.waitForTimeout(PAUSE_MS);
    }
  });
}
