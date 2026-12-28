// The images found on a page (SRS F10; docs/DESIGN.md §9.7). What the page's helper hands over is
// page data: every part of it is checked here before anything else sees it. Then the same picture
// found in several places, or asked for in several sizes, becomes one entry with the largest
// address; the others are kept beside it. Filters and the choice of what to save work on these.
import {
  INLINE_IMAGE_MAX_BYTES,
  SCAN_ADDRESS_MAX,
  SCAN_IMAGES_MAX,
  SVG_MAX_CHARS,
} from '../../shared/limits';
import { isShopifyImage } from '../shopify/images';
import { IMAGE_ENDINGS, MIME_TYPES, type ImageType } from './type';

export const FOUND_SOURCES = [
  'img',
  'lazy',
  'background',
  'poster',
  'svg',
  'sprite',
  'link',
  'icon',
  'meta',
] as const;
export type FoundSource = (typeof FOUND_SOURCES)[number];

export interface FoundImage {
  /** The same for the same picture, also after another scan: the choice is kept by it. */
  key: string;
  /** Web address, `data:` or `blob:`; empty for a drawing written into the page. */
  url: string;
  /** Other sizes of it, and other ways its address is written. */
  others: string[];
  /** A drawing's text, as the page has it: never shown or saved before it is cleaned. */
  svg?: string;
  width?: number;
  height?: number;
  /** The address the page itself loaded: a preview asks for no other (B8). */
  loaded?: string;
  format: ImageType | 'unknown';
  /** Where it was found; the first is where it was found first. */
  sources: FoundSource[];
  /** Nowhere to be seen on the page. */
  hidden: boolean;
  alt: string;
  /** The site it is on; null for one the page holds itself. */
  host: string | null;
  /** The page holds it, and it is too large to hand over. */
  tooLarge?: true;
}

const OTHERS_MAX = 20;
const ALT_MAX = 500;
const SIDE_MAX = 1_000_000;
/** `data:` addresses are in base64, four letters for three bytes. */
const DATA_CHARS_MAX = Math.ceil((INLINE_IMAGE_MAX_BYTES * 4) / 3) + 1_000;

/** Eight letters that differ when the text does; long texts by their length, start and end. */
function mark(text: string): string {
  const read = text.length > 200_000 ? text.slice(0, 100_000) + text.slice(-100_000) : text;
  let hash = 0x811c9dc5;
  for (let i = 0; i < read.length; i += 1) {
    hash = Math.imul(hash ^ read.charCodeAt(i), 0x01000193) >>> 0;
  }
  return `${text.length}-${hash.toString(16).padStart(8, '0')}`;
}

/** Shopify's CDN sends one file in any size: `width=`, and in older addresses `_600x.jpg`. */
const SIZE_PARAMS = ['width', 'height', 'crop', 'pad_color'];
const SIZE_IN_NAME =
  /_(?:pico|icon|thumb|small|compact|medium|large|grande|original|master|\d+x\d*|x\d+)(?:_crop_(?:top|center|bottom|left|right))?(?:@\d+x)?(?=\.(?:progressive\.|pjpg\.)?[a-z]+$)/i;

/** What two addresses of the same picture have in common (F10 "One entry per image"). */
export function pictureKey(address: string): string {
  const url = URL.parse(address);
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    return address.startsWith('data:') ? `data:${mark(address)}` : address;
  }
  // One icon of a file that holds many is named behind the #.
  const icon = /\.svg$/i.test(url.pathname) ? url.hash : '';
  if (isShopifyImage(url)) {
    for (const name of SIZE_PARAMS) url.searchParams.delete(name);
    url.pathname = url.pathname.replace(SIZE_IN_NAME, '');
  }
  return `${url.host}${url.pathname}${url.search}${icon}`;
}

const TYPES = new Map<string, ImageType>([
  ...(Object.entries(MIME_TYPES) as [ImageType, string][]).map(
    ([type, mime]) => [mime, type] as const,
  ),
  ['image/jpg', 'jpeg'],
  ['image/vnd.microsoft.icon', 'ico'],
]);

/** What the address says the image is. The file itself decides once it is here (D51). */
export function formatOf(address: string): ImageType | 'unknown' {
  if (address.startsWith('data:')) {
    const mime = /^data:([^;,]*)/.exec(address)?.[1]?.toLowerCase() ?? '';
    return TYPES.get(mime) ?? 'unknown';
  }
  const ending = /\.([a-z]+)$/i.exec(URL.parse(address)?.pathname ?? '')?.[1]?.toLowerCase();
  return (ending === undefined ? undefined : IMAGE_ENDINGS.get(ending)) ?? 'unknown';
}

