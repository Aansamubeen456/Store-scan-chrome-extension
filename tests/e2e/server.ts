// A local web server for the page-state tests (docs/DESIGN.md §13.2). Chromium maps the test host
// names to it (--host-resolver-rules), so no test page ever reaches the network.
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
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

export interface PageServer {
  url(host: string, path: string): string;
  close(): Promise<void>;
}

function send(response: ServerResponse, type: string, body: Buffer | string, status = 200): void {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  response.end(body);
}

export async function startPageServer(): Promise<PageServer> {
  const sockets = new Set<Socket>();
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    // Never answered: the page that loads it stays "loading" (closed with the server).
    if (path === '/hang') return;
    if (path === '/doc.pdf') return send(response, 'application/pdf', PDF);
    const name = path === '/admin/products' ? 'admin.html' : path.slice(1);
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
  const { port } = server.address() as AddressInfo;
  return {
    url: (host, path) => `http://${host}:${port}${path}`,
    close: () =>
      new Promise<void>((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
}
