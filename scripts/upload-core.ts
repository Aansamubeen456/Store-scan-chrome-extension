// The upload tool's validator, copied into vendor/upload-tool-core/ (docs/DESIGN.md §8.5, D11):
// which files, how they are hashed, and how a copy is judged. The scripts beside this one copy
// (`sync:upload-core`) and check (`check:upload-core`, part of `npm test`).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';

export const VENDOR_DIR = join('vendor', 'upload-tool-core');

/** Beside this repo unless `UPLOAD_TOOL_DIR` says otherwise. */
export const uploadToolDir = (): string =>
  process.env['UPLOAD_TOOL_DIR'] ?? join('..', 'shopify-upload-tool');

/**
 * The copied parser imports `csv-parse/sync`, which needs Node's Buffer; in a browser it gets the
 * package's own browser build, so no copied file is edited (§8.5).
 */
export const UPLOAD_CORE_ALIAS: Readonly<Record<string, string>> = {
  'csv-parse/sync': 'csv-parse/browser/esm/sync',
};

/** Where the copied files live inside the upload tool. */
export const CORE_SRC = 'packages/core/src';

/** `pipeline/validate.ts` and everything it imports: 16 files, nothing from diff/, write/, shopify/. */
export const CORE_FILES: readonly string[] = [
  'catalog/types.ts',
  'findings.ts',
  'fixes.ts',
  'headers/columns.ts',
  'headers/map-headers.ts',
  'model/build-drafts.ts',
  'model/types.ts',
  'normalize/values.ts',
  'parse/parse-file.ts',
  'pipeline/validate.ts',
  'rules/context.ts',
  'rules/file-rules.ts',
  'rules/image-rules.ts',
  'rules/index.ts',
  'rules/product-rules.ts',
  'rules/variant-rules.ts',
];

export interface CoreSource {
  /** The upload tool's commit the files were copied from: every report names it (§8.5). */
  commit: string;
  committedAt: string;
  /** Path under `CORE_SRC` → SHA-256 of the file with LF line ends. */
  files: Record<string, string>;
}

/** Git may check a file out with CRLF on Windows; the copy and its hash always use LF. */
export const withLf = (text: string): string => text.replace(/\r\n/g, '\n');

export const hashOf = (text: string): string =>
  createHash('sha256').update(withLf(text), 'utf8').digest('hex');

const IMPORT = /\b(?:import|export)\b[^'"]*?\bfrom\s+['"](\.[^'"]+)['"]/g;

/** Relative imports of the listed files that lead outside the list: the copy would not compile. */
export function importsOutside(read: (file: string) => string): string[] {
  const outside: string[] = [];
  for (const file of CORE_FILES) {
    for (const match of read(file).matchAll(IMPORT)) {
      const target = posix.join(posix.dirname(file), match[1] ?? '');
      if (!CORE_FILES.includes(`${target}.ts`) && !CORE_FILES.includes(`${target}/index.ts`)) {
        outside.push(`${file} imports ${target}`);
      }
    }
  }
  return outside;
}

export interface CoreCheck {
  /** Something is wrong with the copy itself: the check fails. */
  errors: string[];
  /** The upload tool has moved on: said, never a failure. */
  warnings: string[];
}

/**
 * Judges a copy. An edited, missing or extra file is an error — fixes belong in the upload tool.
 * `current` reads the upload tool's own files, or is null where it isn't on this computer.
 */
export function checkCopy(
  source: CoreSource,
  copied: (file: string) => string | null,
  copiedFiles: readonly string[],
  current: ((file: string) => string | null) | null,
): CoreCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const file of CORE_FILES) {
    const recorded = source.files[file];
    const text = copied(file);
    if (recorded === undefined) errors.push(`${file}: not in SOURCE.json`);
    else if (text === null) errors.push(`${file}: missing`);
    else if (hashOf(text) !== recorded) {
      errors.push(`${file}: edited here — make the change in the upload tool and sync again`);
    }
    const now = current?.(file) ?? null;
    if (now !== null && recorded !== undefined && hashOf(now) !== recorded) {
      warnings.push(`${file}: the upload tool's copy is newer (npm run sync:upload-core)`);
    }
  }
  for (const file of copiedFiles) {
    if (file !== 'SOURCE.json' && !CORE_FILES.includes(file)) errors.push(`${file}: unexpected`);
  }
  return { errors, warnings };
}

export const readOrNull = (path: string): string | null =>
  existsSync(path) ? readFileSync(path, 'utf8') : null;

/** Every file under a folder, with `/` between folders. */
export function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .replace(/\\/g, '/'),
    );
}
