// The ZIP worker (docs/DESIGN.md §4.5, §9.3, §9.4; D85): one for each part of a running image job.
// Images are stored, not compressed: they already are. The library's "custom" entry is the one
// without WebAssembly and without a worker of its own (V373); with `useWebWorkers: false` it works
// right here.
import {
  BlobWriter,
  TextReader,
  Uint8ArrayReader,
  ZipWriter,
} from '@zip.js/zip.js/lib/zip-core-custom.js';
import type { ZipAnswer, ZipRequest } from '../core/images/zip-protocol';
import { errorName } from '../shared/diagnostics';
import { FOLDER_WRITE_BYTES } from '../shared/limits';

const OPTIONS = { useWebWorkers: false, level: 0 };

/** Built in memory until told to write into a file. */
let memory: ZipWriter<Blob> | null = null;
let onDisk: ZipWriter<unknown> | null = null;

/**
 * Collects the library's many small writes: each one of ours is a round trip to Chrome's own
 * process (§9.4, spike 16).
 */
async function collected(file: FileSystemFileHandle): Promise<WritableStream<Uint8Array>> {
  const out = await file.createWritable();
  const held = new Uint8Array(FOLDER_WRITE_BYTES);
  let used = 0;
  const flush = async (): Promise<void> => {
    if (used > 0) await out.write(held.subarray(0, used));
    used = 0;
  };
  return new WritableStream<Uint8Array>({
    async write(chunk) {
      for (let from = 0; from < chunk.length;) {
        const part = chunk.subarray(from, from + held.length - used);
        held.set(part, used);
        used += part.length;
        from += part.length;
        if (used === held.length) await flush();
      }
    },
    async close() {
      await flush();
      await out.close();
    },
    abort: (reason) => out.abort(reason),
  });
}

const writer = (): ZipWriter<unknown> =>
  onDisk ?? (memory ??= new ZipWriter(new BlobWriter('application/zip'), OPTIONS));

async function answer(request: ZipRequest): Promise<ZipAnswer> {
  switch (request.kind) {
    case 'open':
      onDisk = new ZipWriter(await collected(request.file), OPTIONS);
      return { kind: 'done' };
    case 'add':
      for (const path of request.paths) {
        await writer().add(path, new Uint8ArrayReader(request.bytes));
      }
      return { kind: 'done' };
    case 'add-text':
      await writer().add(request.path, new TextReader(request.text));
      return { kind: 'done' };
    case 'close': {
      const file = await writer().close();
      return { kind: 'closed', file: file instanceof Blob ? file : null };
    }
  }
}

self.addEventListener('message', (event: MessageEvent<ZipRequest>) => {
  answer(event.data).then(
    (message) => self.postMessage(message),
    (error: unknown) =>
      self.postMessage({ kind: 'failed', errorName: errorName(error) } satisfies ZipAnswer),
  );
});
