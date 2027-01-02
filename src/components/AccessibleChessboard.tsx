import { BoardViewContext } from './BoardTools';
import { useBoardMarks } from '../hooks/useBoardMarks';
import { useCapturedPiece, type CapturedPiece } from '../hooks/useCapturedPiece';
import { useDragRecovery } from '../hooks/useDragRecovery';
import { adjacentSquare } from '../utils/boardNavigation';
import React, { useCallback, useMemo } from 'react';
import { Chessboard, defaultPieces } from 'react-chessboard';
import type { ChessboardOptions, PieceRenderObject, SquareHandlerArgs } from 'react-chessboard';
import type { Color } from 'chess.js';
import { useI18n } from '../i18n/I18nContext';
import { useBoardAppearance, useBoardTilt } from '../hooks/useBoardAppearance';
import { squarePosition } from '../utils/boardPieces';
import { RIM_IN_SQUARES } from '../utils/boardTilt';
import { modernPieces } from './ModernPieces';
import { sculptedPieces } from './SculptedPieces';

const notation = { fontSize: 'clamp(9px, 1.6cqw, 15px)', fontWeight: 700, lineHeight: 1, pointerEvents: 'none' } as const;

// On the rim, where no piece stands in front of it.
const onRim = { ...notation, position: 'absolute', display: 'grid', placeItems: 'center', fontSize: 'max(10px, 1.9cqw)' } as const;
const tiltedNotation: ChessboardOptions = {
  alphaNotationStyle: { ...onRim, top: '100%', bottom: 'auto', left: 0, right: 0, height: RIM_IN_SQUARES },
  numericNotationStyle: { ...onRim, top: 0, bottom: 0, left: 'auto', right: '100%', width: RIM_IN_SQUARES },
};

interface AccessibleChessboardProps {
  options: ChessboardOptions;
}

const PIECE_NAMES = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
} as const;

/** A taken piece, pushed off in the direction that the other one came from. */
function LeavingPiece({ taken, bottom, pieces, onLeft }: {
  taken: CapturedPiece; bottom: Color; pieces: PieceRenderObject; onLeft: () => void;
}) {
  const [start, end] = [taken.from, taken.square].map(square => squarePosition(square, bottom));
  const [x, y] = [end.column - start.column, end.row - start.row];
  const distance = Math.hypot(x, y);
  return (
    <span aria-hidden="true" className="captured-piece" data-captured={taken.piece} data-dropped={taken.dropped || undefined}
      style={{ '--push-x': x / distance, '--push-y': y / distance } as React.CSSProperties} onAnimationEnd={onLeft}>
      <span>{React.createElement(pieces[taken.piece])}</span>
    </span>
  );
}

