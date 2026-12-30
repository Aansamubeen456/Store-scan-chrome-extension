// Requests, answers and the polite limiter (docs/DESIGN.md §5.2, §5.4, §5.5; SRS B5, F5 step 3).
import { describe, expect, it, vi } from 'vitest';
import { isPasswordPage, readAnswer, retryAfterMs, type Answer } from '../../src/core/net/answer';
import {
  backoffMs,
  HostLimiter,
  limitedRequest,
  withRequestSlot,
  type LimitedRequestDeps,
} from '../../src/core/net/limiter';
import { request, type RawAnswer } from '../../src/core/net/request';

const answer = (
  status: number,
  body = '',
  headers: Partial<Extract<RawAnswer, { kind: 'answer' }>['headers']> = {},
): RawAnswer => ({
  kind: 'answer',
  status,
  body,
  headers: {
    contentType: '',
    retryAfter: null,
    cfMitigated: null,
    poweredBy: null,
    apiVersion: null,
    ...headers,
  },
});

const now0 = 0;

describe('request', () => {
  it('[D20] sends no cookies or referrer, skips the cache and never follows a redirect', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{"a":1}', { headers: { 'content-type': 'application/json' } })),
    );
    const got = await request('https://shop.example/meta.json', { expect: 'json', fetchFn });
    expect(got).toEqual(answer(200, '{"a":1}', { contentType: 'application/json' }));
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'manual',
    });
  });

  it('[D20] an image the panel reads itself comes back as bytes, with no cookies either', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(png, { headers: { 'content-type': 'image/png' } })),
    );
    const got = await request('https://shop.example/cdn/shop/a.png', { expect: 'image', fetchFn });
    expect(got).toMatchObject({ kind: 'answer', status: 200, body: '', bytes: png });
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    expect(
      readAnswer({ ...(got as Extract<RawAnswer, { kind: 'answer' }>) }, now0, 'image'),
    ).toEqual({ kind: 'image', bytes: png, contentType: 'image/png' });
  });

  it('[D20] [D40] a GraphQL query is the one POST: a JSON body, still no cookies or referrer', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response('{"data":{}}', { headers: { 'content-type': 'application/json' } }),
      ),
    );
    await request('https://shop.example/api/2026-10/graphql.json', {
      expect: 'json',
      jsonBody: '{"query":"{ shop { name } }"}',
      fetchFn,
    });
    expect(fetchFn.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST',
      body: '{"query":"{ shop { name } }"}',
      headers: { 'content-type': 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'manual',
    });
  });

  it('[D20] an opaque redirect is reported, never followed', async () => {
    const opaque = { type: 'opaqueredirect', status: 0, body: null } as unknown as Response;
    const got = await request('https://shop.example/meta.json', {
      expect: 'json',
      fetchFn: () => Promise.resolve(opaque),
    });
    expect(got).toEqual({ kind: 'redirected' });
  });

  it('keeps only the headers that decide how an answer is read', async () => {
    const response = new Response('x', {
      status: 404,
      headers: {
        'content-type': 'Text/HTML',
        'powered-by': 'Shopify, Oxygen, Hydrogen',
        'set-cookie': 'a=b',
        'x-request-id': 'abc',
      },
    });
    const got = await request('https://shop.example/meta.json', {
      expect: 'json',
      fetchFn: () => Promise.resolve(response),
    });
    expect(got).toEqual(
      answer(404, 'x', { contentType: 'text/html', poweredBy: 'Shopify, Oxygen, Hydrogen' }),
    );
  });

  it('stops an answer that grows past its limit, declared or not', async () => {
    const declared = new Response('x', { headers: { 'content-length': '20000001' } });
    expect(
      await request('https://a.example/', { expect: 'json', fetchFn: async () => declared }),
    ).toEqual({ kind: 'too-large' });
    const chunk = new Uint8Array(1_000_000);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1;
        controller.enqueue(chunk);
      },
    });
    const got = await request('https://a.example/', {
      expect: 'html',
      fetchFn: async () => new Response(endless),
    });
    expect(got).toEqual({ kind: 'too-large' });
    expect(sent).toBeLessThanOrEqual(12);
  });

  it('[F10] [F14] stops at the caller’s own limit, which never raises the usual one', async () => {
    const bytes = (length: number, maxBytes: number) =>
      request('https://a.example/', {
        expect: 'image-file',
        maxBytes,
        fetchFn: async () =>
          new Response('x', { headers: { 'content-length': String(length), 'content-type': '' } }),
      });
    expect((await bytes(1_000_000, 1_000_000)).kind).toBe('answer');
    expect(await bytes(1_000_001, 1_000_000)).toEqual({ kind: 'too-large' });
    expect(await bytes(100_000_001, 900_000_000)).toEqual({ kind: 'too-large' });
  });

  it('times out when nothing new arrives, not on total time', async () => {
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{'));
      },
    });
    const fetchFn = (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
      new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        resolve(new Response(stalled));
      });
    expect(await request('https://a.example/', { expect: 'json', fetchFn, stallMs: 50 })).toEqual({
      kind: 'timeout',
    });

    // Slow but steady: 6 pieces, 60 ms apart, with a 250 ms stall limit: longer in total, and room
    // enough that a busy test machine's own pauses don't decide it.
    let pieces = 0;
    const trickle = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 60));
        pieces += 1;
        if (pieces > 6) controller.close();
        else controller.enqueue(new TextEncoder().encode('a'));
      },
    });
    const slow = await request('https://a.example/', {
      expect: 'json',
      fetchFn: async () => new Response(trickle),
      stallMs: 250,
    });
    expect(slow).toMatchObject({ kind: 'answer', body: 'aaaaaa' });
  });

  it('tells a cancel from a network error', async () => {
    const cancel = new AbortController();
    cancel.abort();
    expect(await request('https://a.example/', { expect: 'json', signal: cancel.signal })).toEqual({
      kind: 'cancelled',
    });
    expect(
      await request('https://a.example/', {
        expect: 'json',
        fetchFn: () => Promise.reject(new TypeError('Failed to fetch')),
      }),
    ).toEqual({ kind: 'network-error' });
  });
});

