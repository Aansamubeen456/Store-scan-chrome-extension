// A small picture of an image found on a page (SRS F10 "Previews in the panel"; docs/DESIGN.md §9.8):
// only of one the page itself has loaded or holds, only while its row is on screen, and never with
// the user's cookies. A drawing is cleaned first and shown as an image, so its code never runs.
import { useEffect, useState } from 'react';
import type { FoundImage } from '../../core/images/found';
import { readDataUrl } from '../../core/images/inline';
import { MIME_TYPES } from '../../core/images/type';
import { THUMBNAIL_WIDTH } from '../../core/shopify/images';
import { STRINGS } from '../../shared/strings';
import { cleanSvg } from '../dom/svg';
import { RemoteImage } from './RemoteImage';

/** An image the page holds itself, as a file the panel can show; null for one it can't. */
function heldFile({ svg, loaded = '' }: FoundImage): Blob | null {
  const data = svg === undefined ? readDataUrl(loaded) : null;
  if (svg === undefined && data === null) return null;
  const isDrawing = data === null || data.contentType.toLowerCase().startsWith(MIME_TYPES.svg);
  if (!isDrawing) return new Blob([data.bytes], { type: data.contentType });
  const text = svg ?? new TextDecoder().decode(data?.bytes);
  const cleaned = cleanSvg(text);
  return cleaned.kind === 'clean' ? new Blob([cleaned.text], { type: MIME_TYPES.svg }) : null;
}

const NoPreview = () => (
  <span
    className="browse__thumb remote-image--placeholder"
    role="img"
    aria-label={STRINGS.pageImages.noPreview}
    title={STRINGS.pageImages.noPreview}
    data-image="unavailable"
  >
    {STRINGS.pageImages.noPreviewShort}
  </span>
);

function HeldPreview({ image }: { image: FoundImage }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made: string | null = null;
    // Not while the rows are being drawn: cleaning a large drawing takes a moment.
    const timer = setTimeout(() => {
      const file = heldFile(image);
      if (file === null) return setFailed(true);
      made = URL.createObjectURL(file);
      setUrl(made);
    });
    return () => {
      clearTimeout(timer);
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [image]);
  if (failed) return <NoPreview />;
  if (url === null) {
    return <span className="browse__thumb remote-image--placeholder" aria-hidden="true" />;
  }
  return (
    <img
      className="browse__thumb"
      src={url}
      alt=""
      crossOrigin="anonymous"
      referrerPolicy="no-referrer"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

export function FoundPreview({ image, origin }: { image: FoundImage; origin: string }) {
  const { svg, loaded } = image;
  if (svg !== undefined || loaded?.startsWith('data:') === true) {
    return <HeldPreview image={image} />;
  }
  if (loaded === undefined || !loaded.startsWith('http')) return <NoPreview />;
  return (
    <RemoteImage
      src={loaded}
      origin={origin}
      width={THUMBNAIL_WIDTH}
      alt=""
      className="browse__thumb"
      ofPage
      whenFailed={<NoPreview />}
    />
  );
}
