// The user's URL rules (SRS F10 "URL rules (originals)"; docs/DESIGN.md §11.4, §12.1): a pattern that
// turns the address a page uses for an image into the one of its original. A rule comes from storage or
// from the form, so it is checked here; its pattern runs only in `regex.worker`, under a time limit.
import {
  SCAN_ADDRESS_MAX,
  SELECTOR_MAX,
  URL_RULE_CHARS_MAX,
  URL_RULES_ACTIVE,
  URL_RULES_KEPT,
} from '../../shared/limits';

/** The pages a rule is for, not the images' own sites. */
export type RulePlace =
  | { by: 'sites'; sites: string[] }
  /** Pages on which this CSS selector matches something. */
  | { by: 'selector'; selector: string };

export interface UrlRule {
  id: string;
  name: string;
  /** A regular expression; whether letters are capitals makes no difference. */
  find: string;
  /** What takes the place of what was found: `$1` is its first group. */
  replace: string;
  on: boolean;
  where: RulePlace;
  /** Switched off by itself, because it took too long (F10). */
  tooSlow?: true;
}

export const RULE_SITES_MAX = 50;
const NAME_MAX = 60;

export const nameOfRule = (text: string): string => text.trim().slice(0, NAME_MAX);

/** The site in what someone typed, `https://www.example.com/page` included; null if there is none. */
export function siteIn(text: string): string | null {
  const typed = text.trim().toLowerCase();
  if (typed === '' || /\s/.test(typed)) return null;
  const url = URL.parse(/^[a-z]+:\/\//.test(typed) ? typed : `https://${typed}`);
  return url === null || url.hostname === '' ? null : url.hostname.replace(/^www\./, '');
}

/** Only read, never run: that is the worker's to do. */
export function isPattern(find: string): boolean {
  if (find === '' || find.length > URL_RULE_CHARS_MAX) return false;
  try {
    return new RegExp(find, 'i') instanceof RegExp;
  } catch {
    return false;
  }
}

function readPlace(value: unknown): RulePlace | null {
  if (typeof value !== 'object' || value === null) return null;
  const { by, sites, selector } = value as Record<string, unknown>;
  if (by === 'selector') {
    return typeof selector === 'string' && selector !== '' && selector.length <= SELECTOR_MAX
      ? { by, selector }
      : null;
  }
  if (by !== 'sites' || !Array.isArray(sites)) return null;
  const known = sites.flatMap((one) => (typeof one === 'string' ? (siteIn(one) ?? []) : []));
  return known.length === 0 ? null : { by, sites: [...new Set(known)].slice(0, RULE_SITES_MAX) };
}

function readRule(value: unknown): UrlRule | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, name, find, replace, on, where, tooSlow } = value as Record<string, unknown>;
  const place = readPlace(where);
  if (
    typeof id !== 'string' ||
    !/^[\w-]{1,60}$/.test(id) ||
    typeof name !== 'string' ||
    typeof find !== 'string' ||
    !isPattern(find) ||
    typeof replace !== 'string' ||
    replace.length > URL_RULE_CHARS_MAX ||
    place === null
  ) {
    return null;
  }
  return {
    id,
    name: nameOfRule(name),
    find,
    replace,
    on: on === true && tooSlow !== true,
    where: place,
    ...(tooSlow === true ? { tooSlow: true } : {}),
  };
}

/** The saved rules, those that can't be used left out. */
export function readRules(value: unknown): UrlRule[] {
  if (!Array.isArray(value)) return [];
  const rules = new Map<string, UrlRule>();
  for (const one of value) {
    const rule = readRule(one);
    if (rule !== null && !rules.has(rule.id)) rules.set(rule.id, rule);
    if (rules.size >= URL_RULES_KEPT) break;
  }
  return [...rules.values()];
}

/** A listed site stands for its subdomains too. */
function isOnSite(host: string, sites: readonly string[]): boolean {
  return sites.some((site) => host === site || host.endsWith(`.${site}`));
}

/** The selectors rules ask about: whether each is on the page decides. */
export const selectorsIn = (rules: readonly UrlRule[]): string[] => [
  ...new Set(rules.flatMap(({ where }) => (where.by === 'selector' ? [where.selector] : []))),
];

export interface PageRules {
  /** Meant for this page, switched on or not. */
  here: ReadonlySet<string>;
  /** Those used on it, in the list's order: at most five (F10). */
  used: UrlRule[];
  /** Switched on and meant for it, but over that number. */
  over: UrlRule[];
}

export function rulesOfPage(
  rules: readonly UrlRule[],
  pageUrl: string,
  onPage: ReadonlySet<string>,
): PageRules {
  const host = URL.parse(pageUrl)?.hostname ?? '';
  const fitting = rules.filter(({ where }) =>
    where.by === 'sites' ? isOnSite(host, where.sites) : onPage.has(where.selector),
  );
  const on = fitting.filter((rule) => rule.on);
  return {
    here: new Set(fitting.map(({ id }) => id)),
    used: on.slice(0, URL_RULES_ACTIVE),
    over: on.slice(URL_RULES_ACTIVE),
  };
}

/** An image's address as a rule made it, and that rule. */
export interface Rewrite {
  url: string;
  id: string;
  name: string;
  /**
   * What became of it. `dropped`: the rule didn't work on the first image, so it wasn't tried on any
   * other; `no-access`: it leads to a site Store Scan may not read. The page's own address was used
   * then, as for one that `failed`.
   */
  how?: 'used' | 'failed' | 'dropped' | 'no-access';
}

/** Asked of the worker: one rule on some addresses. */
export interface RegexRequest extends Pick<UrlRule, 'find' | 'replace'> {
  urls: string[];
}

export type RegexAnswer =
  /** The clock starts here, not while the worker is still loading (§11.4). */
  { kind: 'started' } | ({ kind: 'done' } & Rewritten);

export interface Rewritten {
  /** For each address the new one, or null where the rule changes nothing. */
  made: (string | null)[];
  /** Results that aren't web addresses: the page's own is kept for those. */
  refused: number;
}

/** In the worker only: a pattern may take for ever. */
export function rewriteWith({ find, replace, urls }: RegexRequest): Rewritten {
  const pattern = new RegExp(find, 'i');
  let refused = 0;
  const made = urls.map((url) => {
    const text = url.replace(pattern, replace);
    if (text === url) return null;
    const next = text.length > SCAN_ADDRESS_MAX ? null : URL.parse(text);
    if (
      next === null ||
      (next.protocol !== 'http:' && next.protocol !== 'https:') ||
      next.username !== '' ||
      next.password !== ''
    ) {
      refused += 1;
      return null;
    }
    return next.href === url ? null : next.href;
  });
  return { made, refused };
}
