// A local web server for the page-state and store-state tests (docs/DESIGN.md §13.2). Chromium maps
// every `.test` name to it (--host-resolver-rules), so no test page ever reaches the network. Each
// store host answers `/meta.json` the way one kind of store does (SRS B5 S3–S6), and the server
// records what each of those requests carried, so tests can check it (no cookies, no referrer).
// `/` is a store's home page, which only the panel asks for (F2 fallback): no test opens it.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { resolve } from 'node:path';

const PAGES = resolve('tests/e2e/pages');

/** The smallest PDF Chrome's viewer opens (the M0.5 spike's file). */
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
);

/** A made-up store's details, with the 16 keys every online store in the store matrix sent. */
export const FIXTURE_META = {
  id: 61234567890,
  name: 'Fixture Store',
  city: 'Lahore',
  province: 'Punjab',
  country: 'PK',
  currency: 'PKR',
  domain: 'shop.test',
  url: 'https://shop.test',
  myshopify_domain: 'fixture-store.myshopify.com',
  description: 'A store made up for tests.',
  ships_to_countries: ['PK'],
  money_format: 'Rs.{{amount}}',
  published_collections_count: 3,
  published_products_count: 42,
  shopify_pay_enabled_card_brands: [],
  offers_shop_pay_installments: false,
};

/** The password template's form, as Shopify's Liquid `form` tag documents its output. */
const PASSWORD_FORM =
  '<form method="post" action="/password" id="login_form" accept-charset="UTF-8" ' +
  'class="storefront-password-form"><input type="hidden" name="form_type" ' +
  'value="storefront_password" /><input type="hidden" name="utf8" value="✓" />' +
  '<input type="password" name="password" /></form>';

/** One store host per answer (store matrix and §5.4). Any other host: 404, as on a plain site. */
export const STORES = {
  online: 'shop.test',
  hydrogen: 'hydrogen.test',
  password: 'password.test',
  locked: 'locked.test',
  /** Closed, yet `/meta.json` still answers with the store's details (store matrix row 6). */
  closed: 'closed.test',
  challenge: 'challenge.test',
  blocked: 'blocked.test',
  limited: 'limited.test',
  moved: 'moved.test',
} as const;

export interface SeenRequest {
  host: string;
  path: string;
  cookie: string | undefined;
  referer: string | undefined;
}

export interface PageServer {
  url(host: string, path: string): string;
  /** Requests for `/meta.json`, the home page and the address `moved.test` points to, oldest first. */
  seen: SeenRequest[];
  /** Holds the host's `/meta.json` answers until the returned function is called. */
  hold(host: string): () => void;
  close(): Promise<void>;
}

function send(
  response: ServerResponse,
  type: string,
  body: Buffer | string,
  status = 200,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
  response.end(body);
}

function answerMeta(host: string, port: number, response: ServerResponse): void {
  switch (host) {
    case STORES.online:
    case STORES.closed:
      return send(response, 'application/json; charset=utf-8', JSON.stringify(FIXTURE_META), 200, {
        'powered-by': 'Shopify',
        'access-control-allow-origin': '*',
      });
    case STORES.hydrogen:
      return send(response, 'text/html', '<h1>Not found</h1>', 404, {
        'powered-by': 'Shopify, Oxygen, Hydrogen',
      });
    case STORES.password:
      return send(
        response,
        'text/html; charset=utf-8',
        `<html><body>${PASSWORD_FORM}</body></html>`,
      );
    case STORES.locked:
      return send(response, 'text/plain', '', 302, { location: '/password' });
    case STORES.challenge:
      return send(response, 'text/html', '<title>Just a moment...</title>', 403, {
        'cf-mitigated': 'challenge',
      });
    case STORES.blocked:
      return send(response, 'text/plain', 'Security rejection', 430);
    case STORES.limited:
      return send(response, 'text/plain', 'Too many requests', 429, { 'retry-after': '600' });
    case STORES.moved:
      return send(response, 'text/plain', '', 301, {
        location: `http://other.test:${port}/meta-target`,
      });
    default:
      return send(response, 'text/plain', 'Not found', 404);
  }
}

export async function startPageServer(): Promise<PageServer> {
  const sockets = new Set<Socket>();
  const seen: SeenRequest[] = [];
  const held = new Map<string, Promise<void>>();
  let port = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    const host = (request.headers.host ?? '').replace(/:\d+$/, '');
    if (path === '/meta.json' || path === '/meta-target' || path === '/') {
      seen.push({ host, path, cookie: request.headers.cookie, referer: request.headers.referer });
    }
    if (path === '/meta-target') return send(response, 'application/json', '{}');
    if (path === '/meta.json') {
      void (held.get(host) ?? Promise.resolve()).then(() => answerMeta(host, port, response));
      return;
    }
    // Never answered: the page that loads it stays "loading" (closed with the server).
    if (path === '/hang') return;
    if (path === '/doc.pdf') return send(response, 'application/pdf', PDF);
    const named: Record<string, string> = {
      '/': 'home.html',
      '/admin/products': 'admin.html',
      '/password': 'password.html',
    };
    // Password pages other than a theme's: Shopify's generic one, and one without Shopify's marks.
    const ownPassword: Record<string, string> = {
      [STORES.closed]: 'password-generic.html',
      [STORES.locked]: 'password-unmarked.html',
    };
    const name =
      (path === '/password' ? ownPassword[host] : undefined) ?? named[path] ?? path.slice(1);
    if (!/^[a-z-]+\.html$/.test(name)) return send(response, 'text/plain', 'Not found', 404);
    let body: Buffer;
    try {
      body = readFileSync(resolve(PAGES, name));
    } catch {
      return send(response, 'text/plain', 'Not found', 404);
    }
    send(response, 'text/html; charset=utf-8', body);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
  return {
    url: (host, path) => `http://${host}:${port}${path}`,
    seen,
    hold: (host) => {
      let release = (): void => undefined;
      held.set(host, new Promise<void>((done) => (release = done)));
      return () => {
        held.delete(host);
        release();
      };
    },
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
}
