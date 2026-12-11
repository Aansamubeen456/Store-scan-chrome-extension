import { readFileSync } from 'node:fs';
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
