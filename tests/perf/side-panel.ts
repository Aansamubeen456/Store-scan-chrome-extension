// Chrome's real side panel, driven and measured through the DevTools protocol (docs/DESIGN.md
// §13.8). Playwright offers no page for it, but the browser's own protocol session can attach to
// it. It is on screen and drawn at 60 frames a second, which a panel opened as a tab behind the
// store's tab isn't, so what is measured is what a person would see.
import type { BrowserContext, CDPSession } from '@playwright/test';

interface Reply {
  id: number;
  result?: Record<string, unknown>;
  error?: { message: string };
}

/** What one input cost, in ms: until the next frame, and until the list had caught up. */
export interface Timing {
  frame: number;
  settled: number;
}

/** Runs in the panel: listens for each input, the frames after it and what the list changes. */
function instrument(): void {
  interface Perf {
    tasks: number[];
    start: number;
    frame: number;
    settled: number;
    changed: number;
    painted(then: () => void): void;
  }
  const perf: Perf = {
    tasks: [],
    start: 0,
    frame: 0,
    settled: 0,
    changed: 0,
    // After the next frame is drawn: a message posted from its animation callback.
    painted(then) {
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = then;
        channel.port2.postMessage(null);
      });
    },
  };
  (window as unknown as { perf: Perf }).perf = perf;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) perf.tasks.push(entry.duration);
  }).observe({ type: 'longtask', buffered: true });
  for (const type of ['keydown', 'pointerdown', 'pointerup', 'click']) {
    window.addEventListener(
      type,
      (event) => {
        // A click counts from the button's release, which is what sets it off.
        if (perf.start !== 0 && type !== 'pointerup') return;
        const start = event.timeStamp;
        perf.start = start;
        perf.painted(() => {
          if (perf.start === start) perf.frame = performance.now() - start;
        });
      },
      { capture: true },
    );
  }
  // Pictures arrive on their own, later: they aren't the answer to an input.
  const isPicture = (node: Node): boolean =>
    node instanceof Element && node.matches('.browse__thumb, .browse__thumb *');
  new MutationObserver((records) => {
    const real = records.some(
      (record) =>
        !isPicture(record.target) &&
        ![...record.addedNodes, ...record.removedNodes].some((node) => isPicture(node)),
    );
    if (!real || perf.start === 0) return;
    const start = perf.start;
    perf.changed = performance.now();
    perf.painted(() => {
      if (perf.start === start) perf.settled = performance.now() - start;
    });
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['style', 'open', 'disabled'],
  });
}

export class SidePanel {
  #next = 0;
  readonly #waiting = new Map<number, (reply: Reply) => void>();

  private constructor(
    private readonly cdp: CDPSession,
    private readonly sessionId: string,
  ) {
    cdp.on('Target.receivedMessageFromTarget', (event) => {
      if (event.sessionId !== sessionId) return;
      const reply = JSON.parse(event.message) as Reply;
      this.#waiting.get(reply.id)?.(reply);
      this.#waiting.delete(reply.id);
    });
  }

  /** Attaches to the side panel a click on the toolbar icon has opened. */
  static async attach(context: BrowserContext, address: string): Promise<SidePanel> {
    const cdp = await context.browser()?.newBrowserCDPSession();
    if (cdp === undefined) throw new Error('No browser to attach through.');
    for (let tries = 0; tries < 50; tries += 1) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const found = targetInfos.find((info) => info.type === 'page' && info.url === address);
      if (found !== undefined) {
        const { sessionId } = await cdp.send('Target.attachToTarget', {
          targetId: found.targetId,
          flatten: false,
        });
        return new SidePanel(cdp, sessionId);
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('Chrome’s side panel didn’t open.');
  }

  async send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    const id = (this.#next += 1);
    const reply = new Promise<Reply>((done) => this.#waiting.set(id, done));
    await this.cdp.send('Target.sendMessageToTarget', {
      sessionId: this.sessionId,
      message: JSON.stringify({ id, method, params }),
    });
    const { result, error } = await reply;
    if (error !== undefined) throw new Error(`${method}: ${error.message}`);
    return result ?? {};
  }

  async run<A, R>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    const { result, exceptionDetails } = (await this.send('Runtime.evaluate', {
      expression: `(${fn.toString()})(${JSON.stringify(arg) ?? ''})`,
      awaitPromise: true,
      returnByValue: true,
    })) as {
      result: { value: R };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    };
    if (exceptionDetails !== undefined) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  }

  instrument(): Promise<void> {
    return this.run(instrument);
  }

  /** Waits until an element matching `selector` holds `text`: a cheap look, so waiting adds little. */
  async shows(selector: string, text: string, timeout = 60_000): Promise<void> {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const found = await this.run(
        ([where, wanted]) =>
          [...document.querySelectorAll(where)].some((one) => one.textContent.includes(wanted)),
        [selector, text] as const,
      );
      if (found) return;
      await new Promise((done) => setTimeout(done, 250));
    }
    const shown = await this.run(() => document.body.innerText.slice(0, 1_500));
    throw new Error(`The panel didn’t show “${text}” in ${timeout} ms. It shows:\n${shown}`);
  }

