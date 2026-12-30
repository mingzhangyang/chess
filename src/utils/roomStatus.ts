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
}

/** The text that tells what an unfinished online game is waiting for, as a translation key. */
export function roomStatusKey({ myColor, turn, started, opponentMissing, opponentSeen }: RoomStatus): string {
  if (!myColor) return 'game.spectating';
  if (opponentMissing) return started || opponentSeen ? 'game.opponentOffline' : 'game.waitingForOpponent';
  if (!started) return myColor === 'w' ? 'game.startAsWhite' : 'game.startAsBlack';
  return turn === myColor ? 'game.yourTurn' : 'game.opponentTurn';
}
