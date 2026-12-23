import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { launchExtension, pageUrl, serviceWorkerOf } from './extension';
import { QUIET_CHROMIUM, networkAddresses, quietProfile } from './netlog';

// The privacy tests (§13.5) pass when the log lists nothing, so this proves the log and its reader
// do catch a request an extension page makes.
// eslint-disable-next-line no-empty-pattern -- Playwright test functions take an object pattern.
test('the net-log records a request an extension page makes', async ({}, testInfo) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'access-control-allow-origin': '*' });
    response.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const target = `http://127.0.0.1:${port}/netlog-check`;

  const netLog = testInfo.outputPath('netlog.json');
  const context = await launchExtension(
    [`--log-net-log=${netLog}`, ...QUIET_CHROMIUM],
    undefined,
    quietProfile(testInfo.outputPath('profile')),
  );
  try {
    const extensionId = new URL((await serviceWorkerOf(context)).url()).host;
    const page = await context.newPage();
    await page.goto(pageUrl(extensionId, 'welcome/index.html'));
    expect(await page.evaluate(async (url) => (await fetch(url)).text(), target)).toBe('ok');
  } finally {
    await context.close();
    server.close();
  }
  expect(networkAddresses(readFileSync(netLog, 'utf8'))).toContain(target);
});
