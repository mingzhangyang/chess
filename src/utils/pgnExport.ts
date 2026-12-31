import { Chess } from 'chess.js';
import type { GameResult, PlayerColor } from './gameResult';

export interface PgnInput {
  names: Record<PlayerColor, string>;
  startFen?: string;
  endFen: string;
  moves: readonly string[];
  result: GameResult | null;
}

// chess.js writes header strings verbatim. Keep each name inside its PGN tag.
function tagValue(name: string): string {
  return name.replace(/[\ud800-\udfff]/gu, '\ufffd')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').trim()
    .replace(/["\\]/g, '\\$&') || '?';
}

export function buildPgn({ names, startFen, endFen, moves, result }: PgnInput): string {
  // Reconstruct only on demand and never mutate the live game's headers or history.
  const replay = new Chess(startFen);
  for (const move of moves) replay.move(move, { strict: true });
  if (replay.fen() !== endFen) throw new Error('Incomplete move history');

  replay.setHeader('White', tagValue(names.w));
  replay.setHeader('Black', tagValue(names.b));
  replay.setHeader('Result', !result || result.outcome === 'stopped' ? '*' : result.winner === 'w' ? '1-0' : result.winner === 'b' ? '0-1' : '1/2-1/2');
  // chess.js omits the blank header separator for empty games.
  if (!moves.length) return replay.pgn().replace(/\n +(?=\S+$)/, '\n\n');
  // Normalize chess.js's "17. ... " to standard black-to-move numbering.
  return replay.pgn({ maxWidth: 76 }).replace(/^(\d+)\. \.\.\. /m, '$1... ').trimEnd();
}
