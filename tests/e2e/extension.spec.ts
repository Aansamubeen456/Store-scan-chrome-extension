import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect } from '@playwright/test';
import { extensionIdFromKey, type Manifest } from '../../scripts/manifest';
import { dist, test } from './extension';

test('[D22] the extension loads with the ID fixed by its manifest key', async ({ extensionId }) => {
  const manifest = JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8')) as Manifest;
  expect(extensionId).toBe(extensionIdFromKey(manifest.key as string));
});

test('[D61] the built manifest carries the package version', async () => {
  const built = JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8')) as Manifest;
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  expect(built.version).toBe(pkg.version);
});

test('[D85] no built script holds WebAssembly: zip.js comes from its entry without it (DESIGN §9.3)', () => {
  const scripts = (readdirSync(dist, { recursive: true }) as string[]).filter((name) =>
    name.endsWith('.js'),
  );
  expect(scripts.some((name) => name.includes('zip.worker'))).toBe(true);
  for (const name of scripts) {
    // "AGFzbQ" is how a WebAssembly module starts when it is embedded as base64.
    expect(readFileSync(resolve(dist, name), 'utf8'), name).not.toMatch(/WebAssembly|AGFzbQ/);
  }
});
