import { PremoveContext } from './PremoveButton';
import { usePremove } from '../hooks/usePremove';
import { FocusActions, useBoardFocus } from './BoardFocus';
import { PgnExport } from './PgnExport';
import { ChatExport } from './ChatExport';
import { RoomToolbar } from './RoomToolbar';
import { BoardAppearanceSettings } from './BoardAppearanceSettings';
import { capturesFromFens } from '../utils/boardPlayers';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Bot, CircleStop, LogOut, Copy, Menu, X, MessageCircle, RefreshCw, RotateCcw, Undo2, UserPlus, UserSearch, Flag, Handshake, Trophy } from 'lucide-react';
import type { RealtimeClient } from '../utils/realtimeClient';
import { CLAIM_WAIT_MS, type AgentInvitePayload, type AgentRole, type GameEnd, type PlayerColor, type RoomChatMessage, type RoomStatePayload, type RoomUser, type TimeControl } from '../../shared/realtimeProtocol';
import { AgentInvitePanel } from './AgentInvitePanel';
import { UnreadBadge } from './UnreadBadge';
import { countUnread, readLastRead, rememberLastRead } from '../utils/unreadMessages';
import { getTabStorage } from '../utils/resumeToken';
import type { LiveClock } from '../utils/clock';
import { withRoom } from '../utils/roomLink';
import { PlayerClock } from './PlayerClock';
import { useMoveHighlights } from '../hooks/useMoveHighlights';
import type { LastMove } from '../utils/moveHighlights';
import { createTelemetry } from '../utils/telemetry';
import { useI18n } from '../i18n/I18nContext';
import { MediaPanel } from './game-room/MediaPanel';
import { ChatPanel } from './game-room/ChatPanel';
import { BoardPanel } from './game-room/BoardPanel';
import { MobileTurnStatus } from './MobileTurnStatus';
import { MobileQuickActionBar } from './MobileQuickActionBar';
import { MoveHistory, ReviewControls } from './MoveHistory';
import { useGameReview } from '../hooks/useGameReview';
import { useScreenWakeLock } from '../hooks/useScreenWakeLock';
import { replayFenHistory, type FenReplayCache } from '../utils/fenHistoryReplay';
import { useGameRoomRealtime } from './game-room/hooks/useGameRoomRealtime';
import { useGameRoomMoveHandlers } from './game-room/hooks/useGameRoomMoveHandlers';
import { GameResultModal } from './GameResultModal';
import { describeGameEnd, describeGameResult, formatGameResult, formatResultLine } from '../utils/gameResult';
import { BoardResultActions } from './BoardResultActions';
import { PromotionDialog } from './PromotionDialog';
import { RoomActionDialog } from './RoomActionDialog';
import { useGameRoomLayoutState } from './game-room/hooks/useGameRoomLayoutState';
import { useGameRoomChatScroll } from './game-room/hooks/useGameRoomChatScroll';
import type { PendingPromotion } from './game-room/hooks/useGameRoomMoveHandlers';
import type { PendingRoomAction } from './game-room/hooks/useGameRoomRealtime';
import { exhibitionStatus, roomStatusKey } from '../utils/roomStatus';
import { useHasPassed } from '../hooks/useHasPassed';

interface GameRoomProps {
  roomId: string;
  userName: string;
  /** Chosen by the player who opened the room. */
  timeControl?: TimeControl;
  /** The color given by the matchmaker. */
  matchedColor?: PlayerColor;
  /** The player opened the room for their AI agent, so the invite comes up by itself. */
  bringsAgent?: boolean;
  /** Given when the opponent was found by matching: leaves and looks for someone else. */
  onNewOpponent?: () => void;
  onLeave: () => void;
  isDark: boolean;
  isSoundEnabled: boolean;
  onToggleTheme: () => void;
  onToggleSound: () => void;
}

/** Enough for a long game in which an agent comments on every move. */
const MAX_CHAT_MESSAGES = 500;
/** From here on there is room for the board, the menu and the chat next to each other. */
const WIDE_LAYOUT = '(min-width: 1280px)';

