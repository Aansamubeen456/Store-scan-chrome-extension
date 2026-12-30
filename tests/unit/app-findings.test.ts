// What a visit's apps leave in history, and the "Unrecognised" file (SRS F4 "Change tracking" and
// "Unknown", F13, F15; docs/DESIGN.md §4.4, §7.2, V364, D84).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  saveVisitApps,
  unsavedVisit,
  visitRecord,
  type VisitRecord,
} from '../../src/app/app-history';
import { saveUnrecognised } from '../../src/app/unrecognised-export';
import type { AppPatterns } from '../../src/core/fingerprints/app-entry';
import {
  addReadings,
  readingOf,
  type AppFindings,
  type AppReading,
} from '../../src/core/fingerprints/findings';
import { readFingerprintList, type FingerprintList } from '../../src/core/fingerprints/list';
import { questionsOf, type Unrecognised } from '../../src/core/fingerprints/match';
import type { AppSignals } from '../../src/core/fingerprints/signals';
import { canBeListed, unrecognisedFile } from '../../src/core/fingerprints/unrecognised-file';
import type { StoreScanDb } from '../../src/db/open';
import type { SavedVisit } from '../../src/db/profiles';
import type { SaveOutcome } from '../../src/platform/downloads';
import { APP_PAGES_SAVED_MAX } from '../../src/shared/limits';

const chrome = vi.hoisted(() => ({
  keepHistory: true,
  saveApps: vi.fn<(...args: unknown[]) => Promise<SavedVisit>>(),
  saveFile: vi.fn<(file: Blob, name: string) => Promise<SaveOutcome>>(),
  log: vi.fn(),
}));
vi.mock('../../src/app/settings', () => ({
  readSettings: () => Promise.resolve({ keepHistory: chrome.keepHistory }),
}));
vi.mock('../../src/db/profiles', () => ({ saveApps: chrome.saveApps }));
vi.mock('../../src/platform/storage', () => ({ extensionVersion: () => '0.0.1' }));
vi.mock('../../src/platform/downloads', () => ({ saveFile: chrome.saveFile }));
vi.mock('../../src/platform/diagnostics', () => ({ logDiagnostic: chrome.log }));

const STORE = 'https://shop.example';
const UUID = '019a1b2c-3d4e-7f60-8a9b-0c1d2e3f4a5b';

function listOf(version: number, apps: Record<string, Partial<AppPatterns>>): FingerprintList {
  const reading = readFingerprintList({
    version,
    publishedAt: '2026-12-23',
    compatibleExtensionVersions: { min: '0.0.1' },
    apps: Object.entries(apps).map(([id, patterns]) => ({
      id,
      name: `The ${id} app`,
      maker: 'A maker',
      category: 'reviews',
      url: `https://apps.shopify.com/${id}`,
      patterns,
      checkedAt: '2026-12-23',
    })),
    themes: [],
  });
  if (reading.kind !== 'ok') throw new Error(reading.reason);
  return reading.list;
}
const LIST = listOf(5, {
  a: { addresses: ['a.example/'] },
  b: { addresses: ['b.example/'], globals: ['bApp'] },
  weak: { globals: ['weakApp'] },
});

const signals = (shown: Partial<AppSignals> = {}): AppSignals => ({
  origin: STORE,
  scripts: [],
  others: [],
  scriptTags: [],
  globals: [],
  markers: [],
  links: [],
  truncated: false,
  ...shown,
});
const A = 'https://a.example/a.js';
const B = 'https://b.example/b.js';

/** A look at a live page at a time. */
const open = (
  path: string,
  at: number,
  shown: Partial<AppSignals> = {},
  { list = LIST, settled = true, firstAt = at } = {},
): AppReading =>
  readingOf({ path, root: '/' }, signals(shown), questionsOf(list), {
    from: 'open',
    firstAt,
    at,
    settled,
  });
const add = (
  known: AppFindings | undefined,
  readings: readonly AppReading[],
  since: number,
  list = LIST,
) => addReadings(known, readings, { origin: STORE, list, since });
const idsOf = ({ apps }: AppFindings): string[] => apps.map(({ id }) => id);
const pagesOf = ({ pages }: AppFindings): (string | undefined)[] => pages.map(({ path }) => path);

