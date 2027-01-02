import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ChessboardOptions } from 'react-chessboard';
import { Chess } from 'chess.js';
import { ArrowRight, ChevronDown, Crosshair, Lightbulb, LogOut, Pause, Play, SkipBack } from 'lucide-react';
import type { FamousGame } from '../data/famousGames';
import { getFamousPosition } from '../data/famousPositions';
import { useBoardFeedback } from '../hooks/useBoardFeedback';
import { useGameReview } from '../hooks/useGameReview';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { useMoveHighlights } from '../hooks/useMoveHighlights';
import { useI18n } from '../i18n/I18nContext';
import { capturesFromMoves } from '../utils/boardPlayers';
import { DARK_SQUARE_STYLE, LIGHT_SQUARE_STYLE } from '../utils/boardStyles';
import { getFenMoveCounter } from '../utils/gameStartFen';
import { loadGuessGame } from '../utils/guessGame';
import { captureSoundDelay, getMoveSoundKind, playMoveSound } from '../utils/moveSound';
import { AccessibleChessboard } from './AccessibleChessboard';
import { BoardStage } from './BoardStage';
import { MobileQuickActionBar } from './MobileQuickActionBar';
import { MoveHistory, ReviewControls } from './MoveHistory';

const panelButton = 'flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45';
const noSquareClick = () => undefined;

interface FamousGameViewerProps {
  game: FamousGame;
  onLeave: () => void;
  onNext: () => void;
  onPractice: () => void;
}

