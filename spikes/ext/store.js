// Spikes 8–14 (throwaway, docs/spikes.md): requests to real Shopify stores from an extension
// page, the way the panel will make them — after a toolbar click on the store's tab, without
// cookies unless a spike says otherwise, and with redirects not followed (DESIGN §5.5).
// Only summaries leave this file: ids, handles, titles, prices and dates, never whole products.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errorText = (e) => String(e?.message ?? e);
const KEPT_HEADERS = [
  'content-type',
  'access-control-allow-origin',
  'retry-after',
  'x-shopify-api-version',
  'powered-by',
  'server',
  'cf-mitigated',
];
const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export async function request(
  url,
  { credentials = 'omit', method = 'GET', body, headers = {}, timeoutMs = 60000 } = {},
) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      method,
      body,
      headers,
      credentials,
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    return {
      status: res.status,
      type: res.type,
      ms: Math.round(performance.now() - t0),
      chars: text.length,
      headers: Object.fromEntries(
        KEPT_HEADERS.filter((h) => res.headers.has(h)).map((h) => [h, res.headers.get(h)]),
      ),
      text,
    };
  } catch (e) {
    return { status: null, error: errorText(e), ms: Math.round(performance.now() - t0) };
  }
}

const summary = (p) => ({
  id: p.id,
  handle: p.handle,
  title: p.title,
  createdAt: p.created_at,
  publishedAt: p.published_at,
  updatedAt: p.updated_at,
  variants: p.variants?.length ?? 0,
  price: p.variants?.[0]?.price ?? null,
});

// One products.json page, reduced to summaries.
export async function productsPage(
  origin,
  { prefix = '', page = 1, limit = 250, query = '', credentials = 'omit' } = {},
) {
  const url = `${origin}${prefix}/products.json?limit=${limit}&page=${page}${query}`;
  const { text, ...r } = await request(url, { credentials });
  const body = r.status === 200 ? json(text) : null;
  return {
    url: url.slice(origin.length),
    ...r,
    count: Array.isArray(body?.products) ? body.products.length : null,
    products: Array.isArray(body?.products) ? body.products.map(summary) : null,
    bodyStart: body ? undefined : text?.slice(0, 120),
  };
}

export async function collectionsPage(origin, { prefix = '', limit = 5 } = {}) {
  const url = `${origin}${prefix}/collections.json?limit=${limit}`;
  const { text, ...r } = await request(url);
  const body = r.status === 200 ? json(text) : null;
  return {
    url: url.slice(origin.length),
    ...r,
    collections: Array.isArray(body?.collections)
      ? body.collections.map((c) => ({ id: c.id, handle: c.handle, title: c.title }))
      : null,
  };
}

// Spike 8: the F5 limiter — start at 2, +1 per 20 successes, at most 4; 429 → wait Retry-After
// (capped at 90 s here) and halve; 5xx → back off; 430 → stop at once. The spike also stops after
// three 429s: by then the question is answered.
export async function scan({ origin, credentials, fromPage, toPage, start = 2, max = 4 }) {
  const t0 = performance.now();
  const now = () => Math.round(performance.now() - t0);
  let concurrency = start;
  let successes = 0;
  let rateLimited = 0;
  let next = fromPage;
  let stopReason = null;
  const pages = [];
  const events = [];
  const inflight = new Set();

  async function one(page) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      if (stopReason) return;
      const r = await productsPage(origin, { page, credentials });
      events.push({
        at: now(),
        page,
        attempt,
        status: r.status,
        ms: r.ms,
        concurrency,
        inFlight: inflight.size,
        retryAfter: r.headers?.['retry-after'] ?? null,
        cfMitigated: r.headers?.['cf-mitigated'] ?? null,
        error: r.error,
      });
      if (r.status === 200 && r.products) {
        successes += 1;
        if (successes % 20 === 0) concurrency = Math.min(max, concurrency + 1);
        pages.push({ page, count: r.count, chars: r.chars, ms: r.ms, products: r.products });
        if (r.count < 250) stopReason ??= `short page ${page}`;
        return;
      }
      if (r.status === 430) {
        stopReason = `430 on page ${page}`;
        return;
      }
      if (r.status === 429) {
        rateLimited += 1;
        concurrency = Math.max(1, Math.floor(concurrency / 2));
        if (rateLimited >= 3) {
          stopReason = `three 429s (last on page ${page})`;
          return;
        }
        await sleep(Math.min(90, Number(r.headers?.['retry-after']) || 60) * 1000);
        continue;
      }
      if (r.status === null || r.status >= 500) {
        await sleep(Math.min(60, 2 ** (attempt - 1)) * 1000);
        continue;
      }
      stopReason = `status ${r.status} on page ${page}`;
      return;
    }
    stopReason ??= `page ${page} failed 5 times`;
  }

  for (;;) {
    while (!stopReason && inflight.size < concurrency && next <= toPage) {
      const job = one(next);
      next += 1;
      inflight.add(job);
      void job.finally(() => inflight.delete(job));
    }
    if (inflight.size === 0) break;
    await Promise.race(inflight);
  }
  pages.sort((a, b) => a.page - b.page);
  return {
    credentials,
    fromPage,
    toPage,
    ms: now(),
    stopReason,
    rateLimited,
    pagesLoaded: pages.length,
    chars: pages.reduce((n, p) => n + p.chars, 0),
    events,
    pages,
  };
}

