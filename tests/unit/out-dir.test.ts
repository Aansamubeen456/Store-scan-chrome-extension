// Where a build may write (docs/DESIGN.md §14.2): it empties its folder first, so a wrong name must
// never reach the project itself. Only paths are worked out here; nothing is built or deleted.
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { outDir } from '../../scripts/out-dir';

const project = resolve('/work/store-scan');
const out = (named?: string): string => outDir(named, project);

describe('the build folder', () => {
  it('is dist, also when the variable is there but blank', () => {
    for (const named of [undefined, '', '  ', 'dist', './dist/']) {
      expect(out(named)).toBe(resolve(project, 'dist'));
    }
  });

  it('may be a folder elsewhere, or one for a test’s results', () => {
    for (const named of ['/tmp/build', '../store-scan-dist', 'test-results/dist']) {
      expect(out(named)).toBe(resolve(project, named));
    }
  });

  it('is never the project, a folder that holds it, or its sources and data', () => {
    for (const named of ['.', '..', '/', '/work', 'src', 'data', 'dist/..', 'test-results', 'x']) {
      expect(() => out(named), named).toThrow('would empty');
    }
  });
});