describe('readAnswer', () => {
  const now = Date.UTC(2026, 11, 11, 12, 0, 0);
  const read = (raw: RawAnswer): Answer => readAnswer(raw, now);

  it('[F5] /cart.js: JSON served as JavaScript is read only where a `.js` endpoint was asked', () => {
    // Shopify's own Dawn demo store answered `/cart.js` with this type (live check, 2026-12-15).
    const js = { contentType: 'text/javascript; charset=utf-8' };
    const body = '{"token":"t","currency":"CAD","items":[]}';
    expect(readAnswer(answer(200, body, js), now, 'ajax')).toEqual({
      kind: 'json',
      value: { token: 't', currency: 'CAD', items: [] },
      poweredBy: null,
    });
    expect(
      readAnswer(answer(200, body, { contentType: 'application/javascript' }), now, 'ajax'),
    ).toMatchObject({ kind: 'json' });
    expect(readAnswer(answer(200, body, js), now, 'json')).toEqual({ kind: 'unexpected-answer' });
    expect(readAnswer(answer(200, 'not json', js), now, 'ajax')).toEqual({
      kind: 'unexpected-answer',
    });
  });

  it('[F5] a sitemap is read as XML only where one was asked for; HTML is never a sitemap', () => {
    const xml = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>';
    expect(
      readAnswer(answer(200, xml, { contentType: 'application/xml; charset=utf-8' }), now, 'xml'),
    ).toEqual({ kind: 'xml', text: xml });
    expect(readAnswer(answer(200, xml, { contentType: 'text/xml' }), now, 'xml')).toMatchObject({
      kind: 'xml',
    });
    expect(readAnswer(answer(200, xml, { contentType: 'application/xml' }), now, 'json')).toEqual({
      kind: 'unexpected-answer',
    });
    expect(readAnswer(answer(200, '{}', { contentType: 'application/json' }), now, 'xml')).toEqual({
      kind: 'unexpected-answer',
    });
    expect(
      readAnswer(answer(200, '<html></html>', { contentType: 'text/html' }), now, 'xml'),
    ).toEqual({ kind: 'unexpected-page' });
  });

  it('[F7] an image is read only where one was asked for; a page or empty answer is not one', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const image = { ...answer(200, '', { contentType: 'image/webp' }), bytes } as RawAnswer;
    expect(readAnswer(image, now, 'image')).toEqual({
      kind: 'image',
      bytes,
      contentType: 'image/webp',
    });
    expect(readAnswer(image, now, 'json')).toEqual({ kind: 'unexpected-answer' });
    // An image to save (F9): its bytes decide later (D51), whatever it is called; a page never is.
    const file = (contentType: string): RawAnswer =>
      ({ ...answer(200, '', { contentType }), bytes }) as RawAnswer;
    for (const contentType of ['image/webp', 'application/octet-stream', '']) {
      expect(readAnswer(file(contentType), now, 'image-file')).toEqual({
        kind: 'image-file',
        bytes,
        contentType,
      });
    }
    const nothing = { ...file('image/png'), bytes: new Uint8Array(0) } as RawAnswer;
    expect(readAnswer(nothing, now, 'image-file')).toEqual({ kind: 'unexpected-answer' });
    const page = { ...answer(200, '<html></html>', { contentType: 'text/html' }), bytes };
    expect(readAnswer(page as RawAnswer, now, 'image-file').kind).not.toBe('image-file');
    const empty = { ...answer(200, '', { contentType: 'image/png' }), bytes: new Uint8Array(0) };
    expect(readAnswer(empty as RawAnswer, now, 'image')).toEqual({ kind: 'unexpected-answer' });
    const text = { ...answer(200, 'x', { contentType: 'text/plain' }), bytes } as RawAnswer;
    expect(readAnswer(text, now, 'image')).toEqual({ kind: 'unexpected-answer' });
  });

  it('[F5] reads each status as §5.4 says', () => {
    const json = { contentType: 'application/json; charset=utf-8' };
    expect(read(answer(200, '{"name":"A"}', json))).toEqual({
      kind: 'json',
      value: { name: 'A' },
      poweredBy: null,
    });
    // The Storefront API says which version answered (§6.3).
    expect(read(answer(200, '{}', { ...json, apiVersion: '2027-01' }))).toEqual({
      kind: 'json',
      value: {},
      poweredBy: null,
      apiVersion: '2027-01',
    });
    expect(read(answer(200, '{broken', json))).toEqual({ kind: 'unexpected-answer' });
    expect(read(answer(200, 'plain', { contentType: 'text/plain' }))).toEqual({
      kind: 'unexpected-answer',
    });
    expect(read(answer(401))).toEqual({ kind: 'password' });
    expect(read(answer(403))).toEqual({ kind: 'refused' });
    expect(read(answer(404, '', { poweredBy: 'Shopify, Oxygen, Hydrogen' }))).toEqual({
      kind: 'not-available',
      status: 404,
      poweredBy: 'Shopify, Oxygen, Hydrogen',
    });
    expect(read(answer(410))).toMatchObject({ kind: 'not-available', status: 410 });
    expect(read(answer(430))).toEqual({ kind: 'blocked' });
    expect(read(answer(429, '', { retryAfter: '120' }))).toEqual({
      kind: 'rate-limited',
      retryAfterMs: 120_000,
    });
    expect(read(answer(503))).toEqual({ kind: 'server-error' });
    expect(read({ kind: 'redirected' })).toEqual({ kind: 'redirected' });
  });

  it('[F5] a challenge is a challenge at any status (Cloudflare’s header)', () => {
    for (const status of [200, 403, 503]) {
      expect(read(answer(status, '<html>', { cfMitigated: 'challenge' }))).toEqual({
        kind: 'challenge',
      });
    }
  });

  it('[F5] a 200 HTML page is never "no results": password page or unexpected page', () => {
    const html = { contentType: 'text/html; charset=utf-8' };
    const password =
      '<form method="post" action="/password" id="login_form" accept-charset="UTF-8" ' +
      'class="storefront-password-form"><input type="hidden" name="form_type" ' +
      'value="storefront_password" /><input type="hidden" name="utf8" value="✓" /></form>';
    expect(read(answer(200, password, html))).toEqual({ kind: 'password' });
    expect(read(answer(200, '<html><body>Home</body></html>', html))).toEqual({
      kind: 'unexpected-page',
    });
  });

  it('[F2] a page asked for as HTML is the answer; a password page or JSON is not', () => {
    const html = { contentType: 'text/html; charset=utf-8', poweredBy: 'Shopify' };
    const asHtml = (raw: RawAnswer): Answer => readAnswer(raw, now, 'html');
    expect(asHtml(answer(200, '<p>Home</p>', html))).toEqual({
      kind: 'html',
      text: '<p>Home</p>',
      poweredBy: 'Shopify',
    });
    expect(
      asHtml(answer(200, '<input name="form_type" value="storefront_password">', html)),
    ).toEqual({ kind: 'password' });
    expect(asHtml(answer(200, '{"a":1}', { contentType: 'application/json' }))).toEqual({
      kind: 'unexpected-answer',
    });
    expect(asHtml(answer(404, '<p>Not found</p>', html))).toMatchObject({ kind: 'not-available' });
  });

  it('recognises the password form only by its own input', () => {
    expect(isPasswordPage("<input value='storefront_password' name='form_type'>")).toBe(true);
    expect(isPasswordPage('<input name=form_type value=storefront_password>')).toBe(true);
    expect(isPasswordPage('<p>storefront_password</p><input name="form_type" value="x">')).toBe(
      false,
    );
    expect(isPasswordPage('<input name="form_type_x" value="storefront_password">')).toBe(false);
  });

  it('reads Retry-After as seconds or a date, and falls back to 60 s', () => {
    expect(retryAfterMs('30', now)).toBe(30_000);
    expect(retryAfterMs('Fri, 11 Dec 2026 12:02:00 GMT', now)).toBe(120_000);
    expect(retryAfterMs('Fri, 11 Dec 2026 11:00:00 GMT', now)).toBe(0);
    expect(retryAfterMs(null, now)).toBe(60_000);
    expect(retryAfterMs('soon', now)).toBe(60_000);
    expect(retryAfterMs('-5', now)).toBe(60_000);
  });
});

