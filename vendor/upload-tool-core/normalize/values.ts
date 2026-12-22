/**
 * Cell value parsers. Each returns `{ ok: true, value }` or
 * `{ ok: false, message, suggestion? }`. A suggestion is the corrected cell
 * text, offered as an auto-fix; it is never applied silently.
 */

export const CLEAR_TOKEN = '{{CLEAR}}';

export type Parsed<T> =
  { ok: true; value: T; warnings?: string[] } | { ok: false; message: string; suggestion?: string };

const ok = <T>(value: T, warnings?: string[]): Parsed<T> =>
  warnings?.length ? { ok: true, value, warnings } : { ok: true, value };
const bad = <T>(message: string, suggestion?: string): Parsed<T> =>
  suggestion === undefined ? { ok: false, message } : { ok: false, message, suggestion };

/** Trims and treats the literal "nan" (pandas exports) as empty. */
export function cleanVal(raw: string | undefined | null): string {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  return s.toLowerCase() === 'nan' ? '' : s;
}

export function isClearToken(v: string): boolean {
  return cleanVal(v).toUpperCase() === CLEAR_TOKEN;
}

export function parseBool(v: string): Parsed<boolean> {
  const s = cleanVal(v).toLowerCase();
  if (['true', 'yes', '1', 'y'].includes(s)) return ok(true);
  if (['false', 'no', '0', 'n'].includes(s)) return ok(false);
  return bad(`"${v}" is not TRUE or FALSE.`);
}

export type ProductStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
export function parseStatus(v: string): Parsed<ProductStatus> {
  const s = cleanVal(v).toUpperCase();
  if (s === 'ACTIVE' || s === 'DRAFT' || s === 'ARCHIVED') return ok(s);
  return bad(`Status "${v}" must be active, draft or archived.`);
}

const PLAIN_NUMBER = /^\d+(\.\d+)?$/;

function formatMoney(n: number, original: string): string {
  const decimals = original.includes('.') ? original.split('.')[1]!.length : 0;
  return decimals > 2 ? original : n.toFixed(2);
}

/**
 * Money: digits with an optional decimal point, no currency or separators.
 * Recognizes Excel damage and suggests the fix.
 */
export function parseMoney(v: string): Parsed<string> {
  const s = cleanVal(v);
  if (PLAIN_NUMBER.test(s)) return ok(formatMoney(Number(s), s));
  if (/^-\d/.test(s)) return bad(`Price "${s}" is negative.`);
  if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(s)) {
    const n = Number(s);
    return bad(
      `"${s}" is in scientific notation (Excel). Format the column as text or number.`,
      Number.isFinite(n) ? String(n) : undefined,
    );
  }
  // Currency symbols / codes: "Rs 1,299.50", "$19.99", "19.99 PKR"
  const stripped = s.replace(/[^\d.,]/g, '');
  if (stripped !== s && stripped !== '') {
    const inner = parseMoney(stripped);
    return bad(
      `"${s}" contains currency text or symbols; use numbers only.`,
      inner.ok ? inner.value : inner.suggestion,
    );
  }
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    const fixed = s.replace(/,/g, '');
    return bad(
      `"${s}" uses a thousands separator; use numbers only.`,
      formatMoney(Number(fixed), fixed),
    );
  }
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) {
    const fixed = s.replace(/\./g, '').replace(',', '.');
    return bad(
      `"${s}" uses European number format; use a decimal point.`,
      formatMoney(Number(fixed), fixed),
    );
  }
  if (/^\d+,\d{1,2}$/.test(s)) {
    const fixed = s.replace(',', '.');
    return bad(
      `"${s}" uses a decimal comma; use a decimal point.`,
      formatMoney(Number(fixed), fixed),
    );
  }
  return bad(`"${s}" is not a valid amount.`);
}

export function parseInteger(v: string, label = 'Value'): Parsed<number> {
  const s = cleanVal(v);
  if (/^-?\d+$/.test(s)) return ok(Number(s));
  if (/^-?\d+\.0+$/.test(s)) return bad(`${label} "${s}" has decimals.`, s.replace(/\.0+$/, ''));
  if (/^-?\d+\.\d+$/.test(s))
    return bad(`${label} "${s}" must be a whole number.`, String(Math.round(Number(s))));
  if (/^\d+(\.\d+)?e[+-]?\d+$/i.test(s))
    return bad(`${label} "${s}" is in scientific notation (Excel).`, String(Number(s)));
  return bad(`${label} "${s}" is not a whole number.`);
}

/** Weight in whole grams. A small decimal is probably kilograms. */
export function parseGrams(v: string): Parsed<number> {
  const s = cleanVal(v);
  if (/^\d+$/.test(s)) return ok(Number(s));
  if (/^\d+\.\d+$/.test(s)) {
    const n = Number(s);
    const kgHint = n < 50 ? ` If it is in kilograms, use ${Math.round(n * 1000)}.` : '';
    return bad(
      `Weight "${s}" must be whole grams.${kgHint}`,
      String(n < 50 ? Math.round(n * 1000) : Math.round(n)),
    );
  }
  const unit = /^(\d+(?:\.\d+)?)\s*(kg|g|lb|lbs|oz)$/i.exec(s);
  if (unit) {
    const n = Number(unit[1]);
    const factors: Record<string, number> = {
      kg: 1000,
      g: 1,
      lb: 453.592,
      lbs: 453.592,
      oz: 28.3495,
    };
    return bad(
      `Weight "${s}" must be a number of grams without a unit.`,
      String(Math.round(n * (factors[unit[2]!.toLowerCase()] ?? 1))),
    );
  }
  return bad(`Weight "${s}" must be whole grams.`);
}

