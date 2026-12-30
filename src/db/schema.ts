// IndexedDB schema version 1 (docs/DESIGN.md §7.2). Only the panel's start-up creates or upgrades
// it (§7.3, D42); workers open exactly DB_VERSION afterwards.
import type { DBSchema } from 'idb';
import type { CollectionRef, CollectionsListReport } from '../core/catalog/collections';
import type { EnrichedField, EnrichmentReport } from '../core/catalog/enrich';
import type { CatalogReport } from '../core/catalog/load';
import type { MembershipReport } from '../core/catalog/membership';
import type { ProductRecord, ProductSource } from '../core/catalog/record';
import type { AppFindings } from '../core/fingerprints/findings';
import type { FingerprintList } from '../core/fingerprints/list';
import type { ListCheck } from '../core/fingerprints/update';
import type { JobRecord } from '../core/jobs/job';
import type { CollectionRecord } from '../core/shopify/collections';
import type { ProfileSource, StoreProfile } from '../core/shopify/profile';
import type { DiagnosticEntry } from '../shared/diagnostics';

export const DB_NAME = 'storescan';
export const DB_VERSION = 1;

/** Rows whose shape is defined by a later milestone are typed loosely until then. */
type LaterRow = Record<string, unknown>;

/** A store in History (SRS B10 Store, F13). Only written while history is on. */
export interface StoreRow {
  /** The storefront's host as the browser shows it (§7.2). */
  storeKey: string;
  origin: string;
  name?: string;
  myshopifyDomain?: string;
  country?: string;
  baseCurrency?: string;
  firstSeen: number;
  lastUsedAt: number;
}

/** A profile snapshot (SRS B10 Snapshot, F13): saved by a visit while history is on. */
export interface ProfileSnapshotRow {
  id: string;
  storeKey: string;
  kind: 'profile';
  /** `Shopify.routes.root` for the visit, if known. */
  market: string | null;
  /** The currency the visit saw prices in; only a catalog load confirms a currency (F5 step 0). */
  currency: string | null;
  currencyConfirmed: false;
  locale: string | null;
  source: ProfileSource[];
  extensionVersion: string;
  startedAt: number;
  finishedAt: number;
  /** The latest visit that found the same profile: an unchanged visit adds no snapshot. */
  lastSeenAt: number;
  /** `deleting`: a delete has started; hidden everywhere from then on (§7.2). */
  status: 'complete' | 'deleting';
  pinned: 0;
  /** Set only on data kept while history is off: gone on read after this time (D44). */
  deleteAfter?: number;
  profile: StoreProfile;
  /** The theme list in use when this snapshot was made (F15); labels are worked out when shown. */
  fingerprintVersion: number;
  /** The apps this visit and later ones with the same profile found (F4); absent until a look did. */
  apps?: AppFindings;
}

/**
 * The app and theme list in use (SRS F15): the bundled copy, seeded at start-up (§4.6 step 2), or
 * a newer signed update. `lastCheck`: the last time we asked for one, absent until then.
 */
export interface FingerprintRow {
  list: FingerprintList;
  source: 'bundled' | 'updated';
  storedAt: number;
  lastCheck?: ListCheck;
}

/** What every snapshot of products has: a catalog's, or a single collection's (§7.2). */
interface ProductsSnapshotFields {
  id: string;
  storeKey: string;
  origin: string;
  /** The market prefix pinned for the load (`/` or `/xx-yy/`). */
  market: string;
  /** From `/cart.js` in the same request mode; null → "Currency not confirmed" (F5 step 0). */
  currency: string | null;
  currencyConfirmed: boolean;
  /** No cookies, no referrer (P9). */
  requestMode: 'public';
  source: ProductSource[];
  jobId: string;
  extensionVersion: string;
  startedAt: number;
  /** When the load finished; while it is in progress, its latest save. */
  finishedAt: number;
  /** `incomplete`: something is missing (the report says what), or the load ended early. */
  status: 'in-progress' | 'complete' | 'incomplete' | 'deleting';
  pinned: 0 | 1;
  /** Data loaded while history is off: gone 24 h after its last use (F13, D44). */
  deleteAfter?: number;
  report: CatalogReport;
}

