// What a store page shows of the apps on it (SRS F4 signals 1–7; docs/DESIGN.md §4.4). Unlike the
// probe, this function is handed to Chrome as a function with arguments, because the names and
// markers to look for come from the app list in use, which can be newer than the package (F15).
// So it must use nothing outside itself but its arguments: a unit test runs it from its own text.
//
// The page owns this JavaScript world, so the probe's rules hold here too: only whether a name
// exists is noted, never its value; no page function is called; every read is wrapped; it stops at
// its budget and says so. The panel checks the result again (core/fingerprints/signals.ts).
//
// The panel also runs it itself, on the HTML of the store's other pages (F4 signal 7): a parsed
// document has the same elements, but nothing in it ran, so it has no names and loaded no files.

export interface AppProbeInput {
  /** Global names to look for: the app list's. */
  globals: readonly string[];
  /** Simple selectors to look for: the app list's, checked when the list was read. */
  markers: readonly string[];
  budgetMs: number;
  maxString: number;
  maxAddresses: number;
  maxLinks: number;
  maxInlineScripts: number;
  maxInlineChars: number;
}

export interface RawAppSignals {
  v: 1;
  origin: string;
  /** Scripts on the page, or loaded by it and removed since: origin + path, no query. */
  scripts: string[];
  /** Other addresses the page loaded, embeds or links as a style sheet, the same way. */
  others: string[];
  /** Addresses in Shopify's own list of ScriptTag scripts (`asyncLoad`), the same way. */
  scriptTags: string[];
  /** Which of the asked global names exist. */
  globals: string[];
  /** Which of the asked markers are on the page. */
  markers: string[];
  /** The store's own product and collection pages the page links to, the same way. */
  links: string[];
  truncated: boolean;
}

/** `other`: another page of the store, parsed by the panel; without it, the page this runs in. */
export function readAppSignals(
  input: AppProbeInput,
  other?: { document: Document; url: string },
): RawAppSignals {
  const page = other?.document ?? document;
  const started = Date.now();
  let truncated = false;
  const outOfTime = (): boolean => {
    if (Date.now() - started > input.budgetMs) truncated = true;
    return truncated;
  };
  let origin = '';
  let base = 'about:blank';
  try {
    base = other?.url ?? String(location.href);
    origin = new URL(base).origin;
  } catch {
    // The panel rejects a reading without an origin.
  }

  /** Addresses once each, as origin + path; `add` gives false once the list is full. */
  const collect = () => {
    const list: string[] = [];
    const seen = new Set<string>();
    const add = (raw: unknown, wanted: (url: URL) => boolean = () => true): boolean => {
      if (typeof raw !== 'string' || raw === '' || raw.length > 4096) return true;
      let url: URL;
      try {
        url = new URL(raw, base);
      } catch {
        return true;
      }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return true;
      const address = url.origin + url.pathname;
      if (address.length > input.maxString || seen.has(address) || !wanted(url)) return true;
      if (list.length >= input.maxAddresses) {
        truncated = true;
        return false;
      }
      seen.add(address);
      list.push(address);
      return true;
    };
    return { list, add };
  };
  const scripts = collect();
  const others = collect();
  const scriptTags = collect();

  /** Runs `read` over a page collection as far as time and the page allow. */
  const walk = (get: () => Iterable<unknown>, read: (item: unknown) => boolean): void => {
    try {
      for (const item of get()) if (outOfTime() || !read(item)) return;
    } catch {
      // A page that breaks iteration leaves the lists as far as they got.
    }
  };

  // The store's own pictures say nothing about apps, and there can be thousands.
  const notAPicture = (url: URL): boolean =>
    url.origin !== origin && url.hostname !== 'cdn.shopify.com';

  walk(
    () => page.scripts,
    (script) => scripts.add((script as HTMLScriptElement).src),
  );
  walk(
    () => (other === undefined ? performance.getEntriesByType('resource') : []),
    (item) => {
      const { name, initiatorType } = item as PerformanceResourceTiming;
      if (initiatorType === 'script') return scripts.add(name);
      return initiatorType === 'img' || initiatorType === 'css'
        ? others.add(name, notAPicture)
        : others.add(name);
    },
  );
  walk(
    () => page.querySelectorAll('link[rel~="stylesheet"][href]'),
    (link) => others.add((link as HTMLLinkElement).href),
  );
  walk(
    () => page.querySelectorAll('iframe[src]'),
    (frame) => others.add((frame as HTMLIFrameElement).src),
  );

  // Shopify writes the scripts of an app's ScriptTags into one inline function, `asyncLoad`, as
  // `var urls = ["https:\/\/…?shop=…"];`.
  let inline = 0;
  walk(
    () => page.scripts,
    (item) => {
      const script = item as HTMLScriptElement;
      if (script.src !== '') return true;
      inline += 1;
      if (inline > input.maxInlineScripts) {
        truncated = true;
        return false;
      }
      const text = String(script.textContent).slice(0, input.maxInlineChars);
      if (!text.includes('asyncLoad')) return true;
      const list = /var urls\s*=\s*(\[[^\]]*\])/.exec(text)?.[1];
      if (list === undefined) return true;
      try {
        const urls: unknown = JSON.parse(list);
        if (Array.isArray(urls)) for (const url of urls) if (!scriptTags.add(url)) return false;
      } catch {
        // Not the list Shopify writes.
      }
      return true;
    },
  );

  const globals: string[] = [];
  walk(
    () => (other === undefined ? input.globals : []),
    (name) => {
      // An own property, read by its descriptor: a getter isn't called, and an element that only
      // has the name as its id doesn't count.
      const found = Object.getOwnPropertyDescriptor(globalThis, name as string) !== undefined;
      if (found) globals.push(name as string);
      return true;
    },
  );
  const markers: string[] = [];
  walk(
    () => input.markers,
    (marker) => {
      if (page.querySelector(marker as string) !== null) markers.push(marker as string);
      return true;
    },
  );

  // One of each kind is all that is needed, so stopping at enough of them cuts nothing short; a
  // large menu of collections must not leave the products out.
  const links = collect();
  for (const kind of ['products', 'collections']) {
    const enough = links.list.length + input.maxLinks;
    walk(
      () => page.querySelectorAll(`a[href*="${kind}/"]`),
      (link) =>
        links.list.length < enough &&
        links.add((link as HTMLAnchorElement).href, (url) => url.origin === origin),
    );
  }

  return {
    v: 1,
    origin,
    scripts: scripts.list,
    others: others.list,
    scriptTags: scriptTags.list,
    globals,
    markers,
    links: links.list,
    truncated,
  };
}
