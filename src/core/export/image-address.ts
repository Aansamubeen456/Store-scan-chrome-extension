// A store image's address as a file gives it (docs/DESIGN.md §8.3).

/** `//cdn…` needs a scheme to be fetched, and a bare path its store; anything else is as given. */
export function imageAddress(src: string, origin: string): string {
  if (src.startsWith('//')) return `https:${src}`;
  return src.startsWith('/') ? `${origin}${src}` : src;
}
