// Pictures the panel reads itself, and the home page's copy of `Shopify` (SRS F7, F2; docs/DESIGN.md
// §9.8 step 2, §11.3), with the request replaced: when nothing is asked, and which answers count.
import { describe, expect, it, vi } from 'vitest';
import { readHomeShopify } from '../../src/app/home';
import { dataUrlOf, fetchStoreImage } from '../../src/app/images';
import type { StoreRequestOptions } from '../../src/app/net';
import type { Outcome } from '../../src/core/net/limiter';

const net = vi.hoisted(() => ({
  request: vi.fn<(url: string, options: StoreRequestOptions) => Promise<Outcome>>(),
}));
vi.mock('../../src/app/net', () => ({ storeRequest: net.request }));

const URL = 'https://shop.example/cdn/shop/a.png';
const picture: Outcome = {
  kind: 'image',
  bytes: new Uint8Array([1, 2, 3]),
  contentType: 'image/png',
};

describe('a picture from the store’s own address', () => {
  it('[F7] is asked for as an image, and given back as its bytes', async () => {
    net.request.mockResolvedValueOnce(picture);
    expect(await fetchStoreImage(URL)).toEqual({
      bytes: new Uint8Array([1, 2, 3]),
      contentType: 'image/png',
    });
    expect(net.request).toHaveBeenCalledWith(URL, { expect: 'image' });
  });

  it('[D56] is never asked for once the click’s access has ended', async () => {
    const request = vi.fn(() => Promise.resolve(picture));
    expect(await fetchStoreImage(URL, { request, accessEnded: () => true })).toBeNull();
    expect(request).not.toHaveBeenCalled();
    const { signal } = new AbortController();
    const accessEnded = () => false;
    expect(await fetchStoreImage(URL, { request, accessEnded, signal })).not.toBeNull();
    expect(request).toHaveBeenCalledWith(URL, { expect: 'image', signal, accessEnded });
  });

  it('[F7] anything but an image, or one too large, is no picture', async () => {
    const answering = (outcome: Outcome) => () => Promise.resolve(outcome);
    const page: Outcome = { kind: 'unexpected-page' };
    expect(await fetchStoreImage(URL, { request: answering(page) })).toBeNull();
    const request = answering(picture);
    expect(await fetchStoreImage(URL, { request, maxBytes: 2 })).toBeNull();
    expect(await fetchStoreImage(URL, { request, maxBytes: 3 })).not.toBeNull();
  });

  it('[F7] becomes a data address, whatever its size', () => {
    expect(dataUrlOf({ bytes: new Uint8Array([72, 105]), contentType: 'image/png' })).toBe(
      'data:image/png;base64,SGk=',
    );
    // Longer than one call can take as arguments.
    const bytes = Uint8Array.from({ length: 100_000 }, (_, n) => n % 251);
    const [, base64 = ''] = dataUrlOf({ bytes, contentType: 'image/webp' }).split(',');
    expect(new Uint8Array(Buffer.from(base64, 'base64'))).toEqual(bytes);
  });
});

describe('the home page’s copy of Shopify (SRS F2 fallback)', () => {
  it('[F2] a home page that can’t be read gives nothing', async () => {
    net.request.mockResolvedValueOnce({ kind: 'password' });
    const { signal } = new AbortController();
    const inlineScripts = vi.fn(() => []);
    const options = { signal, inlineScripts, onWait: () => undefined };
    expect(await readHomeShopify('https://shop.example', '/', options)).toBeNull();
    expect(inlineScripts).not.toHaveBeenCalled();
  });
});
