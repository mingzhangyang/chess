import type { Chess } from 'chess.js';
import { MAX_MOVES, moveCaptured, moveCodeToSan, movePromotion, moveTo } from './independent/moveCode';
import { PIECE_VALUES, TYPE_LETTERS } from './evaluationTables';
import { SearchPosition } from './searchPosition';

// Easy should play imperfectly, not choose among moves that hang a queen or
// other piece for almost no compensation. Allow small (up to 1.5 pawn) losses.
export const EASY_MAX_IMMEDIATE_LOSS = 150;

const VALUE_BY_TYPE = TYPE_LETTERS.map((letter) => (letter ? PIECE_VALUES[letter] : 0));

/** Legal moves of `position` (moveCode.ts); its captures and promotions only with `tacticalOnly`. */
const legalMoves = (position: SearchPosition, tacticalOnly = false): number[] => {
  const buffer = new Int32Array(MAX_MOVES);
  return Array.from(buffer.subarray(0, position.generateMoveCodes(buffer, tacticalOnly)));
};

const moveMaterialGain = (move: number): number =>
  VALUE_BY_TYPE[moveCaptured(move)] + (movePromotion(move) ? VALUE_BY_TYPE[movePromotion(move)] - PIECE_VALUES.p : 0);

/**
 * Worst material swing after a candidate move and one legal opponent tactical
 * reply. Credit only immediate *legal* recaptures on the captured square, so
 * defended queen trades are allowed but pinned or absent defenders do not
 * make a hanging queen look safe. This is a safety floor, not a full search.
 */
export const scoreEasyMoveSafety = (position: SearchPosition, candidate: number): number => {
  const gain = moveMaterialGain(candidate);
  let worstSwing = gain;
  position.makeMoveCode(candidate);
  for (const reply of legalMoves(position, true)) {
    let swing = gain - moveMaterialGain(reply);
    if (swing >= worstSwing) continue;
    // Small losses cannot disqualify a move, so only larger ones look for a recapture.
    if (swing < -EASY_MAX_IMMEDIATE_LOSS) {
      position.makeMoveCode(reply);
      const recaptures = legalMoves(position, true).filter((move) => moveCaptured(move) && moveTo(move) === moveTo(reply));
      swing += Math.max(0, ...recaptures.map(moveMaterialGain));
      position.undo();
    }
    worstSwing = Math.min(worstSwing, swing);
  }
  position.undo();
  return worstSwing;
};

/** The moves Easy chooses among: the safe ones or, if every move loses material, those that lose the least. */
export const easyCandidates = (position: SearchPosition): number[] => {
  const scored = legalMoves(position).map((move) => ({ move, score: scoreEasyMoveSafety(position, move) }));
  const best = Math.max(...scored.map(({ score }) => score));
  const limit = Math.min(best, -EASY_MAX_IMMEDIATE_LOSS);
  return scored.filter(({ score }) => score >= limit).map(({ move }) => move);
};

/** SAN of a random candidate. The game must not be over. */
export const pickEasyMove = (game: Chess): string => {
  const candidates = easyCandidates(new SearchPosition(game.fen()));
  return moveCodeToSan(game, candidates[Math.floor(Math.random() * candidates.length)]);
};
