// An image job as it is saved (SRS F9, F10; docs/DESIGN.md §5.1, §7.2, §9.1 step 8; D49): its scope,
// its cursor and its items, checked when they come back from the database. Its images are a load's
// products', or a page's.
import type { ExportScopeKind } from '../export/report';
import type { JobCursor, JobRecord } from '../jobs/job';
import type { KeptReason } from './convert';
import type { ImagePlace, SkipReason } from './plan';
import type { ImageSize } from './size';
import type { ImageType } from './type';
import type { Rewrite } from './url-rules';

export type ProductImagesKind = ExportScopeKind | 'product';
export type ImageScopeKind = ProductImagesKind | 'page';

const KINDS: readonly ImageScopeKind[] = [
  'all',
  'filtered',
  'selected',
  'collection',
  'product',
  'page',
];

/** The page the images were found on, as it was then (F10). */
export interface ImagePage {
  url: string;
  title: string;
  /** When it was scanned. */
  at: number;
}

export interface ImageScope {
  /** The load whose products' images these are; a page's have none. */
  snapshotId?: string;
  page?: ImagePage;
  kind: ImageScopeKind;
  /** Products asked for. */
  products: number;
  /** What its folder is called, where the kind says too little: a collection's or product's handle. */
  name?: string;
  /** Single files instead of ZIPs (F11). */
  loose?: true;
  /** The other sites whose images are saved too; without it, theirs are left out (F11). */
  sites?: ImageSites;
  /** Another go at the images an earlier job couldn't save, into that job's folder. */
  retry?: ImageRetry;
}

export interface ImageSites {
  /** Exact origins, never a wildcard. */
  origins: string[];
  /** "Remember access to these sites": it isn't removed after the job. */
  remember: boolean;
}

export interface ImageRetry {
  /** 1 for the first go. */
  n: number;
  /** When the first job started: its folder and file names follow that. */
  at: number;
  /** That folder, where the user chose the one it is in. */
  folder?: string;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [];

function readSites(value: unknown): ImageSites | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { origins, remember } = value as Record<string, unknown>;
  return { origins: strings(origins), remember: remember === true };
}

function readRetry(value: unknown): ImageRetry | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { n, at, folder } = value as Record<string, unknown>;
  return typeof n === 'number' && typeof at === 'number'
    ? { n, at, ...(typeof folder === 'string' ? { folder } : {}) }
    : undefined;
}

function readPage(value: unknown): ImagePage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { url, title, at } = value as Record<string, unknown>;
  return typeof url === 'string' && URL.canParse(url) && typeof at === 'number'
    ? { url, title: typeof title === 'string' ? title : '', at }
    : undefined;
}

export function readImageScope(value: unknown): ImageScope | null {
  if (typeof value !== 'object' || value === null) return null;
  const { snapshotId, page, kind, products, name, loose, sites, retry } = value as Record<
    string,
    unknown
  >;
  const known = KINDS.find((one) => one === kind);
  if (known === undefined || typeof products !== 'number') return null;
  const scope: ImageScope = { kind: known, products };
  if (known === 'page') {
    const from = readPage(page);
    if (from === undefined) return null;
    scope.page = from;
  } else {
    if (typeof snapshotId !== 'string') return null;
    scope.snapshotId = snapshotId;
  }
  if (typeof name === 'string') scope.name = name;
  if (loose === true) scope.loose = true;
  const others = readSites(sites);
  if (others !== undefined) scope.sites = others;
  const again = readRetry(retry);
  if (again !== undefined) scope.retry = again;
  return scope;
}

/** Whether a job saves images, of products or of a page. */
export const isImageJob = ({ type }: Pick<JobRecord, 'type'>): boolean =>
  type === 'product-images' || type === 'page-images';

