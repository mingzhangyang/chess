import { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import type React from 'react';
import type { AgentInvitePayload, GameEnd, PlayerColor, RoomActionType, RoomChatMessage, RoomStatePayload, RoomUser, TimeControl } from '../../../../shared/realtimeProtocol';
import { useRoomConnection } from '../../../hooks/useRoomConnection';
import { useRtcSession } from '../../../hooks/useRtcSession';
import { addAgentInvite } from '../../../utils/agentInvites';
import { appendFenHistory } from '../../../utils/fenHistoryReplay';
import { mergeChatHistory } from '../../../utils/chatHistory';
import { roomStateKeepsPremove } from '../../../utils/premove';
import { deriveLastMoveFromFen, deriveMoveFromFen } from '../../../utils/lastMove';
import { captureSoundDelay, getMoveSoundKind, playMoveSound } from '../../../utils/moveSound';
import type { LastMove } from '../../../utils/moveHighlights';
import type { LiveClock } from '../../../utils/clock';
import type { RealtimeClient } from '../../../utils/realtimeClient';
import { getResumeToken } from '../../../utils/resumeToken';

interface PendingMove {
  requestId: string;
  previousFen: string;
  optimisticFen: string;
  lastMove: LastMove;
}

export interface PendingRoomAction {
  requestId: string;
  action: RoomActionType;
  requesterName: string;
}

const AWAITING_APPROVAL: Record<RoomActionType, string> = {
  undo: 'game.awaitingUndoApproval',
  swap: 'game.awaitingSwapApproval',
  reset: 'game.awaitingResetApproval',
  draw: 'game.awaitingDrawApproval',
};

const REQUEST_REJECTED: Record<RoomActionType, string> = {
  undo: 'game.undoRequestRejected',
  swap: 'game.swapRequestRejected',
  reset: 'game.resetRequestRejected',
  draw: 'game.drawRequestRejected',
};

/** Longer than the server waits for its relay provider. */
const ICE_SERVERS_TIMEOUT_MS = 4_000;

interface Telemetry {
  info: (name: string, data?: Record<string, unknown>) => void;
  warn: (name: string, data?: Record<string, unknown>) => void;
  error: (name: string, data?: Record<string, unknown>) => void;
}

type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

interface UseGameRoomRealtimeParams {
  roomId: string;
  userName: string;
  timeControl?: TimeControl;
  /** The color given by the matchmaker. */
  matchedColor?: PlayerColor;
  isOpponentBlocked: boolean;
  myColor: 'w' | 'b' | null;
  t: TranslateFn;
  telemetry: Telemetry;
  maxChatMessages: number;
  gameRef: React.MutableRefObject<Chess>;
  fenHistoryRef: React.MutableRefObject<string[]>;
  clientIdRef: React.MutableRefObject<string | null>;
  socketRef: React.MutableRefObject<RealtimeClient | null>;
  pendingMoveRef: React.MutableRefObject<PendingMove | null>;
  resetFeedbackTimerRef: React.MutableRefObject<number | null>;
  chatAutoScrollRef: React.MutableRefObject<boolean>;
  clearInvalidMoveHighlight: () => void;
  isChatNearBottom: () => boolean;
  setClientId: React.Dispatch<React.SetStateAction<string | null>>;
  setMyColor: React.Dispatch<React.SetStateAction<'w' | 'b' | null>>;
  setUsers: React.Dispatch<React.SetStateAction<RoomUser[]>>;
  setMessages: React.Dispatch<React.SetStateAction<RoomChatMessage[]>>;
  setGame: React.Dispatch<React.SetStateAction<Chess>>;
  setFenHistory: React.Dispatch<React.SetStateAction<string[]>>;
  setLastMove: React.Dispatch<React.SetStateAction<LastMove | null>>;
  setMoveFrom: React.Dispatch<React.SetStateAction<string | null>>;
  setConnectionBanner: React.Dispatch<React.SetStateAction<string | null>>;
  setResetPulse: React.Dispatch<React.SetStateAction<boolean>>;
  setPendingRoomAction: React.Dispatch<React.SetStateAction<PendingRoomAction | null>>;
  setClock: React.Dispatch<React.SetStateAction<LiveClock | null>>;
  setGameEnd: React.Dispatch<React.SetStateAction<GameEnd | null>>;
  /** When the win over an absent opponent can be claimed (`performance.now()`). */
  setClaimableAt: React.Dispatch<React.SetStateAction<number | null>>;
  /** The seats this person reserved for their AI agents. */
  setAgentInvites: React.Dispatch<React.SetStateAction<AgentInvitePayload[]>>;
  setExhibition: React.Dispatch<React.SetStateAction<NonNullable<RoomStatePayload['exhibition']> | null>>;
  setAgentAwaited: React.Dispatch<React.SetStateAction<boolean>>;
  opponentIsAgent: boolean;
}

interface UseGameRoomRealtimeResult {
  premoveEpoch: number;
  /** Whether the opponent has been in the room since this player entered it. */
  opponentSeen: boolean;
  socket: RealtimeClient | null;
  remoteStream: MediaStream | null;
  isMediaEnabled: boolean;
  localVideoRef: React.RefObject<HTMLVideoElement | null>;
  remoteVideoRef: React.RefObject<HTMLVideoElement | null>;
  isMicOn: boolean;
  isVideoOn: boolean;
  toggleMic: () => void;
  toggleVideo: () => void;
  enableMedia: () => void;
  respondToRoomAction: (accept: boolean) => void;
}

function loadFen(fen: string): Chess | null {
  const nextGame = new Chess();
  try {
    nextGame.load(fen);
    return nextGame;
  } catch {
    return null;
  }
}

function shouldInitiatePeer(localId: string | null, remoteId: string): boolean {
  return !!localId && localId < remoteId;
}

export function useGameRoomRealtime({
  roomId,
  userName,
  timeControl,
  matchedColor,
  isOpponentBlocked,
  myColor,
  t,
  telemetry,
  maxChatMessages,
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
}: UseGameRoomRealtimeParams): UseGameRoomRealtimeResult {
  // Disconnects, resets and room actions invalidate even if the FEN later matches.
  const [premoveEpoch, setPremoveEpoch] = useState(0);
  const invalidatePremove = () => setPremoveEpoch(value => value + 1);
  // Noted on arrival: when the page is busy, someone can come and go between two renders.
  const [opponentSeen, setOpponentSeen] = useState(false);
  // onRoomState's payload shadows myColor.
  const currentColor = myColor;
  const pendingRoomActionRef = useRef<PendingRoomAction | null>(null);
  const gameEndedRef = useRef(false);
  const isRejoiningRef = useRef(false);
  const iceServersWaiterRef = useRef<((servers: RTCIceServer[]) => void) | null>(null);
  const loadIceServers = useCallback(() => new Promise<RTCIceServer[]>((resolve) => {
    iceServersWaiterRef.current = resolve;
    window.setTimeout(() => resolve([]), ICE_SERVERS_TIMEOUT_MS);
    socketRef.current?.emit('request-ice-servers');
  }), [socketRef]);
  const {
    remoteStream,
    isMediaEnabled,
    localVideoRef,
    remoteVideoRef,
    isMicOn,
    isVideoOn,
    toggleMic,
    toggleVideo,
    enableMedia,
    handleUserJoined,
    handleUserLeft,
    handleOffer,
    handleAnswer,
    handleIceCandidate,
  } = useRtcSession({
    roomId,
    userName,
    // An agent sees and hears nothing, so the camera goes off when one sits down.
    canUseMedia: myColor !== null && !opponentIsAgent,
    isRemoteHidden: isOpponentBlocked,
    loadIceServers,
    onMediaError: (error) => {
      telemetry.error('local-media-failed', { error: String(error) });
      setConnectionBanner(t('game.mediaUnavailable'));
    },
    onIceCandidateError: (error) => {
      telemetry.warn('ice-candidate-error', { error: String(error) });
    },
    onIceConfigWarning: ({ missingTurn, totalServers }) => {
      if (missingTurn) {
        telemetry.warn('turn-server-missing', { totalServers });
      }
    },
  });

  const socket = useRoomConnection({
    roomId,
    handlers: {
      onConnect: ({ socket: activeSocket, recovered }) => {
        socketRef.current = activeSocket;
        const id = activeSocket.id ?? null;
        clientIdRef.current = id;
        setClientId(id);
        isRejoiningRef.current = recovered;
        setConnectionBanner(recovered ? t('game.reconnected') : null);
        telemetry.info('socket-connected', { recovered });
        activeSocket.emit('join-room', {
          userName,
          supportsResetApproval: true,
          supportsAbandonment: true,
          resumeToken: getResumeToken(roomId),
          timeControl,
          color: matchedColor,
        });
      },
      onConnected: ({ id }) => {
        clientIdRef.current = id;
        setClientId(id);
      },
      onReconnecting: ({ attempt, delayMs }) => {
        setConnectionBanner(
          t('game.reconnecting', {
            attempt,
            seconds: Math.ceil(delayMs / 1000),
          }),
        );
      },
      onTransportFallback: ({ index, total }) => {
        setConnectionBanner(t('game.transportFallback', { index, total }));
        telemetry.warn('socket-transport-fallback', { index, total });
      },
      onUnavailable: ({ attempts }) => {
        setConnectionBanner(t('game.unavailable'));
        telemetry.error('socket-unavailable', { attempts });
      },
      onClosedByRoom: ({ reason }) => {
        setConnectionBanner(t(reason === 'replaced' ? 'game.openedElsewhere' : 'game.roomFull'));
        telemetry.warn('socket-closed-by-room', { reason });
      },
      onDisconnect: ({ reason }) => {
        invalidatePremove();
        if (reason === 'manual') {
          socketRef.current = null;
        }
        clientIdRef.current = null;
        pendingRoomActionRef.current = null;
        setPendingRoomAction(null);
        setClientId(null);
        if (reason !== 'manual') {
          setConnectionBanner(t('game.disconnected'));
        }
      },
      onRoomState: ({ users: roomUsers, fen, fenHistory, clock, result, claimInMs, agentAwaited, exhibition, myColor }) => {
        setUsers(roomUsers);
        if (myColor && roomUsers.some((user) => user.color && user.color !== myColor)) setOpponentSeen(true);
        setClock(clock ? { snapshot: clock, receivedAt: performance.now() } : null);
        setGameEnd(result ?? null);
        setAgentAwaited(!!agentAwaited);
        setExhibition(exhibition ?? null);
        // The agent has come, or the invite is over. The host of two agents may need theirs again.
        if (!agentAwaited && !exhibition?.isHost) setAgentInvites([]);
        setClaimableAt(claimInMs === undefined ? null : performance.now() + claimInMs);
        // Silent when joining a game that is already over.
        if (result && !gameEndedRef.current && fenHistoryRef.current.length > 0) {
          playMoveSound('game-over');
        }
        gameEndedRef.current = !!result;
        const syncedHistory = fenHistory?.at(-1) === fen ? fenHistory : [fen];
        // Also sent to everyone when any user joins or leaves.
        if (!roomStateKeepsPremove(
          { color: currentColor, history: fenHistoryRef.current },
          { color: myColor, history: syncedHistory },
        )) invalidatePremove();
        setMyColor(myColor);
        const syncedGame = loadFen(fen);
        if (syncedGame) {
          const previousFen = syncedHistory.at(-2);
          const before = previousFen ? loadFen(previousFen) : null;
          setLastMove(before ? deriveLastMoveFromFen(before, fen) : null);
          setGame(syncedGame);
          fenHistoryRef.current = syncedHistory;
          setFenHistory(syncedHistory);
        } else {
          telemetry.warn('invalid-room-fen', { fen });
        }
        setMoveFrom(null);
        clearInvalidMoveHighlight();
        // The last connection took a move with it, or only the answer to one. Play
        // the move again if the room still waits for it.
        const unansweredMove = isRejoiningRef.current ? pendingMoveRef.current : null;
        isRejoiningRef.current = false;
        pendingMoveRef.current = null;
        if (unansweredMove && !result && syncedGame?.turn() === myColor && syncedGame.fen() === unansweredMove.previousFen) {
          const { requestId, optimisticFen, lastMove } = unansweredMove;
          pendingMoveRef.current = unansweredMove;
          setGame(new Chess(optimisticFen));
          setLastMove(lastMove);
          socketRef.current?.emit('chess-move', { requestId, fen: optimisticFen });
        }
        setConnectionBanner(null);
        for (const user of roomUsers) {
          if (user.role === 'player' && !user.agent && user.id !== clientIdRef.current) {
            handleUserJoined({
              socket: socketRef.current,
              userId: user.id,
              role: user.role,
              isInitiator: shouldInitiatePeer(clientIdRef.current, user.id),
            });
          }
        }
      },
      onSeatUpdated: ({ myColor }) => {
        invalidatePremove();
        setMyColor(myColor);
      },
      onUserJoined: (user) => {
        setUsers((prev) => [...prev, user]);
        handleUserJoined({
          socket: socketRef.current,
          userId: user.id,
          role: user.role,
          isInitiator: shouldInitiatePeer(clientIdRef.current, user.id),
        });
      },
      onUserLeft: (userId) => {
        setUsers((prev) => prev.filter((u) => u.id !== userId));
        handleUserLeft(userId);
      },
      onChatMessage: (msg) => {
        chatAutoScrollRef.current = isChatNearBottom();
        // Remember this now: a reconnect gives this client a new id.
        const message = { ...msg, own: msg.senderId === clientIdRef.current };
        setMessages((prev) => [...prev, message].slice(-maxChatMessages));
      },
      onChatHistory: ({ messages: history }) => {
        chatAutoScrollRef.current = isChatNearBottom();
        setMessages((prev) => mergeChatHistory(prev, history).slice(-maxChatMessages));
      },
      onMoveAccepted: ({ requestId, fen }) => {
        const pendingMove = pendingMoveRef.current;
        if (!pendingMove || pendingMove.requestId !== requestId) {
          return;
        }
        pendingMoveRef.current = null;
        const syncedGame = loadFen(fen);
        if (syncedGame) {
          setLastMove(fen === pendingMove.optimisticFen ? pendingMove.lastMove : deriveLastMoveFromFen(gameRef.current, fen));
          setGame(syncedGame);
        }
      },
      onMoveRejected: ({ requestId, code, fen }) => {
        invalidatePremove();
        const pendingMove = pendingMoveRef.current;
        if (!pendingMove || pendingMove.requestId !== requestId) {
          return;
        }
        pendingMoveRef.current = null;
        const syncedGame = loadFen(fen);
        if (syncedGame) {
          setLastMove(deriveLastMoveFromFen(gameRef.current, fen));
          setGame(syncedGame);
        }
        setMoveFrom(null);
        clearInvalidMoveHighlight();
        telemetry.warn('move-rejected', { code });
      },
      onChessMove: ({ fen, previousFen, clock, actorId }) => {
        if (clock) setClock({ snapshot: clock, receivedAt: performance.now() });
        const syncedGame = loadFen(fen);
        if (!syncedGame) return;

        // The worker broadcasts the authoritative previous FEN, so an
        // opponent's capture can be recognized even when our state is stale.
        const before = previousFen ? loadFen(previousFen) : gameRef.current;
        const playedMove = before ? deriveMoveFromFen(before, fen) : null;
        const detectedLastMove = playedMove
          ? { from: playedMove.from, to: playedMove.to }
          : deriveLastMoveFromFen(gameRef.current, fen);
        if (pendingMoveRef.current) {
          const pendingMove = pendingMoveRef.current;
          pendingMoveRef.current = null;
          setLastMove(fen === pendingMove.optimisticFen ? pendingMove.lastMove : detectedLastMove);
        } else {
          setLastMove(detectedLastMove);
        }

        const nextHistory = appendFenHistory(fenHistoryRef.current, previousFen, fen);
        fenHistoryRef.current = nextHistory;
        if (playedMove && (!clientIdRef.current || actorId !== clientIdRef.current)) {
          // Local optimistic moves have already sounded. Never replay
          // their server broadcast, including an end-of-game broadcast.
          playMoveSound(getMoveSoundKind(syncedGame, playedMove, nextHistory), captureSoundDelay(playedMove));
        }
        setGame(syncedGame);
        setFenHistory(nextHistory);
      },
      onResetGame: () => {
        invalidatePremove();
        pendingMoveRef.current = null;
        // The room's state follows and says who is here for the new game.
        setOpponentSeen(false);
        const initialGame = new Chess();
        fenHistoryRef.current = [initialGame.fen()];
        setGame(initialGame);
        setFenHistory(fenHistoryRef.current);
        setMoveFrom(null);
        setLastMove(null);
        clearInvalidMoveHighlight();
        setResetPulse(true);
        if (resetFeedbackTimerRef.current) {
          window.clearTimeout(resetFeedbackTimerRef.current);
        }
        resetFeedbackTimerRef.current = window.setTimeout(() => setResetPulse(false), 260);
      },
      onActionRequested: (payload) => {
        invalidatePremove();
        if (payload.requesterId === clientIdRef.current) {
          setConnectionBanner(t(AWAITING_APPROVAL[payload.action]));
          return;
        }

        const pendingAction = {
          requestId: payload.requestId,
          action: payload.action,
          requesterName: payload.requesterName,
        } satisfies PendingRoomAction;
        pendingRoomActionRef.current = pendingAction;
        setPendingRoomAction(pendingAction);
      },
      onActionResolved: (payload) => {
        if (pendingRoomActionRef.current?.requestId === payload.requestId) {
          pendingRoomActionRef.current = null;
          setPendingRoomAction(null);
        }
        if (payload.accepted) {
          setConnectionBanner(null);
          return;
        }
        setConnectionBanner(t(REQUEST_REJECTED[payload.action]));
      },
      onOffer: async (payload) => {
        try {
          await handleOffer(socketRef.current, payload);
        } catch (error) {
          telemetry.error('offer-handling-failed', { error: String(error) });
        }
      },
      onAnswer: async (payload) => {
        try {
          await handleAnswer(payload);
        } catch (error) {
          telemetry.error('answer-handling-failed', { error: String(error) });
        }
      },
      onIceCandidate: async (payload) => {
        try {
          await handleIceCandidate(payload);
        } catch (error) {
          telemetry.warn('ice-candidate-handling-failed', { error: String(error) });
        }
      },
      onIceServers: ({ iceServers }) => {
        iceServersWaiterRef.current?.(iceServers);
      },
      onAgentInvite: (invite) => {
        setAgentInvites((prev) => addAgentInvite(prev, invite));
      },
      onError: (payload) => {
        telemetry.warn('realtime-error', { code: payload.code });
        // The opponent came back at the last moment, which the room state shows.
        if (payload.code === 'cannot-claim-win') return;
        if (payload.code === 'agent-invite-unavailable') {
          setConnectionBanner(t('agent.unavailable'));
          return;
        }
        setConnectionBanner(payload.code === 'reset-update-required'
          ? t('game.resetUpdateRequired')
          : t('game.serverError', { code: payload.code }));
      },
    },
  });

  useEffect(() => {
    socketRef.current = socket;
    return () => {
      socketRef.current = null;
    };
  }, [socket, socketRef]);

  const respondToRoomAction = useCallback((accept: boolean) => {
    const pendingAction = pendingRoomActionRef.current;
    if (!pendingAction) {
      return;
    }
    socketRef.current?.emit('action-response', {
      requestId: pendingAction.requestId,
      accept,
    });
    pendingRoomActionRef.current = null;
    setPendingRoomAction(null);
  }, [setPendingRoomAction, socketRef]);

  return {
    premoveEpoch,
    opponentSeen,
    socket,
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
  };
}
