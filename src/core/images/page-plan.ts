// Planning a job of a page's images (SRS F10, F11; docs/DESIGN.md §9.2, §9.7): one item for each
// image chosen, its name given already. An image the page holds itself comes along as a file; those
// that live only as long as the page (`blob:`) go first, while it is still open.
import { DRAWING_WIDTH } from '../../shared/limits';
import { imageWay } from '../shopify/images';
import type { FoundImage } from './found';
import { readDataUrl } from './inline';
import type { ImageItem, ImagePage } from './job';
import { ImageNames, originalName, type NamingRules } from './naming';
import { noSum, type ImageCount, type PagePlace } from './plan';
import { MIME_TYPES } from './type';
import type { Rewrite } from './url-rules';

/** What the dialog says before anything is asked for. */
export interface PageCount extends Pick<ImageCount, 'own' | 'others' | 'sites'> {
  /** Images that exist only in the page, which has to stay open for them. */
  blobs: number;
  /** Drawings without a size of their own. */
  drawings: number;
  /** Images of the page's own site that a URL rule leads to another site for. */
  moved: number;
}

/** By an image's own address: the one a URL rule makes of it (F10). */
export type Rewrites = ReadonlyMap<string, Rewrite>;
const NO_REWRITES: Rewrites = new Map();

/** What URL rules may change: an icon named inside a file is found by that file's address. */
export const isRewritable = ({ url, sources }: Pick<FoundImage, 'url' | 'sources'>): boolean =>
  url.startsWith('http') && !sources.includes('sprite');

/** The site an image is on, if access to it has to be asked for: not the page's, nor Shopify's CDN. */
export function otherSiteOf({ url }: Pick<FoundImage, 'url'>, origin: string): string | null {
  if (!url.startsWith('http')) return null;
  const address = new URL(url);
  return imageWay(address, origin) === 'none' ? address.origin : null;
}

export function countPageImages(
  images: readonly FoundImage[],
  origin: string,
  rewrites: Rewrites = NO_REWRITES,
): PageCount {
  const count: PageCount = {
    own: noSum(),
    others: noSum(),
    sites: [],
    blobs: 0,
    drawings: 0,
    moved: 0,
  };
  for (const image of images) {
    const site = otherSiteOf(image, origin);
    const sum = site === null ? count.own : count.others;
    const rewrite = isRewritable(image) ? rewrites.get(image.url) : undefined;
    // Asked for before the job, like the images' own sites (F10 "Hosts of rewritten URLs").
    const next = rewrite === undefined ? null : otherSiteOf(rewrite, origin);
    if (next !== null && site === null) count.moved += 1;
    for (const one of [site, next]) {
      if (one !== null && !count.sites.includes(one)) count.sites.push(one);
    }
    sum.images += 1;
    const { width, height, svg, url, format } = image;
    if (width !== undefined && height !== undefined) sum.pixels += width * height;
    // A drawing is drawn at this width when it has none.
    else if (svg !== undefined) sum.pixels += DRAWING_WIDTH ** 2;
    else sum.unsized += 1;
    if (url.startsWith('blob:')) count.blobs += 1;
    if (format === 'svg') count.drawings += 1;
  }
  return count;
}

/** Ready to be a job's items, but for their numbers. */
export type PageItem = Omit<ImageItem, 'seq'>;

/** An image the page holds, as a file; null when it is damaged. */
function heldOf({ url, svg }: FoundImage): Blob | null {
  if (svg !== undefined) return new Blob([svg], { type: MIME_TYPES.svg });
  const data = readDataUrl(url);
  return data === null ? null : new Blob([data.bytes], { type: data.contentType });
}

/** Its name on its own site or, for one without an address, nothing. */
const ownName = ({ url }: FoundImage): string => {
  if (!url.startsWith('http')) return '';
  const icon = /\.svg$/i.test(new URL(url).pathname) ? new URL(url).hash.slice(1) : '';
  // An icon of a file that holds many is told apart by its own name.
  return icon === '' ? originalName(url) : `${originalName(url)}-${icon}`;
};

export function planPageImages(
  images: readonly FoundImage[],
  { url, title }: Pick<ImagePage, 'url' | 'title'>,
  rules: NamingRules,
  /** Whether images on other sites are saved too (F11). */
  otherSites: boolean,
  rewrites: Rewrites = NO_REWRITES,
): PageItem[] {
  const { origin, host } = new URL(url);
  const names = new ImageNames(rules);
  const items = images.map((image, at): PageItem => {
    const { sources, hidden, alt } = image;
    const place: PagePlace = {
      position: at + 1,
      alt,
      sources,
      hidden,
      path: names.forPage({
        site: host,
        page: title,
        alt,
        index: String(at + 1),
        original: ownName(image),
      }),
    };
    const item: PageItem = { url: image.url, places: [place], status: 'planned' };
    if (image.svg !== undefined || image.url.startsWith('data:')) {
      const held = image.tooLarge === true ? null : heldOf(image);
      const type = image.svg === undefined ? /^data:([^;,]*)/.exec(image.url)?.[1] : MIME_TYPES.svg;
      const address = `data:${type ?? ''}`;
      if (held !== null) return { ...item, url: address, held };
      const reason = image.tooLarge === true ? 'page-too-large' : 'not-an-image';
      return { ...item, url: address, status: 'skipped', reason, part: 1 };
    }
    if (!otherSites && otherSiteOf(image, origin) !== null) {
      return { ...item, status: 'skipped', reason: 'other-site', part: 1 };
    }
    const rewrite = isRewritable(image) ? rewrites.get(image.url) : undefined;
    if (rewrite === undefined) return item;
    // Without the other sites, the page's own address is what is left.
    return otherSites || otherSiteOf(rewrite, origin) === null
      ? { ...item, rewrite }
      : { ...item, rewrite: { ...rewrite, how: 'no-access' } };
  });
  const first = (item: PageItem): boolean => item.url.startsWith('blob:');
  return [...items.filter(first), ...items.filter((item) => !first(item))];
}

/** The id of the one drawing wanted from a file that holds many (`sprite.svg#cart`). */
export function iconIn({ url, places }: Pick<ImageItem, 'url' | 'places'>): string | null {
  const [place] = places;
  if (place === undefined || !('sources' in place) || !place.sources.includes('sprite'))
    return null;
  const id = URL.parse(url)?.hash.slice(1) ?? '';
  if (id === '') return null;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}
