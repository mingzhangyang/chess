import { RefObject, useEffect, useState } from 'react';

const DEFAULT_MAX_HEIGHT = 820;

/** The largest board that fits: its width and its height, which is `aspect` times the width. */
export function useMaxBoardSize(
  containerRef: RefObject<HTMLElement | null>,
  aspect: number,
  maxHeight: number = DEFAULT_MAX_HEIGHT,
): { width: number; height: number } {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const next = Math.floor(Math.min(rect.width, Math.min(rect.height, maxHeight) / aspect));
      setWidth((prev) => (prev === next ? prev : Math.max(0, next)));
    };

    updateSize();

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    resizeObserver?.observe(container);

    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', updateSize);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', updateSize);
    };
  }, [containerRef, aspect, maxHeight]);

  return { width, height: Math.round(width * aspect) };
}
