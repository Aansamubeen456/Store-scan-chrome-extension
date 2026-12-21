// A store's image in the panel (SRS F7 thumbnails and gallery; docs/DESIGN.md §9.8): loaded in
// turn, without cookies or a referrer, with a placeholder when no way of loading it works.
import { use } from 'react';
import { STRINGS } from '../../shared/strings';
import { CatalogContext } from '../catalog';
import { useRemoteImage } from '../images';

export function RemoteImage({
  src,
  origin,
  width,
  alt,
  className,
}: {
  src: string;
  origin: string;
  /** The size asked of Shopify's CDN, in pixels. */
  width: number;
  /** Empty for a decorative picture, such as a thumbnail beside its product's title. */
  alt: string;
  className: string;
}) {
  const tools = use(CatalogContext);
  const { stage, onLoad, onError } = useRemoteImage(src, origin, width, tools?.access ?? null);
  if (stage.kind === 'url') {
    return (
      <img
        className={className}
        src={stage.url}
        alt={alt}
        crossOrigin="anonymous"
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onLoad={onLoad}
        onError={onError}
      />
    );
  }
  const failed = stage.kind === 'failed';
  // A decorative thumbnail's placeholder says nothing to a screen reader; a gallery picture's does.
  return alt === '' ? (
    <span
      className={`${className} remote-image--placeholder`}
      aria-hidden="true"
      data-image={failed ? 'unavailable' : 'waiting'}
    />
  ) : (
    <span
      className={`${className} remote-image--placeholder`}
      role="img"
      aria-label={failed ? `${alt} — ${STRINGS.browse.imageUnavailable}` : alt}
      data-image={failed ? 'unavailable' : 'waiting'}
    >
      {failed ? STRINGS.browse.imageUnavailable : ''}
    </span>
  );
}
