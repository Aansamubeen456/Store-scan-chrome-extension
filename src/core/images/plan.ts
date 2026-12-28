// Planning a job of product images (SRS F9; docs/DESIGN.md §9.1 step 1, §9.2): one item per
// address, however many products show it, so it is asked for once; each place it goes to has its
// path already. The dialog counts with the same rules, so it never promises another number.
import { IMAGE_WORKERS_MAX } from '../../shared/limits';
import { altOf, variantsByImage } from '../catalog/images';
import type { ProductRecord, VariantRecord } from '../catalog/record';
import { imageAddress, imageWay } from '../shopify/images';
import type { ConvertRules, WrittenType } from './convert';
import type { FoundSource } from './found';
import { ImageNames, originalName, type NamingRules } from './naming';

/** One use of an image: a row of the manifest, and a file of its own. */
interface Place {
  position: number;
  alt: string;
  /** Inside the ZIP, without its extension. */
  path: string;
}

/** One product's use of an image. */
export interface ProductPlace extends Place {
  productId: string;
  handle: string;
  title: string;
  /** The variants that show it, their options written out. */
  variants: string;
}

/** Where on a page an image was found (F10): once, however often the page shows it. */
export interface PagePlace extends Place {
  sources: FoundSource[];
  hidden: boolean;
}

export type ImagePlace = ProductPlace | PagePlace;

export const isPagePlace = (place: ImagePlace): place is PagePlace => 'sources' in place;

export type SkipReason =
  /** Not on the store's address or Shopify's image CDN, and the user left those out (F11). */
  | 'other-site'
  /** Not an `http:` or `https:` address. */
  | 'bad-address';

export interface PlannedImage {
  seq: number;
  url: string;
  places: ImagePlace[];
  skip?: SkipReason;
}

export interface PlanStep {
  created: PlannedImage[];
  /** Further places of images planned in an earlier step. */
  added: { seq: number; places: ImagePlace[] }[];
}

/** Shopify's only option value of a product without options. */
const NO_OPTIONS = 'Default Title';

const optionsOf = (variant: VariantRecord): string[] =>
  variant.options.filter((value) => value !== NO_OPTIONS);

/** The option values every one of the variants has: "Red" for a picture of all sizes of red. */
function sharedOptions(variants: readonly VariantRecord[]): string {
  const [first, ...rest] = variants;
  if (first === undefined) return '';
  return first.options
    .filter(
      (value, at) => value !== NO_OPTIONS && rest.every((variant) => variant.options[at] === value),
    )
    .join(' ');
}

/** Where an image is asked for; `site`: the origin of another site; null: it can't be opened. */
function whereIs(src: string, origin: string): { url: string; site?: string } | null {
  const url = imageAddress(src, origin);
  if (url === null) return null;
  return imageWay(url, origin) === 'none' ? { url: url.href, site: url.origin } : { url: url.href };
}

const numbered = (n: number, of: number): string =>
  String(n).padStart(Math.max(2, String(of).length), '0');

export class ImagePlanner {
  private readonly names: ImageNames;
  private readonly byUrl = new Map<string, number>();
  private nextSeq: number;
  private index = 0;

  constructor(
    private readonly origin: string,
    rules: NamingRules,
    firstSeq: number,
    /** Whether images on other sites are saved too (F11). */
    private readonly otherSites = false,
  ) {
    this.names = new ImageNames(rules);
    this.nextSeq = firstSeq;
  }

  private leftOut(site: string | undefined): SkipReason | undefined {
    return site === undefined || this.otherSites ? undefined : 'other-site';
  }

  add(products: readonly ProductRecord[]): PlanStep {
    const created = new Map<number, PlannedImage>();
    const added = new Map<number, ImagePlace[]>();
    for (const product of products) {
      if (product.images.length === 0) continue;
      const pathOf = this.names.forProduct(product.handle);
      const variants = variantsByImage(product);
      const last = Math.max(
        product.images.length,
        ...product.images.map((image) => image.position ?? 0),
      );
      for (const [at, image] of product.images.entries()) {
        this.index += 1;
        const where = whereIs(image.src, this.origin);
        const url = where?.url ?? image.src;
        const skip = where === null ? 'bad-address' : this.leftOut(where.site);
        const shownBy = variants.get(image) ?? [];
        const position = image.position ?? at + 1;
        const alt = altOf(product, image);
        const title = product.title ?? '';
        const place: ProductPlace = {
          productId: product.id,
          handle: product.handle,
          title,
          position,
          variants: shownBy
            .map((variant) => optionsOf(variant).join(' / '))
            .filter((text) => text !== '')
            .join('; '),
          alt,
          path: pathOf({
            handle: product.handle,
            title,
            position: numbered(position, last),
            variant: sharedOptions(shownBy),
            alt,
            index: String(this.index),
            original: originalName(url),
          }),
        };
        const known = this.byUrl.get(url);
        if (known === undefined) {
          const seq = this.nextSeq;
          this.nextSeq += 1;
          this.byUrl.set(url, seq);
          created.set(seq, { seq, url, places: [place], ...(skip === undefined ? {} : { skip }) });
          continue;
        }
        const here = created.get(known)?.places ?? added.get(known);
        if (here === undefined) added.set(known, [place]);
        else here.push(place);
      }
    }
    return {
      created: [...created.values()],
      added: [...added].map(([seq, places]) => ({ seq, places })),
    };
  }
}

