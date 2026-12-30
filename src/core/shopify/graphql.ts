// The `storefrontGraphql` reader: the store's `/api/{version}/graphql.json`, without a token
// (docs/DESIGN.md §6.1, §6.2, §6.3; SRS F5-FB (a) and the truncation fallback; D40). Ids arrive as
// `gid://shopify/Product/123` and are kept as the exact decimal (§6.2); every price comes with its
// currency code, and a product priced in another currency than the job's stays out of the dataset
// (§6.3). Errors inside a 200 answer are read before §5.4's table. Both queries were checked against
// Shopify's 2026-10 Storefront schema, and answered without a token by Shopify's Dawn demo store
// on 2026-12-15.
import {
  GRAPHQL_COST_BUDGET,
  GRAPHQL_FIRST_MAX,
  GRAPHQL_IMAGES_PER_PRODUCT,
  GRAPHQL_VARIANTS_PER_PRODUCT,
  GRAPHQL_VARIANTS_PER_QUERY,
} from '../../shared/limits';
import type { ImageRecord, OptionRecord, ProductRecord, VariantRecord } from '../catalog/record';
import { isRecord, list, own, Reader, setIf, withTwoDecimals, type Warnings } from './convert';
import { STOREFRONT_API_VERSION } from './versions';

/** The endpoint sits at the origin's root: the market is set with `@inContext`, not a prefix (§6.3). */
export function graphqlUrl(origin: string): string {
  return new URL(`/api/${STOREFRONT_API_VERSION}/graphql.json`, origin).href;
}

const VARIANT_FIELDS = `id title sku barcode availableForSale requiresShipping taxable weight weightUnit
  price { amount currencyCode } compareAtPrice { amount currencyCode }
  selectedOptions { name value } image { id }`;

export const PRODUCTS_QUERY = `query StoreScanProducts($first: Int!, $after: String, $variants: Int!, $images: Int!, $country: CountryCode, $language: LanguageCode) @inContext(country: $country, language: $language) {
  products(first: $first, after: $after, sortKey: ID) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id handle title descriptionHtml vendor productType tags createdAt publishedAt updatedAt
      options { name optionValues { name } }
      images(first: $images) { nodes { id url altText width height } }
      variants(first: $variants) { pageInfo { hasNextPage endCursor } nodes { ${VARIANT_FIELDS} } }
    }
  }
}`;

export const VARIANTS_QUERY = `query StoreScanVariants($id: ID!, $first: Int!, $after: String, $country: CountryCode, $language: LanguageCode) @inContext(country: $country, language: $language) {
  product(id: $id) {
    id
    variants(first: $first, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${VARIANT_FIELDS} } }
  }
}`;

/** The market of the answer (§6.3): none (the store's default), or the visit's country and language. */
export interface GraphqlMarket {
  country: string | null;
  language: string | null;
}

export const DEFAULT_MARKET: GraphqlMarket = { country: null, language: null };

/** One page of products, `first` of them after `after` (null: from the start). */
export function productsQueryBody(
  first: number,
  after: string | null,
  market: GraphqlMarket,
): string {
  return JSON.stringify({
    query: PRODUCTS_QUERY,
    variables: {
      first,
      after,
      variants: GRAPHQL_VARIANTS_PER_PRODUCT,
      images: GRAPHQL_IMAGES_PER_PRODUCT,
      country: market.country,
      language: market.language,
    },
  });
}

/** One product's variants after `after`: where its products query left off, or null: from the first. */
export function variantsQueryBody(
  productId: string,
  after: string | null,
  market: GraphqlMarket,
): string {
  return JSON.stringify({
    query: VARIANTS_QUERY,
    variables: {
      id: `gid://shopify/Product/${productId}`,
      first: GRAPHQL_VARIANTS_PER_QUERY,
      after,
      country: market.country,
      language: market.language,
    },
  });
}

/** The error codes of a GraphQL answer, in order; none when it carries no `errors`. */
function errorCodes(value: Record<string, unknown>): string[] {
  return list(value, 'errors').flatMap((error) => {
    if (!isRecord(error)) return [];
    const extensions = own(error, 'extensions');
    const code = isRecord(extensions) ? own(extensions, 'code') : undefined;
    return typeof code === 'string' ? [code] : ['UNKNOWN'];
  });
}

/** The shape check (§5.4): a GraphQL answer has `data` or `errors`. */
export function isGraphqlAnswer(value: unknown): boolean {
  return (
    isRecord(value) && (own(value, 'data') !== undefined || Array.isArray(own(value, 'errors')))
  );
}

