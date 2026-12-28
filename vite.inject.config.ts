// Page scripts (docs/DESIGN.md §4.4, §14.1): each one its own self-contained IIFE, one library build
// per file, no shared chunks. vite.config.ts runs these builds after its own, so `vite build`
// writes everything.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type InlineConfig, type Plugin } from 'vite';
import { OUT_DIR } from './scripts/out-dir.ts';

const fromRoot = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Each page script, by its file name under src/inject (without `.ts`). */
export const PAGE_SCRIPTS = ['probe.main', 'helper.isolated'] as const;

/**
 * Chrome hands back a file's **completion value** — the value of its last statement. An IIFE
 * build ends `var name = (function () { … return result; })();`, whose completion value is
 * nothing. This turns it into the bare expression `(function () { … })();`, so the file's result
 * is the script's default export — without declaring a global the page could see.
 */
function completionValue(): Plugin {
  return {
    name: 'storescan-completion-value',
    renderChunk(code) {
      const match = /^\s*var\s+[\w$]+\s*=\s*/.exec(code);
      if (!match) throw new Error('Page script build: expected "var <name> = …" at the start.');
      const expression = code.slice(match[0].length).trimEnd().replace(/;$/, '');
      return { code: `(${expression});\n`, map: null };
    },
  };
}

/** Puts a hash of the script's own code where it asks for its build's mark (D33). */
function buildMark(): Plugin {
  return {
    name: 'storescan-build-mark',
    renderChunk(code) {
      const mark = createHash('sha256').update(code).digest('hex').slice(0, 12);
      return { code: code.replaceAll('%STORESCAN_BUILD%', mark), map: null };
    },
  };
}

export function pageScriptConfig(name: (typeof PAGE_SCRIPTS)[number]): InlineConfig {
  return {
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    plugins: [completionValue(), buildMark()],
    build: {
      outDir: join(OUT_DIR, 'inject'),
      emptyOutDir: false,
      target: 'chrome142',
      // The completion-value rewrite would make a map wrong; these files are small.
      sourcemap: false,
      lib: {
        entry: fromRoot(`src/inject/${name}.ts`),
        formats: ['iife'],
        name: '__storescan',
        fileName: () => `${name}.js`,
      },
    },
  };
}

export default defineConfig(pageScriptConfig('probe.main'));
