// The manifest (SRS F9): one row for every use of every image, saved or not, so a download can be
// checked and uploaded again from it. Written with the analysis profile (§9.1 step 9): titles and
// alt text are the store's, so formula protection applies.
import { analysisProfile, BYTE_ORDER_MARK, csvRow, type Cell } from '../export/csv-writer';
import { STRINGS } from '../../shared/strings';
import {
  addressUsed,
  isStray,
  type ImageCopy,
  type ImageFile,
  type ImageItem,
  type ImagePage,
} from './job';
import { isPagePlace, type ImagePlace } from './plan';
import type { ImageSize } from './size';
import { EXTENSIONS, TYPE_NAMES } from './type';

const M = STRINGS.images.manifest;

const CODES: Partial<Record<string, string>> = STRINGS.images.writeReasons;

/** Why an item wasn't saved, in plain words. */
export function reasonText(item: ImageItem): string {
  const { reason, declared, code, copies } = item;
  if (reason === undefined) return '';
  const why =
    reason === 'not-an-image'
      ? STRINGS.images.notAnImage(declared ?? '')
      : ((code === undefined ? undefined : CODES[code]) ?? STRINGS.images.reasons[reason]);
  const stray = isStray(item) ? copies?.[0] : undefined;
  return stray === undefined ? why : `${why}; ${STRINGS.images.stray(savedPath(stray))}`;
}

const sides = ({ width, height }: ImageSize): string => `${width} × ${height}`;

/** What Store Scan changed about a saved image, or why it didn't (F11). */
function changeText({ made, kept, type }: ImageItem): string[] {
  if (kept !== undefined) return [STRINGS.images.kept[kept]];
  if (made === undefined) return [];
  const { from, was, is } = made;
  return [
    ...(from === type ? [] : [M.convertedFrom(TYPE_NAMES[from])]),
    ...(was.width === is.width && was.height === is.height
      ? []
      : [M.madeSmaller(sides(was), sides(is))]),
  ];
}

/** A single file's path as it was really saved: Chrome may have given it another name (F11). */
export function savedPath({ path, name }: ImageCopy): string {
  return name === undefined ? path : path.slice(0, path.lastIndexOf('/') + 1) + name;
}

/** Where one place's file is; null when nothing was saved. */
export function fileOf(item: ImageItem, place: ImagePlace): ImageFile | null {
  if (item.status !== 'saved' && item.status !== 'in-part') return null;
  if (item.file !== undefined) return item.file;
  if (item.copies !== undefined) {
    const copy = item.copies[item.places.indexOf(place)];
    return copy === undefined ? null : { path: savedPath(copy) };
  }
  if (item.part === undefined || item.type === undefined) return null;
  return { part: item.part, path: `${place.path}${EXTENSIONS[item.type]}` };
}

/** The first of its files: what "Store once" points other images with the same bytes to. */
export function firstFile(item: ImageItem): ImageFile | null {
  const [place] = item.places;
  return place === undefined ? null : fileOf(item, place);
}

function statusOf({ status }: ImageItem): string {
  if (status === 'failed' || status === 'skipped') return M.status[status];
  return M.status.saved;
}

/** Why the address a URL rule made isn't where the image came from (F10). */
function ruleText({ rewrite }: ImageItem): string {
  const { how } = rewrite ?? {};
  return how === undefined || how === 'used' ? '' : M.notRewritten[how];
}

const noteOf = (item: ImageItem): string =>
  [
    reasonText(item),
    ruleText(item),
    ...changeText(item),
    ...(item.byChrome === true && item.status === 'saved' ? [M.byChrome] : []),
    ...(item.status === 'saved' && addressUsed(item).startsWith('http:') ? [M.plainHttp] : []),
  ]
    .filter((text) => text !== '')
    .join('; ');

type Separator = 'comma' | 'semicolon';

/** `page`: the page whose images these are; without one, they are products'. */
export const manifestStart = (separator: Separator, page?: Pick<ImagePage, 'url'>): string =>
  `${BYTE_ORDER_MARK}${csvRow(
    page === undefined ? M.columns : M.pageColumns,
    analysisProfile(separator),
  )}`;

/** An image the page holds has no address of its own. */
export const addressText = ({ url }: Pick<ImageItem, 'url'>): string =>
  url.startsWith('data:') ? M.inPage : url;

/** What a row says of where an image is from: the product using it, or where on the page it is. */
function whence(item: ImageItem, place: ImagePlace, page: string): Cell[] {
  if (!isPagePlace(place)) {
    const { handle, title, position, variants, alt } = place;
    return [handle, title, String(position), variants, alt, item.url];
  }
  return [
    page,
    String(place.position),
    place.sources.map((source) => STRINGS.pageImages.sources[source]).join('; '),
    place.hidden ? M.yes : M.no,
    place.alt,
    addressText(item),
    item.rewrite?.url ?? '',
    item.rewrite?.name ?? '',
  ];
}

/** `zipName`: a part's ZIP, by its number. */
export function manifestRows(
  items: readonly ImageItem[],
  zipName: (part: number) => string,
  separator: Separator,
  page?: Pick<ImagePage, 'url'>,
): string {
  const profile = analysisProfile(separator);
  const rows: string[] = [];
  for (const item of items) {
    for (const place of item.places) {
      const file = fileOf(item, place);
      const size = item.made?.is ?? item.size;
      const cells: Cell[] = [
        ...whence(item, place, page?.url ?? ''),
        file?.path ?? '',
        file?.part === undefined ? '' : zipName(file.part),
        statusOf(item),
        noteOf(item),
        item.type ?? '',
        item.bytes === undefined ? '' : String(item.bytes),
        ...(page === undefined ? [] : [size === undefined ? '' : sides(size)]),
        item.sha256 ?? '',
      ];
      rows.push(csvRow(cells, profile));
    }
  }
  return rows.join('');
}

export const manifestCsv = (
  items: readonly ImageItem[],
  zipName: (part: number) => string,
  separator: Separator,
  page?: Pick<ImagePage, 'url'>,
): string => manifestStart(separator, page) + manifestRows(items, zipName, separator, page);
