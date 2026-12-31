import type { PlayerColor } from '../../shared/realtimeProtocol';

interface RoomStatus {
  /** Null for spectators. */
  myColor: PlayerColor | null;
  turn: PlayerColor;
  /** Whether a move has been played. */
  started: boolean;
  opponentMissing: boolean;
  /** Whether the opponent has been in the room since this player entered it. */
  opponentSeen: boolean;
  /** Whether this player can claim the win over an absent opponent. */
  claim: 'later' | 'now' | null;
  /** It is the move of an AI agent that has not called for a while. */
  isAwaitingQuietAgent?: boolean;
  /** The free seat is reserved for an AI agent. */
  agentAwaited?: boolean;
}

/** The text that tells what an unfinished online game is waiting for, as a translation key. */
export function roomStatusKey({ myColor, turn, started, opponentMissing, opponentSeen, claim, isAwaitingQuietAgent, agentAwaited }: RoomStatus): string {
  if (!myColor) return agentAwaited ? 'agent.seatReserved' : 'game.spectating';
  if (opponentMissing && claim) return claim === 'now' ? 'game.claimNow' : 'game.claimLater';
  if (opponentMissing && agentAwaited && !started && !opponentSeen) return 'agent.awaited';
  if (opponentMissing) return started || opponentSeen ? 'game.opponentOffline' : 'game.waitingForOpponent';
  if (isAwaitingQuietAgent) return 'agent.quiet';
  if (!started) return myColor === 'w' ? 'game.startAsWhite' : 'game.startAsBlack';
  return turn === myColor ? 'game.yourTurn' : 'game.opponentTurn';
}
