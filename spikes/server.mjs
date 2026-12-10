// M0.5 spike fixture server — throwaway code (docs/spikes.md). Local only: binds to 127.0.0.1.
// Logs what Chrome sends (cookies, Sec-Fetch-*) per request tag, so a spike can see whether
// cookies went out without reading them in the page.
import { createServer } from 'node:http';

const PORT = Number(process.env.SPIKE_PORT ?? 8765);
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
);

let log = [];
let tlsAttempts = 0;

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const tag = url.searchParams.get('tag');
  if (tag) {
    log.push({
      tag,
      host: req.headers.host,
      path: url.pathname,
      cookie: req.headers.cookie ?? null,
      secFetchSite: req.headers['sec-fetch-site'] ?? null,
      secFetchMode: req.headers['sec-fetch-mode'] ?? null,
      secFetchDest: req.headers['sec-fetch-dest'] ?? null,
      origin: req.headers.origin ?? null,
      referer: req.headers.referer ?? null,
      accept: req.headers.accept ?? null,
    });
  }
  const cors = url.searchParams.get('cors') === '1' ? { 'access-control-allow-origin': '*' } : {};

  switch (url.pathname) {
    case '/health':
      return send(res, 200, 'text/plain', 'ok');
    case '/log':
      return send(res, 200, 'application/json', JSON.stringify({ log, tlsAttempts }));
    case '/reset':
      log = [];
      tlsAttempts = 0;
      return send(res, 200, 'text/plain', 'reset');
    case '/set-cookies':
      // SameSite=None needs Secure; Chrome accepts Secure cookies on http://localhost only.
      res.setHeader('set-cookie', [
        'ss_none=1; SameSite=None; Secure; Path=/',
        'ss_lax=1; SameSite=Lax; Path=/',
        'ss_strict=1; SameSite=Strict; Path=/',
        'ss_default=1; Path=/',
      ]);
      return send(res, 200, 'text/html', '<!doctype html><title>cookies set</title><p>cookies set');
    case '/page.html':
      return send(res, 200, 'text/html', '<!doctype html><title>spike page</title><p>spike page');
    case '/img.png':
      return send(res, 200, 'image/png', PNG_1PX, cors);
    case '/doc.pdf':
      return send(res, 200, 'application/pdf', PDF, cors);
    case '/file.bin': {
      const kb = Math.min(Number(url.searchParams.get('kb') ?? 64), 1024 * 1024);
      return send(res, 200, 'application/octet-stream', Buffer.alloc(kb * 1024, 7), cors);
    }
    default:
      return send(res, 404, 'text/plain', 'not found');
  }
});

// A browser trying https:// on this plain-http port sends a TLS handshake: count it, so the
// http:// spike can tell whether Chrome tried to upgrade the request first.
server.on('clientError', (_err, socket) => {
  tlsAttempts += 1;
  socket.destroy();
});

function send(res, status, type, body, extra = {}) {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(body);
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`spike server on http://localhost:${PORT}`);
});
