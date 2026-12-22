// Store text that can't be written as it is, or can't be seen (docs/DESIGN.md §8.6, §8.7; SRS F8,
// R214): found and counted, never removed (P2). And how store text is shown in a report, where a
// title must not be able to fake a line of its own.

/** Broken characters (lone surrogates): UTF-8 can't hold them, so the file gets U+FFFD instead. */
export const brokenCharacters = (text: string): number =>
  text.match(/\p{Surrogate}/gu)?.length ?? 0;

/** Control characters other than tab, line feed and carriage return: they can break an import. */
export const hasControlCharacter = (text: string): boolean => /[^\P{Cc}\t\n\r]/u.test(text);

/** Invisible characters translated titles arrive with (U+2060–U+2064, spike 14). */
export const hasInvisibleCharacter = (text: string): boolean => /[\u2060-\u2064]/.test(text);

/** Characters that turn the direction of the text around them (U+202E and its kind). */
const DIRECTION = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

const escaped = (character: string): string =>
  `\\u${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;

/** Store text on one report line: line breaks and other invisible controls are shown, escaped. */
export function forReport(text: string): string {
  return text
    .replaceAll('\\', '\\\\')
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Surrogate}]/gu, escaped)
    .replace(DIRECTION, escaped);
}
