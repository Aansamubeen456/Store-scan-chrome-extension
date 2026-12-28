// The live check's readers (docs/DESIGN.md §13.7, D59): each of Store Scan's own readers asks its one
// thing of the store whose page this runs in, and says whether it still finds what it needs (§6.7).
// This file is built into one script and run in that page (`run.ts`), so its requests are a shopper's
// browser's, to the store's own address.
//
// Polite: one request at a time with a pause between them, never more than five to a store, nothing
// asked twice, and a store that turns us away is left alone. What comes back leaves the page only as
// the words below and as names of Shopify's or our own: never a product, a price or an address.
import { readAnswer, type Answer } from '../../../src/core/net/answer';
import { request, type Expect } from '../../../src/core/net/request';
import type { CollectionRecord } from '../../../src/core/shopify/collections';
import {
  collectionProductsUrl,
  collectionsPageUrl,
  isCollectionsPage,
  readCollectionsPage,
} from '../../../src/core/shopify/collections';
import type { ProductRecord } from '../../../src/core/catalog/record';
import { bestSellingUrl, readRanking } from '../../../src/core/shopify/bestsellers';
import type { Warnings } from '../../../src/core/shopify/convert';
import { readEmbeddedShopify } from '../../../src/core/shopify/embedded';
import {
  DEFAULT_MARKET,
  graphqlProblem,
  graphqlUrl,
  isGraphqlAnswer,
  isThrottled,
  productsQueryBody,
  readGraphqlProductsPage,
} from '../../../src/core/shopify/graphql';
import { metaUrl, readMeta } from '../../../src/core/shopify/meta';
import { viewingRoot } from '../../../src/core/shopify/prefix';
import {
  isProductJs,
  priceStyleOf,
  productJsUrl,
  readProductJs,
} from '../../../src/core/shopify/product-js';
import {
  cartCurrency,
  cartUrl,
  isProductsPage,
  productsPageUrl,
  readProductsPage,
} from '../../../src/core/shopify/products';
import {
  productSitemapFiles,
  readProductsSitemap,
  sitemapIndexUrl,
} from '../../../src/core/shopify/sitemap';
import { STOREFRONT_API_VERSION } from '../../../src/core/shopify/versions';
import { parseListing } from '../../../src/panel/dom/listing';
import { readSitemapXml } from '../../../src/panel/dom/xml';

/** Every reader, in the order of docs/DESIGN.md §6.1. `page` reads the open page: it asks nothing. */
export const READERS = [
  'page',
  'meta',
  'cart',
  'products',
  'collections',
  'collection-products',
  'product-js',
  'storefront-api',
  'sitemap',
  'product-sitemap',
  'best-selling',
] as const;
export type SmokeReader = (typeof READERS)[number];

/** What a reader needs another one's answer for. */
export const NEEDS: Partial<Record<SmokeReader, SmokeReader>> = {
  'collection-products': 'collections',
  'product-js': 'products',
  'product-sitemap': 'sitemap',
};

export const REQUESTS_MAX = 5;
/** Few enough to stay far below the Storefront API's cost limit (§6.3). */
const GRAPHQL_PRODUCTS = 3;

export type Finding =
  /** `note`: what else is worth a look, though the reader works. */
  | { reader: SmokeReader; result: 'ok'; note?: string }
  /** The store answered, and the reader doesn't find what it needs: a release waits for it. */
  | { reader: SmokeReader; result: 'failed'; why: string }
  /** The store didn't answer, or had nothing to ask for: it says nothing about the reader. */
  | { reader: SmokeReader; result: 'not-checked'; why: string };

export interface StoreFindings {
  findings: Finding[];
  /** Requests made: never more than `REQUESTS_MAX`. */
  requests: number;
}

export interface OpenPage {
  /** The page's own address, wherever the store sent the visit. */
  origin: string;
  path: string;
  /** The text of its inline scripts. */
  scripts: readonly string[];
}

export interface CheckOptions {
  /** Between two requests to the same store. */
  pauseMs: number;
  /** Tests pass their own. */
  fetchFn?: typeof fetch;
}

/** The answers that turn us away: nothing more is asked of the store. */
const TURNED_AWAY: Partial<Record<Answer['kind'], string>> = {
  'rate-limited': 'the store asked us to slow down',
  blocked: 'the store took us for a bot',
  challenge: 'the store showed a security check',
  password: 'the store is behind a password',
};
/** The answers that say nothing about the reader; the next one may still be asked. */
const NO_ANSWER: Partial<Record<Answer['kind'], string>> = {
  refused: 'the store refused this address',
  'server-error': 'the store had an error of its own',
  'network-error': 'no answer',
  timeout: 'no answer in time',
};
/** The answers a store that has what we ask for never gives. */
const WRONG_ANSWER: Partial<Record<Answer['kind'], string>> = {
  'not-available': 'there is nothing at this address',
  redirected: 'this address leads elsewhere',
  'unexpected-answer': 'the answer is of another kind',
  'unexpected-page': 'the answer is a page',
  'too-large': 'the answer is over our size limit',
};
const CHANGED = 'the answer’s format changed';
const EMPTY = 'the answer lists nothing';

