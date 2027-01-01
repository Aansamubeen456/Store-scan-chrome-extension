// What a load's report says, in words (SRS P2, F5): one list for the panel, the export dialog and
// the export's own report, so the three never disagree (F8 acceptance).
import { STRINGS } from '../../shared/strings';
import type { BeyondReport } from './beyond';
import { nothingMissed, type SitemapCheck } from './check';
import { isListComplete, type CollectionsListReport } from './collections';
import type { EnrichmentReport } from './enrich';
import { countDiffers, isComplete, type CatalogReport, type FailedPage } from './load';
import type { MembershipReport } from './membership';

/** The pages that couldn't be read, those with the same reason together (P2). */
function failedPagesLine(failed: readonly FailedPage[]): string {
  const C = STRINGS.catalog;
  const pagesOf = new Map<string, number[]>();
  for (const { page, reason } of failed) {
    const words = C.pageFailure[reason];
    pagesOf.set(words, [...(pagesOf.get(words) ?? []), page]);
  }
  return C.failedPages([...pagesOf]);
}

/** Whether anything is known of the products past 25,000: how many, or that nobody can say. */
const lookedBeyond = (beyond: BeyondReport | undefined): beyond is BeyondReport =>
  beyond !== undefined &&
  (beyond.done || beyond.missing !== null || beyond.fromCollections + beyond.fromProducts > 0);

/** What a check against the store's sitemap found (F5 step 7), and what was read since. */
function checkLines(check: SitemapCheck, complete: boolean): string[] {
  const K = STRINGS.catalog.check;
  const lines: string[] = [];
  if (check.missing > 0) lines.push(K.missing(check.missing, check.named));
  // A complete load's own line says it (`completeLine`).
  else if (nothingMissed(check) && !complete) lines.push(K.none);
  if (check.added > 0) lines.push(K.added(check.added));
  if (check.known > 0) lines.push(K.known(check.known));
  if (check.gone > 0) lines.push(K.gone(check.gone));
  if (check.failedFiles > 0) lines.push(STRINGS.catalog.failedFiles(check.failedFiles));
  return lines;
}

/** Why a complete load is: its list was read whole, or the store's sitemap names nothing more. */
export const completeLine = ({ check }: CatalogReport): string =>
  nothingMissed(check) ? STRINGS.catalog.check.complete : STRINGS.catalog.complete;

/**
 * Products past 25,000 (F5-FB): what was read of them and how, and what is still missing — which a later
 * check of the load says instead (`checked`).
 */
function beyondLines(beyond: BeyondReport, checked: boolean): string[] {
  const B = STRINGS.catalog.beyond;
  const { listed, fromCollections, fromProducts, missing, named, done } = beyond;
  const lines: string[] = [];
  if (fromCollections + fromProducts > 0) lines.push(B.read(fromCollections, fromProducts));
  if (checked) return lines;
  if (missing === 0) {
    if (done) lines.push(B.all);
  } else if (missing !== null) {
    lines.push(B.missing(missing, named));
  } else if (listed === null) {
    lines.push(B.unknown);
  }
  if (beyond.failedFiles > 0) lines.push(STRINGS.catalog.failedFiles(beyond.failedFiles));
  if (missing !== 0 && beyond.collectionsUnread > 0) {
    lines.push(B.collectionsUnread(beyond.collectionsUnread));
  }
  return lines;
}

/** What a load's report has to say beyond its count; empty when nothing is missing or odd. */
export function catalogLines(report: CatalogReport, currency: string | null): string[] {
  const C = STRINGS.catalog;
  const lines: string[] = [];
  if (report.listed !== undefined) lines.push(C.listed(report.listed));
  if (report.emptyButReported && report.reported !== null) {
    lines.push(C.emptyButReported(report.reported));
  } else if (report.received === 0 && isComplete(report)) {
    // Only when nothing went missing: a file or product that couldn't be read may have been one.
    lines.push(C.noProducts);
  }
  if (countDiffers(report)) {
    // Complete by the sitemap, it may have pages that weren't read.
    lines.push(nothingMissed(report.check) ? C.check.countDiffers : C.countDiffers);
  }
  if (report.stop === 'ignored-paging') {
    lines.push(C.stop['ignored-paging'](report.received));
  } else if (report.stop === 'page-cap' && lookedBeyond(report.beyond)) {
    lines.push(C.beyond.limit, ...beyondLines(report.beyond, report.check !== undefined));
  } else if (report.stop !== null && report.stop !== 'last-page') {
    lines.push(C.stop[report.stop]);
  }
  if (report.failedPages.length > 0) {
    lines.push(failedPagesLine(report.failedPages));
  }
  if (report.check !== undefined) lines.push(...checkLines(report.check, isComplete(report)));
  if ((report.variantsRead ?? 0) > 0) lines.push(C.variantsRead(report.variantsRead ?? 0));
  if (report.variantsMayBeCut.length > 0) {
    lines.push(C.variantsCut(report.variantsMayBeCut.length));
  }
  if ((report.failedFiles ?? 0) > 0) lines.push(C.failedFiles(report.failedFiles ?? 0));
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

/** What a collection list's report has to say beyond its count (F6 step 1). */
export function listLines(report: CollectionsListReport): string[] {
  const C = STRINGS.collections;
  const lines: string[] = [];
  if (report.received === 0 && report.stop === 'last-page') lines.push(C.none);
  if (isListComplete(report) && report.reported !== null && report.reported !== report.received) {
    lines.push(C.countDiffers);
  }
  if (report.stop === 'ignored-paging') {
    lines.push(C.stop['ignored-paging'](report.received));
  } else if (report.stop !== null && report.stop !== 'last-page') {
    const line = C.stop[report.stop];
    if (line !== '') lines.push(line);
  }
  if (report.failedPages.length > 0) {
    lines.push(failedPagesLine(report.failedPages));
  }
  const warnings = Object.values(report.warnings).reduce((sum, n) => sum + (n ?? 0), 0);
  if (warnings > 0) lines.push(STRINGS.catalog.warnings(warnings));
  return lines;
}

/** What a membership run found (F6 step 4): read, not published, gaps, and why it stopped. */
export function membershipLines(report: MembershipReport): string[] {
  const C = STRINGS.collections;
  const lines: string[] = [];
  if (report.done) {
    lines.push(C.membershipRead(report.read, report.collections - report.notPublished));
  }
  lines.push(C.membershipMembers(report.members));
  if (report.notPublished > 0) lines.push(C.membershipNotPublished(report.notPublished));
  if (report.gaps.length > 0) lines.push(C.membershipGaps(report.gaps.map((gap) => gap.handle)));
  if (report.notReached > 0) lines.push(C.membershipNotReached(report.notReached));
  if (report.stop !== null) lines.push(C.membershipStop[report.stop]);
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
  if (report.stop !== null && report.stop !== 'last-product') lines.push(E.stop[report.stop]);
  const settled = report.checked + report.replaced + report.notFound + report.failed;
  if (report.stop !== 'last-product' && settled < report.listed) {
    lines.push(E.unfinished(report.listed - settled));
  }
  return lines;
}
