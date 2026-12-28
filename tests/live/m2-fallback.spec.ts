// M2 slice C's fallback loads on live stores (SRS F5-FB; docs/DESIGN.md §5.3, §6.2, §6.3, §6.6).
// The built extension runs in Playwright's Chromium in a visible window; each store gets a real
// toolbar click, then "Load all products" as a reference. No matrix store answers `products.json`
// empty beside a count any more (docs/MATRIX.md Finding 4), so the second load's `products.json`
// is answered empty by this browser itself — the store is never asked for it — and the panel then
// offers its fallbacks, which read the real store. Each fallback's products are compared, field
// by field, with the reference load.
//
// Polite and private (docs/DESIGN.md §13.7): two stores from the store matrix, one at a time.
// Shopify's own demo store gets both fallbacks in full (about 40 requests). The small JPY store
// gets the Storefront API way and the sitemap way only up to its question (more than 50 requests),
// which is then cancelled. The browser profile is a temporary one, deleted when the run ends. A
// store's record keeps counts, request kinds and statuses, timings, value shapes (each digit
// written 9, each letter a) and pass or fail — never a product, price or currency code. It is
// appended to tests/live/results/ (git-ignored).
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
import { STRINGS } from '../../src/shared/strings';
import { dist, pageUrl, serviceWorkerOf } from '../e2e/extension';
import { clickIcon } from '../e2e/page-fixture';

interface Site {
  url: string;
  /** The store matrix row (docs/MATRIX.md) and what the site checks. */
  why: string;
  /** `full`: the sitemap way runs to the end; `ask`: only to its question, then cancelled. */
  sitemap: 'full' | 'ask';
}

const SITES: Site[] = [
  {
    url: 'https://theme-dawn-demo.myshopify.com/',
    why: 'row 1: Shopify’s own demo, 32 products; both fallbacks in full',
    sitemap: 'full',
  },
  {
    url: 'https://store.yuimanakazato.com/en',
    why: 'rows 4 and 10: JPY under /en/; the Storefront API way, and the sitemap way to its question',
    sitemap: 'ask',
  },
];

/** `LIVE_SITES=host,host`: run only these stores (a rerun spares the others a second load). */
const ONLY = (process.env.LIVE_SITES ?? '').split(',').filter(Boolean);
const CHOSEN =
  ONLY.length === 0 ? SITES : SITES.filter((site) => ONLY.includes(new URL(site.url).host));

const PAUSE_MS = 5_000;
const FINAL = ['completed', 'completed_with_gaps', 'failed', 'cancelled'];

type Kind = 'cart' | 'products' | 'graphql' | 'sitemap' | 'product-js' | 'other';

interface SeenRequest {
  kind: Kind;
  method: string;
  at: number;
  status: number | null;
  failure: string | null;
  cookie: boolean;
  referer: boolean;
  sameOrigin: boolean;
  underPrefix: boolean;
  /** GraphQL only: whether the query named a country and a language (§6.3). */
  countryNamed: boolean | null;
  countryIsVisits: boolean | null;
  languageNamed: boolean | null;
}

interface Job {
  id: string;
  state: string;
  reason: string | null;
  done: number;
  ask: { unit: string; requests: number | null; perRequest: number | null } | null;
}

/** One field compared between the reference load and a fallback's, as counts and shapes. */
interface FieldDiff {
  compared: number;
  differ: number;
  /** Up to 4 distinct `reference shape → fallback shape` pairs; shapes carry no store text. */
  shapes: string[];
}

