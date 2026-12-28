// The report saved beside an image job's ZIPs (SRS P2, F9, F11 "Manifest and report"): how many
// images were saved, which weren't and why, and where the files went. Store text goes in through
// `forReport`, one value per line (§8.6).
import { STRINGS } from '../../shared/strings';
import { catalogLines } from '../catalog/lines';
import { nameIn, noNames, type Named } from '../export/named';
import { namedLines, section, when } from '../export/report';
import type { ExportSource } from '../export/notes';
import { forReport } from '../export/text';
import { converts, type ConvertRules } from './convert';
import {
  addressUsed,
  countRetry,
  noRetry,
  type ImageItem,
  type ImagePage,
  type ImageScopeKind,
  type RetryCount,
} from './job';
import { addressText, reasonText } from './manifest';
import { isPagePlace, type ImagePlace } from './plan';
import { TYPE_NAMES } from './type';

/** What became of the images: filled item by item, so a report never holds them all. */
export interface ImageTotals {
  saved: number;
  failed: number;
  skipped: number;
  /** Bytes as received, each image once. */
  bytes: number;
  /** Images converted or made smaller, and those saved as they came instead. */
  made: number;
  kept: Named;
  /** Files in the ZIPs: an image used by several products is written for each (F9). */
  files: number;
  /** Files beside the ZIPs, or instead of them (F11). */
  singles: number;
  /** Images Chrome asked for itself (§9.6). */
  byChrome: number;
  /** Images written once although several products use them. */
  once: number;
  plainHttp: number;
  /** SVG drawings, cleaned before they were saved (F10). */
  drawings: number;
  /** Images saved from the address a URL rule made, and those saved from the page's own instead. */
  rewritten: number;
  notRewritten: number;
  /** The images not saved: product or place on the page, position and why. */
  unsaved: Named;
  retry: RetryCount;
}

export const noTotals = (): ImageTotals => ({
  saved: 0,
  failed: 0,
  skipped: 0,
  bytes: 0,
  made: 0,
  kept: noNames(),
  files: 0,
  singles: 0,
  byChrome: 0,
  once: 0,
  plainHttp: 0,
  drawings: 0,
  rewritten: 0,
  notRewritten: 0,
  unsaved: noNames(),
  retry: noRetry(),
});

/** One image and what about it, on a line of its own. */
function lineOf(item: ImageItem, place: ImagePlace, why: string): string {
  const R = STRINGS.images.report;
  return isPagePlace(place)
    ? R.pageOne(place.position, addressText(item), why)
    : R.unsavedOne(place.handle, place.position, item.url, why);
}

export function countItem(totals: ImageTotals, item: ImageItem): void {
  countRetry(totals.retry, item);
  if (item.status === 'saved') {
    totals.saved += 1;
    totals.bytes += item.made?.bytes ?? item.bytes ?? 0;
    if (item.made !== undefined) totals.made += 1;
    const [place] = item.places;
    if (item.kept !== undefined && place !== undefined) {
      nameIn(totals.kept, lineOf(item, place, STRINGS.images.kept[item.kept]));
    }
    if (item.type === 'svg' || item.made?.from === 'svg') totals.drawings += 1;
    if (item.byChrome === true) totals.byChrome += 1;
    if (item.copies !== undefined) totals.singles += item.copies.length;
    else if (item.file === undefined) totals.files += item.places.length;
    else if (item.sameAs === undefined) totals.files += 1;
    if (item.file !== undefined) totals.once += 1;
    if (addressUsed(item).startsWith('http:')) totals.plainHttp += 1;
    if (item.rewrite?.how === 'used') totals.rewritten += 1;
    else if (item.rewrite !== undefined) totals.notRewritten += 1;
    return;
  }
  if (item.status !== 'failed' && item.status !== 'skipped') return;
  totals[item.status] += 1;
  const reason = reasonText(item);
  for (const place of item.places) nameIn(totals.unsaved, lineOf(item, place, reason));
}

export interface ImageReportInput {
  /** The job's folder, as the panel names it. */
  place: string;
  /** Where the files Chrome asks for itself go, if that isn't the same folder. */
  chromePlace: string | null;
  /** The files saved, by the names Chrome gave them. */
  files: readonly string[];
  loose: boolean;
  /** Another go at what an earlier job couldn't save. */
  retry: boolean;
  kind: ImageScopeKind;
  products: number;
  /** Products asked for that the load no longer holds. */
  missing: number;
  totals: ImageTotals;
  /** The load whose products' images these are; null for a page's. */
  source: ExportSource | null;
  page?: ImagePage;
  manifest: boolean;
  convert: ConvertRules;
  /** `stopped`: the store or the CDN refused to go on; `cancelled`: the user did. */
  ended: 'finished' | 'stopped' | 'cancelled';
  /** Images a cancelled job hadn't saved yet. */
  left: number;
  startedAt: number;
  finishedAt: number;
  extensionVersion: string;
}