/** A product's first path under these rules, for the dialog; null if it has no images. */
export function examplePath(
  product: ProductRecord,
  origin: string,
  rules: NamingRules,
): string | null {
  const [first] = new ImagePlanner(origin, rules, 1).add([product]).created;
  return first?.places[0]?.path ?? null;
}

export interface ImageSum {
  /** Different addresses to ask for. */
  images: number;
  /** Uses of an image that another product, or the same one, already has. */
  repeats: number;
  /** Pixels of the images whose size is known, and how many aren't. */
  pixels: number;
  unsized: number;
}

/** What the dialog says before anything is asked for (F9 "Before the job starts"). */
export interface ImageCount {
  products: number;
  /** Products without any image. */
  without: number;
  /** On the store's own address and Shopify's image CDN: no access is needed for those. */
  own: ImageSum;
  /** On other sites, and which (F11). */
  others: ImageSum;
  sites: string[];
  badAddress: number;
}

export const noSum = (): ImageSum => ({ images: 0, repeats: 0, pixels: 0, unsized: 0 });

/** What a job would save, with the images on other sites or without. */
export function sumOf(
  { own, others }: Pick<ImageCount, 'own' | 'others'>,
  otherSites: boolean,
): ImageSum {
  if (!otherSites) return own;
  return {
    images: own.images + others.images,
    repeats: own.repeats + others.repeats,
    pixels: own.pixels + others.pixels,
    unsized: own.unsized + others.unsized,
  };
}

/** F11 "ZIP (default for >1 file)": one image used once is saved as it is. */
export const asSingleFiles = (
  delivery: 'zip' | 'individual',
  { images, repeats }: Pick<ImageSum, 'images' | 'repeats'>,
): boolean => delivery === 'individual' || (images === 1 && repeats === 0);

export class ImageCounter {
  private readonly seen = new Set<string>();
  readonly count: ImageCount = {
    products: 0,
    without: 0,
    own: noSum(),
    others: noSum(),
    sites: [],
    badAddress: 0,
  };

  constructor(private readonly origin: string) {}

  add(product: ProductRecord): void {
    const { count } = this;
    count.products += 1;
    if (product.images.length === 0) count.without += 1;
    for (const image of product.images) {
      const where = whereIs(image.src, this.origin);
      const url = where?.url ?? image.src;
      const known = this.seen.has(url);
      this.seen.add(url);
      if (where === null) {
        if (!known) count.badAddress += 1;
        continue;
      }
      const { site } = where;
      const sum = site === undefined ? count.own : count.others;
      if (known) {
        sum.repeats += 1;
        continue;
      }
      if (site !== undefined && !count.sites.includes(site)) count.sites.push(site);
      sum.images += 1;
      if (image.width === undefined || image.height === undefined) sum.unsized += 1;
      else sum.pixels += image.width * image.height;
    }
  }
}

/** A photo's rough weight per pixel as a CDN sends it, and an image's when its size isn't known. */
const BYTES_PER_PIXEL = 0.25;
const BYTES_UNSIZED = 500_000;
/** What asking for one image costs beside its bytes, with several out at once. */
const MS_PER_IMAGE = 150;

/**
 * What a photo written here weighs per pixel, and the time that takes per million of them. Measured
 * 2026-12-23 on photos of 4 and 40 megapixels (V385), the time doubled for slower computers.
 */
const WRITTEN: Readonly<Record<WrittenType, { bytes: number; ms: number }>> = {
  jpeg: { bytes: 0.2, ms: 40 },
  png: { bytes: 1, ms: 60 },
  webp: { bytes: 0.15, ms: 300 },
};

/**
 * Rough size on the disk and time (F9). `mbps`: Chrome's own idea of the connection, if it has one.
 * Converting goes on beside the downloads, so the slower of the two counts.
 */
export function estimateImages(
  { images, pixels, unsized }: Pick<ImageSum, 'images' | 'pixels' | 'unsized'>,
  mbps: number | undefined,
  { format, maxSide }: Pick<ConvertRules, 'format' | 'maxSide'> = {
    format: 'original',
    maxSide: 0,
  },
): { bytes: number; ms: number } {
  const sized = images - unsized;
  const each = sized > 0 ? pixels / sized : BYTES_UNSIZED / BYTES_PER_PIXEL;
  const received = images * each * BYTES_PER_PIXEL;
  const sending = mbps === undefined || mbps <= 0 ? 0 : (received * 8) / (mbps * 1000);
  const asking = Math.max(images * MS_PER_IMAGE, sending);
  // As if every image were square and of the same size.
  const after = maxSide === 0 ? each : Math.min(each, maxSide ** 2);
  if (format === 'original' && after === each) {
    return { bytes: Math.round(received), ms: Math.round(asking) };
  }
  // Store photos are JPEGs, mostly: kept in their own type, that is what is written.
  const written = WRITTEN[format === 'original' ? 'jpeg' : format];
  const converting = (images * (each / 1_000_000) * written.ms) / IMAGE_WORKERS_MAX;
  return {
    bytes: Math.round(images * after * written.bytes),
    ms: Math.round(Math.max(asking, converting)),
  };
}
