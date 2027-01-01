// Made-up history for the tests of its backup (SRS F13; docs/DESIGN.md §7.5): rows as real loads save
// them, with the hashes of their products, since an import computes those again.
import type { CatalogReport } from '../../src/core/catalog/load';
import { recordHash, type ProductRecord } from '../../src/core/catalog/record';
import type { StoreScanDb } from '../../src/db/open';
import type {
  CatalogSnapshotRow,
  CollectionListSnapshotRow,
  CollectionSnapshotRow,
  ProfileSnapshotRow,
  StoreRow,
} from '../../src/db/schema';

/** Ids a test can tell apart: `id(3)` is the third snapshot's. */
export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SHOP = 'shop.example';
export const OTHER = 'other.example:8443';

export const storeRow = (storeKey: string, fields: Partial<StoreRow> = {}): StoreRow => ({
  storeKey,
  origin: `https://${storeKey}`,
  name: 'Café & Söhne 🎽',
  myshopifyDomain: 'cafe.myshopify.com',
  country: 'DE',
  baseCurrency: 'EUR',
  firstSeen: 1_000,
  lastUsedAt: 9_000,
  ...fields,
});

export const report = (received: number, fields: Partial<CatalogReport> = {}): CatalogReport => ({
  reported: received,
  received,
  pagesRead: 1,
  failedPages: [],
  duplicates: 0,
  variantsMayBeCut: [],
  warnings: {},
  stop: 'last-page',
  emptyButReported: false,
  ...fields,
});

export const visit = (n: number, fields: Partial<ProfileSnapshotRow> = {}): ProfileSnapshotRow => ({
  id: id(n),
  storeKey: SHOP,
  kind: 'profile',
  market: '/en-ca/',
  currency: 'CAD',
  currencyConfirmed: false,
  locale: 'en-CA',
  source: ['meta', 'page'],
  extensionVersion: '1.0.0',
  startedAt: n * 100,
  finishedAt: n * 100 + 1,
  lastSeenAt: n * 100 + 2,
  status: 'complete',
  pinned: 0,
  profile: {
    name: { value: 'Café & Söhne 🎽', source: 'meta' },
    productCount: { value: 42, source: 'meta' },
    theme: {
      value: {
        name: 'Spring',
        id: 7,
        schemaName: 'Dawn',
        schemaVersion: '15.0',
        themeStoreId: null,
      },
      source: 'page',
    },
  },
  fingerprintVersion: 3,
  apps: {
    fingerprintVersion: 3,
    apps: [
      {
        id: 'klaviyo',
        name: 'Klaviyo',
        confidence: 'high',
        leftover: false,
        evidence: [{ kind: 'address', value: 'static.klaviyo.com/a.js' }],
      },
    ],
    pages: [
      {
        on: 'home',
        path: '/',
        from: 'open',
        firstAt: 1,
        at: 2,
        settled: true,
        asked: { globals: ['_klOnsite'], markers: [] },
        signals: {
          scripts: ['https://static.klaviyo.com/a.js'],
          others: [],
          scriptTags: [],
          globals: ['_klOnsite'],
          markers: [],
          truncated: false,
        },
      },
    ],
  },
  ...fields,
});

const load = {
  storeKey: SHOP,
  origin: `https://${SHOP}`,
  market: '/',
  requestMode: 'public',
  jobId: 'job',
  extensionVersion: '1.0.0',
  status: 'complete',
  pinned: 0,
} as const;

export const catalog = (
  n: number,
  received: number,
  fields: Partial<CatalogSnapshotRow> = {},
): CatalogSnapshotRow => ({
  ...load,
  id: id(n),
  kind: 'catalog',
  startedAt: n * 100,
  finishedAt: n * 100 + 50,
  currency: 'EUR',
  currencyConfirmed: true,
  source: ['products.json'],
  report: report(received),
  ...fields,
});

export const product = (n: number, price = '20.00'): ProductRecord => ({
  id: String(n),
  handle: `p-${n}`,
  title: `Produit ${n} “é”\n`,
  bodyHtml: `<p>${'Text '.repeat(20)}${n}</p>`,
  tags: ['a, b', 'c'],
  options: [{ name: 'Size', position: 1, values: ['M'] }],
  variants: [{ id: `9${n}`, options: ['M'], price, compareAtPrice: '25.00', grams: 0 }],
  images: [{ src: `https://cdn.shopify.com/${n}.jpg`, width: 10, height: 20, variantIds: [] }],
});

