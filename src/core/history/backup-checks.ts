// What a history backup may hold, field by field (docs/DESIGN.md §7.5, §11.2; SRS F13): the values the
// converters (§6) and the jobs' reports once wrote. What the database keeps around them is checked by
// `db/backup-rows.ts`.
import type { BeyondReport } from '../catalog/beyond';
import type { SitemapCheck } from '../catalog/check';
import { readCollectionRef, type CollectionsListReport } from '../catalog/collections';
import type { EnrichmentReport, EnrichStop } from '../catalog/enrich';
import type { CatalogReport, CatalogStop, FailedPage, PageFailure } from '../catalog/load';
import type {
  MembershipGap,
  MembershipGapReason,
  MembershipReport,
  MembershipStop,
} from '../catalog/membership';
import type {
  ImageRecord,
  OptionRecord,
  ProductRecord,
  ProductSource,
  VariantRecord,
} from '../catalog/record';
import type { AppFindings, AppReading, SavedApp } from '../fingerprints/findings';
import type { ProbeTheme } from '../page/probe-result';
import type { CollectionRecord } from '../shopify/collections';
import { isDecimal, type ProductWarning } from '../shopify/convert';
import type { ProfileSource, Sourced, StoreProfile } from '../shopify/profile';
import {
  count,
  countsOf,
  digits,
  finite,
  flag,
  listOf,
  maybe,
  oneOf,
  only,
  orNull,
  refuse,
  shape,
  text,
  time,
  type Check,
} from './shape';

const money = only(isDecimal);

/** The product as saved: whether it is still what its hash was made of is the next question (D43). */
export const productRecord: Check<ProductRecord> = shape<ProductRecord>({
  id: digits,
  handle: text,
  title: maybe(text),
  bodyHtml: maybe(text),
  vendor: maybe(text),
  productType: maybe(text),
  tags: listOf(text),
  createdAt: maybe(text),
  publishedAt: maybe(text),
  updatedAt: maybe(text),
  options: listOf(
    shape<OptionRecord>({ name: text, position: maybe(count), values: listOf(text) }),
  ),
  variants: listOf(
    shape<VariantRecord>({
      id: digits,
      title: maybe(text),
      options: listOf(text),
      sku: maybe(text),
      barcode: maybe(text),
      inventoryManagement: maybe(text),
      price: maybe(money),
      compareAtPrice: maybe(money),
      available: maybe(flag),
      grams: maybe(count),
      requiresShipping: maybe(flag),
      taxable: maybe(flag),
      imageId: maybe(digits),
      position: maybe(count),
      imageAlt: maybe(text),
    }),
  ),
  images: listOf(
    shape<ImageRecord>({
      id: maybe(digits),
      src: text,
      width: maybe(count),
      height: maybe(count),
      alt: maybe(text),
      position: maybe(count),
      variantIds: listOf(digits),
    }),
  ),
});

export const collectionRecord: Check<CollectionRecord> = shape<CollectionRecord>({
  id: digits,
  handle: text,
  title: maybe(text),
  descriptionHtml: maybe(text),
  imageSrc: maybe(text),
  imageAlt: maybe(text),
  productsCountReported: maybe(count),
  publishedAt: maybe(text),
});

export const collectionRef = (value: unknown) => readCollectionRef(value) ?? refuse();

export const productSource = oneOf<ProductSource>({
  'products.json': true,
  'product.js': true,
  'storefront-graphql': true,
  'collection-products.json': true,
});

const WARNINGS: Record<ProductWarning, true> = {
  'product-without-id': true,
  'collection-without-id': true,
  'variant-without-id': true,
  'price-not-decimal': true,
  'grams-out-of-range': true,
  'weight-not-grams': true,
  'wrong-type': true,
  'other-currency': true,
};

const PAGE_FAILURES: Record<PageFailure, true> = {
  'server-error': true,
  'network-error': true,
  timeout: true,
  'unexpected-answer': true,
  'too-large': true,
  'not-available': true,
  redirected: true,
};

const STOPS: Record<CatalogStop, true> = {
  'last-page': true,
  'page-cap': true,
  'ignored-paging': true,
  'pages-failing': true,
  'stopped-by-store': true,
  refused: true,
  'format-changed': true,
  'product-too-large': true,
};

const failedPages = listOf(shape<FailedPage>({ page: count, reason: oneOf(PAGE_FAILURES) }));

