import { hasErrors, sortFindings, type Finding } from '../findings';
import { acceptsFix, type AppliedFix, type FixSelection } from '../fixes';
import { mapHeaders, type HeaderMap } from '../headers/map-headers';
import { buildDrafts } from '../model/build-drafts';
import type { ProductDraft } from '../model/types';
import { parseFile, type ParseOptions, type RawRow } from '../parse/parse-file';
import { DEFAULT_SETTINGS, runRules, type RunSettings, type StoreFacts } from '../rules';

export interface ValidateOptions extends ParseOptions {
  fixes?: FixSelection;
  settings?: Partial<RunSettings>;
  facts?: StoreFacts;
}

export interface ValidateResult {
  fatal: boolean;
  headers: string[];
  headerMap: HeaderMap | null;
  products: ProductDraft[];
  findings: Finding[];
  /** Every fix that was applied, in order. The uploaded bytes are never changed. */
  applied: AppliedFix[];
  /** Working copy of the rows after accepted fixes (for re-export / review). */
  rows: RawRow[];
}

const MAX_FIX_PASSES = 3;

/**
 * Offline validation: parse → map headers → build products → rules.
 * Accepted cell fixes are applied to a working copy of the rows and the
 * pipeline re-runs (up to 3 passes) so fixes are re-checked.
 */
export function validateFile(bytes: Uint8Array, opts: ValidateOptions = {}): ValidateResult {
  const settings: RunSettings = { ...DEFAULT_SETTINGS, ...opts.settings };
  const facts = opts.facts ?? {};
  const parsed = parseFile(bytes, opts);
  const applied: AppliedFix[] = [...parsed.applied];
  if (parsed.fatal) {
    return {
      fatal: true,
      headers: parsed.headers,
      headerMap: null,
      products: [],
      findings: sortFindings(parsed.findings),
      applied,
      rows: [],
    };
  }

  const headerMap = mapHeaders(parsed.headers, { fixes: opts.fixes });
  applied.push(...headerMap.applied);
  if (headerMap.fatal) {
    return {
      fatal: true,
      headers: parsed.headers,
      headerMap,
      products: [],
      findings: sortFindings([...parsed.findings, ...headerMap.findings]),
      applied,
      rows: parsed.rows,
    };
  }

  let rows = parsed.rows.map((r) => ({ line: r.line, cells: [...r.cells] }));
  let products: ProductDraft[] = [];
  let modelFindings: Finding[] = [];

  for (let pass = 1; pass <= MAX_FIX_PASSES; pass++) {
    const built = buildDrafts(rows, headerMap, { fixes: opts.fixes });
    if (pass === 1) applied.push(...built.applied);
    products = built.products;
    modelFindings = [...built.findings, ...runRules(products, { settings, facts })];

    const patches = acceptedCellPatches(modelFindings, opts.fixes);
    if (!patches.length || pass === MAX_FIX_PASSES) break;
    const result = applyCellPatches(rows, parsed.headers, patches);
    rows = result.rows;
    applied.push(...result.applied);
    if (!result.applied.length) break;
  }

  const findings = sortFindings([...parsed.findings, ...headerMap.findings, ...modelFindings]);
  return { fatal: false, headers: parsed.headers, headerMap, products, findings, applied, rows };
}

interface CellPatch {
  ruleId: string;
  line: number;
  column: string;
  from: string;
  to: string;
}

function acceptedCellPatches(
  findings: readonly Finding[],
  selection: FixSelection | undefined,
): CellPatch[] {
  const out: CellPatch[] = [];
  for (const f of findings) {
    if (!f.fix || !acceptsFix(selection, f.ruleId)) continue;
    for (const p of f.fix.patches) {
      if (p.kind === 'cell')
        out.push({ ruleId: f.ruleId, line: p.line, column: p.column, from: p.from, to: p.to });
    }
  }
  return out;
}

/** Applies cell patches whose cell still holds the expected text. */
export function applyCellPatches(
  rows: RawRow[],
  headers: readonly string[],
  patches: readonly CellPatch[],
): { rows: RawRow[]; applied: AppliedFix[] } {
  const byLine = new Map(rows.map((r) => [r.line, r]));
  const applied: AppliedFix[] = [];
  const next = rows.map((r) => ({ line: r.line, cells: [...r.cells] }));
  const nextByLine = new Map(next.map((r) => [r.line, r]));
  for (const p of patches) {
    const index = headers.indexOf(p.column);
    const row = nextByLine.get(p.line);
    if (index < 0 || !row || !byLine.has(p.line)) continue;
    if ((row.cells[index] ?? '') !== p.from && (row.cells[index] ?? '').trim() !== p.from.trim())
      continue;
    row.cells[index] = p.to;
    applied.push({
      ruleId: p.ruleId,
      description: `Line ${p.line}, "${p.column}": "${p.from.trim()}" → "${p.to}"`,
      line: p.line,
      column: p.column,
      from: p.from,
      to: p.to,
    });
  }
  return { rows: next, applied };
}

export { hasErrors };
