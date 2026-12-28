// The lists kept beside the settings, as they are now and as any window changes them (SRS F10, F14;
// docs/DESIGN.md §12.1), and what the URL rules make of a page's addresses.
import { useEffect, useMemo, useState } from 'react';
import { followUsedSelectors, readUsedSelectors } from '../app/lists';
import type { PageImages, PageScan } from '../app/page-images';
import {
  followUrlRules,
  readUrlRules,
  switchOffSlow,
  tryRules,
  type RulesTried,
} from '../app/url-rules';
import { rulesOfPage, selectorsIn, type PageRules, type UrlRule } from '../core/images/url-rules';

function useList<T>(
  read: () => Promise<T[]>,
  follow: (onChange: (list: T[]) => void) => () => void,
): T[] | null {
  const [list, setList] = useState<T[] | null>(null);
  useEffect(() => {
    let live = true;
    let changed = false;
    const stop = follow((next) => {
      changed = true;
      setList(next);
    });
    // One that can't be read is as good as empty: nothing waits for it.
    const first = read().catch((): T[] => []);
    void first.then((found) => {
      if (live && !changed) setList(found);
    });
    return () => {
      live = false;
      stop();
    };
  }, [read, follow]);
  return list;
}

/** Null until the first read. */
export const useUrlRules = (): UrlRule[] | null => useList(readUrlRules, followUrlRules);
export const useUsedSelectors = (): string[] | null =>
  useList(readUsedSelectors, followUsedSelectors);

/** Which rules are for the page a list is of; null while the page is being asked. */
export function usePageRules(
  pages: PageImages,
  { tabId, url, at }: PageScan,
  rules: readonly UrlRule[] | null,
): PageRules | null {
  const [asked, setAsked] = useState<{
    rules: readonly UrlRule[];
    at: number;
    found: ReadonlySet<string>;
  } | null>(null);
  useEffect(() => {
    if (rules === null) return;
    let live = true;
    const selectors = selectorsIn(rules);
    void pages.matching(tabId, selectors).then((found) => {
      if (live) setAsked({ rules, at, found: new Set(selectors.filter((_, n) => found[n])) });
    });
    return () => {
      live = false;
    };
  }, [pages, tabId, at, rules]);
  return useMemo(
    () =>
      asked === null || asked.rules !== rules || asked.at !== at
        ? null
        : rulesOfPage(asked.rules, url, asked.found),
    [asked, rules, at, url],
  );
}

/** Typing changes a rule several times a second. */
const QUIET_MS = 200;

/**
 * What rules make of addresses; null while that is worked out. Both have to stay the same objects
 * until they really change. `later`: they are being typed.
 */
export function useTriedRules(
  urls: readonly string[],
  rules: readonly UrlRule[] | null,
  later = false,
): RulesTried | null {
  const [done, setDone] = useState<{
    urls: readonly string[];
    rules: readonly UrlRule[];
    tried: RulesTried;
  } | null>(null);
  useEffect(() => {
    if (rules === null) return;
    const stop = new AbortController();
    const timer = setTimeout(
      () =>
        void tryRules(urls, rules, stop.signal).then((tried) => {
          if (tried !== null && !stop.signal.aborted) setDone({ urls, rules, tried });
        }),
      later ? QUIET_MS : 0,
    );
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [urls, rules, later]);
  return done !== null && done.urls === urls && done.rules === rules ? done.tried : null;
}

/** Saved rules that didn't finish in time are switched off, and their list says so (F10). */
export function useSwitchedOff(tried: RulesTried | null): void {
  useEffect(() => {
    if (tried !== null && tried.tooSlow.length > 0) void switchOffSlow(tried.tooSlow);
  }, [tried]);
}
