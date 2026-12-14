// Dotted version numbers ("15.0.0", "7.0.1"), as themes and the extension write them. A version
// in any other form ("2026-12-10-1", "0.1.0-beta") is not compared: the caller says nothing.
const DOTTED = /^\d{1,6}(?:\.\d{1,6}){0,3}$/;

export const isDottedVersion = (text: string): boolean => DOTTED.test(text);

/** -1, 0 or 1; null when either isn't a dotted version. "1.2" equals "1.2.0". */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  if (!isDottedVersion(a) || !isDottedVersion(b)) return null;
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = left[i] ?? 0;
    const y = right[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