/** Why an image wasn't saved: a word of ours, shown in plain words. */
export type ImageReason =
  | SkipReason
  /** What arrived isn't an image; the item's `declared` says what the server called it. */
  | 'not-an-image'
  /** Chrome saved a drawing itself: nobody cleaned it (F10 "SVG safety"). */
  | 'svg'
  /** A drawing that can't be made safe. */
  | 'svg-entities'
  | 'svg-unreadable'
  | 'svg-too-large'
  /** An image that was only ever in the page: it is gone with it, or too large to hand over. */
  | 'page-gone'
  | 'page-too-large'
  | 'not-available'
  | 'refused'
  | 'redirected'
  | 'too-large'
  | 'server-error'
  | 'network-error'
  | 'timeout'
  /** It arrived, but its file couldn't be written; the item's `code` says why. */
  | 'not-written'
  /** The store or the CDN stopped the job before its turn came (S6). */
  | 'not-reached';

/**
 * `in-part`: written into the ZIP part being built, which can still be lost (D49). `retried`: a
 * later job took it over.
 */
export type ImageStatus = 'planned' | 'in-part' | 'saved' | 'failed' | 'skipped' | 'retried';

/** Where an image's file is: inside a part's ZIP, or, without a part, in the job's folder. */
export interface ImageFile {
  part?: number;
  path: string;
}

/** One of an image's single files: Chrome may still be saving it when the panel closes (§9.6). */
export interface ImageCopy {
  /** In the job's folder, as asked for. */
  path: string;
  downloadId?: number;
  /** The file's name as it was really saved: only then is it there. */
  name?: string;
}

/** An image Store Scan converted or made smaller: what it was, and its size now (F11). */
export interface ImageMade {
  from: ImageType;
  bytes: number;
  was: ImageSize;
  is: ImageSize;
}

/** One address of the job, with every place it goes to (§9.2). */
export interface ImageItem {
  seq: number;
  url: string;
  places: ImagePlace[];
  status: ImageStatus;
  /** The part whose ZIP, and whose manifest, has it. */
  part?: number;
  reason?: ImageReason;
  /** The type the server named, for something that isn't an image. */
  declared?: string;
  /** Why its file couldn't be written — Chrome's own word, or `folderReason`'s — or was refused. */
  code?: string;
  /** The image itself, for one a page holds: `url` then only says so. Kept until it is saved. */
  held?: Blob;
  /** Its size as it was received, for a page's images. */
  size?: ImageSize;
  /** Of the file as it is saved. */
  type?: ImageType;
  bytes?: number;
  sha256?: string;
  made?: ImageMade;
  /** Saved as it came although converting was asked for. */
  kept?: KeptReason;
  /** Written once: every place points to this file ("Store once", or too many copies). */
  file?: ImageFile;
  /** Saved as single files: one for each place, unless `file` stands for them all. */
  copies?: ImageCopy[];
  /** Chrome asks for it itself, as right-click "Save image as" does (§9.6). */
  byChrome?: true;
  /** The file is another image's, with the same bytes (§9.2). */
  sameAs?: number;
  /** The address one of the user's URL rules made of `url`, tried first (F10). */
  rewrite?: Rewrite;
}

/** Where a saved image came from. */
export const addressUsed = ({ url, rewrite }: Pick<ImageItem, 'url' | 'rewrite'>): string =>
  rewrite?.how === 'used' ? rewrite.url : url;

export interface ImageCursor extends JobCursor {
  v: 1;
  /** Every item is written; until then a resumed job plans again. */
  planned: boolean;
  /** Images to settle, and products asked for that the load no longer holds. */
  total: number;
  missing: number;
  /** The part being built, from 1. */
  part: number;
  /** The files saved, by the names Chrome gave them. */
  files: string[];
  /** A part Chrome is saving: it goes on when the panel closes (V60). */
  delivering?: { part: number; downloadId: number };
  /** The job's folder inside the one the user chose: another job's may have the usual name. */
  folder?: string;
  /** The job's folder as the panel names it. */
  place?: string;
  /** The site whose access was taken away, for a job paused by that. */
  lost?: string;
  /** URL rules, by their ids, that didn't work on a first image: not tried again (F10). */
  dropped?: string[];
  /** Once it ended: what another go could still get. */
  retry?: RetryCount;
}