export async function seed(
  db: StoreScanDb,
  head: CatalogSnapshotRow | CollectionSnapshotRow,
  products: readonly ProductRecord[],
): Promise<void> {
  const rows = await Promise.all(
    products.map(async (one) => ({ hash: await recordHash(one), product: one })),
  );
  const tx = db.transaction(['snapshots', 'snapshotProducts', 'productRecords'], 'readwrite');
  void tx.objectStore('snapshots').put(head);
  rows.forEach((row, fetchIndex) => {
    void tx.objectStore('productRecords').put(row);
    void tx.objectStore('snapshotProducts').put({
      snapshotId: head.id,
      productId: row.product.id,
      hash: row.hash,
      fetchIndex,
      page: 1 + Math.floor(fetchIndex / 250),
      source: 'products.json',
      fetchedAt: 5,
      ...(fetchIndex === 1
        ? { moreVariants: { source: 'storefront-graphql' as const, at: 6, added: 350 } }
        : {}),
      ...(fetchIndex === 0
        ? {
            variantsMayBeCut: true as const,
            enriched: { source: 'product.js' as const, at: 6, fields: ['barcode' as const] },
          }
        : {}),
    });
  });
  await tx.done;
}

/** What a load past 25,000 products says of the ones it went on for (F5-FB). */
const BEYOND = {
  listed: 12,
  failedFiles: 1,
  fromCollections: 6,
  fromProducts: 4,
  collectionsUnread: 1,
  missing: 2,
  named: ['product-8', 'product-9'],
  done: true,
};

const CHECK = {
  at: 1_790_000_000_000,
  jobId: 'check-1',
  listed: 652,
  failedFiles: 0,
  missing: 2,
  named: ['product-8', 'product-9'],
  added: 1,
  known: 1,
  gone: 3,
};

export const list = (
  n: number,
  collections: number,
  members: number | null,
): CollectionListSnapshotRow => ({
  ...load,
  id: id(n),
  kind: 'collection-list',
  startedAt: n * 100,
  finishedAt: n * 100 + 50,
  report: {
    reported: null,
    received: collections,
    pagesRead: 1,
    failedPages: [],
    duplicates: 0,
    warnings: { 'wrong-type': 2 },
    stop: 'last-page',
  },
  ...(members === null
    ? {}
    : {
        membership: {
          collections,
          read: collections,
          notPublished: 0,
          notReached: 0,
          members,
          gaps: [{ collectionId: '7', handle: 'x', reason: 'timeout' as const }],
          stop: null,
          done: true,
        },
      }),
});

export async function seedList(
  db: StoreScanDb,
  head: CollectionListSnapshotRow,
  collections: readonly (readonly [string, readonly string[]])[],
): Promise<void> {
  const tx = db.transaction(['snapshots', 'collections', 'memberships'], 'readwrite');
  void tx.objectStore('snapshots').put(head);
  collections.forEach(([collectionId, products], listIndex) => {
    void tx.objectStore('collections').put({
      snapshotId: head.id,
      collectionId,
      listIndex,
      foundVia: 'list',
      record: { id: collectionId, handle: `c-${collectionId}`, title: 'Été', imageAlt: '' },
    });
    products.forEach((productId, position) => {
      void tx
        .objectStore('memberships')
        .put({ snapshotId: head.id, collectionId, productId, position });
    });
  });
  await tx.done;
}

export const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from }, (_, n) => from + n);

const HISTORY = [
  'stores',
  'snapshots',
  'productRecords',
  'snapshotProducts',
  'collections',
  'memberships',
] as const;
/** Every table that is history, whole. */
export const historyOf = async (db: StoreScanDb): Promise<Record<string, unknown[]>> =>
  Object.fromEntries(
    await Promise.all(HISTORY.map(async (table) => [table, await db.getAll(table)] as const)),
  );
export const NOTHING = Object.fromEntries(HISTORY.map((table) => [table, []]));

/** Two stores with a bit of everything that is history. */
export async function seedHistory(db: StoreScanDb): Promise<void> {
  await db.put('stores', storeRow(SHOP));
  await db.put('stores', {
    storeKey: OTHER,
    origin: `https://${OTHER}`,
    firstSeen: 1,
    lastUsedAt: 2,
  });
  await db.put('snapshots', visit(1));
  const { apps: _apps, ...plain } = visit(2, {
    profile: {},
    market: null,
    currency: null,
    locale: null,
  });
  await db.put('snapshots', plain);
  // The second load finds most products as they were: those are saved once.
  await seed(
    db,
    catalog(3, 700, { pinned: 1 }),
    range(1, 701).map((n) => product(n)),
  );
  await seed(
    db,
    catalog(4, 650, {
      status: 'incomplete',
      report: report(650, { stop: 'page-cap', variantsRead: 1, beyond: BEYOND, check: CHECK }),
    }),
    range(1, 651).map((n) => product(n, n % 50 === 0 ? '10.00' : '20.00')),
  );
  const { kind: _kind, ...fields } = catalog(5, 2);
  await seed(
    db,
    { ...fields, kind: 'collection', collection: { handle: 'sale', id: '8', title: 'Sale' } },
    [product(700), product(3)],
  );
  await seedList(db, list(6, 3, 4), [
    ['7', []],
    ['10', ['3', '20', '100']],
    ['9', ['3']],
  ]);
  await seedList(db, list(8, 1, null), [['7', []]]);
}
