// An image's width and height from its file's header, before anything is decoded (docs/DESIGN.md
// §9.5; D50): a small file can hold an image that would fill the panel's memory. Only the types
// Chrome can decode; the numbers are as stored, before a photo's rotation, which swaps the sides.
import type { ImageType } from './type';

export interface ImageSize {
  width: number;
  height: number;
}

const ascii = (view: DataView, at: number, length: number): string =>
  Array.from({ length }, (_, i) => String.fromCharCode(view.getUint8(at + i))).join('');

const uint24 = (view: DataView, at: number): number =>
  view.getUint16(at, true) + view.getUint8(at + 2) * 0x10000;

/** The frame header (SOF), behind any number of other segments; four of its kind are others. */
function jpeg(view: DataView): ImageSize | null {
  let at = 2;
  while (at + 9 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    // Fill bytes, and markers that stand alone.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    at += 2 + Math.max(2, view.getUint16(at + 2));
  }
  return null;
}

function webp(view: DataView): ImageSize | null {
  switch (ascii(view, 12, 4)) {
    case 'VP8 ':
      return {
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    case 'VP8L': {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 'VP8X':
      return { width: uint24(view, 24) + 1, height: uint24(view, 27) + 1 };
    default:
      return null;
  }
}

/** Boxes to look inside for `ispe`, which holds a size, and the bytes before their first box. */
const AVIF_PARENTS: Readonly<Record<string, number>> = { meta: 4, iprp: 0, ipco: 0 };

/** The largest size named: an image made of tiles names theirs too. */
function avif(view: DataView, from = 0, to = view.byteLength): ImageSize | null {
  let largest: ImageSize | null = null;
  for (let at = from; at + 8 <= to;) {
    const size = view.getUint32(at);
    // 0: up to the end; 1: a 64-bit size, which only the image data itself needs.
    const end = size === 0 ? to : at + size;
    if (size !== 0 && size < 8) return largest;
    const name = ascii(view, at + 4, 4);
    const skip = AVIF_PARENTS[name];
    let found: ImageSize | null = null;
    if (name === 'ispe' && at + 20 <= to) {
      found = { width: view.getUint32(at + 12), height: view.getUint32(at + 16) };
    } else if (skip !== undefined) {
      found = avif(view, at + 8 + skip, Math.min(end, to));
    }
    if (
      found !== null &&
      found.width * found.height > (largest?.width ?? 0) * (largest?.height ?? 0)
    )
      largest = found;
    at = end;
  }
  return largest;
}

function bmp(view: DataView): ImageSize {
  return view.getUint32(14, true) === 12
    ? { width: view.getUint16(18, true), height: view.getUint16(20, true) }
    : // A height below zero: its rows are stored from the top.
      { width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) };
}

/** An icon holds several sizes; 0 stands for 256. */
function ico(view: DataView): ImageSize {
  let side = 0;
  for (let i = 0; i < view.getUint16(4, true); i += 1) {
    const at = 6 + i * 16;
    side = Math.max(side, view.getUint8(at) || 256, view.getUint8(at + 1) || 256);
  }
  return { width: side, height: side };
}

function read(view: DataView, type: ImageType): ImageSize | null {
  switch (type) {
    case 'jpeg':
      return jpeg(view);
    case 'png':
      return { width: view.getUint32(16), height: view.getUint32(20) };
    case 'gif':
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    case 'webp':
      return webp(view);
    case 'avif':
      return avif(view);
    case 'bmp':
      return bmp(view);
    case 'ico':
      return ico(view);
    case 'svg':
    case 'tiff':
    case 'heic':
      return null;
  }
}

/** Null when the header doesn't say, is cut off, or belongs to a type Chrome can't decode. */
export function imageSize(bytes: Uint8Array, type: ImageType): ImageSize | null {
  try {
    const size = read(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), type);
    return size !== null && size.width > 0 && size.height > 0 ? size : null;
  } catch (error) {
    // The file ends inside its own header, or its boxes nest without end.
    if (error instanceof RangeError) return null;
    throw error;
  }
}
