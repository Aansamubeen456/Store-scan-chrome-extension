// The history worker (docs/DESIGN.md §4.5, §7.4): reads all that is saved to say how much space each
// store takes. One question each: the panel ends it once it has the answer, or no longer wants it.
import type { HistoryMessage } from '../core/history/protocol';
import { openExact } from '../db/open';
import { measureSaved } from '../db/sizes';
import { errorName } from '../shared/diagnostics';

const say = (message: HistoryMessage): void => self.postMessage(message);

async function measure(): Promise<void> {
  const db = await openExact();
  try {
    say({ kind: 'measured', sizes: await measureSaved(db) });
  } finally {
    db.close();
  }
}

self.addEventListener('message', () => {
  measure().catch((error: unknown) => say({ kind: 'failed', errorName: errorName(error) }));
});
