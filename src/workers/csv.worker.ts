// The export worker (docs/DESIGN.md §4.5, §8.1): reads the saved products itself, builds the file
// chunk by chunk, and hands the panel one complete file. One job each: the panel ends the worker
// when it has its answer, or to cancel.
import { ExportText } from '../core/export/build';
import type { ExportMessage, ExportRequest } from '../core/export/protocol';
import { exportChunks } from '../db/export';
import { openExact } from '../db/open';
import { errorName } from '../shared/diagnostics';

const say = (message: ExportMessage): void => self.postMessage(message);

async function write({ snapshotId, productIds, content }: ExportRequest): Promise<void> {
  const db = await openExact();
  try {
    const text = new ExportText(content);
    // Each chunk becomes a Blob at once: Chrome keeps those outside this worker's memory, on disk
    // when they grow, so the file can be far larger than what is held here (F8).
    const chunks: Blob[] = [new Blob([text.head()])];
    for await (const { products, missing } of exportChunks(db, snapshotId, productIds)) {
      text.counts.missing += missing;
      chunks.push(new Blob(products.map(({ product, row }) => text.product(product, row))));
      say({ kind: 'progress', done: text.counts.products });
    }
    chunks.push(new Blob([text.tail()]));
    const type = content.format === 'json' ? 'application/json' : 'text/csv';
    say({ kind: 'done', file: new Blob(chunks, { type }), counts: text.counts });
  } finally {
    db.close();
  }
}

self.addEventListener('message', (event: MessageEvent<ExportRequest>) => {
  write(event.data).catch((error: unknown) => say({ kind: 'failed', errorName: errorName(error) }));
});
