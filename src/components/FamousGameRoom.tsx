import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ChessboardOptions } from 'react-chessboard';
import { Chess, type Square } from 'chess.js';
import { ArrowRight, Lightbulb, LogOut, Play, RotateCcw, SkipBack } from 'lucide-react';
import type { FamousGame } from '../data/famousGames';
import { getFamousPosition } from '../data/famousPositions';
import { useBoardFeedback } from '../hooks/useBoardFeedback';
import { useGameReview } from '../hooks/useGameReview';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useMoveHighlights } from '../hooks/useMoveHighlights';
import { useI18n } from '../i18n/I18nContext';
import { capturesFromMoves } from '../utils/boardPlayers';
import { DARK_SQUARE_STYLE, LIGHT_SQUARE_STYLE } from '../utils/boardStyles';
import { saveFamousResult } from '../utils/famousProgress';
import { getFenMoveCounter } from '../utils/gameStartFen';
import {
  createGuessState,
  guessReducer,
  isGuessComplete,
  loadGuessGame,
  type GuessAction,
  type GuessState,
} from '../utils/guessGame';
import { vibrateOnMove } from '../utils/moveHaptics';
import { captureSoundDelay, getMoveSoundKind, playMoveSound } from '../utils/moveSound';
import { getBrowserStorage } from '../utils/singlePlayerSavedGame';
import { AccessibleChessboard } from './AccessibleChessboard';
import { BoardStage } from './BoardStage';
import { MobileQuickActionBar } from './MobileQuickActionBar';
import { MoveHistory, ReviewControls } from './MoveHistory';

const REPLY_DELAY_MS = 700;
const panelButton = 'flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45';
const finishButton = 'flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-2 py-1.5 font-semibold leading-tight transition-colors';
const finishIcon = 'hidden h-4 w-4 shrink-0 md:block';

interface FamousGameRoomProps {
  game: FamousGame;
  onLeave: () => void;
  onNext: () => void;
}

