// Spike 19 — throwaway code (docs/spikes.md). Stitches frames into one tall OffscreenCanvas the
// way a full-page screenshot would, checks every frame landed, and times PNG/JPEG encoding.
// Posts one result per size, so a crash at a large size still leaves the smaller results.

self.onmessage = async ({ data }) => {
  if (data.part) return void self.postMessage(await makePart(data.part, data.frameHeight));
  for (const size of data.sizes) self.postMessage(await tryCanvas(size, data.frameHeight));
  self.postMessage({ done: true });
};

// Spike 20: one finished PNG part, handed back as a Blob (the offscreen document's request).
async function makePart({ width, height }, frameHeight) {
  try {
    const t0 = performance.now();
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    const frame = new OffscreenCanvas(width, frameHeight);
    const fctx = frame.getContext('2d');
    for (let y = 0, i = 0; y < height; y += frameHeight, i += 1) {
      paintFrame(fctx, width, frameHeight, i);
      const bitmap = frame.transferToImageBitmap();
      ctx.drawImage(bitmap, 0, y);
      bitmap.close();
    }
    const drawMs = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return { ok: true, blob, drawMs, pngMs: Math.round(performance.now() - t1) };
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e) };
  }
}

async function tryCanvas({ width, height }, frameHeight) {
  const base = { width, height, megapixels: Math.round((width * height) / 1e6) };
  const t0 = performance.now();
  try {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ...base, ok: false, error: 'getContext returned null' };
    const frame = new OffscreenCanvas(width, frameHeight);
    const fctx = frame.getContext('2d');
    let frames = 0;
    for (let y = 0; y < height; y += frameHeight) {
      paintFrame(fctx, width, frameHeight, frames);
      const bitmap = frame.transferToImageBitmap();
      ctx.drawImage(bitmap, 0, y);
      bitmap.close();
      frames += 1;
    }
    let badFrames = 0;
    for (let i = 0; i < frames; i += 1) {
      const y = Math.min(height - 1, i * frameHeight + (frameHeight >> 1));
      const [r, g, b] = ctx.getImageData(4, y, 1, 1).data;
      const [er, eg, eb] = frameColour(i);
      if (Math.abs(r - er) > 2 || Math.abs(g - eg) > 2 || Math.abs(b - eb) > 2) badFrames += 1;
    }
    const drawMs = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const png = await canvas.convertToBlob({ type: 'image/png' });
    const pngMs = Math.round(performance.now() - t1);
    const t2 = performance.now();
    const jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const jpgMs = Math.round(performance.now() - t2);
    canvas.width = 1; // let the memory go before the next size
    return {
      ...base,
      ok: badFrames === 0 && png.size > 0,
      frames,
      badFrames,
      drawMs,
      pngMs,
      pngMB: +(png.size / 1e6).toFixed(1),
      jpgMs,
      jpgMB: +(jpg.size / 1e6).toFixed(1),
    };
  } catch (e) {
    return {
      ...base,
      ok: false,
      error: String(e?.message ?? e),
      ms: Math.round(performance.now() - t0),
    };
  }
}

function frameColour(i) {
  return [(i * 37 + 40) % 256, (i * 91 + 20) % 256, (i * 53 + 60) % 256];
}

// A strip of known colour on the left (checked later), and gradient plus text elsewhere so PNG
// encoding costs about what a real page would, not what a flat colour would.
function paintFrame(ctx, width, height, i) {
  const [r, g, b] = frameColour(i);
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.fillRect(0, 0, width, height);
  const grad = ctx.createLinearGradient(16, 0, width, height);
  grad.addColorStop(0, '#f4f1ea');
  grad.addColorStop(1, '#2b3a55');
  ctx.fillStyle = grad;
  ctx.fillRect(16, 0, width - 16, height);
  ctx.fillStyle = '#111';
  ctx.font = '28px sans-serif';
  for (let line = 0; line < height / 40; line += 1) {
    ctx.fillText(`Frame ${i} line ${line} — product title, price 12.50, sale`, 40, 30 + line * 40);
  }
}