export const AccessibleChessboard = React.memo(function AccessibleChessboard({ options }: AccessibleChessboardProps) {
  const { t } = useI18n();
  const { palette, pieces, view: boardView, material } = useBoardAppearance();
  const tilt = useBoardTilt();

  const view = React.useContext(BoardViewContext);
  const bottom = view?.bottom ?? (options.boardOrientation === 'black' ? 'b' : 'w');
  const orientation = bottom === 'w' ? 'white' : 'black';
  const drawing = !!view?.drawing;
  const locked = drawing || !!view?.reviewing;
  const exitReview = !drawing && view?.reviewing ? view.exitReview : undefined;
  const { boardKey, dragStarted, dragEnded } = useDragRecovery();
  const { arrows, circles, handlers, selectMark } = useBoardMarks(bottom, drawing, options.position, view?.cleared ?? 0);

  const pieceSet = tilt ? sculptedPieces[material] : pieces === 'modern' ? modernPieces : options.pieces ?? defaultPieces;
  const fen = typeof options.position === 'string' ? options.position : '';
  const { captured, clear, setDrop } = useCapturedPiece(fen, !!options.showAnimations);

  const [activeSquare, setActiveSquare] = React.useState(orientation === 'black' ? 'e7' : 'e2');
  const region = React.useRef<HTMLDivElement>(null);

  // react-chessboard mounts a focusable drag handle inside each occupied
  // square, including after moves. The square already handles keyboard input.
  React.useLayoutEffect(() => {
    const board = region.current;
    if (!board) return;
    const hideDragHandles = () => {
      board.querySelectorAll<HTMLElement>('[data-board-cell] [tabindex="0"]').forEach(handle => {
        handle.removeAttribute('tabindex');
        handle.setAttribute('aria-hidden', 'true');
      });
    };
    hideDragHandles();
    const observer = new MutationObserver(hideDragHandles);
    observer.observe(board, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  const squareRenderer = useCallback(({ piece, square, children }: SquareHandlerArgs & { children?: React.ReactNode }) => {
    const pieceType = piece?.pieceType.slice(1).toLowerCase() as keyof typeof PIECE_NAMES | undefined;
    const pieceColor = piece?.pieceType.startsWith('w') ? t('common.white') : t('common.black');
    const pieceLabel = pieceType ? `${pieceColor} ${t(`game.pieces.${PIECE_NAMES[pieceType]}`)}` : '';
    const ariaLabel = pieceLabel
      ? t('game.boardSquareOccupied', { square, piece: pieceLabel })
      : t('game.boardSquare', { square });

    const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
      const target = adjacentSquare(square, event.key, orientation);
      if (target) {
        event.preventDefault();
        region.current?.querySelector<HTMLElement>(`[data-board-cell="${target}"]`)?.focus();
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') {
        return;
      }
      event.preventDefault();
      if (drawing) selectMark(square);
      else if (exitReview) exitReview();
      else if (!locked) options.onSquareClick?.({ piece, square });
    };

    const look = tilt?.squareTilt(square, bottom);
    const taken = captured?.square === square ? captured : undefined;
    return (
      <div
        role="button"
        data-board-cell={square}
        data-loses={taken?.piece[0]}
        tabIndex={square === activeSquare ? 0 : -1}
        onFocus={() => setActiveSquare(square)}
        aria-label={ariaLabel}
        aria-roledescription={t('game.boardSquareRole')}
        onKeyDown={handleKeyDown}
        className="relative flex h-full w-full items-center justify-center"
        style={{
          ...options.squareStyles?.[square],
          ...(look && { '--box-width': look.boxWidth, '--upright': look.upright }),
        } as React.CSSProperties}
      >
        {children}
        {taken && <LeavingPiece key={taken.id} taken={taken} bottom={bottom} pieces={pieceSet} onLeft={clear} />}
        {circles.has(square) && <span aria-hidden="true" className="board-circle" />}
      </div>
    );
  }, [activeSquare, orientation, bottom, tilt, drawing, locked, exitReview, selectMark, circles, captured, clear, pieceSet, options.onSquareClick, options.squareStyles, t]);

  const accessibleOptions = useMemo((): ChessboardOptions => ({
    ...options,
    boardOrientation: orientation,
    allowDrawingArrows: false,
    arrows,
    allowDragging: locked ? false : options.allowDragging,
    onSquareClick: locked ? undefined : options.onSquareClick,
    onPieceClick: locked ? undefined : options.onPieceClick,
    onPieceDrag: args => {
      dragStarted();
      options.onPieceDrag?.(args);
    },
    onPieceDrop: args => {
      dragEnded();
      const played = !locked && !!options.onPieceDrop?.(args);
      if (played && args.targetSquare) setDrop({ from: args.sourceSquare, to: args.targetSquare });
      return played;
    },
    // Offset only the preview. The highlighted square under the finger remains the drop target.
    allowDragOffBoard: true,
    dragActivationDistance: 5,
    draggingPieceStyle: {
      ...options.draggingPieceStyle,
      translate: '0 var(--drag-lift, 0px)',
      pointerEvents: 'none',
    } as React.CSSProperties,
    dropSquareStyle: { boxShadow: 'inset 0 0 0 3px var(--accent), inset 0 0 0 4px var(--accent-contrast)' },
    pieces: pieceSet,
    boardStyle: tilt ? tilt.style : options.boardStyle,
    darkSquareNotationStyle: { color: 'var(--board-coordinate-light)' },
    lightSquareNotationStyle: { color: 'var(--board-coordinate-dark)' },
    alphaNotationStyle: { ...notation, bottom: 2, right: 2 },
    numericNotationStyle: { ...notation, top: 2, left: 2 },
    ...(tilt && tiltedNotation),
    squareRenderer,
  }), [options, pieceSet, tilt, squareRenderer, orientation, locked, arrows, dragStarted, dragEnded, setDrop]);

  return (
    <div
      ref={region}
      {...handlers}
      onContextMenu={event => event.preventDefault()}
      onPointerDownCapture={event => {
        handlers.onPointerDownCapture(event);
        if (event.isPrimary) {
          event.currentTarget.style.setProperty('--drag-lift', event.pointerType === 'touch' ? 'max(-36px, -70%)' : '0px');
        }
      }}
      onPointerUp={event => {
        handlers.onPointerUp(event);
        // Also ends a drag that the review did not allow.
        if (event.isPrimary && event.button === 0) exitReview?.();
      }}
      data-board-theme={palette}
      data-board-view={boardView}
      role="region"
      aria-label={t('game.boardLabel')}
      aria-describedby="chessboard-instructions"
      className="relative h-full w-full [container-type:inline-size]"
    >
      <p id="chessboard-instructions" className="sr-only">
        {t('game.boardInstructions')}
      </p>
      <Chessboard key={boardKey} options={accessibleOptions} />
    </div>
  );
});
