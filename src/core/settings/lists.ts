// The lists that are kept beside the settings (SRS F14; docs/DESIGN.md §12.1), each with a limit: the
// CSS selectors used before. URL rules are in core/images/url-rules.ts.
import { SELECTOR_MAX, SELECTORS_KEPT } from '../../shared/limits';

/** The newest first. */
export function readSelectors(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const known = value.filter(
    (one): one is string => typeof one === 'string' && one !== '' && one.length <= SELECTOR_MAX,
  );
  return [...new Set(known)].slice(0, SELECTORS_KEPT);
}

/** One used again moves to the front. */
export const withSelector = (selectors: readonly string[], used: string): string[] =>
  readSelectors([used, ...selectors]);
