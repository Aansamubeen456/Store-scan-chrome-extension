// Runs one app-list command: loads app-list.ts through Vite, because it uses the extension's own
// checks from src/ (Node alone can't resolve those imports), and turns a Stop into one plain line.
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

type AppList = typeof import('./app-list.ts');

export const fromRoot = (path: string): string =>
  fileURLToPath(new URL(`../${path}`, import.meta.url));

/** `--name value` from the command line. */
export function option(name: string): string | null {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}

export async function runAppList(command: (tools: AppList) => void | Promise<void>): Promise<void> {
  const { module } = await runnerImport<AppList>(fromRoot('scripts/app-list.ts'), {
    configFile: false,
    logLevel: 'error',
  });
  try {
    await command(module);
  } catch (error) {
    if (!(error instanceof module.Stop)) throw error;
    console.error(`  ✗ ${error.message}`);
    process.exitCode = 1;
  }
}
