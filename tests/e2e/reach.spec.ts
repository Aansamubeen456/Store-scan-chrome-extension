// What other extensions and pages can reach (docs/DESIGN.md §11.8, D54): nothing. A second extension asks
// Store Scan and a third one that answers anybody, so silence can't pass for a refusal.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Worker } from '@playwright/test';
import { dist, launchExtension } from './extension';
import { PAGE_SWITCHES } from './page-fixture';
import { GALLERY, startPageServer } from './server';

const ANSWERS = `
  chrome.runtime.onMessageExternal.addListener((_m, _s, answer) => { answer('heard'); });
  chrome.runtime.onConnectExternal.addListener((port) => { port.postMessage('heard'); });`;

function extension(folder: string, name: string, code: string): string {
  const path = join(folder, name);
  mkdirSync(path);
  const manifest = {
    manifest_version: 3,
    name,
    version: '1.0',
    background: { service_worker: 'sw.js' },
  };
  writeFileSync(join(path, 'manifest.json'), JSON.stringify(manifest));
  writeFileSync(join(path, 'sw.js'), code);
  return path;
}

async function workers(context: BrowserContext): Promise<Map<string, Worker>> {
  await expect.poll(() => context.serviceWorkers().length).toBe(3);
  return new Map(
    await Promise.all(
      context
        .serviceWorkers()
        .map(
          async (worker) =>
            [await worker.evaluate(() => chrome.runtime.getManifest().name), worker] as const,
        ),
    ),
  );
}

/** What a message and a port to that extension bring. */
const ask = (asker: Worker, id: string) =>
  asker.evaluate(async (to) => {
    const message = await chrome.runtime
      .sendMessage<string, string>(to, 'hello')
      .catch((error: unknown) => (error as Error).message);
    const port = await new Promise<string>((resolve) => {
      const opened = chrome.runtime.connect(to);
      opened.onMessage.addListener((heard: string) => resolve(heard));
      opened.onDisconnect.addListener(() =>
        resolve(chrome.runtime.lastError?.message ?? 'closed without a word'),
      );
    });
    return { message, port };
  }, id);

test('[D54] no other extension and no page can send Store Scan a message', async () => {
  const work = mkdtempSync(join(tmpdir(), 'storescan-reach-'));
  const server = await startPageServer();
  const folders = [dist, extension(work, 'Asker', ''), extension(work, 'Answerer', ANSWERS)];
  const context = await launchExtension(PAGE_SWITCHES, folders.join(','));
  try {
    const found = await workers(context);
    const [asker, answerer, own] = ['Asker', 'Answerer', 'Store Scan'].map((name) =>
      found.get(name),
    );
    if (!asker || !answerer || !own) throw new Error(`Only ${[...found.keys()].join(', ')}`);
    const idOf = (worker: Worker): string => new URL(worker.url()).host;
    expect(await ask(asker, idOf(answerer))).toEqual({ message: 'heard', port: 'heard' });

    // Even with somebody listening, Chrome doesn't let it through.
    await own.evaluate(ANSWERS);
    const refused = expect.stringMatching(/Could not establish connection/) as unknown;
    expect(await ask(asker, idOf(own))).toEqual({ message: refused, port: refused });

    const page = await context.newPage();
    await page.goto(server.url(GALLERY, '/gallery.html'));
    const reach = await page.evaluate(async (id) => {
      const inside = await fetch(`chrome-extension://${id}/manifest.json`).then(
        () => 'read',
        () => 'refused',
      );
      return { inside, runtime: typeof (globalThis as { chrome?: typeof chrome }).chrome?.runtime };
    }, idOf(own));
    expect(reach).toEqual({ inside: 'refused', runtime: 'undefined' });
  } finally {
    await context.close();
    await server.close();
    rmSync(work, { recursive: true, force: true });
  }
});
