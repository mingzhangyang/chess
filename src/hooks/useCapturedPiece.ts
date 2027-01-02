import { useCallback, useState } from 'react';
import { findCapture, type Capture } from '../utils/capture';

interface Drop {
  from: string;
  to: string;
}

export interface CapturedPiece extends Capture {
  /** Differs for each capture, also for two in a row on one square. */
  id: string;
  /** The piece that took it was dropped there instead of sliding. */
  dropped: boolean;
}

/** The piece that the latest move took, until it has left the board. */
export function useCapturedPiece(fen: string, enabled: boolean) {
  const [shown, setShown] = useState(fen);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [captured, setCaptured] = useState<CapturedPiece | null>(null);

  // Set while rendering, so that it leaves from the very frame that shows the move.
  if (shown !== fen) {
    const capture = enabled ? findCapture(shown, fen) : null;
    setShown(fen);
    setDrop(null);
    setCaptured(capture && { ...capture, id: fen, dropped: drop?.from === capture.from && drop.to === capture.to });
  }

  const clear = useCallback(() => setCaptured(null), []);
  return { captured, clear, setDrop };
}
