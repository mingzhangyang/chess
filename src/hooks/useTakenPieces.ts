import { useCallback, useState } from 'react';
import { NOTHING_TAKEN, takeWithMove, type Drop, type TakenPiece } from '../utils/capture';
import { prefersReducedMotion } from '../utils/reducedMotion';

/** The pieces that the moves on a board take, until each has left the board. */
export function useTakenPieces(fen: string) {
  const [shown, setShown] = useState(fen);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [taken, setTaken] = useState(NOTHING_TAKEN);

  // Set while rendering, so that it leaves from the very frame that shows the move.
  if (shown !== fen) {
    setShown(fen);
    setDrop(null);
    setTaken(prefersReducedMotion() ? NOTHING_TAKEN : takeWithMove(taken, shown, fen, drop));
  }

  const arrived = useCallback(({ id, by }: TakenPiece) => setTaken(current => (
    current.leaving[by]?.id === id ? { ...current, leaving: { ...current.leaving, [by]: undefined } } : current
  )), []);
  return { ...taken, arrived, setDrop };
}
