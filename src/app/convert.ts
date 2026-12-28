// The panel's side of the image worker (docs/DESIGN.md §4.5, §9.5; D34, D50): at most two for all
// image jobs of the panel, one image each, and a very large one alone. A worker that crashes is replaced, and its image is saved
// as it came: one bad file never stops the others.
import { Budget } from '../core/images/budget';
import type { Conversion, ConvertAnswer, ConvertRequest } from '../core/images/convert';
import { logDiagnostic } from '../platform/diagnostics';
import { IMAGE_DECODED_BYTES, IMAGE_WORKERS_MAX } from '../shared/limits';

const startImageWorker = (): Worker =>
  new Worker(new URL('../workers/image.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-image',
  });

/** One image's answer; null when `signal` stopped it, or the worker crashed on it. */
function ask(
  worker: Worker,
  request: ConvertRequest,
  signal: AbortSignal,
): Promise<ConvertAnswer | 'crashed' | null> {
  return new Promise((resolve) => {
    const ended = new AbortController();
    const end = (answer: ConvertAnswer | 'crashed' | null): void => {
      ended.abort();
      resolve(answer);
    };
    const until = { signal: ended.signal };
    worker.addEventListener('message', ({ data }) => end(data as ConvertAnswer), until);
    worker.addEventListener('error', () => end('crashed'), until);
    worker.addEventListener('messageerror', () => end('crashed'), until);
    signal.addEventListener('abort', () => end(null), until);
    // Copied, not moved: if the worker crashes, the image is still here.
    worker.postMessage(request);
  });
}

export class ImageConverters {
  private readonly turns = new Budget(IMAGE_WORKERS_MAX);
  /** Drawing and writing an image takes several times its decoded size for a moment (V385). */
  private readonly memory = new Budget(IMAGE_DECODED_BYTES);
  private readonly idle: Worker[] = [];

  constructor(private readonly startWorker: () => Worker = startImageWorker) {}

  /** Null when `signal` stops it: a large image can take many seconds to write. */
  async convert(
    bytes: Uint8Array<ArrayBuffer>,
    { order, decoded }: Extract<Conversion, { kind: 'order' }>,
    signal: AbortSignal,
  ): Promise<ConvertAnswer | null> {
    const turn = await this.turns.take(1, signal);
    if (turn === null) return null;
    // Asked for second, so a large image keeps its place while small ones wait behind it.
    const space = await this.memory.take(decoded, signal);
    try {
      if (space === null) return null;
      const worker = this.idle.pop() ?? this.startWorker();
      const answer = signal.aborted ? null : await ask(worker, { bytes, order }, signal);
      if (answer !== null && answer !== 'crashed') {
        this.idle.push(worker);
        return answer;
      }
      worker.terminate();
      if (answer === null) return null;
      logDiagnostic({ area: 'jobs', code: 'images.convert-failed', detail: 'WorkerError' });
      return { kind: 'kept', reason: 'convert-failed' };
    } finally {
      space?.release();
      turn.release();
    }
  }

  /** Ends the workers no image needs any more. */
  drop(): void {
    for (const worker of this.idle.splice(0)) worker.terminate();
  }
}
