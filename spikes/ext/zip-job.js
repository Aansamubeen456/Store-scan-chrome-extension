// Spike 16 — throwaway code (docs/spikes.md). One zip.js 2.25.1 job (DESIGN D5, §9.3): images
// stored, not compressed, with `useWebWorkers: false`. Run by zip-worker.js (the real setting) and
// by zip-page.js (a page, only so the JavaScript heap can be read).

// performance.memory exists on pages only (exact with --enable-precise-memory-info); gc() only
// with --js-flags=--expose-gc. Both are the automated run's flags.
const heap = () => globalThis.performance.memory?.usedJSHeapSize ?? null;
const mb = (bytes) => (bytes === null ? null : +(bytes / 1048576).toFixed(1));
const collect = () => globalThis.gc?.();

// Some handles a real store has: accents, Arabic, Cyrillic, Japanese, an emoji.
const UNICODE_HANDLES = ['café-crème', 'عباية-سوداء', 'кроссовки', '日本の茶碗', 'gift-🎁-box'];

function entryName(i, perProduct) {
  const product = Math.floor(i / perProduct);
  const handle =
    product < UNICODE_HANDLES.length
      ? UNICODE_HANDLES[product]
      : `product-${String(product).padStart(5, '0')}`;
  return `${handle}/${String((i % perProduct) + 1).padStart(2, '0')}.jpg`;
}

export async function build(job) {
  const { entries, minKB, maxKB, writer, perProduct = 4 } = job;
  const t0 = performance.now();
  const zip = await import('./vendor/zipjs/lib/zip-core.js');
  const importMs = Math.round(performance.now() - t0);

  // Image-like bytes: random, so nothing compresses, from one pool so making them costs little.
  const pool = new Uint8Array((maxKB + 1024) * 1024);
  for (let i = 0; i < pool.length; i += 65536) crypto.getRandomValues(pool.subarray(i, i + 65536));

  let target;
  let output;
  let opfsHandle;
  if (writer === 'opfs' || writer === 'opfs-batched') {
    const root = await navigator.storage.getDirectory();
    opfsHandle = await root.getFileHandle(job.name, { create: true });
    target = await opfsHandle.createWritable();
    if (writer === 'opfs-batched') target = batched(target, (job.batchMB ?? 4) * 1048576);
  } else {
    output = new zip.BlobWriter('application/zip');
    target = output;
  }

  collect();
  const heapStart = heap();
  let heapPeak = heapStart;
  const samples = [];
  const zipWriter = new zip.ZipWriter(target, { useWebWorkers: false, level: 0 });
  const date = new Date('2026-12-11T00:00:00Z');
  let inputBytes = 0;
  const t1 = performance.now();
  for (let i = 0; i < entries; i += 1) {
    const size = (minKB + ((i * 7919) % (maxKB - minKB + 1))) * 1024;
    const offset = (i * 4099) % (pool.length - size);
    const image = new Blob([pool.subarray(offset, offset + size)], { type: 'image/jpeg' });
    inputBytes += size;
    await zipWriter.add(entryName(i, perProduct), new zip.BlobReader(image), {
      lastModDate: date,
    });
    if (i % 250 === 249) {
      const now = heap();
      if (now !== null && now > heapPeak) heapPeak = now;
      if (i % 1000 === 999) samples.push({ entries: i + 1, heapMB: mb(now) });
    }
  }
  const closed = await zipWriter.close();
  const writeMs = Math.round(performance.now() - t1);
  const heapAtEnd = heap();
  collect();
  const heapAfterGc = heap();

  const file = opfsHandle ? await opfsHandle.getFile() : closed;
  return {
    ok: true,
    name: job.name,
    writer,
    entries,
    inputMB: mb(inputBytes),
    zipMB: mb(file.size),
    importMs,
    writeMs,
    mbPerSecond: +(inputBytes / 1048576 / (writeMs / 1000)).toFixed(0),
    heap: {
      available: heapStart !== null,
      startMB: mb(heapStart),
      peakMB: mb(heapPeak),
      endMB: mb(heapAtEnd),
      afterGcMB: mb(heapAfterGc),
      samples,
    },
    archive: await readEnd(file),
    file,
  };
}

// The end of the archive: the entry count, and whether a Zip64 record is there.
async function readEnd(file) {
  const tailSize = Math.min(file.size, 1024);
  const tail = new DataView(await file.slice(file.size - tailSize).arrayBuffer());
  let eocd = -1;
  for (let p = tailSize - 22; p >= 0; p -= 1) {
    if (tail.getUint32(p, true) === 0x06054b50) {
      eocd = p;
      break;
    }
  }
  if (eocd < 0) return { error: 'no end-of-central-directory record' };
  const result = { classicEntryCount: tail.getUint16(eocd + 10, true), zip64: false };
  const locator = eocd - 20;
  if (locator >= 0 && tail.getUint32(locator, true) === 0x07064b50) {
    const at = Number(tail.getBigUint64(locator + 8, true));
    const record = new DataView(await file.slice(at, at + 56).arrayBuffer());
    result.zip64 = record.getUint32(0, true) === 0x06064b50;
    result.zip64EntryCount = Number(record.getBigUint64(32, true));
  }
  return result;
}

// Collects zip.js's many small writes (headers, descriptors) into one write per `size` bytes: each
// write to a file is a round trip to the browser process.
function batched(file, size) {
  let buffer = new Uint8Array(size);
  let used = 0;
  const flush = async () => {
    if (!used) return;
    await file.write(buffer.subarray(0, used));
    buffer = new Uint8Array(size);
    used = 0;
  };
  return new WritableStream({
    async write(chunk) {
      for (let offset = 0; offset < chunk.length;) {
        const n = Math.min(size - used, chunk.length - offset);
        buffer.set(chunk.subarray(offset, offset + n), used);
        used += n;
        offset += n;
        if (used === size) await flush();
      }
    },
    async close() {
      await flush();
      await file.close();
    },
    abort: (reason) => file.abort(reason),
  });
}
