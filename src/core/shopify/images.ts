// Product image addresses as the panel shows them (SRS F7 thumbnails and gallery; docs/DESIGN.md
// §9.8). A store answer may write an image's address absolute, protocol-relative (`//cdn…`) or,
// rarely, relative: each is made absolute against the store. Shopify's image CDN serves a smaller
// copy when the address carries `width` — the form Shopify's own Liquid `image_url` filter writes —
// on `cdn.shopify.com` and on a store's own `/cdn/shop/` path. Any other address is used as it is.
// Which size option the matrix stores answer is still to be checked live (SRS F7, V278).

export const SHOPIFY_IMAGE_CDN = 'cdn.shopify.com';

/** The list's thumbnails: drawn 48 px square, asked for at twice that for sharp screens. */
export const THUMBNAIL_WIDTH = 96;

/** The detail view's gallery: drawn up to 240 px wide, asked for at twice that. */
export const GALLERY_WIDTH = 480;

/**
 * An image address from store data, absolute; null if it isn't `http:` or `https:` (a `data:`,
 * `javascript:` or broken address is never loaded). Shopify's CDN is always asked over HTTPS.
 */
export function imageAddress(src: string, origin: string): URL | null {
  let url: URL;
  try {
    url = new URL(src.trim(), origin);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === SHOPIFY_IMAGE_CDN) url.protocol = 'https:';
  url.hash = '';
  return url;
}

/** Whether Shopify's image CDN serves the address: its own host, or a store's `/cdn/shop/` path. */
export function isShopifyImage(url: URL): boolean {
  return url.hostname === SHOPIFY_IMAGE_CDN || url.pathname.startsWith('/cdn/shop/');
}

/**
 * The address at `width` pixels where Shopify's CDN can resize it, otherwise the address itself;
 * null if it can't be loaded at all. A size the address already asks for is replaced.
 */
export function sizedImageUrl(src: string, origin: string, width: number): string | null {
  const url = imageAddress(src, origin);
  if (url === null) return null;
  if (isShopifyImage(url)) {
    url.searchParams.delete('height');
    url.searchParams.delete('crop');
    url.searchParams.set('width', String(width));
  }
  return url.href;
}

/**
 * How the panel may show an image (§9.8, V280):
 * - `img`: Shopify's image CDN, as an `<img crossorigin>` — no cookies; the extension never has
 *   access to the CDN;
 * - `read`: the store's own address, read by the panel itself with `credentials: "omit"` and shown
 *   from the bytes. Never an `<img>`: while the panel has access to the store, Chrome sends the
 *   store's cookies even with `crossorigin="anonymous"` (measured 2026-12-21);
 * - `none`: any other host — Shopify keeps product pictures on its own CDN — a placeholder.
 */
export function imageWay(url: URL, origin: string): 'img' | 'read' | 'none' {
  if (url.hostname === SHOPIFY_IMAGE_CDN && url.protocol === 'https:') return 'img';
  return url.origin === origin ? 'read' : 'none';
}

/** The address as the store wrote it, made absolute: what a failed small size falls back to. */
export function originalImageUrl(src: string, origin: string): string | null {
  return imageAddress(src, origin)?.href ?? null;
}
