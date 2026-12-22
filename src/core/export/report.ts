// The report written beside every export (SRS F8 "report.txt contents"; docs/DESIGN.md §8.6): what
// the file holds, where it came from, what is missing, and every warning the dialog showed. Store
// text goes in through `forReport`, one value per line, so a title can't fake a line (§8.6).
import { STRINGS } from '../../shared/strings';
import { catalogLines, enrichmentLines } from '../catalog/lines';
import type { ExportCounts, ExportFormat, NamedProducts } from './build';
import { localTime, utcOffset } from './names';
import { exportWarnings, needsExportAnyway, type ExportSource } from './notes';
import { forReport } from './text';

export type ExportScopeKind = 'all' | 'filtered' | 'selected' | 'collection';

export interface ExportReportInput {
  file: string;
  format: ExportFormat;
  separator: 'comma' | 'semicolon';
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

function named(list: NamedProducts): string[] {
  const rest = list.count - list.handles.length;
  return [
    ...list.handles.map((handle) => `  - ${forReport(handle)}`),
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

/** The report's text. `offset`: minutes east of UTC, for tests; otherwise this computer's. */
export function exportReport(input: ExportReportInput, offset?: number): string {
  const { counts, source } = input;
  const R = STRINGS.export.report;
  const format =
    input.format === 'json'
      ? R.formats.json
      : `${R.formats['analysis-csv']} (${R.separators[input.separator]})`;
  const facts: [string, string][] = [
    [R.file, input.file],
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
  const warnings = exportWarnings(source);
  return [
    R.title,
    '='.repeat(R.title.length),
    '',
    ...facts.map(([label, value]) => `${label}: ${value}`),
    ...section(R.complete, completeness),
    ...(source.enrichment === undefined
      ? []
      : section(
          R.enrichment,
          enrichmentLines(source.enrichment, when(source.enrichment.at, offset)),
        )),
    ...section(R.text, text.length === 0 ? [R.textFine] : text),
    ...section(R.warnings, [
      ...(warnings.length === 0 ? [R.noWarnings] : warnings),
      ...(needsExportAnyway(source) ? [R.anyway] : []),
    ]),
    '',
  ].join('\n');
}
