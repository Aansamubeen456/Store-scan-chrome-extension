// The limits a page's app reader works under (SRS F4; docs/DESIGN.md §4.4): the same for the page
// the user has open and for the store's other pages.
import type { AppProbeInput } from '../inject/apps';
import {
  APP_ADDRESSES_MAX,
  APP_INLINE_SCRIPTS_MAX,
  APP_LINKS_MAX,
  APP_WORK_BUDGET_MS,
  PROBE_INLINE_CHARS_MAX,
  PROBE_STRING_MAX,
} from '../shared/limits';

export const APP_PROBE_LIMITS: Omit<AppProbeInput, 'globals' | 'markers'> = {
  budgetMs: APP_WORK_BUDGET_MS,
  maxString: PROBE_STRING_MAX,
  maxAddresses: APP_ADDRESSES_MAX,
  maxLinks: APP_LINKS_MAX,
  maxInlineScripts: APP_INLINE_SCRIPTS_MAX,
  maxInlineChars: PROBE_INLINE_CHARS_MAX,
};
