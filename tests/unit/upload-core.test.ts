// The validator copied from the upload tool (docs/DESIGN.md §8.5, D11): how a copy is judged, and
// that the copied files work here.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkCopy,
  CORE_FILES,
  filesIn,
  hashOf,
  importsOutside,
  readOrNull,
  VENDOR_DIR,
  type CoreSource,
} from '../../scripts/upload-core';
import { validateFile } from '../../vendor/upload-tool-core/pipeline/validate';

const text = (file: string): string => `// ${file}\n`;
const source: CoreSource = {
  commit: 'abc',
  committedAt: '2026-01-01T00:00:00Z',
  files: Object.fromEntries(CORE_FILES.map((file) => [file, hashOf(text(file))])),
};

describe('the copied validator (DESIGN §8.5)', () => {
  it('[D11] an edited, missing or extra file fails the check; line ends don’t', () => {
    const judge = (copied: (file: string) => string | null, extra: string[] = []) =>
      checkCopy(source, copied, [...CORE_FILES, 'SOURCE.json', ...extra], null);
    expect(judge(text)).toEqual({ errors: [], warnings: [] });
    // Git may check files out with CRLF on Windows.
    expect(judge((file) => text(file).replace('\n', '\r\n')).errors).toEqual([]);
    expect(judge((file) => (file === 'fixes.ts' ? 'edited' : text(file))).errors).toEqual([
      expect.stringContaining('fixes.ts: edited here'),
    ]);
    expect(judge((file) => (file === 'fixes.ts' ? null : text(file))).errors).toEqual([
      'fixes.ts: missing',
    ]);
    expect(judge(text, ['write/csv.ts']).errors).toEqual(['write/csv.ts: unexpected']);
  });

  it('[D11] an upload tool that has moved on is a warning, not a failure', () => {
    const moved = checkCopy(source, text, CORE_FILES, (file) =>
      file === 'findings.ts' ? 'new' : text(file),
    );
    expect(moved.errors).toEqual([]);
    expect(moved.warnings).toEqual([expect.stringContaining('findings.ts')]);
  });

  it('[D11] the copy holds exactly the validator and all it imports', () => {
    expect(filesIn(VENDOR_DIR).sort()).toEqual([...CORE_FILES, 'SOURCE.json'].sort());
    expect(importsOutside((file) => readOrNull(`${VENDOR_DIR}/${file}`) ?? '')).toEqual([]);
    const recorded = JSON.parse(readFileSync(`${VENDOR_DIR}/SOURCE.json`, 'utf8')) as CoreSource;
    expect(recorded.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(
      importsOutside((file) => (file === 'fixes.ts' ? "import x from './diff/a'" : '')),
    ).toEqual(['fixes.ts imports diff/a']);
  });

  it('[D11] validates a file here: a good one passes, a missing price is found', () => {
    const csv = (price: string) =>
      new TextEncoder().encode(
        `Title,URL handle,Option1 name,Option1 value,Price,Status\nShirt,shirt,Title,Default Title,${price},draft\n`,
      );
    const good = validateFile(csv('10.00'));
    expect(good.fatal).toBe(false);
    expect(good.findings.filter((finding) => finding.severity === 'error')).toEqual([]);
    expect(good.products).toHaveLength(1);
    expect(validateFile(csv('')).findings.map((finding) => finding.ruleId)).not.toEqual(
      good.findings.map((finding) => finding.ruleId),
    );
  });
});
