import { parse } from 'csv-parse/sync';
import { finding, type Finding } from '../findings';
import { acceptsFix, type AppliedFix, type FixSelection } from '../fixes';

/** Shopify's importer rejects product CSVs over 15 MB. */
export const SHOPIFY_MAX_CSV_BYTES = 15 * 1024 * 1024;

export interface ParseOptions {
  /** Hard cap for this tool (default 50 MB). Files over 15 MB only get a warning. */
  maxBytes?: number;
  fixes?: FixSelection;
}

export interface RawRow {
  /** File line where the record starts (header = line 1). */
  line: number;
  /** Cell values aligned with `headers` (missing cells are ''). */
  cells: string[];
}

export interface ParsedFile {
  headers: string[];
  rows: RawRow[];
  delimiter: ',' | ';' | '\t';
  findings: Finding[];
  applied: AppliedFix[];
  /** True when the file can't be used at all (encoding, empty, unparseable). */
  fatal: boolean;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];

function startsWith(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((b, i) => bytes[i] === b);
}

/**
 * Curly quotes used as CSV quoting, e.g. `…,“Soft, breathable”,…`. Only pairs
 * that sit on field boundaries AND wrap a delimiter or line break count, so
 * curly quotes that are part of the text (`Physical Product “The Band” T-Shirt`)
 * are never touched.
 */
