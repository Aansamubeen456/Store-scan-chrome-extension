// Serves the made-up 25,000-product store on this machine (docs/DESIGN.md §13.8). Chromium maps
// `shop.test` to it, so nothing reaches the network. Answers are ready-made: the times measured are
// the extension's, not a server's.
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { resolve } from 'node:path';
import { FIXTURE_META } from '../e2e/server';
import {
  collectionPage,
  collections,
  COLLECTIONS,
  PRODUCTS,
  type SyntheticStore,
} from './synthetic';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

export async function serve(store: SyntheticStore) {
  const page = readFileSync(resolve('tests/e2e/pages/store.html'));
  const send = (response: ServerResponse, type: string, body: Buffer | string, status = 200) => {
    response.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
    });
    response.end(body);
  };
  const json = (response: ServerResponse, value: unknown) =>
    send(response, 'application/json; charset=utf-8', JSON.stringify(value));
  const sockets = new Set<Socket>();
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const at = Number(searchParams.get('page') ?? '1');
    const type = 'application/json; charset=utf-8';
    if (pathname === '/products.json') {
      return send(response, type, store.pages[at - 1] ?? '{"products":[]}');
    }
    const handle = /^\/collections\/([^/]+)\/products\.json$/.exec(pathname)?.[1];
    if (handle !== undefined) {
      return send(response, type, (at === 1 && collectionPage(store, handle)) || '{"products":[]}');
    }
    if (pathname === '/collections.json') {
      return json(response, { collections: at === 1 ? collections : [] });
    }
    if (pathname === '/cart.js') return json(response, { currency: 'PKR', items: [] });
    if (pathname === '/meta.json') {
      return json(response, {
        ...FIXTURE_META,
        published_products_count: PRODUCTS,
        published_collections_count: COLLECTIONS,
      });
    }
    if (pathname.startsWith('/cdn/shop/files/')) return send(response, 'image/png', PNG);
    if (pathname === '/store.html') return send(response, 'text/html; charset=utf-8', page);
    send(response, 'text/plain', 'Not found', 404);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    url: (path: string) => `http://shop.test:${port}${path}`,
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
}
