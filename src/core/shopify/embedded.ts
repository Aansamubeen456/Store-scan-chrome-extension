// Shopify's own object written into a page's inline scripts, read without running them (SRS F2
// fallback; docs/DESIGN.md §6.5). A store's `content_for_header` sets it with plain assignments:
//   Shopify.shop = "name.myshopify.com";  Shopify.locale = "en";  Shopify.country = "CA";
//   Shopify.currency = {"active":"CAD","rate":"1.0"};  Shopify.theme = {"name":"Dawn",…};
//   Shopify.routes.root = "/";
// The store matrix read these from the home page of every online store; no headless store's home
// page had them (spikes/matrix-check.mjs, docs/MATRIX.md). The values are page data: each passes
// the same checks as the probe's (`readShopify`), and nothing is ever run.
import { readShopify, type ProbeShopify } from '../page/probe-result';
import { EMBEDDED_JSON_MAX_CHARS } from '../../shared/limits';

/** The JSON object or string that starts at `start`, or null — quotes and escapes respected. */
export function jsonTextAt(text: string, start: number): string | null {
  const end = Math.min(text.length, start + EMBEDDED_JSON_MAX_CHARS);
  if (text[start] === '"') {
    for (let i = start + 1; i < end; i += 1) {
      const c = text[i];
      if (c === '\\') i += 1;
      else if (c === '"') return text.slice(start, i + 1);
      else if (c === '\n') return null;
    }
    return null;
  }
  if (text[start] !== '{') return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < end; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** The first assignment to `Shopify.<path>` whose value is valid JSON, parsed. */
function assigned(scripts: readonly string[], path: string): unknown {
  // `Shopify.theme = …`, not `Shopify.theme.handle = …` nor a comparison (`==`).
  const pattern = new RegExp(`\\bShopify\\.${path.replace('.', '\\.')}\\s*=(?!=)\\s*`, 'g');
  for (const script of scripts) {
    for (const match of script.matchAll(pattern)) {
      const json = jsonTextAt(script, match.index + match[0].length);
      if (json === null) continue;
      try {
        return JSON.parse(json) as unknown;
      } catch {
        // Not JSON (a variable, a function call): try the next assignment.
      }
    }
  }
  return undefined;
}

/** `Shopify`'s fields as the page's inline scripts set them, or null if they set none. */
export function readEmbeddedShopify(scripts: readonly string[]): ProbeShopify | null {
  const found = {
    shop: assigned(scripts, 'shop'),
    locale: assigned(scripts, 'locale'),
    country: assigned(scripts, 'country'),
    routesRoot: assigned(scripts, 'routes.root'),
    currency: assigned(scripts, 'currency'),
    theme: assigned(scripts, 'theme'),
  };
  if (Object.values(found).every((value) => value === undefined)) return null;
  const shopify = readShopify(found);
  if (shopify === null) return null;
  const { consentApi: _consentApi, ...fields } = shopify;
  return Object.keys(fields).length === 0 ? null : shopify;
}