interface Comparison {
  referenceProducts: number;
  fallbackProducts: number;
  /** Ids in one load only. */
  onlyInReference: number;
  onlyInFallback: number;
  variantsOnlyInReference: number;
  variantsOnlyInFallback: number;
  fields: Record<string, FieldDiff>;
  /** Values the reference lacks and the fallback has (barcodes, alt text …): how many. */
  filled: Record<string, number>;
  /** Values neither load has: how many, per field. */
  bothBlank: Record<string, number>;
  /** Text that differs but means the same: amounts equal as numbers, dates as instants. */
  sameValue: Record<string, { differ: number; sameValue: number }>;
  /**
   * The fallback's variant → image links, scored against the reference (§6.2): links to the
   * product's first image (Storefront's `ProductVariant.image` falls back to it) or to another,
   * right or wrong; and how two rules for the first image would score.
   */
  imageLinks: {
    toFirst: { right: number; wrong: number };
    toOther: { right: number; wrong: number };
    /** Blank every link to the first image: right links lost, wrong ones kept. */
    blankFirst: { lost: number; wrongKept: number };
    /** Blank them only where every variant of the product links to the first image. */
    blankWhenAllFirst: { lost: number; wrongKept: number };
  };
}

interface Loaded {
  job: Job | null;
  snapshot: {
    status: string;
    currencyConfirmed: boolean;
    source: string[];
    market: string;
    report: CatalogReport;
  } | null;
  rows: {
    count: number;
    fetchIndexInOrder: boolean;
    idsUnique: boolean;
    sources: string[];
    withoutRecord: number;
  };
  /** Job items (sitemap load): how many, and by status. */
  items: Record<string, number>;
}

interface FallbackResult {
  final: { state: string | null; reason: string | null };
  ms: number | null;
  complete: boolean;
  report: Omit<CatalogReport, 'variantsMayBeCut' | 'variantsUnread'> & {
    variantsMayBeCut: number;
    variantsUnread: number;
  };
  /** Compared in memory with the reference load's currency; never saved itself. */
  sameCurrencyAsReference: boolean | null;
  requests: { byKind: Record<string, number>; statuses: Record<string, number> };
  ask: Job['ask'];
  items: Record<string, number>;
  comparison: Comparison | null;
}

interface Result {
  /** GraphQL answers' variant weights: units, and value shapes (digits as 9), counted. */
  graphqlWeights: { units: Record<string, number>; shapes: Record<string, number> };
  site: string;
  why: string;
  landedOn: string | null;
  prefix: string | null;
  reference: { state: string | null; received: number; reported: number | null };
  offerShown: boolean;
  graphql: FallbackResult | null;
  sitemap: FallbackResult | null;
  requests: {
    total: number;
    withCookie: number;
    otherOrigin: number;
    notUnderPrefix: number;
    maxInFlight: number;
    graphqlCountryNamed: number;
    graphqlCountryNotVisits: number;
    graphqlLanguageNamed: number;
  };
  consoleErrors: number;
  failed: string[];
}

const say = (line: string) => process.stdout.write(`${line}\n`);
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
    `tests/live/results/m2-fallback-${day}.jsonl`,
    `${JSON.stringify({ at: new Date().toISOString(), ...result })}\n`,
  );
}

/** The newest catalog job of a store, read from the extension's database. */
async function newestJob(storeKey: string): Promise<Job | null> {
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
    const cursor = newest.cursor as { ask?: Record<string, unknown> | null } | null;
    const ask = cursor?.ask ?? null;
    return {
      id: newest.id as string,
      state: newest.state as string,
      reason: (newest.stateReason as string | undefined) ?? null,
      done: (newest.progress as { done: number }).done,
      ask:
        ask === null
          ? null
          : {
              unit: String(ask.unit),
              requests: (ask.requests as number | null) ?? null,
              perRequest: (ask.perRequest as number | null) ?? null,
            },
    };
  }, storeKey);
}

