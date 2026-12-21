// Image addresses and the panel's image turns (SRS F7 thumbnails; docs/DESIGN.md §9.8).
import { describe, expect, it } from 'vitest';
import { ImageQueue, type HostAllowance } from '../../src/core/images/queue';
import {
  imageAddress,
  imageWay,
  originalImageUrl,
  sizedImageUrl,
  THUMBNAIL_WIDTH,
} from '../../src/core/shopify/images';

const STORE = 'https://shop.example';

describe('image addresses (SRS F7, DESIGN §9.8)', () => {
  it('[F7] asks Shopify’s CDN for a small size, over HTTPS, from any form the store wrote', () => {
    expect(sizedImageUrl('//cdn.shopify.com/s/files/1/a.jpg?v=1', STORE, 96)).toBe(
      'https://cdn.shopify.com/s/files/1/a.jpg?v=1&width=96',
    );
    expect(sizedImageUrl('http://cdn.shopify.com/a.jpg', STORE, THUMBNAIL_WIDTH)).toBe(
      'https://cdn.shopify.com/a.jpg?width=96',
    );
    // A store's own `/cdn/shop/` address is Shopify's CDN too; a size it asked for is replaced.
    expect(
      sizedImageUrl('/cdn/shop/files/b.png?width=2000&height=900&crop=center', STORE, 96),
    ).toBe('https://shop.example/cdn/shop/files/b.png?width=96');
  });

  it('[F7] leaves any other address as it is, and the original falls back to the address itself', () => {
    expect(sizedImageUrl('https://img.example/c.jpg?w=1', STORE, 96)).toBe(
      'https://img.example/c.jpg?w=1',
    );
    expect(originalImageUrl('//cdn.shopify.com/a.jpg?v=2#x', STORE)).toBe(
      'https://cdn.shopify.com/a.jpg?v=2',
    );
  });

  it('[F7] [D20] only Shopify’s CDN is an <img>; the store’s own pictures are read by the panel; others aren’t loaded', () => {
    expect(imageWay(new URL('https://cdn.shopify.com/a.jpg'), STORE)).toBe('img');
    // The store's own address: with access, Chrome would send its cookies to an `<img>`.
    expect(imageWay(new URL('https://shop.example/cdn/shop/files/b.png'), STORE)).toBe('read');
    expect(imageWay(new URL('http://shop.example/cdn/shop/files/b.png'), STORE)).toBe('none');
    expect(imageWay(new URL('https://img.example/c.jpg'), STORE)).toBe('none');
    expect(imageWay(new URL('http://cdn.shopify.com/a.jpg'), STORE)).toBe('none');
  });

  it('[F7] never loads an address that isn’t http or https, or carries a login', () => {
    expect(imageAddress('javascript:alert(1)', STORE)).toBeNull();
    expect(imageAddress('data:image/png;base64,AAAA', STORE)).toBeNull();
    expect(imageAddress('https://user:pass@cdn.shopify.com/a.jpg', STORE)).toBeNull();
    expect(sizedImageUrl('http://[broken', STORE, 96)).toBeNull();
  });
});

/** A queue on a hand-moved clock. */
function queueOf(allow: (host: string) => HostAllowance = () => ({ target: 2, waitUntil: 0 })) {
  let now = 1_000;
  const timers: { at: number; run: () => void }[] = [];
  const queue = new ImageQueue({
    now: () => now,
    later: (run, ms) => {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => timers.splice(timers.indexOf(timer), 1);
    },
    allowance: allow,
  });
  const advance = (ms: number) => {
    now += ms;
    for (const timer of timers.filter((one) => one.at <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.run();
    }
  };
  return { queue, advance };
}

describe('image turns (DESIGN §9.8)', () => {
  it('[F7] loads no more at once from a host than its limiter allows; an ended load lets the next start', () => {
    const { queue } = queueOf();
    const started: string[] = [];
    const ends = ['a', 'b', 'c'].map((name) =>
      queue.take('cdn.shopify.com', () => started.push(name)),
    );
    expect(started).toEqual(['a', 'b']);
    expect(queue.loadingFrom('cdn.shopify.com')).toBe(2);
    ends[0]?.();
    expect(started).toEqual(['a', 'b', 'c']);
    // Ending a turn twice changes nothing.
    ends[0]?.();
    expect(queue.loadingFrom('cdn.shopify.com')).toBe(2);
  });

  it('[F7] starts nothing while the list scrolls, only once it has been still for 150 ms', () => {
    const { queue, advance } = queueOf();
    queue.scrolled();
    const started: string[] = [];
    queue.take('cdn.shopify.com', () => started.push('a'));
    advance(100);
    queue.scrolled();
    advance(100);
    expect(started).toEqual([]);
    advance(60);
    expect(started).toEqual(['a']);
  });

  it('[F7] a row that leaves the screen before its turn gives its place up', () => {
    const { queue } = queueOf(() => ({ target: 1, waitUntil: 0 }));
    const started: string[] = [];
    const first = queue.take('cdn.shopify.com', () => started.push('a'));
    const gone = queue.take('cdn.shopify.com', () => started.push('b'));
    queue.take('cdn.shopify.com', () => started.push('c'));
    gone();
    expect(queue.waitingCount).toBe(1);
    first();
    expect(started).toEqual(['a', 'c']);
  });

  it('[F7] a host that asked us to wait loads nothing until its wait is over; others go on', () => {
    let waitUntil = 5_000;
    const { queue, advance } = queueOf((host) =>
      host === 'shop.example' ? { target: 4, waitUntil } : { target: 1, waitUntil: 0 },
    );
    const started: string[] = [];
    queue.take('shop.example', () => started.push('store'));
    queue.take('cdn.shopify.com', () => started.push('cdn'));
    expect(started).toEqual(['cdn']);
    advance(3_000);
    expect(started).toEqual(['cdn']);
    waitUntil = 0;
    advance(1_000);
    expect(started).toEqual(['cdn', 'store']);
  });
});
