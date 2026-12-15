// JSON with exact ids (docs/DESIGN.md §6.2, D39). Shopify ids are integers that can pass 2^53, where
// `JSON.parse` silently rounds them before any converter sees them. Its source-text reviver (Chrome
// 114+, Node 21+) shows the number as written, so an integer too large to be exact is kept as its
// decimal string. Every other value is left as `JSON.parse` makes it.

type Reviver = (
  this: unknown,
  key: string,
  value: unknown,
  context?: { source?: string },
) => unknown;

const INTEGER = /^-?\d+$/;

const exactIntegers: Reviver = (_key, value, context) => {
  if (typeof value !== 'number' || Number.isSafeInteger(value)) return value;
  const source = context?.source;
  return typeof source === 'string' && INTEGER.test(source) ? source : value;
};

/** `JSON.parse`, keeping integers past 2^53 as exact decimal strings. Throws like `JSON.parse`. */
export function parseJson(text: string): unknown {
  return JSON.parse(text, exactIntegers as (key: string, value: unknown) => unknown) as unknown;
}

/** An id as an exact decimal string: a safe integer, or the digits `parseJson` kept. */
export function exactId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) return value;
  return undefined;
}