type Verdict = Pick<Finding, 'result'> & { why?: string; note?: string };
const ok = (note = ''): Verdict => (note === '' ? { result: 'ok' } : { result: 'ok', note });
const failed = (why: string): Verdict => ({ result: 'failed', why });
const notChecked = (why: string): Verdict => ({ result: 'not-checked', why });

/** Values left out for being of another type: the converters' own names for them, and how many. */
const warned = (warnings: Warnings): string =>
  Object.entries(warnings)
    .map(([name, count]) => `${name}: ${count}`)
    .join(', ');

const priced = (products: readonly ProductRecord[]): boolean =>
  products.some(({ variants }) => variants.some(({ price }) => price !== undefined));

interface Ask {
  url: string | null;
  expect: Expect;
  jsonBody?: string;
}

/** What one store's readers leave for the ones after them. */
interface Found {
  products: ProductRecord[];
  collections: CollectionRecord[];
  sitemapFile: string | null;
}

class StoreCheck {
  requests = 0;
  private turnedAway: string | null = null;
  private readonly root: string;
  private readonly found: Found = { products: [], collections: [], sitemapFile: null };

  constructor(
    private readonly page: OpenPage,
    private readonly options: CheckOptions,
  ) {
    this.root = viewingRoot(page.path, readEmbeddedShopify(page.scripts)?.routesRoot);
  }

  async check(reader: SmokeReader): Promise<Verdict> {
    const { origin } = this.page;
    const { root, found } = this;
    switch (reader) {
      case 'page':
        return this.readPage();
      case 'meta':
        return this.json({ url: metaUrl(origin), expect: 'json' }, (value) => {
          const reading = readMeta(value);
          if (reading === null) return failed(CHANGED);
          return ok(reading.warnings.map((key) => `${key} is of another type`).join(', '));
        });
      case 'cart':
        return this.json({ url: cartUrl(origin, root), expect: 'ajax' }, (value) =>
          cartCurrency(value) === null ? failed(CHANGED) : ok(),
        );
      case 'products':
        return this.json({ url: productsPageUrl(origin, root, 1), expect: 'json' }, (value) => {
          const { verdict, products } = this.readList(value);
          found.products = products;
          return verdict;
        });
      case 'collections':
        return this.json({ url: collectionsPageUrl(origin, root, 1), expect: 'json' }, (value) => {
          if (!isCollectionsPage(value)) return failed(CHANGED);
          const read = readCollectionsPage(value);
          if (read.listed === 0) return failed(EMPTY);
          if (read.formatChanged) return failed(CHANGED);
          found.collections = read.collections;
          return ok(warned(read.warnings));
        });
      case 'collection-products': {
        // The largest by the store's own count: a small one may list nothing, and rightly.
        const [largest] = found.collections.toSorted(
          (a, b) => (b.productsCountReported ?? 0) - (a.productsCountReported ?? 0),
        );
        const url =
          largest === undefined ? null : collectionProductsUrl(origin, root, largest.handle, 1);
        return this.json({ url, expect: 'json' }, (value) => this.readList(value).verdict);
      }
      case 'product-js': {
        const product = found.products.find((one) => priced([one]));
        const url = product === undefined ? null : productJsUrl(origin, root, product.handle);
        return this.json({ url, expect: 'ajax' }, (value) =>
          product === undefined ? failed(CHANGED) : readOne(value, product),
        );
      }
      case 'storefront-api':
        return this.readApi();
      case 'sitemap':
        return this.xml(sitemapIndexUrl(origin), 'index', (xml) => {
          const [file] = productSitemapFiles(xml, origin, root).files;
          found.sitemapFile = file ?? null;
          return file === undefined ? failed('it names no file of products') : ok();
        });
      case 'product-sitemap':
        return this.xml(found.sitemapFile, 'urlset', (xml) =>
          readProductsSitemap(xml, origin).products.length === 0 ? failed(EMPTY) : ok(),
        );
      case 'best-selling': {
        const url = bestSellingUrl(origin, root, 1);
        const answer = await this.ask({ url, expect: 'html' });
        if ('result' in answer) return answer;
        if (answer.kind !== 'html') return failed(CHANGED);
        const { by, keys } = readRanking(parseListing(answer.text, url), origin);
        if (keys.length === 0) return failed('the page names no product');
        return ok(by === 'id' ? '' : 'read from the page’s links, not Shopify’s data');
      }
    }
  }

  private readPage(): Verdict {
    const shopify = readEmbeddedShopify(this.page.scripts);
    return shopify?.shop === undefined ? failed('the page doesn’t name its store') : ok();
  }

