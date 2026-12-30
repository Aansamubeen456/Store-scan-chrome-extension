// A made-up store that answers every request a load makes: `products.json`, collections, Storefront
// GraphQL, the sitemap and each product's `.js`. A test scripts what goes wrong, request by request.
import type { CatalogDeps } from '../../src/app/catalog';
import type { Outcome } from '../../src/core/net/limiter';
import { json, NOT_FOUND, ORIGIN } from './support';

const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';
const PAGE = 250;

type Scripted = Outcome | ((signal: AbortSignal | undefined) => Promise<Outcome>);

export interface MadeUpStore {
  products: number;
  /** Listed collections; each lists the first `inCollection` products. */
  collections: number;
  inCollection: number;
  /** The products of collection `n`, when they aren't the first `inCollection`. */
  holds?: (n: number) => number[];
  /** Variants per product in Storefront GraphQL: 100 with the product, the rest by their cursor. */
  variants: number;
  /** Products with many variants, by number: every list and `.js` stops at 250, as Shopify's do. */
  many: Map<number, number>;
  /** The currency Storefront GraphQL answers for a visit's country; the cart's is PKR. */
  currency(country: string | null): string;
  /** The description of product or collection `n`: long ones make a save large. */
  body(n: number): string;
  /** The sitemap's product files, each with its handles. */
  files: string[][];
  /**
   * What was asked, in order: the path, with `#page` for a paged list, `graphql#from` for a products
   * query and `variants#product` for a further-variants one.
   */
  asked: string[];
  /** Answers the next request for `key` with `answer`, once; several are used in turn. */
  script(key: string, ...answers: Scripted[]): void;
  /** Holds the next request for `key` until its job stops it; resolves once it is asked for. */
  hold(key: string): Promise<void>;
  request: NonNullable<CatalogDeps['request']>;
}

const range = (count: number, from = 1): number[] =>
  Array.from({ length: Math.max(0, count) }, (_, i) => from + i);

export function madeUpStore(
  size: Partial<
    Pick<
      MadeUpStore,
      | 'products'
      | 'collections'
      | 'inCollection'
      | 'holds'
      | 'variants'
      | 'many'
      | 'currency'
      | 'body'
      | 'files'
    >
  > = {},
): MadeUpStore {
  const scripts = new Map<string, Scripted[]>();
  const products = size.products ?? 3;
  const store: MadeUpStore = {
    products,
    collections: 2,
    inCollection: 3,
    variants: 1,
    many: new Map(),
    currency: () => 'CAD',
    body: () => '',
    files: [range(products).map((n) => `product-${n}`)],
    ...size,
    asked: [],
    script(key, ...answers) {
      scripts.set(key, [...(scripts.get(key) ?? []), ...answers]);
    },
    hold(key) {
      return new Promise((resolve) => {
        store.script(key, (signal) => {
          resolve();
          return new Promise((stop) => {
            signal?.addEventListener('abort', () => stop({ kind: 'cancelled' }), { once: true });
          });
        });
      });
    },
    async request(url, options) {
      if (options.signal?.aborted === true) return { kind: 'cancelled' };
      const { pathname, searchParams } = new URL(url);
      const query = options.jsonBody === undefined ? null : graphqlQuery(options.jsonBody);
      const page = searchParams.get('page');
      const key = query?.key ?? (page === null ? pathname : `${pathname}#${page}`);
      store.asked.push(key);
      const scripted = scripts.get(key)?.shift();
      if (typeof scripted === 'function') return scripted(options.signal);
      // As the real limiter does (§12.3): a failure once the click's access is over means that.
      if (scripted?.kind === 'failed' && options.accessEnded?.() === true) {
        return { kind: 'access-ended' };
      }
      if (scripted !== undefined) return scripted;
      return query === null
        ? answerPath(store, pathname, Number(page ?? '1'))
        : answerQuery(store, query);
    },
  };
  return store;
}

const listed = (store: MadeUpStore, n: number) => ({
  id: n,
  title: `Product ${n}`,
  handle: `product-${n}`,
  body_html: store.body(n),
  tags: [],
  options: store.many.has(n) ? [{ name: 'Size', position: 1, values: ['V1'] }] : [],
  images: [],
  variants: store.many.has(n)
    ? firstVariants(store, n).map((v) => ({
        id: n * 10_000 + v,
        option1: `V${v}`,
        price: '10.00',
        available: true,
      }))
    : [{ id: n * 10, price: '10.00', available: true }],
});

/** What a list shows of a product with many variants: the first 250. */
const firstVariants = (store: MadeUpStore, n: number): number[] =>
  range(Math.min(250, store.many.get(n) ?? 0));

const holds = (store: MadeUpStore, n: number): number[] =>
  store.holds?.(n) ?? range(store.inCollection);

