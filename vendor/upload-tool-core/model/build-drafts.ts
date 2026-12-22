import { finding, type Finding } from '../findings';
import { acceptsFix, type AppliedFix, type FixSelection } from '../fixes';
import {
  OPTION_INDEXES,
  VARIANT_SIGNAL_KEYS,
  optionLinkedKey,
  optionNameKey,
  optionValueKey,
  type ColumnKey,
} from '../headers/columns';
import type { HeaderMap } from '../headers/map-headers';
import { cleanVal, isClearToken, parseHandle, slugify } from '../normalize/values';
import type { RawRow } from '../parse/parse-file';
import {
  ABSENT,
  PRODUCT_FIELDS,
  VARIANT_FIELDS,
  variantSignature,
  type Cell,
  type ImageDraft,
  type OptionDef,
  type ProductDraft,
  type ProductField,
  type VariantDraft,
  type VariantField,
} from './types';

export interface BuildResult {
  products: ProductDraft[];
  findings: Finding[];
  applied: AppliedFix[];
}

/** Reads one row through the header map. */
export class RowView {
  constructor(
    readonly row: RawRow,
    private readonly map: HeaderMap,
  ) {}

  get line(): number {
    return this.row.line;
  }

  cell(key: ColumnKey): Cell {
    const col = this.map.columns.get(key);
    if (!col) return ABSENT;
    return makeCell(this.row.cells[col.index] ?? '', this.row.line, col.header);
  }

  cellAt(index: number, header: string): Cell {
    return makeCell(this.row.cells[index] ?? '', this.row.line, header);
  }

  has(key: ColumnKey): boolean {
    return this.cell(key).state === 'value' || this.cell(key).state === 'clear';
  }
}

export function makeCell(raw: string, line: number, column: string): Cell {
  const value = cleanVal(raw);
  if (value === '') return { state: 'blank', raw, value: '', line, column };
  if (isClearToken(value)) return { state: 'clear', raw, value: '', line, column };
  return { state: 'value', raw, value, line, column };
}

const filled = (c: Cell) => c.state === 'value' || c.state === 'clear';

/**
 * Groups rows into products by handle (rows for one handle need not be
 * contiguous), picks product-level fields, options, variants and images.
 */
