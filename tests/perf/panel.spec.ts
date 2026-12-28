// How fast Chrome's real side panel is with 25,000 products, and how much memory it needs (SRS B8;
// docs/DESIGN.md §13.8). B8's figures are goals: a miss is printed and written down in docs/perf.md,
// and doesn't fail the run. What fails is a panel that doesn't do the work at all.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { STRINGS } from '../../src/shared/strings';
import { dist, pageUrl, serviceWorkerOf } from '../e2e/extension';
import { clickIcon, openTab, unique } from '../e2e/page-fixture';
import { serve } from './server';
import { SidePanel, type Timing } from './side-panel';
import { COLLECTION_SIZE, COLLECTIONS, makeStore, PRODUCTS, SCALE } from './synthetic';

const B = STRINGS.browse;
const ARROW_DOWN = 40;
const BACKSPACE = 8;
/** The line under the filters: "N of M products shown." */
const COUNT = '.browse p[role="status"]:not(.browse__banner)';

const middle = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const say = (line: string): void => void process.stdout.write(`${line}\n`);

/** Main-thread tasks over 50 ms: how many, how many over B8's 100 ms, the longest, their sum. */
const tasksOf = (tasks: number[]) => ({
  over50: tasks.length,
  over100: tasks.filter((ms) => ms > 100).length,
  longest: Math.round(Math.max(0, ...tasks)),
  total: Math.round(tasks.reduce((sum, ms) => sum + ms, 0)),
});

/**
 * The private memory of the browser's largest page process, in MB: the extension's, which holds
 * 25,000 products while the store's tab holds one line of text. Windows only; null elsewhere.
 */
async function processMemory(context: BrowserContext): Promise<number | null> {
  if (process.platform !== 'win32') return null;
  const cdp = await context.browser()?.newBrowserCDPSession();
  const info = await cdp?.send('SystemInfo.getProcessInfo');
  const ids = info?.processInfo.filter((one) => one.type === 'renderer').map((one) => one.id) ?? [];
  const query = `(Get-Process -Id ${ids.join(',')} | Measure-Object PrivateMemorySize64 -Maximum).Maximum`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', query], {
    encoding: 'utf8',
  });
  return Number(out.trim()) / 1_000_000;
}

