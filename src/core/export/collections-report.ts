// The report beside a collections list export (SRS F6, F8 "report.txt contents"; docs/DESIGN.md
// §8.6): written from the same pieces and in the same words as a product export's.
import { listLines, membershipLines } from '../catalog/lines';
import type { MembershipReport } from '../catalog/membership';
import { STRINGS } from '../../shared/strings';
import {
  listNeedsAnyway,
  listWarnings,
  type ListCounts,
  type ListFormat,
  type ListSource,
} from './collections';
import { countLines, namedLines, section, skippedLines, textLines, when } from './report';
import { forReport } from './text';

export interface ListReportInput {
  /** The file saved, by the name Chrome gave it. */
  files: readonly string[];
  format: ListFormat;
  separator: 'comma' | 'semicolon';
  counts: ListCounts;
  source: ListSource & { membership?: MembershipReport };
  myshopifyDomain: string | null;
  exportedAt: number;
  extensionVersion: string;
}

/** The report's text. `offset`: minutes east of UTC, for tests; otherwise this computer's. */
export function collectionsReport(input: ListReportInput, offset?: number): string {
  const { counts, source } = input;
  const R = STRINGS.export.report;
  const C = STRINGS.export.collections.report;
  const facts: [string, string][] = [
    ...input.files.map((file): [string, string] => [R.file, file]),
    [
      R.format,
      input.format === 'json' ? R.formats.json : `${C.csv} (${R.separators[input.separator]})`,
    ],
    [R.scope, C.scope],
    [C.written, R.ofPlanned(counts.collections, source.report.received)],
    ...(source.report.reported === null
      ? []
      : [[C.storeCount, String(source.report.reported)] as [string, string]]),
    [R.store, source.origin],
    [
      R.shopDomain,
      input.myshopifyDomain === null ? R.shopDomainUnknown : forReport(input.myshopifyDomain),
    ],
    [R.exported, when(input.exportedAt, offset)],
    [R.extension, R.by(input.extensionVersion)],
    [R.started, when(source.startedAt, offset)],
    [R.finished, when(source.finishedAt, offset)],
    [R.scannedBy, R.by(source.extensionVersion)],
    [R.requestMode, STRINGS.catalog.requestMode],
    [R.language, source.market === '/' ? R.languageRoot : forReport(source.market)],
    [R.read, C.read],
  ];
  const incomplete = listNeedsAnyway(source);
  const leftOut = source.report.warnings['collection-without-id'] ?? 0;
  const text = textLines(counts, C.broken, C.control);
  const notLoaded = counts.collections - counts.loaded;
  return [
    R.title,
    '='.repeat(R.title.length),
    '',
    ...facts.map(([label, value]) => `${label}: ${value}`),
    ...section(R.complete, [
      ...(incomplete
        ? [source.status === 'in-progress' ? STRINGS.export.unfinished : STRINGS.export.incomplete]
        : leftOut === 0
          ? [R.nothingMissing]
          : []),
      ...listLines(source.report),
      // The line they explain is always the last of the list's own.
      ...skippedLines(source.report.warnings),
    ]),
    ...section(C.products, [
      C.loaded(counts.loaded, counts.collections),
      ...(notLoaded > 0 ? [C.notLoaded(notLoaded)] : []),
      ...countLines(counts.partly, C.partly, namedLines(counts.partly)),
      ...countLines(counts.differs, C.differs, namedLines(counts.differs)),
    ]),
    // The run's lines name collections by their handles: store text (§8.6).
    ...(source.membership === undefined
      ? []
      : section(
          STRINGS.collections.membershipHeading,
          membershipLines(source.membership).map(forReport),
        )),
    ...section(R.text, text.length === 0 ? [R.textFine] : text),
    ...section(R.warnings, [...listWarnings(source), ...(incomplete ? [R.anyway] : [])]),
    '',
  ].join('\n');
}
