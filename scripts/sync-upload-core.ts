// `npm run sync:upload-core` (docs/DESIGN.md §8.5, D11): copies the validator's files from the
// upload tool beside this repo (or `UPLOAD_TOOL_DIR`) and records its commit and each file's hash.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  CORE_FILES,
  CORE_SRC,
  hashOf,
  importsOutside,
  uploadToolDir,
  VENDOR_DIR,
  withLf,
  type CoreSource,
} from './upload-core.ts';

const tool = uploadToolDir();
const git = (...args: string[]): string =>
  execFileSync('git', ['-C', tool, ...args], { encoding: 'utf8' }).trim();
const read = (file: string): string => readFileSync(join(tool, CORE_SRC, file), 'utf8');

// The recorded commit must describe the copy: no file with changes that aren't committed.
const changed = git(
  'status',
  '--porcelain',
  '--',
  ...CORE_FILES.map((file) => `${CORE_SRC}/${file}`),
);
if (changed !== '') throw new Error(`Commit these in the upload tool first:\n${changed}`);
const outside = importsOutside(read);
if (outside.length > 0) {
  throw new Error(`The validator now needs more files (CORE_FILES):\n${outside.join('\n')}`);
}

rmSync(VENDOR_DIR, { recursive: true, force: true });
const files: CoreSource['files'] = {};
for (const file of CORE_FILES) {
  const text = withLf(read(file));
  const target = join(VENDOR_DIR, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  files[file] = hashOf(text);
}
const source: CoreSource = {
  commit: git('rev-parse', 'HEAD'),
  committedAt: git('show', '-s', '--format=%cI', 'HEAD'),
  files,
};
writeFileSync(join(VENDOR_DIR, 'SOURCE.json'), `${JSON.stringify(source, null, 2)}\n`);
process.stdout.write(`Copied ${CORE_FILES.length} files from commit ${source.commit}\n`);
