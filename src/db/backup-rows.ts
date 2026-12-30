// The rows a history backup holds, checked one by one as they come in (docs/DESIGN.md §7.5, §11.2; SRS
// F13). Each is built anew from the fields its table has; anything else is refused.
import { ENRICHED_FIELDS, type EnrichedField } from '../core/catalog/enrich';
import { isHttpOrigin } from '../core/catalog/collections';
import {
  appFindings,
  catalogReport,
  collectionRecord,
  collectionRef,
  enrichmentReport,
  listReport,
  membershipReport,
  productSource,
  profileSource,
  storeProfile,
} from '../core/history/backup-checks';
import {
  count,
  digits,
  exactly,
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
} from '../core/history/shape';
import { isRecord } from '../core/shopify/convert';
import { isRoot } from '../core/shopify/prefix';
import type {
  CatalogSnapshotRow,
  CollectionListSnapshotRow,
  CollectionRow,
  CollectionSnapshotRow,
  MembershipRow,
  ProfileSnapshotRow,
  SnapshotProductRow,
  SnapshotRow,
  StoreRow,
} from './schema';

const id = only(
  (value): value is string =>
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value),
);
const origin = only((value): value is string => typeof value === 'string' && isHttpOrigin(value));
const root = only((value): value is string => typeof value === 'string' && isRoot(value));
const pin = only((value): value is 0 | 1 => value === 0 || value === 1);
const hash = only(
  (value): value is string => typeof value === 'string' && /^v1:[0-9a-f]{64}$/.test(value),
);

/** What is known under a store's host was read there. */
const ofStore = (storeKey: string, at: string): boolean => new URL(at).host === storeKey;

const store: Check<StoreRow> = shape<StoreRow>({
  storeKey: text,
  origin,
  name: maybe(text),
  myshopifyDomain: maybe(text),
  country: maybe(text),
  baseCurrency: maybe(text),
  firstSeen: time,
  lastUsedAt: time,
});

export const readStore = (value: unknown, storeKey: string): StoreRow => {
  const row = store(value);
  return row.storeKey === storeKey && ofStore(storeKey, row.origin) ? row : refuse();
};

/** Only what is history: a delete under way isn't, nor what is kept for a day (D44). */
const saved = { deleteAfter: maybe(refuse as Check<number>) };

const visit: Check<ProfileSnapshotRow> = shape<ProfileSnapshotRow>({
  ...saved,
  id,
  storeKey: text,
  kind: exactly('profile'),
  market: orNull(text),
  currency: orNull(text),
  currencyConfirmed: exactly(false),
  locale: orNull(text),
  source: listOf(profileSource),
  extensionVersion: text,
  startedAt: time,
  finishedAt: time,
  lastSeenAt: time,
  status: exactly('complete'),
  pinned: exactly(0),
  profile: storeProfile,
  fingerprintVersion: count,
  apps: maybe(appFindings),
});

const load = {
  ...saved,
  id,
  storeKey: text,
  origin,
  market: root,
  requestMode: exactly('public'),
  jobId: text,
  extensionVersion: text,
  startedAt: time,
  finishedAt: time,
  status: oneOf({ 'in-progress': true, complete: true, incomplete: true }),
  pinned: pin,
};

const products = {
  ...load,
  currency: orNull(text),
  currencyConfirmed: flag,
  source: listOf(productSource),
  report: catalogReport,
};

const catalog: Check<CatalogSnapshotRow> = shape<CatalogSnapshotRow>({
  ...products,
  kind: exactly('catalog'),
  enrichment: maybe(enrichmentReport),
});

const collection: Check<CollectionSnapshotRow> = shape<CollectionSnapshotRow>({
  ...products,
  kind: exactly('collection'),
  collection: collectionRef,
});

const list: Check<CollectionListSnapshotRow> = shape<CollectionListSnapshotRow>({
  ...load,
  kind: exactly('collection-list'),
  report: listReport,
  membership: maybe(membershipReport),
});

const SNAPSHOTS: Record<SnapshotRow['kind'], Check<SnapshotRow>> = {
  profile: visit,
  catalog,
  collection,
  'collection-list': list,
};
const kind = oneOf({ profile: true, catalog: true, collection: true, 'collection-list': true });

export const readSnapshot = (value: unknown, storeKey: string): SnapshotRow => {
  if (!isRecord(value)) return refuse();
  const row = SNAPSHOTS[kind(value.kind)](value);
  const own =
    row.storeKey === storeKey && (row.kind === 'profile' || ofStore(storeKey, row.origin));
  return own ? row : refuse();
};

/** A row as the file has it: its snapshot is the line above. */
export type Without<Row> = Omit<Row, 'snapshotId'>;
const fields = Object.fromEntries(ENRICHED_FIELDS.map((field) => [field, true])) as Record<
  EnrichedField,
  true
>;

export const readProductRow: Check<Without<SnapshotProductRow>> = shape<
  Without<SnapshotProductRow>
>({
  productId: digits,
  hash,
  fetchIndex: count,
  page: count,
  source: productSource,
  fetchedAt: time,
  variantsMayBeCut: maybe(exactly(true)),
  enriched: maybe(
    shape<NonNullable<SnapshotProductRow['enriched']>>({
      source: exactly('product.js'),
      at: time,
      fields: listOf(oneOf(fields)),
    }),
  ),
  moreVariants: maybe(
    shape<NonNullable<SnapshotProductRow['moreVariants']>>({
      source: exactly('storefront-graphql'),
      at: time,
      added: count,
    }),
  ),
});

export const readCollectionRow = (value: unknown): Without<CollectionRow> => {
  const row = collectionRow(value);
  return row.record.id === row.collectionId ? row : refuse();
};
const collectionRow: Check<Without<CollectionRow>> = shape<Without<CollectionRow>>({
  collectionId: digits,
  listIndex: count,
  foundVia: exactly('list'),
  record: collectionRecord,
});

export const readMemberRow: Check<Without<MembershipRow>> = shape<Without<MembershipRow>>({
  collectionId: digits,
  productId: digits,
  position: count,
});