/** Watch a famous game move by move. Practice opens separately at the position to solve. */
export default function FamousGameViewer({ game, onLeave, onNext, onPractice }: FamousGameViewerProps) {
  const { t, language } = useI18n();
  const [showLesson, setShowLesson] = useState(false);
  const position = getFamousPosition(game.id)!;
  // The same record the practice replays, from its first recorded move.
  const record = useMemo(() => loadGuessGame(game), [game]);
  const moves = record.moves;
  const positions = useMemo(() => [...moves.map((move) => move.before), moves.at(-1)!.after], [moves]);
  const finalBoard = useMemo(() => new Chess(positions.at(-1)), [positions]);
  const review = useGameReview(positions);
  // Stepping through moves counts as touching the screen; only autoplay needs the lock.
  useScreenWakeLock(review.replaying);
  const { go } = review;
  const { firstMoveNumber, startsWithBlack } = getFenMoveCounter(positions[0]);
  const history = useMemo(() => moves.map((move) => move.san), [moves]);
  const captures = useMemo(() => capturesFromMoves(moves), [moves]);

  // Open at the first position, ready to play through.
  useEffect(() => go(0), [go]);

  // A sound for each move forward, whether stepped or played on.
  const shownPly = useRef(review.index);
  useEffect(() => {
    const previous = shownPly.current;
    shownPly.current = review.index;
    if (review.index !== previous + 1) return;
    const move = moves[review.index - 1];
    playMoveSound(getMoveSoundKind(new Chess(move.after), move), captureSoundDelay(move));
  }, [moves, review.index]);

  const togglePlay = () => {
    if (review.replaying) go(review.index);
    else go(review.active ? review.index : 0, 'game');
  };
  const fromStart = () => go(0);
  const toKeyPosition = () => go(record.startPly);

  const { currentSquareStyles } = useMoveHighlights({ game: finalBoard, moveFrom: null, lastMove: moves.at(-1) });
  const fen = review.frame?.fen ?? finalBoard.fen();
  const inCheck = review.frame?.inCheck ?? finalBoard.isCheck();
  const feedback = useBoardFeedback(null, noSquareClick);
  const boardOptions = useMemo((): ChessboardOptions => ({
    ...feedback,
    position: fen,
    allowDragging: false,
    boardOrientation: record.playerColor === 'w' ? 'white' : 'black',
    darkSquareStyle: DARK_SQUARE_STYLE,
    lightSquareStyle: LIGHT_SQUARE_STYLE,
    squareStyles: review.frame?.squareStyles ?? currentSquareStyles,
  }), [currentSquareStyles, feedback, fen, record, review.frame]);

  const playLabel = t(review.replaying ? 'famous.pause' : 'famous.play');
  const PlayIcon = review.replaying ? Pause : Play;
  const atKeyPosition = review.active && review.index === record.startPly;

  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden text-[var(--text-primary)] md:flex-row">
      <MobileQuickActionBar
        actions={[
          { key: 'play', icon: PlayIcon, label: playLabel, onClick: togglePlay, primary: true },
          { key: 'start', icon: SkipBack, label: t('famous.fromStart'), onClick: fromStart, disabled: review.active && review.index === 0 },
          { key: 'leave', icon: LogOut, label: t('single.leaveGame'), onClick: onLeave },
        ]}
      />

      <div data-focus-hide className="mx-2 mt-1 flex max-h-[38dvh] min-h-0 shrink-0 flex-col rounded-lg bg-[var(--panel-strong)]/70 landscape:max-h-none landscape:shrink md:m-0 md:h-full md:max-h-none md:w-[19rem] md:rounded-none md:border-r md:border-[var(--panel-border)] md:bg-[var(--panel-strong)] lg:w-[21rem] xl:w-[22rem]">
        <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-1 md:flex md:flex-col md:gap-4 md:p-5">
          <h1 className="title-serif text-sm font-semibold leading-snug md:text-2xl md:leading-tight">
            <span className="hidden md:inline">{position.name[language]}</span>
            <button type="button" aria-expanded={showLesson} aria-controls="game-lesson"
              onClick={() => setShowLesson(!showLesson)}
              className="flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-1 text-left md:hidden">
              <span className={showLesson ? '' : 'truncate'}>{position.name[language]}</span>
              <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${showLesson ? 'rotate-180' : ''}`} />
            </button>
          </h1>

          <div className="viewer-actions">
            {record.startPly > 0 && (
              <button type="button" onClick={toKeyPosition} disabled={atKeyPosition} className="button-neutral">
                <Crosshair aria-hidden="true" className="size-4" />
                {t('famous.keyPosition')}
              </button>
            )}
            <button type="button" onClick={onPractice} className="button-neutral">
              <Lightbulb aria-hidden="true" className="size-4" />
              {t('famous.practiceTab')}
            </button>
            <button type="button" onClick={onNext} className="button-neutral md:hidden">
              {t('famous.nextGame')}
              <ArrowRight aria-hidden="true" className="size-4" />
            </button>
          </div>

          <div id="game-lesson" className={`${showLesson ? 'block' : 'hidden'} space-y-2 px-1 py-2 text-sm leading-relaxed text-[var(--text-muted)] md:block md:p-0`}>
            <p>{game.lesson[language]}</p>
            <p className="text-xs">{t('famous.sourceLabel')}: {position.source}</p>
          </div>

          <div className="hidden min-h-48 flex-1 md:flex">
            <MoveHistory review={review} moves={history} firstMoveNumber={firstMoveNumber} startsWithBlack={startsWithBlack} />
          </div>
        </div>

        <div className="hidden flex-col gap-2 border-t border-[var(--panel-border)] p-5 md:flex">
          <button type="button" onClick={togglePlay} aria-label={playLabel} className={`button-accent ${panelButton}`}>
            <PlayIcon aria-hidden="true" className="h-4 w-4" />
            {playLabel}
          </button>
          <button type="button" onClick={fromStart} disabled={review.active && review.index === 0} className={`button-neutral ${panelButton}`}>
            <SkipBack aria-hidden="true" className="h-4 w-4" />
            {t('famous.fromStart')}
          </button>
          <button type="button" onClick={onNext} className={`button-neutral ${panelButton}`}>
            {t('famous.nextGame')}
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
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
          reviewControls={<ReviewControls review={review} />}
          fen={fen}
          bottom={record.playerColor}
          names={game.players}
          captures={review.frame?.captures ?? captures}
          inCheck={inCheck}
          finished={!review.active}
        >
          <AccessibleChessboard options={boardOptions} />
        </BoardStage>
      </div>

      <MoveHistory review={review} moves={history} firstMoveNumber={firstMoveNumber} startsWithBlack={startsWithBlack} compact />
    </div>
  );
}
