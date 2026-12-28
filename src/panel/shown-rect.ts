// How high a long list is, for TanStack Virtual (D3): a list hidden with its tab (docs/DESIGN.md §12.5)
// has no height, and would drop its rows and be empty for a moment when the tab is opened again.
import { observeElementRect } from '@tanstack/react-virtual';

/** The library's own measure, without the size a hidden list has: it keeps the rows it had. */
export const observeShownRect: typeof observeElementRect = (list, done) =>
  observeElementRect(list, (rect) => {
    if (rect.height > 0) done(rect);
  });
