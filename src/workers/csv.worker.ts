// The export worker (docs/DESIGN.md §4.5, §8.1): reads the saved products itself, builds the files
// chunk by chunk, runs the upload tool's validator over a Shopify CSV's parts (§8.5), and hands the
// panel complete files. One job each: the panel ends the worker when it has its answer, or to
// cancel.
import {
  ExportText,
  type ExportContent,
  type ExportCounts,
  type TextContent,
} from '../core/export/build';
import type { ExportMessage, ExportRequest } from '../core/export/protocol';
import { ShopifyParts, type FinishedPart } from '../core/export/shopify-parts';
import { checkPart } from '../core/export/validate-part';
import { exportChunks, type ExportChunk } from '../db/export';
import { openExact, type StoreScanDb } from '../db/open';
import { placeProducts } from '../db/placing';
import { errorName } from '../shared/diagnostics';
import { SHOPIFY_PART_BYTES } from '../shared/limits';

const say = (message: ExportMessage): void => self.postMessage(message);

interface Built {
  files: Blob[];
  counts: ExportCounts;
}

type Chunks = AsyncIterable<ExportChunk>;

/** The analysis CSV and JSON: one file. */
async function writeText(content: TextContent, chunks: Chunks): Promise<Built> {
  const text = new ExportText(content);
  // Each chunk becomes a Blob at once: Chrome keeps those outside this worker's memory, on disk
  // when they grow, so the file can be far larger than what is held here (F8).
  const pieces: Blob[] = [new Blob([text.head()])];
  for await (const { products, missing } of chunks) {
    text.counts.missing += missing;
    pieces.push(new Blob(products.map(({ product, row }) => text.product(product, row))));
    say({ kind: 'progress', done: text.counts.products });
  }
  pieces.push(new Blob([text.tail()]));
  const type = content.format === 'json' ? 'application/json' : 'text/csv';
  return { files: [new Blob(pieces, { type })], counts: text.counts };
}

/** The Shopify CSV: parts, each checked when it is complete. One part at most is held here. */
async function writeParts(parts: ShopifyParts, chunks: Chunks): Promise<Built> {
  const files: Blob[] = [];
  const finish = (part: FinishedPart): void => {
    checkPart(parts.check, part);
    files.push(new Blob([part.bytes], { type: 'text/csv' }));
  };
  for await (const { products, missing } of chunks) {
    parts.counts.missing += missing;
    for (const { product, row } of products) parts.add(product, row).forEach(finish);
    say({ kind: 'progress', done: parts.counts.products });
  }
  const last = parts.end();
  if (last !== null) finish(last);
  return { files, counts: parts.counts };
}

async function partsOf(
  db: StoreScanDb,
  { shopify, myshopifyDomain, placing }: Extract<ExportContent, { format: 'shopify-csv' }>,
): Promise<ShopifyParts> {
  const placed = placing === null ? null : await placeProducts(db, placing.runId, placing.rule);
  return new ShopifyParts(shopify, myshopifyDomain, SHOPIFY_PART_BYTES, placed);
}

async function write({ snapshotId, productIds, content }: ExportRequest): Promise<void> {
  const db = await openExact();
  try {
    const chunks = exportChunks(db, snapshotId, productIds);
    const built =
      content.format === 'shopify-csv'
        ? await writeParts(await partsOf(db, content), chunks)
        : await writeText(content, chunks);
    say({ kind: 'done', ...built });
  } finally {
    db.close();
  }
}

self.addEventListener('message', (event: MessageEvent<ExportRequest>) => {
  write(event.data).catch((error: unknown) => say({ kind: 'failed', errorName: errorName(error) }));
});
