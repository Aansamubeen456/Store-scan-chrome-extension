// One network request with the fixed options every request uses (docs/DESIGN.md §5.4, §5.5). No
// cookies, no referrer, no cache, redirects never followed; stopped when nothing arrives for 30 s
// and when the body grows past its limit. It never throws: every outcome is a value.
import {
  REQUEST_STALL_MS,
  RESPONSE_HTML_MAX_BYTES,
  RESPONSE_IMAGE_FILE_MAX_BYTES,
  RESPONSE_IMAGE_MAX_BYTES,
  RESPONSE_JSON_MAX_BYTES,
  RESPONSE_LIST_MAX_BYTES,
  RESPONSE_LIST_VERSION_MAX_BYTES,
  RESPONSE_SITEMAP_MAX_BYTES,
} from '../../shared/limits';

/**
 * What the caller expects back; it sets the size limit (§5.4). `ajax`: Shopify's Ajax `.js`
 * endpoints (`/cart.js`, `/products/{handle}.js`), JSON served as `text/javascript`. `xml`: a
 * sitemap (§6.6). `image`: a picture the panel shows when the browser can't load it without
 * cookies itself (§9.8, §11.3), kept as bytes. `image-file`: an image to save (F9), whatever the
 * server calls it: its bytes decide (D51). `list-version` and `list`: the two files of an
 * app-list update (§11.5).
 */
export type Expect =
  'json' | 'ajax' | 'html' | 'xml' | 'image' | 'image-file' | 'list-version' | 'list';

const MAX_BYTES: Record<Expect, number> = {
  json: RESPONSE_JSON_MAX_BYTES,
  ajax: RESPONSE_JSON_MAX_BYTES,
  html: RESPONSE_HTML_MAX_BYTES,
  xml: RESPONSE_SITEMAP_MAX_BYTES,
  image: RESPONSE_IMAGE_MAX_BYTES,
  'image-file': RESPONSE_IMAGE_FILE_MAX_BYTES,
  'list-version': RESPONSE_LIST_VERSION_MAX_BYTES,
  list: RESPONSE_LIST_MAX_BYTES,
};

/**
 * The only headers kept from an answer. They decide how it is read (§5.4) and are never logged or
 * stored: `powered-by` names Shopify's headless hosting (SRS B5 S4), `cf-mitigated` a challenge,
 * `x-shopify-api-version` the Storefront API version that answered (§6.3).
 */
export interface AnswerHeaders {
  contentType: string;
  retryAfter: string | null;
  cfMitigated: string | null;
  poweredBy: string | null;
  apiVersion: string | null;
}

export type RawAnswer =
  /**
   * `body`: the answer as UTF-8 text. For an image, `bytes` holds it and `body` is read only when
   * the answer is a page (a password page or a challenge, §5.4).
   */
  | {
      kind: 'answer';
      status: number;
      headers: AnswerHeaders;
      body: string;
      bytes?: Uint8Array<ArrayBuffer>;
    }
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
  /** Stops at fewer bytes than the usual limit of what is expected; never at more. */
  maxBytes?: number;
  /** Tests pass their own. */
  fetchFn?: typeof fetch;
  stallMs?: number;
}

const STALLED = 'stalled';
const TOO_LARGE = 'too-large';

export async function request(url: string, options: RequestOptions): Promise<RawAnswer> {
  const fetchFn = options.fetchFn ?? fetch;
  const stallMs = options.stallMs ?? REQUEST_STALL_MS;
  const maxBytes = Math.min(MAX_BYTES[options.expect], options.maxBytes ?? Infinity);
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
      apiVersion: response.headers.get('x-shopify-api-version'),
    };
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > maxBytes) {
      own.abort(TOO_LARGE);
      return { kind: 'too-large' };
    }
    progress();
    const bytes = await readBytes(response, maxBytes, progress, own);
    if (options.expect !== 'image' && options.expect !== 'image-file') {
      return { kind: 'answer', status: response.status, headers, body: decode(bytes) };
    }
    const page = /^(text\/html|application\/xhtml\+xml)\b/.test(headers.contentType);
    return {
      kind: 'answer',
      status: response.status,
      headers,
      body: page ? decode(bytes) : '',
      bytes,
    };
  } catch {
    return failure();
  } finally {
    clearTimeout(timer);
  }
}

const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes);

/** Reads the body, counting bytes as they arrive (§5.4 size limits). */
async function readBytes(
  response: Response,
  maxBytes: number,
  progress: () => void,
  own: AbortController,
): Promise<Uint8Array<ArrayBuffer>> {
  if (response.body === null) return new Uint8Array(0);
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
  const parts: Uint8Array[] = [];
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
      parts.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}
