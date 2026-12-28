// What kind of image a file really is (SRS F9 "File type", F11 "Only images are saved"; docs/
// DESIGN.md §9.1 step 4; D51). The first bytes decide, never the address: Shopify's CDN may send
// WebP or JPEG for a `.png` address, and an error page can sit behind a `.jpg` one.

export type ImageType =
  'jpeg' | 'png' | 'gif' | 'webp' | 'avif' | 'svg' | 'bmp' | 'ico' | 'tiff' | 'heic';

/** The extension each type is saved with. */
export const EXTENSIONS: Readonly<Record<ImageType, string>> = {
  jpeg: '.jpg',
  png: '.png',
  gif: '.gif',
  webp: '.webp',
  avif: '.avif',
  svg: '.svg',
  bmp: '.bmp',
  ico: '.ico',
  tiff: '.tif',
  heic: '.heic',
};

/** What an address may end in, without the dot, and the type that promises. */
export const IMAGE_ENDINGS: ReadonlyMap<string, ImageType> = new Map([
  ['jpg', 'jpeg'],
  ['jpeg', 'jpeg'],
  ['jfif', 'jpeg'],
  ['pjpeg', 'jpeg'],
  ['png', 'png'],
  ['gif', 'gif'],
  ['webp', 'webp'],
  ['avif', 'avif'],
  ['svg', 'svg'],
  ['bmp', 'bmp'],
  ['ico', 'ico'],
  ['tif', 'tiff'],
  ['tiff', 'tiff'],
  ['heic', 'heic'],
  ['heif', 'heic'],
]);

/** What people call each type. */
export const TYPE_NAMES: Readonly<Record<ImageType, string>> = {
  jpeg: 'JPG',
  png: 'PNG',
  gif: 'GIF',
  webp: 'WebP',
  avif: 'AVIF',
  svg: 'SVG',
  bmp: 'BMP',
  ico: 'ICO',
  tiff: 'TIFF',
  heic: 'HEIC',
};

/** What each type is called when it is read or written. */
export const MIME_TYPES: Readonly<Record<ImageType, string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  tiff: 'image/tiff',
  heic: 'image/heic',
};

const startsWith = (bytes: Uint8Array, at: number, wanted: readonly number[]): boolean =>
  bytes.length >= at + wanted.length && wanted.every((byte, i) => bytes[at + i] === byte);

const ascii = (bytes: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + length));

const HEIC_BRANDS: ReadonlySet<string> = new Set([
  'heic',
  'heix',
  'heim',
  'heis',
  'hevc',
  'hevx',
  'hevm',
  'hevs',
]);
/** HEIF's own brands, which AVIF and HEIC files may both start with. */
const HEIF_BRANDS: ReadonlySet<string> = new Set(['mif1', 'msf1']);

/** AVIF and HEIC share a container: its `ftyp` box names what is inside. */
function heifType(bytes: Uint8Array): 'avif' | 'heic' | null {
  if (ascii(bytes, 4, 4) !== 'ftyp') return null;
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  const brands = [ascii(bytes, 8, 4)];
  for (let at = 16; at + 4 <= Math.min(size, bytes.length, 256); at += 4) {
    brands.push(ascii(bytes, at, 4));
  }
  if (brands.some((brand) => brand === 'avif' || brand === 'avis')) return 'avif';
  if (brands.some((brand) => HEIC_BRANDS.has(brand) || HEIF_BRANDS.has(brand))) return 'heic';
  return null;
}

/** Sizes of the header after a BMP's own 14 bytes: two letters alone would match plain text. */
const BMP_HEADERS: ReadonlySet<number> = new Set([12, 40, 52, 56, 64, 108, 124]);

/** The type the first bytes show; null for anything that isn't one of F11's raster formats. */
export function typeFromBytes(bytes: Uint8Array): Exclude<ImageType, 'svg'> | null {
  if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return 'gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  if (startsWith(bytes, 0, [0x49, 0x49, 0x2a, 0]) || startsWith(bytes, 0, [0x4d, 0x4d, 0, 0x2a])) {
    return 'tiff';
  }
  if (startsWith(bytes, 0, [0, 0, 1, 0]) && bytes.length > 5 && (bytes[4] ?? 0) > 0) return 'ico';
  if (bytes.length >= 18 && ascii(bytes, 0, 2) === 'BM' && startsWith(bytes, 6, [0, 0, 0, 0])) {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (BMP_HEADERS.has(header.getUint32(14, true))) return 'bmp';
  }
  return bytes.length >= 12 ? heifType(bytes) : null;
}

const typeOnly = (contentType: string): string =>
  (contentType.split(';')[0] ?? '').trim().toLowerCase();

/**
 * What the server may call an image: an image type, or a generic binary one, which storage
 * services often send. Never a page, JSON or text. A server that names no type leaves it to the
 * bytes.
 */
const mayBeImage = (declared: string): boolean =>
  declared === '' ||
  declared.startsWith('image/') ||
  declared === 'application/octet-stream' ||
  declared === 'binary/octet-stream';

/**
 * The type of a file as received; null when it isn't an image. SVG has no fixed first bytes, so it
 * is one only when the server says so, and still has to read as SVG (R180).
 */
export function imageTypeOf(bytes: Uint8Array, contentType: string): ImageType | null {
  const declared = typeOnly(contentType);
  if (!mayBeImage(declared)) return null;
  return typeFromBytes(bytes) ?? (declared === 'image/svg+xml' ? 'svg' : null);
}
