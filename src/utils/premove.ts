import type { Chess, Color, Square } from 'chess.js';

export interface Premove {
  readonly from: Square;
  readonly to: Square | null;
  readonly color: Color;
  readonly fen: string;
  readonly epoch: number;
}

// Occupancy, pins and check can change during the opponent's turn.
// Check only geometry here and require an actual legal move after their reply.
export function isPremoveTarget(game: Chess, from: Square, to: Square): boolean {
  const piece = game.get(from);
  if (!piece || piece.color === game.turn() || from === to) return false;
  const dx = Math.abs(to.charCodeAt(0) - from.charCodeAt(0));
  const dy = Math.abs(Number(to[1]) - Number(from[1]));
  switch (piece.type) {
    case 'p': {
      const forward = (Number(to[1]) - Number(from[1])) * (piece.color === 'w' ? 1 : -1);
      return (forward === 1 && dx <= 1)
        || (forward === 2 && dx === 0 && from[1] === (piece.color === 'w' ? '2' : '7'));
    }
    case 'n': return dx * dy === 2;
    case 'b': return dx === dy;
    case 'r': return !dx || !dy;
    case 'q': return dx === dy || !dx || !dy;
    case 'k': return Math.max(dx, dy) === 1
      || (dx === 2 && !dy && game.getCastlingRights(piece.color)[to[0] === 'g' ? 'k' : 'q']);
  }
}

export function resolvePremove(
  queued: Premove, game: Chess, color: Color | null, previousFen: string | undefined, epoch: number,
): 'wait' | 'play' | 'clear' {
  if (queued.color !== color || queued.epoch !== epoch) return 'clear';
  if (game.turn() !== color) return game.fen() === queued.fen ? 'wait' : 'clear';
  if (!queued.to || previousFen !== queued.fen) return 'clear';
  return game.moves({ square: queued.from, verbose: true }).some(move => move.to === queued.to)
    ? 'play' : 'clear';
}

interface SeatPosition {
  readonly color: Color | null;
  readonly history: readonly string[];
}

/** A premove depends only on the player's seat, the live FEN and the one before it. */
export function roomStateKeepsPremove(current: SeatPosition, next: SeatPosition): boolean {
  return current.color === next.color
    && current.history.at(-1) === next.history.at(-1)
    && current.history.at(-2) === next.history.at(-2);
}
