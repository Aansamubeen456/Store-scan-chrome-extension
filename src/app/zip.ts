// The panel's side of the ZIP worker (docs/DESIGN.md §4.5, §9.3): a new one for every part, started
// with its first file, one request at a time, and ended with the part, which gives back the memory
// its list of files took (V374). A worker that crashes or runs out of memory
// makes the request fail, and its job pauses.
import type { ZipAnswer, ZipRequest } from '../core/images/zip-protocol';

export class ZipFailed extends Error {
  override name = 'ZipFailed';

  constructor(readonly reason: string) {
    super(reason);
  }
}

const startZipWorker = (): Worker =>
  new Worker(new URL('../workers/zip.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-zip',
  });

export class ZipFile {
  private worker: Worker | null = null;
  private stop: ((error: ZipFailed) => void) | null = null;

  constructor(private readonly startWorker: () => Worker = startZipWorker) {}

  /** Before the part's first file: it is written into this one instead of memory (§9.4). */
  async open(file: FileSystemFileHandle): Promise<void> {
    await this.ask({ kind: 'open', file });
  }

  async add(paths: readonly string[], bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    await this.ask({ kind: 'add', paths, bytes }, [bytes.buffer]);
  }

  async addText(path: string, text: string): Promise<void> {
    await this.ask({ kind: 'add-text', path, text });
  }

  /** Null when it was written into a file. */
  async close(): Promise<Blob | null> {
    const answer = await this.ask({ kind: 'close' });
    if (answer.kind !== 'closed') throw new ZipFailed('UnexpectedAnswer');
    this.drop();
    return answer.file;
  }

  /** Ends the worker; what it had written of a part goes with it. */
  drop(): void {
    this.worker?.terminate();
    this.worker = null;
    this.stop?.(new ZipFailed('Stopped'));
    this.stop = null;
  }

  private ask(request: ZipRequest, transfer: Transferable[] = []): Promise<ZipAnswer> {
    this.worker ??= this.startWorker();
    const worker = this.worker;
    return new Promise<ZipAnswer>((resolve, reject) => {
      const end = (settle: () => void): void => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        worker.removeEventListener('messageerror', onError);
        this.stop = null;
        settle();
      };
      const onMessage = ({ data }: MessageEvent<ZipAnswer>): void =>
        end(() => (data.kind === 'failed' ? reject(new ZipFailed(data.errorName)) : resolve(data)));
      const onError = (event: Event): void =>
        end(() =>
          reject(new ZipFailed(event.type === 'messageerror' ? 'MessageError' : 'WorkerError')),
        );
      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onError);
      this.stop = (error) => end(() => reject(error));
      worker.postMessage(request, transfer);
    });
  }
}
