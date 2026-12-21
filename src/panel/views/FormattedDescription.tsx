// A description formatted (SRS F7 "Formatted"; docs/DESIGN.md §11.3): cleaned HTML in a frame with
// no sandbox permissions. Images on the store's own address are read by the panel — without
// cookies, through the store's limiter, while the click's access lasts — and shown inline.
import { use, useEffect, useMemo, useRef, useState } from 'react';
import { dataUrlOf, fetchStoreImage } from '../../app/images';
import { DESCRIPTION_IMAGE_MAX_BYTES } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { CatalogContext } from '../catalog';
import { cleanDescription, describedDocument, showInFrame } from '../dom/sanitize';

const D = STRINGS.browse.detail;

const LABELS = {
  externalBlocked: D.externalBlocked,
  storeImageUnavailable: D.storeImageUnavailable,
  storeImageReading: D.storeImageReading,
};

/** Made afresh for each description (the caller keys it), so its first state is its own. */
export function FormattedDescription({ html, origin }: { html: string; origin: string }) {
  const access = use(CatalogContext)?.access ?? null;
  const clean = useMemo(() => cleanDescription(html, origin), [html, origin]);
  const canFetch = (): boolean => access !== null && !access.hasEnded(origin);
  const [images, setImages] = useState<(string | null | undefined)[]>(() =>
    clean.storeImages.map(() => (canFetch() ? undefined : null)),
  );

  useEffect(() => {
    if (clean.storeImages.length === 0 || access === null || access.hasEnded(origin)) return;
    const controller = new AbortController();
    void Promise.all(
      clean.storeImages.map((url) =>
        fetchStoreImage(url, {
          signal: controller.signal,
          accessEnded: () => access.hasEnded(origin),
          maxBytes: DESCRIPTION_IMAGE_MAX_BYTES,
        }).then((image) => (image === null ? null : dataUrlOf(image))),
      ),
    ).then((found) => {
      if (!controller.signal.aborted) setImages(found);
    });
    return () => controller.abort();
  }, [clean, access, origin]);

  const frame = useRef<HTMLIFrameElement>(null);
  const shown = useMemo(() => describedDocument(clean, images, LABELS), [clean, images]);
  useEffect(() => {
    if (frame.current !== null) showInFrame(frame.current, shown);
  }, [shown]);

  return (
    <>
      <p className="panel__muted">{D.formattedNote(clean.blocked)}</p>
      <iframe
        ref={frame}
        className="browse__frame"
        sandbox=""
        referrerPolicy="no-referrer"
        title={D.formattedFrame}
      />
    </>
  );
}
