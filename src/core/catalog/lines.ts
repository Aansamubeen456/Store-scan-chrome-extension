// What a load's report says, in words (SRS P2, F5): one list for the panel, the export dialog and
// the export's own report, so the three never disagree (F8 acceptance).
import { STRINGS } from '../../shared/strings';
import type { EnrichmentReport } from './enrich';
import { countDiffers, type CatalogReport } from './load';

/** What a load's report has to say beyond its count; empty when nothing is missing or odd. */
export function catalogLines(report: CatalogReport, currency: string | null): string[] {
  const C = STRINGS.catalog;
  const lines: string[] = [];
  if (report.listed !== undefined) lines.push(C.listed(report.listed));
  if (report.emptyButReported && report.reported !== null) {
    lines.push(C.emptyButReported(report.reported));
  } else if (report.received === 0 && report.stop === 'last-page') {
    lines.push(C.noProducts);
  }
  if (countDiffers(report)) lines.push(C.countDiffers);
  if (report.stop === 'ignored-paging') {
    lines.push(C.stop['ignored-paging'](report.received));
  } else if (report.stop !== null && report.stop !== 'last-page') {
    lines.push(C.stop[report.stop]);
  }
  if (report.failedPages.length > 0) {
    lines.push(C.failedPages(report.failedPages.map((failed) => failed.page)));
  }
  if (report.variantsMayBeCut.length > 0) {
    lines.push(C.variantsCut(report.variantsMayBeCut.length));
  }
  if ((report.failedProducts ?? 0) > 0) lines.push(C.failedProducts(report.failedProducts ?? 0));
  if ((report.otherCurrency ?? 0) > 0) {
    lines.push(C.otherCurrency(report.otherCurrency ?? 0, currency));
  }
  if ((report.variantsUnread?.length ?? 0) > 0) {
    lines.push(C.variantsUnread(report.variantsUnread?.length ?? 0));
  }
  if (report.duplicates > 0) lines.push(C.duplicates(report.duplicates));
  const weights = report.warnings['weight-not-grams'] ?? 0;
  if (weights > 0) lines.push(C.weightsNotGrams(weights));
  // Products left out for their currency, and weights, have their own lines.
  const warnings = Object.entries(report.warnings).reduce(
    (sum, [kind, n]) =>
      kind === 'other-currency' || kind === 'weight-not-grams' ? sum : sum + (n ?? 0),
    0,
  );
  if (warnings > 0) lines.push(C.warnings(warnings));
  return lines;
}

/** The latest barcode and weight enrichment of a load's products (F5, D78). */
export function enrichmentLines(report: EnrichmentReport, time: string): string[] {
  const E = STRINGS.catalog.enrichment;
  const lines: string[] = [E.checked(report.checked, report.listed, time)];
  const filled = report.barcode + report.grams + report.inventoryManagement;
  if (filled > 0) lines.push(E.filled(report.barcode, report.grams, report.inventoryManagement));
  else if (report.checked > 0) lines.push(E.none);
  if (report.priceDiffers > 0) lines.push(E.priceDiffers(report.priceDiffers));
  if (report.changed > 0) lines.push(E.changed(report.changed));
  if (report.replaced > 0) lines.push(E.replaced(report.replaced));
  if (report.notFound > 0) lines.push(E.notFound(report.notFound));
  if (report.failed > 0) lines.push(E.failed(report.failed));
  if (report.stop === 'products-failing' || report.stop === 'stopped-by-store') {
    lines.push(E.stop[report.stop]);
  }
  const settled = report.checked + report.replaced + report.notFound + report.failed;
  if (report.stop !== 'last-product' && settled < report.listed) {
    lines.push(E.unfinished(report.listed - settled));
  }
  return lines;
}
