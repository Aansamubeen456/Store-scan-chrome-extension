// What image jobs share (docs/DESIGN.md §9.1 step 3; D34, D50): at most 128 MB of image data
// downloading or waiting for the ZIP at once, and at most two image workers, across every image job
// of the panel. An image over the memory budget by itself runs alone.

export interface Hold {
  /** What the image really takes, once known: less than was set aside frees the rest at once. */
  resize(amount: number): void;
  release(): void;
}

interface Waiting {
  amount: number;
  start: (hold: Hold) => void;
}

export class Budget {
  private used = 0;
  private readonly queue: Waiting[] = [];

  constructor(private readonly limit: number) {}

  /** Waits its turn; null when `signal` stops it first. */
  take(amount: number, signal: AbortSignal): Promise<Hold | null> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve(null);
      const onAbort = (): void => {
        const at = this.queue.indexOf(waiting);
        if (at < 0) return;
        this.queue.splice(at, 1);
        resolve(null);
        // A small one behind it may fit now.
        this.next();
      };
      const waiting: Waiting = {
        amount,
        start: (hold) => {
          signal.removeEventListener('abort', onAbort);
          resolve(hold);
        },
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.queue.push(waiting);
      this.next();
    });
  }

  private next(): void {
    for (;;) {
      const [first] = this.queue;
      if (first === undefined) return;
      if (this.used > 0 && this.used + first.amount > this.limit) return;
      this.queue.shift();
      first.start(this.hold(first.amount));
    }
  }

  private hold(amount: number): Hold {
    let held = amount;
    this.used += held;
    const change = (to: number): void => {
      this.used += to - held;
      held = to;
      this.next();
    };
    return { resize: (to) => change(to), release: () => change(0) };
  }
}
