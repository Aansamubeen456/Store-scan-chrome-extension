// The report written beside every export (SRS F8 "report.txt contents"; docs/DESIGN.md §8.6): what
// the file holds, where it came from, what is missing, and every warning the dialog showed. Store
// text goes in through `forReport`, one value per line, so a title can't fake a line (§8.6).
import { EXPORT_NAMED_MAX } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { isCapped } from '../catalog/beyond';
import { nothingMissed } from '../catalog/check';
import { catalogLines, enrichmentLines, listLines, membershipLines } from '../catalog/lines';
import type { ExportCounts, ExportFormat } from './build';
import {
  errorLines,
  importErrors,
  importProblems,
  remarkLines,
  VALIDATOR_COMMIT,
  type ImportCheck,
} from './import-check';
import type { Named } from './named';
import { localTime, utcOffset } from './names';
import {
  exportWarnings,
  importNotes,
  needsExportAnyway,
  type ExportSource,
  type ImportSettings,
} from './notes';
import { sharedNames, type PlacingRun } from './placing';
import { forReport, type TextCounts } from './text';

export type ExportScopeKind = 'all' | 'filtered' | 'selected' | 'collection';

export interface ExportReportInput {
  /** The files saved, by the names Chrome gave them. */
  files: readonly string[];
  /** Parts there should have been, when the export ended before all were saved. */
  unfinishedOf?: number;
  format: ExportFormat;
  separator: 'comma' | 'semicolon';
  /** The Shopify CSV's settings; unused for the other formats. */
  importSettings: ImportSettings;
  /** The membership run its "Collection" column was filled from, if it has one. */
  run?: PlacingRun;
  scope: ExportScopeKind;
  /** Products asked for. */
  planned: number;
  counts: ExportCounts;
  source: ExportSource;
  myshopifyDomain: string | null;
  exportedAt: number;
  extensionVersion: string;
}

export const when = (at: number, offset: number | undefined): string =>
  `${localTime(at, offset)} (${utcOffset(at, offset)})`;

export function namedLines(list: Named): string[] {
  const rest = list.count - list.names.length;
  return [
    ...list.names.map((handle) => `  - ${forReport(handle)}`),
    ...(rest > 0 ? [`  ${STRINGS.export.report.more(rest)}`] : []),
  ];
}

/** The reasons behind the one line that counts values left out (F8 "skipped fields (and why)"). */
export function skippedLines(warnings: Partial<Record<string, number>>): string[] {
  const reasons = STRINGS.export.report.skipped;
  return (Object.keys(reasons) as (keyof typeof reasons)[]).flatMap((kind) => {
    const n = warnings[kind] ?? 0;
    return n > 0 ? [`  - ${reasons[kind]}: ${n}`] : [];
  });
}

export const section = (title: string, lines: readonly string[]): string[] => [
  '',
  title,
  '-'.repeat(title.length),
  ...lines,
];

/** A counted line with what explains it; nothing for a count of zero. */
export const countLines = (
  list: { count: number },
  line: (n: number) => string,
  lines: string[],
): string[] => (list.count > 0 ? [line(list.count), ...lines] : []);

/** Store text that needs care, by handle (§8.7); empty when nothing was found. */
export const textLines = (
  counts: TextCounts,
  broken: (characters: number, handles: number) => string,
  control: (handles: number) => string,
): string[] => [
  ...countLines(
    counts.invisibleTitles,
    STRINGS.export.report.invisible,
    namedLines(counts.invisibleTitles),
  ),
  ...countLines(
    counts.brokenIn,
    (n) => broken(counts.brokenCharacters, n),
    namedLines(counts.brokenIn),
  ),
  ...countLines(counts.controlIn, control, namedLines(counts.controlIn)),
];

const itemLines = (items: readonly string[], total: number): string[] =>
  namedLines({ count: total, names: [...items] });

/** What only the Shopify CSV has: its parts, the import check, and what stays behind (F8). */
function importSections(check: ImportCheck): string[] {
  const R = STRINGS.export.report;
  const parts = check.parts.length;
  const errors = importErrors(check);
  return [
    ...(parts > 1
      ? section(
          R.parts,
          check.parts.map((part, at) => R.part(at + 1, part.products, part.bytes)),
        )
      : []),
    ...section(R.importCheck, [
      R.checkedBy(VALIDATOR_COMMIT),
      ...(errors === 0
        ? [R.noErrors]
        : [R.errors(errors), ...itemLines(errorLines(check), errors)]),
      ...countLines(check.moreOptions, R.moreOptions, namedLines(check.moreOptions)),
      ...countLines(check.largeImages, R.largeImages, namedLines(check.largeImages)),
      ...(importProblems(check) === 0 ? [] : [R.savedAnyway]),
      ...countLines(
        check.warnings,
        R.checkWarnings,
        itemLines(remarkLines(check), check.warnings.count),
      ),
      ...countLines(check.formulaLike, R.formulaLike, namedLines(check.formulaLike)),
    ]),
    ...section(R.staysWithSource, [
      R.imagesHosted,
      ...countLines(check.sourceLinks, R.sourceLinks, namedLines(check.sourceLinks)),
      ...countLines(check.sourceImages, R.sourceImages, namedLines(check.sourceImages)),
    ]),
  ];
}