/** A job's snapshot header, its rows' checks and its items, read in the panel; counts only. */
async function readLoad(jobId: string): Promise<Loaded & { currency: string | null }> {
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
    const items = await ask<Record<string, unknown>[]>(
      store('jobItems').getAll(IDBKeyRange.bound([id, -Infinity], [id, Infinity])),
    );
    db.close();
    const ids = rows.map((row) => row.productId as string);
    const byStatus: Record<string, number> = {};
    for (const item of items) {
      const key = `${String(item.status)}${item.reason === undefined ? '' : `:${String(item.reason)}`}`;
      byStatus[key] = (byStatus[key] ?? 0) + 1;
    }
    const cursor = job?.cursor as { ask?: Record<string, unknown> | null } | null | undefined;
    const pending = cursor?.ask ?? null;
    return {
      job:
        job === undefined
          ? null
          : {
              id,
              state: job.state as string,
              reason: (job.stateReason as string | undefined) ?? null,
              done: (job.progress as { done: number }).done,
              ask:
                pending === null
                  ? null
                  : {
                      unit: String(pending.unit),
                      requests: (pending.requests as number | null) ?? null,
                      perRequest: (pending.perRequest as number | null) ?? null,
                    },
            },
      snapshot:
        header === undefined
          ? null
          : {
              status: header.status as string,
              currencyConfirmed: header.currencyConfirmed === true,
              source: header.source as string[],
              market: header.market as string,
              report: header.report as never,
            },
      currency: typeof header?.currency === 'string' ? header.currency : null,
      rows: {
        count: rows.length,
        fetchIndexInOrder: rows.every((row, i) => row.fetchIndex === i),
        idsUnique: new Set(ids).size === ids.length,
        sources: [...new Set(rows.map((row) => String(row.source)))],
        withoutRecord: rows.filter((row) => !hashes.has(row.hash as string)).length,
      },
      items: byStatus,
    };
  }, jobId);
}

/**
 * Compares a fallback's products with the reference load's, inside the panel: only counts and
 * shapes come back. Prices are compared only when both loads have the same currency.
 */