export interface RetryCount {
  /** Failed images worth asking for again. */
  again: number;
  /** Those Chrome may get by itself where Store Scan can't. */
  chrome: number;
  /** Files Chrome saved that turned out not to be images. */
  strays: number;
}

/** Those a second try can't change: the address moves on, or the file is too large for us. */
const ONLY_CHROME: ReadonlySet<ImageReason> = new Set(['redirected', 'too-large']);
/** Those nothing can change: the page is gone, or the drawing is what it is. */
const FOR_GOOD: ReadonlySet<ImageReason> = new Set([
  'svg-entities',
  'svg-unreadable',
  'svg-too-large',
  'page-gone',
  'page-too-large',
]);

/** Chrome saved this one's file, and it isn't an image: the user may delete it (F11). */
export const isStray = ({ status, byChrome, copies }: ImageItem): boolean =>
  status === 'failed' && byChrome === true && copies?.[0]?.name !== undefined;

/** Which goes are worth offering for an image that wasn't saved (F11 "Retry failed"). */
export function retryWays(item: ImageItem): { again: boolean; chrome: boolean } {
  const { status, reason, byChrome } = item;
  if (reason === undefined || FOR_GOOD.has(reason) || isStray(item)) {
    return { again: false, chrome: false };
  }
  if (status === 'skipped') return { again: reason === 'not-reached', chrome: false };
  if (status !== 'failed') return { again: false, chrome: false };
  return {
    again: !ONLY_CHROME.has(reason),
    chrome: byChrome !== true && (ONLY_CHROME.has(reason) || reason === 'refused'),
  };
}

/** An image that isn't saved yet: what it is, and where it goes, without how it went so far. */
export const unsaved = ({
  seq,
  url,
  places,
  held,
  rewrite,
}: ImageItem): Omit<ImageItem, 'status'> => ({
  seq,
  url,
  places,
  ...(held === undefined ? {} : { held }),
  ...(rewrite === undefined ? {} : { rewrite }),
});

export const noRetry = (): RetryCount => ({ again: 0, chrome: 0, strays: 0 });

export function countRetry(count: RetryCount, item: ImageItem): void {
  const { again, chrome } = retryWays(item);
  if (again) count.again += 1;
  if (chrome) count.chrome += 1;
  if (isStray(item)) count.strays += 1;
}

export const firstImageCursor = (): ImageCursor => ({
  v: 1,
  planned: false,
  total: 0,
  missing: 0,
  part: 1,
  files: [],
});

export function readImageCursor(value: JobRecord['cursor']): ImageCursor | null {
  if (value === null || value.v !== 1) return null;
  const { planned, total, missing, part, files, delivering, folder, place, lost } = value;
  const { dropped, retry } = value;
  if (
    typeof planned !== 'boolean' ||
    typeof total !== 'number' ||
    typeof missing !== 'number' ||
    typeof part !== 'number' ||
    !Array.isArray(files)
  ) {
    return null;
  }
  const cursor: ImageCursor = {
    v: 1,
    planned,
    total,
    missing,
    part,
    files: files.filter((name) => typeof name === 'string'),
  };
  if (typeof delivering === 'object' && delivering !== null) {
    const { part: of, downloadId } = delivering as Record<string, unknown>;
    if (typeof of === 'number' && typeof downloadId === 'number') {
      cursor.delivering = { part: of, downloadId };
    }
  }
  if (typeof folder === 'string') cursor.folder = folder;
  if (typeof place === 'string') cursor.place = place;
  if (typeof lost === 'string') cursor.lost = lost;
  if (Array.isArray(dropped)) cursor.dropped = strings(dropped);
  if (typeof retry === 'object' && retry !== null) {
    const { again, chrome, strays } = retry as Record<string, unknown>;
    if (typeof again === 'number' && typeof chrome === 'number' && typeof strays === 'number') {
      cursor.retry = { again, chrome, strays };
    }
  }
  return cursor;
}