  /** Waits until nothing matches `selector`. */
  gone(selector: string): Promise<void> {
    return this.run(async (where) => {
      while (document.querySelector(where) !== null) await new Promise((r) => setTimeout(r, 10));
    }, selector);
  }

  /** Keyboard focus on the control with this label. */
  focus(label: string): Promise<void> {
    return this.run((wanted) => {
      const labels = [...document.querySelectorAll('.browse label')];
      const control = labels
        .find((one) => one.firstChild?.textContent === wanted)
        ?.querySelector<HTMLElement>('input, select');
      if (control == null) throw new Error(`No control labelled ${wanted}`);
      control.focus();
    }, label);
  }

  async key(key: string, code = 0): Promise<void> {
    const text = key.length === 1 ? key : undefined;
    const common = { key, windowsVirtualKeyCode: code || key.toUpperCase().charCodeAt(0) };
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', text, ...common });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  }

  /** A real mouse click on the first button, checkbox or summary whose name starts with `name`. */
  async click(name: string): Promise<void> {
    const at = await this.run((wanted) => {
      const controls = [...document.querySelectorAll<HTMLElement>('button, summary, input')];
      const found = controls.find((one) => {
        const label = one.closest('label')?.textContent ?? '';
        const named = one.getAttribute('aria-label') ?? (one.innerText || label);
        return named.trim().startsWith(wanted) && !(one as HTMLButtonElement).disabled;
      });
      if (found === undefined) throw new Error(`Nothing to click named ${wanted}`);
      found.scrollIntoView({ block: 'center' });
      const box = found.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }, name);
    // Let the scroll's own frame pass, so it isn't counted as the click's.
    await new Promise((done) => setTimeout(done, 100));
    const button = { ...at, button: 'left', clickCount: 1 };
    await this.reset();
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...button });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...button });
  }

  reset(): Promise<void> {
    return this.run(() => {
      const { perf } = window as unknown as { perf: Record<string, number> };
      Object.assign(perf, { start: 0, frame: 0, settled: 0, changed: 0 });
    });
  }

  /** What the last input cost, once nothing has changed for a while. */
  timing(quiet = 300): Promise<Timing> {
    return this.run(async (quietMs) => {
      const { perf } = window as unknown as { perf: Record<string, number> };
      const began = performance.now();
      const last = () => Math.max(perf['changed'] ?? 0, began);
      while (performance.now() - last() < quietMs) await new Promise((r) => setTimeout(r, 25));
      const frame = perf['frame'] ?? 0;
      return { frame, settled: Math.max(frame, perf['settled'] ?? 0) };
    }, quiet);
  }

  async timedKey(key: string, code = 0): Promise<Timing> {
    await this.reset();
    await this.key(key, code);
    return this.timing();
  }

  async timedClick(name: string): Promise<Timing> {
    await this.click(name);
    return this.timing();
  }

  /** The lengths of the main-thread tasks over 50 ms since the last call. */
  tasks(): Promise<number[]> {
    return this.run(() => {
      const { perf } = window as unknown as { perf: { tasks: number[] } };
      return perf.tasks.splice(0);
    });
  }

  /** The JavaScript heap in MB; after a garbage collection unless `now`. */
  async heap(now = false): Promise<number> {
    if (!now) await this.send('HeapProfiler.collectGarbage');
    await this.send('Performance.enable');
    const { metrics } = (await this.send('Performance.getMetrics')) as {
      metrics: { name: string; value: number }[];
    };
    const used = metrics.find((metric) => metric.name === 'JSHeapUsedSize')?.value ?? 0;
    return used / 1_000_000;
  }
}
