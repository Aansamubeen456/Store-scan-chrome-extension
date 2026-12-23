// Store text that can't be written as it is, or can't be seen (docs/DESIGN.md §8.6, §8.7; SRS F8,
// R214): found and counted, never removed (P2). And how store text is shown in a report, where a
// title must not be able to fake a line of its own.
import { nameIn, noNames, type Named } from './named';

/** Broken characters (lone surrogates): UTF-8 can't hold them, so the file gets U+FFFD instead. */
export const brokenCharacters = (text: string): number =>
  text.match(/\p{Surrogate}/gu)?.length ?? 0;

/** Control characters other than tab, line feed and carriage return: they can break an import. */
export const hasControlCharacter = (text: string): boolean => /[^\P{Cc}\t\n\r]/u.test(text);

/** Invisible characters translated titles arrive with (U+2060–U+2064, spike 14). */
export const hasInvisibleCharacter = (text: string): boolean => /[\u2060-\u2064]/.test(text);

/** What a file's store text holds that needs care, by the handle it belongs to. */
export interface TextCounts {
  /** Titles with characters that can't be seen (R214): written as they are. */
  invisibleTitles: Named;
  /** Broken characters UTF-8 can't hold, written as U+FFFD (§8.7). */
  brokenCharacters: number;
  brokenIn: Named;
  /** Control characters, kept (§8.7). */
  controlIn: Named;
}

export const newTextCounts = (): TextCounts => ({
  invisibleTitles: noNames(),
  brokenCharacters: 0,
  brokenIn: noNames(),
  controlIn: noNames(),
});

/**
 * Checks one product's or collection's text. `texts`: what the file holds of it, each once; none for
 * JSON, which writes broken and control characters as escapes, so nothing is swapped or can break.
 */
export function countTexts(
  counts: TextCounts,
  handle: string,
  title: string,
  texts: Iterable<string>,
): void {
  if (hasInvisibleCharacter(title)) nameIn(counts.invisibleTitles, handle);
  let broken = 0;
  let control = false;
  for (const text of texts) {
    broken += brokenCharacters(text);
    control ||= hasControlCharacter(text);
  }
  counts.brokenCharacters += broken;
  if (broken > 0) nameIn(counts.brokenIn, handle);
  if (control) nameIn(counts.controlIn, handle);
}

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