export function buildDrafts(
  rows: readonly RawRow[],
  map: HeaderMap,
  opts: { fixes?: FixSelection } = {},
): BuildResult {
  const findings: Finding[] = [];
  const applied: AppliedFix[] = [];
  const groups = new Map<
    string,
    { source: 'csv' | 'generated'; rows: RowView[]; contiguous: boolean }
  >();
  let lastKey: string | undefined;

  for (const raw of rows) {
    const view = new RowView(raw, map);
    const handleCell = view.cell('handle');
    const titleCell = view.cell('title');
    let key: string | undefined;
    let source: 'csv' | 'generated' = 'csv';

    if (handleCell.state === 'value') {
      const parsed = parseHandle(handleCell.value);
      if (parsed.ok) {
        key = parsed.value;
      } else {
        const ruleId = 'product.handle-invalid';
        const suggestion = parsed.suggestion;
        if (suggestion && acceptsFix(opts.fixes, ruleId)) {
          key = suggestion;
          applied.push({
            ruleId,
            description: `Handle "${handleCell.value}" → "${suggestion}"`,
            line: view.line,
            column: handleCell.column,
            from: handleCell.value,
            to: suggestion,
          });
        } else {
          // Capitals only: Shopify lower-cases handles, so group by the lower-case form.
          if (suggestion === handleCell.value.toLowerCase()) key = suggestion;
          findings.push(
            finding(
              ruleId,
              suggestion === handleCell.value.toLowerCase() ? 'warning' : 'error',
              parsed.message,
              { handle: key, line: view.line, column: handleCell.column },
              suggestion
                ? {
                    id: `${ruleId}:${view.line}`,
                    label: `Use "${suggestion}"`,
                    patches: [
                      {
                        kind: 'cell',
                        line: view.line,
                        column: handleCell.column,
                        from: handleCell.value,
                        to: suggestion,
                      },
                    ],
                  }
                : undefined,
            ),
          );
          if (!key) continue;
        }
      }
    } else if (handleCell.state === 'clear') {
      findings.push(
        finding('product.handle-clear', 'error', '{{CLEAR}} is not allowed in URL handle.', {
          line: view.line,
          column: handleCell.column,
        }),
      );
      continue;
    } else if (titleCell.state === 'value') {
      key = slugify(titleCell.value);
      source = 'generated';
      if (!key) {
        findings.push(
          finding(
            'product.handle-missing',
            'error',
            `No URL handle, and none can be made from the title "${titleCell.value}".`,
            { line: view.line },
          ),
        );
        continue;
      }
      // A row with a title starts a new product: never merge into an existing handle.
      if (groups.has(key)) {
        const base = key;
        let n = 2;
        while (groups.has(`${base}-${n}`)) n++;
        key = `${base}-${n}`;
        findings.push(
          finding(
            'product.handle-collision',
            'warning',
            `The title on line ${view.line} slugs to "${base}", which another product in this file already uses; "${key}" was used instead.`,
            { handle: key, line: view.line },
          ),
        );
      }
      const ruleId = 'product.handle-missing';
      const column = map.columns.get('handle')?.header ?? 'URL handle';
      findings.push(
        finding(
          ruleId,
          'warning',
          `No URL handle; "${key}" was generated from the title. A generated handle never matches an existing product.`,
          { handle: key, line: view.line, column },
          {
            id: `${ruleId}:${view.line}`,
            label: `Write "${key}" into the file`,
            patches: [{ kind: 'cell', line: view.line, column, from: '', to: key }],
          },
        ),
      );
    } else {
      // Neither handle nor title: an orphan variant/image row.
      const ruleId = 'row.no-handle';
      if (lastKey && acceptsFix(opts.fixes, ruleId)) {
        key = lastKey;
        source = groups.get(lastKey)!.source;
        applied.push({
          ruleId,
          description: `Line ${view.line} attached to "${lastKey}" (the product above it).`,
          line: view.line,
        });
      } else {
        findings.push(
          finding(
            ruleId,
            'error',
            `Line ${view.line} has no URL handle or title, so it belongs to no product; it was skipped.`,
            { line: view.line },
            lastKey
              ? {
                  id: `${ruleId}:${view.line}`,
                  label: `Attach to "${lastKey}" (the product above)`,
                  patches: [{ kind: 'attach-row', line: view.line, handle: lastKey }],
                }
              : undefined,
          ),
        );
        continue;
      }
    }

    const group = groups.get(key);
    if (group) {
      if (lastKey !== key) group.contiguous = false;
      group.rows.push(view);
    } else {
      groups.set(key, { source, rows: [view], contiguous: true });
    }
    lastKey = key;
  }

  const products: ProductDraft[] = [];
  for (const [handle, group] of groups) {
    products.push(buildProduct(handle, group.source, group.rows, group.contiguous, map, findings));
  }
  return { products, findings, applied };
}

