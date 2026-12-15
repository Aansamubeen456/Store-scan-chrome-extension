// One network request with the fixed options every request uses (docs/DESIGN.md §5.4, §5.5). No
// cookies, no referrer, no cache, redirects never followed; stopped when nothing arrives for 30 s
// and when the body grows past its limit. It never throws: every outcome is a value.
import {
  REQUEST_STALL_MS,
  RESPONSE_HTML_MAX_BYTES,
  RESPONSE_JSON_MAX_BYTES,
  RESPONSE_SITEMAP_MAX_BYTES,
} from '../../shared/limits';

/**
 * What the caller expects back; it sets the size limit (§5.4). `ajax`: Shopify's Ajax `.js`
 * endpoints (`/cart.js`, `/products/{handle}.js`), JSON served as `text/javascript`. `xml`: a
 * sitemap (§6.6).
 */
export type Expect = 'json' | 'ajax' | 'html' | 'xml';

const MAX_BYTES: Record<Expect, number> = {
  json: RESPONSE_JSON_MAX_BYTES,
  ajax: RESPONSE_JSON_MAX_BYTES,
  html: RESPONSE_HTML_MAX_BYTES,
  xml: RESPONSE_SITEMAP_MAX_BYTES,
};

/**
 * The only headers kept from an answer. They decide how it is read (§5.4) and are never logged or
 * stored: `powered-by` names Shopify's headless hosting (SRS B5 S4), `cf-mitigated` a challenge.
 */
export interface AnswerHeaders {
  contentType: string;
  retryAfter: string | null;
  cfMitigated: string | null;
  poweredBy: string | null;
}

export type RawAnswer =
  | { kind: 'answer'; status: number; headers: AnswerHeaders; body: string }
  /** `redirect: "manual"`: Chrome hides where it points (§5.5). */
  | { kind: 'redirected' }
  | { kind: 'network-error' }
  /** Nothing new arrived for 30 s. */
  | { kind: 'timeout' }
  | { kind: 'too-large' }
  /** The caller's signal stopped it. */
  | { kind: 'cancelled' };

export interface RequestOptions {
  expect: Expect;
  /**
   * A JSON body, sent with POST: the only request with a body is a Storefront GraphQL query (§6.3,
   * V241).
   * Without it the request is a GET.
   */
  jsonBody?: string;
  signal?: AbortSignal;
  /** Tests pass their own. */
  fetchFn?: typeof fetch;
  stallMs?: number;
}

const STALLED = 'stalled';
const TOO_LARGE = 'too-large';

export async function request(url: string, options: RequestOptions): Promise<RawAnswer> {
  const fetchFn = options.fetchFn ?? fetch;
  const stallMs = options.stallMs ?? REQUEST_STALL_MS;
  const maxBytes = MAX_BYTES[options.expect];
  const own = new AbortController();
  const signal =
    options.signal === undefined ? own.signal : AbortSignal.any([options.signal, own.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const progress = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => own.abort(STALLED), stallMs);
  };
  const failure = (): RawAnswer => {
    if (options.signal?.aborted === true) return { kind: 'cancelled' };
    if (own.signal.reason === STALLED) return { kind: 'timeout' };
    if (own.signal.reason === TOO_LARGE) return { kind: 'too-large' };
    return { kind: 'network-error' };
  };

  if (options.signal?.aborted === true) return { kind: 'cancelled' };
  progress();
  try {
    const response = await fetchFn(url, {
      method: options.jsonBody === undefined ? 'GET' : 'POST',
      ...(options.jsonBody === undefined
        ? {}
        : { body: options.jsonBody, headers: { 'content-type': 'application/json' } }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'manual',
      signal,
    });
    if (response.type === 'opaqueredirect') {
      await response.body?.cancel().catch(() => undefined);
      return { kind: 'redirected' };
    }
    const headers: AnswerHeaders = {
      contentType: (response.headers.get('content-type') ?? '').toLowerCase(),
      retryAfter: response.headers.get('retry-after'),
      cfMitigated: response.headers.get('cf-mitigated'),
      poweredBy: response.headers.get('powered-by'),
    };
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      own.abort(TOO_LARGE);
      return { kind: 'too-large' };
    }
    progress();
    const body = await readText(response, maxBytes, progress, own);
    return { kind: 'answer', status: response.status, headers, body };
  } catch {
    return failure();
  } finally {
    clearTimeout(timer);
  }
}

/** Reads the body as UTF-8 text, counting bytes as they arrive (§5.4 size limits). */
async function readText(
  response: Response,
  maxBytes: number,
  progress: () => void,
  own: AbortController,
): Promise<string> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  // Each read also ends when our own signal fires (a stall or the size limit), whether or not the
  // body stream notices the abort itself.
  const stopped = new Promise<never>((_resolve, reject) => {
    if (own.signal.aborted) reject(new Error(String(own.signal.reason)));
    own.signal.addEventListener('abort', () => reject(new Error(String(own.signal.reason))), {
      once: true,
    });
  });
  stopped.catch(() => undefined);
  const decoder = new TextDecoder('utf-8');
  const parts: string[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), stopped]);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        own.abort(TOO_LARGE);
        throw new Error(TOO_LARGE);
      }
      progress();
      parts.push(decoder.decode(value, { stream: true }));
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  parts.push(decoder.decode());
  return parts.join('');
}
