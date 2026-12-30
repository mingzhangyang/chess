import { PremoveContext } from './PremoveButton';
import { usePremove } from '../hooks/usePremove';
import { FocusActions, FocusButton, useBoardFocus } from './BoardFocus';
import { RoomActionDialog } from './RoomActionDialog';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChessboardOptions } from 'react-chessboard';
import { Chess, Square, type Move } from 'chess.js';
import { ArrowRight, Flag, LogOut, RefreshCw, Undo2, RotateCcw, Menu, X, Sun, Moon, Volume2, VolumeX, ChevronDown } from 'lucide-react';
import { cloneGameWithHistory } from '../utils/cloneGameWithHistory';
import { pickOpponentName } from '../utils/opponentName';
import { useSinglePlayerAi } from '../hooks/useSinglePlayerAi';
import { prepareSinglePlayerMove, type PreparedSinglePlayerMove } from '../utils/prepareSinglePlayerMove';
import { vibrateOnMove } from '../utils/moveHaptics';
import { getMoveSoundKind, playMoveSound } from '../utils/moveSound';
import { useBoardFeedback } from '../hooks/useBoardFeedback';
import { BoardStage } from './BoardStage';
import { PgnExport } from './PgnExport';
import { BoardAppearanceSettings } from './BoardAppearanceSettings';
import { capturesFromMoves } from '../utils/boardPlayers';
import { useMoveHighlights } from '../hooks/useMoveHighlights';
import { DARK_SQUARE_STYLE, LIGHT_SQUARE_STYLE } from '../utils/boardStyles';
import { MobileTurnStatus } from './MobileTurnStatus';
import { resolveHardCandidateCap } from '../utils/chess-ai/chessAITuning';
import { MobileQuickActionBar } from './MobileQuickActionBar';
import { MoveHistory, ReviewControls } from './MoveHistory';
import { useGameReview } from '../hooks/useGameReview';
import type { AiTuning, AiStyle } from '../utils/chessAI';
import { AccessibleChessboard } from './AccessibleChessboard';
import { useI18n } from '../i18n/I18nContext';
import { GameResultModal } from './GameResultModal';
import { PromotionDialog } from './PromotionDialog';
import { isPawnPromotionMove, type PromotionPiece } from '../utils/chessPromotion';
import { describeGameEnd, describeGameResult, formatGameResult, isGameOver } from '../utils/gameResult';
import {
  getBrowserStorage,
  persistSinglePlayerGame,
  type SavedSinglePlayerGame,
} from '../utils/singlePlayerSavedGame';
import { restoreSavedSinglePlayerGame } from '../utils/restoreSinglePlayerGame';
import type { RatedGame, RatedScore } from '../utils/ratingTest';
import { formatThinkTimeSeconds, getSettingLevel } from '../utils/aiSettingsDisplay';
import { getFamousPosition, type FamousPosition } from '../data/famousPositions';
import { getFenMoveCounter } from '../utils/gameStartFen';
import {
  isStockfishDifficulty,
  isStockfishSkillAdjustable,
  resolveStockfishDefaultMoveTimeMs,
  resolveStockfishMaxMoveTimeMs,
  resolveStockfishSkill,
  resolveAiSearchTimeMs,
} from '../utils/aiWorkerPolicy';

const OPENING_VARIETY_STORAGE_KEY = 'single-player-opening-variety';
const ANTI_SHUFFLE_STORAGE_KEY = 'single-player-anti-shuffle';
const AI_STYLE_STORAGE_KEY = 'single-player-ai-style';
const STOCKFISH_SKILL_STORAGE_KEY = 'single-player-custom-skill';
const CUSTOM_TIME_KEY = 'single-player-custom-movetime';

const clampNumber = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const readStoredSliderValue = (storageKey: string, fallback: number, min: number, max: number): number => {
  if (typeof window === 'undefined') {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw === null) {
      return fallback;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      return fallback;
    }
    return clampNumber(Math.round(parsed), min, max);
  } catch {
    return fallback;
  }
};

/** A level-test game: no take-backs or restarts, and the result counts. The callbacks must be stable. */
export interface RatedRoomGame {
  /** The game to open, with the moves already played. */
  game: RatedGame;
  /** Saves an unfinished game; false if it could not be stored. */
  onMoves: (moves: string[]) => boolean;
  onFinish: (score: RatedScore) => void;
  onNext: () => void;
  /** Where the test stands, shown with the result. */
  summary: string;
}

interface SinglePlayerRoomProps {
  difficulty: string;
  rated?: RatedRoomGame;
  /** A previously saved game to continue instead of a fresh board. */
  savedGame?: SavedSinglePlayerGame | null;
  /** A famous position to start from instead of the standard board. */
  position?: FamousPosition | null;
  /** The side to play in a new game; defaults to White. */
  initialPlayerColor?: 'w' | 'b';
  onLeave: () => void;
  isDark: boolean;
  isSoundEnabled: boolean;
  onToggleTheme: () => void;
  onToggleSound: () => void;
}

