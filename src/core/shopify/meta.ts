// The `meta` reader: `/meta.json` at the store's origin root (docs/DESIGN.md §6.1; SRS F2 step 2).
// Undocumented by Shopify; the same 16 keys were seen on every online store in the store matrix
// (docs/MATRIX.md). Every key is optional and checked by type; unknown keys are ignored. The
// answer is store data: never logged, shown as text only (F2).

/** The 16 keys of SRS F2 step 2, converted. Absent or of the wrong type → left out. */
export interface MetaRecord {
  id?: string;
  name?: string;
  city?: string;
  province?: string;
  country?: string;
  currency?: string;
  domain?: string;
  url?: string;
  myshopifyDomain?: string;
  description?: string;
  shipsToCountries?: string[];
  moneyFormat?: string;
  publishedCollectionsCount?: number;
  publishedProductsCount?: number;
  shopifyPayEnabledCardBrands?: string[];
  offersShopPayInstallments?: boolean;
}

export interface MetaReading {
  meta: MetaRecord;
  /** Known keys present but of the wrong type, by key — counted, never "corrected" (§6). */
  warnings: string[];
}

/** The reader's address: always the origin root, never under a market prefix (F2 step 2). */
export function metaUrl(origin: string): string {
  return new URL('/meta.json', origin).href;
}

const TEXT: readonly [string, keyof MetaRecord][] = [
  ['name', 'name'],
  ['city', 'city'],
  ['province', 'province'],
  ['country', 'country'],
  ['currency', 'currency'],
  ['domain', 'domain'],
  ['url', 'url'],
  ['myshopify_domain', 'myshopifyDomain'],
  ['description', 'description'],
  ['money_format', 'moneyFormat'],
];
const COUNTS: readonly [string, keyof MetaRecord][] = [
  ['published_collections_count', 'publishedCollectionsCount'],
  ['published_products_count', 'publishedProductsCount'],
];
const LISTS: readonly [string, keyof MetaRecord][] = [
  ['ships_to_countries', 'shipsToCountries'],
  ['shopify_pay_enabled_card_brands', 'shopifyPayEnabledCardBrands'],
];
export const META_KEYS: readonly string[] = [
  'id',
  ...TEXT.map(([key]) => key),
  ...LISTS.map(([key]) => key),
  ...COUNTS.map(([key]) => key),
  'offers_shop_pay_installments',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (record: Record<string, unknown>, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;

/**
 * Essential fields (§6.7): an object with at least one known key. Anything else means the answer's
 * format changed — the reader stops rather than guess.
 */
export function isMetaAnswer(value: unknown): boolean {
  return isRecord(value) && META_KEYS.some((key) => own(value, key) !== undefined);
}

/** Ids are kept as exact decimal strings (§6.2); a number past 2^53 has already lost digits. */
function idOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) return value;
  return undefined;
}

export function readMeta(value: unknown): MetaReading | null {
  if (!isMetaAnswer(value) || !isRecord(value)) return null;
  const meta: MetaRecord = {};
  const warnings: string[] = [];
  const write = (target: keyof MetaRecord, key: string, converted: unknown): void => {
    const raw = own(value, key);
    if (raw === undefined || raw === null) return;
    if (converted === undefined) warnings.push(key);
    else (meta as Record<string, unknown>)[target] = converted;
  };

  write('id', 'id', idOf(own(value, 'id')));
  for (const [key, target] of TEXT) {
    const raw = own(value, key);
    write(target, key, typeof raw === 'string' ? raw : undefined);
  }
  for (const [key, target] of COUNTS) {
    const raw = own(value, key);
    write(target, key, Number.isSafeInteger(raw) && (raw as number) >= 0 ? raw : undefined);
  }
  for (const [key, target] of LISTS) {
    const raw = own(value, key);
    const list =
      Array.isArray(raw) && raw.every((item) => typeof item === 'string')
        ? [...(raw as string[])]
        : undefined;
    write(target, key, list);
  }
  const installments = own(value, 'offers_shop_pay_installments');
  write(
    'offersShopPayInstallments',
    'offers_shop_pay_installments',
    typeof installments === 'boolean' ? installments : undefined,
  );
  return { meta, warnings };
}
