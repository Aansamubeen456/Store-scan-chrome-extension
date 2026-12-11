// Spike 20 — throwaway code (docs/spikes.md). The offscreen document of DESIGN D65: it runs the
// image worker and makes blob addresses, which the service worker hands to Chrome's downloader.
// It answers only messages addressed to it, from this extension.

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target !== 'offscreen' || sender.id !== chrome.runtime.id) return undefined;
  handle(message).then(sendResponse, (e) =>
    sendResponse({ ok: false, error: String(e?.message ?? e) }),
  );
  return true; // the answer comes later
});

async function handle(message) {
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  if (message.type === 'bytes') return blobAnswer(makeBytes(message.sizeMB), ms);
  if (message.type === 'png') {
    const part = await partFromWorker(message.width, message.height);
    if (!part.ok) return part;
    return { ...blobAnswer(part.blob, ms), drawMs: part.drawMs, pngMs: part.pngMs };
  }
  if (message.type === 'frame') {
    // A frame arrives as the data: address captureVisibleTab gives; decode it as the worker would.
    const bitmap = await createImageBitmap(await (await fetch(message.dataUrl)).blob());
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { ok: true, chars: message.dataUrl.length, ...size, ms: ms() };
  }
  if (message.type === 'revoke') {
    URL.revokeObjectURL(message.url);
    return { ok: true };
  }
  return { ok: false, error: `unknown type ${message.type}` };
}

function blobAnswer(blob, ms) {
  return { ok: true, url: URL.createObjectURL(blob), size: blob.size, type: blob.type, ms: ms() };
}

function makeBytes(sizeMB) {
  const chunkMB = Math.min(16, sizeMB);
  const chunk = new Uint8Array(chunkMB * 1024 * 1024);
  for (let i = 0; i < chunk.length; i += 4096) chunk[i] = i & 255;
  const parts = [];
  for (let i = 0; i < sizeMB / chunkMB; i += 1) parts.push(chunk);
  return new Blob(parts, { type: 'application/octet-stream' });
}

// The same image worker spike 19 used, asked for one finished part.
function partFromWorker(width, height) {
  return new Promise((resolve) => {
    const worker = new Worker('canvas-worker.js', { type: 'module' });
    const done = (value) => {
      worker.terminate();
      resolve(value);
    };
    worker.onmessage = ({ data }) => done(data);
    worker.onerror = (e) => done({ ok: false, error: `worker error: ${e.message}` });
    worker.postMessage({ part: { width, height }, frameHeight: 1600 });
  });
}