describe('HostLimiter', () => {
  it('[F5] starts at 2, grows by 1 after 20 successes, never above the user’s setting', () => {
    const limiter = new HostLimiter('store', 3);
    expect(limiter.target).toBe(2);
    for (let i = 0; i < 20; i += 1) limiter.succeeded();
    expect(limiter.target).toBe(3);
    for (let i = 0; i < 40; i += 1) limiter.succeeded();
    expect(limiter.target).toBe(3);
    expect(new HostLimiter('store', 99).ceiling).toBe(4);
    expect(new HostLimiter('cdn').ceiling).toBe(6);
    expect(new HostLimiter('store', 1).target).toBe(1);
  });

  it('[F14] a lowered ceiling applies at once; a raised one lets the target grow again (V220)', () => {
    const limiter = new HostLimiter('store', 4);
    for (let i = 0; i < 40; i += 1) limiter.succeeded();
    expect(limiter.target).toBe(4);
    limiter.setCeiling(1);
    expect(limiter).toMatchObject({ ceiling: 1, target: 1 });
    limiter.setCeiling(9);
    expect(limiter).toMatchObject({ ceiling: 4, target: 1 });
    for (let i = 0; i < 20; i += 1) limiter.succeeded();
    expect(limiter.target).toBe(2);
  });

  it('[F5] a 429 halves and waits; a long wait or three at one request pauses', () => {
    const limiter = new HostLimiter('store');
    expect(limiter.limited(10_000, 1_000)).toEqual({ kind: 'wait', until: 11_000 });
    expect(limiter.target).toBe(1);
    expect(limiter.limited(1_000, 20_000)).toEqual({ kind: 'wait', until: 21_000 });
    expect(limiter.limited(1_000, 30_000)).toEqual({ kind: 'wait', until: 31_000 });
    expect(limiter.limited(1_000, 40_000)).toEqual({ kind: 'pause', until: 41_000 });

    const patient = new HostLimiter('store');
    expect(patient.limited(5 * 60_000 + 1, 0)).toEqual({ kind: 'pause', until: 300_001 });
  });

  it('[D36] another window’s 429 lowers this one: the lower target and later wait win', () => {
    const limiter = new HostLimiter('store', 4);
    limiter.merge({ target: 1, waitUntil: 5_000 });
    expect(limiter.shared()).toEqual({ target: 1, waitUntil: 5_000 });
    limiter.merge({ target: 3, waitUntil: 1_000 });
    expect(limiter.shared()).toEqual({ target: 1, waitUntil: 5_000 });
  });

  it('backs off 1, 2, 4 … 60 s, ±20 %', () => {
    const middle = (): number => 0.5;
    expect([1, 2, 3, 6, 7, 9].map((retry) => backoffMs(retry, middle))).toEqual([
      1_000, 2_000, 4_000, 32_000, 60_000, 60_000,
    ]);
    expect(backoffMs(1, () => 0)).toBe(800);
    expect(backoffMs(1, () => 1)).toBe(1_200);
  });
});

