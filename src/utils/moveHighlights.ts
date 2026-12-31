import type React from 'react';
import type { Chess, Square } from 'chess.js';

export type SquareStyles = Record<string, React.CSSProperties>;

export interface LastMove {
  from: string;
  to: string;
}

interface BuildCurrentSquareStylesParams {
  optionSquares: SquareStyles;
  lastMove?: LastMove;
  checkedKingSquare?: string | null;
  invalidMoveSquare?: string | null;
}

// backgroundImage overlays let the underlying light/dark square colors show through.
// Do not use the background shorthand; it resets backgroundColor on the board.
const SELECTED_SQUARE_STYLE: React.CSSProperties = {
  backgroundImage: 'linear-gradient(var(--board-selected-bg), var(--board-selected-bg))',
};
const QUIET_MOVE_STYLE: React.CSSProperties = {
  backgroundImage: 'radial-gradient(circle closest-side, var(--board-legal-bg) 27%, rgba(255,255,255,.42) 29% 31%, transparent 33%)',
};
// Fill the four corners: a ring would run into the base of the piece.
const CAPTURE_STYLE: React.CSSProperties = {
  backgroundImage: 'radial-gradient(circle, transparent 78%, var(--board-capture-bg) 79.5%)',
};
const LAST_MOVE_STYLE: React.CSSProperties = {
  backgroundImage: 'linear-gradient(var(--board-last-move-bg), var(--board-last-move-bg))',
};
const CHECK_STYLE: React.CSSProperties = {
  backgroundImage: 'radial-gradient(circle closest-side, #e43242 15%, var(--board-check-bg) 78%, transparent 124%)',
};
const INVALID_STYLE: React.CSSProperties = {
  backgroundImage: 'linear-gradient(var(--board-invalid-bg), var(--board-invalid-bg))',
};

export function boardMotionOptions(reducedMotion: boolean) {
  return {
    animationDurationInMs: reducedMotion ? 0 : 175,
    showAnimations: !reducedMotion,
    draggingPieceGhostStyle: { opacity: 0.32 },
  };
}

export function findCheckedKingSquare(game: Chess): string | null {
  if (!game.isCheck()) return null;

  const checkedColor = game.turn();
  for (const rank of game.board()) {
    for (const piece of rank) {
      if (piece && piece.type === 'k' && piece.color === checkedColor) {
        return piece.square;
      }
    }
  }
  return null;
}

export function buildMoveOptionSquares(game: Chess, fromSquare: string | null): SquareStyles {
  if (!fromSquare) return {};

  const optionSquares: SquareStyles = {
    [fromSquare]: { ...SELECTED_SQUARE_STYLE },
  };

  const moves = game.moves({ square: fromSquare as Square, verbose: true });
  for (const move of moves) {
    // Keep ordinary captures and en passant visually consistent.
    const isCapture = move.flags.includes('c') || move.flags.includes('e');
    optionSquares[move.to] = { ...(isCapture ? CAPTURE_STYLE : QUIET_MOVE_STYLE) };
  }

  return optionSquares;
}

export function buildCurrentSquareStyles({
  optionSquares,
  lastMove,
  checkedKingSquare,
  invalidMoveSquare,
}: BuildCurrentSquareStylesParams): SquareStyles {
  const squareStyles: SquareStyles = {};
  // Keep previous move cues visible underneath dots, corners and check halos.
  const overlay = (square: string, style: React.CSSProperties) => {
    const underneath = squareStyles[square]?.backgroundImage;
    squareStyles[square] = underneath && style.backgroundImage
      ? { ...style, backgroundImage: `${style.backgroundImage}, ${underneath}` }
      : { ...style };
  };
  if (lastMove) {
    overlay(lastMove.from, LAST_MOVE_STYLE);
    overlay(lastMove.to, LAST_MOVE_STYLE);
  }
  for (const [square, style] of Object.entries(optionSquares)) overlay(square, style);
  if (checkedKingSquare) overlay(checkedKingSquare, CHECK_STYLE);
  if (invalidMoveSquare) overlay(invalidMoveSquare, INVALID_STYLE);
  return squareStyles;
}
