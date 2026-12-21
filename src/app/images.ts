// Pictures the panel reads itself (SRS F7; docs/DESIGN.md §9.8 step 2, §11.3). The panel shows a
// store's images with `crossorigin="anonymous"`, which sends no cookies but needs the host's CORS
// headers. Shopify's image CDN sends them (spike 15); a store's own `/cdn/shop/` address may not.
// Then, while the click's access to the store lasts, the panel asks for the image itself — no
// cookies, no referrer, through the store's limiter (§5.4) — and shows the bytes it got.
import type { Outcome } from '../core/net/limiter';
import { storeRequest, type StoreRequestOptions } from './net';

export interface ImageData {
  bytes: Uint8Array;
  contentType: string;
}

/**
 * One image from the store's own address, or null when it can't be had: access ended, not an
 * image, too large, or a failure after the limiter's retries. Never throws.
 */
export async function fetchStoreImage(
  url: string,
  options: {
    signal?: AbortSignal;
    accessEnded?: () => boolean;
    maxBytes?: number;
    /** Tests pass their own; the panel's is `storeRequest`. */
    request?: (url: string, options: StoreRequestOptions) => Promise<Outcome>;
  } = {},
): Promise<ImageData | null> {
  if (options.accessEnded?.() === true) return null;
  const ask = options.request ?? storeRequest;
  const outcome = await ask(url, {
    expect: 'image',
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.accessEnded === undefined ? {} : { accessEnded: options.accessEnded }),
  });
  if (outcome.kind !== 'image') return null;
  if (options.maxBytes !== undefined && outcome.bytes.byteLength > options.maxBytes) return null;
  return { bytes: outcome.bytes, contentType: outcome.contentType };
}

/** The bytes as a `data:` address: the only way a sandboxed frame shows them (§11.3, V279). */
export function dataUrlOf(image: ImageData): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let at = 0; at < image.bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...image.bytes.subarray(at, at + CHUNK));
  }
  return `data:${image.contentType};base64,${btoa(binary)}`;
}
