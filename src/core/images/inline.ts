// Images a page holds itself, as `data:` addresses (SRS F10 "Edge cases"): turned into bytes here,
// without a request.
import { INLINE_IMAGE_MAX_BYTES } from '../../shared/limits';

export interface InlineImage {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
}

/** Null for one that isn't well formed, or is over the limit. */
export function readDataUrl(address: string): InlineImage | null {
  const comma = address.indexOf(',');
  if (!address.startsWith('data:') || comma < 0) return null;
  const head = address.slice(5, comma);
  const contentType = head.replace(/;\s*base64\s*$/i, '');
  const text = address.slice(comma + 1);
  try {
    let bytes: Uint8Array<ArrayBuffer>;
    if (contentType === head) bytes = new TextEncoder().encode(decodeURIComponent(text));
    else {
      const binary = atob(text.includes('%') ? decodeURIComponent(text) : text);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    }
    return bytes.byteLength > INLINE_IMAGE_MAX_BYTES ? null : { bytes, contentType };
  } catch {
    return null;
  }
}
