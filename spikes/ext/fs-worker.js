// Spike 5 — throwaway code (docs/spikes.md). Can a Worker write with createWritable()?
// 'opfs-check' uses the origin-private file system (no picker needed, so it can run unattended);
// 'write' uses a folder handle the user picked in the panel and posted here.

self.onmessage = async ({ data }) => {
  const t0 = performance.now();
  try {
    if (data.type === 'opfs-check') {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle('spike-5.bin', { create: true });
      const hasCreateWritable = typeof handle.createWritable === 'function';
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(1024 * 1024));
      await writable.close();
      const size = (await handle.getFile()).size;
      await root.removeEntry('spike-5.bin');
      self.postMessage({ ok: size === 1024 * 1024, hasCreateWritable, size });
      return;
    }
    if (data.type === 'write') {
      const handle = await data.folder.getFileHandle(data.name, { create: true });
      self.postMessage({ ok: true, written: await writeChunks(handle, data.sizeMB), ms: ms(t0) });
    }
  } catch (e) {
    self.postMessage({ ok: false, error: String(e?.message ?? e), ms: ms(t0) });
  }
};

async function writeChunks(handle, sizeMB) {
  const chunk = new Uint8Array(16 * 1024 * 1024).fill(7);
  const writable = await handle.createWritable();
  for (let i = 0; i < sizeMB / 16; i += 1) await writable.write(chunk);
  await writable.close();
  return (await handle.getFile()).size;
}

const ms = (t0) => Math.round(performance.now() - t0);