async function compare(
  referenceJob: string,
  fallbackJob: string,
  pricesComparable: boolean,
): Promise<Comparison> {
  return panel.evaluate(
    async ({ referenceJob, fallbackJob, pricesComparable }) => {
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
      type Variant = Record<string, unknown> & { id: string };
      type Product = Record<string, unknown> & {
        id: string;
        variants: Variant[];
        images: Record<string, unknown>[];
        options: { name: string; values: string[] }[];
        tags: string[];
      };
      const productsOf = async (jobId: string): Promise<Map<string, Product>> => {
        const job = await ask<{ snapshotId?: string } | undefined>(store('jobs').get(jobId));
        const snapshotId = job?.snapshotId;
        const products = new Map<string, Product>();
        if (snapshotId === undefined) return products;
        const rows = await ask<{ productId: string; hash: string }[]>(
          store('snapshotProducts')
            .index('snapshotFetchIndex')
            .getAll(IDBKeyRange.bound([snapshotId, -Infinity], [snapshotId, Infinity])),
        );
        for (const row of rows) {
          const record = await ask<{ product: Product } | undefined>(
            store('productRecords').get(row.hash),
          );
          if (record) products.set(row.productId, record.product);
        }
        return products;
      };
      const reference = await productsOf(referenceJob);
      const fallback = await productsOf(fallbackJob);
      db.close();

      // A value's shape: digits as 9, letters as a, anything else as itself, cut to 32.
      const shape = (value: unknown): string => {
        if (value === undefined) return '∅';
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        return text
          .slice(0, 32)
          .replace(/[0-9]/g, '9')
          .replace(/[A-Za-z]/g, 'a')
          .replace(/[^\x20-\x7e]/g, '*');
      };
      const fields: Record<string, { compared: number; differ: number; shapes: string[] }> = {};
      const filled: Record<string, number> = {};
      const bothBlank: Record<string, number> = {};
      const sameValue: Record<string, { differ: number; sameValue: number }> = {};
      // Amounts compared as numbers and dates as instants, for this check only; never stored.
      const meaning = (name: string, value: unknown): number | null => {
        if (typeof value !== 'string') return null;
        if (/price|Price/.test(name)) return Number(value);
        if (/At$/.test(name)) return Date.parse(value);
        return null;
      };
      const field = (name: string, a: unknown, b: unknown) => {
        if (a === undefined && b === undefined) {
          bothBlank[name] = (bothBlank[name] ?? 0) + 1;
          return;
        }
        if (a === undefined && b !== undefined) {
          filled[name] = (filled[name] ?? 0) + 1;
          return;
        }
        const ma = meaning(name, a);
        const mb = meaning(name, b);
        if (ma !== null && mb !== null && JSON.stringify(a) !== JSON.stringify(b)) {
          const same = (sameValue[name] ??= { differ: 0, sameValue: 0 });
          same.differ += 1;
          if (ma === mb && !Number.isNaN(ma)) same.sameValue += 1;
        }
        const entry = (fields[name] ??= { compared: 0, differ: 0, shapes: [] });
        entry.compared += 1;
        if (JSON.stringify(a) === JSON.stringify(b)) return;
        entry.differ += 1;
        const pair = `${shape(a)} → ${shape(b)}`;
        if (entry.shapes.length < 4 && !entry.shapes.includes(pair)) entry.shapes.push(pair);
      };
      const path = (src: unknown) => {
        try {
          return new URL(String(src), 'https://x.invalid').pathname;
        } catch {
          return String(src);
        }
      };

      const imageLinks = {
        toFirst: { right: 0, wrong: 0 },
        toOther: { right: 0, wrong: 0 },
        blankFirst: { lost: 0, wrongKept: 0 },
        blankWhenAllFirst: { lost: 0, wrongKept: 0 },
      };
      let onlyInReference = 0;
      let onlyInFallback = 0;
      let variantsOnlyInReference = 0;
      let variantsOnlyInFallback = 0;
      for (const id of fallback.keys()) if (!reference.has(id)) onlyInFallback += 1;
      for (const [id, a] of reference) {
        const b = fallback.get(id);
        if (b === undefined) {
          onlyInReference += 1;
          continue;
        }
        for (const name of [
          'handle',
          'title',
          'vendor',
          'productType',
          'createdAt',
          'publishedAt',
        ]) {
          field(name, a[name], b[name]);
        }
        field('bodyHtml', a.bodyHtml, b.bodyHtml);
        field('tags', [...a.tags].sort(), [...b.tags].sort());
        field(
          'options',
          a.options.map((option) => option.name),
          b.options.map((option) => option.name),
        );
        field(
          'option values',
          a.options.map((option) => option.values),
          b.options.map((option) => option.values),
        );
        field('image count', a.images.length, b.images.length);
        field(
          'image paths',
          a.images.map((image) => path(image.src)),
          b.images.map((image) => path(image.src)),
        );
        field(
          'image alt',
          a.images.map((image) => image.alt ?? null),
          b.images.map((image) => image.alt ?? null),
        );
        field(
          'image variant ids',
          a.images.map((image) => [...((image.variantIds as string[]) ?? [])].sort()),
          b.images.map((image) => [...((image.variantIds as string[]) ?? [])].sort()),
        );
        field('variant count', a.variants.length, b.variants.length);
        field(
          'variant order',
          a.variants.map((variant) => variant.id),
          b.variants.map((variant) => variant.id),
        );
        const theirs = new Map(b.variants.map((variant) => [variant.id, variant]));
        const first = b.images[0]?.id;
        const allFirst =
          first !== undefined && b.variants.every((variant) => variant.imageId === first);
        for (const vb of b.variants) {
          if (vb.imageId === undefined) continue;
          const truth = a.variants.find((variant) => variant.id === vb.id)?.imageId;
          const right = truth === vb.imageId;
          const toFirst = vb.imageId === first;
          const bucket = toFirst ? imageLinks.toFirst : imageLinks.toOther;
          if (right) bucket.right += 1;
          else bucket.wrong += 1;
          if (toFirst && right) imageLinks.blankFirst.lost += 1;
          if (!toFirst && !right) imageLinks.blankFirst.wrongKept += 1;
          const blanked = toFirst && allFirst;
          if (blanked && right) imageLinks.blankWhenAllFirst.lost += 1;
          if (!blanked && !right) imageLinks.blankWhenAllFirst.wrongKept += 1;
        }
        for (const id of theirs.keys()) {
          if (!a.variants.some((variant) => variant.id === id)) variantsOnlyInFallback += 1;
        }
        for (const va of a.variants) {
          const vb = theirs.get(va.id);
          if (vb === undefined) {
            variantsOnlyInReference += 1;
            continue;
          }
          const names = [
            'title',
            'options',
            'sku',
            'barcode',
            'available',
            'grams',
            'requiresShipping',
            'taxable',
            'imageId',
            'position',
            'imageAlt',
          ];
          if (pricesComparable) names.push('price', 'compareAtPrice');
          for (const name of names) field(`variant ${name}`, va[name], vb[name]);
        }
      }
      return {
        referenceProducts: reference.size,
        fallbackProducts: fallback.size,
        onlyInReference,
        onlyInFallback,
        variantsOnlyInReference,
        variantsOnlyInFallback,
        fields,
        filled,
        bothBlank,
        sameValue,
        imageLinks,
      };
    },
    { referenceJob, fallbackJob, pricesComparable },
  );
}