/** Guess the moves of a famous game from its key position, then watch the whole game. */
export default function FamousGameRoom({ game, onLeave, onNext }: FamousGameRoomProps) {
  const { t, language } = useI18n();
  const position = getFamousPosition(game.id)!;
  const guess = useMemo(() => loadGuessGame(game), [game]);
  const [state, dispatch] = useReducer(
    (current: GuessState, action: GuessAction) => guessReducer(guess, current, action),
    guess,
    createGuessState,
  );
  const [moveFrom, setMoveFrom] = useState<string | null>(null);
  const [showWholeGame, setShowWholeGame] = useState(false);

  const complete = isGuessComplete(guess, state);
  const expected = guess.moves[state.ply];
  const replying = !complete && expected.color !== guess.playerColor;
  const playerName = game.players[guess.playerColor];

  const moves = useMemo(
    () => guess.moves.slice(0, showWholeGame ? guess.moves.length : state.ply),
    [guess, showWholeGame, state.ply],
  );
  const positions = useMemo(
    () => [...moves.map((move) => move.before), moves.at(-1)?.after ?? position.fen],
    [moves, position],
  );
  const board = useMemo(() => new Chess(positions.at(-1)), [positions]);
  const review = useGameReview(positions);
  // On while guessing, and while the whole game plays on by itself.
  useScreenWakeLock(!complete || review.replaying);
  const { firstMoveNumber, startsWithBlack } = getFenMoveCounter(positions[0]);
  const history = useMemo(() => moves.map((move) => move.san), [moves]);
  const captures = useMemo(() => capturesFromMoves(moves), [moves]);

  const canMove = !complete && !replying && !review.active;
  // A hint marks the piece until the player picks one.
  const selected = canMove ? moveFrom ?? (state.hinted ? expected.from : null) : null;

  useEffect(() => {
    if (!replying) return;
    const timer = window.setTimeout(() => dispatch({ type: 'reply' }), REPLY_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [replying]);

  const dropped = useRef(false);
  useEffect(() => {
    if (state.ply === guess.startPly) return;
    const move = guess.moves[state.ply - 1];
    playMoveSound(getMoveSoundKind(new Chess(move.after), move), captureSoundDelay(move, { dropped: dropped.current }));
    dropped.current = false;
  }, [guess, state.ply]);

  useEffect(() => {
    if (complete) saveFamousResult(getBrowserStorage(), game.id, state.firstTry);
  }, [complete, game.id, state.firstTry]);

  const { triggerInvalidMove, currentSquareStyles } = useMoveHighlights({
    game: board,
    moveFrom: selected,
    lastMove: moves.at(-1),
  });

  const tryMove = useCallback((from: string, to: string): boolean => {
    setMoveFrom(null);
    const found = from === expected?.from && to === expected.to;
    if (found) vibrateOnMove();
    else triggerInvalidMove(to);
    dispatch({ type: 'guess', from, to });
    return found;
  }, [expected, triggerInvalidMove]);

  const onSquareClick = useCallback(({ square }: { square: string }) => {
    if (!canMove) return;
    if (board.get(square as Square)?.color === guess.playerColor) setMoveFrom(square);
    else if (selected) tryMove(selected, square);
  }, [board, canMove, guess, selected, tryMove]);

  const onPieceDrop = useCallback(({ sourceSquare, targetSquare }: { sourceSquare: string; targetSquare: string | null }) => {
    if (!canMove || targetSquare === sourceSquare) return false;
    if (!targetSquare) {
      setMoveFrom(null);
      return false;
    }
    dropped.current = tryMove(sourceSquare, targetSquare);
    return dropped.current;
  }, [canMove, tryMove]);

  const restart = () => {
    dispatch({ type: 'restart' });
    setShowWholeGame(false);
    setMoveFrom(null);
    review.live();
  };
  const hint = () => {
    dispatch({ type: 'hint' });
    setMoveFrom(null);
  };
  const watchFrom = (ply: number) => {
    setShowWholeGame(true);
    review.go(ply, 'game');
  };

  const fen = review.frame?.fen ?? board.fen();
  const inCheck = review.frame?.inCheck ?? board.isCheck();
  const feedback = useBoardFeedback(canMove ? guess.playerColor : null, onSquareClick);
  const boardOptions = useMemo((): ChessboardOptions => ({
    ...feedback,
    position: fen,
    allowDragging: canMove,
    onPieceDrop,
    onSquareClick,
    boardOrientation: guess.playerColor === 'w' ? 'white' : 'black',
    darkSquareStyle: DARK_SQUARE_STYLE,
    lightSquareStyle: LIGHT_SQUARE_STYLE,
    squareStyles: review.frame?.squareStyles ?? currentSquareStyles,
  }), [canMove, currentSquareStyles, feedback, fen, guess, onPieceDrop, onSquareClick, review.frame]);

  const hintLabel = t(state.hinted ? 'famous.showMove' : 'famous.hint');
  const status = complete
    ? t('famous.complete', { score: state.firstTry, count: game.guesses })
    : replying
      ? t('famous.replying', { player: game.players[expected.color] })
      : state.wrongMove
        ? t('famous.wrongMove', { move: state.wrongMove })
        : state.hinted ? t('famous.hinted') : t('famous.findMove', { player: playerName });
  const guessNumber = Math.floor((state.ply - guess.startPly) / 2) + 1;

  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden text-[var(--text-primary)] md:flex-row">
      <MobileQuickActionBar
        actions={[
          { key: 'hint', icon: Lightbulb, label: hintLabel, onClick: hint, disabled: !canMove },
          { key: 'restart', icon: RotateCcw, label: t('famous.restart'), onClick: restart },
          { key: 'leave', icon: LogOut, label: t('single.leaveGame'), onClick: onLeave },
        ]}
      />

      <div className="mx-2 mt-1 flex max-h-[34dvh] min-h-0 shrink-0 flex-col rounded-lg bg-[var(--panel-strong)]/70 landscape:max-h-none landscape:shrink md:m-0 md:h-full md:max-h-none md:w-[19rem] md:rounded-none md:border-r md:border-[var(--panel-border)] md:bg-[var(--panel-strong)] lg:w-[21rem] xl:w-[22rem]">
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2 md:flex md:flex-col md:gap-4 md:space-y-0 md:p-5">
          <div className="flex items-baseline justify-between gap-3">
            <h1 className="title-serif text-sm font-semibold leading-snug md:text-2xl md:leading-tight">{position.name[language]}</h1>
            {!complete && (
              <span className="shrink-0 text-xs font-medium tabular-nums text-[var(--text-muted)]">
                {t('famous.progress', { move: guessNumber, count: game.guesses })}
              </span>
            )}
          </div>
          <p role="status" aria-live="polite" className={`rounded-xl px-3.5 py-2.5 text-sm font-semibold ${state.wrongMove
            ? 'bg-[var(--danger-soft)]'
            : 'bg-[var(--accent-soft)]'}`}>
            {status}
          </p>

          {complete && (
            <div className="flex gap-2 text-xs md:flex-col md:text-sm">
              {!showWholeGame && guess.endPly < guess.moves.length && (
                <button type="button" onClick={() => watchFrom(guess.endPly - 1)} className={`button-neutral ${finishButton}`}>
                  <Play aria-hidden="true" className={finishIcon} />
                  {t('famous.watchRest')}
                </button>
              )}
              <button type="button" onClick={() => watchFrom(0)} className={`button-neutral ${finishButton}`}>
                <SkipBack aria-hidden="true" className={finishIcon} />
                {t('famous.watchGame')}
              </button>
              <button type="button" onClick={onNext} className={`button-accent ${finishButton}`}>
                {t('famous.nextGame')}
                <ArrowRight aria-hidden="true" className={finishIcon} />
              </button>
            </div>
          )}

          <p className="text-xs leading-snug text-[var(--text-muted)] md:text-sm md:leading-relaxed">
            {(complete ? game.lesson : position.goal)[language]}
          </p>
          <p className="hidden text-xs leading-relaxed text-[var(--text-muted)] md:block">
            {t('famous.sourceLabel')}: {position.source}
          </p>

          <div className="hidden min-h-48 flex-1 md:flex">
            <MoveHistory review={review} moves={history} firstMoveNumber={firstMoveNumber} startsWithBlack={startsWithBlack} />
          </div>
        </div>

        <div className="hidden flex-col gap-2 border-t border-[var(--panel-border)] p-5 md:flex">
          {!complete && (
            <button type="button" onClick={hint} disabled={!canMove} className={`button-neutral ${panelButton}`}>
              <Lightbulb aria-hidden="true" className="h-4 w-4" />
              {hintLabel}
            </button>
          )}
          <button type="button" onClick={restart} className={`button-neutral ${panelButton}`}>
            <RotateCcw aria-hidden="true" className="h-4 w-4" />
            {t('famous.restart')}
          </button>
          <button type="button" onClick={onLeave} className={`button-danger ${panelButton}`}>
            <LogOut aria-hidden="true" className="h-4 w-4" />
            {t('single.leaveGame')}
          </button>
        </div>
      </div>

      <div className="landscape-scroll-board enter-fade enter-delay-1 flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden px-1.5 pb-[calc(4.5rem+env(safe-area-inset-bottom))] pt-1 sm:px-6 sm:pt-6 md:pb-6">
        <BoardStage
          reviewLabel={review.label}
          reviewControls={review.end > 0 ? <ReviewControls review={review} /> : null}
          exitReview={complete ? undefined : review.live}
          fen={fen}
          bottom={guess.playerColor}
          you={guess.playerColor}
          names={game.players}
          captures={review.frame?.captures ?? captures}
          inCheck={inCheck}
          finished={complete && !review.active}
        >
          <AccessibleChessboard options={boardOptions} />
        </BoardStage>
      </div>

      <MoveHistory review={review} moves={history} firstMoveNumber={firstMoveNumber} startsWithBlack={startsWithBlack} compact />
    </div>
  );
}
