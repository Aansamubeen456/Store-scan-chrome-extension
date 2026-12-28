// A long list of products of which only the rows on screen are drawn (TanStack Virtual, D3; SRS B8):
// the product list, and what changed between two loads. A row's button carries `data-product`, so the
// one that opened a product takes the focus back when its details close.
import { useVirtualizer } from '@tanstack/react-virtual';
import { useEffect, useRef, type ReactNode } from 'react';
import { observeShownRect } from '../shown-rect';

/** One row's height in pixels: rows are one size, so scrolling never jumps. */
const ROW_HEIGHT = 60;

export function RowList<Item extends { id: string }>({
  items,
  focusOn,
  startAt,
  onScroll,
  children,
}: {
  items: readonly Item[];
  /** The product just closed, or null. */
  focusOn: string | null;
  /** Where the list was left, in pixels. */
  startAt: number;
  onScroll(top: number): void;
  children(item: Item): ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOn === null) return;
    const frame = requestAnimationFrame(() => {
      const buttons = scroller.current?.querySelectorAll<HTMLButtonElement>('[data-product]') ?? [];
      for (const button of buttons) if (button.dataset.product === focusOn) button.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusOn]);
  // The build has no React Compiler, which is what this warning is about (§2, D3).
  // eslint-disable-next-line react-hooks/incompatible-library
  const rows = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    observeElementRect: observeShownRect,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialOffset: startAt,
  });
  return (
    <div
      ref={scroller}
      className="browse__scroll"
      onScroll={(event) => onScroll(event.currentTarget.scrollTop)}
    >
      <ul className="browse__rows" style={{ height: rows.getTotalSize() }}>
        {rows.getVirtualItems().map((row) => {
          const item = items[row.index];
          if (item === undefined) return null;
          return (
            <li
              key={item.id}
              className="browse__row"
              style={{ height: ROW_HEIGHT, transform: `translateY(${row.start}px)` }}
            >
              {children(item)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
