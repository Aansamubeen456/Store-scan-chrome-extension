// The collection list's rules, page by page, and what a single collection's load is (SRS F6;
// docs/DESIGN.md §5.1, §6.4). Pure: the jobs in `app/collections.ts` and `app/catalog.ts` fetch,
// this module decides. The list follows the catalog's paging rules (F5 step 2, D71): a short page
// ends it, a page adding no new id means paging was ignored, page 100 is the cap, and two failed
// pages in a row stop it.
import { COLLECTIONS_PAGE_SIZE, COLLECTIONS_PAGES_MAX } from '../../shared/limits';
import { CURSOR_VERSIONS, type JobCursor } from '../jobs/job';
import type { CollectionsPage } from '../shopify/collections';
import type { ProductWarning } from '../shopify/convert';
import { isRoot } from '../shopify/prefix';
import type { CatalogStop, FailedPage, PageFailure } from './load';

/** What a collection list job loads: fixed when it starts (P8). */
export interface CollectionsListScope {
  origin: string;
  /** The market prefix pinned for the job: titles are translated under a language prefix (F6). */
  prefix: string;
  /** The store-reported collection count (F2 `/meta.json`), or null: a hint only. */
  reported: number | null;
}

export interface CollectionsListCursor extends JobCursor {
  v: number;
  nextPage: number;
  /** Collections saved, each once; also the next list index. */
  received: number;
  duplicates: number;
  failedPages: FailedPage[];
  warnings: Partial<Record<ProductWarning, number>>;
  stop: CatalogStop | null;
}

export function firstListCursor(): CollectionsListCursor {
  return {
    v: CURSOR_VERSIONS['collections-list'],
    nextPage: 1,
    received: 0,
    duplicates: 0,
    failedPages: [],
    warnings: {},
    stop: null,
  };
}

/** Reads a saved cursor back; null if it isn't one this version wrote. */
export function readListCursor(value: JobCursor | null): CollectionsListCursor | null {
  if (value === null || value.v !== CURSOR_VERSIONS['collections-list']) return null;
  const cursor = value as Partial<CollectionsListCursor>;
  if (
    typeof cursor.nextPage !== 'number' ||
    typeof cursor.received !== 'number' ||
    !Array.isArray(cursor.failedPages)
  ) {
    return null;
  }
  return value as CollectionsListCursor;
}

export type SettledListPage =
  { kind: 'read'; page: CollectionsPage } | { kind: 'failed'; reason: PageFailure };

export interface SettledList {
  cursor: CollectionsListCursor;
  /** Positions in the page's `collections` of the ones to save, with their list order. */
  added: { index: number; listIndex: number }[];
}

const addWarnings = (
  into: Partial<Record<ProductWarning, number>>,
  from: Partial<Record<ProductWarning, number>>,
): Partial<Record<ProductWarning, number>> => {
  const sum = { ...into };
  for (const [kind, count] of Object.entries(from) as [ProductWarning, number][]) {
    sum[kind] = (sum[kind] ?? 0) + count;
  }
  return sum;
};

/** Settles page `cursor.nextPage`; `seen` holds the ids saved so far and gains this page's. */
export function settleListPage(
  cursor: CollectionsListCursor,
  seen: Set<string>,
  result: SettledListPage,
): SettledList {
  const page = cursor.nextPage;
  if (result.kind === 'failed') {
    const failedPages = [...cursor.failedPages, { page, reason: result.reason }];
    const previousFailed = cursor.failedPages.some((failed) => failed.page === page - 1);
    // A failed first page ends the list: there is nothing to go on from (D71).
    const stop: CatalogStop | null =
      page === 1 || previousFailed
        ? 'pages-failing'
        : page >= COLLECTIONS_PAGES_MAX
          ? 'page-cap'
          : null;
    return { cursor: { ...cursor, failedPages, nextPage: page + 1, stop }, added: [] };
  }

  const { collections, listed, warnings, formatChanged } = result.page;
  if (formatChanged) {
    return {
      cursor: {
        ...cursor,
        warnings: addWarnings(cursor.warnings, warnings),
        stop: 'format-changed',
      },
      added: [],
    };
  }
  const added: SettledList['added'] = [];
  let duplicates = 0;
  collections.forEach((collection, index) => {
    if (seen.has(collection.id)) {
      duplicates += 1;
      return;
    }
    seen.add(collection.id);
    added.push({ index, listIndex: cursor.received + added.length });
  });

  let stop: CatalogStop | null = null;
  if (listed < COLLECTIONS_PAGE_SIZE) stop = 'last-page';
  else if (added.length === 0) stop = 'ignored-paging';
  else if (page >= COLLECTIONS_PAGES_MAX) stop = 'page-cap';

  return {
    cursor: {
      ...cursor,
      nextPage: page + 1,
      received: cursor.received + added.length,
      duplicates: cursor.duplicates + duplicates,
      warnings: addWarnings(cursor.warnings, warnings),
      stop,
    },
    added,
  };
}

/** The list's completeness report (P2), kept on its snapshot. */
export interface CollectionsListReport {
  /** The store-reported count (`/meta.json`), a hint only. */
  reported: number | null;
  received: number;
  pagesRead: number;
  failedPages: FailedPage[];
  duplicates: number;
  warnings: Partial<Record<ProductWarning, number>>;
  stop: CatalogStop | null;
}

export function listReport(
  scope: CollectionsListScope,
  cursor: CollectionsListCursor,
): CollectionsListReport {
  return {
    reported: scope.reported,
    received: cursor.received,
    pagesRead: cursor.nextPage - 1 - cursor.failedPages.length,
    failedPages: cursor.failedPages,
    duplicates: cursor.duplicates,
    warnings: cursor.warnings,
    stop: cursor.stop,
  };
}

/** Read to its last page with no page missing. The store's count isn't trusted (F6 step 1). */
export function isListComplete(report: CollectionsListReport): boolean {
  return report.stop === 'last-page' && report.failedPages.length === 0;
}

/** The collection a `collection` job loads (F6 step 2), as the list named it. */
export interface CollectionRef {
  handle: string;
  id?: string;
  title?: string;
  /** `products_count` when the job started: plans the first requests, never trusted (F6 step 1). */
  productsCountReported?: number;
}

/** A job's scope as saved, checked before use: it comes back from the database. */
export function readListScope(value: unknown): CollectionsListScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const { origin, prefix, reported } = value as Record<string, unknown>;
  if (typeof origin !== 'string' || typeof prefix !== 'string' || !isRoot(prefix)) return null;
  if (!isHttpOrigin(origin)) return null;
  if (reported !== null && !isCount(reported)) return null;
  return { origin, prefix, reported };
}

/** A collection, checked: it comes back from the database inside a job's scope. */
export function readCollectionRef(value: unknown): CollectionRef | null {
  if (typeof value !== 'object' || value === null) return null;
  const { handle, id, title, productsCountReported } = value as Record<string, unknown>;
  if (typeof handle !== 'string' || handle === '') return null;
  const ref: CollectionRef = { handle };
  if (id !== undefined) {
    if (typeof id !== 'string' || !/^\d+$/.test(id)) return null;
    ref.id = id;
  }
  if (title !== undefined) {
    if (typeof title !== 'string') return null;
    ref.title = title;
  }
  if (productsCountReported !== undefined) {
    if (!isCount(productsCountReported)) return null;
    ref.productsCountReported = productsCountReported;
  }
  return ref;
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function isHttpOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.origin === origin && (url.protocol === 'https:' || url.protocol === 'http:');
  } catch {
    return false;
  }
}
