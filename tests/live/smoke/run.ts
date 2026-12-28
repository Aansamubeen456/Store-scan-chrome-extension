// Runs the readers' check in an open page (docs/DESIGN.md §13.7). The page is a store's, so the script
// runs in a JavaScript world of its own there: same page, same address, but none of the store's
// changes to `fetch` or anything else reach it, and the store can't see it.
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { build } from 'vite';
import type { CheckOptions, SmokeReader, StoreFindings } from './readers.ts';

const NAME = 'storeScanSmoke';

/** The check as one script. Nothing is written to disk. */
export async function smokeScript(): Promise<string> {
  const built = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: {
      write: false,
      target: 'chrome142',
      minify: false,
      lib: {
        entry: fileURLToPath(new URL('./readers.ts', import.meta.url)),
        formats: ['iife'],
        name: NAME,
      },
    },
  });
  const outputs = (Array.isArray(built) ? built : [built]).flatMap((one) =>
    'output' in one ? one.output : [],
  );
  const [script] = outputs;
  if (outputs.length !== 1 || script?.type !== 'chunk') throw new Error('Expected one script.');
  return script.code;
}

export async function checkOpenPage(
  page: Page,
  script: string,
  readers: readonly SmokeReader[],
  options: Pick<CheckOptions, 'pauseMs'>,
): Promise<StoreFindings> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { frameTree } = await cdp.send('Page.getFrameTree');
    const { executionContextId: contextId } = await cdp.send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: 'Store Scan live check',
    });
    const run = async (expression: string): Promise<unknown> => {
      const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
        expression,
        contextId,
        awaitPromise: true,
        returnByValue: true,
      });
      // Its text only: a message could quote the page.
      if (exceptionDetails !== undefined) throw new Error(exceptionDetails.text);
      return result.value;
    };
    await run(`${script}\n;undefined`);
    const asked = [readers, options].map((part) => JSON.stringify(part)).join(', ');
    return (await run(`${NAME}.checkThisPage(${asked})`)) as StoreFindings;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}
