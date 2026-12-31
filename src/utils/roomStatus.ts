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
  /** The opponent is an AI agent that has not called for a while. */
  agentQuiet?: boolean;
}

/** The text that tells what an unfinished online game is waiting for, as a translation key. */
export function roomStatusKey({ myColor, turn, started, opponentMissing, opponentSeen, claim, agentQuiet }: RoomStatus): string {
  if (!myColor) return 'game.spectating';
  if (opponentMissing && claim) return claim === 'now' ? 'game.claimNow' : 'game.claimLater';
  if (opponentMissing) return started || opponentSeen ? 'game.opponentOffline' : 'game.waitingForOpponent';
  if (agentQuiet && turn !== myColor) return 'agent.quiet';
  if (!started) return myColor === 'w' ? 'game.startAsWhite' : 'game.startAsBlack';
  return turn === myColor ? 'game.yourTurn' : 'game.opponentTurn';
}
