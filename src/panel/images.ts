// The panel's image loads (SRS F7 thumbnails and gallery; docs/DESIGN.md §9.8). One queue per
// panel page hands out turns (`core/images/queue.ts`), sized by each host's limiter. How an image
// is loaded depends on its host (`imageWay`):
// - Shopify's image CDN: an `<img crossorigin>` at a small size, then as the store wrote it;
// - the store's own address: read by the panel itself — no cookies, through the store's limiter,
//   while the click's access lasts — at a small size, then as written, and shown from the bytes;
// - failing those, or on any other host: a placeholder.
// Every `<img>` loads without cookies or a referrer (P9; a lint rule refuses one that doesn't).
import { useEffect, useRef, useState } from 'react';
import { fetchStoreImage } from '../app/images';
import { imageLimiter } from '../app/net';
import { ImageQueue, type HostAllowance } from '../core/images/queue';
import type { HostLimiter } from '../core/net/limiter';
import {
  imageWay,
  originalImageUrl,
  SHOPIFY_IMAGE_CDN,
  sizedImageUrl,
} from '../core/shopify/images';

const limiters = new Map<string, HostLimiter>();

/** Until a host's limiter is read, one load at a time. */
function allowance(host: string): HostAllowance {
  const limiter = limiters.get(host);
  if (limiter === undefined) {
    void imageLimiter(host).then((made) => limiters.set(host, made));
    return { target: 1, waitUntil: 0 };
  }
  return { target: limiter.target, waitUntil: limiter.waitUntil };
}

export const imageQueue = new ImageQueue({
  now: Date.now,
  later: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
  allowance,
});

/** A load from Shopify's CDN went well: its limiter may grow (§5.4). The store's grows itself. */
function loaded(host: string): void {
  if (host === SHOPIFY_IMAGE_CDN) limiters.get(host)?.succeeded();
}

export type RemoteStage =
  | { kind: 'waiting' }
  | { kind: 'url'; url: string; step: 'sized' | 'original' | 'read' }
  | { kind: 'failed' };

export interface RemoteImageState {
  stage: RemoteStage;
  onLoad(): void;
  onError(): void;
}

/** The click's store access (§12.3): whether it has ended for an origin. */
export interface StoreAccess {
  hasEnded(origin: string): boolean;
}

/**
 * The store's own picture, read by the panel: the first address that answers with an image, as a
 * `blob:` address the caller releases; null if none does or the access has ended.
 */
async function readItself(
  urls: readonly string[],
  origin: string,
  access: StoreAccess | null,
  signal: AbortSignal,
): Promise<string | null> {
  for (const url of urls) {
    if (access === null || access.hasEnded(origin) || signal.aborted) return null;
    const image = await fetchStoreImage(url, {
      signal,
      accessEnded: () => access.hasEnded(origin),
    });
    if (image !== null) {
      return URL.createObjectURL(new Blob([image.bytes.slice()], { type: image.contentType }));
    }
  }
  return null;
}

/**
 * One remote image's load, made afresh for each address (the caller keys it by `src`).
 * `origin`: the store's; `access`: the click's access, which the panel's own read needs (§12.3).
 */
export function useRemoteImage(
  src: string,
  origin: string,
  width: number,
  access: StoreAccess | null,
): RemoteImageState {
  const sized = sizedImageUrl(src, origin, width);
  const original = originalImageUrl(src, origin);
  const way = sized === null ? 'none' : imageWay(new URL(sized), origin);
  const [stage, setStage] = useState<RemoteStage>(() =>
    way === 'none' ? { kind: 'failed' } : { kind: 'waiting' },
  );
  const turn = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (sized === null || way === 'none') return;
    const stop = new AbortController();
    let made: string | null = null;
    const end = imageQueue.take(new URL(sized).host, () => {
      if (way === 'img') {
        setStage({ kind: 'url', url: sized, step: 'sized' });
        return;
      }
      const urls = original === null || original === sized ? [sized] : [sized, original];
      void readItself(urls, origin, access, stop.signal).then((url) => {
        end();
        if (stop.signal.aborted) {
          if (url !== null) URL.revokeObjectURL(url);
          return;
        }
        made = url;
        setStage(url === null ? { kind: 'failed' } : { kind: 'url', url, step: 'read' });
      });
    });
    turn.current = end;
    return () => {
      end();
      stop.abort();
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [sized, original, way, origin, access]);

  return {
    stage,
    onLoad: () => {
      if (stage.kind === 'url' && stage.step !== 'read') loaded(new URL(stage.url).host);
      turn.current();
    },
    onError: () => {
      if (stage.kind !== 'url') return;
      if (stage.step === 'sized' && original !== null && original !== stage.url) {
        setStage({ kind: 'url', url: original, step: 'original' });
        return;
      }
      turn.current();
      setStage({ kind: 'failed' });
    },
  };
}