/** `THROTTLED` inside a 200 is the store asking us to slow down: treated like a 429 (§6.3). */
export function isThrottled(value: unknown): boolean {
  return isRecord(value) && errorCodes(value).includes('THROTTLED');
}

/** What the errors of an answer mean before its data is read (§6.3's table). */
export type GraphqlProblem =
  /** `MAX_COMPLEXITY_EXCEEDED`: ask again for half as many products. */
  | 'too-complex'
  /**
   * Errors and no data: an "unexpected answer" (§5.4), never "0 results". A field refused for want
   * of a token lands here too until a real refusal shows its code: tags are declared always
   * present, so a refused tag field blanks the whole answer (V239).
   */
  | 'errors-only'
  | null;

export function graphqlProblem(value: unknown): GraphqlProblem {
  if (!isRecord(value)) return 'errors-only';
  const codes = errorCodes(value);
  if (codes.includes('MAX_COMPLEXITY_EXCEEDED')) return 'too-complex';
  const data = own(value, 'data');
  if (codes.length > 0 && (data === null || data === undefined)) return 'errors-only';
  return null;
}

/** Products per query after an answer that cost `cost` for `first` products (§6.3): at most double. */
export function nextPageSize(first: number, cost: number | null): number {
  if (cost === null || !Number.isFinite(cost) || cost <= 0) return first;
  const fits = Math.floor((GRAPHQL_COST_BUDGET * first) / cost);
  return Math.max(1, Math.min(GRAPHQL_FIRST_MAX, first * 2, fits));
}

/** Half as many after `MAX_COMPLEXITY_EXCEEDED`; null when one product alone is too large (§6.3). */
export function smallerPageSize(first: number): number | null {
  return first <= 1 ? null : Math.floor(first / 2);
}

const GID = /^gid:\/\/shopify\/(\w+)\/(\d+)(?:\?.*)?$/;

/** `gid://shopify/Product/123` → `"123"`, only for the type expected (§6.2). */
export function gidNumber(value: unknown, type: string): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = GID.exec(value);
  return match !== null && match[1] === type ? match[2] : undefined;
}

/**
 * Grams from a weight and its unit, shifting the written digits — never multiplying a float. Grams
 * and kilograms only, and only when whole grams come out: pounds, ounces and part grams would need
 * Shopify's own rounding, so they stay blank (P1, V238) and are counted (V254).
 */
export function gramsOf(weight: unknown, unit: unknown): number | undefined {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight < 0) return undefined;
  // Nothing weighs nothing in every unit: no rounding to repeat.
  if (weight === 0 && WEIGHT_UNITS.includes(unit as string)) return 0;
  const shift = unit === 'GRAMS' ? 0 : unit === 'KILOGRAMS' ? 3 : null;
  if (shift === null) return undefined;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(weight));
  if (match === null) return undefined;
  const fraction = (match[2] ?? '').padEnd(shift, '0');
  if (fraction.slice(shift).replace(/0/g, '') !== '') return undefined;
  const grams = Number(`${match[1] ?? '0'}${fraction.slice(0, shift)}`);
  return Number.isSafeInteger(grams) ? grams : undefined;
}

const WEIGHT_UNITS = ['GRAMS', 'KILOGRAMS', 'POUNDS', 'OUNCES'];

/**
 * Storefront's `ProductVariant.image` "falls back to the product image if no image is available",
 * so a link to the product's first image can't be told from that fallback: it is left blank (P1,
 * D73, V252). Nothing a shopper sees is lost — a variant without its own image shows the first
 * image anyway. Measured live on 2026-12-15: 52 of 510 variants on one store got a link they
 * don't have (`docs/qa/m2-fallback-live.md`).
 */
export function withoutFallbackImage(
  variant: VariantRecord,
  firstImageId: string | undefined,
): VariantRecord {
  if (firstImageId === undefined || variant.imageId !== firstImageId) return variant;
  const copy = { ...variant };
  delete copy.imageId;
  return copy;
}

/** Each image's variants, from the variants' own links. */
export function linkImages(images: ImageRecord[], variants: VariantRecord[]): ImageRecord[] {
  return images.map((image) =>
    image.id === undefined
      ? image
      : {
          ...image,
          variantIds: variants
            .filter((variant) => variant.imageId === image.id)
            .map((variant) => variant.id),
        },
  );
}

