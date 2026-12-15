// The `productsPage` reader: `/[prefix]products.json?limit=250&page=N` (docs/DESIGN.md §6.1, §6.4;
// SRS F5). Its converter turns one page into product records (core/catalog/record.ts), under the
// rules every converter shares (`convert.ts`).
import { PRODUCTS_PAGE_SIZE, VARIANTS_CUT_AT } from '../../shared/limits';
import type { ImageRecord, OptionRecord, ProductRecord, VariantRecord } from '../catalog/record';
import {
  isRecord,
  list,
  own,
  Reader,
  setIf,
  type ConvertedProduct,
  type Warnings,
} from './convert';

/** The page's address under the job's pinned prefix (§6.4); `prefix` is `/` or `/xx-yy/`. */
export function productsPageUrl(origin: string, prefix: string, page: number): string {
  const url = new URL(`${prefix}products.json`, origin);
  url.searchParams.set('limit', String(PRODUCTS_PAGE_SIZE));
  url.searchParams.set('page', String(page));
  return url.href;
}

/** The shape check (§5.4): JSON with a `products` array. Anything else is "unexpected answer". */
export function isProductsPage(value: unknown): boolean {
  return isRecord(value) && Array.isArray(own(value, 'products'));
}

export type { ConvertedProduct, ProductWarning } from './convert';

export interface ProductsPage {
  products: ConvertedProduct[];
  /** How many products the page listed, kept or not. */
  listed: number;
  warnings: Warnings;
  /** Records were listed but none had an id and a handle: Shopify's format changed (§6.7). */
  formatChanged: boolean;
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
  setIf(variant, 'grams', reader.grams(own(raw, 'grams')));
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
  const option: OptionRecord = { name, values: reader.strings(own(raw, 'values')) };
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
  const rawVariants = list(raw, 'variants');
  const record: ProductRecord = {
    id,
    handle,
    tags: reader.tags(own(raw, 'tags')),
    options: list(raw, 'options').flatMap((option) => readOption(reader, option) ?? []),
    variants: rawVariants.flatMap((variant) => readVariant(reader, variant) ?? []),
    images: list(raw, 'images').flatMap((image) => readImage(reader, image) ?? []),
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
