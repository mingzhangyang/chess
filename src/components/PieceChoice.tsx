import type { Color, PieceSymbol } from 'chess.js';
import { useBoardAppearance } from '../hooks/useBoardAppearance';
import { BoardPiece } from './BoardPiece';
import { PiecePicture } from './SculptedPieces';

/** A piece to choose for the board, which looks as it will there. */
export function PieceChoice({ color, type }: { color: Color; type: PieceSymbol }) {
  const { view, material } = useBoardAppearance();
  return view === 'flat'
    ? <BoardPiece color={color} type={type} />
    : <PiecePicture material={material} piece={color + type.toUpperCase()} />;
}