/** A `MoneyV2`: its amount as the exact decimal string, and its currency code. */
interface Money {
  amount: string;
  currency: string;
}

function readMoney(reader: Reader, raw: unknown): Money | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (!isRecord(raw)) {
    reader.warn('wrong-type');
    return undefined;
  }
  const amount = reader.money(own(raw, 'amount'));
  const currency = own(raw, 'currencyCode');
  if (amount === undefined || typeof currency !== 'string') return undefined;
  return { amount: withTwoDecimals(amount), currency };
}

interface ReadVariant {
  variant: VariantRecord;
  currencies: string[];
}

function readVariant(reader: Reader, raw: unknown, optionNames: string[]): ReadVariant | null {
  if (!isRecord(raw)) return null;
  const id = gidNumber(own(raw, 'id'), 'ProductVariant');
  if (id === undefined) {
    reader.warn('variant-without-id');
    return null;
  }
  // `option1`–`option3` in the product's own option order, as `products.json` lists them.
  const selected = new Map<string, string>();
  for (const option of list(raw, 'selectedOptions')) {
    if (!isRecord(option)) continue;
    const name = own(option, 'name');
    const value = own(option, 'value');
    if (typeof name === 'string' && typeof value === 'string') selected.set(name, value);
  }
  const options = optionNames.flatMap((name) => selected.get(name) ?? []);
  const variant: VariantRecord = { id, options };
  const currencies: string[] = [];
  setIf(variant, 'title', reader.text(own(raw, 'title')));
  setIf(variant, 'sku', reader.text(own(raw, 'sku')));
  setIf(variant, 'barcode', reader.text(own(raw, 'barcode')));
  const price = readMoney(reader, own(raw, 'price'));
  if (price !== undefined) {
    variant.price = price.amount;
    currencies.push(price.currency);
  }
  const compareAt = readMoney(reader, own(raw, 'compareAtPrice'));
  if (compareAt !== undefined) {
    variant.compareAtPrice = compareAt.amount;
    currencies.push(compareAt.currency);
  }
  setIf(variant, 'available', reader.bool(own(raw, 'availableForSale')));
  const weight = own(raw, 'weight');
  const grams = gramsOf(weight, own(raw, 'weightUnit'));
  if (grams === undefined && weight !== null && weight !== undefined) {
    reader.warn('weight-not-grams');
  }
  setIf(variant, 'grams', grams);
  setIf(variant, 'requiresShipping', reader.bool(own(raw, 'requiresShipping')));
  setIf(variant, 'taxable', reader.bool(own(raw, 'taxable')));
  const image = own(raw, 'image');
  if (isRecord(image)) setIf(variant, 'imageId', gidNumber(own(image, 'id'), 'ProductImage'));
  return { variant, currencies };
}

/** A connection's `pageInfo`: the cursor to go on from, or null at its end. */
function nextCursor(connection: unknown): string | null {
  if (!isRecord(connection)) return null;
  const info = own(connection, 'pageInfo');
  if (!isRecord(info) || own(info, 'hasNextPage') !== true) return null;
  const cursor = own(info, 'endCursor');
  return typeof cursor === 'string' && cursor !== '' ? cursor : null;
}

const nodes = (connection: unknown): unknown[] =>
  isRecord(connection) ? list(connection, 'nodes') : [];

export interface GraphqlProduct {
  record: ProductRecord;
  /** Every price's currency, when they agree; null when the product has no price at all. */
  currency: string | null;
  /** Its prices are in more than one currency: it stays out of the dataset (§6.3). */
  mixedCurrency: boolean;
  /** More variants than the query asked for: read them by this cursor (F5-FB). */
  moreVariants: string | null;
}

