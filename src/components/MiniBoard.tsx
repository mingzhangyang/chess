import React from 'react';
import type { Color } from 'chess.js';
import { piecesFromFen, squarePosition } from '../utils/boardPieces';
import { modernPieces } from './ModernPieces';

const SQUARE = 48;
// The 32 dark squares as one path.
const DARK_SQUARES = Array.from({ length: 64 }, (_, index) => [index % 8, Math.floor(index / 8)])
  .filter(([column, row]) => (column + row) % 2)
  .map(([column, row]) => `M${column * SQUARE} ${row * SQUARE}h${SQUARE}v${SQUARE}h-${SQUARE}z`)
  .join('');

/** A small picture of a position. Decorative: the text beside it names the position. */
export const MiniBoard = React.memo(function MiniBoard({ fen, bottom, className }: { fen: string; bottom: Color; className?: string }) {
  return (
    <svg viewBox={`0 0 ${SQUARE * 8} ${SQUARE * 8}`} aria-hidden="true" data-mini-board="" className={`mini-board ${className ?? ''}`}>
      <rect width="100%" height="100%" fill="var(--board-square-light)" />
      <path d={DARK_SQUARES} fill="var(--board-square-dark)" />
      {piecesFromFen(fen).map(({ square, color, type }) => {
        const { column, row } = squarePosition(square, bottom);
        const name = color + type.toUpperCase();
        const Piece = modernPieces[name];
        return (
          <svg key={square} data-piece={name} x={column * SQUARE} y={row * SQUARE} width={SQUARE} height={SQUARE}>
            <Piece />
          </svg>
        );
      })}
    </svg>
  );
});