export default function GameRoom({
  roomId,
  userName,
  timeControl,
  matchedColor,
  bringsAgent = false,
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
  const [lastReadMessageId, setLastReadMessageId] = useState(() => readLastRead(roomId, getTabStorage()));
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
  const [agentInvites, setAgentInvites] = useState<AgentInvitePayload[]>([]);
  // Two AI agents play each other, and everyone in the room watches.
  const [exhibition, setExhibition] = useState<NonNullable<RoomStatePayload['exhibition']> | null>(null);
  const [agentAwaited, setAgentAwaited] = useState(false);
  const [resignRequested, setResignRequested] = useState(false);
  const [leaveRequested, setLeaveRequested] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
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
  // Keep the screen on while the game is still being played.
  useScreenWakeLock(!isGameFinished);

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
      setStopRequested(false);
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

  // An AI agent cannot answer draw or restart requests, nor a call.
  const opponentIsAgent = !!myColor && users.some((user) => user.agent && user.color !== myColor);

  const {
    socket,
    premoveEpoch,
    opponentSeen,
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
    setAgentInvites,
    setExhibition,
    setAgentAwaited,
    opponentIsAgent,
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

  // What the agents say about their moves is half of the show, so on a wide screen it is there from the first one.
  const agents = useMemo(() => users.filter((user) => user.agent), [users]);
  const hasOpenedChat = useRef(false);
  const [isChatOpenedByPage, setIsChatOpenedByPage] = useState(false);
  useEffect(() => {
    if (!exhibition || agents.length === 0 || hasOpenedChat.current) return;
    hasOpenedChat.current = true;
    if (!showDesktopChat && window.matchMedia(WIDE_LAYOUT).matches) {
      setIsChatOpenedByPage(true);
      setShowDesktopChat(true);
    }
  }, [agents.length, exhibition, setShowDesktopChat, showDesktopChat]);

  const isChatOpen = isDesktopLayout ? showDesktopChat && !focused : showMobileChat;
  const latestMessageId = messages.at(-1)?.id ?? null;
  useEffect(() => {
    if (!isChatOpen || !latestMessageId) return;
    setLastReadMessageId(latestMessageId);
    rememberLastRead(roomId, latestMessageId, getTabStorage());
  }, [isChatOpen, latestMessageId, roomId]);
  // Blocking hides what others wrote, in the exported chat too.
  const visibleMessages = useMemo(
    () => (isOpponentBlocked ? messages.filter((message) => message.own) : messages),
    [isOpponentBlocked, messages],
  );
  const unreadCount = isChatOpen || isOpponentBlocked ? 0 : countUnread(messages, lastReadMessageId);
  const openChatLabel = unreadCount > 0 ? t('game.openChatUnread', { count: unreadCount }) : t('game.openChat');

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

  const isConnected = !!socket && socket.connectionState === 'connected';
  const canRequestRoomAction = !review.active && !!myColor && isConnected;

  const opponentPresent = !!myColor && users.some((user) => user.color && user.color !== myColor);
  const opponentMissing = !!clientId && !!myColor && !opponentPresent;
  const isMatched = !!onNewOpponent;
  const isGameStarted = positions.length > 1;
  // The room's link is for friends, not for a game between strangers.
  const canInvite = opponentMissing && !isMatched;
  // Agents play friends' games without a clock. Once seated they show as the opponent.
  const canInviteAgent = canInvite && !clock && !isGameFinished;
  const isHost = !!exhibition?.isHost;
  const canStopGame = isHost && isConnected && !isGameFinished && agents.length > 0;
  // Two agents can stop at any time, so their host keeps the invites at hand during the game.
  const showAgentInvite = canInviteAgent || (isHost && !isGameFinished && agentInvites.length > 0);
  const waitingFor = useMemo(
    () => (exhibition && !isGameFinished ? exhibitionStatus(users, game.turn()) : null),
    [exhibition, game, isGameFinished, users],
  );
  // The next game's invite asks for the same role. A reload keeps the role of a seat that is still reserved.
  const agentRole = useRef<AgentRole | undefined>(undefined);
  const inviteAgent = useCallback((role = agentRole.current) => {
    agentRole.current = role;
    socket?.emit('create-agent-invite', { role });
  }, [socket]);
  // On a phone the invite is in the menu, which makes way for the board once the agent is there.
  const agentInviteStep = useRef<'open' | 'close' | null>(bringsAgent ? 'open' : null);
  const areAgentsHere = opponentIsAgent || (!!exhibition && agents.length === 2);
  useEffect(() => {
    if (agentInviteStep.current === 'open' && canInviteAgent) {
      agentInviteStep.current = 'close';
      inviteAgent();
      setShowControls(true);
    } else if (agentInviteStep.current === 'close' && areAgentsHere) {
      agentInviteStep.current = null;
      setShowControls(isDesktopLayout);
    }
  }, [areAgentsHere, canInviteAgent, inviteAgent, isDesktopLayout, setShowControls]);
  const needsNewOpponent = isMatched && (opponentMissing || isGameFinished);
  // Giving up on a present opponent in mid-game takes resigning or leaving the room.
  const canReplaceOpponent = needsNewOpponent || !isGameStarted;
  const isAgentQuiet = opponentIsAgent && users.some((user) => user.agent && user.quiet);
  const isAwaitingQuietAgent = !isGameFinished && game.turn() !== myColor && isAgentQuiet;
  const canAskOpponent = canRequestRoomAction && !opponentIsAgent;
  // Swapping with an agent needs no consent, but the game must not have begun.
  const isAgentSeat = opponentIsAgent || agentAwaited;
  const canSwap = isAgentSeat ? canRequestRoomAction && !isGameStarted : canAskOpponent;
  // Nor does undo, which takes back the player's last move and the agent's reply.
  const canUndo = isAgentSeat
    ? canRequestRoomAction && !gameEnd && fenHistory.length > (game.turn() === myColor ? 2 : 1)
    : canAskOpponent;
  const undoneHistory = useRef<string[] | null>(null);
  const canRestart = exhibition
    ? isHost && isGameFinished && isConnected
    : canRequestRoomAction && !(isMatched && opponentMissing)
      && !(opponentIsAgent && isGameStarted && !isGameFinished);

  const handleResetGame = useCallback(() => {
    if (!canRestart || !socket) return;
    premove.cancel();
    socket.emit('request-reset');
    setPendingPromotion(null);
    setIsResultModalOpen(false);
  }, [canRestart, socket, premove.cancel]);

  const requestUndo = useCallback(() => {
    // An agent's player gets no second question, so a double tap must not take back another move.
    if (!canUndo || !socket || (isAgentSeat && undoneHistory.current === fenHistory)) {
      return;
    }
    undoneHistory.current = fenHistory;
    premove.cancel();
    socket.emit('request-undo');
  }, [canUndo, fenHistory, isAgentSeat, socket, premove.cancel]);

  const requestSwap = useCallback(() => {
    if (!canSwap || !socket) {
      return;
    }
    premove.cancel();
    socket.emit('request-swap');
  }, [canSwap, socket, premove.cancel]);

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
    if (canEndGame && !opponentIsAgent) socket?.emit('request-draw');
  }, [canEndGame, opponentIsAgent, socket]);

  const respondToResign = useCallback((confirmed: boolean) => {
    setResignRequested(false);
    if (confirmed && canEndGame) socket?.emit('resign');
  }, [canEndGame, socket]);

  const respondToStop = useCallback((confirmed: boolean) => {
    setStopRequested(false);
    if (confirmed && canStopGame) socket?.emit('stop-game');
  }, [canStopGame, socket]);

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
  const resultLine = useMemo(() => formatResultLine(gameResult, t), [gameResult, t]);

  const gameStatus = useMemo(() => {
    if (review.label) return review.label;
    // A finished game says who won and why.
    if (gameResult) return resultLine;
    const sideName = (color: PlayerColor) => t(color === 'w' ? 'common.white' : 'common.black');
    if (waitingFor) return t(waitingFor.key, waitingFor.color && { side: sideName(waitingFor.color) });
    if (game.isCheck()) return t('game.check');
    if (exhibition) return t('common.sideToMove', { side: sideName(game.turn()) });
    return t(
      roomStatusKey({ myColor, turn: game.turn(), started: isGameStarted, opponentMissing, opponentSeen, claim, isAwaitingQuietAgent, agentAwaited }),
      { minutes: CLAIM_WAIT_MS / 60_000 },
    );
  }, [agentAwaited, isAwaitingQuietAgent, claim, exhibition, game, gameResult, isGameStarted, resultLine, myColor, opponentMissing, opponentSeen, review.label, t, waitingFor]);

  const displayName = useCallback(
    (user: RoomUser | undefined) => user?.agent ? t('agent.label', { name: user.name }) : user?.name,
    [t],
  );
  const opponentName = useMemo(() => {
    const opponent = users.find((u) => {
      const isSelf = !!clientId && u.id === clientId;
      if (isSelf) return false;
      return (u.role ?? 'player') === 'player';
    });
    return displayName(opponent) || t('game.opponentFallback');
  }, [clientId, users, t, displayName]);

  const opponentIsCoach = users.some((user) => user.coach && user.color !== myColor);
  const emptyChatText = t(
    exhibition ? 'agent.emptyExhibitionChat' : opponentIsCoach ? 'agent.emptyCoachChat' : opponentIsAgent ? 'agent.emptyChat' : canInvite ? 'game.emptyChatState' : 'game.emptyChatGreeting',
  );
  // An agent reads the chat only while it keeps calling. After the game a coach does.
  const chatNotice = exhibition ? t('agent.audienceChat') : isGameFinished && !!myColor && (opponentIsAgent || agentAwaited)
    ? t(opponentIsCoach && !isAgentQuiet ? 'agent.reviewOpen' : 'agent.chatEnded')
    : isAgentQuiet ? t('agent.quiet') : undefined;
  const statusAlert = review.frame?.inCheck ?? game.isCheck();
  const players = useMemo(() => ({
    names: {
      w: displayName(users.find(user => user.color === 'w')) || t('common.white'),
      b: displayName(users.find(user => user.color === 'b')) || t('common.black'),
    },
    reviewLabel: review.label,
    reviewControls: review.end > 0 ? <ReviewControls review={review} /> : null,
    exitReview: isGameFinished || !myColor ? undefined : review.live,
    captures: review.frame?.captures ?? capturesFromFens(fenHistory),
    inCheck: statusAlert,
    finished: isGameFinished && !review.active,
    // Agents take their time. This tells the audience that the game goes on.
    thinking: !!exhibition && !isGameFinished && !waitingFor && !review.active,
    clocks: clock ? {
      w: <PlayerClock clock={clock} color="w" />,
      b: <PlayerClock clock={clock} color="b" />,
    } : undefined,
    clockRunning: !!clock?.snapshot.running,
    you: opponentMissing ? null : myColor,
    result: gameResult ? {
      winner: gameResult.winner,
      outcome: gameResult.outcome,
      text: resultLine,
      actions: (
        <BoardResultActions
          onShowResult={() => setIsResultModalOpen(true)}
          onRestart={canRestart ? handleResetGame : undefined}
          restartLabel={t('game.rematch')}
        />
      ),
    } : undefined,
  }), [users, t, fenHistory, review, statusAlert, isGameFinished, myColor, clock, opponentMissing, displayName,
    gameResult, resultLine, canRestart, handleResetGame, exhibition, waitingFor]);

  // Only the two players can call each other. Seats are unknown until the room has answered.
  const isSpectator = users.length > 0 && !myColor;
  const colorLabel = myColor === 'w' ? t('common.white') : myColor === 'b' ? t('common.black') : t('common.spectator');

  return (
    <PremoveContext.Provider value={premove.indicator}>
    <div data-board-focus={focused || undefined} className="relative flex h-dvh min-h-0 flex-col overflow-hidden text-[var(--text-primary)] md:h-dvh md:flex-row">
      {connectionBanner && (
        <div role="status" aria-live="polite" className="pointer-events-none fixed left-[calc(1rem+env(safe-area-inset-left))] top-[calc(1rem+env(safe-area-inset-top))] z-50">
          <span className="surface-panel-strong rounded-full px-3 py-1.5 text-xs font-semibold tracking-[0.02em] text-amber-700 dark:text-amber-300">
            {connectionBanner}
          </span>
        </div>
      )}
      {copyFeedback && (
        <div role="status" aria-live="polite" className="pointer-events-none fixed left-[calc(1rem+env(safe-area-inset-left))] top-[calc(3.5rem+env(safe-area-inset-top))] z-50">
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
            } : (canInviteAgent && agentAwaited && !isGameStarted) || (showAgentInvite && isHost && waitingFor) ? {
              key: 'invite-agent',
              icon: Bot,
              label: t('game.invite'),
              ariaLabel: t(isHost ? 'agent.exhibitionTitle' : 'agent.title'),
              onClick: () => setShowControls(true),
              primary: true,
            } : (canInvite && !isGameStarted) || exhibition ? {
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
              ariaLabel: t(isAgentSeat ? 'single.undoMove' : 'game.requestUndo'),
              onClick: requestUndo,
              disabled: !canUndo,
            },
            {
              key: 'chat',
              icon: MessageCircle,
              label: t('common.chat'),
              ariaLabel: openChatLabel,
              badge: unreadCount,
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
          {!isSpectator && !opponentIsAgent && <MediaPanel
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
          <header className="flex flex-col gap-3 px-4 py-3 md:order-1 md:shrink-0 md:border-b md:border-[var(--panel-border)] md:px-5 md:py-4">
            <div className="flex w-full items-center justify-between gap-3">
              <h1 className="title-serif text-2xl font-semibold leading-tight">{t('game.title')}</h1>
              <button
                ref={controlsCloseButtonRef}
                type="button"
                onClick={() => setShowControls(false)}
                className="icon-button shrink-0 md:hidden"
                title={t('common.hideControls')}
                aria-label={t('common.hideControls')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {!isMatched && (
              <div className="flex w-full items-center justify-between gap-2 text-sm">
                <span className="text-[var(--text-muted)]">{t('game.room')}</span>
                <span className="ml-auto font-mono font-bold tracking-[0.08em] text-[var(--text-primary)]">{roomId}</span>
                <button
                  type="button"
                  onClick={() => {
                    void copyRoomId();
                  }}
                  className="icon-button shrink-0"
                  title={t('game.copyRoomId')}
                  aria-label={t('game.copyRoomId')}
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => (onNewOpponent ? onNewOpponent() : void invite())}
              disabled={isMatched && !canReplaceOpponent}
              className={`${opponentMissing && !canClaimWin && !agentAwaited && (isMatched || !isGameStarted) ? 'button-accent' : 'button-neutral'} flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45`}
            >
              {isMatched
                ? <UserSearch aria-hidden="true" className="h-4 w-4" />
                : <UserPlus aria-hidden="true" className="h-4 w-4" />}
              <span>{t(isMatched ? 'game.newOpponent' : 'game.inviteOpponent')}</span>
            </button>
            {showAgentInvite && (
              <AgentInvitePanel
                roomId={roomId}
                invites={agentInvites}
                agents={agents}
                isSeatReserved={agentAwaited}
                onRequestInvite={() => inviteAgent()}
                onChooseRole={inviteAgent}
                onCancelInvite={() => socket?.emit('cancel-agent-invite')}
                onCopy={(text, copied, failed) => void copyText(text, copied, failed)}
              />
            )}
          </header>

          <div className="hidden min-h-32 px-5 pb-3 pt-3 md:order-3 md:flex md:flex-1 md:shrink-0">
            <MoveHistory
              review={review}
              moves={replayedHistory.moves}
              firstMoveNumber={replayedHistory.firstMoveNumber}
              startsWithBlack={replayedHistory.startsWithBlack}
            />
          </div>

          <div className="md:order-4 md:shrink-0">
            <div className="flex flex-col gap-3 border-t border-[var(--panel-border)] px-4 py-4 md:px-5">
              <div role="status" aria-live="polite" className={`flex w-full items-center justify-center gap-3 rounded-lg py-1 md:justify-start ${statusAlert ? 'status-alert bg-[var(--danger-soft)] px-2' : ''}`}>
                <div className={`h-3 w-3 shrink-0 rounded-full ${displayedFen.split(' ')[1] === 'w' ? 'border border-slate-500 bg-white' : 'border border-slate-500 bg-black'}`} />
                <span className="font-semibold">
                  {gameStatus}
                </span>
              </div>
              {canClaimWin && (
                <button
                  type="button"
                  onClick={claimWin}
                  className="button-accent flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors"
                >
                  <Trophy aria-hidden="true" className="h-4 w-4" />
                  <span>{t('game.claimWin')}</span>
                </button>
              )}
              <div className="text-center text-sm text-[var(--text-muted)] md:text-left">
                {t('game.playingAsLabel')} <strong className="text-[var(--text-primary)]">{colorLabel}</strong>
              </div>
              {isHost && !isGameFinished && (
                <button
                  type="button"
                  onClick={() => setStopRequested(true)}
                  disabled={!canStopGame}
                  className="button-neutral flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <CircleStop aria-hidden="true" className="h-4 w-4" />
                  {t('agent.stopGame')}
                </button>
              )}
              {!exhibition && <div className="grid grid-cols-4 gap-2">
                <button
                  type="button"
                  onClick={requestUndo}
                  disabled={!canUndo}
                  className="button-neutral action-tile"
                  title={t('single.undoMove')}
                  aria-label={t('single.undoMove')}
                >
                  <Undo2 aria-hidden="true" size={16} />
                  {t('single.undo')}
                </button>
                <button
                  type="button"
                  onClick={requestSwap}
                  disabled={!canSwap}
                  className="button-neutral action-tile"
                  title={t('single.swapColors')}
                  aria-label={t('single.swapColors')}
                >
                  <RefreshCw aria-hidden="true" size={16} />
                  {t('single.swap')}
                </button>
                <button
                  type="button"
                  onClick={offerDraw}
                  disabled={!canEndGame || opponentIsAgent}
                  className="button-neutral action-tile"
                >
                  <Handshake aria-hidden="true" size={16} />
                  {t('game.offerDraw')}
                </button>
                <button
                  type="button"
                  onClick={() => setResignRequested(true)}
                  disabled={!canEndGame}
                  className="button-neutral action-tile"
                >
                  <Flag aria-hidden="true" size={16} />
                  {t('game.resign')}
                </button>
              </div>}
              {(!exhibition || (isHost && isGameFinished)) && <button
                type="button"
                onClick={handleResetGame}
                disabled={!canRestart}
                className={`${isGameFinished ? 'button-accent' : 'button-neutral'} flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${resetPulse ? 'reset-feedback' : ''}`}
              >
                <RotateCcw aria-hidden="true" className="h-4 w-4" />
                {t(isGameFinished ? 'game.rematch' : 'single.resetGame')}
              </button>}
              <div className="settings-list">
                <BoardAppearanceSettings />
                <PgnExport
                  names={players.names}
                  startFen={fenHistory[0]}
                  endFen={game.fen()}
                  moves={replayedHistory.moves}
                  result={gameResult}
                />
                <ChatExport messages={visibleMessages} names={players.names} />
              </div>
              <RoomToolbar
                focusRef={entryRef}
                onFocus={() => { setShowControls(false); setFocused(true); }}
                isSoundEnabled={isSoundEnabled}
                onToggleSound={onToggleSound}
                isDark={isDark}
                onToggleTheme={onToggleTheme}
              />
              <button
                type="button"
                onClick={() => (leavingLoses ? setLeaveRequested(true) : onLeave())}
                className="button-danger flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors"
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
            notice={chatNotice}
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
        onClick={() => {
          setIsChatOpenedByPage(false);
          setShowDesktopChat((prev) => !prev);
        }}
        className="surface-panel-strong button-neutral fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] right-[calc(1.5rem+env(safe-area-inset-right))] z-40 hidden md:inline-flex min-h-12 min-w-12 items-center justify-center rounded-full p-3 shadow-xl transition-all duration-200 hover:scale-[1.03]"
        title={showDesktopChat ? t('game.closeChat') : openChatLabel}
        aria-label={showDesktopChat ? t('game.closeChat') : openChatLabel}
        aria-pressed={showDesktopChat}
      >
        <span className="relative">
          <MessageCircle className="w-6 h-6" />
          <UnreadBadge count={unreadCount} />
        </span>
      </button>

      {!focused && showDesktopChat && (
        <div className="surface-panel-strong hidden h-full w-[min(23rem,30vw)] shrink-0 flex-col overflow-hidden border-l border-[var(--panel-border)] md:flex">
          <ChatPanel
            messages={messages}
            emptyText={emptyChatText}
            notice={chatNotice}
            chatInput={chatInput}
            onChatInputChange={handleChatInputChange}
            onSendMessage={handleSendMessage}
            isBlocked={isOpponentBlocked}
            onToggleBlock={toggleBlock}
            takesFocus={!isChatOpenedByPage}
            messagesContainerRef={desktopMessagesContainerRef}
            messagesEndRef={desktopMessagesEndRef}
            onClose={() => setShowDesktopChat(false)}
          />
        </div>
      )}

      <MobileTurnStatus
        // The board shows the turn and the result, so the bar stays for spectators and an opponent who is missing or silent.
        announceOnly={(!!myColor || isGameFinished) && !opponentMissing && !isAwaitingQuietAgent}
        status={gameStatus}
        color={displayedFen.split(' ')[1] === 'b' ? 'b' : 'w'}
        alert={statusAlert}
        gameOver={isGameFinished}
      />

      <BoardPanel
        players={players}
        fen={displayedFen}
        playerColor={myColor}
        canDrag={!review.active && premove.canDrag}
        currentSquareStyles={review.frame?.squareStyles ?? premove.styles}
        onDrop={premove.onDrop}
        onSquareClick={premove.onSquareClick}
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

      {stopRequested && !pendingRoomAction && (
        <RoomActionDialog action="localStop" onRespond={respondToStop} />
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
