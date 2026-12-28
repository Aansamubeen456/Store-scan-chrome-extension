// How a "Save images" dialog is being used (SRS F9): open or not and which products, kept per load —
// or per product, in its details — for as long as the panel page is open, like an export's. Another
// part of the page can open one: the Shopify export offers the images of the products it exports.
// Nothing here is written to disk.
import { useSyncExternalStore } from 'react';
import type { ProductImagesKind } from '../core/images/job';

export interface ImagesView {
  open: boolean;
  /** Null until the user picks one: then the narrowest choice there is. */
  kind: ProductImagesKind | null;
  /** Opened from elsewhere on the page: the keyboard focus goes there, once. */
  focus: boolean;
}

const START: ImagesView = { open: false, kind: null, focus: false };
const views = new Map<string, ImagesView>();
const listeners = new Set<() => void>();

export function changeImagesView(key: string, change: Partial<ImagesView>): void {
  views.set(key, { ...(views.get(key) ?? START), ...change });
  for (const listener of listeners) listener();
}

function follow(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useImagesView = (key: string): ImagesView =>
  useSyncExternalStore(follow, () => views.get(key) ?? START);
