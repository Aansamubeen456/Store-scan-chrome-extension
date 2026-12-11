// Store-matrix check — throwaway code (docs/MATRIX.md). For each candidate site: the home page, then
// /meta.json, /products.json?limit=1 and /collections.json?limit=1 if it looks like a Shopify
// store. At most 4 requests per site, one at a time, 3 s apart (DESIGN §13.7's limit is 5). It
// keeps facts about each store (status codes, headers, theme, currency, counts), never product
// content. Run by hand: node spikes/matrix-check.mjs [domain ...] > spikes/results/matrix-check.json
//
// These are server-side requests from one machine; Shopify treats them more strictly than a
// shopper's browser (SRS F5 facts), so a refusal here is a lead to check in a browser, not a fact.

const USER_AGENT = 'StoreScan-matrix-check/0.1 (private research; 4 requests per site, 3 s apart)';
const PAUSE_MS = 3000;
const TIMEOUT_MS = 60000; // the whole request, body included: some home pages arrive slowly
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEPT_HEADERS = [
  'content-type',
  'access-control-allow-origin',
  'powered-by',
  'server',
  'x-shopid',
  'x-shopify-stage',
  'retry-after',
  'cf-mitigated',
  'cf-ray',
  'x-robots-tag',
];

async function get(url) {
  const hops = [];
  let current = url;
  for (let i = 0; i < 5; i += 1) {
    const t0 = Date.now();
    let response;
    try {
      response = await fetch(current, {
        redirect: 'manual',
        headers: { 'user-agent': USER_AGENT, accept: '*/*' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      hops.push({ url: current, error: String(e?.cause?.code ?? e?.message ?? e) });
      return { hops, final: hops.at(-1) };
    }
    const headers = Object.fromEntries(
      KEPT_HEADERS.filter((h) => response.headers.has(h)).map((h) => [h, response.headers.get(h)]),
    );
    const hop = { url: current, status: response.status, ms: Date.now() - t0, headers };
    hops.push(hop);
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      current = new URL(location, current).href;
      await sleep(PAUSE_MS); // a redirect is a request too
      continue;
    }
    try {
      hop.body = await response.text();
      hop.bytes = hop.body.length;
      hop.msWithBody = Date.now() - t0;
    } catch (e) {
      hop.bodyError = String(e?.name ?? e?.message ?? e);
    }
    return { hops, final: hop };
  }
  return { hops, final: hops.at(-1), error: 'too many redirects' };
}

const match = (text, re) => text.match(re)?.[1] ?? null;
function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readHome(html) {
  const themeText = match(html, /Shopify\.theme\s*=\s*(\{.*?\});/s);
  const theme = themeText ? json(themeText) : null;
  const alternates = [...html.matchAll(/<link\b[^>]*\bhreflang=["']?([^"'\s>]+)[^>]*>/gi)].map(
    ([tag, lang]) => ({ lang, href: match(tag, /\bhref=["']?([^"'\s>]+)/i) }),
  );
  return {
    shopifySignals: {
      shopifyObject: /window\.Shopify\b|Shopify\.shop\s*=/.test(html),
      cdn: /cdn\.shopify\.com|\/cdn\/shop\//.test(html),
      buyButton: /buy-button-storefront|sdks\.shopifycdn\.com\/buy-button/.test(html),
    },
    shop: match(html, /Shopify\.shop\s*=\s*"([^"]+)"/),
    theme: theme && {
      name: theme.name,
      role: theme.role,
      schema_name: theme.schema_name ?? null,
      schema_version: theme.schema_version ?? null,
      theme_store_id: theme.theme_store_id ?? null,
    },
    currency: json(match(html, /Shopify\.currency\s*=\s*(\{.*?\});/s) ?? 'null'),
    locale: match(html, /Shopify\.locale\s*=\s*"([^"]+)"/),
    country: match(html, /Shopify\.country\s*=\s*"([^"]+)"/),
    routesRoot: match(html, /Shopify\.routes\.root\s*=\s*"([^"]+)"/),
    htmlLang: match(html, /<html\b[^>]*\blang=["']?([^"'\s>]+)/i),
    htmlDir: match(html, /<html\b[^>]*\bdir=["']?([^"'\s>]+)/i),
    alternates: alternates.slice(0, 40),
    alternatesTotal: alternates.length,
    wordpress: /wp-content|wp-includes/.test(html),
    woocommerce: /woocommerce/i.test(html),
    challenge: /Just a moment|_cf_chl|challenge-platform/i.test(html), // not "captcha": shops load hCaptcha for forms
    title: match(html, /<title[^>]*>([^<]{0,120})/i)?.trim() ?? null,
  };
}

function summary({ hops, final }) {
  return { chain: hops.map(({ body: _b, ...h }) => h), status: final?.status ?? null };
}

async function check(domain) {
  // A bare host, or host/path for a page that isn't the home page (a Buy Button page, say).
  const start = domain.includes('/') ? `https://${domain}` : `https://${domain}/`;
  const result = { domain, checkedAt: new Date().toISOString() };
  const home = await get(start);
  result.home = summary(home);
  const finalUrl = home.final?.url ?? start;
  result.finalOrigin = new URL(finalUrl).origin;
  result.passwordPage = new URL(finalUrl).pathname.startsWith('/password');
  if (home.final?.body) result.page = readHome(home.final.body);
  const looksShopify =
    result.page?.shopifySignals.shopifyObject ||
    result.page?.shopifySignals.cdn ||
    /shopify/i.test(JSON.stringify(result.home.chain.map((h) => h.headers)));
  if (!looksShopify) return result;

  const origin = result.finalOrigin;
  await sleep(PAUSE_MS);
  const meta = await get(`${origin}/meta.json`);
  result.meta = summary(meta);
  const m = meta.final?.status === 200 ? json(meta.final.body) : null;
  if (m)
    result.meta.fields = {
      name: m.name,
      domain: m.domain,
      myshopify_domain: m.myshopify_domain,
      country: m.country,
      currency: m.currency,
      published_products_count: m.published_products_count,
      published_collections_count: m.published_collections_count,
      keys: Object.keys(m).length,
    };

  await sleep(PAUSE_MS);
  const products = await get(`${origin}/products.json?limit=1`);
  result.products = summary(products);
  const p = products.final?.status === 200 ? json(products.final.body) : null;
  if (p?.products)
    result.products.first = p.products[0] && {
      variants: p.products[0].variants?.length,
      priceSample: p.products[0].variants?.[0]?.price ?? null,
      createdAt: p.products[0].created_at,
    };

  await sleep(PAUSE_MS);
  const collections = await get(`${origin}/collections.json?limit=1`);
  result.collections = summary(collections);
  return result;
}

const domains = process.argv.slice(2);
const out = { ranAt: new Date().toISOString(), userAgent: USER_AGENT, stores: [] };
for (const domain of domains) {
  process.stderr.write(`${domain} … `);
  const r = await check(domain);
  out.stores.push(r);
  process.stderr.write(`${r.home.status ?? 'error'}\n`);
  await sleep(PAUSE_MS);
}
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
