// The store's other pages, read for the apps on them (SRS F4 signal 7; docs/DESIGN.md §4.4, D83):
// some apps load only on a product page. The home page, one product page and one collection page,
// except the kind the user has open: only when the user asks, one at a time through the store's
// limiter. What was read is kept for that store while the panel is open (P4). A page that sends us
// elsewhere is listed as not read, never followed (R216).
//
// Their HTML is parsed by the panel, which has a DOM (§6.5); nothing in it is run or fetched.
import type { FingerprintList } from '../core/fingerprints/list';
import type { PageRead } from '../core/fingerprints/match';
import {
  OTHER_PAGES,
  pageKindOf,
  pathTo,
  type OtherPageKind,
} from '../core/fingerprints/other-pages';
import { parseAppSignals, type AppQuestions } from '../core/fingerprints/signals';
import type { Outcome } from '../core/net/limiter';
import {
  productSitemapFiles,
  readProductsSitemap,
  sitemapIndexUrl,
  type ParseSitemap,
  type SitemapXml,
} from '../core/shopify/sitemap';
import { readAppSignals } from '../inject/apps';
import { STORE_CHECKS_KEPT } from '../shared/limits';
import { APP_PROBE_LIMITS } from './app-probe';
import { storeRequest } from './net';

/** Why a page wasn't read. */
export type MissedReason =
  /** Nothing leads to a page of that kind: no link, and none in the sitemap. */
  | 'no-link'
  | 'redirected'
  | 'not-there'
  | 'failed'
  /** These say something about the store or us, not the page: the rest isn't asked for either. */
  | 'password'
  | 'blocked'
  | 'busy'
  | 'offline'
  | 'access-ended';

export type OtherPage =
  | ({ kind: 'read'; path: string; at: number } & PageRead)
  | { kind: 'missed'; on: OtherPageKind; path: string | null; why: MissedReason };

export interface OtherPagesState {
  /** What is known of each kind of page, in the order of `OTHER_PAGES`. */
  pages: OtherPage[];
  /** Some kind of page is still unread: there is something to ask for. */
  more: boolean;
  /** Pages are being read now; `wait`: why nothing is happening for the moment. */
  reading: { wait: 'limited' | 'retry' | null } | null;
}

export interface OtherPagesDeps {
  /** The panel's HTML parser: an inert document whose addresses resolve against `url`. */
  parsePage(html: string, url: string): Document;
  parseSitemap: ParseSitemap;
  /** Whether the click's access to the store has ended (§12.3). */
  accessEnded(origin: string): boolean;
}

export interface StorePage {
  origin: string;
  /** The path of the page the user has open. */
  path: string;
  /** The viewing prefix (D66). */
  root: string;
  /** S4. */
  headless: boolean;
}

/** One store's pages, as read since the panel opened. */
type Kept = Map<OtherPageKind, OtherPage>;

/** By app list, because its markers are what the pages were searched for; then by store. */
const keptBy = new WeakMap<FingerprintList, Map<string, Kept>>();

function keptFor(list: FingerprintList, { origin, root }: StorePage): Kept {
  const stores = keptBy.get(list) ?? new Map<string, Kept>();
  keptBy.set(list, stores);
  const key = `${origin}${root}`;
  const kept: Kept = stores.get(key) ?? new Map<OtherPageKind, OtherPage>();
  stores.delete(key);
  stores.set(key, kept);
  for (const oldest of stores.keys()) {
    if (stores.size <= STORE_CHECKS_KEPT) break;
    stores.delete(oldest);
  }
  return kept;
}

/** After one of these nothing more is asked for. */
const STOPS: ReadonlySet<MissedReason> = new Set([
  'password',
  'blocked',
  'busy',
  'offline',
  'access-ended',
]);

/** Why a page asked for wasn't read, in the words the panel has for it. */
export function missedReason(
  outcome: Exclude<Outcome, { kind: 'cancelled' }>,
): Exclude<MissedReason, 'no-link'> {
  switch (outcome.kind) {
    case 'redirected':
    case 'password':
    case 'offline':
    case 'access-ended':
      return outcome.kind;
    case 'not-available':
      return 'not-there';
    case 'challenge':
    case 'blocked':
      return 'blocked';
    case 'paused':
      return 'busy';
    default:
      return 'failed';
  }
}

export interface OtherPagesReader {
  /** What is known now, from this page of the store or an earlier one. */
  state(): OtherPagesState;
  /** The user asked: reads the pages still missing, if they aren't being read already. */
  read(links: readonly string[]): void;
  stop(): void;
}