describe('a page’s reading for history', () => {
  const asked = { globals: ['bApp'], markers: ['.a'] };

  it('[F13] [F4] keeps what a later list could still match, and none of the store’s own files', () => {
    const own = `${STORE}/cdn/extensions/${UUID}/new-app-3/assets/a.js`;
    const pixel = `${STORE}/web-pixels@0a1b/app/web-pixel-12@d4e5`;
    const reading = open('/products/tee', 20, {
      scripts: [A, `${STORE}/cdn/shop/t/1/assets/theme.js`, 'https://www.shop.example/x.js', own],
      others: [
        `${pixel}/sandbox/modern/products/tee`,
        `${pixel}/sandbox/modern/cart`,
        `${STORE}/web-pixels@0a1b/app/web-pixel-shopify-app-pixel@1/sandbox/modern/`,
      ],
      scriptTags: [B],
      links: [`${STORE}/products/tee`],
    });
    expect(reading).toMatchObject({ on: 'product', path: '/products/tee', from: 'open', at: 20 });
    expect(reading.signals).toEqual({
      scripts: [A, own],
      // One pixel, without the page's address its own ended in.
      others: [pixel],
      scriptTags: [B],
      globals: [],
      markers: [],
      truncated: false,
    });
  });

  it('[F13] the address of any other page is the visitor’s, and isn’t kept', () => {
    const reading = open('/account/orders/1234', 20, { scripts: [A] });
    expect(reading.on).toBe('other');
    expect(JSON.stringify(reading)).not.toContain('1234');
  });

  it('[F15] says what the page could be asked: HTML holds no names', () => {
    const look = { firstAt: 1, at: 1, settled: true };
    const of = (from: AppReading['from']) =>
      readingOf({ path: '/', root: '/' }, signals(), asked, { from, ...look }).asked;
    expect(of('open')).toEqual(asked);
    expect(of('html')).toEqual({ globals: [], markers: ['.a'] });
  });
});

