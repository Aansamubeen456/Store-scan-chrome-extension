// A description formatted (SRS F7 "Formatted"; docs/DESIGN.md §11.3): cleaned HTML in a frame with
// no sandbox permissions. Images on the store's own address are read by the panel — without
// cookies, through the store's limiter, while the click's access lasts — and shown inline.
import { use, useEffect, useMemo, useRef, useState } from 'react';
import { dataUrlOf, fetchStoreImage } from '../../app/images';
import { DESCRIPTION_IMAGE_MAX_BYTES } from '../../shared/limits';
import { STRINGS } from '../../shared/strings';
import { useAppearance } from '../appearance';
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
  const appearance = useAppearance();
  const shown = useMemo(
    () =>
      describedDocument(clean, images, LABELS, appearance === 'system' ? 'light dark' : appearance),
    [clean, images, appearance],
  );
  useEffect(() => {
    if (frame.current !== null) showInFrame(frame.current, shown);
  }, [shown]);

  // The frame is a Tab stop, to scroll it, but no CSS state of its own says it has focus (SRS B8):
  // focus going into it takes the panel's own window's focus away. A new document in the frame gives
  // the window its focus back, so moving on from there shows only as focus on another control.
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const note = (): void => {
      setFocused(frame.current !== null && document.activeElement === frame.current);
    };
    const events = ['blur', 'focus', 'focusin'] as const;
    for (const event of events) window.addEventListener(event, note);
    return () => {
      for (const event of events) window.removeEventListener(event, note);
    };
  }, []);

  // The first document can arrive after the focus did, and drops it to nowhere without any event.
  const keepFocus = (): void => {
    if (focused && document.activeElement === document.body) frame.current?.focus();
  };

  return (
    <>
      <p className="panel__muted">{D.formattedNote(clean.blocked)}</p>
      <iframe
        ref={frame}
        className={focused ? 'browse__frame browse__frame--focused' : 'browse__frame'}
        sandbox=""
        referrerPolicy="no-referrer"
        title={D.formattedFrame}
        onLoad={keepFocus}
      />
    </>
  );
}