export function otherPages(
  page: StorePage,
  list: FingerprintList,
  asked: AppQuestions,
  deps: OtherPagesDeps,
  onChange: () => void,
): OtherPagesReader {
  const { origin, root } = page;
  const kept = keptFor(list, page);
  const here = pageKindOf(page.path, root);
  const controller = new AbortController();
  const { signal } = controller;
  let reading: OtherPagesState['reading'] = null;

  const ask = async (url: string, expect: 'html' | 'xml'): Promise<Outcome> => {
    const outcome = await storeRequest(url, {
      expect,
      signal,
      accessEnded: () => deps.accessEnded(origin),
      onWait: (wait) => {
        reading = { wait };
        if (!signal.aborted) onChange();
      },
    });
    if (reading !== null) reading = { wait: null };
    return signal.aborted ? { kind: 'cancelled' } : outcome;
  };

  /**
   * The first product in the sitemap: its path, or why there is none; null when stopped. A sitemap
   * that can't be read is one that leads nowhere.
   */
  async function fromSitemap(): Promise<{ path: string } | { why: MissedReason } | null> {
    const read = async (url: string): Promise<SitemapXml | MissedReason | 'cancelled'> => {
      const outcome = await ask(url, 'xml');
      if (outcome.kind === 'cancelled') return 'cancelled';
      if (outcome.kind === 'xml') return deps.parseSitemap(outcome.text) ?? 'no-link';
      const why = missedReason(outcome);
      return STOPS.has(why) ? why : 'no-link';
    };
    let sitemap = await read(sitemapIndexUrl(origin));
    if (typeof sitemap !== 'string') {
      const [file] = productSitemapFiles(sitemap, origin, root).files;
      sitemap = file === undefined ? 'no-link' : await read(file);
    }
    if (sitemap === 'cancelled') return null;
    if (typeof sitemap === 'string') return { why: sitemap };
    const [first] = readProductsSitemap(sitemap, origin).products;
    return first === undefined
      ? { why: 'no-link' }
      : { path: `${root}products/${encodeURIComponent(first.handle)}` };
  }

  async function readPage(on: OtherPageKind, path: string): Promise<OtherPage | null> {
    const url = new URL(path, origin).href;
    const outcome = await ask(url, 'html');
    if (outcome.kind === 'cancelled') return null;
    if (outcome.kind !== 'html') return { kind: 'missed', on, path, why: missedReason(outcome) };
    const raw = readAppSignals(
      { ...asked, ...APP_PROBE_LIMITS },
      { document: deps.parsePage(outcome.text, url), url },
    );
    const signals = parseAppSignals(raw, asked);
    return signals === null
      ? { kind: 'missed', on, path, why: 'failed' }
      : { kind: 'read', on, path, at: Date.now(), signals };
  }

  const unread = () => OTHER_PAGES.filter((on) => on !== here && kept.get(on)?.kind !== 'read');

  async function run(seen: readonly string[]): Promise<void> {
    const waiting = unread();
    // The page the user has open links to more than the others: its links come first.
    const links = [...seen];
    for (const known of kept.values())
      if (known.kind === 'read') links.push(...known.signals.links);

    reading = { wait: null };
    onChange();
    while (waiting.length > 0) {
      const way = (on: OtherPageKind) => pathTo(on, page, links);
      // A page there is a link to first: it may link to the others.
      const on = waiting.find((kind) => way(kind) !== null) ?? waiting[0];
      if (on === undefined) break;
      let path = way(on);
      let result: OtherPage | null = null;
      if (path === null && on === 'product') {
        const found = await fromSitemap();
        if (found === null) return;
        if ('path' in found) path = found.path;
        else result = { kind: 'missed', on, path: null, why: found.why };
      }
      result ??=
        path === null
          ? { kind: 'missed', on, path: null, why: 'no-link' }
          : await readPage(on, path);
      if (result === null) return;
      kept.set(on, result);
      waiting.splice(waiting.indexOf(on), 1);
      if (result.kind === 'read') links.push(...result.signals.links);
      else if (STOPS.has(result.why)) {
        for (const rest of waiting.splice(0))
          kept.set(rest, { kind: 'missed', on: rest, path: null, why: result.why });
      }
      onChange();
    }
  }

  return {
    state: () => ({
      pages: OTHER_PAGES.flatMap((on) => {
        const known = kept.get(on);
        // The open page is one of its kind: that another wasn't read leaves no gap.
        return known === undefined || (known.kind === 'missed' && on === here) ? [] : [known];
      }),
      more: unread().length > 0,
      reading,
    }),
    read(links) {
      if (reading !== null || signal.aborted || unread().length === 0) return;
      void run(links).finally(() => {
        reading = null;
        if (!signal.aborted) onChange();
      });
    },
    stop: () => controller.abort(),
  };
}