/** A catalog snapshot (SRS F5 output, F13; §7.2): written page by page while its job runs. */
export interface CatalogSnapshotRow extends ProductsSnapshotFields {
  kind: 'catalog';
  /** The latest barcode and weight enrichment of its products (F5, D78). */
  enrichment?: EnrichmentReport;
}

/**
 * One collection's products in its own order (SRS F6 step 2, F13): compared only with the same
 * collection. Its report trusts no product count: the collection's `products_count` is a hint only
 * and is kept with the collection (F6 step 1).
 */
export interface CollectionSnapshotRow extends ProductsSnapshotFields {
  kind: 'collection';
  collection: CollectionRef;
}

export type ProductsSnapshotRow = CatalogSnapshotRow | CollectionSnapshotRow;

/** The store's collection list as one job read it (SRS F6 step 1, F13). */
export interface CollectionListSnapshotRow {
  id: string;
  storeKey: string;
  kind: 'collection-list';
  origin: string;
  /** The market prefix pinned for the load: titles are translated under a language prefix. */
  market: string;
  requestMode: 'public';
  jobId: string;
  extensionVersion: string;
  startedAt: number;
  finishedAt: number;
  status: 'in-progress' | 'complete' | 'incomplete' | 'deleting';
  pinned: 0 | 1;
  deleteAfter?: number;
  report: CollectionsListReport;
  /**
   * Written by a `membership` run (F6 step 4, D77): its snapshot also holds which products each
   * collection lists, as `memberships` rows. Absent on a plain list load's snapshot.
   */
  membership?: MembershipReport;
}

/**
 * Lasting access to one site that a job asked for (SRS B10 HostGrant, F11; docs/DESIGN.md §12.2):
 * removed once none of its jobs can still need it, unless it is remembered. Access the user gave on
 * Chrome's own page has no row, and is never removed by us.
 */
export interface HostGrantRow {
  origin: string;
  grantedAt: number;
  remember: boolean;
  /** Ids of the jobs using it. */
  jobs: string[];
}

/** A collection of a list snapshot (SRS B10 Collection), in the store's list order. */
export interface CollectionRow {
  snapshotId: string;
  collectionId: string;
  listIndex: number;
  /** How it was found (F6): from `collections.json` here; menus and sitemaps aren't read yet. */
  foundVia: 'list';
  record: CollectionRecord;
}

/**
 * A product a collection lists (SRS F6 step 4, F7): keyed by the membership run's list snapshot.
 * Only ids and the collection's order: the product's data is the catalog's (D77).
 */
export interface MembershipRow {
  snapshotId: string;
  collectionId: string;
  productId: string;
  /** Its place in the collection's order, from 0: "Collection order" (F6 step 2). */
  position: number;
}

/** One product's content, stored once however many snapshots hold it (D18, D43). */
export interface ProductRecordRow {
  /** `v1:` + SHA-256 of the record's canonical JSON. */
  hash: string;
  product: ProductRecord;
}

/** Which record a snapshot holds, with what changes from load to load (§7.2). */
export interface SnapshotProductRow {
  snapshotId: string;
  productId: string;
  hash: string;
  /** Store order: the order received (F5 step 4). */
  fetchIndex: number;
  page: number;
  source: ProductSource;
  fetchedAt: number;
  /** Listed with exactly 250 variants: Shopify may have cut the rest (F5 step 2b). */
  variantsMayBeCut?: true;
  /**
   * Enriched from the product's `.js` (F5, D78): when, and which fields it filled — none if it had
   * nothing the record lacked. Those fields' source is `product.js` (P8).
   */
  enriched?: { source: 'product.js'; at: number; fields: EnrichedField[] };
  /**
   * Listed with exactly 250 variants, and asked for again (F5 step 2b): how many more the Storefront API
   * gave, when. Those variants' source is that API (P8); 0: the product has 250.
   */
  moreVariants?: { source: 'storefront-graphql'; at: number; added: number };
}

