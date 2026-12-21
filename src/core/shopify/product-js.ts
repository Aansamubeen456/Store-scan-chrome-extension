// The `productJs` reader: `/[prefix]products/{handle}.js`, one product (docs/DESIGN.md §6.1, §6.2;
// SRS F5 enrichment and fallback (b)). Shopify serves it as `text/javascript` (`expect: "ajax"`,
// V231). Compared with `products.json`, it adds barcodes and image alt text, and writes prices as
// integers, 100 × the `products.json` price in every currency (spike 13) — converted on their digits
// (`fromMinorUnits`). Shape seen on Shopify's Dawn demo store, 2026-12-15 (V235, V236).
import { VARIANTS_CUT_AT } from '../../shared/limits';
import type { ImageRecord, OptionRecord, ProductRecord, VariantRecord } from '../catalog/record';
import {
  isRecord,
  list,
  own,
  Reader,
  setIf,
  type ConvertedProduct,
  type PriceStyle,
  type Warnings,
} from './convert';

/**
 * The product's address under the job's pinned prefix, or null when the handle would leave it: a
 * handle is store data, so it is encoded, and the result must still be on the store's origin and
 * under the prefix (§6.4, "unusable handle").
 */
export function productJsUrl(origin: string, prefix: string, handle: string): string | null {
  if (handle === '') return null;
  const url = new URL(`${prefix}products/${encodeURIComponent(handle)}.js`, origin);
  return url.origin === origin && url.pathname.startsWith(`${prefix}products/`) ? url.href : null;
}

/** The shape check (§5.4): one product with an id and a `variants` array. */
export function isProductJs(value: unknown): boolean {
  return isRecord(value) && own(value, 'id') !== undefined && Array.isArray(own(value, 'variants'));
}

export interface ProductJs {
  /** Null when the answer had no usable id or handle (§6.7). */
  product: ConvertedProduct | null;
  warnings: Warnings;
}

