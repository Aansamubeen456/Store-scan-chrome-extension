// The panel's image loads (SRS F7 thumbnails and gallery; docs/DESIGN.md §9.8). One queue per
// panel page hands out turns (`core/images/queue.ts`), sized by each host's limiter. How an image
// is loaded depends on its host (`imageWay`):
// - Shopify's image CDN: an `<img crossorigin>` at a small size, then as the store wrote it;
// - the store's own address: read by the panel itself — no cookies, through the store's limiter,
//   while the click's access lasts — at a small size, then as written, and shown from the bytes;
// - images of a page (F10) on any other site: read by the panel where it has lasting access, because
//   an `<img>` would send that site's cookies then (V280); otherwise an `<img crossorigin>`, which
//   works where the site allows it;
// - failing those: a placeholder.
// Every `<img>` loads without cookies or a referrer (P9; a lint rule refuses one that doesn't).
import { useEffect, useRef, useState } from 'react';
import { fetchStoreImage } from '../app/images';
import { asOtherSite, limiterOf } from '../app/net';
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
    void limiterOf(host).then((made) => limiters.set(host, made));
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

/** The other sites there is lasting access to; given only for a page's images. */
export interface OtherSites {
  list(): readonly string[];
}

/**
 * A picture read by the panel, from the store's own address or a site we have access to: the first
 * address that answers with an image, as a `blob:` address the caller releases; null if none does or
 * the access has ended.
 */
async function readItself(
  urls: readonly string[],
  access: StoreAccess | null,
  signal: AbortSignal,
): Promise<string | null> {
  for (const url of urls) {
    const { origin } = new URL(url);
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
 * `origin`: the store's or the page's; `access`: the click's access, which the panel's own read
 * needs (§12.3).
 */
export function useRemoteImage(
  src: string,
  origin: string,
  width: number,
  access: StoreAccess | null,
  others: OtherSites | null = null,
): RemoteImageState {
  const sized = sizedImageUrl(src, origin, width);
  const original = originalImageUrl(src, origin);
  const known = sized === null ? 'none' : imageWay(new URL(sized), origin);
  // Decided once: access given meanwhile is for the next time it is shown.
  const [elsewhere] = useState(() =>
    sized === null || others === null
      ? 'none'
      : others.list().includes(new URL(sized).origin)
        ? 'read'
        : 'img',
  );
  const way = known === 'none' ? elsewhere : known;
  const [stage, setStage] = useState<RemoteStage>(() =>
    way === 'none' ? { kind: 'failed' } : { kind: 'waiting' },
  );
  const turn = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (sized === null || way === 'none') return;
    if (known === 'none') asOtherSite(new URL(sized).host);
    const stop = new AbortController();
    let made: string | null = null;
    const end = imageQueue.take(new URL(sized).host, () => {
      if (way === 'img') {
        setStage({ kind: 'url', url: sized, step: 'sized' });
        return;
      }
      const urls = original === null || original === sized ? [sized] : [sized, original];
      void readItself(urls, access, stop.signal).then((url) => {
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
  }, [sized, original, known, way, access]);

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
