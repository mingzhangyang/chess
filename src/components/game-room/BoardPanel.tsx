import React, { useMemo } from 'react';
import type { ChessboardOptions } from 'react-chessboard';
import { useBoardFeedback } from '../../hooks/useBoardFeedback';
import { BoardStage, type BoardPlayers } from '../BoardStage';
import { AccessibleChessboard } from '../AccessibleChessboard';

import { DARK_SQUARE_STYLE, LIGHT_SQUARE_STYLE } from '../../utils/boardStyles';

interface BoardPanelProps {
  players: BoardPlayers;
  canDrag: boolean;
  fen: string;
  playerColor: 'w' | 'b' | null;
  currentSquareStyles: Record<string, React.CSSProperties>;
  onDrop: ({ sourceSquare, targetSquare }: { sourceSquare: string; targetSquare: string | null }) => boolean;
  onSquareClick: ({ square }: { square: string }) => void;
}

export const BoardPanel = React.memo(function BoardPanel({
  fen,
  players,
  canDrag,
  playerColor,
  currentSquareStyles,
  onDrop,
  onSquareClick,
}: BoardPanelProps) {
  const isBlackOrientation = playerColor === 'b';
  const feedback = useBoardFeedback(
    canDrag ? playerColor : null,
    onSquareClick,
  );
  const boardOptions = useMemo((): ChessboardOptions => ({
    ...feedback,
    position: fen,
    allowDragging: canDrag,
    onPieceDrop: players.reviewLabel ? undefined : onDrop,
    onSquareClick: players.reviewLabel ? undefined : onSquareClick,
    boardOrientation: isBlackOrientation ? 'black' : 'white',
    darkSquareStyle: DARK_SQUARE_STYLE,
    lightSquareStyle: LIGHT_SQUARE_STYLE,
    squareStyles: currentSquareStyles,
  }), [feedback, canDrag, players.reviewLabel, currentSquareStyles, fen, isBlackOrientation, onDrop, onSquareClick]);

  return (
    <div className="landscape-scroll-board enter-fade enter-delay-1 flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden px-1.5 pb-[calc(4.5rem+env(safe-area-inset-bottom))] pt-1 sm:px-6 sm:pt-6 md:pb-6">
      <BoardStage fen={fen} bottom={isBlackOrientation ? 'b' : 'w'} {...players}>
        <AccessibleChessboard options={boardOptions} />
      </BoardStage>
    </div>
  );
});
