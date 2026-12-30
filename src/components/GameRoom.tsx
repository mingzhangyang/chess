import { PremoveContext } from './PremoveButton';
import { usePremove } from '../hooks/usePremove';
import { FocusActions, FocusButton, useBoardFocus } from './BoardFocus';
import { PgnExport } from './PgnExport';
import { BoardAppearanceSettings } from './BoardAppearanceSettings';
import { capturesFromFens } from '../utils/boardPlayers';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { LogOut, Copy, Menu, X, Sun, Moon, Volume2, VolumeX, MessageCircle, RefreshCw, Undo2, UserPlus, UserSearch, Flag, Handshake, Trophy } from 'lucide-react';
import type { RealtimeClient } from '../utils/realtimeClient';
import { CLAIM_WAIT_MS, type GameEnd, type PlayerColor, type RoomUser, type TimeControl } from '../../shared/realtimeProtocol';
import type { LiveClock } from '../utils/clock';
import { withRoom } from '../utils/roomLink';
import { PlayerClock } from './PlayerClock';
import { useMoveHighlights } from '../hooks/useMoveHighlights';
import type { LastMove } from '../utils/moveHighlights';
import { createTelemetry } from '../utils/telemetry';
import { useI18n } from '../i18n/I18nContext';
import { MediaPanel } from './game-room/MediaPanel';
import { ChatPanel, type RoomChatMessage } from './game-room/ChatPanel';
import { BoardPanel } from './game-room/BoardPanel';
import { MobileTurnStatus } from './MobileTurnStatus';
import { MobileQuickActionBar } from './MobileQuickActionBar';
import { MoveHistory, ReviewControls } from './MoveHistory';
import { useGameReview } from '../hooks/useGameReview';
import { replayFenHistory, type FenReplayCache } from '../utils/fenHistoryReplay';
import { useGameRoomRealtime } from './game-room/hooks/useGameRoomRealtime';
import { useGameRoomMoveHandlers } from './game-room/hooks/useGameRoomMoveHandlers';
import { GameResultModal } from './GameResultModal';
import { describeGameEnd, describeGameResult, formatGameResult } from '../utils/gameResult';
import { PromotionDialog } from './PromotionDialog';
import { RoomActionDialog } from './RoomActionDialog';
import { useGameRoomLayoutState } from './game-room/hooks/useGameRoomLayoutState';
import { useGameRoomChatScroll } from './game-room/hooks/useGameRoomChatScroll';
import type { PendingPromotion } from './game-room/hooks/useGameRoomMoveHandlers';
import type { PendingRoomAction } from './game-room/hooks/useGameRoomRealtime';
import { roomStatusKey } from '../utils/roomStatus';
import { useHasPassed } from '../hooks/useHasPassed';

interface GameRoomProps {
  roomId: string;
  userName: string;
  /** Chosen by the player who opened the room. */
  timeControl?: TimeControl;
  /** The color given by the matchmaker. */
  matchedColor?: PlayerColor;
  /** Given when the opponent was found by matching: leaves and looks for someone else. */
  onNewOpponent?: () => void;
  onLeave: () => void;
  isDark: boolean;
  isSoundEnabled: boolean;
  onToggleTheme: () => void;
  onToggleSound: () => void;
}

const MAX_CHAT_MESSAGES = 200;