describe('a snapshot’s findings', () => {
  it('[F4] [F13] hold the apps, how sure each was and why, the pages, and the list’s version', () => {
    const { findings, changed } = add(
      undefined,
      [
        open('/', 10, { scripts: [B], globals: ['bApp'] }),
        open('/products/tee', 11, { scripts: [A] }),
      ],
      5,
    );
    expect(changed).toBe(false);
    expect(findings.fingerprintVersion).toBe(5);
    expect(findings.apps).toEqual([
      {
        id: 'b',
        name: 'The b app',
        confidence: 'high',
        leftover: false,
        evidence: [
          { kind: 'address', value: 'b.example/b.js' },
          { kind: 'global', value: 'bApp' },
        ],
      },
      {
        id: 'a',
        name: 'The a app',
        confidence: 'medium',
        leftover: false,
        evidence: [{ kind: 'address', value: 'a.example/a.js' }],
      },
    ]);
    expect(pagesOf(findings)).toEqual(['/', '/products/tee']);
  });

  it('[F13] a second look in the same visit takes the first one’s place', () => {
    const first = add(undefined, [open('/', 10, { scripts: [A] }, { settled: false })], 5);
    const second = add(first.findings, [open('/', 20, { scripts: [A, B] }, { firstAt: 10 })], 5);
    expect(second.changed).toBe(false);
    expect(second.findings.pages).toHaveLength(1);
    expect(second.findings.pages[0]).toMatchObject({ firstAt: 10, at: 20 });
    expect(idsOf(second.findings)).toEqual(['a', 'b']);
  });

  it('[F13] the same apps on a later visit change nothing but the reading', () => {
    const before = add(undefined, [open('/', 10, { scripts: [A] })], 5).findings;
    const { findings, changed } = add(
      before,
      [open('/', 110, { scripts: ['https://a.example/new-version.js'] })],
      100,
    );
    expect(changed).toBe(false);
    expect(findings.pages).toHaveLength(1);
    expect(findings.pages[0]?.at).toBe(110);
  });

  it('[F13] an app added or gone since an earlier visit starts new findings, of this visit alone', () => {
    const before = add(
      undefined,
      [open('/', 10, { scripts: [A] }), open('/products/tee', 11, { scripts: [B] })],
      5,
    ).findings;
    const added = add(before, [open('/', 110, { scripts: [A, B] })], 100);
    expect(added.changed).toBe(true);
    expect(pagesOf(added.findings)).toEqual(['/']);
    expect(idsOf(added.findings)).toEqual(['a', 'b']);

    const gone = add(before, [open('/', 110)], 100);
    expect(gone.changed).toBe(true);
    expect(idsOf(gone.findings)).toEqual([]);
    // What was held is left as it was.
    expect(pagesOf(before)).toEqual(['/', '/products/tee']);
  });

  it('[F13] a page of this visit already kept goes along to the new findings', () => {
    const before = add(undefined, [open('/', 10, { scripts: [A] })], 5).findings;
    const during = add(before, [open('/products/tee', 105, { scripts: [B] })], 100).findings;
    const { findings, changed } = add(during, [open('/', 110)], 100);
    expect(changed).toBe(true);
    expect(pagesOf(findings)).toEqual(['/products/tee', '/']);
  });

  it('[F13] nothing counts as gone before the second look, or when a reading was cut short', () => {
    const before = add(undefined, [open('/', 10, { scripts: [A] })], 5).findings;
    const early = add(before, [open('/', 110, {}, { settled: false })], 100);
    expect(early).toEqual({ findings: before, changed: false });
    expect(add(before, [open('/', 110, { truncated: true })], 100).changed).toBe(false);
    // Nor as added, when it was the earlier reading that was cut.
    const cut = add(undefined, [open('/', 10, { truncated: true })], 5).findings;
    expect(add(cut, [open('/', 110, { scripts: [A] })], 100).changed).toBe(false);
  });

  it('[F13] an app that loads late isn’t "added" because the page was left early last time', () => {
    const left = add(undefined, [open('/', 10, { scripts: [A] }, { settled: false })], 5).findings;
    const { findings, changed } = add(left, [open('/', 110, { scripts: [A, B] })], 100);
    expect(changed).toBe(false);
    expect(idsOf(findings)).toEqual(['a', 'b']);
    // Gone is still gone: the early look did see it.
    expect(add(left, [open('/', 110, { scripts: [B] })], 100).changed).toBe(true);
  });

  it('[F13] a page opened again in the same visit keeps its late apps until its second look', () => {
    const first = add(undefined, [open('/', 10, { scripts: [A, B] })], 5).findings;
    const again = add(first, [open('/', 30, { scripts: [A] }, { settled: false })], 5).findings;
    expect(again).toEqual(first);
    const settled = add(again, [open('/', 40, { scripts: [A] }, { firstAt: 30 })], 5);
    expect(settled.changed).toBe(false);
    expect(idsOf(settled.findings)).toEqual(['a']);
  });

  it('[F4] a weak match alone never reads as a change', () => {
    const before = add(undefined, [open('/', 10, { globals: ['weakApp'] })], 5).findings;
    expect(idsOf(before)).toEqual(['weak']);
    expect(add(before, [open('/', 110)], 100).changed).toBe(false);
  });

  it('[F15] [F15-acceptance] a newer app list never reads as a change in the store', () => {
    const shown = { scripts: [A, 'https://c.example/c.js'], globals: ['cApp'] };
    const before = add(undefined, [open('/', 10, { scripts: shown.scripts })], 5).findings;
    const newer = listOf(6, {
      a: { addresses: ['a.example/'] },
      c: { addresses: ['c.example/'], globals: ['cApp'] },
      d: { scriptTags: [], globals: ['cApp'] } as Partial<AppPatterns>,
    });
    const { findings, changed } = add(before, [open('/', 110, shown, { list: newer })], 100, newer);
    expect(changed).toBe(false);
    expect(findings.fingerprintVersion).toBe(6);
    expect(idsOf(findings)).toEqual(['c', 'a', 'd']);
  });

  it('[F13] a page read on an earlier visit says nothing about this one', () => {
    const { findings } = add(
      undefined,
      [open('/', 110, { scripts: [A] }), open('/products/tee', 50, { scripts: [B] })],
      100,
    );
    expect(pagesOf(findings)).toEqual(['/']);
  });

  it('[F13] more pages of a kind are kept only for an app the others don’t show, up to a limit', () => {
    const first = add(undefined, [open('/products/0', 10, { scripts: [A] })], 5).findings;
    const same = add(first, [open('/products/1', 11, { scripts: [A] })], 5).findings;
    expect(pagesOf(same)).toEqual(['/products/0']);
    const more = add(same, [open('/products/2', 12, { scripts: [A, B] })], 5).findings;
    expect(pagesOf(more)).toEqual(['/products/0', '/products/2']);

    const many = Object.fromEntries(
      Array.from({ length: APP_PAGES_SAVED_MAX + 3 }, (_, i) => [
        `app${i}`,
        { addresses: [`app${i}.example/`] },
      ]),
    );
    const list = listOf(7, many);
    const readings = Object.keys(many).map((id, i) =>
      open(`/products/${i}`, 10 + i, { scripts: [`https://${id}.example/x.js`] }, { list }),
    );
    expect(add(undefined, readings, 5, list).findings.pages).toHaveLength(APP_PAGES_SAVED_MAX);
  });
});