/** An address as page data may have it: a web one, or one of the page's own. */
function readAddress(value: unknown, origin: string): string | null {
  if (typeof value !== 'string') return null;
  if (value.startsWith('data:')) {
    return /^data:image\//i.test(value) && value.length <= DATA_CHARS_MAX ? value : null;
  }
  if (value.length > SCAN_ADDRESS_MAX) return null;
  const url = URL.parse(value);
  if (url === null || url.username !== '' || url.password !== '') return null;
  if (url.protocol === 'blob:') return url.origin === origin ? value : null;
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
}

const side = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= SIDE_MAX
    ? value
    : undefined;

interface Address {
  url: string;
  width?: number;
  height?: number;
}

function readAddresses(value: unknown, origin: string): Address[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).flatMap((one: unknown): Address[] => {
    if (typeof one !== 'object' || one === null) return [];
    const { url: address, width: w, height: h } = one as Record<string, unknown>;
    const url = readAddress(address, origin);
    if (url === null) return [];
    const width = side(w);
    const height = side(h);
    return [
      {
        url,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      },
    ];
  });
}

/** One image as the helper sent it, checked; null when nothing usable is left. */
function readFound(value: unknown, origin: string): FoundImage | null {
  if (typeof value !== 'object' || value === null) return null;
  const fields = value as Record<string, unknown>;
  const { source, addresses, loaded, hidden, alt, svg, tooLarge } = fields;
  const from = FOUND_SOURCES.find((one) => one === source);
  if (from === undefined) return null;
  const about = {
    sources: [from],
    hidden: hidden === true,
    alt: typeof alt === 'string' ? alt.slice(0, ALT_MAX) : '',
  };
  const large = tooLarge === true ? { tooLarge: true as const } : {};
  if (typeof svg === 'string' && svg.length <= SVG_MAX_CHARS) {
    const key = `svg:${mark(svg)}`;
    const width = side(fields['width']);
    const height = side(fields['height']);
    return {
      ...about,
      key,
      url: '',
      others: [],
      svg,
      ...(width === undefined || height === undefined ? {} : { width, height }),
      format: 'svg',
      host: null,
    };
  }
  const [first, ...rest] = readAddresses(addresses, origin);
  if (first === undefined) {
    // A drawing too large for the panel: listed, so that the user knows it is there.
    if (tooLarge !== true || (from !== 'svg' && from !== 'sprite')) return null;
    return {
      ...about,
      ...large,
      key: 'svg:too-large',
      url: '',
      others: [],
      format: 'svg',
      host: null,
    };
  }
  const shown = readAddress(loaded, origin);
  const { url } = first;
  const web = url.startsWith('http');
  return {
    ...about,
    ...large,
    key: pictureKey(url),
    url,
    others: rest.map((other) => other.url),
    ...(first.width === undefined ? {} : { width: first.width }),
    ...(first.height === undefined ? {} : { height: first.height }),
    ...(shown === null ? {} : { loaded: shown }),
    format: formatOf(url),
    host: web ? new URL(url).host : null,
  };
}

const wider = (a: FoundImage, b: FoundImage): boolean =>
  (b.width ?? 0) > (a.width ?? 0) ||
  // The same picture over http and https: the safe one.
  (b.width === a.width && a.url.startsWith('http:') && b.url.startsWith('https:'));

/** Two finds of one picture, as one. */
function merged(a: FoundImage, b: FoundImage): FoundImage {
  const [best, other] = wider(a, b) ? [b, a] : [a, b];
  const others = new Set([...best.others, other.url, ...other.others]);
  others.delete(best.url);
  const loaded = a.loaded ?? b.loaded;
  return {
    ...best,
    others: [...others].slice(0, OTHERS_MAX),
    ...(loaded === undefined ? {} : { loaded }),
    sources: [...new Set([...a.sources, ...b.sources])],
    hidden: a.hidden && b.hidden,
    alt: a.alt === '' ? b.alt : a.alt,
  };
}

/** Gathers a scan's batches into one list, in the page's order. */
export class FoundImages {
  private readonly byKey = new Map<string, FoundImage>();

  /** `origin`: the page's. */
  constructor(private readonly origin: string) {}

  add(batch: unknown): void {
    if (!Array.isArray(batch)) return;
    for (const value of batch) {
      const found = readFound(value, this.origin);
      if (found === null) continue;
      const known = this.byKey.get(found.key);
      if (known === undefined && this.byKey.size >= SCAN_IMAGES_MAX) return;
      this.byKey.set(found.key, known === undefined ? found : merged(known, found));
    }
  }

  list(): FoundImage[] {
    return [...this.byKey.values()];
  }
}

