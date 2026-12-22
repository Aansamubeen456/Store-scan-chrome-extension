import { finding, type Finding } from '../findings';
import { acceptsFix, type AppliedFix, type FixSelection } from '../fixes';
import {
  COLUMN_BY_HEADER,
  COLUMNS,
  isKnownPassThroughHeader,
  parseMarketHeader,
  parseMetafieldHeader,
  type ColumnKey,
  type MetafieldColumn,
} from './columns';

export interface MappedColumn {
  index: number;
  /** Header text as written in the file. */
  header: string;
}

export interface HeaderMap {
  columns: Map<ColumnKey, MappedColumn>;
  metafields: Array<MetafieldColumn & { index: number }>;
  markets: Array<{ index: number; header: string; field: string; market: string }>;
  passThrough: MappedColumn[];
  unknown: MappedColumn[];
  findings: Finding[];
  applied: AppliedFix[];
  /** True when neither Title nor URL handle is present. */
  fatal: boolean;
}

const loose = (h: string) => h.trim().replace(/\s+/g, ' ').toLowerCase();

const LOOSE_INDEX = new Map(
  COLUMNS.flatMap((c) => [c.header, ...c.aliases].map((h) => [loose(h), c] as const)),
);

/** Maps the header row to known columns. Shopify headers are case-sensitive, so near-misses are flagged. */
export function mapHeaders(
  headers: readonly string[],
  opts: { fixes?: FixSelection } = {},
): HeaderMap {
  const out: HeaderMap = {
    columns: new Map(),
    metafields: [],
    markets: [],
    passThrough: [],
    unknown: [],
    findings: [],
    applied: [],
    fatal: false,
  };
  const legacyUsed: string[] = [];

  headers.forEach((header, index) => {
    if (header.trim() === '') {
      out.findings.push(
        finding('header.blank', 'warning', `Column ${index + 1} has no header; it was ignored.`),
      );
      return;
    }
    let def = COLUMN_BY_HEADER.get(header);
    if (!def) {
      const near = LOOSE_INDEX.get(loose(header));
      if (near) {
        def = near;
        const ruleId = 'header.case';
        if (acceptsFix(opts.fixes, ruleId)) {
          out.applied.push({
            ruleId,
            description: `Renamed header "${header}" to "${near.header}".`,
            column: header,
            from: header,
            to: near.header,
          });
        } else {
          out.findings.push(
            finding(
              ruleId,
              'warning',
              `Header "${header}" differs from Shopify's "${near.header}" in casing or spacing (Shopify headers are case-sensitive). It was read as "${near.header}".`,
              { column: header },
              {
                id: `${ruleId}:${index}`,
                label: `Rename to "${near.header}"`,
                patches: [{ kind: 'header', from: header, to: near.header }],
              },
            ),
          );
        }
      }
    }

    if (def) {
      if (def.header !== header && def.aliases.includes(header)) legacyUsed.push(header);
      const existing = out.columns.get(def.key);
      if (existing) {
        out.findings.push(
          finding(
            'header.duplicate',
            'error',
            `"${header}" (column ${index + 1}) duplicates "${existing.header}" (column ${existing.index + 1}); only the first is used.`,
            { column: header },
          ),
        );
        return;
      }
      out.columns.set(def.key, { index, header });
      return;
    }

    const mf = parseMetafieldHeader(header);
    if (mf) {
      out.metafields.push({ ...mf, index });
      return;
    }
    const market = parseMarketHeader(header);
    if (market) {
      out.markets.push({ index, header, ...market });
      return;
    }
    if (isKnownPassThroughHeader(header)) {
      out.passThrough.push({ index, header });
      return;
    }
    out.unknown.push({ index, header });
    out.findings.push(
      finding('header.unknown', 'warning', `Unknown column "${header}" was ignored.`, {
        column: header,
      }),
    );
  });

  if (legacyUsed.length) {
    out.findings.push(
      finding(
        'header.legacy',
        'info',
        `Legacy header names were read as their current equivalents: ${legacyUsed.join(', ')}.`,
      ),
    );
  }
  if (out.columns.has('barcodes') && out.columns.has('barcodeLegacy')) {
    out.findings.push(
      finding(
        'header.barcode-both',
        'error',
        `The file has both "${out.columns.get('barcodeLegacy')!.header}" and "${out.columns.get('barcodes')!.header}". Shopify rejects such files; keep only "Barcodes".`,
      ),
    );
  }
  if (out.markets.length) {
    out.findings.push(
      finding(
        'header.markets',
        'info',
        `Markets columns (${out.markets.map((m) => m.header).join(', ')}) are read but not written yet (Phase 2).`,
      ),
    );
  }
  if (!out.columns.has('handle') && !out.columns.has('title')) {
    out.fatal = true;
    out.findings.push(
      finding('header.required', 'error', 'The file needs a "URL handle" or a "Title" column.'),
    );
  }
  return out;
}
