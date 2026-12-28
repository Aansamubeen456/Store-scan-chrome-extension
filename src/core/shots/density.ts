// A picture's scale, written into its file (SRS F12 "Scale … is recorded with the file"): the pixels
// per inch both PNG and JPEG have a place for. A program that reads it shows the page at its real
// size, however sharp the display was. Nothing else about the page goes into the file.

/** CSS's own inch. */
const PAGE_PIXELS_PER_INCH = 96;
const INCHES_PER_METRE = 100 / 2.54;

let table: Uint32Array | null = null;

/** The check sum of a PNG chunk (its specification, annex D). */
function crc32(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let sum = 0xffffffff;
  for (const byte of bytes) sum = (table[(sum ^ byte) & 0xff] ?? 0) ^ (sum >>> 8);
  return (sum ^ 0xffffffff) >>> 0;
}

/** The signature and the header chunk, which comes first in every PNG. */
const PNG_HEAD = 8 + 25;

function pngDensity(scale: number): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  const perMetre = Math.round(PAGE_PIXELS_PER_INCH * INCHES_PER_METRE * scale);
  view.setUint32(0, 9);
  chunk.set(new TextEncoder().encode('pHYs'), 4);
  view.setUint32(8, perMetre);
  view.setUint32(12, perMetre);
  // The unit: metres.
  chunk[16] = 1;
  view.setUint32(17, crc32(chunk.subarray(4, 17)));
  return chunk;
}

const starts = (bytes: Uint8Array, at: number, text: string): boolean =>
  [...text].every((letter, i) => bytes[at + i] === letter.charCodeAt(0));

/** The file in pieces, for a Blob: the picture itself isn't copied. As it was, if it isn't as expected. */
export function withDensity(
  bytes: Uint8Array<ArrayBuffer>,
  format: 'png' | 'jpeg',
  scale: number,
): Uint8Array<ArrayBuffer>[] {
  if (format === 'png') {
    if (!starts(bytes, 12, 'IHDR')) return [bytes];
    return [bytes.subarray(0, PNG_HEAD), pngDensity(scale), bytes.subarray(PNG_HEAD)];
  }
  // Chrome's JPEGs begin with a JFIF header, which has room for it.
  if (!starts(bytes, 6, 'JFIF\0')) return [bytes];
  const head = bytes.slice(0, 18);
  const view = new DataView(head.buffer);
  const perInch = Math.round(PAGE_PIXELS_PER_INCH * scale);
  head[13] = 1;
  view.setUint16(14, perInch);
  view.setUint16(16, perInch);
  return [head, bytes.subarray(18)];
}
