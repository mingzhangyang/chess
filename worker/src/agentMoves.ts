import { Chess, type Move } from 'chess.js';
import { hasThreefoldRepetition } from '../../shared/gameRules';
import type { GameEnd, PlayerColor } from './types';

const UCI_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/i;

export type AgentMoveResult = { ok: true; nextFen: string; san: string } | { ok: false };

/**
 * Reads a move the way people and engines write it: SAN ("Nf3", "O-O",
 * "e8=Q+") or UCI ("g1f3", "e7e8q"). Only legal moves come back.
 */
export function resolveAgentMove(fen: string, text: unknown): AgentMoveResult {
  if (typeof text !== 'string') {
    return { ok: false };
  }
  const trimmed = text.trim().replace(/[!?]+$/, '');
  if (!trimmed || trimmed.length > 16) {
    return { ok: false };
  }
  const game = new Chess(fen);
  const uci = UCI_PATTERN.exec(trimmed);
  let move: Move | null = null;
  try {
    move = uci
      ? game.move({ from: uci[1].toLowerCase(), to: uci[2].toLowerCase(), promotion: uci[3]?.toLowerCase() })
      : game.move(trimmed.replace(/0/g, 'O'));
  } catch {
    return { ok: false };
  }
  return move ? { ok: true, nextFen: game.fen(), san: move.san } : { ok: false };
}

export function legalSanMoves(fen: string): string[] {
  return new Chess(fen).moves();
}

/** The move that leads from one position to the next, in SAN, or null if none does. */
function sanBetween(fen: string, nextFen: string): string | null {
  const game = new Chess(fen);
  const target = nextFen.split(' ').slice(0, 4).join(' ');
  for (const move of game.moves({ verbose: true })) {
    game.move(move);
    const reached = game.fen().split(' ').slice(0, 4).join(' ');
    game.undo();
    if (reached === target) {
      return move.san;
    }
  }
  return null;
}

/** The game so far in SAN, e.g. "1. e4 e5 2. Nf3". */
export function movesText(fenHistory: readonly string[]): string {
  const parts: string[] = [];
  for (let i = 1; i < fenHistory.length; i += 1) {
    const before = fenHistory[i - 1];
    const san = sanBetween(before, fenHistory[i]) ?? '?';
    const [, turn, , , , fullMove] = before.split(' ');
    if (turn === 'w') {
      parts.push(`${fullMove}. ${san}`);
    } else {
      parts.push(i === 1 ? `${fullMove}... ${san}` : san);
    }
  }
  return parts.join(' ');
}

export function lastMoveSan(fenHistory: readonly string[]): string | null {
  return fenHistory.length > 1 ? sanBetween(fenHistory[fenHistory.length - 2], fenHistory[fenHistory.length - 1]) : null;
}

export interface AgentGameEnding {
  winner: PlayerColor | null;
  reason: GameEnd['reason'] | 'checkmate' | 'stalemate' | 'insufficient-material' | 'threefold-repetition' | 'fifty-move-rule';
}

/** How the game ended, or null while it goes on. `result` is the ending the room recorded. */
export function describeEnding(fen: string, fenHistory: readonly string[], result: GameEnd | undefined): AgentGameEnding | null {
  if (result) {
    return result;
  }
  const game = new Chess(fen);
  if (game.isCheckmate()) {
    return { winner: game.turn() === 'w' ? 'b' : 'w', reason: 'checkmate' };
  }
  if (game.isStalemate()) {
    return { winner: null, reason: 'stalemate' };
  }
  if (game.isInsufficientMaterial()) {
    return { winner: null, reason: 'insufficient-material' };
  }
  if (hasThreefoldRepetition(fen, fenHistory)) {
    return { winner: null, reason: 'threefold-repetition' };
  }
  if (game.isDrawByFiftyMoves()) {
    return { winner: null, reason: 'fifty-move-rule' };
  }
  return null;
}