function answerPath(store: MadeUpStore, path: string, page: number): Outcome {
  const before = (page - 1) * PAGE;
  const onPage = (total: number): number[] => range(Math.min(PAGE, total - before), before + 1);
  if (path === '/cart.js') return json({ currency: 'PKR' });
  if (path === '/products.json') {
    return json({ products: onPage(store.products).map((n) => listed(store, n)) });
  }
  if (path === '/collections.json') {
    return json({
      collections: onPage(store.collections).map((n) => ({
        id: 400_000 + n,
        handle: `collection-${n}`,
        title: `Collection ${n}`,
        description: store.body(n),
        products_count: holds(store, n).length,
      })),
    });
  }
  const collection = /^\/collections\/collection-(\d+)\/products\.json$/.exec(path)?.[1];
  if (collection !== undefined) {
    const products = holds(store, Number(collection)).slice(before, before + PAGE);
    return json({ products: products.map((n) => listed(store, n)) });
  }
  if (path === '/sitemap.xml') {
    const files = store.files.map(
      (_, at) => `<sitemap><loc>${ORIGIN}/sitemap_products_${at + 1}.xml</loc></sitemap>`,
    );
    return { kind: 'xml', text: `<sitemapindex ${NS}>${files.join('')}</sitemapindex>` };
  }
  const file = /^\/sitemap_products_(\d+)\.xml$/.exec(path)?.[1];
  if (file !== undefined) {
    const urls = (store.files[Number(file) - 1] ?? []).map(
      (handle) => `<url><loc>${ORIGIN}/products/${handle}</loc><lastmod>2026-12-01</lastmod></url>`,
    );
    return { kind: 'xml', text: `<urlset ${NS}>${urls.join('')}</urlset>` };
  }
  const handle = /^\/products\/(product-(\d+))\.js$/.exec(path);
  if (handle !== null) {
    const n = Number(handle[2]);
    const product = productJs(n, handle[1] ?? '');
    if (!store.many.has(n)) return json(product);
    const variants = firstVariants(store, n).map((v) => ({
      id: n * 10_000 + v,
      option1: `V${v}`,
      price: 1000,
      available: true,
    }));
    return json({ ...product, options: [{ name: 'Size', position: 1, values: ['V1'] }], variants });
  }
  return NOT_FOUND;
}

/** A product's `.js`: prices in minor units, with the barcode and weight a list leaves out. */
export const productJs = (n: number, handle = `product-${n}`) => ({
  id: n,
  handle,
  title: `Product ${n}`,
  tags: [],
  options: [],
  images: [],
  variants: [{ id: n * 10, price: 1000, barcode: `40063813339${n}`, weight: 300, available: true }],
});

interface GraphqlQuery {
  key: string;
  product: number | null;
  from: number;
  first: number;
  country: string | null;
}

function graphqlQuery(body: string): GraphqlQuery {
  const { variables } = JSON.parse(body) as { variables: Record<string, unknown> };
  const from = Number(variables['after'] ?? 0);
  const first = Number(variables['first']);
  const country = typeof variables['country'] === 'string' ? variables['country'] : null;
  if (typeof variables['id'] !== 'string')
    return { key: `graphql#${from}`, product: null, from, first, country };
  const product = Number(variables['id'].split('/').at(-1));
  return { key: `variants#${product}`, product, from, first, country };
}

const graphqlVariant = (product: number, v: number, currencyCode: string) => ({
  id: `gid://shopify/ProductVariant/${product * 10_000 + v}`,
  title: `V${v}`,
  price: { amount: '10.0', currencyCode },
  compareAtPrice: null,
  selectedOptions: [{ name: 'Size', value: `V${v}` }],
});

function answerQuery(store: MadeUpStore, { product, from, first, country }: GraphqlQuery): Outcome {
  const variants = (n: number): number => store.many.get(n) ?? store.variants;
  const variantsOf = (n: number, after: number, count: number) => ({
    pageInfo: {
      hasNextPage: after + count < variants(n),
      endCursor: String(after + count),
    },
    nodes: range(count, after + 1).map((v) => graphqlVariant(n, v, store.currency(country))),
  });
  if (product !== null) {
    const count = Math.min(first, variants(product) - from);
    return json({ data: { product: { variants: variantsOf(product, from, count) } } });
  }
  const count = Math.min(first, store.products - from);
  return json({
    data: {
      products: {
        pageInfo: { hasNextPage: from + count < store.products, endCursor: String(from + count) },
        nodes: range(count, from + 1).map((n) => ({
          id: `gid://shopify/Product/${n}`,
          handle: `product-${n}`,
          title: `Product ${n}`,
          descriptionHtml: store.body(n),
          tags: [],
          options: [{ name: 'Size', optionValues: [{ name: 'V1' }] }],
          images: { nodes: [] },
          variants: variantsOf(n, 0, Math.min(100, variants(n))),
        })),
      },
    },
    // Ten products cost the whole budget, so every page stays at ten (§6.3).
    extensions: { cost: { requestedQueryCost: first * 90 } },
  });
}