describe('saving a visit’s apps', () => {
  const db = {} as StoreScanDb;
  const saved: SavedVisit = { kind: 'added', snapshotId: 's1', startedAt: 1, seenBefore: null };
  const next: SavedVisit = { ...saved, snapshotId: 's2' };
  const readings = [open('/', 10, { scripts: [A] })];
  const save = (visit: VisitRecord) => saveVisitApps(db, visit, STORE, LIST, readings);

  beforeEach(() => {
    chrome.keepHistory = true;
    chrome.saveApps.mockReset();
    chrome.saveApps.mockResolvedValue(next);
  });

  it('[F13] waits for the visit’s own snapshot, then goes on with the one it is kept in', async () => {
    let finish = (_: SavedVisit): void => undefined;
    const visit = visitRecord(new Promise((resolve) => (finish = resolve)));
    const told = vi.fn();
    visit.onSaved.add(told);
    const [one, two] = [save(visit), save(visit)];
    expect(chrome.saveApps).not.toHaveBeenCalled();
    finish(saved);
    await Promise.all([one, two]);
    expect(told).toHaveBeenCalledTimes(2);
    expect(chrome.saveApps.mock.calls.map(([, kept]) => kept)).toEqual([saved, next]);
    expect(chrome.saveApps.mock.calls[0]?.[3]).toEqual({
      origin: STORE,
      list: LIST,
      extensionVersion: '0.0.1',
    });
  });

  it('[F13] with history off, or a visit that isn’t in it, nothing is saved', async () => {
    await save(unsavedVisit());
    chrome.keepHistory = false;
    const visit = visitRecord(Promise.resolve(saved));
    await save(visit);
    expect(chrome.saveApps).not.toHaveBeenCalled();
    // Turned on again, the visit's snapshot is still the one.
    chrome.keepHistory = true;
    await save(visit);
    expect(chrome.saveApps).toHaveBeenCalledTimes(1);
  });

  it('[F13] a save that fails is told, and the next one starts from where it was', async () => {
    const visit = visitRecord(Promise.resolve(saved));
    chrome.saveApps.mockRejectedValueOnce(new Error('disk full'));
    await expect(save(visit)).rejects.toThrow('disk full');
    await save(visit);
    expect(chrome.saveApps.mock.calls.map(([, kept]) => kept)).toEqual([saved, saved]);
  });
});

