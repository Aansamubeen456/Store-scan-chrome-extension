// What the import check found in a Shopify CSV (docs/DESIGN.md §8.5, V50), and how the job's row and
// the report say it. The checking itself is in `validate-part.ts`, which only the worker loads.
import source from '../../../vendor/upload-tool-core/SOURCE.json';
import { STRINGS } from '../../shared/strings';
import { noNames, type Named } from './named';
import type { PlacedCounts } from './placing';

/** The upload tool commit whose rules did the checking: the report names it (§8.5). */
export const VALIDATOR_COMMIT: string = source.commit;

/** One thing the validator found; the message can hold store text. */
export interface ImportFinding {
  /** From 1. */
  part: number;
  line?: number;
  handle?: string;
  message: string;
}

/** Every finding counted, the first of them kept. */
export interface Findings {
  count: number;
  found: ImportFinding[];
}

export interface ImportPart {
  products: number;
  bytes: number;
  /** One product too large for a file of its own: Shopify refuses this part (§8.1). */
  tooLarge: string | null;
  checked: boolean;
}

/** What only the Shopify CSV's report has to say (F8). */
export interface ImportCheck {
  parts: ImportPart[];
  errors: Findings;
  warnings: Findings;
  /** The same handle on two products, in any part: an import makes one product of them. */
  duplicateHandles: Named;
  moreOptions: Named;
  /** `handle: picture` for pictures over Shopify's size. */
  largeImages: Named;
  /** Cells a spreadsheet would run as a formula, as `handle: column`: written as they are (B7). */
  formulaLike: Named;
  /** `handle: address`, for what a description points to on the source store. */
  sourceLinks: Named;
  sourceImages: Named;
  /** Only when the file has a "Collection" column (F6). */
  placed?: PlacedCounts;
}

export const newImportCheck = (): ImportCheck => ({
  parts: [],
  errors: { count: 0, found: [] },
  warnings: { count: 0, found: [] },
  duplicateHandles: noNames(),
  moreOptions: noNames(),
  largeImages: noNames(),
  formulaLike: noNames(),
  sourceLinks: noNames(),
  sourceImages: noNames(),
});

/** What the check calls errors (V50): one for each line of `errorLines`. */
export const importErrors = (check: ImportCheck): number =>
  check.errors.count +
  check.duplicateHandles.count +
  check.parts.filter((part) => !part.checked).length +
  check.parts.filter((part) => part.tooLarge !== null).length;

/**
 * What needs the user's "Save anyway" before anything is saved: the errors, and what goes missing in
 * an import because it is over a limit of Shopify's (F8 "checked before export").
 */
export const importProblems = (check: ImportCheck): number =>
  importErrors(check) + check.moreOptions.count + check.largeImages.count;

export function findingLine(finding: ImportFinding, parts: number): string {
  const { part, line, handle, message } = finding;
  const where = STRINGS.export.check.where(parts > 1 ? part : null, line, handle);
  return where === '' ? message : `${where}: ${message}`;
}

/** The errors, worst first: a part nobody checked, one Shopify refuses, then row by row. */
export function errorLines(check: ImportCheck): string[] {
  const C = STRINGS.export.check;
  return [
    ...check.parts.flatMap((part, at) => (part.checked ? [] : [C.unchecked(at + 1)])),
    ...check.parts.flatMap((part, at) =>
      part.tooLarge === null ? [] : [C.tooLarge(at + 1, part.tooLarge)],
    ),
    ...check.duplicateHandles.names.map(C.duplicate),
    ...check.errors.found.map((finding) => findingLine(finding, check.parts.length)),
  ];
}

/** All the user is asked about before saving: the errors, then Shopify's limits. */
export function problemLines(check: ImportCheck): string[] {
  const C = STRINGS.export.check;
  return [
    ...errorLines(check),
    ...check.moreOptions.names.map(C.moreOptions),
    ...check.largeImages.names.map(C.largeImage),
  ];
}

/** The validator's warnings, which hold nothing back: shown in the export's row (V50). */
export const remarkLines = (check: ImportCheck): string[] =>
  check.warnings.found.map((finding) => findingLine(finding, check.parts.length));
