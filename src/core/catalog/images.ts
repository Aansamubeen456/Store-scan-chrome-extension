// What a product's record says about one of its pictures (SRS F5, F8, F9): which variants show it,
// and its alt text, which `products.json` gives only on a variant that shows the picture.
import type { ImageRecord, ProductRecord, VariantRecord } from './record';

export const altOf = (product: ProductRecord, image: ImageRecord): string =>
  image.alt ??
  (image.id === undefined
    ? undefined
    : product.variants.find(
        (variant) => variant.imageId === image.id && variant.imageAlt !== undefined,
      )?.imageAlt) ??
  '';

/** The variants that show each of the product's pictures, in the variants' own order. */
export function variantsByImage(product: ProductRecord): Map<ImageRecord, VariantRecord[]> {
  const byId = new Map<string, VariantRecord[]>();
  for (const variant of product.variants) {
    if (variant.imageId === undefined) continue;
    byId.set(variant.imageId, [...(byId.get(variant.imageId) ?? []), variant]);
  }
  const result = new Map<ImageRecord, VariantRecord[]>();
  for (const image of product.images) {
    const shown = new Set(image.id === undefined ? [] : byId.get(image.id));
    if (image.variantIds.length > 0) {
      const ids = new Set(image.variantIds);
      for (const variant of product.variants) if (ids.has(variant.id)) shown.add(variant);
    }
    result.set(
      image,
      shown.size < 2 ? [...shown] : product.variants.filter((variant) => shown.has(variant)),
    );
  }
  return result;
}
