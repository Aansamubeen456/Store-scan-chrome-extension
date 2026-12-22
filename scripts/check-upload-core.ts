// `npm run check:upload-core`, part of `npm test` (docs/DESIGN.md §8.5, D11): fails when a copied
// validator file was edited here; warns when the upload tool has moved on since the copy.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkCopy,
  CORE_FILES,
  CORE_SRC,
  filesIn,
  readOrNull,
  uploadToolDir,
  VENDOR_DIR,
  type CoreSource,
} from './upload-core.ts';

const source = JSON.parse(readFileSync(join(VENDOR_DIR, 'SOURCE.json'), 'utf8')) as CoreSource;
const toolSrc = join(uploadToolDir(), CORE_SRC);
const { errors, warnings } = checkCopy(
  source,
  (file) => readOrNull(join(VENDOR_DIR, file)),
  filesIn(VENDOR_DIR),
  existsSync(toolSrc) ? (file) => readOrNull(join(toolSrc, file)) : null,
);
process.stdout.write(
  `check:upload-core — ${CORE_FILES.length} files from commit ${source.commit.slice(0, 7)}\n`,
);
for (const warning of warnings) console.warn(`  ! ${warning}`);
for (const error of errors) console.error(`  ✗ ${error}`);
if (errors.length > 0) process.exitCode = 1;