export interface ScanCoverage {
  elements: number;
  total: number;
  ended: 'done' | 'time' | 'images';
  frames: number;
  canvases: number;
  closed: number;
}

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;

export function readCoverage(value: unknown): ScanCoverage {
  const { elements, total, ended, frames, canvases, closed } = (
    typeof value === 'object' && value !== null ? value : {}
  ) as Record<string, unknown>;
  return {
    elements: count(elements),
    total: count(total),
    ended: ended === 'done' || ended === 'images' ? ended : 'time',
    frames: count(frames),
    canvases: count(canvases),
    closed: count(closed),
  };
}

export const READ_BY = ['page', 'element', 'area', 'selector'] as const;

/** Which part of the page the images are from (F10 "Modes"). */
export interface FoundWithin {
  by: (typeof READ_BY)[number];
  /** The element pointed at, as the page names it. */
  name?: string;
  /** How many parts of the page the selector matched. */
  matched?: number;
}

export function readWithin(value: unknown): FoundWithin {
  const { by, name, matched } = (
    typeof value === 'object' && value !== null ? value : {}
  ) as Record<string, unknown>;
  const known = READ_BY.find((one) => one === by) ?? 'page';
  return {
    by: known,
    ...(known === 'element' && typeof name === 'string' ? { name: name.slice(0, 100) } : {}),
    ...(known === 'selector' ? { matched: count(matched) } : {}),
  };
}

const SCROLL_ENDS = ['bottom', 'time', 'screens', 'input', 'stopped', 'nothing'] as const;

/** How far the page was scrolled before it was read, and what ended that. */
export interface FoundScroll {
  ended: (typeof SCROLL_ENDS)[number];
  screens: number;
}

export function readScroll({ ended, screens }: Record<string, unknown>): FoundScroll {
  return {
    ended: SCROLL_ENDS.find((one) => one === ended) ?? 'stopped',
    screens: count(screens),
  };
}

export interface FoundFilters {
  format: ImageType | 'unknown' | null;
  source: FoundSource | null;
  /** `''`: those the page holds itself. */
  host: string | null;
  seen: 'any' | 'visible' | 'hidden';
  minWidth: number;
  minHeight: number;
}

export const NO_FOUND_FILTERS: FoundFilters = {
  format: null,
  source: null,
  host: null,
  seen: 'any',
  minWidth: 0,
  minHeight: 0,
};

export const foundFiltersOn = (filters: FoundFilters): number =>
  (Object.keys(NO_FOUND_FILTERS) as (keyof FoundFilters)[]).filter(
    (name) => filters[name] !== NO_FOUND_FILTERS[name],
  ).length;

export interface FilteredFound {
  images: FoundImage[];
  /** A size was asked for, and theirs isn't known: never left out in silence (F10). */
  unsized: FoundImage[];
}

export function filterFound(
  images: readonly FoundImage[],
  { format, source, host, seen, minWidth, minHeight }: FoundFilters,
): FilteredFound {
  const result: FilteredFound = { images: [], unsized: [] };
  for (const image of images) {
    if (format !== null && image.format !== format) continue;
    if (source !== null && !image.sources.includes(source)) continue;
    if (host !== null && (image.host ?? '') !== host) continue;
    if (seen !== 'any' && image.hidden !== (seen === 'hidden')) continue;
    const { width, height } = image;
    if ((minWidth > 0 && width === undefined) || (minHeight > 0 && height === undefined)) {
      // Known to be too small on one side: that is enough.
      const small =
        (width !== undefined && width < minWidth) || (height !== undefined && height < minHeight);
      if (!small) result.unsized.push(image);
      continue;
    }
    if ((width ?? 0) < minWidth || (height ?? 0) < minHeight) continue;
    result.images.push(image);
  }
  return result;
}

export interface FoundFacets {
  formats: [ImageType | 'unknown', number][];
  sources: [FoundSource, number][];
  hosts: [string, number][];
}

/** What there is to filter by, each with how many images have it, the most first. */
export function facetsOfFound(images: readonly FoundImage[]): FoundFacets {
  const formats = new Map<ImageType | 'unknown', number>();
  const sources = new Map<FoundSource, number>();
  const hosts = new Map<string, number>();
  const add = <T>(to: Map<T, number>, value: T): void =>
    void to.set(value, (to.get(value) ?? 0) + 1);
  for (const image of images) {
    add(formats, image.format);
    for (const source of image.sources) add(sources, source);
    add(hosts, image.host ?? '');
  }
  const byCount = <T>(from: Map<T, number>): [T, number][] =>
    [...from].toSorted(([, a], [, b]) => b - a);
  return { formats: byCount(formats), sources: byCount(sources), hosts: byCount(hosts) };
}
