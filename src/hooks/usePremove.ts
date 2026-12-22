import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Chess, Color, Square } from 'chess.js';
import type { SquareStyles } from '../utils/moveHighlights';
import { isPremoveTarget, resolvePremove, type Premove } from '../utils/premove';

interface Drop {
  sourceSquare: string;
  targetSquare: string | null;
}

interface Options {
  game: Chess;
  color: Color | null;
  blocked: boolean;
  /** AI callback and the finished-thinking signal may arrive in separate renders. */
  thinking?: boolean;
  previousFen?: string;
  epoch?: number;
  styles: SquareStyles;
  onDrop: (drop: Drop) => boolean;
  onSquareClick: (click: { square: string }) => void;
}

export function usePremove({
  game, color, previousFen, epoch = 0, blocked, thinking = false, styles, onDrop, onSquareClick,
}: Options) {
  const [queued, setQueued] = useState<Premove | null>(null);
  const cancel = useCallback(() => setQueued(null), []);
  const canDrag = !blocked && color !== null;
  const waiting = canDrag && game.turn() !== color;

  useEffect(() => {
    if (!queued) return;
    const result = blocked ? 'clear' : resolvePremove(queued, game, color, previousFen, epoch);
    if (result === 'play' && thinking) return;
    if (result === 'wait') {
      const escape = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          cancel();
        }
      };
      document.addEventListener('keydown', escape, true);
      return () => document.removeEventListener('keydown', escape, true);
    }
    cancel();
    if (result === 'play') {
      // Use the live drop handler for promotion, sound, persistence and online acknowledgement.
      onDrop({ sourceSquare: queued.from, targetSquare: queued.to });
    }
  }, [blocked, cancel, color, epoch, game, onDrop, previousFen, queued, thinking]);

  const select = useCallback(({ square }: { square: string }) => {
    if (!canDrag) return;
    if (!waiting) return onSquareClick({ square });
    const cell = square as Square;
    if (queued?.to || queued?.from === cell) return cancel();
    if (game.get(cell)?.color === color) {
      setQueued({ from: cell, to: null, color, fen: game.fen(), epoch });
    } else if (queued && isPremoveTarget(game, queued.from, cell)) {
      setQueued({ ...queued, to: cell });
    } else {
      cancel();
    }
  }, [canDrag, waiting, onSquareClick, game, color, epoch, queued, cancel]);

  const drop = useCallback((event: Drop) => {
    if (!canDrag) return false;
    if (!waiting) return onDrop(event);
    const from = event.sourceSquare as Square;
    const to = event.targetSquare as Square | null;
    if (to && game.get(from)?.color === color && isPremoveTarget(game, from, to)) {
      setQueued({ from, to, color, fen: game.fen(), epoch });
    } else {
      cancel();
    }
    // A premove is only an intention. The live board stays put.
    return false;
  }, [canDrag, waiting, onDrop, game, color, epoch, cancel]);

  const highlighted = useMemo(() => {
    if (!queued || !waiting) return styles;
    const next = { ...styles };
    for (const square of [queued.from, queued.to]) {
      if (square) next[square] = { ...styles[square], boxShadow: 'inset 0 0 0 3px #c02660, inset 0 0 0 5px #fff9, inset 0 0 0 80px #ff408144' };
    }
    return next;
  }, [queued, waiting, styles]);

  const indicator = useMemo(() => queued && waiting ? { ...queued, cancel } : null, [queued, waiting, cancel]);
  return { onSquareClick: select, onDrop: drop, styles: highlighted, indicator, canDrag, cancel };
}
