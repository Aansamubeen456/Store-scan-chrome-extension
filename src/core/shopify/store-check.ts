// Which Shopify state a store is in, from the probe's reading and one `/meta.json` answer (SRS B5
// S3–S6, F1 step 2c, F2 step 2; docs/DESIGN.md §4.2 step 4, §5.4, §5.5). What the store matrix
// showed (docs/MATRIX.md): every online store answered 200 JSON with 16 keys; every Hydrogen store
// answered 404 with `powered-by: Shopify, Oxygen, Hydrogen`, one of them after a redirect; our
// password-protected development store answered 200 JSON too, so its page decides S5 (row 6).
import { PASSWORD_PATH, type PageReading } from '../page/classify';
import type { Outcome } from '../net/limiter';
import { readMeta, type MetaRecord } from './meta';

type ShopifyReading = Extract<PageReading, { kind: 'shopify' }>;

/** Why an online store's details are missing; the profile then comes from the page alone (F2). */
export type MetaProblem = 'not-available' | 'refused' | 'changed' | 'unexpected-page' | 'moved';

export type StoreCheck =
  /** S3. `meta` is null when the store didn't give its details (F2 "/meta.json 404"). */
  | { state: 'online'; meta: MetaRecord | null; problem: MetaProblem | null; warnings: string[] }
  /**
   * S4. `confirmed`: Shopify's own headless files, analytics or consent API on the page, or the
   * `powered-by` header naming Shopify; otherwise only "possibly" (P1).
   */
  | { state: 'headless'; confirmed: boolean }
  /** S5. */
  | { state: 'password' }
  /** S6. `until`: when the store said to try again, if it did. */
  | { state: 'limited'; reason: 'challenge' | 'blocked' | 'rate-limited'; until: number | null }
  /** The store sends our request elsewhere; Chrome hides where (§5.5). */
  | { state: 'redirected' }
  /** The check couldn't finish: offline, or the store didn't answer usefully. */
  | { state: 'unchecked'; reason: 'offline' | 'failed' | 'too-large' | 'cancelled' };

const namesShopify = (poweredBy: string | null): boolean =>
  poweredBy !== null && /\bshopify\b/i.test(poweredBy);

/**
 * S5 from the page alone, before any request: the tab shows the store's password page. A closed
 * store may still answer `/meta.json` with its details, so that answer can't be asked (D69).
 */
export function checkPage(reading: ShopifyReading): StoreCheck | null {
  return reading.signals.includes('password-page') ? { state: 'password' } : null;
}

/**
 * `path`: the page's own path. A store whose page shows its password page (`/password`, or under
 * a market prefix) and whose details redirect is password-protected, not "elsewhere".
 */
export function checkStore(reading: ShopifyReading, path: string, outcome: Outcome): StoreCheck {
  const missing = (problem: MetaProblem, poweredBy: string | null = null): StoreCheck =>
    reading.strength === 'store'
      ? { state: 'online', meta: null, problem, warnings: [] }
      : {
          state: 'headless',
          confirmed: reading.strength === 'headless' || namesShopify(poweredBy),
        };

  switch (outcome.kind) {
    case 'json': {
      const read = readMeta(outcome.value);
      if (read !== null) {
        return { state: 'online', meta: read.meta, problem: null, warnings: read.warnings };
      }
      return missing('changed', outcome.poweredBy);
    }
    case 'unexpected-answer':
      return missing('changed');
    case 'not-available':
      return missing('not-available', outcome.poweredBy);
    case 'refused':
      return missing('refused');
    case 'unexpected-page':
    case 'html':
    case 'xml':
    case 'image':
    case 'image-file':
      // `html`, `xml` and the image kinds only answer page, sitemap and image requests;
      // `/meta.json` asks for JSON.
      return missing('unexpected-page');
    case 'password':
      return { state: 'password' };
    case 'challenge':
      return { state: 'limited', reason: 'challenge', until: null };
    case 'blocked':
      return { state: 'limited', reason: 'blocked', until: null };
    case 'paused':
      return { state: 'limited', reason: 'rate-limited', until: outcome.until };
    case 'rate-limited':
      // limitedRequest waits or pauses on a 429; this is only reached if it is bypassed.
      return { state: 'limited', reason: 'rate-limited', until: null };
    case 'redirected':
      if (PASSWORD_PATH.test(path)) return { state: 'password' };
      return reading.strength === 'store' ? { state: 'redirected' } : missing('moved');
    case 'offline':
      return { state: 'unchecked', reason: 'offline' };
    case 'too-large':
      return { state: 'unchecked', reason: 'too-large' };
    case 'cancelled':
      return { state: 'unchecked', reason: 'cancelled' };
    // Only a job's requests watch the click's access (§12.3); the check never gets `access-ended`.
    case 'failed':
    case 'access-ended':
    case 'server-error':
    case 'network-error':
    case 'timeout':
      return { state: 'unchecked', reason: 'failed' };
  }
}
