// Before a product load: about how much it will save, and whether the disk has room for it (SRS F13
// "Size shown before saving a catalog snapshot", B7).
import { useEffect, useState } from 'react';
import { isSpaceLow, type DiskSpace } from '../../core/history/kept';
import { averageProductSize } from '../../db/sizes';
import { diskSpace } from '../../platform/storage';
import { PRODUCTS_PAGE_SIZE, PRODUCTS_PAGES_MAX, SAVED_PRODUCT_BYTES } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import type { HistoryTools } from '../history';

/** `latestId`: the store's latest load, whose products say how large this store's are. */
export function SaveSize({
  tools,
  latestId,
  reported,
}: {
  tools: HistoryTools;
  latestId: string | null;
  reported: number | null;
}) {
  const [average, setAverage] = useState<number | null>(null);
  const [space, setSpace] = useState<DiskSpace | null>(null);
  useEffect(() => {
    let live = true;
    const size = latestId === null ? null : averageProductSize(tools.db, latestId);
    void Promise.all([size, diskSpace()]).then(
      ([bytes, disk]) => {
        if (!live) return;
        setAverage(bytes ?? SAVED_PRODUCT_BYTES);
        setSpace(disk);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [tools, latestId]);
  if (average === null) return null;
  const products = Math.min(reported ?? 0, PRODUCTS_PAGE_SIZE * PRODUCTS_PAGES_MAX);
  const bytes = products * average;
  const low = space !== null && isSpaceLow({ used: space.used + bytes, free: space.free - bytes });
  return (
    <>
      {products === 0 ? null : <p className="panel__muted">{STRINGS.history.willSave(bytes)}</p>}
      {low ? <p className="notice">{STRINGS.history.low(space.free)}</p> : null}
    </>
  );
}
