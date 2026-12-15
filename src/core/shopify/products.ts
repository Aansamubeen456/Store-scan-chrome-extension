// The `productsPage` reader: `/[prefix]products.json?limit=250&page=N` (docs/DESIGN.md §6.1, §6.4;
// SRS F5). Its converter turns one page into product records (core/catalog/record.ts). Every field
// is optional except a product's id and handle and a variant's id (§6.7); a value of the wrong type
// is left out and counted, never corrected (P1); nothing is shortened (D38).
import { PRODUCTS_PAGE_SIZE, VARIANTS_CUT_AT } from '../../shared/limits';
import type { ImageRecord, OptionRecord, ProductRecord, VariantRecord } from '../catalog/record';
import { exactId } from '../net/json';

/** The page's address under the job's pinned prefix (§6.4); `prefix` is `/` or `/xx-yy/`. */
export function productsPageUrl(origin: string, prefix: string, page: number): string {
  const url = new URL(`${prefix}products.json`, origin);
  url.searchParams.set('limit', String(PRODUCTS_PAGE_SIZE));
  url.searchParams.set('page', String(page));
  return url.href;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const own = (value: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(value, key) ? value[key] : undefined;

/** The shape check (§5.4): JSON with a `products` array. Anything else is "unexpected answer". */
export function isProductsPage(value: unknown): boolean {
  return isRecord(value) && Array.isArray(own(value, 'products'));
}

/** Why a value was left out, counted for the job (§6). */
export type ProductWarning =
  | 'product-without-id'
  | 'variant-without-id'
  | 'price-not-decimal'
  | 'grams-out-of-range'
  | 'wrong-type';

export interface ConvertedProduct {
  record: ProductRecord;
  /** Exactly 250 variants: Shopify may have cut the rest, without saying so (F5 step 2b). */
  variantsMayBeCut: boolean;
}

export interface ProductsPage {
  products: ConvertedProduct[];
  /** How many products the page listed, kept or not. */
  listed: number;
  warnings: Partial<Record<ProductWarning, number>>;
  /** Records were listed but none had an id and a handle: Shopify's format changed (§6.7). */
  formatChanged: boolean;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

class Reader {
  readonly warnings: Partial<Record<ProductWarning, number>> = {};

  warn(kind: ProductWarning): void {
    this.warnings[kind] = (this.warnings[kind] ?? 0) + 1;
  }

  /** A string, or left out; another type is counted. */
  text(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') return value;
    this.warn('wrong-type');
    return undefined;
  }

  bool(value: unknown): boolean | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'boolean') return value;
    this.warn('wrong-type');
    return undefined;
  }

  /** A whole number from 0 up, or left out. */
  count(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
    this.warn('wrong-type');
    return undefined;
  }

  /** Money stays the exact decimal string (§6); `null` (no compare-at price) is simply absent. */
  money(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string' && DECIMAL.test(value)) return value;
    this.warn('price-not-decimal');
    return undefined;
  }

  id(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    const id = exactId(value);
    if (id === undefined) this.warn('wrong-type');
    return id;
  }

  ids(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item: unknown) => {
      const id = this.id(item);
      return id === undefined ? [] : [id];
    });
  }

  /** Tags arrive as an array; older answers write one comma-separated string. */
  tags(value: unknown): string[] {
    if (Array.isArray(value)) {
      return value.flatMap((tag: unknown) => (typeof tag === 'string' ? [tag] : []));
    }
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => tag !== '');
    }
    return [];
  }
}

function setIf<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined) {
  if (value !== undefined) target[key] = value;
}

function readImage(reader: Reader, raw: unknown): ImageRecord | null {
  if (!isRecord(raw)) return null;
  const src = reader.text(own(raw, 'src'));
  if (src === undefined || src === '') return null;
  const image: ImageRecord = { src, variantIds: reader.ids(own(raw, 'variant_ids')) };
  setIf(image, 'id', reader.id(own(raw, 'id')));
  setIf(image, 'width', reader.count(own(raw, 'width')));
  setIf(image, 'height', reader.count(own(raw, 'height')));
  setIf(image, 'alt', reader.text(own(raw, 'alt')));
  setIf(image, 'position', reader.count(own(raw, 'position')));
  return image;
}

