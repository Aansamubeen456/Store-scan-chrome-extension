// The probe's reading code (docs/DESIGN.md §4.4, D14). It runs in the page's own JavaScript world,
// which the page controls, so it:
// - reads only own data properties through their descriptors — a getter is skipped, never called,
//   and no page function is ever called;
// - copies only strings (within the length limit), finite numbers, booleans and null;
// - wraps every read in try/catch and stops at its time budget, saying so;
// - returns plain data. The panel checks it all again and treats it as untrusted (core/page).
//
// A Proxy can still run page code on a descriptor read, and the page may have replaced built-ins
// before we arrived: the panel's 2 s limit bounds that.

export interface ProbeLimits {
  budgetMs: number;
  maxString: number;
  maxResources: number;
  maxShopDomains: number;
  maxInlineScripts: number;
  maxInlineChars: number;
  maxForms: number;
}

export interface RawTheme {
  name?: string;
  id?: number;
  handle?: string;
  role?: string;
  schema_name?: string;
  schema_version?: string;
  /** null for a theme that isn't from the Theme Store (F2). */
  theme_store_id?: number | null;
}

export interface RawShopify {
  shop?: string;
  country?: string;
  locale?: string;
  routesRoot?: string;
  designMode?: boolean;
  theme?: RawTheme;
  currency?: { active?: string; rate?: string };
  /** Shopify's consent API (`customerPrivacy` / `trackingConsent`) is present. Never read. */
  consentApi: boolean;
}

export interface RawProbe {
  v: 1;
  origin: string;
  path: string;
  contentType: string | null;
  readyState: string | null;
  /** null when the page has no `window.Shopify` data property. */
  shopify: RawShopify | null;
  /** Each loaded or linked resource as origin + path (no query, no fragment). */
  resources: string[];
  /** `*.myshopify.com` names found in links and inline scripts. */
  shopDomains: string[];
  /**
   * The page's password form, if it has one: a POST form to this site's `/password` (also under a
   * market prefix) holding a password field (SRS B5 S5). `formType`: it carries Shopify's
   * `form_type` input with the value `storefront_password`, which theme password pages have.
   */
  passwordForm: { formType: boolean } | null;
  /** Shopify's `shopify-s` or `shopify-y` meta tag is on the page (its generic password page). */
  shopifyMeta: boolean;
  /** The budget or a cap cut the reading short. */
  truncated: boolean;
}

