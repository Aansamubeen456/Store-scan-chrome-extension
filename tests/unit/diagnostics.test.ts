import { describe, expect, it } from 'vitest';
import { errorName, toDiagnosticEntry } from '../../src/shared/diagnostics';

describe('diagnostics entries (DESIGN §11.7)', () => {
  it('keeps an entry made of our own code, a store domain and an error name', () => {
    expect(
      toDiagnosticEntry(
        {
          area: 'db',
          code: 'db.blocked',
          storeDomain: 'shop.example.com',
          detail: 'QuotaExceededError',
        },
        5,
        'id-1',
      ),
    ).toEqual({
      id: 'id-1',
      time: 5,
      area: 'db',
      code: 'db.blocked',
      storeDomain: 'shop.example.com',
      detail: 'QuotaExceededError',
    });
  });

  it('refuses free text, so no page content, URL or header can reach the log', () => {
    const base = { area: 'db', code: 'db.blocked' } as const;
    expect(
      toDiagnosticEntry({ ...base, detail: 'Failed to fetch https://shop.example.com/x' }, 1, 'a'),
    ).toBeNull();
    expect(toDiagnosticEntry({ ...base, detail: 'set-cookie: a=1' }, 1, 'a')).toBeNull();
    expect(
      toDiagnosticEntry({ ...base, storeDomain: 'https://shop.example.com/products' }, 1, 'a'),
    ).toBeNull();
    expect(toDiagnosticEntry({ ...base, storeDomain: 'Shop.Example.com' }, 1, 'a')).toBeNull();
    expect(toDiagnosticEntry({ area: 'db', code: 'something-else' as never }, 1, 'a')).toBeNull();
  });

  it('names an error by its name only, never its message', () => {
    expect(errorName(new TypeError('Failed to fetch https://shop.example.com'))).toBe('TypeError');
    expect(errorName(new DOMException('quota', 'QuotaExceededError'))).toBe('QuotaExceededError');
    expect(errorName({ name: 'not a name: <b>' })).toBe('Error');
    expect(errorName('a thrown string')).toBe('Error');
    expect(errorName(null)).toBe('Error');
  });
});