function readVariant(reader: Reader, raw: unknown): VariantRecord | null {
  if (!isRecord(raw)) return null;
  const id = reader.id(own(raw, 'id'));
  if (id === undefined) {
    reader.warn('variant-without-id');
    return null;
  }
  const options: string[] = [];
  for (const key of ['option1', 'option2', 'option3']) {
    const value = reader.text(own(raw, key));
    if (value !== undefined) options.push(value);
  }
  const variant: VariantRecord = { id, options };
  setIf(variant, 'title', reader.text(own(raw, 'title')));
  setIf(variant, 'sku', reader.text(own(raw, 'sku')));
  setIf(variant, 'price', reader.money(own(raw, 'price')));
  setIf(variant, 'compareAtPrice', reader.money(own(raw, 'compare_at_price')));
  setIf(variant, 'available', reader.bool(own(raw, 'available')));
  const grams = own(raw, 'grams');
  if (grams !== undefined && grams !== null) {
    if (typeof grams === 'number' && Number.isSafeInteger(grams) && grams >= 0) {
      variant.grams = grams;
    } else reader.warn('grams-out-of-range');
  }
  setIf(variant, 'requiresShipping', reader.bool(own(raw, 'requires_shipping')));
  setIf(variant, 'taxable', reader.bool(own(raw, 'taxable')));
  setIf(variant, 'position', reader.count(own(raw, 'position')));
  const featured = own(raw, 'featured_image');
  if (isRecord(featured)) {
    setIf(variant, 'imageId', reader.id(own(featured, 'id')));
    setIf(variant, 'imageAlt', reader.text(own(featured, 'alt')));
  }
  return variant;
}

function readOption(reader: Reader, raw: unknown): OptionRecord | null {
  if (!isRecord(raw)) return null;
  const name = reader.text(own(raw, 'name'));
  if (name === undefined) return null;
  const values = own(raw, 'values');
  const option: OptionRecord = {
    name,
    values: Array.isArray(values)
      ? values.flatMap((value: unknown) => (typeof value === 'string' ? [value] : []))
      : [],
  };
  setIf(option, 'position', reader.count(own(raw, 'position')));
  return option;
}

function readProduct(reader: Reader, raw: unknown): ConvertedProduct | null {
  if (!isRecord(raw)) return null;
  const id = reader.id(own(raw, 'id'));
  const handle = reader.text(own(raw, 'handle'));
  if (id === undefined || handle === undefined || handle === '') {
    reader.warn('product-without-id');
    return null;
  }
  const list = (key: string): unknown[] => {
    const value = own(raw, key);
    return Array.isArray(value) ? (value as unknown[]) : [];
  };
  const rawVariants = list('variants');
  const record: ProductRecord = {
    id,
    handle,
    tags: reader.tags(own(raw, 'tags')),
    options: list('options').flatMap((option) => readOption(reader, option) ?? []),
    variants: rawVariants.flatMap((variant) => readVariant(reader, variant) ?? []),
    images: list('images').flatMap((image) => readImage(reader, image) ?? []),
  };
  setIf(record, 'title', reader.text(own(raw, 'title')));
  setIf(record, 'bodyHtml', reader.text(own(raw, 'body_html')));
  setIf(record, 'vendor', reader.text(own(raw, 'vendor')));
  setIf(record, 'productType', reader.text(own(raw, 'product_type')));
  setIf(record, 'createdAt', reader.text(own(raw, 'created_at')));
  setIf(record, 'publishedAt', reader.text(own(raw, 'published_at')));
  // `updated_at` is left out on purpose: it is the time of the answer, not the product's (F5).
  return { record, variantsMayBeCut: rawVariants.length === VARIANTS_CUT_AT };
}

/** One page, converted. `value` must have passed `isProductsPage`. */
export function readProductsPage(value: unknown): ProductsPage {
  const reader = new Reader();
  const raw = isRecord(value) ? own(value, 'products') : undefined;
  const listed = Array.isArray(raw) ? (raw as unknown[]) : [];
  const products = listed.flatMap((product) => readProduct(reader, product) ?? []);
  return {
    products,
    listed: listed.length,
    warnings: reader.warnings,
    formatChanged: listed.length > 0 && products.length === 0,
  };
}

/** The `cart` reader (§6.1): `/[prefix]cart.js`, read for its `currency` only (F5 step 0). */
export function cartUrl(origin: string, prefix: string): string {
  return new URL(`${prefix}cart.js`, origin).href;
}

export function isCartAnswer(value: unknown): boolean {
  return isRecord(value) && typeof own(value, 'currency') === 'string';
}

/** An ISO 4217 code, or null when the answer doesn't give one. */
export function cartCurrency(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const currency = own(value, 'currency');
  return typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : null;
}
