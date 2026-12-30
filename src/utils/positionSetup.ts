import { Chess, validateFen, type Color, type Square } from 'chess.js';

/** A piece as react-chessboard names it: colour then type, as in `wK` or `bP`. */
export type PieceCode = `${Color}${'P' | 'N' | 'B' | 'R' | 'Q' | 'K'}`;

export interface PositionSetup {
  pieces: Partial<Record<Square, PieceCode>>;
  turn: Color;
  /** The castling the player allows; only what the pieces still permit reaches the FEN. */
  castling: string;
  enPassant: string;
  halfmove: number;
  fullmove: number;
}

export type SetupError = 'whiteKing' | 'blackKing' | 'pawnRank' | 'opponentInCheck' | 'invalid';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const PIECE_CODES: readonly PieceCode[] = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
const FILES = 'abcdefgh';
// Each right, with where its king and rook must stand.
const CASTLING = [
  { right: 'K', king: 'e1', rook: 'h1', color: 'w' },
  { right: 'Q', king: 'e1', rook: 'a1', color: 'w' },
  { right: 'k', king: 'e8', rook: 'h8', color: 'b' },
  { right: 'q', king: 'e8', rook: 'a8', color: 'b' },
] as const;
export const CASTLING_RIGHTS = CASTLING.map(({ right }) => right);

const toCode = (letter: string): PieceCode =>
  `${letter === letter.toUpperCase() ? 'w' : 'b'}${letter.toUpperCase()}` as PieceCode;
const toLetter = (code: PieceCode): string => (code[0] === 'w' ? code[1] : code[1].toLowerCase());

/** Reads a FEN without judging it. Null when the board part cannot be read at all. */
export function parseSetup(fen: string): PositionSetup | null {
  const [board = '', turn = 'w', castling = '-', enPassant = '-', halfmove = '0', fullmove = '1'] = fen.trim().split(/\s+/);
  const ranks = board.split('/');
  if (ranks.length !== 8) return null;
  const pieces: PositionSetup['pieces'] = {};
  for (let rankIndex = 0; rankIndex < 8; rankIndex++) {
    let file = 0;
    for (const char of ranks[rankIndex]) {
      if (/[1-8]/.test(char)) {
        file += Number(char);
      } else if (/[pnbrqk]/i.test(char) && file < 8) {
        pieces[`${FILES[file]}${8 - rankIndex}` as Square] = toCode(char);
        file += 1;
      } else {
        return null;
      }
    }
    if (file !== 8) return null;
  }
  return {
    pieces,
    turn: turn === 'b' ? 'b' : 'w',
    castling: castling.replace(/[^KQkq]/g, ''),
    enPassant: /^[a-h][36]$/.test(enPassant) ? enPassant : '-',
    halfmove: Math.max(0, Number.parseInt(halfmove, 10) || 0),
    fullmove: Math.max(1, Number.parseInt(fullmove, 10) || 1),
  };
}

/** The castling rights the kings and rooks still allow, as `KQkq`. */
export function possibleCastling(pieces: PositionSetup['pieces']): string {
  return CASTLING
    .filter(({ king, rook, color }) => pieces[king] === `${color}K` && pieces[rook] === `${color}R`)
    .map(({ right }) => right)
    .join('');
}

export function setupToFen(setup: PositionSetup): string {
  const ranks: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    let row = '';
    let empty = 0;
    for (const file of FILES) {
      const piece = setup.pieces[`${file}${rank}` as Square];
      if (piece) {
        row += `${empty || ''}${toLetter(piece)}`;
        empty = 0;
      } else {
        empty += 1;
      }
    }
    ranks.push(row + (empty || ''));
  }
  const possible = possibleCastling(setup.pieces);
  const castling = CASTLING_RIGHTS.filter((right) => setup.castling.includes(right) && possible.includes(right)).join('');
  return [ranks.join('/'), setup.turn, castling || '-', setup.enPassant, setup.halfmove, setup.fullmove].join(' ');
}

// Any change to the board makes a fresh position: no en passant, counters from the start.
const fresh = (setup: PositionSetup, pieces: PositionSetup['pieces']): PositionSetup =>
  ({ ...setup, pieces, enPassant: '-', halfmove: 0, fullmove: 1 });

/** Puts `piece` on `square`, or empties it when `piece` is null. */
export function placePiece(setup: PositionSetup, square: Square, piece: PieceCode | null): PositionSetup {
  const pieces = { ...setup.pieces };
  if (piece) pieces[square] = piece;
  else delete pieces[square];
  return fresh(setup, pieces);
}

/** Moves a piece; a drop off the board (`to` null) removes it. */
export function movePiece(setup: PositionSetup, from: Square, to: Square | null): PositionSetup {
  const piece = setup.pieces[from];
  if (!piece || from === to) return setup;
  const pieces = { ...setup.pieces };
  delete pieces[from];
  if (to) pieces[to] = piece;
  return fresh(setup, pieces);
}

export const withTurn = (setup: PositionSetup, turn: Color): PositionSetup => ({ ...setup, turn, enPassant: '-' });

export function toggleCastling(setup: PositionSetup, right: string): PositionSetup {
  const castling = setup.castling.includes(right) ? setup.castling.replace(right, '') : setup.castling + right;
  return { ...setup, castling };
}

/** Why the position cannot be played, or null when it can. */
export function setupError(fen: string): SetupError | null {
  const setup = parseSetup(fen);
  if (!setup) return 'invalid';
  const pieces = Object.values(setup.pieces);
  if (pieces.filter((piece) => piece === 'wK').length !== 1) return 'whiteKing';
  if (pieces.filter((piece) => piece === 'bK').length !== 1) return 'blackKing';
  if (Object.entries(setup.pieces).some(([square, piece]) => piece?.[1] === 'P' && /[18]$/.test(square))) return 'pawnRank';
  if (!validateFen(fen).ok) return 'invalid';
  try {
    const game = new Chess(fen);
    const waiting: Color = setup.turn === 'w' ? 'b' : 'w';
    const king = (Object.entries(setup.pieces) as [Square, PieceCode][]).find(([, piece]) => piece === `${waiting}K`)![0];
    // The side that just moved cannot have left its own king in check.
    if (game.isAttacked(king, setup.turn)) return 'opponentInCheck';
  } catch {
    return 'invalid';
  }
  return null;
}