function buildProduct(
  handle: string,
  handleSource: 'csv' | 'generated',
  rows: RowView[],
  contiguous: boolean,
  map: HeaderMap,
  findings: Finding[],
): ProductDraft {
  const first = rows[0]!;
  const lines = rows.map((r) => r.line);

  // Product-level fields: first filled value wins; later different values are flagged.
  const fields = {} as Record<ProductField, Cell>;
  for (const key of PRODUCT_FIELDS) {
    let chosen: Cell | undefined;
    for (const r of rows) {
      const c = r.cell(key);
      if (!filled(c)) continue;
      if (!chosen) {
        chosen = c;
      } else if (c.value !== chosen.value || c.state !== chosen.state) {
        findings.push(
          finding(
            'product.conflicting-value',
            'warning',
            `"${c.column}" is "${c.raw}" on line ${c.line} but "${chosen.raw}" on line ${chosen.line}; line ${chosen.line} is used.`,
            { handle, line: c.line, column: c.column },
          ),
        );
      }
    }
    fields[key] = chosen ?? first.cell(key);
  }

  // Options (names and "Linked To" are product-level).
  const options: OptionDef[] = [];
  for (const i of OPTION_INDEXES) {
    const nameCell = rows.map((r) => r.cell(optionNameKey(i))).find((c) => c.state === 'value');
    if (!nameCell) continue;
    const linked = rows.map((r) => r.cell(optionLinkedKey(i))).find((c) => c.state === 'value');
    const def: OptionDef = { index: i, name: nameCell.value, line: nameCell.line };
    if (linked) def.linkedTo = linked.value;
    options.push(def);
    for (const r of rows) {
      const c = r.cell(optionNameKey(i));
      if (c.state === 'value' && c.value.toLowerCase() !== nameCell.value.toLowerCase()) {
        findings.push(
          finding(
            'variant.option-name-conflict',
            'error',
            `Option${i} is named "${c.value}" on line ${c.line} but "${nameCell.value}" on line ${nameCell.line}.`,
            { handle, line: c.line, column: c.column },
          ),
        );
      }
    }
  }
  const defaultOnly = options.length === 0;

  const variants: VariantDraft[] = [];
  const images: ImageDraft[] = [];
  rows.forEach((r, i) => {
    const isVariantRow = i === 0 || VARIANT_SIGNAL_KEYS.some((k) => r.has(k));
    if (isVariantRow) {
      const missing: number[] = [];
      const optionCells = defaultOnly
        ? [r.cell('option1Value')]
        : options.map((o) => r.cell(optionValueKey(o.index)));
      const values = defaultOnly
        ? [{ name: 'Title', value: optionCells[0]!.value || 'Default Title' }]
        : options.map((o, pos) => {
            const v = optionCells[pos]!;
            if (v.state !== 'value') missing.push(o.index);
            return { name: o.name, value: v.value };
          });
      const vf = {} as Record<VariantField, Cell>;
      for (const key of VARIANT_FIELDS) vf[key] = r.cell(key);
      variants.push({
        line: r.line,
        options: values,
        optionCells,
        signature: variantSignature(values),
        missingOptionValues: missing,
        fields: vf,
      });
      if (vf.variantImageUrl.state === 'value') {
        images.push({
          line: r.line,
          url: vf.variantImageUrl.value,
          column: vf.variantImageUrl.column,
          source: 'variant',
        });
      }
    }
    const img = r.cell('imageUrl');
    if (img.state === 'value') {
      images.push({
        line: r.line,
        url: img.value,
        column: img.column,
        position: r.cell('imagePosition'),
        alt: r.cell('imageAlt'),
        source: 'product',
      });
    }
  });

  // Metafields and pass-through columns: product-level, first filled value.
  const metafields = map.metafields.map((mf) => {
    const cells = rows.map((r) => r.cellAt(mf.index, mf.header));
    const chosen = cells.find(filled) ?? cells[0]!;
    flagVariantLevelValues(cells, chosen, handle, findings);
    return { namespace: mf.namespace, key: mf.key, label: mf.label, cell: chosen };
  });
  const passThrough: Record<string, Cell> = {};
  for (const col of map.passThrough) {
    const cells = rows.map((r) => r.cellAt(col.index, col.header));
    const chosen = cells.find(filled) ?? cells[0]!;
    const differing = cells.filter((c) => filled(c) && c !== chosen && c.value !== chosen.value);
    if (differing.length) {
      findings.push(
        finding(
          'passthrough.variant-values',
          'info',
          `"${col.header}" differs per variant (lines ${differing.map((c) => c.line).join(', ')}). Google Shopping fields are not written yet (Phase 2).`,
          { handle, line: differing[0]!.line, column: col.header },
        ),
      );
    }
    passThrough[col.header] = chosen;
  }

  const productRow = rows.find((r) => filled(r.cell('title'))) ?? first;
  return {
    handle,
    handleSource,
    line: productRow.line,
    lines,
    contiguous,
    fields,
    options,
    defaultOnly,
    variants,
    images,
    metafields,
    passThrough,
  };
}

/** A product-level column (metafield, Google Shopping) filled with different values on variant rows. */
function flagVariantLevelValues(
  cells: Cell[],
  chosen: Cell,
  handle: string,
  findings: Finding[],
): void {
  const differing = cells.filter((c) => filled(c) && c !== chosen && c.value !== chosen.value);
  if (!differing.length) return;
  findings.push(
    finding(
      'metafield.variant-values',
      'warning',
      `"${chosen.column}" has different values on variant rows (lines ${differing.map((c) => c.line).join(', ')}). Shopify CSV doesn't support variant metafields; only line ${chosen.line}'s value is used.`,
      { handle, line: differing[0]!.line, column: chosen.column },
    ),
  );
}
