// The report written beside every export (SRS F8 "report.txt contents"; docs/DESIGN.md §8.6): what
// the file holds, where it came from, what is missing, and every warning the dialog showed. Store
// text goes in through `forReport`, one value per line, so a title can't fake a line (§8.6).
import { STRINGS } from '../../shared/strings';
import { catalogLines, enrichmentLines } from '../catalog/lines';
import type { ExportCounts, ExportFormat } from './build';
import {
  findingLine,
  importProblems,
  problemLines,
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
import { forReport } from './text';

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
  scope: ExportScopeKind;
  /** Products asked for. */
  planned: number;
  counts: ExportCounts;
  source: ExportSource;
  myshopifyDomain: string | null;
  exportedAt: number;
  extensionVersion: string;
}

const when = (at: number, offset: number | undefined): string =>
  `${localTime(at, offset)} (${utcOffset(at, offset)})`;

function named(list: Named): string[] {
  const rest = list.count - list.names.length;
  return [
    ...list.names.map((handle) => `  - ${forReport(handle)}`),
    ...(rest > 0 ? [`  ${STRINGS.export.report.more(rest)}`] : []),
  ];
}

/** The reasons behind the one line that counts values left out (F8 "skipped fields (and why)"). */
function skipped(source: ExportSource): string[] {
  const reasons = STRINGS.export.report.skipped;
  return (Object.keys(reasons) as (keyof typeof reasons)[]).flatMap((kind) => {
    const n = source.report.warnings[kind] ?? 0;
    return n > 0 ? [`  - ${reasons[kind]}: ${n}`] : [];
  });
}

const section = (title: string, lines: readonly string[]): string[] => [
  '',
  title,
  '-'.repeat(title.length),
  ...lines,
];

const count = (list: { count: number }, line: (n: number) => string, lines: string[]): string[] =>
  list.count > 0 ? [line(list.count), ...lines] : [];

const itemLines = (items: readonly string[], total: number): string[] =>
  named({ count: total, names: [...items] });

/** What only the Shopify CSV has: its parts, the import check, and what stays behind (F8). */
function importSections(check: ImportCheck): string[] {
  const R = STRINGS.export.report;
  const parts = check.parts.length;
  const problems = importProblems(check);
  const shown = problemLines(check);
  return [
    ...(parts > 1
      ? section(
          R.parts,
          check.parts.map((part, at) => R.part(at + 1, part.products, part.bytes)),
        )
      : []),
    ...section(R.importCheck, [
      R.checkedBy(VALIDATOR_COMMIT),
      ...(problems === 0
        ? [R.noErrors]
        : [R.errors(problems), ...itemLines(shown, problems), R.savedAnyway]),
      ...count(
        check.warnings,
        R.checkWarnings,
        itemLines(
          check.warnings.found.map((finding) => findingLine(finding, parts)),
          check.warnings.count,
        ),
      ),
      ...count(check.moreOptions, R.moreOptions, named(check.moreOptions)),
      ...count(check.largeImages, R.largeImages, named(check.largeImages)),
      ...count(check.formulaLike, R.formulaLike, named(check.formulaLike)),
    ]),
    ...section(R.staysWithSource, [
      R.imagesHosted,
      ...count(check.sourceLinks, R.sourceLinks, named(check.sourceLinks)),
      ...count(check.sourceImages, R.sourceImages, named(check.sourceImages)),
    ]),
  ];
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
      source.currency !== null && source.currencyConfirmed
        ? R.currencyConfirmed(source.currency)
        : R.currencyUnconfirmed(source.currency),
    ],
    [R.language, source.market === '/' ? R.languageRoot : forReport(source.market)],
    ...source.source.map((from): [string, string] => [R.read, STRINGS.catalog.source[from]]),
  );

  const gaps = catalogLines(source.report, source.currency);
  const completeness = [
    ...(source.status === 'complete' && counts.missing === 0
      ? [R.nothingMissing]
      : source.status === 'in-progress'
        ? [STRINGS.export.unfinished]
        : source.status === 'complete'
          ? []
          : [STRINGS.export.incomplete]),
    ...gaps,
    // The line they explain is always the last of `gaps`.
    ...skipped(source),
    ...(counts.missing > 0 ? [R.missing(counts.missing)] : []),
    ...(counts.cutIn.count > 0 ? [R.cut(counts.cutIn.count), ...named(counts.cutIn)] : []),
  ];
  const text = [
    ...(counts.invisibleTitles.count > 0
      ? [R.invisible(counts.invisibleTitles.count), ...named(counts.invisibleTitles)]
      : []),
    ...(counts.brokenIn.count > 0
      ? [R.broken(counts.brokenCharacters, counts.brokenIn.count), ...named(counts.brokenIn)]
      : []),
    ...(counts.controlIn.count > 0
      ? [R.control(counts.controlIn.count), ...named(counts.controlIn)]
      : []),
  ];
  const warnings = [
    ...exportWarnings(source),
    ...(input.format === 'shopify-csv' ? importNotes(source, input.importSettings) : []),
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
    ...(counts.importCheck === undefined ? [] : importSections(counts.importCheck)),
    ...section(R.text, text.length === 0 ? [R.textFine] : text),
    ...section(R.warnings, [
      ...(warnings.length === 0 ? [R.noWarnings] : warnings),
      ...(needsExportAnyway(source) ? [R.anyway] : []),
    ]),
    '',
  ].join('\n');
}