function kindOf(url: URL): Kind {
  const path = url.pathname;
  if (path.endsWith('/cart.js')) return 'cart';
  if (path.endsWith('/products.json')) return 'products';
  if (/\/api\/[^/]+\/graphql\.json$/.test(path)) return 'graphql';
  if (path.endsWith('.xml')) return 'sitemap';
  if (/\/products\/[^/]+\.js$/.test(path)) return 'product-js';
  return 'other';
}

for (const site of CHOSEN) {
  test(`fallbacks: ${site.url} (${site.why})`, async () => {
    test.setTimeout(360_000);
    const result: Result = {
      graphqlWeights: { units: {}, shapes: {} },
      site: site.url,
      why: site.why,
      landedOn: null,
      prefix: null,
      reference: { state: null, received: 0, reported: null },
      offerShown: false,
      graphql: null,
      sitemap: null,
      requests: {
        total: 0,
        withCookie: 0,
        otherOrigin: 0,
        notUnderPrefix: 0,
        maxInFlight: 0,
        graphqlCountryNamed: 0,
        graphqlCountryNotVisits: 0,
        graphqlLanguageNamed: 0,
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
    let prefix = '/';
    let visitCountry: string | null = null;
    const onRequest = (request: Request) => {
      if (!/^https?:/.test(request.url())) return;
      const url = new URL(request.url());
      const kind = kindOf(url);
      let variables: Record<string, unknown> | null = null;
      if (kind === 'graphql') {
        try {
          variables =
            (JSON.parse(request.postData() ?? '{}') as { variables?: never }).variables ?? {};
        } catch {
          variables = {};
        }
      }
      const country = variables === null ? null : (variables.country ?? null);
      const entry: SeenRequest = {
        kind,
        method: request.method(),
        at: Date.now(),
        status: null,
        failure: null,
        cookie: false,
        referer: false,
        sameOrigin: url.origin === storeOrigin,
        // GraphQL and the sitemap index sit at the root; everything else under the load's prefix.
        underPrefix:
          kind === 'graphql' || url.pathname === '/sitemap.xml' || url.pathname.startsWith(prefix),
        countryNamed: variables === null ? null : country !== null,
        countryIsVisits: variables === null || country === null ? null : country === visitCountry,
        languageNamed: variables === null ? null : (variables.language ?? null) !== null,
      };
      seen.push(entry);
      byRequest.set(request, entry);
      inFlight += 1;
      result.requests.maxInFlight = Math.max(result.requests.maxInFlight, inFlight);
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
      inFlight -= 1;
    };
    const weightReads: Promise<void>[] = [];
    const onResponse = (response: PlaywrightResponse) => {
      settle(response.request(), response.status(), null);
      if (byRequest.get(response.request())?.kind !== 'graphql') return;
      weightReads.push(
        response.json().then(
          (body: unknown) => {
            const data = (body as { data?: Record<string, unknown> }).data ?? {};
            const products =
              (data.products as { nodes?: unknown[] } | undefined)?.nodes ??
              (data.product === undefined ? [] : [data.product]);
            for (const product of products) {
              const variants =
                (product as { variants?: { nodes?: Record<string, unknown>[] } }).variants?.nodes ??
                [];
              for (const variant of variants) {
                const unit = String(variant.weightUnit ?? 'none');
                const weights = result.graphqlWeights;
                weights.units[unit] = (weights.units[unit] ?? 0) + 1;
                const shape = String(variant.weight ?? 'null').replace(/[0-9]/g, '9');
                weights.shapes[shape] = (weights.shapes[shape] ?? 0) + 1;
              }
            }
          },
          () => undefined,
        ),
      );
    };
    const onRequestFailed = (request: Request) =>
      settle(request, null, request.failure()?.errorText ?? 'failed');
    const onConsole = (message: ConsoleMessage) => {
      if (message.type() !== 'error') return;
      if (message.text().startsWith('Failed to load resource:')) return;
      result.consoleErrors += 1;
      say(`  panel console error: ${message.text().slice(0, 200)}`);
    };

    const page = await context.newPage();
    const jobs = panel.locator('.jobs');
    let storeKey = '';
    const settled = async (previous: string | null, timeout: number): Promise<Job | null> => {
      await expect
        .poll(
          async () => {
            const now = await newestJob(storeKey);
            return (
              now !== null &&
              now.id !== previous &&
              (FINAL.includes(now.state) || now.state === 'paused')
            );
          },
          { timeout },
        )
        .toBe(true)
        .catch(() => undefined);
      return newestJob(storeKey);
    };

    try {
      await page.goto(site.url, { waitUntil: 'load', timeout: 45_000 }).catch(() => undefined);
      await page.bringToFront();
      const landed = new URL(page.url());
      result.landedOn = `${landed.origin}${landed.pathname}`;
      storeOrigin = landed.origin;
      storeKey = landed.host;
      visitCountry = await page
        .evaluate(() => {
          const shopify = (window as unknown as { Shopify?: { country?: unknown } }).Shopify;
          return typeof shopify?.country === 'string' ? shopify.country : null;
        })
        .catch(() => null);
      await expect(panel.getByText(STRINGS.notConnected)).toBeVisible({ timeout: 15_000 });
      await clickIcon(context, extensionId, page.url());
      await expect(panel.getByRole('heading', { name: STRINGS.storeOnline })).toBeVisible({
        timeout: 45_000,
      });
      panel.on('console', onConsole);

      // 1. The reference: an ordinary load from products.json.
      await panel.getByRole('tab', { name: STRINGS.sections.names.products }).click();
      await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
      const reference = await settled(null, 120_000);
      const referenceLoad = await readLoad(reference?.id ?? '');
      result.reference = {
        state: referenceLoad.job?.state ?? null,
        received: referenceLoad.snapshot?.report.received ?? 0,
        reported: referenceLoad.snapshot?.report.reported ?? null,
      };
      prefix = referenceLoad.snapshot?.market ?? '/';
      result.prefix = prefix;
      check('the reference load completed', referenceLoad.job?.state === 'completed');

      // 2. products.json answered empty by this browser — the store isn't asked — so the panel
      //    offers the fallbacks, as for a store that doesn't list its products here (R204).
      await panel.route(
        (url) => url.pathname.endsWith('/products.json'),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: '{"products":[]}',
          }),
      );
      await panel.getByRole('button', { name: STRINGS.catalog.load }).click();
      const empty = await settled(reference?.id ?? null, 60_000);
      await panel.unrouteAll({ behavior: 'wait' });
      const emptyLoad = await readLoad(empty?.id ?? '');
      check('the empty list is told apart', emptyLoad.snapshot?.report.emptyButReported === true);
      const graphqlButton = panel.getByRole('button', { name: STRINGS.catalog.fallback.graphql });
      const sitemapButton = panel.getByRole('button', { name: STRINGS.catalog.fallback.sitemap });
      result.offerShown = await graphqlButton.waitFor({ timeout: 10_000 }).then(
        () => true,
        () => false,
      );
      check('both fallbacks are offered', result.offerShown && (await sitemapButton.isVisible()));

      panel.on('request', onRequest);
      panel.on('response', onResponse);
      panel.on('requestfailed', onRequestFailed);

      const run = async (
        button: typeof graphqlButton,
        previous: string | null,
        mode: 'full' | 'ask',
      ): Promise<{ job: Job | null; result: FallbackResult; currency: string | null }> => {
        const from = seen.length;
        const startedAt = Date.now();
        await button.click();
        let job = await settled(previous, 180_000);
        const out: FallbackResult = {
          final: { state: null, reason: null },
          ms: null,
          complete: false,
          report: {
            reported: null,
            received: 0,
            pagesRead: 0,
            failedPages: [],
            duplicates: 0,
            variantsMayBeCut: 0,
            variantsUnread: 0,
            warnings: {},
            stop: null,
            emptyButReported: false,
          },
          sameCurrencyAsReference: null,
          requests: { byKind: {}, statuses: {} },
          ask: job?.ask ?? null,
          items: {},
          comparison: null,
        };
        if (job?.state === 'paused' && job.reason === 'needs-approval') {
          // The question is on screen with its Continue button.
          const askLine = panel.locator('.jobs').getByRole('button', {
            name: STRINGS.catalog.ask.continue,
          });
          check('the question has a Continue button', await askLine.isVisible());
          if (mode === 'ask') {
            await jobs.getByRole('button', { name: STRINGS.jobs.cancel }).click();
            await expect.poll(async () => (await newestJob(storeKey))?.state).toBe('cancelled');
          } else {
            check('asked only when expected', false);
            await jobs.getByRole('button', { name: STRINGS.jobs.cancel }).click();
          }
          job = await newestJob(storeKey);
        }
        out.ms = Date.now() - startedAt;
        await Promise.all(headerReads);
        await Promise.all(weightReads);
        const load = await readLoad(job?.id ?? '');
        out.final = { state: load.job?.state ?? null, reason: load.job?.reason ?? null };
        out.items = load.items;
        if (load.snapshot !== null) {
          out.complete = isComplete(load.snapshot.report);
          const { variantsMayBeCut, variantsUnread, ...rest } = load.snapshot.report;
          out.report = {
            ...rest,
            variantsMayBeCut: variantsMayBeCut.length,
            variantsUnread: (variantsUnread ?? []).length,
          };
          check(
            `${button === graphqlButton ? 'GraphQL' : 'sitemap'}: rows match the count`,
            load.rows.count === load.snapshot.report.received,
          );
          check('store order has no gaps', load.rows.fetchIndexInOrder);
          check('each product once', load.rows.idsUnique);
          check('every row has its record', load.rows.withoutRecord === 0);
        }
        for (const one of seen.slice(from)) {
          out.requests.byKind[one.kind] = (out.requests.byKind[one.kind] ?? 0) + 1;
          const key = `${one.kind} ${String(one.status ?? one.failure ?? 'none')}`;
          out.requests.statuses[key] = (out.requests.statuses[key] ?? 0) + 1;
        }
        return { job, result: out, currency: load.currency };
      };

      // 3. The Storefront API way.
      const graphql = await run(graphqlButton, empty?.id ?? null, 'full');
      result.graphql = graphql.result;
      graphql.result.sameCurrencyAsReference =
        graphql.currency === null || referenceLoad.currency === null
          ? null
          : graphql.currency === referenceLoad.currency;
      check('GraphQL: completed', graphql.result.final.state === 'completed');
      check('GraphQL: asked the API', (graphql.result.requests.byKind.graphql ?? 0) > 0);
      if (graphql.job !== null && reference !== null) {
        graphql.result.comparison = await compare(
          reference.id,
          graphql.job.id,
          graphql.result.sameCurrencyAsReference === true,
        );
      }
      const links = graphql.result.comparison?.imageLinks;
      check(
        'GraphQL: no variant linked to the first image, and no wrong link (§6.2)',
        links !== undefined &&
          links.toFirst.right + links.toFirst.wrong === 0 &&
          links.toOther.wrong === 0,
      );
      check(
        'GraphQL: every weight left blank is counted',
        (graphql.result.report.warnings['weight-not-grams'] ?? 0) >=
          (graphql.result.comparison?.fields['variant grams']?.differ ?? 0),
      );
      check(
        'GraphQL: prices equal the reference’s as amounts',
        !graphql.result.sameCurrencyAsReference ||
          (graphql.result.comparison?.sameValue['variant price']?.sameValue ?? 0) ===
            (graphql.result.comparison?.fields['variant price']?.differ ?? 0),
      );
      const graphqlText = await panel
        .locator('.catalog__latest')
        .innerText()
        .catch(() => '');
      check(
        'GraphQL: the panel names its source',
        graphqlText.includes(STRINGS.catalog.source['storefront-graphql']),
      );
      check(
        'GraphQL: the panel shows the count',
        graphqlText.includes(
          STRINGS.catalog.count(graphql.result.report.received, graphql.result.report.reported),
        ),
      );

      // 4. The sitemap way: in full, or to its question.
      const sitemap = await run(sitemapButton, graphql.job?.id ?? null, site.sitemap);
      result.sitemap = sitemap.result;
      sitemap.result.sameCurrencyAsReference =
        sitemap.currency === null || referenceLoad.currency === null
          ? null
          : sitemap.currency === referenceLoad.currency;
      if (site.sitemap === 'full') {
        check(
          'sitemap: finished',
          sitemap.result.final.state === 'completed' ||
            sitemap.result.final.state === 'completed_with_gaps',
        );
        if (sitemap.job !== null && reference !== null) {
          sitemap.result.comparison = await compare(
            reference.id,
            sitemap.job.id,
            sitemap.result.sameCurrencyAsReference === true,
          );
        }
        const sitemapText = await panel
          .locator('.catalog__latest')
          .innerText()
          .catch(() => '');
        check(
          'sitemap: the panel names its source',
          sitemapText.includes(STRINGS.catalog.source['product.js']),
        );
      } else {
        check('sitemap: asked about its products', sitemap.result.ask?.unit === 'products');
        check(
          'sitemap: no product asked for before the OK',
          (sitemap.result.requests.byKind['product-js'] ?? 0) === 0,
        );
        check('sitemap: cancelled', sitemap.result.final.state === 'cancelled');
      }

      // Every request the fallbacks made: polite, private, on the store's own site (P9, B8).
      result.requests = {
        ...result.requests,
        total: seen.length,
        withCookie: seen.filter((one) => one.cookie).length,
        otherOrigin: seen.filter((one) => !one.sameOrigin).length,
        notUnderPrefix: seen.filter((one) => !one.underPrefix).length,
        graphqlCountryNamed: seen.filter((one) => one.countryNamed === true).length,
        graphqlCountryNotVisits: seen.filter((one) => one.countryIsVisits === false).length,
        graphqlLanguageNamed: seen.filter((one) => one.languageNamed === true).length,
      };
      check(
        'no products.json asked for by a fallback',
        !seen.some((one) => one.kind === 'products'),
      );
      check('no other kind of request', !seen.some((one) => one.kind === 'other'));
      check(
        'GraphQL only by POST',
        seen.every((one) => one.kind !== 'graphql' || one.method === 'POST'),
      );
      check('every request on the store’s own origin', result.requests.otherOrigin === 0);
      check('every request under the load’s prefix', result.requests.notUnderPrefix === 0);
      check('no cookies sent', result.requests.withCookie === 0);
      check(
        'no referrer sent',
        seen.every((one) => !one.referer || one.status === null),
      );
      check('at most 4 requests at once', result.requests.maxInFlight <= 4);
      check(
        'no 429, 430 or 403',
        !seen.some((one) => one.status === 429 || one.status === 430 || one.status === 403),
      );
      // §6.3: the visit's market only under a prefix other than `/`.
      const named = result.requests.graphqlCountryNamed > 0;
      check('GraphQL names a country only under a prefix', named === (prefix !== '/'));
      check('a named country is the visit’s', result.requests.graphqlCountryNotVisits === 0);
      check('no console errors in the panel', result.consoleErrors === 0);
      check('a complete GraphQL report', result.graphql?.complete === true);
    } finally {
      panel.off('request', onRequest);
      panel.off('response', onResponse);
      panel.off('requestfailed', onRequestFailed);
      panel.off('console', onConsole);
      await panel.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined);
      await page.close().catch(() => undefined);
      save(result);
      say(`  ${site.url}: ${JSON.stringify(result, null, 1)}`);
      await panel.waitForTimeout(PAUSE_MS);
    }
  });
}
