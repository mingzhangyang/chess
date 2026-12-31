import React from 'react';
import type { PieceRenderObject } from 'react-chessboard';
import { SPRITE } from '../utils/boardTilt';

// Drawn by scripts/renderPieces.ts, each with its shadow on the board.
export const sculptedPieces: PieceRenderObject = {};
for (const side of ['w', 'b']) {
  for (const type of ['P', 'N', 'B', 'R', 'Q', 'K']) {
    const image = new URL(`../assets/pieces/${side + type}.webp`, import.meta.url).href;
    // The view box is the square. The picture reaches out of it, and still does
    // when the piece is dragged in a box that is lower than wide.
    sculptedPieces[side + type] = function SculptedPiece() {
      return (
        <svg viewBox="0 0 1 1" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className="sculpted-piece">
          <image href={image} x={0.5 + SPRITE.left} y={0.5 - SPRITE.top}
            width={SPRITE.right - SPRITE.left} height={SPRITE.top - SPRITE.bottom} />
        </svg>
      );
    };
  }
}
