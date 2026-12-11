import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('supply-chain settings (DESIGN §11.6)', () => {
  it('[D26] npm runs no install scripts and writes exact versions', () => {
    const npmrc = readFileSync('.npmrc', 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(npmrc).toContain('ignore-scripts=true');
    expect(npmrc).toContain('save-exact=true');
  });

  it('[D26] every dependency is pinned to an exact version', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<
      string,
      Record<string, string> | undefined
    >;
    const loose = ['dependencies', 'devDependencies']
      .flatMap((group) => Object.entries(pkg[group] ?? {}))
      .filter(([, version]) => !/^\d+\.\d+\.\d+$/.test(version));
    expect(loose).toEqual([]);
  });
});