export const INVENTORY_TRACKERS = ['shopify', 'shipwire', 'amazon_marketplace_web'] as const;
export const WEIGHT_UNITS = ['g', 'kg', 'lb', 'oz'] as const;
export const DIMENSION_UNITS = ['cm', 'in'] as const;

export function parseEnum<T extends string>(
  v: string,
  allowed: readonly T[],
  label: string,
): Parsed<T> {
  const s = cleanVal(v).toLowerCase() as T;
  return allowed.includes(s)
    ? ok(s)
    : bad(`${label} "${v}" must be one of: ${allowed.join(', ')}.`);
}

export type InventoryPolicy = 'DENY' | 'CONTINUE';
export function parseInventoryPolicy(v: string): Parsed<InventoryPolicy> {
  const s = cleanVal(v).toLowerCase();
  if (s === 'deny' || s === 'false') return ok('DENY');
  if (s === 'continue' || s === 'true') return ok('CONTINUE');
  return bad(`"${v}" must be deny or continue.`);
}

// ---------------------------------------------------------------------------
// Barcodes: up to 20, ";"-separated, optional "type:" prefix, escapes \\ \; \:

export type BarcodeType = 'ean' | 'upc' | 'isbn' | 'gtin' | 'jan' | 'itf' | 'custom';
export interface Barcode {
  type?: BarcodeType;
  value: string;
}

const BARCODE_TYPES = new Set<string>(['ean', 'upc', 'isbn', 'gtin', 'jan', 'itf', 'custom']);

/** Splits on unescaped `;` and the first unescaped `:` per item; unescapes. */
function splitBarcodes(s: string): Array<{ prefix?: string; value: string }> {
  const items: Array<{ prefix?: string; value: string }> = [];
  let cur = '';
  let prefix: string | undefined;
  const push = () =>
    items.push(prefix === undefined ? { value: cur.trim() } : { prefix, value: cur.trim() });
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '\\' && i + 1 < s.length) {
      cur += s[++i];
    } else if (c === ';') {
      push();
      cur = '';
      prefix = undefined;
    } else if (c === ':' && prefix === undefined && BARCODE_TYPES.has(cur.trim().toLowerCase())) {
      prefix = cur.trim().toLowerCase();
      cur = '';
    } else {
      cur += c;
    }
  }
  push();
  return items.filter((it) => it.value !== '' || it.prefix !== undefined);
}

/** GS1 mod-10 check digit (EAN-8/13, UPC-A, GTIN-14, ISBN-13). */
export function gs1CheckDigitOk(digits: string): boolean {
  if (!/^\d{8,14}$/.test(digits)) return false;
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1));
}

function isbn10Ok(s: string): boolean {
  if (!/^\d{9}[\dX]$/i.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (s[i]!.toUpperCase() === 'X' ? 10 : Number(s[i])) * (10 - i);
  return sum % 11 === 0;
}

export function parseBarcodes(v: string): Parsed<Barcode[]> {
  const s = cleanVal(v);
  if (/^\d(\.\d+)?e\+\d+$/i.test(s)) {
    return bad(
      `Barcode "${s}" is in scientific notation (Excel); the digits are lost. Re-export with the column formatted as text.`,
    );
  }
  const items = splitBarcodes(s);
  if (items.length > 20) return bad(`${items.length} barcodes; a variant can have at most 20.`);
  const warnings: string[] = [];
  const out: Barcode[] = [];
  for (const { prefix, value } of items) {
    const type = prefix as BarcodeType | undefined;
    const digits = value.replace(/[\s-]/g, '');
    if (type === 'ean' || type === 'upc' || type === 'gtin' || type === 'jan') {
      if (!/^\d+$/.test(digits))
        return bad(`${type.toUpperCase()} "${value}" must contain digits only.`);
      if (!gs1CheckDigitOk(digits))
        warnings.push(`${type.toUpperCase()} "${value}" has an invalid check digit or length.`);
    } else if (type === 'isbn') {
      const okIsbn =
        digits.length === 13 ? /^97[89]/.test(digits) && gs1CheckDigitOk(digits) : isbn10Ok(digits);
      if (!okIsbn) warnings.push(`ISBN "${value}" has an invalid check digit or length.`);
    } else if (!type && /^\d{11}$/.test(digits) && gs1CheckDigitOk('0' + digits)) {
      warnings.push(
        `Barcode "${value}" looks like a UPC/EAN that lost its leading zero (Excel); did you mean "0${digits}"?`,
      );
    }
    out.push(type ? { type, value } : { value });
  }
  return ok(out, warnings);
}

// ---------------------------------------------------------------------------
// Tags and handles

/** Comma-separated tags, trimmed, de-duplicated case-insensitively (first casing wins). */
export function parseTags(v: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of cleanVal(v).split(',')) {
    const tag = t.trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

export function slugify(s: string): string {
  return cleanVal(s)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 255)
    .replace(/-+$/, '');
}

export const HANDLE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function parseHandle(v: string): Parsed<string> {
  const s = cleanVal(v);
  if (HANDLE_RE.test(s)) return ok(s);
  const lower = s.toLowerCase();
  if (HANDLE_RE.test(lower))
    return bad(
      `URL handle "${s}" has capital letters; Shopify stores handles in lower case.`,
      lower,
    );
  const slug = slugify(s);
  return bad(`URL handle "${s}" may only contain letters, numbers and dashes.`, slug || undefined);
}