// Spike 9: tokenless Storefront GraphQL at the store's own address.
export async function graphql(origin, version, query, variables = {}) {
  const { text, ...r } = await request(`${origin}/api/${version}/graphql.json`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const body = json(text);
  return {
    ...r,
    data: body?.data ?? null,
    errors: body?.errors ?? null,
    extensions: body?.extensions ?? null,
    bodyStart: body ? undefined : text?.slice(0, 160),
  };
}

// Spike 11: what /cart.js (no cookies) says the currency is.
export async function cartCurrency(origin, prefix = '') {
  const { text, ...r } = await request(`${origin}${prefix}/cart.js`);
  const body = r.status === 200 ? json(text) : null;
  return { ...r, currency: body?.currency ?? null };
}

// Spike 11: the currency a product page (no cookies) shows, and its first variant's price in
// minor units, from the analytics object the page carries. No HTML leaves this function.
export async function productPageMoney(origin, prefix, handle) {
  const { text, ...r } = await request(`${origin}${prefix}/products/${encodeURIComponent(handle)}`);
  if (r.status !== 200 || !text) return r;
  const shopifyCurrency =
    text.match(/Shopify\.currency\s*=\s*\{"active":"([A-Z]{3})"/)?.[1] ?? null;
  const analyticsCurrency =
    text.match(/ShopifyAnalytics\.meta\.currency\s*=\s*'([A-Z]{3})'/)?.[1] ?? null;
  const meta = json(text.match(/var meta = (\{[\s\S]*?\});\s*\n/)?.[1] ?? '');
  return {
    ...r,
    shopifyCurrency,
    analyticsCurrency,
    firstVariantPriceMinor: meta?.product?.variants?.[0]?.price ?? null,
  };
}

// Spike 13: a product's .js record (prices in minor units).
export async function productJs(origin, handle) {
  const { text, ...r } = await request(`${origin}/products/${encodeURIComponent(handle)}.js`);
  const body = r.status === 200 ? json(text) : null;
  return {
    ...r,
    price: body?.price ?? null,
    variants: body?.variants?.slice(0, 3).map((v) => ({ id: v.id, price: v.price })) ?? null,
  };
}

// The storefront's own view of the visitor (F2 probe fields), read in the store's tab.
export async function shopifyFields(tabId) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => {
        const s = window.Shopify;
        if (!s) return null;
        const text = (v) => (typeof v === 'string' ? v.slice(0, 100) : null);
        return {
          country: text(s.country),
          locale: text(s.locale),
          currency: text(s.currency?.active),
          root: text(s.routes?.root),
        };
      },
    });
    return result?.result ?? null;
  } catch (e) {
    return { error: errorText(e) };
  }
}
