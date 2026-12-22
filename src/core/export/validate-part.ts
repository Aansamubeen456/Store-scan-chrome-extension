// The upload tool's own validator over each finished part (docs/DESIGN.md §8.5, D11, V50), so the user
// sees before saving what the upload tool would say. A part it can't check never counts as passed.
// For the worker only: it brings the validator and its CSV parser with it.
import { validateFile } from '../../../vendor/upload-tool-core/pipeline/validate';
import { EXPORT_NAMED_MAX } from '../../shared/limits';
import type { Findings, ImportCheck, ImportFinding } from './import-check';

function keep(list: Findings, finding: ImportFinding): void {
  list.count += 1;
  if (list.found.length < EXPORT_NAMED_MAX) list.found.push(finding);
}

/** Runs the validator over one finished part, `number` from 1. */
export function checkPart(
  check: ImportCheck,
  { number, bytes }: { number: number; bytes: Uint8Array },
  validate: typeof validateFile = validateFile,
): void {
  const part = check.parts[number - 1];
  if (part === undefined) return;
  try {
    for (const { severity, message, target } of validate(bytes).findings) {
      // Notes ("older column names are fine") aren't about this file's data.
      if (severity === 'info') continue;
      keep(severity === 'error' ? check.errors : check.warnings, {
        part: number,
        ...(target.line === undefined ? {} : { line: target.line }),
        ...(target.handle === undefined ? {} : { handle: target.handle }),
        message,
      });
    }
    part.checked = true;
  } catch {
    part.checked = false;
  }
}
