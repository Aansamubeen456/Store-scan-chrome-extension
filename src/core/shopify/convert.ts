// What every product converter shares (docs/DESIGN.md §6, "one converter per source", §6.2). Every
// field is optional except a product's id and handle and a variant's id (§6.7); a value of the
// wrong type is left out and counted, never corrected (P1); nothing is shortened (D38).
import type { ProductRecord } from '../catalog/record';
import { exactId } from '../net/json';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const own = (value: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(value, key) ? value[key] : undefined;

export function setIf<T extends object, K extends keyof T>(
  target: T,
  key: K,
  value: T[K] | undefined,
): void {
  if (value !== undefined) target[key] = value;
}

/** Why a value was left out, counted for the job (§6). */
export type ProductWarning =
  | 'product-without-id'
  /** A collection listed without an id or a handle (F6): left out, counted. */
  | 'collection-without-id'
  | 'variant-without-id'
  | 'price-not-decimal'
  | 'grams-out-of-range'
  /**
   * GraphQL: a weight in pounds or ounces, or in grams with decimals. Shopify's own rounding to
   * whole grams can't be repeated, so it stays blank — counted, so the report says so (V238).
   */
  | 'weight-not-grams'
  | 'wrong-type'
  /** GraphQL: a price in another currency than the job's; the product stays out (§6.3). */
  | 'other-currency';

export type Warnings = Partial<Record<ProductWarning, number>>;

export interface ConvertedProduct {
  record: ProductRecord;
  /** Exactly 250 variants: Shopify may have cut the rest, without saying so (F5 step 2b). */
  variantsMayBeCut: boolean;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** An exact decimal string, as money is kept (§6). */
export const isDecimal = (value: unknown): value is string =>
  typeof value === 'string' && DECIMAL.test(value);

/** How `.js` integer prices are written (§6.2): two decimals, or none for a zero-decimal currency. */
export type PriceStyle = 'two-decimals' | 'whole';

/**
 * A `.js` price — an integer, 100 × the `products.json` price in every currency (spike 13) — as an
 * exact decimal string, divided on its digits and never in floating point (§6.2).
 */
export function fromMinorUnits(value: number, style: PriceStyle): string | undefined {
  if (!Number.isSafeInteger(value) || value < 0) return undefined;
  const digits = String(value).padStart(3, '0');
  const whole = digits.slice(0, -2);
  const cents = digits.slice(-2);
  // A price that isn't whole keeps its cents, whatever the style: nothing is rounded away.
  if (style === 'whole' && cents === '00') return whole;
  return `${whole}.${cents}`;
}

/**
 * A Storefront API amount (V253) — a decimal written as short as it can be (`"120.0"`, `"1500.0"`
 * in JPY) — with two decimals, as a `.js` price is when no `products.json` page says otherwise (§6.2):
 * zeros are only added, never a digit taken away, so the amount stays the same.
 */
export function withTwoDecimals(amount: string): string {
  const [whole, fraction = ''] = amount.split('.');
  return fraction.length >= 2 ? amount : `${whole ?? ''}.${fraction.padEnd(2, '0')}`;
}

export class Reader {
  readonly warnings: Warnings = {};

  warn(kind: ProductWarning): void {
    this.warnings[kind] = (this.warnings[kind] ?? 0) + 1;
  }

  /** A string, or left out; another type is counted. */
  text(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') return value;
    this.warn('wrong-type');
    return undefined;
  }

  bool(value: unknown): boolean | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'boolean') return value;
    this.warn('wrong-type');
    return undefined;
  }

  /** A whole number from 0 up, or left out. */
  count(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
    this.warn('wrong-type');
    return undefined;
  }

  /** Grams: a whole number from 0 up, or left out with its own warning (§6). */
  grams(value: unknown): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
    this.warn('grams-out-of-range');
    return undefined;
  }

  /** Money stays the exact decimal string (§6); `null` (no compare-at price) is simply absent. */
  money(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (isDecimal(value)) return value;
    this.warn('price-not-decimal');
    return undefined;
  }

  /** A `.js` integer price, written as `products.json` writes that currency (§6.2). */
  minorUnits(value: unknown, style: PriceStyle): string | undefined {
    if (value === undefined || value === null) return undefined;
    const money = typeof value === 'number' ? fromMinorUnits(value, style) : undefined;
    if (money === undefined) this.warn('price-not-decimal');
    return money;
  }

  id(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    const id = exactId(value);
    if (id === undefined) this.warn('wrong-type');
    return id;
  }

  ids(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item: unknown) => {
      const id = this.id(item);
      return id === undefined ? [] : [id];
    });
  }

  /** Strings only, in order; anything else in the list is dropped. */
  strings(value: unknown): string[] {
    return Array.isArray(value)
      ? value.flatMap((item: unknown) => (typeof item === 'string' ? [item] : []))
      : [];
  }

  /** Tags arrive as an array; older answers write one comma-separated string. */
  tags(value: unknown): string[] {
    if (Array.isArray(value)) return this.strings(value);
    if (typeof value === 'string') {
      return value
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => tag !== '');
    }
    return [];
  }
}

/** The elements of an array field, or none. */
export const list = (raw: Record<string, unknown>, key: string): unknown[] => {
  const value = own(raw, key);
  return Array.isArray(value) ? (value as unknown[]) : [];
};
