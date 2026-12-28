// The panel's side of the screenshot worker (docs/DESIGN.md §4.5, §10.1): one worker for each
// screenshot, gone with it.
import type { PixelBox } from '../core/shots/frame';
import type { PictureAnswer, PicturePart, PictureRequest } from '../core/shots/picture';
import { logDiagnostic } from '../platform/diagnostics';
import { NoShot } from './shot-page';

/** A worker of the panel's own, or one of the offscreen document's (§10.5, D65). */
export type ShotWorker = Pick<Worker, 'postMessage' | 'terminate' | 'addEventListener'>;

export const startShotWorker = (): Worker =>
  new Worker(new URL('../workers/shot.worker.ts', import.meta.url), {
    type: 'module',
    name: 'storescan-shot',
  });

type Start = Extract<PictureRequest, { kind: 'start' }>;

export class Painter {
  private readonly worker: ShotWorker;
  private settle: { resolve(): void; reject(error: Error): void } | null = null;
  private broken: NoShot | null = null;

  /** `part`: called for each file as soon as it is finished. */
  constructor(start: () => ShotWorker, part: (part: PicturePart) => void) {
    this.worker = start();
    const crashed = (): void => {
      if (this.broken === null) {
        logDiagnostic({ area: 'jobs', code: 'shots.worker-failed', detail: 'WorkerError' });
      }
      this.broken ??= new NoShot('failed');
      this.settle?.reject(this.broken);
    };
    this.worker.addEventListener('message', ({ data }) => {
      const answer = data as PictureAnswer;
      if (answer.kind === 'failed') return crashed();
      if (answer.kind === 'part') part(answer);
      if (answer.kind === 'added' || answer.last) this.settle?.resolve();
    });
    this.worker.addEventListener('error', crashed);
    this.worker.addEventListener('messageerror', crashed);
  }

  begin(order: Omit<Start, 'kind'>): void {
    this.worker.postMessage({ kind: 'start', ...order } satisfies PictureRequest);
  }

  /** Below what there is. One at a time. */
  add(frame: string, box: PixelBox): Promise<void> {
    return this.ask({ kind: 'piece', frame, box });
  }

  /** The last file is out once this resolves. */
  finish(): Promise<void> {
    return this.ask({ kind: 'finish' });
  }

  end(): void {
    this.worker.terminate();
  }

  private ask(request: PictureRequest): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.broken !== null) return reject(this.broken);
      this.settle = { resolve, reject };
      this.worker.postMessage(request);
    });
  }
}