/** An image address without its scheme and query, to match one image named in two places. */
const sameImage = (src: string): string => src.replace(/^(https?:)?\/\//, '').replace(/\?.*$/, '');

/** A variant's `featured_image`: the image's own id (as `products.json` gives it) and variants. */
interface FeaturedImage {
  id: string;
  src: string;
  alt?: string;
  variantIds: string[];
}

function readFeatured(reader: Reader, raw: unknown): FeaturedImage | null {
  if (!isRecord(raw)) return null;
  const id = reader.id(own(raw, 'id'));
  const src = reader.text(own(raw, 'src'));
  if (id === undefined || src === undefined) return null;
  const image: FeaturedImage = { id, src, variantIds: reader.ids(own(raw, 'variant_ids')) };
  setIf(image, 'alt', reader.text(own(raw, 'alt')));
  return image;
}

function readVariant(
  reader: Reader,
  raw: unknown,
  style: PriceStyle,
  featured: FeaturedImage[],
): VariantRecord | null {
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
  setIf(variant, 'barcode', reader.text(own(raw, 'barcode')));
  setIf(variant, 'inventoryManagement', reader.text(own(raw, 'inventory_management')));
  setIf(variant, 'price', reader.minorUnits(own(raw, 'price'), style));
  setIf(variant, 'compareAtPrice', reader.minorUnits(own(raw, 'compare_at_price'), style));
  setIf(variant, 'available', reader.bool(own(raw, 'available')));
  // `.js` names the variant's weight `weight`, in grams.
  setIf(variant, 'grams', reader.grams(own(raw, 'weight')));
  setIf(variant, 'requiresShipping', reader.bool(own(raw, 'requires_shipping')));
  setIf(variant, 'taxable', reader.bool(own(raw, 'taxable')));
  const image = readFeatured(reader, own(raw, 'featured_image'));
  if (image !== null) {
    variant.imageId = image.id;
    setIf(variant, 'imageAlt', image.alt);
    featured.push(image);
  }
  return variant;
}

function readOption(reader: Reader, raw: unknown, position: number): OptionRecord | null {
  // Older answers list option names only; the values then come from the variants.
  if (typeof raw === 'string') return { name: raw, position, values: [] };
  if (!isRecord(raw)) return null;
  const name = reader.text(own(raw, 'name'));
  if (name === undefined) return null;
  const option: OptionRecord = { name, values: reader.strings(own(raw, 'values')) };
  setIf(option, 'position', reader.count(own(raw, 'position')));
  return option;
}

/**
 * Images: from `media` (images only — videos and 3D models aren't product images), which carries
 * alt text and sizes; from the plain `images` addresses when there is no `media`. An image's id and
 * variants come from the variants' `featured_image`, the only place `.js` gives the image's own id.
 */
function readImages(
  reader: Reader,
  raw: Record<string, unknown>,
  featured: FeaturedImage[],
): ImageRecord[] {
  const byAddress = new Map<string, FeaturedImage>();
  for (const image of featured) {
    const known = byAddress.get(sameImage(image.src));
    if (known === undefined) byAddress.set(sameImage(image.src), { ...image });
    else known.variantIds = [...new Set([...known.variantIds, ...image.variantIds])];
  }
  const withIds = (image: ImageRecord): ImageRecord => {
    const match = byAddress.get(sameImage(image.src));
    if (match !== undefined) {
      image.id = match.id;
      image.variantIds = match.variantIds;
    }
    return image;
  };

  if (Array.isArray(own(raw, 'media'))) {
    return list(raw, 'media').flatMap((media) => {
      if (!isRecord(media) || own(media, 'media_type') !== 'image') return [];
      const src = reader.text(own(media, 'src'));
      if (src === undefined || src === '') return [];
      const image: ImageRecord = { src, variantIds: [] };
      setIf(image, 'width', reader.count(own(media, 'width')));
      setIf(image, 'height', reader.count(own(media, 'height')));
      setIf(image, 'alt', reader.text(own(media, 'alt')));
      setIf(image, 'position', reader.count(own(media, 'position')));
      return [withIds(image)];
    });
  }
  return reader
    .strings(own(raw, 'images'))
    .filter((src) => src !== '')
    .map((src, index) => withIds({ src, position: index + 1, variantIds: [] }));
}

/**
 * One product, converted. `value` must have passed `isProductJs`. `style`: how the job's
 * `products.json` writes this currency's prices; two decimals when it has none to learn from.
 */
export function readProductJs(value: unknown, style: PriceStyle): ProductJs {
  const reader = new Reader();
  if (!isRecord(value)) return { product: null, warnings: reader.warnings };
  const id = reader.id(own(value, 'id'));
  const handle = reader.text(own(value, 'handle'));
  if (id === undefined || handle === undefined || handle === '') {
    reader.warn('product-without-id');
    return { product: null, warnings: reader.warnings };
  }
  const rawVariants = list(value, 'variants');
  const featured: FeaturedImage[] = [];
  const variants = rawVariants.flatMap(
    (variant) => readVariant(reader, variant, style, featured) ?? [],
  );
  const record: ProductRecord = {
    id,
    handle,
    tags: reader.tags(own(value, 'tags')),
    options: list(value, 'options').flatMap(
      (option, index) => readOption(reader, option, index + 1) ?? [],
    ),
    variants,
    images: readImages(reader, value, featured),
  };
  setIf(record, 'title', reader.text(own(value, 'title')));
  setIf(record, 'bodyHtml', reader.text(own(value, 'description')));
  setIf(record, 'vendor', reader.text(own(value, 'vendor')));
  setIf(record, 'productType', reader.text(own(value, 'type')));
  setIf(record, 'createdAt', reader.text(own(value, 'created_at')));
  setIf(record, 'publishedAt', reader.text(own(value, 'published_at')));
  // Option values from the variants, where an older answer gave the option names only.
  record.options.forEach((option, index) => {
    if (option.values.length > 0) return;
    option.values = [...new Set(variants.flatMap((variant) => variant.options[index] ?? []))];
  });
  // `.js` has the same 250-variant cut as `products.json` (shopify.dev Ajax docs; SRS F5-FB).
  return {
    product: { record, variantsMayBeCut: rawVariants.length === VARIANTS_CUT_AT },
    warnings: reader.warnings,
  };
}

/**
 * How the job's `products.json` writes prices (§6.2): with no decimal part in a zero-decimal
 * currency (`"1500"` in JPY), two decimals otherwise. Null before any price is known.
 */
export function priceStyleOf(prices: Iterable<string>): PriceStyle | null {
  for (const price of prices) return price.includes('.') ? 'two-decimals' : 'whole';
  return null;
}