export const catalogReport: Check<CatalogReport> = shape<CatalogReport>({
  reported: orNull(count),
  received: count,
  pagesRead: count,
  failedPages,
  duplicates: count,
  variantsMayBeCut: listOf(digits),
  warnings: countsOf(WARNINGS),
  stop: orNull(oneOf(STOPS)),
  emptyButReported: flag,
  failedProducts: maybe(count),
  failedFiles: maybe(count),
  otherCurrency: maybe(count),
  variantsUnread: maybe(listOf(digits)),
  variantsRead: maybe(count),
  beyond: maybe(
    shape<BeyondReport>({
      listed: orNull(count),
      failedFiles: count,
      fromCollections: count,
      fromProducts: count,
      collectionsUnread: count,
      missing: orNull(count),
      named: listOf(text),
      done: flag,
    }),
  ),
  listed: maybe(count),
  check: maybe(
    shape<SitemapCheck>({
      at: count,
      jobId: text,
      listed: count,
      failedFiles: count,
      missing: count,
      named: listOf(text),
      added: count,
      known: count,
      gone: count,
    }),
  ),
});

export const listReport: Check<CollectionsListReport> = shape<CollectionsListReport>({
  reported: orNull(count),
  received: count,
  pagesRead: count,
  failedPages,
  duplicates: count,
  warnings: countsOf(WARNINGS),
  stop: orNull(oneOf(STOPS)),
});

export const membershipReport: Check<MembershipReport> = shape<MembershipReport>({
  collections: count,
  read: count,
  notPublished: count,
  notReached: count,
  members: count,
  gaps: listOf(
    shape<MembershipGap>({
      collectionId: digits,
      handle: text,
      reason: oneOf<MembershipGapReason>({
        ...PAGE_FAILURES,
        'page-cap': true,
        'ignored-paging': true,
        stopped: true,
      }),
    }),
  ),
  stop: orNull(
    oneOf<MembershipStop>({
      'stopped-by-store': true,
      refused: true,
      'format-changed': true,
      'pages-failing': true,
    }),
  ),
  done: flag,
});

export const enrichmentReport: Check<EnrichmentReport> = shape<EnrichmentReport>({
  jobId: text,
  listed: count,
  at: time,
  stop: orNull(
    oneOf<EnrichStop>({
      'last-product': true,
      'products-failing': true,
      'stopped-by-store': true,
      refused: true,
    }),
  ),
  checked: count,
  filledProducts: count,
  barcode: count,
  grams: count,
  inventoryManagement: count,
  priceDiffers: count,
  changed: count,
  replaced: count,
  notFound: count,
  failed: count,
});

export const profileSource = oneOf<ProfileSource>({ page: true, meta: true, home: true });

const sourced = <T>(value: Check<T>) => maybe(shape<Sourced<T>>({ value, source: profileSource }));

export const storeProfile: Check<StoreProfile> = shape<StoreProfile>({
  name: sourced(text),
  domain: sourced(text),
  myshopifyDomain: sourced(text),
  country: sourced(text),
  marketCountry: sourced(text),
  baseCurrency: sourced(text),
  viewingCurrency: sourced(text),
  locale: sourced(text),
  marketRoot: sourced(text),
  productCount: sourced(count),
  collectionCount: sourced(count),
  theme: sourced(
    shape<ProbeTheme>({
      name: maybe(text),
      id: maybe(finite),
      handle: maybe(text),
      role: maybe(text),
      schemaName: maybe(text),
      schemaVersion: maybe(text),
      themeStoreId: maybe(orNull(finite)),
    }),
  ),
});

const texts = listOf(text);

export const appFindings: Check<AppFindings> = shape<AppFindings>({
  fingerprintVersion: count,
  apps: listOf(
    shape<SavedApp>({
      id: text,
      name: text,
      confidence: oneOf({ high: true, medium: true, low: true }),
      leftover: flag,
      evidence: listOf(
        shape<SavedApp['evidence'][number]>({
          kind: oneOf({
            address: true,
            extension: true,
            'script-tag': true,
            global: true,
            marker: true,
          }),
          value: text,
        }),
      ),
    }),
  ),
  pages: listOf(
    shape<AppReading>({
      on: oneOf({ home: true, product: true, collection: true, other: true }),
      path: maybe(text),
      from: oneOf({ open: true, html: true }),
      firstAt: time,
      at: time,
      settled: flag,
      asked: shape<AppReading['asked']>({ globals: texts, markers: texts }),
      signals: shape<AppReading['signals']>({
        scripts: texts,
        others: texts,
        scriptTags: texts,
        globals: texts,
        markers: texts,
        truncated: flag,
      }),
    }),
  ),
});