export default function SinglePlayerRoom({
  difficulty,
  rated,
  savedGame = null,
  position: startPosition = null,
  initialPlayerColor = rated?.game.playerColor,
  onLeave,
  isDark,
  isSoundEnabled,
  onToggleTheme,
  onToggleSound,
}: SinglePlayerRoomProps) {
  const { t, language } = useI18n();
  const [restoredGame] = useState(() => {
    const source = rated?.game ?? savedGame;
    return source ? restoreSavedSinglePlayerGame(source) : null;
  });
  // A saved game remembers where it began; a new one begins from the chosen position, if any.
  const [{ position, startFen }] = useState(() => (restoredGame && savedGame
    ? { position: getFamousPosition(savedGame.positionId), startFen: savedGame.startFen }
    : { position: startPosition ?? undefined, startFen: startPosition?.fen }));
  const { firstMoveNumber, startsWithBlack } = getFenMoveCounter(startFen);
  const [game, setGame] = useState(() => restoredGame?.game ?? new Chess(startFen));
  const [opponentName] = useState(() => pickOpponentName());
  const opponentLabel = rated ? `${opponentName} (${rated.game.opponent})` : opponentName;
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>(restoredGame?.playerColor ?? initialPlayerColor ?? 'w');
  const [moveFrom, setMoveFrom] = useState<string | null>(null);
  const [moves, setMoves] = useState<Move[]>(() => restoredGame?.moves ?? []);
  const [saved, setSaved] = useState(!!restoredGame);
  const [resetRequested, setResetRequested] = useState(false);
  const [resignRequested, setResignRequested] = useState(false);
  const [resigned, setResigned] = useState(false);
  const playerColorRef = useRef(playerColor);
  const [showControls, setShowControls] = useState(false);
  const drawerOpened = useRef(false);
  const [resetPulse, setResetPulse] = useState(false);
  const [openingVariety, setOpeningVariety] = useState(() =>
    readStoredSliderValue(OPENING_VARIETY_STORAGE_KEY, 70, 0, 100),
  );
  const [antiShuffleStrength, setAntiShuffleStrength] = useState(() =>
    readStoredSliderValue(ANTI_SHUFFLE_STORAGE_KEY, 45, 0, 120),
  );
  const [aiStyle, setAiStyle] = useState<AiStyle>(() => {
    if (typeof window === 'undefined') return 'balanced';
    try {
      const stored = window.localStorage.getItem(AI_STYLE_STORAGE_KEY);
      return (['aggressive', 'defensive', 'balanced'] as AiStyle[]).includes(stored as AiStyle)
        ? (stored as AiStyle)
        : 'balanced';
    } catch {
      return 'balanced';
    }
  });
  const custom = isStockfishSkillAdjustable(difficulty);
  const maxMoveTimeMs = resolveStockfishMaxMoveTimeMs(difficulty);
  const [stockfishSkillSlider, setStockfishSkillSlider] = useState(() =>
    custom ? readStoredSliderValue(STOCKFISH_SKILL_STORAGE_KEY, 20, 0, 20) : 20,
  );
  const [stockfishMoveTimeSlider, setStockfishMoveTimeSlider] = useState(() =>
    custom ? readStoredSliderValue(CUSTOM_TIME_KEY, resolveStockfishDefaultMoveTimeMs(difficulty), 200, maxMoveTimeMs)
      : resolveStockfishDefaultMoveTimeMs(difficulty),
  );
  const [isResultModalOpen, setIsResultModalOpen] = useState(false);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(null);
  const [isDesktopLayout, setIsDesktopLayout] = useState(false);
  const resetFeedbackTimerRef = useRef<number | null>(null);
  const controlsPanelRef = useRef<HTMLDivElement>(null);
  const controlsToggleButtonRef = useRef<HTMLButtonElement>(null);
  const { focused, setFocused, entryRef } = useBoardFocus(isDesktopLayout, controlsToggleButtonRef);
  const controlsCloseButtonRef = useRef<HTMLButtonElement>(null);
  const aiBackend: 'ts' | 'stockfish-wasm' = isStockfishDifficulty(difficulty) ? 'stockfish-wasm' : 'ts';

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 768px)');
    const handleLayoutChange = () => {
      setIsDesktopLayout(mediaQuery.matches);
      setShowControls(mediaQuery.matches);
    };
    handleLayoutChange();
    mediaQuery.addEventListener('change', handleLayoutChange);
    return () => mediaQuery.removeEventListener('change', handleLayoutChange);
  }, []);

  useEffect(() => {
    return () => {
      if (resetFeedbackTimerRef.current) {
        window.clearTimeout(resetFeedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(OPENING_VARIETY_STORAGE_KEY, String(openingVariety));
    } catch {
      // Ignore persistence failures in privacy modes.
    }
  }, [openingVariety]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ANTI_SHUFFLE_STORAGE_KEY, String(antiShuffleStrength));
    } catch {
      // Ignore persistence failures in privacy modes.
    }
  }, [antiShuffleStrength]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AI_STYLE_STORAGE_KEY, aiStyle);
    } catch {
      // Ignore persistence failures in privacy modes.
    }
  }, [aiStyle]);

  useEffect(() => {
    if (!custom) return;
    try {
      window.localStorage.setItem(STOCKFISH_SKILL_STORAGE_KEY, String(stockfishSkillSlider));
      window.localStorage.setItem(CUSTOM_TIME_KEY, String(stockfishMoveTimeSlider));
    } catch {
      // The current game still works when persistence is blocked.
    }
  }, [custom, stockfishSkillSlider, stockfishMoveTimeSlider]);

  useEffect(() => {
    if (controlsPanelRef.current) {
      controlsPanelRef.current.inert = !showControls && !isDesktopLayout;
    }
    if (!isDesktopLayout) {
      if (showControls) {
        drawerOpened.current = true;
        controlsCloseButtonRef.current?.focus();
      } else if (drawerOpened.current) {
        drawerOpened.current = false;
        controlsToggleButtonRef.current?.focus();
      }
    }
  }, [isDesktopLayout, showControls]);

  const onRatedMoves = rated?.onMoves;
  const onRatedFinish = rated?.onFinish;
  const persistGame = useCallback((nextGame: Chess, color: 'w' | 'b') => {
    if (onRatedMoves && onRatedFinish) {
      const result = describeGameResult(nextGame, color);
      if (result) onRatedFinish(result.outcome === 'win' ? 1 : result.outcome === 'draw' ? 0.5 : 0);
      setSaved(!result && onRatedMoves(nextGame.history()));
      return;
    }
    setSaved(persistSinglePlayerGame(getBrowserStorage(), nextGame, difficulty, color, Date.now(), position?.id));
  }, [difficulty, onRatedFinish, onRatedMoves, position]);

  const applyGameState = useCallback((nextGame: Chess, change: Move | { undo: number } | null) => {
    setGame(nextGame);
    // Reuse the move returned by chess.js, including its before/after FEN.
    setMoves(previous => {
      if (!change) return [];
      if ('undo' in change) return previous.slice(0, -change.undo);
      return [...previous, change];
    });
    persistGame(nextGame, playerColorRef.current);

    if (isGameOver(nextGame)) {
      setIsResultModalOpen(true);
    }
  }, [persistGame]);

  const onAiMove = useCallback((nextGame: Chess, move: Move) => {
    applyGameState(nextGame, move);
    playMoveSound(getMoveSoundKind(nextGame, move));
  }, [applyGameState]);

  const aiTuning = useMemo<Partial<AiTuning>>(() => {
    const normalizedVariety = Math.min(100, Math.max(0, openingVariety));
    const normalizedAntiShuffle = Math.min(200, Math.max(0, antiShuffleStrength));
    const openingBookEnabled = normalizedVariety > 0;
    const hardCandidateCap = resolveHardCandidateCap(normalizedVariety);
    const hardOpeningBand = Math.round(20 + normalizedVariety * 1.2);
    const hardOpeningFallbackBand = Math.round(40 + normalizedVariety * 1.8);

    return {
      backtrackPenalty: normalizedAntiShuffle,
      openingBookEnabled,
      openingBookMaxPly: openingBookEnabled ? 10 : 0,
      hardOpeningBand,
      hardOpeningFallbackBand,
      hardCandidateCap,
      aiStyle,
    };
  }, [antiShuffleStrength, openingVariety, aiStyle]);

  const stockfishSkillLevel = resolveStockfishSkill(difficulty, stockfishSkillSlider);
  const stockfishMoveTimeMs = resolveAiSearchTimeMs('stockfish-wasm', difficulty, stockfishMoveTimeSlider);
  const moveTimeSeconds = formatThinkTimeSeconds(stockfishMoveTimeMs);
  const openingVarietyLevel = t('single.settingLevel.' + getSettingLevel(openingVariety, 100));
  const antiShuffleLevel = t('single.settingLevel.' + getSettingLevel(antiShuffleStrength, 120));

  const {
    isThinking,
    aiComputeError,
    cancelComputerMove,
    retryComputerMove,
  } = useSinglePlayerAi({
    game,
    playerColor,
    difficulty,
    aiBackend,
    aiTuning,
    stockfishSkillLevel,
    stockfishMoveTimeMs,
    opponentRating: rated?.game.opponent,
    stopped: resigned,
    onAiMove,
  });

  const { moveHistory, captures, positions } = useMemo(() => ({
    moveHistory: moves.map(move => move.san),
    captures: capturesFromMoves(moves),
    positions: [...moves.map(move => move.before), game.fen()],
  }), [game, moves]);
  const review = useGameReview(positions);
  const displayedFen = review.frame?.fen ?? game.fen();
  const statusAlert = review.frame?.inCheck ?? game.isCheck();
  useEffect(() => {
    if (review.active) setMoveFrom(null);
  }, [review.active]);

  const { triggerInvalidMove, clearInvalidMoveHighlight, currentSquareStyles } = useMoveHighlights({
    game,
    moveFrom,
    lastMove: moves.at(-1),
  });

  const commitPlayerMove = useCallback((
    sourceSquare: string,
    targetSquare: string,
    promotion: PromotionPiece = 'q',
    validated?: PreparedSinglePlayerMove,
  ) => {
    try {
      // A click or drop already validated its move. Reuse the prepared clone
      // instead of replaying the full game history a second time.
      const prepared = validated ?? prepareSinglePlayerMove(game, sourceSquare, targetSquare, promotion);
      if (!prepared) {
        triggerInvalidMove(targetSquare);
        return false;
      }

      applyGameState(prepared.game, prepared.move);
      // The engine may have failed while it was the player's turn.
      if (aiComputeError) retryComputerMove();
      setMoveFrom(null);
      setPendingPromotion(null);
      playMoveSound(getMoveSoundKind(prepared.game, prepared.move));
      vibrateOnMove();
      return true;
    } catch {
      triggerInvalidMove(targetSquare);
      return false;
    }
  }, [aiComputeError, applyGameState, game, retryComputerMove, triggerInvalidMove]);

  const onSquareClick = useCallback(({ square }: { square: string }) => {
    if (game.turn() !== playerColor) return;
    if (isThinking || pendingPromotion) return;

    if (!moveFrom) {
      const piece = game.get(square as Square);
      if (piece && piece.color === playerColor) {
        setMoveFrom(square);
      }
      return;
    }

    try {
      const prepared = prepareSinglePlayerMove(game, moveFrom, square);
      if (!prepared) {
        const piece = game.get(square as Square);
        if (piece && piece.color === playerColor) {
          setMoveFrom(square);
        } else {
          triggerInvalidMove(square);
          setMoveFrom(null);
        }
        return;
      }

      if (isPawnPromotionMove(game, moveFrom, square)) {
        setPendingPromotion({ from: moveFrom, to: square });
        setMoveFrom(null);
        return;
      }

      commitPlayerMove(moveFrom, square, 'q', prepared);
    } catch {
      const piece = game.get(square as Square);
      if (piece && piece.color === playerColor) {
        setMoveFrom(square);
      } else {
        triggerInvalidMove(square);
        setMoveFrom(null);
      }
    }
  }, [commitPlayerMove, game, isThinking, moveFrom, pendingPromotion, playerColor, triggerInvalidMove]);

  const onDrop = useCallback(({ sourceSquare, targetSquare }: { sourceSquare: string, targetSquare: string | null }) => {
    if (!targetSquare) {
      setMoveFrom(null);
      return false;
    }
    if (game.turn() !== playerColor) return false;
    if (isThinking || pendingPromotion) return false;

    try {
      const prepared = prepareSinglePlayerMove(game, sourceSquare, targetSquare);
      if (!prepared) {
        triggerInvalidMove(targetSquare);
        return false;
      }

      if (isPawnPromotionMove(game, sourceSquare, targetSquare)) {
        setPendingPromotion({ from: sourceSquare, to: targetSquare });
        setMoveFrom(null);
        return false;
      }

      return commitPlayerMove(sourceSquare, targetSquare, 'q', prepared);
    } catch {
      triggerInvalidMove(targetSquare);
      return false;
    }
  }, [commitPlayerMove, game, isThinking, pendingPromotion, playerColor, triggerInvalidMove]);

  const completePromotion = useCallback((promotion: PromotionPiece) => {
    if (!pendingPromotion) return;
    commitPlayerMove(pendingPromotion.from, pendingPromotion.to, promotion);
  }, [commitPlayerMove, pendingPromotion]);

  const cancelPromotion = useCallback(() => {
    setPendingPromotion(null);
    setMoveFrom(null);
  }, []);

  const [premoveEpoch, setPremoveEpoch] = useState(0);
  const resetGame = useCallback(() => {
    setPremoveEpoch(epoch => epoch + 1);
    cancelComputerMove();
    setResetPulse(true);
    if (resetFeedbackTimerRef.current) {
      window.clearTimeout(resetFeedbackTimerRef.current);
    }
    resetFeedbackTimerRef.current = window.setTimeout(() => setResetPulse(false), 260);
    applyGameState(new Chess(startFen), null);
    setMoveFrom(null);
    setPendingPromotion(null);
    clearInvalidMoveHighlight();
    setIsResultModalOpen(false);
  }, [applyGameState, cancelComputerMove, clearInvalidMoveHighlight, startFen]);

  const confirmResetGame = useCallback(() => {
    // A visible mobile restart action must never silently discard a saved game.
    if (game.history().length > 0) setResetRequested(true);
    else resetGame();
  }, [game, resetGame]);

  const respondToReset = useCallback((accept: boolean) => {
    setResetRequested(false);
    if (accept) resetGame();
  }, [resetGame]);

  const respondToResign = useCallback((accept: boolean) => {
    setResignRequested(false);
    if (!accept) return;
    cancelComputerMove();
    setMoveFrom(null);
    setPendingPromotion(null);
    clearInvalidMoveHighlight();
    setResigned(true);
    setSaved(false);
    onRatedFinish?.(0);
    setIsResultModalOpen(true);
  }, [cancelComputerMove, clearInvalidMoveHighlight, onRatedFinish]);

  // Before the reply arrives only the player's move needs to be undone.
  const undoCount = game.turn() === playerColor ? 2 : 1;
  const canUndo = !review.active && moveHistory.length >= undoCount;

  const undoMove = useCallback(() => {
    if (!canUndo) return;

    const gameCopy = cloneGameWithHistory(game);

    cancelComputerMove();
    gameCopy.undo();
    if (undoCount === 2) gameCopy.undo();

    applyGameState(gameCopy, { undo: undoCount });
    setMoveFrom(null);
    setPendingPromotion(null);
    clearInvalidMoveHighlight();
    setShowControls(false);
  }, [applyGameState, cancelComputerMove, clearInvalidMoveHighlight, game, canUndo, undoCount, setShowControls]);

  // The application's draw rules (gameResult.ts) also catch repetitions that
  // chess.js alone misses, so they decide when the game is over.
  const gameResult = useMemo(() => (resigned
    ? describeGameEnd({ winner: playerColor === 'w' ? 'b' : 'w', reason: 'resignation' }, playerColor)
    : describeGameResult(game, playerColor)), [game, playerColor, resigned]);
  const isGameFinished = gameResult !== null;
  const showAiThinking = isThinking && !aiComputeError && !isGameFinished && !review.active;

  const gameStatus = useMemo(() => {
    if (review.label) return review.label;
    if (aiComputeError) return t('single.computerUnavailable');
    if (resigned) return t('single.gameOver');
    if (game.isCheckmate()) {
      const winner = game.turn() === 'w' ? t('common.black') : t('common.white');
      return t('single.checkmate', { winner });
    }
    if (game.isStalemate()) return t('single.stalemate');
    if (gameResult?.outcome === 'draw') return t('single.draw');
    if (game.isCheck()) return t('single.check');
    if (gameResult) return t('single.gameOver');
    return game.turn() === playerColor ? t('single.yourTurn') : t('single.opponentThinking', { name: opponentName });
  }, [aiComputeError, game, gameResult, opponentName, playerColor, resigned, review.label, t]);
  const premove = usePremove({
    game,
    color: playerColor,
    previousFen: moves.at(-1)?.before,
    epoch: premoveEpoch,
    thinking: isThinking,
    // Without an engine no reply will come to premove against, but the player can still move.
    blocked: isGameFinished || !!pendingPromotion || resetRequested || resignRequested || review.active
      || (aiComputeError && game.turn() !== playerColor),
    styles: currentSquareStyles,
    onSquareClick,
    onDrop,
  });

  const modalData = useMemo(() => formatGameResult(gameResult, t), [gameResult, t]);

  const feedback = useBoardFeedback(
    !review.active && premove.canDrag ? playerColor : null,
    premove.onSquareClick,
  );
  const boardOptions = useMemo((): ChessboardOptions => ({
    ...feedback,
    position: displayedFen,
    allowDragging: !review.active && premove.canDrag,
    onPieceDrop: review.active ? undefined : premove.onDrop,
    onSquareClick: review.active ? undefined : premove.onSquareClick,
    boardOrientation: playerColor === 'w' ? 'white' : 'black',
    darkSquareStyle: DARK_SQUARE_STYLE,
    lightSquareStyle: LIGHT_SQUARE_STYLE,
    squareStyles: review.frame?.squareStyles ?? premove.styles,
  }), [feedback, displayedFen, review, premove, playerColor]);

  const swapColors = useCallback(() => {
    cancelComputerMove();
    setMoveFrom(null);
    setPendingPromotion(null);
    const nextColor = playerColor === 'w' ? 'b' : 'w';
    // Update the ref now: the AI may answer before the next render commits.
    playerColorRef.current = nextColor;
    setPlayerColor(nextColor);
    persistGame(game, nextColor);
  }, [cancelComputerMove, game, persistGame, playerColor]);

  const closeResultModal = useCallback(() => {
    setIsResultModalOpen(false);
  }, []);

  return (
    <PremoveContext.Provider value={premove.indicator}>
    <div data-board-focus={focused || undefined} className="relative flex h-dvh min-h-0 flex-col overflow-hidden text-[var(--text-primary)] md:h-dvh md:flex-row">
      {focused ? (
        <FocusActions onExit={() => setFocused(false)} />
      ) : !showControls && (
        <MobileQuickActionBar
          actions={rated ? [
            isGameFinished ? {
              key: 'next',
              icon: ArrowRight,
              label: t('famous.nextGame'),
              onClick: rated.onNext,
            } : {
              key: 'resign',
              icon: Flag,
              label: t('game.resign'),
              onClick: () => setResignRequested(true),
              disabled: review.active,
            },
            {
              key: 'leave',
              icon: LogOut,
              label: t('single.leaveGame'),
              onClick: onLeave,
            },
            {
              key: 'menu',
              icon: Menu,
              label: t('common.menu'),
              ariaLabel: t('common.showControls'),
              onClick: () => setShowControls(true),
              buttonRef: controlsToggleButtonRef,
            },
          ] : [
            {
              key: 'undo',
              icon: Undo2,
              label: t('single.undo'),
              ariaLabel: t('single.undoMove'),
              onClick: undoMove,
              disabled: !canUndo,
            },
            {
              key: 'restart',
              icon: RotateCcw,
              label: t('game.reset'),
              ariaLabel: t('single.resetGame'),
              onClick: confirmResetGame,
              disabled: review.active,
            },
            {
              key: 'menu',
              icon: Menu,
              label: t('common.menu'),
              ariaLabel: t('common.showControls'),
              onClick: () => setShowControls(true),
              buttonRef: controlsToggleButtonRef,
            },
          ]}
        />
      )}

      {!focused && showControls && (
        <button
          type="button"
          onClick={() => setShowControls(false)}
          className="fixed inset-0 z-30 bg-slate-900/45 backdrop-blur-[1px] md:hidden"
          aria-label={t('common.hideControls')}
        />
      )}

      <div
        data-focus-hide
        ref={controlsPanelRef}
        aria-hidden={!showControls && !isDesktopLayout}
        className={`surface-panel-strong fixed inset-x-0 bottom-0 z-40 mobile-drawer flex max-h-[78dvh] w-full shrink-0 flex-col overflow-y-auto rounded-t-3xl border-t border-[var(--panel-border)] pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl transition-[opacity,transform] duration-300 ease-out md:static md:h-full md:max-h-none md:w-[19rem] md:rounded-none md:border-t-0 md:border-r md:pb-0 md:shadow-none lg:w-[21rem] xl:w-[22rem] ${showControls ? 'mobile-drawer-open translate-y-0 opacity-100 pointer-events-auto' : 'translate-y-full opacity-0 pointer-events-none'} md:translate-y-0 md:opacity-100 md:pointer-events-auto`}
      >
        <header className="flex flex-col items-center justify-between gap-3 px-4 py-3 md:items-stretch md:p-5">
          <div className="flex items-center justify-between w-full">
            <div className="space-y-1">
              <h1 className="title-serif text-2xl font-semibold">{t(rated ? 'rating.tab' : 'single.title')}</h1>
              {!rated && <p className="text-xs text-[var(--text-muted)]">{t('single.subtitle')}</p>}
            </div>
            <button
              ref={controlsCloseButtonRef}
              type="button"
              onClick={() => setShowControls(false)}
              className="button-neutral rounded-lg p-2 transition-colors md:hidden"
              title={t('common.hideControls')}
              aria-label={t('common.hideControls')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <FocusButton entryRef={entryRef} onClick={() => { setShowControls(false); setFocused(true); }} />

          <div className="flex w-full flex-col gap-3 sm:flex-row md:flex-col">
            {position && (
              <section aria-label={position.name[language]} className="surface-panel w-full rounded-lg px-3 py-3 text-sm">
                <h2 className="font-semibold text-[var(--text-primary)]">{position.name[language]}</h2>
                <p className="mt-1 leading-relaxed text-[var(--text-muted)]">
                  <strong className="font-semibold text-[var(--text-primary)]">{t('famous.goalLabel')}:</strong>{' '}
                  {position.goal[language]}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  {t('famous.sourceLabel')}: {position.source}
                </p>
              </section>
            )}
            {!rated && (
              <div className="surface-panel flex w-full flex-col gap-2 rounded-lg px-3 py-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">{t('single.difficulty')}</span>
                  <span className="font-semibold capitalize text-[var(--accent)]">{t(`difficulty.${difficulty}`)}</span>
                </div>
              </div>
            )}
            {rated ? (
              <p className="surface-panel w-full rounded-lg px-3 py-3 text-xs leading-relaxed text-[var(--text-muted)]">{t('rating.rules')}</p>
            ) : aiBackend === 'ts' ? (
              <div className="surface-panel w-full rounded-lg px-3 py-3">
                <div className="space-y-3">
                  <div>
                    <div className="mb-2 flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--text-primary)]">{t('aiStyle.label')}</span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(['balanced', 'aggressive', 'defensive'] as const).map((style) => (
                        <button
                          key={style}
                          type="button"
                          onClick={() => setAiStyle(style)}
                          aria-pressed={aiStyle === style}
                          className={`flex min-h-11 min-w-0 items-center justify-center rounded-md px-2 py-2 text-sm leading-tight font-medium transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${aiStyle === style
                            ? 'button-accent shadow-sm'
                            : 'bg-[var(--panel-strong)] text-[var(--text-muted)] hover:bg-[var(--accent-soft)]'
                            }`}
                        >
                          {t(`aiStyle.${style}`)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <details className="group rounded-lg border border-[var(--panel-border)] bg-[var(--panel-strong)]">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 text-sm font-medium text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] [&::-webkit-details-marker]:hidden">
                      {t('single.advancedSettings')}
                      <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="space-y-4 border-t border-[var(--panel-border)] px-3 py-3">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label htmlFor="opening-variety" className="font-medium text-[var(--text-primary)]">{t('single.openingVariety')}</label>
                          <span className="tabular-nums text-[var(--text-muted)]">{openingVarietyLevel} · {openingVariety}</span>
                        </div>
                        <input
                          id="opening-variety"
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={openingVariety}
                          onChange={(event) => setOpeningVariety(Number(event.target.value))}
                          aria-valuetext={[openingVarietyLevel, openingVariety].join(' ')}
                          className="h-11 w-full cursor-pointer accent-[var(--accent)]"
                        />
                        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{t('single.openingVarietyHelp')}</p>
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label htmlFor="anti-shuffle" className="font-medium text-[var(--text-primary)]">{t('single.antiShuffle')}</label>
                          <span className="tabular-nums text-[var(--text-muted)]">{antiShuffleLevel} · {antiShuffleStrength}</span>
                        </div>
                        <input
                          id="anti-shuffle"
                          type="range"
                          min={0}
                          max={120}
                          step={5}
                          value={antiShuffleStrength}
                          onChange={(event) => setAntiShuffleStrength(Number(event.target.value))}
                          aria-valuetext={[antiShuffleLevel, antiShuffleStrength].join(' ')}
                          className="h-11 w-full cursor-pointer accent-[var(--accent)]"
                        />
                        <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{t('single.antiShuffleHelp')}</p>
                      </div>
                    </div>
                  </details>
                </div>
              </div>
            ) : (
              <div className="surface-panel w-full rounded-lg px-3 py-3">
                <div className="space-y-3">
                  {custom ? (
                    <>
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label htmlFor="stockfish-skill" className="font-medium text-[var(--text-primary)]">{t('single.stockfishSkill')}</label>
                          <span className="tabular-nums text-[var(--text-muted)]">{stockfishSkillLevel}</span>
                        </div>
                        <input
                          id="stockfish-skill"
                          type="range"
                          min={0}
                          max={20}
                          step={1}
                          value={stockfishSkillLevel}
                          onChange={(event) => setStockfishSkillSlider(Number(event.target.value))}
                          aria-label={t('single.stockfishSkillAria')}
                          className="h-11 w-full cursor-pointer accent-[var(--accent)]"
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <label htmlFor="stockfish-movetime" className="font-medium text-[var(--text-primary)]">{t('single.stockfishMoveTime')}</label>
                          <span className="tabular-nums text-[var(--text-muted)]">{moveTimeSeconds}s</span>
                        </div>
                        <input
                          id="stockfish-movetime"
                          type="range"
                          min={200}
                          max={maxMoveTimeMs}
                          step={100}
                          value={stockfishMoveTimeMs}
                          onChange={(event) => setStockfishMoveTimeSlider(Number(event.target.value))}
                          aria-label={t('single.stockfishMoveTimeAria')}
                          aria-valuetext={t('single.stockfishMoveTimeValue', { seconds: moveTimeSeconds })}
                          className="h-11 w-full cursor-pointer accent-[var(--accent)]"
                        />
                      </div>
                    </>
                  ) : (
                    <p className="text-sm font-medium tabular-nums">
                      {t('lobby.difficultyHelp.preset', {
                        skill: stockfishSkillLevel,
                        seconds: (stockfishMoveTimeMs / 1000).toLocaleString(language),
                      })}
                    </p>
                  )}
                </div>
              </div>
            )}
            <BoardAppearanceSettings />
            <PgnExport
              names={playerColor === 'w' ? { w: t('game.you'), b: opponentLabel } : { w: opponentLabel, b: t('game.you') }}
              startFen={startFen}
              endFen={game.fen()}
              moves={moveHistory}
              result={gameResult}
            />
            <div className="grid w-full grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onToggleSound}
                className="button-neutral flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
                title={isSoundEnabled ? t('common.muteMoveSound') : t('common.unmuteMoveSound')}
                aria-label={isSoundEnabled ? t('common.muteMoveSound') : t('common.unmuteMoveSound')}
              >
                {isSoundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                <span>{t('common.sound')}</span>
              </button>
              <button
                type="button"
                onClick={onToggleTheme}
                className="button-neutral flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
                title={t('common.toggleTheme')}
                aria-label={t('common.toggleColorTheme')}
              >
                {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                <span>{t('common.theme')}</span>
              </button>
            </div>
          </div>
        </header>

        <div className="hidden px-4 pb-2 md:block">
          <MoveHistory review={review} moves={moveHistory} firstMoveNumber={firstMoveNumber} startsWithBlack={startsWithBlack} />
        </div>
        <div className="flex flex-col gap-4 border-t border-[var(--panel-border)] px-4 py-4 md:mt-auto md:p-5">
          <div role="status" aria-live="polite" className={`relative flex min-h-10 w-full items-center justify-center gap-3 overflow-hidden rounded-lg px-2 py-1 md:justify-start ${statusAlert ? 'status-alert bg-[var(--danger-soft)]' : ''}`}>
            <div className={`h-3 w-3 rounded-full ${displayedFen.split(' ')[1] === 'w' ? 'border border-slate-300 bg-white' : 'border border-slate-800 bg-black'}`} />
            <span className={`font-medium${showAiThinking ? ' min-w-0 flex-1 truncate' : ''}`}>
              {gameStatus}
            </span>
          </div>
          <div className="flex w-full flex-col gap-2 sm:flex-row md:flex-col">
            <div className="min-w-0 [overflow-wrap:anywhere] py-1 text-center text-sm text-[var(--text-muted)] md:text-left">
              {t('single.playingAsLabel')} <strong className="text-[var(--text-primary)]">{playerColor === 'w' ? t('common.white') : t('common.black')}</strong>
              <span aria-hidden="true"> · </span>
              {t('single.opponentLabel')}: <strong className="text-[var(--text-primary)]">{opponentLabel}</strong>
            </div>
            {rated ? (
              <button
                type="button"
                onClick={isGameFinished ? rated.onNext : () => setResignRequested(true)}
                disabled={!isGameFinished && review.active}
                className={`${isGameFinished ? 'button-accent' : 'button-neutral'} flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45`}
              >
                {isGameFinished ? <ArrowRight aria-hidden="true" className="h-4 w-4" /> : <Flag aria-hidden="true" className="h-4 w-4" />}
                {t(isGameFinished ? 'famous.nextGame' : 'game.resign')}
              </button>
            ) : (<>
            <div className="flex w-full gap-2">
              <button
                type="button"
                onClick={swapColors}
                disabled={review.active}
                className="button-neutral flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
                title={t('single.swapColors')}
                aria-label={t('single.swapColors')}
              >
                <RefreshCw className="w-4 h-4" />
                <span className="hidden sm:inline md:inline">{t('single.swap')}</span>
              </button>
              <button
                type="button"
                onClick={undoMove}
                disabled={!canUndo}
                className="button-neutral flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                title={t('single.undoMove')}
                aria-label={t('single.undoMove')}
              >
                <Undo2 className="w-4 h-4" />
                <span className="hidden sm:inline md:inline">{t('single.undo')}</span>
              </button>
            </div>
            <button
              type="button"
              onClick={confirmResetGame}
              disabled={review.active}
              className={`button-accent mt-1 w-full rounded-lg px-3 py-2 text-sm font-semibold transition-all duration-200 sm:mt-0 md:mt-2 ${resetPulse ? 'reset-feedback' : ''}`}
              aria-label={t('single.resetGame')}
            >
              {t('single.resetGame')}
            </button>
            </>)}
          </div>
          {saved && <p className="text-center text-xs text-[var(--text-muted)]">{t('single.savedLocally')}</p>}
          <button
            type="button"
            onClick={onLeave}
            className="button-danger flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors"
            aria-label={t('single.leaveGame')}
          >
            <LogOut className="w-4 h-4" />
            <span>{t('single.leaveGame')}</span>
          </button>
        </div>
      </div>

      <MobileTurnStatus
        announceOnly={!isGameFinished}
        status={gameStatus}
        color={displayedFen.split(' ')[1] === 'b' ? 'b' : 'w'}
        alert={statusAlert}
        gameOver={isGameFinished}
      />

      {!focused && position && (
        <p className="mx-2 mt-1 shrink-0 rounded-lg bg-[var(--panel-strong)]/70 px-3 py-1.5 text-xs leading-snug md:hidden">
          <strong className="font-semibold">{position.name[language]}</strong> — {position.goal[language]}
        </p>
      )}

      {!focused && <MoveHistory review={review} moves={moveHistory} firstMoveNumber={firstMoveNumber} startsWithBlack={startsWithBlack} compact />}

      <div className="landscape-scroll-board enter-fade enter-delay-1 flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden px-1.5 pb-[calc(4.5rem+env(safe-area-inset-bottom))] pt-1 sm:px-6 sm:pt-6 md:pb-6">
        <BoardStage
          reviewLabel={review.label}
          reviewControls={review.end > 0 ? <ReviewControls review={review} /> : null}
          exitReview={isGameFinished ? undefined : review.live}
          notice={aiComputeError && (
            <p role="alert" className="board-notice">
              <span>{t('single.computerUnavailable')}</span>
              <button type="button" onClick={retryComputerMove} className="button-neutral">
                {t('single.retryComputer')}
              </button>
            </p>
          )}
          fen={displayedFen}
          bottom={playerColor}
          you={playerColor}
          names={playerColor === 'w' ? { w: t('game.you'), b: opponentLabel } : { w: opponentLabel, b: t('game.you') }}
          captures={review.frame?.captures ?? captures}
          inCheck={statusAlert}
          finished={isGameFinished && !review.active}
          thinking={showAiThinking}
        >
          <AccessibleChessboard options={boardOptions} />
        </BoardStage>
      </div>

      {resignRequested && !isGameFinished && <RoomActionDialog action="localResign" onRespond={respondToResign} />}
      {resetRequested && <RoomActionDialog action="localReset" onRespond={respondToReset} />}
      <GameResultModal
        isOpen={isResultModalOpen && !resetRequested}
        onClose={closeResultModal}
        onRestart={rated?.onNext ?? resetGame}
        restartLabel={rated && t('famous.nextGame')}
        title={modalData.title}
        subtitle={modalData.subtitle}
        detail={rated?.summary}
        outcome={gameResult?.outcome}
      />

      <PromotionDialog
        isOpen={!!pendingPromotion}
        color={playerColor}
        onSelect={completePromotion}
        onCancel={cancelPromotion}
      />
    </div>
    </PremoveContext.Provider>
  );
}
