// What a file's end means for an image job, and what a finished one still offers (SRS F11 "Downloads
// API rules", "Retry failed"; docs/DESIGN.md §9.6).
import { describe, expect, it } from 'vitest';
import {
  countRetry,
  isStray,
  noRetry,
  readImageCursor,
  readImageScope,
  retryWays,
  type ImageItem,
} from '../../src/core/images/job';
import { chromeFile, chromeReason, isShutdown, stopsAll } from '../../src/core/images/saves';
import { folderReason } from '../../src/app/destination';

describe('an address Chrome asked for itself (§9.6)', () => {
  it('[F11] why it brought nothing: the site, the network, or the disk', () => {
    expect(chromeReason('NETWORK_TIMEOUT')).toEqual({ reason: 'timeout' });
    expect(chromeReason('NETWORK_DISCONNECTED')).toEqual({ reason: 'network-error' });
    expect(chromeReason('SERVER_FORBIDDEN')).toEqual({ reason: 'refused' });
    expect(chromeReason('SERVER_UNAUTHORIZED')).toEqual({ reason: 'refused' });
    // Chrome's word for a 404 (measured, V396).
    expect(chromeReason('SERVER_BAD_CONTENT')).toEqual({ reason: 'not-available' });
    expect(chromeReason('SERVER_UNREACHABLE')).toEqual({ reason: 'server-error' });
    expect(chromeReason('FILE_BLOCKED')).toEqual({ reason: 'not-written', code: 'FILE_BLOCKED' });
  });

  it('[F11] what it is, by the type its server named: an image, or a file to say something about', () => {
    expect(chromeFile('image/jpeg')).toEqual({ kind: 'image', type: 'jpeg' });
    expect(chromeFile('IMAGE/JPG; charset=binary')).toEqual({ kind: 'image', type: 'jpeg' });
    expect(chromeFile('image/webp')).toEqual({ kind: 'image', type: 'webp' });
    // A type that says nothing, and an image type we have no name for, are let through.
    expect(chromeFile('')).toEqual({ kind: 'image' });
    expect(chromeFile('application/octet-stream')).toEqual({ kind: 'image' });
    expect(chromeFile('image/jxl')).toEqual({ kind: 'image' });
    expect(chromeFile('text/html; charset=utf-8')).toEqual({
      kind: 'other',
      reason: 'not-an-image',
    });
    // A drawing can carry a program, and this one was never cleaned.
    expect(chromeFile('image/svg+xml')).toEqual({ kind: 'other', reason: 'svg' });
  });

  it('[F11] what stops the whole job: a full disk, or a folder that is gone or closed to us', () => {
    expect(stopsAll('FILE_NO_SPACE')).toBe('disk-full');
    expect(stopsAll(folderReason('QuotaExceededError'))).toBe('disk-full');
    expect(stopsAll(folderReason('NotFoundError'))).toBe('folder-unavailable');
    expect(stopsAll(folderReason('NotAllowedError'))).toBe('folder-unavailable');
    for (const name of ['NoModificationAllowedError', 'TypeError', 'AbortError', '']) {
      expect(stopsAll(folderReason(name))).toBeNull();
    }
    expect(isShutdown('USER_SHUTDOWN')).toBe(true);
    expect(isShutdown('USER_CANCELED')).toBe(false);
  });
});

describe('what a finished job offers (F11 "Retry failed")', () => {
  const item = (some: Partial<ImageItem>): ImageItem => ({
    seq: 1,
    url: 'https://cdn.shopify.com/1.png',
    places: [],
    status: 'failed',
    ...some,
  });
  const stray = item({
    reason: 'not-an-image',
    byChrome: true,
    copies: [{ path: 'a/1.png', downloadId: 7, name: '1.htm' }],
  });

  it('[F11] another go where it can help, Chrome’s where only that can, and neither for the rest', () => {
    const ways = (some: Partial<ImageItem>) => {
      const { again, chrome } = retryWays(item(some));
      return `${again ? 'again' : ''}${chrome ? '+chrome' : ''}`;
    };
    expect(ways({ reason: 'timeout' })).toBe('again');
    expect(ways({ reason: 'not-written', code: 'FILE_FAILED' })).toBe('again');
    expect(ways({ reason: 'refused' })).toBe('again+chrome');
    expect(ways({ reason: 'redirected' })).toBe('+chrome');
    expect(ways({ reason: 'too-large' })).toBe('+chrome');
    // It was Chrome that failed: only a plain second try is left.
    expect(ways({ reason: 'refused', byChrome: true })).toBe('again');
    expect(ways({ status: 'skipped', reason: 'not-reached' })).toBe('again');
    for (const reason of ['svg', 'other-site', 'bad-address'] as const) {
      expect(ways({ status: 'skipped', reason })).toBe('');
    }
    expect(ways({ status: 'retried', reason: 'timeout' })).toBe('');
    expect(ways({ status: 'saved' })).toBe('');
  });

  it('[F11] a file that isn’t an image is counted as one to delete, not to try again', () => {
    expect(isStray(stray)).toBe(true);
    // Its files were ours, and one of them wasn't written.
    expect(isStray(item({ reason: 'not-written', copies: [{ path: 'a', name: 'a' }] }))).toBe(
      false,
    );
    const count = noRetry();
    for (const one of [stray, item({ reason: 'refused' }), item({ status: 'saved' })]) {
      countRetry(count, one);
    }
    expect(count).toEqual({ again: 1, chrome: 1, strays: 1 });
  });

  it('[F11] [D49] the scope and cursor come back from the database as they were, or not at all', () => {
    const scope = {
      snapshotId: 's',
      kind: 'all',
      products: 2,
      loose: true,
      sites: { origins: ['https://a.example'], remember: true },
      retry: { n: 1, at: 5, folder: 'StoreScan/x' },
    };
    expect(readImageScope(scope)).toEqual(scope);
    expect(readImageScope({ ...scope, loose: 'yes', sites: 3, retry: { n: 'x' } })).toEqual({
      snapshotId: 's',
      kind: 'all',
      products: 2,
    });
    expect(readImageScope({ ...scope, sites: { origins: 'x' } })?.sites).toEqual({
      origins: [],
      remember: false,
    });
    const cursor = {
      v: 1,
      planned: true,
      total: 3,
      missing: 0,
      part: 2,
      files: ['a.zip'],
      folder: 'StoreScan/x',
      place: 'Photos/StoreScan/x',
      lost: 'a.example',
      retry: { again: 1, chrome: 0, strays: 0 },
    };
    expect(readImageCursor(cursor)).toEqual(cursor);
    expect(readImageCursor({ ...cursor, retry: { again: '1' }, place: 4, lost: null })).toEqual({
      v: 1,
      planned: true,
      total: 3,
      missing: 0,
      part: 2,
      files: ['a.zip'],
      folder: 'StoreScan/x',
    });
  });
});