export type SnapshotRow =
  ProfileSnapshotRow | CatalogSnapshotRow | CollectionSnapshotRow | CollectionListSnapshotRow;

export interface StoreScanDB extends DBSchema {
  stores: {
    key: string;
    value: StoreRow;
    indexes: { lastUsedAt: number; myshopifyDomain: string };
  };
  snapshots: {
    key: string;
    value: SnapshotRow;
    // `pinned` is stored as 0 or 1: IndexedDB can't index booleans.
    indexes: { storeKindFinished: [string, string, number]; pinned: number; deleteAfter: number };
  };
  productRecords: { key: string; value: ProductRecordRow };
  snapshotProducts: {
    key: [string, string];
    value: SnapshotProductRow;
    indexes: { hash: string; snapshotFetchIndex: [string, number] };
  };
  collections: { key: [string, string]; value: CollectionRow };
  memberships: {
    key: [string, string, string];
    value: MembershipRow;
    indexes: { snapshotProduct: [string, string] };
  };
  jobs: {
    key: string;
    value: JobRecord;
    indexes: { state: string; storeKey: string };
  };
  jobItems: {
    key: [string, number];
    value: LaterRow & { jobId: string; seq: number };
    indexes: { jobPart: [string, number]; jobStatus: [string, string] };
  };
  hostGrants: { key: string; value: HostGrantRow };
  // One row under the fixed key "active" (out-of-line key).
  fingerprints: { key: string; value: FingerprintRow };
  diagnostics: { key: string; value: DiagnosticEntry; indexes: { time: number } };
  handles: { key: string; value: { name: string; handle: FileSystemDirectoryHandle } };
}

export type StoreName =
  | 'stores'
  | 'snapshots'
  | 'productRecords'
  | 'snapshotProducts'
  | 'collections'
  | 'memberships'
  | 'jobs'
  | 'jobItems'
  | 'hostGrants'
  | 'fingerprints'
  | 'diagnostics'
  | 'handles';

/** The tables and indexes version 1 creates — the §7.2 table, checked by an end-to-end test. */
export const SCHEMA_V1: Record<
  StoreName,
  { keyPath: string | string[] | null; indexes: Record<string, string | string[]> }
> = {
  stores: {
    keyPath: 'storeKey',
    indexes: { lastUsedAt: 'lastUsedAt', myshopifyDomain: 'myshopifyDomain' },
  },
  snapshots: {
    keyPath: 'id',
    indexes: {
      storeKindFinished: ['storeKey', 'kind', 'finishedAt'],
      pinned: 'pinned',
      deleteAfter: 'deleteAfter',
    },
  },
  productRecords: { keyPath: 'hash', indexes: {} },
  snapshotProducts: {
    keyPath: ['snapshotId', 'productId'],
    indexes: { hash: 'hash', snapshotFetchIndex: ['snapshotId', 'fetchIndex'] },
  },
  collections: { keyPath: ['snapshotId', 'collectionId'], indexes: {} },
  memberships: {
    keyPath: ['snapshotId', 'collectionId', 'productId'],
    indexes: { snapshotProduct: ['snapshotId', 'productId'] },
  },
  jobs: { keyPath: 'id', indexes: { state: 'state', storeKey: 'storeKey' } },
  jobItems: {
    keyPath: ['jobId', 'seq'],
    indexes: { jobPart: ['jobId', 'part'], jobStatus: ['jobId', 'status'] },
  },
  hostGrants: { keyPath: 'origin', indexes: {} },
  fingerprints: { keyPath: null, indexes: {} },
  diagnostics: { keyPath: 'id', indexes: { time: 'time' } },
  handles: { keyPath: 'name', indexes: {} },
};
