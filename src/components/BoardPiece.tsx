import React from 'react';
import type { Color, PieceSymbol } from 'chess.js';
import { defaultPieces } from 'react-chessboard';
import { useBoardAppearance } from '../hooks/useBoardAppearance';
import { modernPieces } from './ModernPieces';

export function BoardPiece({ color, type }: { color: Color; type: PieceSymbol }) {
  const { pieces } = useBoardAppearance();
  const Piece = (pieces === 'modern' ? modernPieces : defaultPieces)[color + type.toUpperCase()];
  return <Piece />;
}
