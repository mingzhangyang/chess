import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * Replaces a board that missed the end of a drag.
 *
 * When the pointer is released before React has rendered the start of a drag
 * (a tap that slips a little), dnd-kit reports neither an end nor a
 * cancellation. react-chessboard then keeps its dragged piece and ignores every
 * further tap. It has no way to clear that piece from outside, so use `boardKey`
 * as the board's React key to start over with a fresh one.
 */
export function useDragRecovery() {
  const [boardKey, setBoardKey] = useState(0);
  const dragging = useRef(false);

  useEffect(() => {
    // The board's own listeners have run by the time the timeout fires.
    const release = () => window.setTimeout(() => {
      if (!dragging.current) return;
      dragging.current = false;
      setBoardKey(key => key + 1);
    }, 0);
    document.addEventListener('pointerup', release);
    document.addEventListener('pointercancel', release);
    return () => {
      document.removeEventListener('pointerup', release);
      document.removeEventListener('pointercancel', release);
    };
  }, []);

  return useMemo(() => ({
    boardKey,
    dragStarted: () => { dragging.current = true; },
    dragEnded: () => { dragging.current = false; },
  }), [boardKey]);
}
