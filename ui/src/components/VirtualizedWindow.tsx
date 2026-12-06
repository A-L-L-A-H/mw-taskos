import { useCallback, useState, type ReactNode, type UIEvent } from "react";

interface VirtualizedWindowProps<T> {
  readonly items: readonly T[];
  readonly itemHeight: number;
  readonly maxHeight: number;
  readonly threshold?: number;
  readonly overscan?: number;
  readonly className?: string;
  readonly ariaLabel?: string;
  readonly getKey: (item: T) => string;
  readonly renderItem: (item: T, index: number) => ReactNode;
}

/**
 * Lightweight windowed list renderer for 311+ task workboards.
 * Keeps DOM node count bounded while preserving native scroll geometry.
 */
export function VirtualizedWindow<T>({
  items,
  itemHeight,
  maxHeight,
  threshold = 36,
  overscan = 5,
  className,
  ariaLabel,
  getKey,
  renderItem,
}: VirtualizedWindowProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(maxHeight);

  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const target = event.currentTarget;
    setScrollTop(target.scrollTop);
    if (target.clientHeight > 0) {
      setViewportHeight(target.clientHeight);
    }
  }, []);

  if (items.length <= threshold) {
    return (
      <div className={className} aria-label={ariaLabel}>
        {items.map((item, idx) => (
          <div key={getKey(item)}>{renderItem(item, idx)}</div>
        ))}
      </div>
    );
  }

  const effectiveViewport = viewportHeight > 0 ? viewportHeight : maxHeight;
  const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
  const visibleCount = Math.max(1, Math.ceil(effectiveViewport / itemHeight) + overscan * 2);
  const endIndex = Math.min(items.length, startIndex + visibleCount);
  const topPad = startIndex * itemHeight;
  const bottomPad = Math.max(0, (items.length - endIndex) * itemHeight);
  const slice = items.slice(startIndex, endIndex);

  return (
    <div
      className={className}
      aria-label={ariaLabel}
      data-virtualized="true"
      data-total-items={items.length}
      onScroll={handleScroll}
      style={{ maxHeight: `${maxHeight}px`, overflowY: "auto" }}
    >
      <div style={{ paddingTop: `${topPad}px`, paddingBottom: `${bottomPad}px` }}>
        {slice.map((item, offset) => (
          <div key={getKey(item)}>{renderItem(item, startIndex + offset)}</div>
        ))}
      </div>
    </div>
  );
}