test('speed and memory with 25,000 products (SRS B8)', async () => {
  const store = makeStore();
  const server = await serve(store);
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: [
      `--disable-extensions-except=${dist}`,
      `--load-extension=${dist}`,
      '--host-resolver-rules=MAP *.test 127.0.0.1',
      '--enable-unsafe-extension-debugging',
    ],
  });
  const results: Record<string, unknown> = {};
  const inputs: { what: string; times: number; frame: number; settled: number; worst: number }[] =
    [];
  const record = (what: string, timings: Timing[]): void => {
    const [frames, settled] = [timings.map((t) => t.frame), timings.map((t) => t.settled)];
    inputs.push({
      what,
      times: timings.length,
      frame: Math.round(middle(frames)),
      settled: Math.round(middle(settled)),
      worst: Math.round(Math.max(...settled)),
    });
  };
  try {
    const extensionId = new URL((await serviceWorkerOf(context)).url()).host;
    await expect
      .poll(() => context.pages().some((page) => page.url().endsWith('/welcome/index.html')))
      .toBe(true);
    const [first] = context.pages();
    for (const page of context.pages()) if (page !== first) await page.close();

    /** Opens a new tab of the store and clicks the icon; returns the ms until the profile is drawn. */
    const connect = async (panel?: SidePanel): Promise<{ panel: SidePanel; ms: number }> => {
      const url = unique(server.url('/store.html'));
      await openTab(context, url);
      // The profile of the tab before must be gone, or it would be taken for the new one's.
      await panel?.gone('.profile');
      const clicked = Date.now();
      await clickIcon(context, extensionId, url);
      const side =
        panel ?? (await SidePanel.attach(context, pageUrl(extensionId, 'panel/index.html')));
      const drawn = await side.run(
        () =>
          new Promise<number>((done) => {
            const look = (): void => {
              if (document.querySelector('.profile') === null) requestAnimationFrame(look);
              else {
                const channel = new MessageChannel();
                channel.port1.onmessage = () => done(Date.now());
                channel.port2.postMessage(null);
              }
            };
            requestAnimationFrame(look);
          }),
      );
      return { panel: side, ms: drawn - clicked };
    };

    // 1. From the click to the store's profile. The first opens the panel too.
    const opened = await connect();
    const { panel } = opened;
    await panel.instrument();
    const connects: number[] = [];
    for (let n = 0; n < 4; n += 1) connects.push((await connect(panel)).ms);
    results['profile, first click, ms'] = opened.ms;
    results['profile, next four, ms'] = connects;
    results['heap before loading, MB'] = Math.round(await panel.heap());

    // 2. Loading all 25,000, with the panel on screen.
    await panel.tasks();
    const loadStarted = Date.now();
    await panel.click(STRINGS.sections.names.products);
    await panel.click(STRINGS.catalog.load);
    let peak = 0;
    let done = false;
    const finished = panel
      .shows(COUNT, B.shown(PRODUCTS, PRODUCTS), 120_000)
      .finally(() => (done = true));
    while (!done) {
      peak = Math.max(peak, await panel.heap(true));
      await new Promise((next) => setTimeout(next, 500));
    }
    await finished;
    await panel.timing(1_000);
    results['load, s'] = Math.round((Date.now() - loadStarted) / 100) / 10;
    results['load, main-thread tasks'] = tasksOf(await panel.tasks());
    results['load, heap peak, MB'] = Math.round(peak);
    results['heap with 25,000 listed, MB'] = Math.round(await panel.heap());
    results['process memory with 25,000 listed, MB'] = Math.round(
      (await processMemory(context)) ?? 0,
    );

    // 3. Which products each collection holds, for the collection filter.
    await panel.click(STRINGS.sections.names.collections);
    await panel.click(STRINGS.collections.membership);
    await panel.shows('.jobs button', STRINGS.catalog.ask.continue, 10_000);
    await panel.click(STRINGS.catalog.ask.continue);
    await panel.shows('p, li', STRINGS.collections.membershipMembers(collectionsRead()), 90_000);
    await panel.timing(1_000);
    results['collections read, main-thread tasks'] = tasksOf(await panel.tasks());

    // 4. Inputs, from the event to the next frame and to the list showing the answer.
    await panel.click(STRINGS.sections.names.products);
    await panel.timing(500);
    await panel.focus(B.search);
    const typed: Timing[] = [];
    for (const letter of 'silk red') typed.push(await panel.timedKey(letter));
    const found = await panel.run((where) => document.querySelector(where)?.textContent, COUNT);
    expect(found).not.toBe(B.shown(PRODUCTS, PRODUCTS));
    const erased: Timing[] = [];
    for (const _ of 'silk red') erased.push(await panel.timedKey('Backspace', BACKSPACE));
    record('Search, a letter typed', typed);
    record('Search, a letter erased', erased);
    await panel.shows(COUNT, B.shown(PRODUCTS, PRODUCTS));

    await panel.focus(B.sort);
    for (const key of SORT_ORDER) {
      record(`Sort: ${B.sorts[key]}`, [await panel.timedKey('ArrowDown', ARROW_DOWN)]);
      expect(await panel.run(() => (document.activeElement as HTMLSelectElement).value)).toBe(key);
    }
    await panel.run(() => (document.activeElement as HTMLElement).blur());

    record('Unfold the filters', [await panel.timedClick(B.filters(0))]);
    for (const label of [B.collection, B.vendor, B.productType, B.tag]) {
      await panel.focus(label);
      const chosen: Timing[] = [];
      for (let n = 0; n < 4; n += 1) chosen.push(await panel.timedKey('ArrowDown', ARROW_DOWN));
      record(`Filter: ${label}`, chosen);
      record('Clear the filters', [await panel.timedClick(B.clearFilters)]);
    }
    const sale: Timing[] = [];
    for (let n = 0; n < 4; n += 1) sale.push(await panel.timedClick(B.onSale));
    record(`Filter: ${B.onSale}`, sale);
    record('Fold the filters', [await panel.timedClick(B.filters(0))]);

    record('Select all 25,000', [await panel.timedClick(B.selectShown(PRODUCTS))]);
    record('Clear the selection', [await panel.timedClick(B.clearSelection)]);
    record('Open the export dialog', [await panel.timedClick(STRINGS.export.open)]);
    record('Close the export dialog', [await panel.timedClick(STRINGS.export.open)]);
    const title = await panel.run(
      () => document.querySelector<HTMLElement>('.browse__open')?.innerText ?? '',
    );
    record('Open a product', [await panel.timedClick(title)]);
    record('Back to the list', [await panel.timedClick(B.detail.back)]);
    results['inputs, main-thread tasks'] = tasksOf(await panel.tasks());

    // 5. Scrolling: the time between frames while the wheel turns.
    const at = await panel.run(() => {
      const list = document.querySelector('.browse__scroll');
      list?.scrollIntoView({ block: 'center' });
      const box = list?.getBoundingClientRect();
      return { x: (box?.x ?? 0) + 50, y: (box?.y ?? 0) + 50 };
    });
    const gaps = panel.run(
      () =>
        new Promise<number[]>((finish) => {
          const between: number[] = [];
          const end = performance.now() + 3_000;
          let before = performance.now();
          const next = (now: number): void => {
            between.push(now - before);
            before = now;
            if (now < end) requestAnimationFrame(next);
            else finish(between.slice(1));
          };
          requestAnimationFrame(next);
        }),
    );
    for (let n = 0; n < 100; n += 1) {
      await panel.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        ...at,
        deltaX: 0,
        deltaY: 700,
      });
      await new Promise((next) => setTimeout(next, 20));
    }
    const between = await gaps;
    const scrolled = await panel.run(
      () => document.querySelector('.browse__scroll')?.scrollTop ?? 0,
    );
    expect(scrolled).toBeGreaterThan(10_000);
    results['scrolling, ms between frames (middle, longest)'] = [
      Math.round(middle(between)),
      Math.round(Math.max(...between)),
    ];

    // 6. Memory after all that, and a panel opened afresh on the saved products.
    results['heap after use, MB'] = Math.round(await panel.heap());
    results['process memory after use, MB'] = Math.round((await processMemory(context)) ?? 0);
    await panel.run(() => location.reload());
    await new Promise((next) => setTimeout(next, 1_500));
    await panel.instrument();
    const again = Date.now();
    results['profile, panel reopened, ms'] = (await connect(panel)).ms;
    await panel.shows(COUNT, B.shown(PRODUCTS, PRODUCTS));
    results['all 25,000 listed again, s'] = Math.round((Date.now() - again) / 100) / 10;
    results['reopened, main-thread tasks'] = tasksOf(await panel.tasks());

    const report = {
      at: new Date().toISOString(),
      browser: context.browser()?.version(),
      machine: `${cpus()[0]?.model.trim()}, ${cpus().length} threads, ${Math.round(totalmem() / 2 ** 30)} GB`,
      store: {
        products: PRODUCTS,
        scale: SCALE,
        variants: store.variants,
        megabytes: Math.round(store.bytes / 1e6),
      },
      results,
      inputs,
    };
    mkdirSync('test-results', { recursive: true });
    writeFileSync(
      `test-results/perf-${report.at.replaceAll(':', '-')}.json`,
      `${JSON.stringify(report, null, 2)}\n`,
    );
    say(
      `\n${report.browser} · ${report.machine} · ${store.variants.toLocaleString('en')} variants`,
    );
    for (const [what, value] of Object.entries(results)) say(`  ${what}: ${JSON.stringify(value)}`);
    say('  input'.padEnd(40) + 'next frame   list ready   slowest');
    for (const { what, times, frame, settled, worst } of inputs) {
      const cells = [frame, settled, worst].map((ms) => `${ms} ms`.padStart(9)).join('    ');
      say(`  ${`${what} ×${times}`.padEnd(38)}${cells}${worst > 100 ? '   over 100 ms' : ''}`);
    }
  } finally {
    await context.close();
    await server.close();
  }
});

/** The sorts as the list offers them after "Store order": no collection chosen, no bestsellers read. */
const SORT_ORDER = (Object.keys(B.sorts) as (keyof typeof B.sorts)[]).filter(
  (key) => key !== 'store' && key !== 'collection' && key !== 'bestsellers',
);

/** Every collection's page is one of the store's own: each lists 250 products. */
const collectionsRead = (): number => COLLECTIONS * COLLECTION_SIZE;