describe('the "Unrecognised" file', () => {
  const items: Unrecognised[] = [
    {
      kind: 'extension',
      name: 'acme-tees-custom',
      example: `acme-tees.com/cdn/extensions/${UUID}/acme-tees-custom-2/assets/app.js`,
    },
    {
      kind: 'script-host',
      name: 'cdn.tool.example',
      example: 'cdn.tool.example/stores/ACME-TEES.myshopify.com/v2/w.js',
      on: 'product',
    },
    { kind: 'script-host', name: 'x.acme-tees.com', example: 'x.acme-tees.com/acme-teespring.js' },
    { kind: 'app-pixel', name: 'web-pixel-77', example: 'acme-tees.com/web-pixels@1/app/x@2' },
    { kind: 'custom-pixel', name: 'web-pixel-78', example: 'acme-tees.com/web-pixels@1/x@2' },
    { kind: 'app-pixel', name: 'web-pixel-79', example: 'acme-tees.com/web-pixels@1/app/y@2' },
  ];
  const input = {
    items,
    storeHosts: ['www.acme-tees.com', 'acme-tees.myshopify.com'],
    storeNames: ['Acme Tees'],
    openPage: 'collection' as const,
    listVersion: 3,
  };

  it('[F4] [D84] holds each entry with its page, the pixels only counted, and no store name', () => {
    const { text, name } = unrecognisedFile({
      ...input,
      extensionVersion: '0.0.1',
      at: Date.UTC(2026, 11, 23, 9, 30),
    });
    expect(name).toMatch(/^StoreScan\/unrecognised-apps_2026-12-2\d-\d{4}\.json$/);
    expect(JSON.parse(text)).toEqual({
      meta: {
        format: 'store-scan-unrecognised',
        formatVersion: 1,
        exportedAt: '2026-12-23T09:30:00.000Z',
        exportedBy: 'Store Scan 0.0.1',
        appListVersion: 3,
      },
      unrecognised: [
        {
          kind: 'extension',
          name: '(store)-custom',
          example: `(store)/cdn/extensions/${UUID}/(store)-custom-2/assets/app.js`,
          page: 'collection',
        },
        {
          kind: 'script-host',
          name: 'cdn.tool.example',
          example: 'cdn.tool.example/stores/(store)/v2/w.js',
          page: 'product',
        },
        {
          kind: 'script-host',
          name: 'x.(store)',
          // The store's full name goes even where a longer word starts with it.
          example: 'x.(store)/(store)pring.js',
          page: 'collection',
        },
      ],
      pixels: { app: 2, custom: 1 },
    });
  });

  /** What the file says for one address, at a store with these hosts and names. */
  const written = (example: string, storeHosts: string[], storeNames: string[] = []): string => {
    const { text } = unrecognisedFile({
      ...input,
      items: [{ kind: 'script-host', name: example.split('/')[0] ?? '', example }],
      storeHosts,
      storeNames,
      extensionVersion: '0.0.1',
      at: 0,
    });
    const file = JSON.parse(text) as { unrecognised: { name: string; example: string }[] };
    const [entry] = file.unrecognised;
    expect(entry?.example.split('/')[0]).toBe(entry?.name);
    return entry?.example ?? '';
  };

  it('[F4] [D84] an app’s own host stays, even with a word of the store’s; common words stay too', () => {
    expect(written('cdn.tool.example/shop/tool.js', ['shop.acme-tool.com', ''])).toBe(
      'cdn.tool.example/shop/(store).js',
    );
    // Before its own two parts, a word of the store's is the customer an app serves there.
    expect(written('acme.tool.example/a.js', ['acme-tool.com'])).toBe('(store).tool.example/a.js');
  });

  it('[F4] [D84] every way an app writes the store’s name goes, from its address or its own name', () => {
    const hosts = ['acme-tees.com'];
    for (const way of ['acme_tees', 'AcmeTees', 'acme+tees', 'acme%20tees', 'acme-tees']) {
      expect(written(`cdn.app.example/${way}/w.js`, hosts)).toBe('cdn.app.example/(store)/w.js');
    }
    expect(written('cdn.app.example/myacmeteesbundle.js', hosts)).toBe(
      'cdn.app.example/my(store)bundle.js',
    );
    // One word of it where it stands alone, never inside another word.
    expect(written('cdn.app.example/acme/tees-2/acmena.js', hosts)).toBe(
      'cdn.app.example/(store)/(store)-2/acmena.js',
    );
    // The name the store gives itself, which its address needn't have.
    const named = ['Café Noir'];
    expect(written('cdn.app.example/cafe-noir/cafenoir.js', ['cn-1.example'], named)).toBe(
      'cdn.app.example/(store)/(store).js',
    );
    expect(written('cdn.app.example/caf%C3%A9%20noir/x.js', ['cn-1.example'], named)).toBe(
      'cdn.app.example/(store)/x.js',
    );
    expect(written('cdn.app.example/%E9%9D%92%E8%8C%B6/x.js', ['qc.example'], ['青茶'])).toBe(
      'cdn.app.example/(store)/x.js',
    );
    // A name of common words says nothing about whose it is.
    expect(written('cdn.app.example/shop/store.js', ['shop.example'], ['The Shop'])).toBe(
      'cdn.app.example/shop/store.js',
    );
  });

  it('[F4] pixels alone give nothing to send', () => {
    expect(items.filter(canBeListed)).toHaveLength(3);
  });

  it('[F4] [D84] is saved through Chrome’s downloads, and says what came of it', async () => {
    chrome.log.mockReset();
    chrome.saveFile.mockResolvedValueOnce({ kind: 'saved', name: 'u.json' });
    expect(await saveUnrecognised(input)).toEqual({ kind: 'saved', name: 'u.json' });
    const [file, name] = chrome.saveFile.mock.calls[0] ?? [];
    expect(name).toMatch(/^StoreScan\/unrecognised-apps_/);
    expect(await file?.text()).toContain('"appListVersion": 3');

    chrome.saveFile.mockResolvedValueOnce({ kind: 'interrupted', reason: 'USER_CANCELED' });
    expect(await saveUnrecognised(input)).toEqual({ kind: 'cancelled' });
    expect(chrome.log).not.toHaveBeenCalled();
    chrome.saveFile.mockResolvedValueOnce({ kind: 'interrupted', reason: 'FILE_NO_SPACE' });
    expect(await saveUnrecognised(input)).toEqual({ kind: 'failed' });
    expect(chrome.log).toHaveBeenCalledWith({
      area: 'jobs',
      code: 'export.download-failed',
      detail: 'FILE_NO_SPACE',
    });
  });
});