function readProduct(reader: Reader, raw: unknown): GraphqlProduct | null {
  if (!isRecord(raw)) return null;
  const id = gidNumber(own(raw, 'id'), 'Product');
  const handle = reader.text(own(raw, 'handle'));
  if (id === undefined || handle === undefined || handle === '') {
    reader.warn('product-without-id');
    return null;
  }
  const options: OptionRecord[] = list(raw, 'options').flatMap((option, index) => {
    if (!isRecord(option)) return [];
    const name = reader.text(own(option, 'name'));
    if (name === undefined) return [];
    const values = list(option, 'optionValues').flatMap((value) => {
      const text = isRecord(value) ? own(value, 'name') : undefined;
      return typeof text === 'string' ? [text] : [];
    });
    return [{ name, position: index + 1, values }];
  });
  const optionNames = options.map((option) => option.name);
  const read = nodes(own(raw, 'variants')).flatMap(
    (node) => readVariant(reader, node, optionNames) ?? [],
  );
  const currencies = new Set(read.flatMap((item) => item.currencies));

  const unlinked: ImageRecord[] = nodes(own(raw, 'images')).flatMap((node, index) => {
    if (!isRecord(node)) return [];
    const src = reader.text(own(node, 'url'));
    if (src === undefined || src === '') return [];
    const image: ImageRecord = { src, position: index + 1, variantIds: [] };
    setIf(image, 'id', gidNumber(own(node, 'id'), 'ProductImage'));
    setIf(image, 'width', reader.count(own(node, 'width')));
    setIf(image, 'height', reader.count(own(node, 'height')));
    setIf(image, 'alt', reader.text(own(node, 'altText')));
    return [image];
  });
  const variants = read.map((item) => withoutFallbackImage(item.variant, unlinked[0]?.id));
  const images = linkImages(unlinked, variants);

  const record: ProductRecord = {
    id,
    handle,
    tags: reader.tags(own(raw, 'tags')),
    options,
    variants,
    images,
  };
  setIf(record, 'title', reader.text(own(raw, 'title')));
  setIf(record, 'bodyHtml', reader.text(own(raw, 'descriptionHtml')));
  setIf(record, 'vendor', reader.text(own(raw, 'vendor')));
  setIf(record, 'productType', reader.text(own(raw, 'productType')));
  setIf(record, 'createdAt', reader.text(own(raw, 'createdAt')));
  setIf(record, 'publishedAt', reader.text(own(raw, 'publishedAt')));
  setIf(record, 'updatedAt', reader.text(own(raw, 'updatedAt')));
  const [currency = null] = currencies;
  return {
    record,
    currency,
    mixedCurrency: currencies.size > 1,
    moreVariants: nextCursor(own(raw, 'variants')),
  };
}

/** The query cost the store reports (`extensions.cost.requestedQueryCost`), or null. */
function requestedCost(value: Record<string, unknown>): number | null {
  const extensions = own(value, 'extensions');
  const cost = isRecord(extensions) ? own(extensions, 'cost') : undefined;
  const requested = isRecord(cost) ? own(cost, 'requestedQueryCost') : undefined;
  return typeof requested === 'number' && Number.isFinite(requested) ? requested : null;
}

export interface GraphqlProductsPage {
  products: GraphqlProduct[];
  /** How many products the page listed, kept or not. */
  listed: number;
  /** Listed as null next to `errors`: the rest of a partial answer (§6.3), counted as failed. */
  failed: number;
  /** Where the next page starts, or null at the end (`hasNextPage` false). */
  after: string | null;
  cost: number | null;
  warnings: Warnings;
  /** Records were listed but none usable: Shopify's format changed (§6.7). */
  formatChanged: boolean;
}

/** One products page. `value` must have passed `isGraphqlAnswer` and have no `graphqlProblem`. */
export function readGraphqlProductsPage(value: unknown): GraphqlProductsPage {
  const reader = new Reader();
  const answer = isRecord(value) ? value : {};
  const data = own(answer, 'data');
  const connection = isRecord(data) ? own(data, 'products') : undefined;
  const listed = nodes(connection);
  const failed = listed.filter((node) => node === null).length;
  const products = listed.flatMap((node) =>
    node === null ? [] : (readProduct(reader, node) ?? []),
  );
  return {
    products,
    listed: listed.length,
    failed,
    after: nextCursor(connection),
    cost: requestedCost(answer),
    warnings: reader.warnings,
    formatChanged: listed.length - failed > 0 && products.length === 0,
  };
}

export interface GraphqlVariantsPage {
  variants: VariantRecord[];
  currencies: string[];
  after: string | null;
  warnings: Warnings;
}

/** One product's further variants, in the product's option order. */
export function readGraphqlVariantsPage(
  value: unknown,
  optionNames: string[],
): GraphqlVariantsPage {
  const reader = new Reader();
  const data = isRecord(value) ? own(value, 'data') : undefined;
  const product = isRecord(data) ? own(data, 'product') : undefined;
  const connection = isRecord(product) ? own(product, 'variants') : undefined;
  const read = nodes(connection).flatMap((node) => readVariant(reader, node, optionNames) ?? []);
  return {
    variants: read.map((item) => item.variant),
    currencies: [...new Set(read.flatMap((item) => item.currencies))],
    after: nextCursor(connection),
    warnings: reader.warnings,
  };
}
