// probe.main.js — injected into the page's MAIN world by the panel, once per reading
// (docs/DESIGN.md §4.4). Built as one self-contained file (vite.inject.config.ts); the file's
// result is the probe's reading, which Chrome hands back to the panel.
import {
  PAGE_RESOURCES_MAX,
  PROBE_FORMS_MAX,
  PROBE_INLINE_CHARS_MAX,
  PROBE_INLINE_SCRIPTS_MAX,
  PROBE_SHOP_DOMAINS_MAX,
  PROBE_STRING_MAX,
  PROBE_WORK_BUDGET_MS,
} from '../shared/limits';
import { runProbe } from './probe';

export default runProbe({
  budgetMs: PROBE_WORK_BUDGET_MS,
  maxString: PROBE_STRING_MAX,
  maxResources: PAGE_RESOURCES_MAX,
  maxShopDomains: PROBE_SHOP_DOMAINS_MAX,
  maxInlineScripts: PROBE_INLINE_SCRIPTS_MAX,
  maxInlineChars: PROBE_INLINE_CHARS_MAX,
  maxForms: PROBE_FORMS_MAX,
});
