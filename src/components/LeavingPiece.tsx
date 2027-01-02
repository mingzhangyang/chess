import React, { useLayoutEffect, useRef } from 'react';
import type { Color, PieceSymbol } from 'chess.js';
import { useBoardAppearance, useBoardTilt } from '../hooks/useBoardAppearance';
import { squarePosition } from '../utils/boardPieces';
import type { TakenPiece } from '../utils/capture';
import { FLIGHT_MS, flightFrames } from '../utils/captureFlight';
import { BoardPiece } from './BoardPiece';
import { sculptedPieces } from './SculptedPieces';

const pictureOf = (element: Element | null) => element?.querySelector('image') ?? element?.querySelector('svg');

/**
 * A taken piece on its way from the board to the captures of the side that took it.
 * It is a copy above the board, which would clip the piece itself at its edge.
 */
export function LeavingPiece({ taken, bottom, onArrived }: {
  taken: TakenPiece; bottom: Color; onArrived: (taken: TakenPiece) => void;
}) {
  const { material } = useBoardAppearance();
  const tilt = useBoardTilt();
  const copy = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const element = copy.current!;
    const stage = element.parentElement!;
    const picture = pictureOf(element);
    const square = pictureOf(stage.querySelector(`[data-board-cell="${taken.square}"] [data-piece="${taken.piece}"]`));
    const tray = pictureOf(stage.querySelector(`[data-player="${taken.by}"] [data-captures="${taken.piece}"]`));
    if (!picture || !square || !tray) return onArrived(taken);
    const [start, end] = [taken.from, taken.square].map(name => squarePosition(name, bottom));
    const [x, y] = [end.column - start.column, end.row - start.row];
    const distance = Math.hypot(x, y);
    const { origin, path, size } = flightFrames({
      copy: element.getBoundingClientRect(),
      picture: picture.getBoundingClientRect(),
      square: square.getBoundingClientRect(),
      tray: tray.getBoundingClientRect(),
      push: { x: x / distance, y: y / distance },
    });
    element.style.transformOrigin = origin;
    const timing = { duration: FLIGHT_MS, delay: taken.hitAfter, fill: 'both' } as const;
    const flight = [path, size].map(frames => element.animate(frames, timing));
    flight[0].onfinish = () => onArrived(taken);
    return () => flight.forEach(animation => animation.cancel());
    // It leaves once, even if the board is turned meanwhile.
  }, [taken, onArrived]);

  const Sculpted = tilt && sculptedPieces[material][taken.piece];
  return (
    <span ref={copy} aria-hidden="true" className="leaving-piece" data-taken={taken.piece} data-from={taken.square}>
      {Sculpted ? <Sculpted /> : <BoardPiece color={taken.piece[0] as Color} type={taken.piece[1].toLowerCase() as PieceSymbol} />}
    </span>
  );
}
