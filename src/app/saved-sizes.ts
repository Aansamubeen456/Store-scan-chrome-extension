// How much space the saved data takes, counted in a worker (SRS F13; docs/DESIGN.md §4.5, §7.4): a
// large history takes seconds to read, which would hold up the panel.
import type { HistoryMessage, SavedSizes } from '../core/history/protocol';

const startHistoryWorker = (): Worker =>
  new Worker(new URL('../workers/history.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-history',
  });

/** Null if it can't be counted, or `signal` ended it. */
export function savedSizes(
  signal: AbortSignal,
  start: () => Worker = startHistoryWorker,
): Promise<SavedSizes | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const worker = start();
    const end = (sizes: SavedSizes | null): void => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      resolve(sizes);
    };
    const stop = (): void => end(null);
    signal.addEventListener('abort', stop);
    worker.addEventListener('message', ({ data }: MessageEvent<HistoryMessage>) =>
      end(data.kind === 'measured' ? data.sizes : null),
    );
    worker.addEventListener('error', stop);
    worker.addEventListener('messageerror', stop);
    worker.postMessage('measure');
  });
}
