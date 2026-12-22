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
import { FORMAT_IS_PROVISIONAL } from './shopify-columns';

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

/** Incomplete data, or a currency nobody confirmed: only with "Export anyway" (F8 "Gate"). */
export const needsExportAnyway = (source: ExportSource): boolean =>
  source.status !== 'complete' || !confirmed(source);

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
export type ImportSettings = Pick<Settings, 'csvHeaders' | 'csvStatus' | 'targetCurrency'>;

/** What an import into another store means, for the Shopify CSV only (F8, F6). */
export function importNotes(source: ExportSource, settings: ImportSettings): string[] {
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
    ...(FORMAT_IS_PROVISIONAL ? [S.provisional] : []),
    S.unchanged,
    ...currency,
    settings.csvStatus === 'active' ? S.active : S.drafts,
    S.handles,
    S.images,
    S.collections,
    ...(source.market === '/' ? [] : [S.translated(source.market)]),
  ];
}