/** What the "Collection" column was filled from, and what it holds (F6). */
function placingSection({ run, counts }: ExportReportInput, offset: number | undefined): string[] {
  const placed = counts.importCheck?.placed;
  if (run?.membership === undefined || placed === undefined) return [];
  const R = STRINGS.export.report;
  const used = [...placed.used.values()];
  const shared = sharedNames(placed);
  return section(R.placing, [
    R.placingRead(when(run.finishedAt, offset)),
    // The run's lines name collections by their handles: store text (§8.6).
    ...[...listLines(run.report), ...membershipLines(run.membership)].map(forReport),
    ...countLines(
      { count: used.length },
      R.placingUsed,
      itemLines(
        used
          .slice(0, EXPORT_NAMED_MAX)
          .map(({ title, handle, products }) => R.placingOne(title, handle, products)),
        used.length,
      ),
    ),
    ...countLines(placed.none, R.placingNone, namedLines(placed.none)),
    ...countLines(
      { count: shared.length },
      R.placingShared,
      itemLines(
        shared
          .slice(0, EXPORT_NAMED_MAX)
          .map(({ title, handles }) => `${title}: ${handles.join(', ')}`),
        shared.length,
      ),
    ),
  ]);
}

/** The report's text. `offset`: minutes east of UTC, for tests; otherwise this computer's. */
export function exportReport(input: ExportReportInput, offset?: number): string {
  const { counts, source } = input;
  const R = STRINGS.export.report;
  const format =
    input.format === 'shopify-csv'
      ? R.shopifyFormat(input.importSettings.csvHeaders, input.importSettings.csvStatus)
      : input.format === 'json'
        ? R.formats.json
        : `${R.formats['analysis-csv']} (${R.separators[input.separator]})`;
  const facts: [string, string][] = [
    ...input.files.map((file): [string, string] => [R.file, file]),
    [R.format, format],
    [R.scope, R.scopes[input.scope]],
    [R.products, R.ofPlanned(counts.products, input.planned)],
    [R.variants, String(counts.variants)],
    [R.images, String(counts.images)],
  ];
  if (source.collection !== undefined) {
    const { handle, title, productsCountReported } = source.collection;
    facts.push([
      R.collection,
      title === undefined ? forReport(handle) : `${forReport(title)} (${forReport(handle)})`,
    ]);
    if (productsCountReported !== undefined) {
      facts.push([R.storeCount, String(productsCountReported)]);
    }
  } else if (source.report.reported !== null) {
    // What the load is measured against (P2): of a filtered or selected export too.
    const { reported } = source.report;
    facts.push([R.storeCountAll, isCapped(reported) ? R.storeCountCapped : String(reported)]);
  }
  facts.push(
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
    [
      R.currency,
      source.currency === null || !source.currencyConfirmed
        ? R.currencyUnconfirmed(source.currency)
        : // The Storefront API writes the currency beside every price: the cart isn't asked (§6.3).
          source.source.includes('storefront-graphql')
          ? R.currencyWithPrices(source.currency)
          : R.currencyConfirmed(source.currency),
    ],
    [R.language, source.market === '/' ? R.languageRoot : forReport(source.market)],
    ...source.source.map((from): [string, string] => [R.read, STRINGS.catalog.source[from]]),
  );

  const gaps = catalogLines(source.report, source.currency);
  const completeness = [
    ...(source.status === 'complete' && counts.missing === 0
      ? [nothingMissed(source.report.check) ? STRINGS.catalog.check.complete : R.nothingMissing]
      : source.status === 'in-progress'
        ? [STRINGS.export.unfinished]
        : source.status === 'complete'
          ? []
          : [STRINGS.export.incomplete]),
    ...gaps,
    // The line they explain is always the last of `gaps`.
    ...skippedLines(source.report.warnings),
    ...(counts.missing > 0 ? [R.missing(counts.missing)] : []),
    ...countLines(counts.cutIn, R.cut, namedLines(counts.cutIn)),
  ];
  const text = textLines(counts, R.broken, R.control);
  const warnings = [
    ...exportWarnings(source),
    ...(input.format === 'shopify-csv'
      ? importNotes(source, input.importSettings, input.run ?? null)
      : []),
  ];
  return [
    R.title,
    '='.repeat(R.title.length),
    '',
    ...(input.unfinishedOf === undefined
      ? []
      : [R.incomplete(input.files.length, input.unfinishedOf), '']),
    ...facts.map(([label, value]) => `${label}: ${value}`),
    ...section(R.complete, completeness),
    ...(source.enrichment === undefined
      ? []
      : section(
          R.enrichment,
          enrichmentLines(source.enrichment, when(source.enrichment.at, offset)),
        )),
    ...placingSection(input, offset),
    ...(counts.importCheck === undefined ? [] : importSections(counts.importCheck)),
    ...section(R.text, text.length === 0 ? [R.textFine] : text),
    ...section(R.warnings, [
      ...(warnings.length === 0 ? [R.noWarnings] : warnings),
      ...(needsExportAnyway(source, input.run ?? null) ? [R.anyway] : []),
    ]),
    '',
  ].join('\n');
}
