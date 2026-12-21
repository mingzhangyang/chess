import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { PieceHandlerArgs } from 'react-chessboard';
import { boardMotionOptions } from '../utils/moveHighlights';

const motion = typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-reduced-motion: reduce)');
const prefersReducedMotion = () => motion?.matches ?? false;

function subscribeToMotionChange(update: () => void) {
  motion?.addEventListener('change', update);
  return () => motion?.removeEventListener('change', update);
}

export function useBoardFeedback(
  draggableColor: 'w' | 'b' | null,
  onSquareClick: (params: { square: string }) => void,
) {
  const reduced = useSyncExternalStore(subscribeToMotionChange, prefersReducedMotion, () => true);
  // react-chessboard caches the drag-start handler until the position changes.
  // Keep the latest room guards even when a player reconnects or switches sides.
  const select = useRef(onSquareClick);
  useLayoutEffect(() => { select.current = onSquareClick; }, [onSquareClick]);

  return useMemo(() => ({
    ...boardMotionOptions(reduced),
    canDragPiece: ({ piece }: PieceHandlerArgs) => piece.pieceType[0] === draggableColor,
    onPieceDrag: ({ square }: PieceHandlerArgs) => {
      if (square) select.current({ square });
    },
  }), [draggableColor, reduced]);
}
