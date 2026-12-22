// The one CSV writer (docs/DESIGN.md §8.2, D47): every CSV Store Scan writes goes through it, with
// one of two profiles — Shopify's import format, and the analysis format made for Excel.

/**
 * A cell: text as it is, or a plain decimal (`64.80`), which the semicolon setting writes with a
 * comma (D48). A decimal's digits are never recalculated (P1).
 */
export type Cell = string | { decimal: string };

export interface CsvProfile {
  /** Excel reads a UTF-8 file as UTF-8 only when it starts with a byte order mark. */
  bom: boolean;
  separator: ',' | ';';
  decimalComma: boolean;
  /** Cells a spreadsheet would run as a formula get a leading apostrophe. */
  formulaSafe: boolean;
}

/** Shopify's importer: no mark, and nothing changed — formula-like cells go to the report (B7). */
export const SHOPIFY_CSV: CsvProfile = {
  bom: false,
  separator: ',',
  decimalComma: false,
  formulaSafe: false,
};

/** The analysis profile, with the separator from the setting (F14): semicolons bring the comma. */
export function analysisProfile(separator: 'comma' | 'semicolon'): CsvProfile {
  return separator === 'semicolon'
    ? { bom: true, separator: ';', decimalComma: true, formulaSafe: true }
    : { bom: true, separator: ',', decimalComma: false, formulaSafe: true };
}

export const BYTE_ORDER_MARK = '\uFEFF';

/** Whether a spreadsheet would read the cell as a formula (§8.2). */
export const isFormulaLike = (text: string): boolean => /^[=+\-@\t\r]/.test(text);

function field(cell: Cell, profile: CsvProfile): string {
  let text: string;
  if (typeof cell === 'string') {
    text = profile.formulaSafe && isFormulaLike(cell) ? `'${cell}` : cell;
  } else {
    text = profile.decimalComma ? cell.decimal.replace('.', ',') : cell.decimal;
  }
  // RFC 4180: quote only what needs it, doubling the quotes inside.
  return text.includes('"') ||
    text.includes(profile.separator) ||
    text.includes('\n') ||
    text.includes('\r')
    ? `"${text.replaceAll('"', '""')}"`
    : text;
}

/** One row, ending with a line feed. */
export function csvRow(cells: readonly Cell[], profile: CsvProfile): string {
  return `${cells.map((cell) => field(cell, profile)).join(profile.separator)}\n`;
}