  private readList(value: unknown): { verdict: Verdict; products: ProductRecord[] } {
    if (!isProductsPage(value)) return { verdict: failed(CHANGED), products: [] };
    const read = readProductsPage(value);
    const products = read.products.map(({ record }) => record);
    if (read.listed === 0) return { verdict: failed(EMPTY), products };
    if (read.formatChanged || !priced(products)) return { verdict: failed(CHANGED), products };
    return { verdict: ok(warned(read.warnings)), products };
  }

  private async readApi(): Promise<Verdict> {
    const jsonBody = productsQueryBody(GRAPHQL_PRODUCTS, null, DEFAULT_MARKET);
    const answer = await this.ask({ url: graphqlUrl(this.page.origin), expect: 'json', jsonBody });
    if ('result' in answer) return answer;
    if (answer.kind !== 'json' || !isGraphqlAnswer(answer.value)) return failed(CHANGED);
    // Shopify's "slow down" comes inside a 200 here (§6.3).
    if (isThrottled(answer.value)) return this.leave('the store asked us to slow down');
    if (graphqlProblem(answer.value) !== null) return failed('Shopify refused the query');
    if (answer.apiVersion !== STOREFRONT_API_VERSION) {
      return failed(`it no longer answers as version ${STOREFRONT_API_VERSION}`);
    }
    const read = readGraphqlProductsPage(answer.value);
    if (read.listed === 0) return failed(EMPTY);
    if (read.formatChanged || !priced(read.products.map(({ record }) => record))) {
      return failed(CHANGED);
    }
    return ok(warned(read.warnings));
  }

  private async json(ask: Ask, read: (value: unknown) => Verdict): Promise<Verdict> {
    const answer = await this.ask(ask);
    if ('result' in answer) return answer;
    return answer.kind === 'json' ? read(answer.value) : failed(CHANGED);
  }

  private async xml(
    url: string | null,
    root: 'index' | 'urlset',
    read: (xml: NonNullable<ReturnType<typeof readSitemapXml>>) => Verdict,
  ): Promise<Verdict> {
    const answer = await this.ask({ url, expect: 'xml' });
    if ('result' in answer) return answer;
    const xml = answer.kind === 'xml' ? readSitemapXml(answer.text) : null;
    return xml?.root === root ? read(xml) : failed(CHANGED);
  }

  /** One request, never repeated: an answer to read, or why there is none. */
  private async ask({ url, expect, jsonBody }: Ask): Promise<Answer | Verdict> {
    if (this.turnedAway !== null) return notChecked(this.turnedAway);
    if (url === null) return notChecked('there was nothing to ask for');
    if (this.requests >= REQUESTS_MAX) return notChecked('five requests were made already');
    if (this.requests > 0) await new Promise((next) => setTimeout(next, this.options.pauseMs));
    this.requests += 1;
    const { fetchFn } = this.options;
    const raw = await request(url, { expect, jsonBody, fetchFn });
    const answer = readAnswer(raw, Date.now(), expect);
    const away = TURNED_AWAY[answer.kind];
    if (away !== undefined) return this.leave(away);
    const none = NO_ANSWER[answer.kind];
    if (none !== undefined) return notChecked(none);
    const wrong = WRONG_ANSWER[answer.kind];
    return wrong === undefined ? answer : failed(wrong);
  }

  private leave(why: string): Verdict {
    this.turnedAway = why;
    return notChecked(why);
  }
}

/** A product's `.js`: the product asked for, and its prices as the list wrote them (§6.2). */
function readOne(value: unknown, listed: ProductRecord): Verdict {
  if (!isProductJs(value)) return failed(CHANGED);
  const prices = new Map(listed.variants.map(({ id, price }) => [id, price]));
  const style = priceStyleOf(listed.variants.flatMap(({ price }) => price ?? []));
  const { product, warnings } = readProductJs(value, style ?? 'two-decimals');
  if (product === null || product.record.id !== listed.id) return failed(CHANGED);
  const both = product.record.variants.filter(
    ({ id, price }) => price !== undefined && prices.get(id) !== undefined,
  );
  if (both.length === 0) return failed(CHANGED);
  return both.every(({ id, price }) => prices.get(id) === price)
    ? ok(warned(warnings))
    : failed('its prices aren’t the ones the list gave');
}

/** Asks the open page's store for what these readers need, in this order. */
export async function checkStore(
  page: OpenPage,
  readers: readonly SmokeReader[],
  options: CheckOptions,
): Promise<StoreFindings> {
  const store = new StoreCheck(page, options);
  const findings: Finding[] = [];
  for (const reader of readers) {
    findings.push({ reader, ...(await store.check(reader)) } as Finding);
  }
  return { findings, requests: store.requests };
}

/** The page this script runs in. */
export function checkThisPage(
  readers: readonly SmokeReader[],
  options: CheckOptions,
): Promise<StoreFindings> {
  const scripts = Array.from(
    document.querySelectorAll('script:not([src])'),
    (script) => script.textContent ?? '',
  );
  return checkStore(
    { origin: location.origin, path: location.pathname, scripts },
    readers,
    options,
  );
}
