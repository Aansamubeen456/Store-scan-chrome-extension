// What the export dialog says about the data, and the gate on incomplete data (SRS F8; docs/
// DESIGN.md §8.1). The export's report repeats the same lines, so it lists every warning the
// dialog showed (F8 acceptance).
import { STRINGS } from '../../shared/strings';
import type { CollectionRef } from '../catalog/collections';
import type { EnrichmentReport } from '../catalog/enrich';
import { catalogLines } from '../catalog/lines';
import type { CatalogReport } from '../catalog/load';
import type { ProductSource } from '../catalog/record';
import type { Settings } from '../settings/schema';
import { isPlacingComplete, type PlacingRun } from './placing';

/** What an export needs to know about the load it writes: a products snapshot's header (§7.2). */
export interface ExportSource {
  id: string;
  storeKey: string;
  origin: string;
  market: string;
  currency: string | null;
  currencyConfirmed: boolean;
  source: readonly ProductSource[];
  status: 'in-progress' | 'complete' | 'incomplete' | 'deleting';
  extensionVersion: string;
  startedAt: number;
  finishedAt: number;
  report: CatalogReport;
  enrichment?: EnrichmentReport;
  collection?: CollectionRef;
}

const confirmed = (source: ExportSource): boolean =>
  source.currency !== null && source.currencyConfirmed;

/**
 * Incomplete data, or a currency nobody confirmed: only with "Export anyway" (F8 "Gate"). `run`: the
 * one that fills a Shopify CSV's "Collection" column, if it has one.
 */
export const needsExportAnyway = (source: ExportSource, run: PlacingRun | null = null): boolean =>
  source.status !== 'complete' || !confirmed(source) || (run !== null && !isPlacingComplete(run));

/** Shown for every export, with nothing wrong: currency, language and scan time. */
export function exportFacts(source: ExportSource, times: [string, string]): string[] {
  const E = STRINGS.export;
  return [
    source.currency !== null && confirmed(source) ? E.prices(source.currency) : E.pricesUnconfirmed,
    E.language(source.market),
    E.scanned(...times),
  ];
}

/** What the user should know before exporting; the report repeats each line. */
export function exportWarnings(source: ExportSource): string[] {
  const E = STRINGS.export;
  const lines: string[] = [];
  if (source.status === 'in-progress') lines.push(E.unfinished);
  else if (source.status !== 'complete') lines.push(E.incomplete);
  lines.push(...catalogLines(source.report, source.currency));
  if (!confirmed(source)) lines.push(E.pricesUnconfirmed);
  return lines;
}

/** The settings a Shopify import CSV is written with (F14). */
export type ImportSettings = Pick<
  Settings,
  'csvHeaders' | 'csvStatus' | 'collectionColumn' | 'targetCurrency'
>;

/** What the "Collection" column means for an import, or that there is none (F6, SRS R313). */
function collectionNotes(rule: ImportSettings['collectionColumn'], run: PlacingRun | null) {
  const S = STRINGS.export.shopify;
  if (rule === 'none') return [S.collections];
  return [
    S.placed(rule),
    S.placedCreates,
    S.placedReplaces,
    S.placedRefused,
    ...(run === null || isPlacingComplete(run) ? [] : [S.placedIncomplete]),
  ];
}

/** What an import into another store means, for the Shopify CSV only (F8, F6). */
export function importNotes(
  source: ExportSource,
  settings: ImportSettings,
  run: PlacingRun | null = null,
): string[] {
  const S = STRINGS.export.shopify;
  const target = settings.targetCurrency;
  const currency =
    target === ''
      ? []
      : source.currency === null || !confirmed(source)
        ? [S.unknownCurrency(target)]
        : [
            target === source.currency
              ? S.sameCurrency(target)
              : S.otherCurrency(target, source.currency),
          ];
  return [
    S.unchanged,
    ...currency,
    settings.csvStatus === 'active' ? S.active : S.drafts,
    S.handles,
    S.images,
    ...collectionNotes(settings.collectionColumn, run),
    ...(source.market === '/' ? [] : [S.translated(source.market)]),
  ];
}