describe('limitedRequest', () => {
  function run(answers: Answer[], extra: Partial<LimitedRequestDeps> = {}) {
    let clock = 0;
    const sleeps: number[] = [];
    const attempt = vi.fn((): Promise<Answer> =>
      Promise.resolve(answers.shift() ?? { kind: 'network-error' }),
    );
    const deps: LimitedRequestDeps = {
      limiter: new HostLimiter('store'),
      attempt,
      now: () => clock,
      sleep: (ms) => {
        sleeps.push(ms);
        clock += ms;
        return Promise.resolve(true);
      },
      random: () => 0.5,
      online: () => true,
      ...extra,
    };
    return { result: limitedRequest(deps), attempt, sleeps, deps };
  }

  it('[F5-FB] one try, where one was asked for: a failure or an odd answer isn’t asked about again', async () => {
    const failures: [Answer, string][] = [
      [{ kind: 'server-error' }, 'failed'],
      [{ kind: 'network-error' }, 'failed'],
      [{ kind: 'timeout' }, 'failed'],
      [{ kind: 'unexpected-answer' }, 'unexpected-answer'],
    ];
    for (const [answer, kind] of failures) {
      const { result, attempt } = run([answer, answer], { once: true });
      expect((await result).kind, answer.kind).toBe(kind);
      expect(attempt).toHaveBeenCalledTimes(1);
    }
    // A store that asks to wait is still waited for: that is no failure (§5.4).
    const limited = run(
      [
        { kind: 'rate-limited', retryAfterMs: 1_000 },
        { kind: 'json', value: {}, poweredBy: null },
      ],
      { once: true },
    );
    expect((await limited.result).kind).toBe('json');
  });

  it('[F5] waits for Retry-After, then succeeds; the wait is shared', async () => {
    const share = vi.fn();
    const { result, sleeps, deps } = run(
      [
        { kind: 'rate-limited', retryAfterMs: 2_000 },
        { kind: 'json', value: {}, poweredBy: null },
      ],
      { share },
    );
    expect(await result).toEqual({ kind: 'json', value: {}, poweredBy: null });
    expect(sleeps).toEqual([2_000]);
    expect(share).toHaveBeenCalledWith({ target: 1, waitUntil: 2_000 });
    expect(deps.limiter.target).toBe(1);
  });

  it('[F5] 429s that don’t clear pause with the time to resume', async () => {
    const limited: Answer = { kind: 'rate-limited', retryAfterMs: 1_000 };
    const { result } = run([limited, limited, limited, limited]);
    expect(await result).toEqual({ kind: 'paused', until: 4_000 });
  });

  it('[F5] retries server and network errors five times with backoff, then fails', async () => {
    const { result, attempt, sleeps } = run([
      { kind: 'server-error' },
      { kind: 'timeout' },
      { kind: 'network-error' },
      { kind: 'server-error' },
      { kind: 'server-error' },
      { kind: 'server-error' },
    ]);
    expect(await result).toEqual({ kind: 'failed', last: 'server-error' });
    expect(attempt).toHaveBeenCalledTimes(6);
    expect(sleeps).toEqual([1_000, 2_000, 4_000, 8_000, 16_000]);
  });

  it('[F5] offline doesn’t use up retries: it stops at once and says so', async () => {
    const { result, attempt } = run([{ kind: 'network-error' }], { online: () => false });
    expect(await result).toEqual({ kind: 'offline' });
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('[D56] once the click’s access has ended, a failed request means that, not a network fault', async () => {
    const ended = run([{ kind: 'network-error' }], { accessEnded: () => true });
    expect(await ended.result).toEqual({ kind: 'access-ended' });
    expect(ended.attempt).toHaveBeenCalledTimes(1);
    // A server error is the store's answer, whatever the access: retried as before.
    const server = run([{ kind: 'server-error' }, { kind: 'json', value: {}, poweredBy: null }], {
      accessEnded: () => true,
    });
    expect((await server.result).kind).toBe('json');
  });

  it('[D41] an answer of the wrong shape is retried once, then reported', async () => {
    const wrong: Answer = { kind: 'json', value: { errors: 'x' }, poweredBy: null };
    const { result, attempt } = run([wrong, wrong], { accept: () => false });
    expect(await result).toEqual({ kind: 'unexpected-answer' });
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('stops for good on a password page, a challenge, a 430 or a refusal', async () => {
    for (const final of [
      { kind: 'password' },
      { kind: 'challenge' },
      { kind: 'blocked' },
      { kind: 'refused' },
    ] satisfies Answer[]) {
      const { result, attempt } = run([final]);
      expect(await result).toEqual(final);
      expect(attempt).toHaveBeenCalledTimes(1);
    }
  });

  it('a cancel while waiting ends the request', async () => {
    const { result } = run([{ kind: 'server-error' }], { sleep: () => Promise.resolve(false) });
    expect(await result).toEqual({ kind: 'cancelled' });
  });
});

describe('withRequestSlot', () => {
  /** Enough of Web Locks for slot names: exclusive, `ifAvailable`, a queue per name. */
  function fakeLocks(): LockManager {
    const held = new Set<string>();
    const queues = new Map<string, (() => void)[]>();
    const release = (name: string): void => {
      held.delete(name);
      queues.get(name)?.shift()?.();
    };
    return {
      async request(name: string, ...args: unknown[]) {
        const callback = args.at(-1) as (lock: Lock | null) => Promise<unknown>;
        const options = (args.length === 2 ? args[0] : {}) as LockOptions;
        if (held.has(name)) {
          if (options.ifAvailable === true) return callback(null);
          await new Promise<void>((resolve) => {
            const queue = queues.get(name) ?? [];
            queue.push(resolve);
            queues.set(name, queue);
          });
        }
        held.add(name);
        try {
          return await callback({ name, mode: 'exclusive' } as Lock);
        } finally {
          release(name);
        }
      },
      query: () => Promise.resolve({ held: [], pending: [] }),
    } as LockManager;
  }

  it('[D36] never has more requests in flight to a host than its target', async () => {
    const locks = fakeLocks();
    let inFlight = 0;
    let most = 0;
    const work = async (): Promise<void> => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
    };
    await Promise.all(
      Array.from({ length: 12 }, () => withRequestSlot(locks, 'shop.example', 2, work)),
    );
    expect(most).toBe(2);
  });
});
