// The offscreen document of a full-width screenshot (SRS F12; docs/DESIGN.md §10.5, D65), from both
// ends. A service worker can neither start a worker nor make a `blob:` address: the document does both
// for it, over a port for each worker. The files stay there until the document closes, and it closes
// when the capture ends, or the service worker does.
import { OFFSCREEN_PORT, SHOT_PORT, type FarFile } from '../shared/full-width';
import { PROTOCOL_VERSION } from '../shared/protocol';

const PAGE = 'offscreen/index.html';

/** Chrome allows one: one that is left of a capture it ended itself is closed first. */
export async function openOffscreen(): Promise<void> {
  await closeOffscreen();
  await chrome.offscreen.createDocument({
    url: PAGE,
    reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.BLOBS],
    justification: 'Joins the parts of a screenshot and makes its file while the panel is closed.',
  });
  chrome.runtime.connect({ name: OFFSCREEN_PORT });
}

export async function closeOffscreen(): Promise<void> {
  await chrome.offscreen.closeDocument().catch(() => undefined);
}

/** To the document: something for its worker, or a file that is saved. */
type Asked = { request: object } | { release: string };
/** From it: what its worker says, whose file stays there, or that the worker broke. */
type Told = { answer: Record<string, unknown> } | { crashed: true };

const read = <Message>(value: unknown): Partial<Message> =>
  typeof value === 'object' && value !== null && (value as { v?: unknown }).v === PROTOCOL_VERSION
    ? (value as Partial<Message>)
    : {};

/** In the service worker: a worker of the document's, used as if it were here. */
export class FarWorker extends EventTarget {
  private readonly port = chrome.runtime.connect({ name: SHOT_PORT });
  private open = true;

  constructor() {
    super();
    this.port.onDisconnect.addListener(() => {
      // Read, or Chrome reports it as an error nobody looked at.
      void chrome.runtime.lastError;
      this.fail();
    });
    this.port.onMessage.addListener((value: unknown) => {
      const { answer, crashed } = read<{ answer: Record<string, unknown>; crashed: true }>(value);
      if (crashed === true) this.fail();
      if (answer === undefined) return;
      const { file } = answer as { file?: { url: string; size: number } };
      const data = file === undefined ? answer : { ...answer, file: this.farFile(file) };
      this.dispatchEvent(new MessageEvent('message', { data }));
    });
  }

  postMessage(request: object): void {
    this.send({ request });
  }

  terminate(): void {
    this.open = false;
    this.port.disconnect();
  }

  private farFile({ url, size }: { url: string; size: number }): FarFile {
    return { url, size, release: () => this.send({ release: url }) };
  }

  private send(message: Asked): void {
    if (!this.open) return;
    try {
      this.port.postMessage({ v: PROTOCOL_VERSION, ...message });
    } catch {
      // More than the 64 MB that Chrome carries: a screen of noise on a very large display.
      this.fail();
    }
  }

  private fail(): void {
    if (this.open) this.dispatchEvent(new Event('error'));
  }
}

/** In the document: a worker for each port, and the addresses of what they made. */
export function serveShotWorkers(start: () => Worker): void {
  chrome.runtime.onConnect.addListener((port) => {
    // Not from a page: what runs in one has its tab (§11.8, D54).
    const own = port.sender?.id === chrome.runtime.id && port.sender.tab === undefined;
    if (!own) return;
    // Chrome ended the service worker, or it would have closed the document itself.
    if (port.name === OFFSCREEN_PORT) port.onDisconnect.addListener(() => self.close());
    if (port.name !== SHOT_PORT) return;
    const worker = start();
    const tell = (message: Told): void => port.postMessage({ v: PROTOCOL_VERSION, ...message });
    const crashed = (): void => tell({ crashed: true });
    worker.addEventListener('error', crashed);
    worker.addEventListener('messageerror', crashed);
    worker.addEventListener('message', ({ data }) => {
      const answer = data as Record<string, unknown>;
      const { file } = answer;
      if (!(file instanceof Blob)) return tell({ answer });
      const url = URL.createObjectURL(file);
      tell({ answer: { ...answer, file: { url, size: file.size } } });
    });
    port.onMessage.addListener((value: unknown) => {
      const { request, release } = read<{ request: object; release: string }>(value);
      if (request !== undefined) worker.postMessage(request);
      if (release !== undefined) URL.revokeObjectURL(release);
    });
    // A file it made may still be on its way to the disk: its address stays.
    port.onDisconnect.addListener(() => worker.terminate());
  });
}
