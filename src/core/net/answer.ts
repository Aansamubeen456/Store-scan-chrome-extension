// What an answer means (docs/DESIGN.md §5.4 response classification; SRS B5, F5 step 3). A 200 OK
// HTML page is never read as "no results": it is a password page (S5), a challenge (S6) or an
// unexpected page. The markers come from documentation and are kept here, in one table:
// - Cloudflare: every challenge page carries the header `cf-mitigated: challenge` — Cloudflare's
//   documented check (developers.cloudflare.com, "Detect a Challenge Page response").
// - Shopify: `{% form 'storefront_password' %}`, the password template's form, outputs a hidden
//   input `name="form_type" value="storefront_password"` (shopify.dev, Liquid `form` tag).
// Both are still to be seen on a real page: a development store we own (store matrix row 6) and
// the first real challenge page met (§5.4).
import { RETRY_AFTER_DEFAULT_MS } from '../../shared/limits';
import { parseJson } from './json';
import type { Expect, RawAnswer } from './request';

export type Answer =
  /**
   * 200 with a JSON body, parsed; its shape is the reader's to check (§6.7). `apiVersion`: the
   * Storefront API version that answered, on its answers only (§6.3).
   */
  | { kind: 'json'; value: unknown; poweredBy: string | null; apiVersion?: string }
  /** 200 HTML when a page was asked for (§6.1 `pageHtml`), and it isn't a password page. */
  | { kind: 'html'; text: string; poweredBy: string | null }
  /** 200 XML when a sitemap was asked for (§6.6, V240); parsed by the panel (§6.5). */
  | { kind: 'xml'; text: string }
  /** 200 with an image type, when an image was asked for (§9.8, §11.3): its bytes, never parsed. */
  | { kind: 'image'; bytes: Uint8Array; contentType: string }
  /**
   * 200 when an image to save was asked for (F9): its bytes, and what the server calls them, if
   * anything. Whether it is an image is `core/images/type.ts`'s to say (D51).
   */
  | { kind: 'image-file'; bytes: Uint8Array<ArrayBuffer>; contentType: string }
  /** 200 that isn't JSON or HTML, or JSON that doesn't parse. */
  | { kind: 'unexpected-answer' }
  /** 200 HTML, when JSON was asked for, that is neither a password page nor a challenge. */
  | { kind: 'unexpected-page' }
  /** S5: 401, or the store's password page. */
  | { kind: 'password' }
  /** S6: a challenge page (any status). */
  | { kind: 'challenge' }
  /** S6: 430, Shopify's answer to suspected bots. */
  | { kind: 'blocked' }
  /** 403 without challenge markers: this endpoint stops, not retried. */
  | { kind: 'refused' }
  /** 404, 410 and other 4xx: the caller picks a fallback. */
  | { kind: 'not-available'; status: number; poweredBy: string | null }
  | { kind: 'rate-limited'; retryAfterMs: number }
  /** 5xx: retried with backoff. */
  | { kind: 'server-error' }
  | { kind: 'redirected' }
  | { kind: 'network-error' }
  | { kind: 'timeout' }
  | { kind: 'too-large' }
  | { kind: 'cancelled' };

const INPUT_TAG = /<input\b[^>]*>/gi;
const FORM_TYPE = /\bname\s*=\s*(["']?)form_type\1[\s/>]/i;
const PASSWORD_FORM = /\bvalue\s*=\s*(["']?)storefront_password\1[\s/>]/i;

/** The store's password page: the documented hidden input of the `storefront_password` form. */
export function isPasswordPage(html: string): boolean {
  for (const [tag] of html.matchAll(INPUT_TAG)) {
    if (FORM_TYPE.test(tag) && PASSWORD_FORM.test(tag)) return true;
  }
  return false;
}

/** `Retry-After` in seconds or as an HTTP date; anything else means the default 60 s (§5.4). */
export function retryAfterMs(value: string | null, now: number): number {
  if (value === null) return RETRY_AFTER_DEFAULT_MS;
  const text = value.trim();
  if (/^\d{1,9}$/.test(text)) return Number(text) * 1000;
  const date = Date.parse(text);
  if (/[a-z]/i.test(text) && Number.isFinite(date)) return Math.max(0, date - now);
  return RETRY_AFTER_DEFAULT_MS;
}

const isJson = (type: string): boolean => /^application\/([\w.+-]+\+)?json\b/.test(type);
const isHtml = (type: string): boolean => /^(text\/html|application\/xhtml\+xml)\b/.test(type);
const isXml = (type: string): boolean => /^(application|text)\/xml\b/.test(type);
/** Shopify serves its Ajax `.js` endpoints' JSON as JavaScript (`/cart.js`: `text/javascript`). */
const isJavaScript = (type: string): boolean => /^(text|application)\/(x-)?javascript\b/.test(type);

/** `expect`: what the request asked for. An HTML page is the answer only when a page was asked for. */
export function readAnswer(raw: RawAnswer, now: number, expect: Expect = 'json'): Answer {
  if (raw.kind !== 'answer') return { kind: raw.kind };
  const { status, headers, body } = raw;
  if (headers.cfMitigated?.trim().toLowerCase() === 'challenge') return { kind: 'challenge' };
  if (status === 430) return { kind: 'blocked' };
  if (status === 429)
    return { kind: 'rate-limited', retryAfterMs: retryAfterMs(headers.retryAfter, now) };
  if (status === 401) return { kind: 'password' };
  if (status === 403) return { kind: 'refused' };
  if (status >= 500) return { kind: 'server-error' };
  if (status >= 400) return { kind: 'not-available', status, poweredBy: headers.poweredBy };
  if (status !== 200) return { kind: 'unexpected-answer' };
  if (isHtml(headers.contentType)) {
    if (isPasswordPage(body)) return { kind: 'password' };
    return expect === 'html'
      ? { kind: 'html', text: body, poweredBy: headers.poweredBy }
      : { kind: 'unexpected-page' };
  }
  if (expect === 'xml') {
    return isXml(headers.contentType) ? { kind: 'xml', text: body } : { kind: 'unexpected-answer' };
  }
  if (expect === 'image-file') {
    return raw.bytes !== undefined && raw.bytes.byteLength > 0
      ? { kind: 'image-file', bytes: raw.bytes, contentType: headers.contentType }
      : { kind: 'unexpected-answer' };
  }
  if (expect === 'image') {
    const type = headers.contentType.split(';')[0]?.trim() ?? '';
    return /^image\/[\w.+-]+$/.test(type) && raw.bytes !== undefined && raw.bytes.byteLength > 0
      ? { kind: 'image', bytes: raw.bytes, contentType: type }
      : { kind: 'unexpected-answer' };
  }
  const readable =
    isJson(headers.contentType) || (expect === 'ajax' && isJavaScript(headers.contentType));
  if (expect === 'html' || !readable) return { kind: 'unexpected-answer' };
  try {
    // Ids past 2^53 stay exact (§6.2).
    const answer = { kind: 'json' as const, value: parseJson(body), poweredBy: headers.poweredBy };
    return headers.apiVersion === null ? answer : { ...answer, apiVersion: headers.apiVersion };
  } catch {
    return { kind: 'unexpected-answer' };
  }
}