/** What the files are: as they came, or how they were converted (F11). */
function aboutFiles({ convert, totals }: ImageReportInput): string[] {
  const R = STRINGS.images.report;
  if (!converts(convert)) return [R.asReceived];
  const { format, maxSide, quality, background } = convert;
  return [
    ...(format === 'original' ? [] : [R.convertedTo(TYPE_NAMES[format])]),
    ...(maxSide === 0 ? [] : [R.maxSide(maxSide)]),
    ...(format === 'png' ? [] : [R.quality(quality)]),
    ...(format === 'jpeg' ? [R.background(background)] : []),
    ...(totals.made > 0 ? [STRINGS.images.detailsLost] : []),
    R.restAsReceived,
  ];
}

/** `offset`: minutes east of UTC, for tests; otherwise this computer's. */
export function imageReport(input: ImageReportInput, offset?: number): string {
  const R = STRINGS.images.report;
  const { totals, source, page } = input;
  const from: [string, string][] =
    page === undefined
      ? [
          [R.products, String(input.products)],
          ...(source?.collection === undefined
            ? []
            : [[R.collection, forReport(source.collection.handle)] as [string, string]]),
        ]
      : [
          [R.page, forReport(page.url)],
          [R.pageTitle, forReport(page.title)],
          [R.scanned, when(page.at, offset)],
        ];
  const facts: [string, string][] = [
    [R.folder, input.place],
    ...(input.chromePlace !== null && totals.byChrome + totals.retry.strays > 0
      ? [[R.chromeFolder, input.chromePlace] as [string, string]]
      : []),
    ...input.files.map((file): [string, string] => [R.file, file]),
    [R.scope, R.scopes[input.kind]],
    ...from,
    [R.saved, String(totals.saved)],
    [R.failed, String(totals.failed)],
    [R.skipped, String(totals.skipped)],
    ...(converts(input.convert)
      ? [
          [R.made, String(totals.made)] as [string, string],
          [R.kept, String(totals.kept.count)] as [string, string],
        ]
      : []),
    ...(input.loose ? [] : [[R.filesWritten, String(totals.files)] as [string, string]]),
    ...(input.loose || totals.singles > 0
      ? [[R.singles, String(totals.singles)] as [string, string]]
      : []),
    [R.size, STRINGS.images.size(totals.bytes)],
    ...(source === null ? [] : [[R.store, source.origin] as [string, string]]),
    [R.started, when(input.startedAt, offset)],
    [R.finished, when(input.finishedAt, offset)],
    [R.extension, R.by(input.extensionVersion)],
  ];
  const gaps = [
    ...(input.missing > 0 ? [R.missing(input.missing)] : []),
    ...(source === null
      ? []
      : [
          ...(source.status === 'complete' ? [] : [R.loadIncomplete]),
          ...catalogLines(source.report, source.currency),
        ]),
  ];
  const notes = [
    ...(input.retry ? [R.retry] : []),
    ...(totals.byChrome > 0 ? [R.byChrome(totals.byChrome)] : []),
    ...(totals.retry.strays > 0 ? [R.strays(totals.retry.strays)] : []),
  ];
  return [
    R.title,
    '='.repeat(R.title.length),
    '',
    ...(input.ended === 'finished'
      ? []
      : [input.ended === 'stopped' ? R.stopped : R.cancelled(input.left), '']),
    ...facts.map(([label, value]) => `${label}: ${value}`),
    ...section(R.about, [
      ...notes,
      ...(page === undefined ? [STRINGS.images.imagesOnly, STRINGS.images.largest] : []),
      ...aboutFiles(input),
      ...(input.manifest ? [input.loose ? R.manifestBeside : R.manifestIn] : []),
      ...(totals.once > 0 ? [(page === undefined ? R.once : R.pageOnce)(totals.once)] : []),
      ...(totals.rewritten > 0 ? [R.rewritten(totals.rewritten)] : []),
      ...(totals.notRewritten > 0 ? [R.notRewritten(totals.notRewritten)] : []),
      ...(totals.plainHttp > 0 ? [R.plainHttp(totals.plainHttp)] : []),
      ...(totals.drawings > 0 ? [R.drawings(totals.drawings), STRINGS.pageImages.colours] : []),
      STRINGS.images.copyright,
    ]),
    ...section(R.unsaved, totals.unsaved.count === 0 ? [R.allSaved] : namedLines(totals.unsaved)),
    ...(totals.kept.count === 0 ? [] : section(R.keptHeading, namedLines(totals.kept))),
    ...(gaps.length === 0 ? [] : section(R.load, gaps)),
    '',
  ].join('\n');
}