export default function GameRoom({
  roomId,
  userName,
  timeControl,
  matchedColor,
  onNewOpponent,
  onLeave,
  isDark,
  isSoundEnabled,
  onToggleTheme,
  onToggleSound,
}: GameRoomProps) {
  const { t } = useI18n();
  const telemetry = useMemo(() => createTelemetry('game-room'), []);
  const [clientId, setClientId] = useState<string | null>(null);
  const [game, setGame] = useState(new Chess());
  const [fenHistory, setFenHistory] = useState<string[]>([]);
  const fenHistoryRef = useRef<string[]>([]);
  const fenReplayCache = useRef<FenReplayCache>({ fens: [], moves: [] });
  const replayedHistory = useMemo(
    () => replayFenHistory(fenHistory, fenReplayCache.current),
    [fenHistory],
  );
  const [myColor, setMyColor] = useState<'w' | 'b' | null>(null);
  const [users, setUsers] = useState<RoomUser[]>([]);
  const [messages, setMessages] = useState<RoomChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [moveFrom, setMoveFrom] = useState<string | null>(null);
  const [lastMove, setLastMove] = useState<LastMove | null>(null);
  const [connectionBanner, setConnectionBanner] = useState<string | null>(null);
  const [resetPulse, setResetPulse] = useState(false);
  const [isResultModalOpen, setIsResultModalOpen] = useState(false);
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [pendingRoomAction, setPendingRoomAction] = useState<PendingRoomAction | null>(null);
  const [clock, setClock] = useState<LiveClock | null>(null);
  const [gameEnd, setGameEnd] = useState<GameEnd | null>(null);
  const [claimableAt, setClaimableAt] = useState<number | null>(null);
  const [resignRequested, setResignRequested] = useState(false);
  const [leaveRequested, setLeaveRequested] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [isOpponentBlocked, setIsOpponentBlocked] = useState(false);

  const {
    isDesktopLayout,
    showControls,
    setShowControls,
    showMobileChat,
    setShowMobileChat,
    showDesktopChat,
    setShowDesktopChat,
    mobilePrimaryView,
    togglePrimaryView,
    isAnyMobileDrawerOpen,
  } = useGameRoomLayoutState();

  const clientIdRef = useRef<string | null>(null);
  const gameRef = useRef(game);
  const socketRef = useRef<RealtimeClient | null>(null);
  const resetFeedbackTimerRef = useRef<number | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const controlsPanelRef = useRef<HTMLDivElement>(null);
  const controlsToggleButtonRef = useRef<HTMLButtonElement>(null);
  const { focused, setFocused, entryRef } = useBoardFocus(isDesktopLayout, controlsToggleButtonRef);
  const controlsCloseButtonRef = useRef<HTMLButtonElement>(null);
  const pendingMoveRef = useRef<{ requestId: string; optimisticFen: string; lastMove: LastMove } | null>(null);
  const moveRequestCounterRef = useRef(0);

  // The FEN-loaded game has no move history, so endings such as threefold
  // repetition are detected from the server's synchronized FEN history.
  const gameResult = useMemo(
    () => (gameEnd ? describeGameEnd(gameEnd, myColor) : describeGameResult(game, myColor, fenHistory)),
    [game, gameEnd, myColor, fenHistory],
  );
  const isGameFinished = gameResult !== null;

  useEffect(() => {
    gameRef.current = game;
  }, [game]);

  useEffect(() => {
    if (isGameFinished) {
      setIsResultModalOpen(true);
      // The game can end on the clock while a dialog about it is open.
      setPendingPromotion(null);
      setResignRequested(false);
      setLeaveRequested(false);
    }
  }, [isGameFinished]);

  const {
    mobileMessagesContainerRef,
    mobileMessagesEndRef,
    desktopMessagesContainerRef,
    desktopMessagesEndRef,
    chatAutoScrollRef,
    isChatNearBottom,
  } = useGameRoomChatScroll({
    isDesktopLayout,
    messages,
    showDesktopChat,
    showMobileChat,
  });

  useEffect(() => {
    return () => {
      if (resetFeedbackTimerRef.current) {
        window.clearTimeout(resetFeedbackTimerRef.current);
      }
      if (copyFeedbackTimerRef.current) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
    };
  }, []);

  const { triggerInvalidMove, clearInvalidMoveHighlight, currentSquareStyles } = useMoveHighlights({
    game,
    moveFrom,
    lastMove: lastMove ?? undefined,
  });

  const {
    socket,
    premoveEpoch,
    remoteStream,
    isMediaEnabled,
    localVideoRef,
    remoteVideoRef,
    isMicOn,
    isVideoOn,
    toggleMic,
    toggleVideo,
    enableMedia,
    respondToRoomAction,
  } = useGameRoomRealtime({
    roomId,
    userName,
    timeControl,
    matchedColor,
    isOpponentBlocked,
    myColor,
    t,
    telemetry,
    maxChatMessages: MAX_CHAT_MESSAGES,
    gameRef,
    fenHistoryRef,
    clientIdRef,
    socketRef,
    pendingMoveRef,
    resetFeedbackTimerRef,
    chatAutoScrollRef,
    clearInvalidMoveHighlight,
    isChatNearBottom,
    setClientId,
    setMyColor,
    setUsers,
    setMessages,
    setGame,
    setFenHistory,
    setLastMove,
    setMoveFrom,
    setConnectionBanner,
    setResetPulse,
    setPendingRoomAction,
    setClock,
    setGameEnd,
    setClaimableAt,
  });

  useEffect(() => {
    if (controlsPanelRef.current) {
      controlsPanelRef.current.inert = !showControls && !isDesktopLayout;
    }
    if (!isDesktopLayout) {
      if (showControls) {
        controlsCloseButtonRef.current?.focus();
      } else if (!showMobileChat) {
        controlsToggleButtonRef.current?.focus();
      }
    }
  }, [isDesktopLayout, showControls, showMobileChat]);

  const handleChatInputChange = useCallback((value: string) => {
    setChatInput(value);
  }, []);

  const handleSendMessage = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim() || !socket) return;
    socket.emit('chat-message', chatInput.trim());
    setChatInput('');
  }, [chatInput, socket]);

  const toggleBlock = useCallback(() => {
    if (!isOpponentBlocked) {
      // Someone the player does not want to see should not see the player either.
      if (isMicOn) toggleMic();
      if (isVideoOn) toggleVideo();
    }
    setIsOpponentBlocked(!isOpponentBlocked);
  }, [isMicOn, isOpponentBlocked, isVideoOn, toggleMic, toggleVideo]);

  const positions = useMemo(
    () => fenHistory.slice(0, replayedHistory.moves.length + 1),
    [fenHistory, replayedHistory.moves.length],
  );
  const review = useGameReview(positions);
  const displayedFen = review.frame?.fen ?? game.fen();
  useEffect(() => {
    if (review.active) setMoveFrom(null);
  }, [review.active]);

  const { onSquareClick, onDrop, onPromotionSelect, onPromotionCancel } = useGameRoomMoveHandlers({
    game,
    fenHistory,
    myColor,
    isGameFinished,
    moveFrom,
    socket,
    triggerInvalidMove,
    clearInvalidMoveHighlight,
    pendingMoveRef,
    moveRequestCounterRef,
    setGame,
    setLastMove,
    setMoveFrom,
    pendingPromotion,
    setPendingPromotion,
  });

  const premove = usePremove({
    game,
    color: myColor,
    previousFen: fenHistory.at(-1) === game.fen() ? fenHistory.at(-2) : undefined,
    epoch: premoveEpoch,
    blocked: isGameFinished || !!pendingPromotion || !!pendingRoomAction || review.active
      || !clientId || socket?.connectionState !== 'connected',
    styles: currentSquareStyles,
    onSquareClick,
    onDrop,
  });

  const closeResultModal = useCallback(() => {
    setIsResultModalOpen(false);
  }, []);

  const canRequestRoomAction = !review.active && !!myColor && !!socket && socket.connectionState === 'connected';

  const opponentPresent = !!myColor && users.some((user) => user.color && user.color !== myColor);
  const opponentMissing = !!clientId && !!myColor && !opponentPresent;
  const [opponentSeen, setOpponentSeen] = useState(false);
  if (opponentPresent && !opponentSeen) setOpponentSeen(true);
  const isMatched = !!onNewOpponent;
  const isGameStarted = positions.length > 1;
  // The room's link is for friends, not for a game between strangers.
  const canInvite = opponentMissing && !isMatched;
  const needsNewOpponent = isMatched && (opponentMissing || isGameFinished);
  // Giving up on a present opponent in mid-game takes resigning or leaving the room.
  const canReplaceOpponent = needsNewOpponent || !isGameStarted;
  const canRestart = canRequestRoomAction && !(isMatched && opponentMissing);

  const handleResetGame = useCallback(() => {
    if (!canRestart || !socket) return;
    premove.cancel();
    socket.emit('request-reset');
    setPendingPromotion(null);
    setIsResultModalOpen(false);
  }, [canRestart, socket, premove.cancel]);

  const requestUndo = useCallback(() => {
    if (!canRequestRoomAction || !socket) {
      return;
    }
    premove.cancel();
    socket.emit('request-undo');
  }, [canRequestRoomAction, socket, premove.cancel]);

  const requestSwap = useCallback(() => {
    if (!canRequestRoomAction || !socket) {
      return;
    }
    premove.cancel();
    socket.emit('request-swap');
  }, [canRequestRoomAction, socket, premove.cancel]);

  const canEndGame = canRequestRoomAction && !isGameFinished && isGameStarted;

  const isClaimDue = useHasPassed(claimableAt);
  const claim = claimableAt === null ? null : isClaimDue ? 'now' : 'later';
  const canClaimWin = canEndGame && opponentMissing && claim === 'now';
  const claimWin = useCallback(() => {
    if (canClaimWin) socket?.emit('claim-win');
  }, [canClaimWin, socket]);

  // Leaving now would let the opponent claim the win.
  const leavingLoses = !isGameFinished && opponentPresent && positions.length > 2;
  const respondToLeave = useCallback((confirmed: boolean) => {
    setLeaveRequested(false);
    if (confirmed) onLeave();
  }, [onLeave]);

  const offerDraw = useCallback(() => {
    if (canEndGame) socket?.emit('request-draw');
  }, [canEndGame, socket]);

  const respondToResign = useCallback((confirmed: boolean) => {
    setResignRequested(false);
    if (confirmed && canEndGame) socket?.emit('resign');
  }, [canEndGame, socket]);

  const copyText = useCallback(async (text: string, copied: string, failed: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(copied);
    } catch {
      setCopyFeedback(failed);
    }
    if (copyFeedbackTimerRef.current) {
      window.clearTimeout(copyFeedbackTimerRef.current);
    }
    copyFeedbackTimerRef.current = window.setTimeout(() => setCopyFeedback(null), 2200);
  }, []);

  const copyRoomId = useCallback(
    () => copyText(roomId, t('game.roomIdCopied'), t('game.roomIdCopyFailed')),
    [copyText, roomId, t],
  );

  const invite = useCallback(async () => {
    const url = withRoom(window.location.href, roomId);
    // The system share sheet is handy on phones and a detour on desktops.
    if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title: t('game.title'), url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
      }
    }
    await copyText(url, t('game.inviteCopied'), t('game.inviteCopyFailed'));
  }, [copyText, roomId, t]);

  const handleRoomActionResponse = useCallback((accept: boolean) => {
    respondToRoomAction(accept);
  }, [respondToRoomAction]);

  const modalData = useMemo(() => formatGameResult(gameResult, t), [gameResult, t]);

  const gameStatus = useMemo(() => {
    if (review.label) return review.label;
    if (gameEnd) return `${modalData.title} · ${modalData.subtitle}`;
    if (game.isCheckmate()) {
      const winner = game.turn() === 'w' ? t('common.black') : t('common.white');
      return t('game.checkmate', { winner });
    }
    if (game.isStalemate()) return t('game.stalemate');
    if (gameResult) return t('game.draw');
    if (game.isCheck()) return t('game.check');
    return t(
      roomStatusKey({ myColor, turn: game.turn(), started: isGameStarted, opponentMissing, opponentSeen, claim }),
      { minutes: CLAIM_WAIT_MS / 60_000 },
    );
  }, [claim, game, gameEnd, gameResult, isGameStarted, modalData, myColor, opponentMissing, opponentSeen, review.label, t]);

  const opponentName = useMemo(() => {
    const opponent = users.find((u) => {
      const isSelf = !!clientId && u.id === clientId;
      if (isSelf) return false;
      return (u.role ?? 'player') === 'player';
    });
    return opponent?.name || t('game.opponentFallback');
  }, [clientId, users, t]);

  const emptyChatText = t(canInvite ? 'game.emptyChatState' : 'game.emptyChatGreeting');
  const statusAlert = review.frame?.inCheck ?? game.isCheck();
  const players = useMemo(() => ({
    names: {
      w: users.find(user => user.color === 'w')?.name || t('common.white'),
      b: users.find(user => user.color === 'b')?.name || t('common.black'),
    },
    reviewLabel: review.label,
    reviewControls: review.end > 0 ? <ReviewControls review={review} /> : null,
    exitReview: isGameFinished || !myColor ? undefined : review.live,
    captures: review.frame?.captures ?? capturesFromFens(fenHistory),
    inCheck: statusAlert,
    finished: isGameFinished && !review.active,
    clocks: clock ? {
      w: <PlayerClock clock={clock} color="w" />,
      b: <PlayerClock clock={clock} color="b" />,
    } : undefined,
    clockRunning: !!clock?.snapshot.running,
    you: opponentMissing ? null : myColor,
  }), [users, t, fenHistory, review, statusAlert, isGameFinished, myColor, clock, opponentMissing]);

  // Only the two players can call each other. Seats are unknown until the room has answered.
  const isSpectator = users.length > 0 && !myColor;
  const colorLabel = myColor === 'w' ? t('common.white') : myColor === 'b' ? t('common.black') : t('common.spectator');

  return (
    <PremoveContext.Provider value={premove.indicator}>
    <div data-board-focus={focused || undefined} className="relative flex h-dvh min-h-0 flex-col overflow-hidden text-[var(--text-primary)] md:h-dvh md:flex-row">
      {connectionBanner && (
        <div role="status" aria-live="polite" className="pointer-events-none fixed left-4 top-4 z-50">
          <span className="surface-panel-strong rounded-full px-3 py-1.5 text-xs font-semibold tracking-[0.02em] text-amber-700 dark:text-amber-300">
            {connectionBanner}
          </span>
        </div>
      )}
      {copyFeedback && (
        <div role="status" aria-live="polite" className="pointer-events-none fixed left-4 top-14 z-50">
          <span className="surface-panel-strong rounded-full px-3 py-1.5 text-xs font-semibold tracking-[0.02em] text-[var(--accent)]">
            {copyFeedback}
          </span>
        </div>
      )}

      {focused ? (
        <FocusActions
          onExit={() => setFocused(false)}
          call={isMediaEnabled ? { isMicOn, isVideoOn, toggleMic, toggleVideo } : undefined}
        />
      ) : !isAnyMobileDrawerOpen && (
        <MobileQuickActionBar
          actions={[
            canClaimWin ? {
              key: 'claim-win',
              icon: Trophy,
              label: t('game.claimWinShort'),
              ariaLabel: t('game.claimWin'),
              onClick: claimWin,
              primary: true,
            } : needsNewOpponent ? {
              key: 'new-opponent',
              icon: UserSearch,
              label: t('game.newOpponentShort'),
              ariaLabel: t('game.newOpponent'),
              onClick: onNewOpponent!,
              primary: true,
            } : canInvite && !isGameStarted ? {
              key: 'invite',
              icon: UserPlus,
              label: t('game.invite'),
              ariaLabel: t('game.inviteOpponent'),
              onClick: () => { void invite(); },
              primary: true,
            } : {
              key: 'undo',
              icon: Undo2,
              label: t('single.undo'),
              ariaLabel: t('game.requestUndo'),
              onClick: requestUndo,
              disabled: !canRequestRoomAction,
            },
            {
              key: 'chat',
              icon: MessageCircle,
              label: t('common.chat'),
              ariaLabel: t('game.openChat'),
              onClick: () => {
                setShowControls(false);
                setShowMobileChat(true);
              },
            },
            {
              key: 'menu',
              icon: Menu,
              label: t('common.menu'),
              ariaLabel: t('common.showControls'),
              onClick: () => {
                setShowMobileChat(false);
                setShowControls(true);
              },
              buttonRef: controlsToggleButtonRef,
            },
          ]}
        />
      )}

      {!focused && isAnyMobileDrawerOpen && (
        <button
          type="button"
          onClick={() => {
            setShowControls(false);
            setShowMobileChat(false);
          }}
          className="fixed inset-0 z-30 bg-slate-900/45 backdrop-blur-[1px] md:hidden"
          aria-label={showMobileChat ? t('game.closeChat') : t('common.hideControls')}
        />
      )}

      <div data-focus-hide className="surface-panel-strong flex min-h-0 w-full shrink-0 flex-col overflow-hidden border-b border-[var(--panel-border)] md:h-full md:overflow-y-auto md:w-[19rem] md:border-r md:border-b-0 lg:w-[21rem] xl:w-[22rem]">
        <div className="md:order-2 md:shrink-0">
          {!isSpectator && <MediaPanel
            remoteStream={remoteStream}
            remoteVideoRef={remoteVideoRef}
            localVideoRef={localVideoRef}
            opponentName={opponentName}
            isOpponentPresent={!opponentMissing}
            isOpponentBlocked={isOpponentBlocked}
            userName={userName}
            mobilePrimaryView={mobilePrimaryView}
            canEnableMedia={myColor !== null}
            isMediaEnabled={isMediaEnabled}
            isMicOn={isMicOn}
            isVideoOn={isVideoOn}
            onTogglePrimaryView={togglePrimaryView}
            onToggleMic={toggleMic}
            onToggleVideo={toggleVideo}
            onEnableMedia={enableMedia}
          />}
        </div>

        <div
          ref={controlsPanelRef}
          aria-hidden={!showControls && !isDesktopLayout}
          className={`surface-panel-strong enter-fade-up fixed inset-x-0 bottom-0 z-40 mobile-drawer flex max-h-[78dvh] w-full shrink-0 flex-col overflow-y-auto rounded-t-3xl border-t border-[var(--panel-border)] pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl transition-[opacity,transform] duration-300 ease-out md:contents ${showControls ? 'mobile-drawer-open translate-y-0 opacity-100 pointer-events-auto' : 'mobile-drawer-closed translate-y-full opacity-0 pointer-events-none'}`}
        >
          <header className="flex flex-col items-center justify-between gap-3 px-4 py-3 md:order-1 md:shrink-0 md:items-stretch md:border-b md:border-[var(--panel-border)] md:p-5">
            <div className="flex items-center justify-between w-full">
              <div className="space-y-1">
                <h1 className="title-serif text-2xl font-semibold">{t('game.title')}</h1>
                <p className="text-xs text-[var(--text-muted)]">{t('game.subtitle')}</p>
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
              {!isMatched && <div className="surface-panel flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm">
                <span className="text-[var(--text-muted)]">{t('game.room')}</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold tracking-[0.08em] text-[var(--accent)]">{roomId}</span>
                  <button
                    type="button"
                    onClick={() => {
                      void copyRoomId();
                    }}
                    className="button-neutral inline-flex min-h-11 min-w-11 items-center justify-center rounded-full p-1 transition-colors"
                    title={t('game.copyRoomId')}
                    aria-label={t('game.copyRoomId')}
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              </div>}
              <button
                type="button"
                onClick={() => (onNewOpponent ? onNewOpponent() : void invite())}
                disabled={isMatched && !canReplaceOpponent}
                className={`${opponentMissing && !canClaimWin && (isMatched || !isGameStarted) ? 'button-accent' : 'button-neutral'} flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45`}
              >
                {isMatched
                  ? <UserSearch aria-hidden="true" className="h-4 w-4" />
                  : <UserPlus aria-hidden="true" className="h-4 w-4" />}
                <span>{t(isMatched ? 'game.newOpponent' : 'game.inviteOpponent')}</span>
              </button>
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
            <div className="w-full"><BoardAppearanceSettings /></div>
            <PgnExport
              names={players.names}
              startFen={fenHistory[0]}
              endFen={game.fen()}
              moves={replayedHistory.moves}
              result={gameResult}
            />
          </header>

          <div className="hidden min-h-0 shrink overflow-y-auto px-4 pb-2 md:order-3 md:block md:shrink-0 md:pt-4">
            <MoveHistory
              review={review}
              moves={replayedHistory.moves}
              firstMoveNumber={replayedHistory.firstMoveNumber}
              startsWithBlack={replayedHistory.startsWithBlack}
            />
          </div>

          <div className="md:order-4 md:shrink-0">
            <div className="flex flex-col gap-4 border-t border-[var(--panel-border)] px-4 py-4 md:mt-auto md:p-5">
              <div role="status" aria-live="polite" className={`flex w-full items-center justify-center gap-3 rounded-lg px-2 py-1 md:justify-start ${statusAlert ? 'status-alert bg-[var(--danger-soft)]' : ''}`}>
                <div className={`h-3 w-3 rounded-full ${displayedFen.split(' ')[1] === 'w' ? 'border border-slate-300 bg-white' : 'border border-slate-800 bg-black'}`} />
                <span className="font-medium">
                  {gameStatus}
                </span>
              </div>
              {canClaimWin && (
                <button
                  type="button"
                  onClick={claimWin}
                  className="button-accent flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors"
                >
                  <Trophy aria-hidden="true" className="h-4 w-4" />
                  <span>{t('game.claimWin')}</span>
                </button>
              )}
              <div className="flex w-full flex-col gap-2 sm:flex-row md:flex-col">
                <div className="py-1 text-center text-sm text-[var(--text-muted)] md:text-left">
                  {t('game.playingAsLabel')} <strong className="text-[var(--text-primary)]">{colorLabel}</strong>
                </div>
                <div className="flex w-full gap-2">
                  <button
                    type="button"
                    onClick={requestSwap}
                    disabled={!canRequestRoomAction}
                    className="button-neutral flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                    title={t('single.swapColors')}
                    aria-label={t('single.swapColors')}
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span className="hidden sm:inline md:inline">{t('single.swap')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={requestUndo}
                    disabled={!canRequestRoomAction}
                    className="button-neutral flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                    title={t('single.undoMove')}
                    aria-label={t('single.undoMove')}
                  >
                    <Undo2 className="w-4 h-4" />
                    <span className="hidden sm:inline md:inline">{t('single.undo')}</span>
                  </button>
                </div>
                <div className="flex w-full gap-2">
                  <button
                    type="button"
                    onClick={offerDraw}
                    disabled={!canEndGame}
                    className="button-neutral flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Handshake aria-hidden="true" className="h-4 w-4" />
                    <span>{t('game.offerDraw')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setResignRequested(true)}
                    disabled={!canEndGame}
                    className="button-neutral flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Flag aria-hidden="true" className="h-4 w-4" />
                    <span>{t('game.resign')}</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleResetGame}
                  disabled={!canRestart}
                  className={`button-accent mt-1 w-full rounded-lg px-3 py-2 text-sm font-semibold transition-all duration-200 sm:mt-0 md:mt-2 disabled:cursor-not-allowed disabled:opacity-45 ${resetPulse ? 'reset-feedback' : ''}`}
                >
                  {t(isGameFinished ? 'game.rematch' : 'single.resetGame')}
                </button>
              </div>
              <button
                type="button"
                onClick={() => (leavingLoses ? setLeaveRequested(true) : onLeave())}
                className="button-danger flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors"
                aria-label={t('game.leaveRoom')}
              >
                <LogOut className="w-4 h-4" />
                <span>{t('game.leaveRoom')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {showMobileChat && (
        <div className="surface-panel-strong fixed inset-x-0 bottom-0 z-40 mobile-drawer flex max-h-[72dvh] min-h-0 w-full flex-col overflow-hidden rounded-t-3xl border-t border-[var(--panel-border)] pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-2xl md:hidden">
          <ChatPanel
            messages={messages}
            emptyText={emptyChatText}
            chatInput={chatInput}
            onChatInputChange={handleChatInputChange}
            onSendMessage={handleSendMessage}
            isBlocked={isOpponentBlocked}
            onToggleBlock={toggleBlock}
            messagesContainerRef={mobileMessagesContainerRef}
            messagesEndRef={mobileMessagesEndRef}
            onClose={() => setShowMobileChat(false)}
          />
        </div>
      )}

      <button
        type="button"
        data-focus-hide
        onClick={() => setShowDesktopChat((prev) => !prev)}
        className="surface-panel-strong button-neutral fixed bottom-6 right-6 z-40 hidden md:inline-flex min-h-12 min-w-12 items-center justify-center rounded-full p-3 shadow-xl transition-all duration-200 hover:scale-[1.03]"
        title={showDesktopChat ? t('game.closeChat') : t('game.openChat')}
        aria-label={showDesktopChat ? t('game.closeChat') : t('game.openChat')}
        aria-pressed={showDesktopChat}
      >
        <MessageCircle className="w-6 h-6" />
      </button>

      {!focused && showDesktopChat && (
        <div className="surface-panel-strong hidden h-full w-[min(23rem,30vw)] shrink-0 flex-col overflow-hidden border-l border-[var(--panel-border)] md:flex">
          <ChatPanel
            messages={messages}
            emptyText={emptyChatText}
            chatInput={chatInput}
            onChatInputChange={handleChatInputChange}
            onSendMessage={handleSendMessage}
            isBlocked={isOpponentBlocked}
            onToggleBlock={toggleBlock}
            messagesContainerRef={desktopMessagesContainerRef}
            messagesEndRef={desktopMessagesEndRef}
            onClose={() => setShowDesktopChat(false)}
          />
        </div>
      )}

      <MobileTurnStatus
        announceOnly={!!myColor && !isGameFinished && !opponentMissing}
        status={gameStatus}
        color={displayedFen.split(' ')[1] === 'b' ? 'b' : 'w'}
        alert={statusAlert}
        gameOver={isGameFinished}
      />

      {!focused && (
        <MoveHistory
          review={review}
          moves={replayedHistory.moves}
          firstMoveNumber={replayedHistory.firstMoveNumber}
          startsWithBlack={replayedHistory.startsWithBlack}
          compact
        />
      )}

      <BoardPanel
        players={players}
        fen={displayedFen}
        playerColor={myColor}
        canDrag={!review.active && premove.canDrag}
        currentSquareStyles={review.frame?.squareStyles ?? premove.styles}
        onDrop={premove.onDrop}
        onSquareClick={premove.onSquareClick}
      />

      <GameResultModal
        // It gives way to a request for a rematch, and closes on both sides when one starts.
        isOpen={isResultModalOpen && isGameFinished && !pendingRoomAction}
        onClose={closeResultModal}
        onRestart={canRestart ? handleResetGame : undefined}
        restartLabel={t('game.rematch')}
        onNewOpponent={onNewOpponent}
        title={modalData.title}
        subtitle={modalData.subtitle}
        outcome={gameResult?.outcome}
      />

      <PromotionDialog
        isOpen={!!pendingPromotion}
        color={myColor ?? 'w'}
        onSelect={onPromotionSelect}
        onCancel={onPromotionCancel}
      />

      {resignRequested && !pendingRoomAction && (
        <RoomActionDialog action="localResign" onRespond={respondToResign} />
      )}

      {leaveRequested && !pendingRoomAction && (
        <RoomActionDialog action="localLeave" onRespond={respondToLeave} />
      )}

      {pendingRoomAction && (
        <RoomActionDialog
          action={pendingRoomAction.action === 'reset' && isGameFinished ? 'rematch' : pendingRoomAction.action}
          requesterName={pendingRoomAction.requesterName}
          onRespond={handleRoomActionResponse}
        />
      )}
    </div>
    </PremoveContext.Provider>
  );
}