export function runProbe(limits: ProbeLimits): RawProbe {
  const started = Date.now();
  let truncated = false;
  const outOfTime = (): boolean => {
    if (Date.now() - started > limits.budgetMs) truncated = true;
    return truncated;
  };

  /** An own data property's value; a getter, a missing key or a throwing trap give undefined. */
  const own = (target: unknown, key: string): unknown => {
    if (target === null || (typeof target !== 'object' && typeof target !== 'function')) {
      return undefined;
    }
    try {
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
    } catch {
      return undefined;
    }
  };
  const str = (value: unknown): string | undefined =>
    typeof value === 'string' && value.length <= limits.maxString ? value : undefined;
  const num = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  const isObject = (value: unknown): boolean =>
    value !== null && (typeof value === 'object' || typeof value === 'function');

  // Fields absent from the page are left out, never written as undefined.
  const put = <T extends object, K extends keyof T>(target: T, key: K, value: T[K] | undefined) => {
    if (value !== undefined) target[key] = value;
  };

  const readShopify = (): RawShopify | null => {
    const shopify = own(globalThis, 'Shopify');
    if (!isObject(shopify)) return null;
    const result: RawShopify = {
      consentApi:
        isObject(own(shopify, 'customerPrivacy')) || isObject(own(shopify, 'trackingConsent')),
    };
    put(result, 'shop', str(own(shopify, 'shop')));
    put(result, 'country', str(own(shopify, 'country')));
    put(result, 'locale', str(own(shopify, 'locale')));
    put(result, 'routesRoot', str(own(own(shopify, 'routes'), 'root')));
    const designMode = own(shopify, 'designMode');
    if (typeof designMode === 'boolean') result.designMode = designMode;

    const theme = own(shopify, 'theme');
    if (isObject(theme)) {
      const read: RawTheme = {};
      put(read, 'name', str(own(theme, 'name')));
      put(read, 'id', num(own(theme, 'id')));
      put(read, 'handle', str(own(theme, 'handle')));
      put(read, 'role', str(own(theme, 'role')));
      put(read, 'schema_name', str(own(theme, 'schema_name')));
      put(read, 'schema_version', str(own(theme, 'schema_version')));
      const storeId = own(theme, 'theme_store_id');
      put(read, 'theme_store_id', storeId === null ? null : num(storeId));
      result.theme = read;
    }
    const currency = own(shopify, 'currency');
    if (isObject(currency)) {
      const read: { active?: string; rate?: string } = {};
      put(read, 'active', str(own(currency, 'active')));
      put(read, 'rate', str(own(currency, 'rate')));
      result.currency = read;
    }
    return result;
  };

  let origin = '';
  let path = '';
  let base = 'about:blank';
  try {
    origin = String(location.origin);
    path = String(location.pathname);
    base = String(location.href);
  } catch {
    // An unreadable address leaves origin empty; the panel then rejects the result.
  }

  let contentType: string | null = null;
  let readyState: string | null = null;
  try {
    contentType = str(document.contentType) ?? null;
    readyState = str(document.readyState) ?? null;
  } catch {
    // Left as null.
  }

  let shopify: RawShopify | null;
  try {
    shopify = readShopify();
  } catch {
    shopify = null;
  }

  const resources: string[] = [];
  const seen = new Set<string>();
  /** false once the list is full. */
  const addResource = (raw: unknown): boolean => {
    if (resources.length >= limits.maxResources) {
      truncated = true;
      return false;
    }
    if (typeof raw !== 'string' || raw === '' || raw.length > 4096) return true;
    let url: URL;
    try {
      url = new URL(raw, base);
    } catch {
      return true;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return true;
    const key = url.origin + url.pathname;
    if (key.length <= limits.maxString && !seen.has(key)) {
      seen.add(key);
      resources.push(key);
    }
    return true;
  };
  const walk = (items: Iterable<unknown> | undefined, read: (item: unknown) => unknown): void => {
    if (items === undefined) return;
    try {
      for (const item of items) {
        if (outOfTime() || !addResource(read(item))) return;
      }
    } catch {
      // A page that breaks iteration leaves the list as far as it got.
    }
  };
  const safe = <T>(get: () => T): T | undefined => {
    try {
      return get();
    } catch {
      return undefined;
    }
  };

  walk(
    safe(() => performance.getEntriesByType('resource')),
    (entry) => (entry as PerformanceEntry).name,
  );
  walk(
    safe(() => document.scripts),
    (script) => (script as HTMLScriptElement).src,
  );
  walk(
    safe(() => document.querySelectorAll('link[href]')),
    (link) => (link as HTMLLinkElement).href,
  );
  walk(
    safe(() => document.images),
    (image) => (image as HTMLImageElement).currentSrc || (image as HTMLImageElement).src,
  );

  const shopDomains: string[] = [];
  const findDomains = (text: unknown): boolean => {
    if (typeof text !== 'string') return true;
    for (const match of text.matchAll(/([a-z0-9][a-z0-9-]{0,62}\.myshopify\.com)/gi)) {
      const domain = (match[1] as string).toLowerCase();
      if (!shopDomains.includes(domain)) shopDomains.push(domain);
      if (shopDomains.length >= limits.maxShopDomains) return false;
    }
    return true;
  };
  try {
    let count = 0;
    for (const anchor of document.querySelectorAll('a[href]')) {
      count += 1;
      if (count > limits.maxResources) {
        truncated = true;
        break;
      }
      if (outOfTime()) break;
      const href = anchor.getAttribute('href');
      if (typeof href === 'string' && href.length <= 4096 && !findDomains(href)) break;
    }
  } catch {
    // Left as far as it got.
  }
  try {
    let count = 0;
    for (const script of document.scripts) {
      if (shopDomains.length >= limits.maxShopDomains || outOfTime()) break;
      if (script.src !== '') continue;
      count += 1;
      if (count > limits.maxInlineScripts) {
        truncated = true;
        break;
      }
      const text = script.textContent;
      if (typeof text === 'string' && !findDomains(text.slice(0, limits.maxInlineChars))) break;
    }
  } catch {
    // Left as far as it got.
  }

  // Shopify's password pages (S5): the theme's, and Shopify's own generic one, which has no
  // `window.Shopify` and no store scripts (store matrix row 6). Attributes only, never a form's
  // properties, which a field named `action` or `method` would replace.
  let passwordForm: RawProbe['passwordForm'] = null;
  try {
    let count = 0;
    for (const form of document.querySelectorAll('form')) {
      count += 1;
      if (count > limits.maxForms) {
        truncated = true;
        break;
      }
      if (outOfTime()) break;
      if ((form.getAttribute('method') ?? '').trim().toLowerCase() !== 'post') continue;
      let action: URL;
      try {
        action = new URL(form.getAttribute('action') ?? '', base);
      } catch {
        continue;
      }
      if (action.origin !== origin || !/(^|\/)password\/?$/.test(action.pathname)) continue;
      if (form.querySelector('input[type="password"]') === null) continue;
      passwordForm = {
        formType:
          form.querySelector('input[name="form_type"][value="storefront_password"]') !== null,
      };
      break;
    }
  } catch {
    // Left as far as it got.
  }
  const meta = safe(() => document.querySelector('meta[name="shopify-s"], meta[name="shopify-y"]'));
  const shopifyMeta = meta !== undefined && meta !== null;

  return {
    v: 1,
    origin,
    path,
    contentType,
    readyState,
    shopify,
    resources,
    shopDomains,
    passwordForm,
    shopifyMeta,
    truncated,
  };
}