function findSmartQuoteQuoting(text: string, delimiter: string): RegExp {
  const d = delimiter === '\t' ? '\\t' : delimiter;
  return new RegExp(`(^|[${d}])[“”]([^“”"]*?)[“”](?=[${d}]|\\r?\\n|$)`, 'g');
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function detectDelimiter(headerLine: string): ',' | ';' | '\t' {
  const count = (c: string) => headerLine.split(c).length - 1;
  const counts = { ',': count(','), ';': count(';'), '\t': count('\t') } as const;
  if (counts[';'] > counts[','] && counts[';'] >= counts['\t']) return ';';
  if (counts['\t'] > counts[','] && counts['\t'] > counts[';']) return '\t';
  return ',';
}

/**
 * Bytes → header + rows, with file-level findings. Never throws for bad input:
 * problems are findings, and `fatal` says whether anything could be read.
 */
export function parseFile(bytes: Uint8Array, opts: ParseOptions = {}): ParsedFile {
  const findings: Finding[] = [];
  const applied: AppliedFix[] = [];
  const maxBytes = opts.maxBytes ?? 50 * 1024 * 1024;
  const fail = (ruleId: string, message: string): ParsedFile => ({
    headers: [],
    rows: [],
    delimiter: ',',
    findings: [...findings, finding(ruleId, 'error', message)],
    applied,
    fatal: true,
  });

  if (bytes.length === 0) return fail('file.empty', 'The file is empty.');
  if (bytes.length > maxBytes) {
    return fail(
      'file.size',
      `The file is ${(bytes.length / 1048576).toFixed(1)} MB; this tool's limit is ${(maxBytes / 1048576).toFixed(0)} MB.`,
    );
  }
  if (bytes.length > SHOPIFY_MAX_CSV_BYTES) {
    findings.push(
      finding(
        'file.size',
        'warning',
        `The file is ${(bytes.length / 1048576).toFixed(1)} MB. Shopify's own importer accepts at most 15 MB; this tool can still process it, and an export can be split into parts.`,
      ),
    );
  }

  // 1. Encoding
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) {
    return fail('file.encoding', 'The file is UTF-16. Re-save it as "CSV UTF-8".');
  }
  let body = bytes;
  if (startsWith(bytes, UTF8_BOM)) {
    body = bytes.subarray(3);
    findings.push(
      finding(
        'file.bom',
        'info',
        'The file starts with a UTF-8 byte-order mark (BOM); it was ignored.',
      ),
    );
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return fail(
      'file.encoding',
      'The file is not valid UTF-8 (often an Excel "CSV" export in Windows-1252). Re-save it as "CSV UTF-8" and upload again.',
    );
  }

  // 2. Line endings
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const cr = (text.match(/\r(?!\n)/g) ?? []).length;
  if (crlf && lf) {
    findings.push(
      finding(
        'file.line-endings',
        'warning',
        `Mixed line endings (${crlf} CRLF, ${lf} LF). Shopify expects LF; they were read as-is.`,
      ),
    );
  } else if (crlf) {
    findings.push(
      finding(
        'file.line-endings',
        'info',
        'Windows (CRLF) line endings. Shopify expects LF; they were read as-is.',
      ),
    );
  }
  if (cr) {
    findings.push(
      finding(
        'file.line-endings',
        'warning',
        `${cr} old Mac (CR-only) line break(s); they were treated as line breaks.`,
      ),
    );
    text = text.replace(/\r(?!\n)/g, '\n');
  }

  // 3. Delimiter (from the header line)
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = detectDelimiter(firstLine);
  if (delimiter !== ',') {
    findings.push(
      finding(
        'file.delimiter',
        'warning',
        `The file is ${delimiter === ';' ? 'semicolon' : 'tab'}-delimited. Shopify's importer needs commas; it was parsed with "${delimiter === '\t' ? '\\t' : delimiter}".`,
      ),
    );
  }

  // 4. Curly quotes used as CSV quoting (breaks column alignment)
  const smartRe = findSmartQuoteQuoting(text, delimiter);
  const smartHits = [...text.matchAll(smartRe)].filter((m) => /[,;\t\n]/.test(m[2] ?? ''));
  if (smartHits.length) {
    const lines = [...new Set(smartHits.map((m) => lineOf(text, m.index ?? 0)))];
    const ruleId = 'file.smart-quote-quoting';
    if (acceptsFix(opts.fixes, ruleId)) {
      text = text.replace(smartRe, (whole, lead: string, inner: string) =>
        /[,;\t\n]/.test(inner) ? `${lead}"${inner}"` : whole,
      );
      applied.push({
        ruleId,
        description: `Replaced curly quotes used as CSV quoting with straight quotes on line(s) ${lines.join(', ')}.`,
      });
      findings.push(
        finding(
          ruleId,
          'info',
          `Curly quotes used as CSV quoting were replaced with straight quotes (line ${lines.join(', ')}).`,
        ),
      );
    } else {
      findings.push(
        finding(
          ruleId,
          'error',
          `Curly quotes (“ ”) are used to quote a cell that contains a comma or line break, so its columns shift (line ${lines.join(', ')}).`,
          { line: lines[0] },
          {
            id: `${ruleId}:file`,
            label: 'Replace the curly quotes that wrap cells with straight quotes',
            patches: [{ kind: 'text', description: 'Curly quotes on field boundaries → "' }],
          },
        ),
      );
    }
  }

  // 5. Parse
  let records: Array<{ record: string[]; info: { lines: number } }>;
  try {
    records = parse(text, {
      delimiter,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: false,
      info: true,
    }) as unknown as Array<{ record: string[]; info: { lines: number } }>;
  } catch (err) {
    const e = err as { message?: string; lines?: number };
    return fail(
      'file.parse',
      `The CSV could not be read${typeof e.lines === 'number' ? ` near line ${e.lines}` : ''}: ${e.message ?? String(err)}`,
    );
  }

  // Start line of each record = end line of the previous record + 1.
  let prevEnd = 0;
  const withLines = records.map(({ record, info }) => {
    const start = prevEnd + 1;
    prevEnd = info.lines;
    return { line: start, cells: record };
  });
  const nonEmpty = withLines.filter((r) => r.cells.some((c) => c.trim() !== ''));
  const header = nonEmpty.shift();
  if (!header) return fail('file.empty', 'The file has no header row.');
  if (header.line !== 1) {
    findings.push(
      finding(
        'file.leading-blank-lines',
        'warning',
        `The header row is on line ${header.line}; the lines above it are blank.`,
      ),
    );
  }
  if (nonEmpty.length === 0)
    return fail('file.empty', 'The file has a header row but no data rows.');

  const headers = header.cells;
  const rows: RawRow[] = nonEmpty.map(({ line, cells }) => {
    if (cells.length > headers.length && cells.slice(headers.length).some((c) => c.trim() !== '')) {
      findings.push(
        finding(
          'file.ragged-row',
          'warning',
          `Line ${line} has ${cells.length} cells but the header has ${headers.length}; the extra cells were ignored.`,
          { line },
        ),
      );
    }
    const aligned = headers.map((_, i) => cells[i] ?? '');
    return { line, cells: aligned };
  });

  return { headers, rows, delimiter, findings, applied, fatal: false };
}
