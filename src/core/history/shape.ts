// Reading back what was once ours from a file anyone may have changed (docs/DESIGN.md §7.5, §11.2): a
// value is built anew from the fields we know, each of its own type, or refused whole. Nothing is
// corrected (P1). The types ask for every field and every word of a list of words, so one added to a
// saved row can't be forgotten here.
import { isRecord, own } from '../shopify/convert';

/** Not what it should be. It never says what it was: that is store data (§11.7). */
export class BadShape extends Error {
  override name = 'BadShape';
}

export const refuse = (): never => {
  throw new BadShape();
};

export type Check<T> = (value: unknown) => T;

/** A field that may be missing. */
export interface Maybe<T> {
  maybe: Check<T>;
}
export const maybe = <T>(check: Check<T>): Maybe<T> => ({ maybe: check });

export type Fields<T> = {
  [K in keyof T]-?: object extends Pick<T, K> ? Maybe<Exclude<T[K], undefined>> : Check<T[K]>;
};

export function shape<T extends object>(fields: Fields<T>): Check<T> {
  const checks = Object.entries<Check<unknown> | Maybe<unknown>>(fields);
  return (value) => {
    if (!isRecord(value)) return refuse();
    const read: Record<string, unknown> = {};
    for (const [key, check] of checks) {
      const field = own(value, key);
      if (typeof check === 'function') read[key] = check(field);
      else if (field !== undefined) read[key] = check.maybe(field);
    }
    return read as T;
  };
}

/** A value that passes a test of its own. */
export const only =
  <T>(is: (value: unknown) => value is T): Check<T> =>
  (value) =>
    is(value) ? value : refuse();

export const text = only((value): value is string => typeof value === 'string');
export const flag = only((value): value is boolean => typeof value === 'boolean');
export const finite = only((value): value is number => Number.isFinite(value));
/** A whole number from 0 up. */
export const count = only(
  (value): value is number => Number.isSafeInteger(value) && Number(value) >= 0,
);
/** Milliseconds a `Date` can hold: any other number would fail where it is shown. */
export const time = only(
  (value): value is number => Number.isSafeInteger(value) && Math.abs(Number(value)) <= 8.64e15,
);
/** Shopify's ids: digits only (D39). */
export const digits = only(
  (value): value is string => typeof value === 'string' && /^\d{1,20}$/.test(value),
);

export const exactly = <T extends string | number | boolean>(wanted: T): Check<T> =>
  only((value): value is T => value === wanted);

/** One of these words. `Record<Word, true>` asks for all of them. */
export const oneOf = <Word extends string>(words: Record<Word, true>): Check<Word> =>
  only((value): value is Word => typeof value === 'string' && Object.hasOwn(words, value));

export const orNull =
  <T>(check: Check<T>): Check<T | null> =>
  (value) =>
    value === null ? null : check(value);

export const listOf =
  <T>(check: Check<T>): Check<T[]> =>
  (value) =>
    Array.isArray(value) ? value.map((item: unknown) => check(item)) : refuse();

/** How often each of these words was counted; any may be missing. */
export const countsOf =
  <Word extends string>(words: Record<Word, true>): Check<Partial<Record<Word, number>>> =>
  (value) => {
    if (!isRecord(value)) return refuse();
    const read: Partial<Record<Word, number>> = {};
    const word = oneOf(words);
    for (const key of Object.keys(value)) read[word(key)] = count(value[key]);
    return read;
  };

/** What the check makes of it, or null if it was refused. */
export function readOrNull<T>(check: Check<T>, value: unknown): T | null {
  try {
    return check(value);
  } catch (error) {
    if (error instanceof BadShape) return null;
    throw error;
  }
}
