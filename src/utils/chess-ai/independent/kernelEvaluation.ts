/**
 * Evaluation of the independent kernel. Its weights are a KernelEvalWeights
 * object (kernelEvalWeights.ts). Most of its inputs come from state that is
 * not recomputed per call:
 *
 * - Material and piece-square terms, the game phase, non-pawn material,
 *   bishop counts and per-file pawn masks are maintained by SearchPosition on
 *   every move and undo. Other weights switch the position to their own
 *   material and piece-square tables at the root (usePieceSquareTables).
 * - Pawn-structure terms (doubled, isolated, backward, connected and passed
 *   pawns, and which pawns are passed) depend on the pawns alone. They live in
 *   a fixed typed-array table indexed by the pawn key and verified against the
 *   exact pawn masks, so a key collision can never return another structure's
 *   score. The table belongs to one evaluator, created per search, because the
 *   terms depend on its weights.
 *
 * Only pieces other than pawns and kings (mobility, rook files, outposts) and
 * the king zone are still evaluated per call, mobility and the king zone from
 * the occupancy bitboards (kernelMobility, kernelKingSafety).
 *
 * Every term is an integer or, for king safety, a multiple of one half, so the
 * sums are exact in any order. tests/client/incrementalEvaluation.test.ts
 * compares them with a plain evaluator that recomputes everything.
 */
import { KNIGHT_TARGETS } from '../boardGeometry';
import type { AiStyle } from '../chessAITuning';
import type { SearchPosition } from '../searchPosition';
import { DEFAULT_KERNEL_EVAL_WEIGHTS, pieceSquareTables, type KernelEvalWeights } from './kernelEvalWeights';

const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const KING = 6;
/** The phase weight of the full set of pieces. */
export const MAX_PHASE = 24;
export const PASSED_PAWN_KING_DISTANCE_FACTOR = 3;

export const POPCOUNT8 = Uint8Array.from({ length: 256 }, (_, mask) => {
  let count = 0;
  for (let bit = mask; bit; bit &= bit - 1) count++;
  return count;
});

// --- Bitboard tables for mobility and the king zone (two 32-bit words per mask) ---
const KNIGHT_MASKS = new Int32Array(128);
const KING_ZONE_MASKS = new Int32Array(128);
// Index by origin on a line and its occupied squares. Include the first
// blocker on either side, then remove friendly destinations at lookup.
const LINE_ATTACKS = new Uint8Array(8 * 256);
for (let origin = 0; origin < 8; origin++) {
  for (let bits = 0; bits < 256; bits++) {
    for (const step of [-1, 1]) {
      for (let i = origin + step; i >= 0 && i < 8; i += step) {
        LINE_ATTACKS[origin * 256 + bits] |= 1 << i;
        if (bits & (1 << i)) break;
      }
    }
  }
}
const DIAGONALS = new Int32Array(64 * 4);
for (let square = 0; square < 64; square += 1) {
  for (const target of KNIGHT_TARGETS[square]) KNIGHT_MASKS[square * 2 + (target >> 5)] |= 1 << (target & 31);
  for (let other = 0; other < 64; other += 1) {
    const rankGap = Math.abs((square >> 3) - (other >> 3));
    const fileGap = Math.abs((square & 7) - (other & 7));
    if (rankGap === fileGap && square !== other) {
      const line = (square >> 3) - (other >> 3) === (square & 7) - (other & 7) ? 0 : 2;
      DIAGONALS[square * 4 + line + (other >> 5)] |= 1 << other;
    }
    if (rankGap <= 2 && fileGap <= 2) KING_ZONE_MASKS[square * 2 + (other >> 5)] |= 1 << (other & 31);
  }
}
const popcount32 = (value: number): number => {
  let v = value - ((value >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24);
};
// Gather one bit from each rank into a byte, in rank order.
const fileBits = (low: number, high: number, file: number): number =>
  (Math.imul((low >>> file) & 0x01010101, 0x01020408) >>> 24)
  | ((Math.imul((high >>> file) & 0x01010101, 0x01020408) >>> 24) << 4);

// Queens appear in both slider masks. Only rooks are exclusively orthogonal.
const rookFile = (sliders: Int32Array, white: boolean, file: number): number => {
  const i = white ? 0 : 4;
  return fileBits(sliders[i + 2] & ~sliders[i], sliders[i + 3] & ~sliders[i + 1], file);
};

// Each diagonal has at most one square per file. Sum the four bytes
// without carries to project its masked occupancy onto the file axis.
const fold = (bits: number): number => Math.imul(bits, 0x01010101) >>> 24;

/**
 * Mobility from the occupancy bitboards: empty or enemy squares a knight,
 * bishop, rook or queen attacks. Along each ray the nearest occupied square ends it; it counts when it holds an enemy.
 */
export const kernelMobility = (position: SearchPosition, square: number, type: number, white: boolean): number => {
  const occupancy = position.occupancy;
  const ownLow = white ? occupancy[0] : occupancy[2];
  const ownHigh = white ? occupancy[1] : occupancy[3];
  if (type === KNIGHT) return popcount32(KNIGHT_MASKS[square * 2] & ~ownLow) + popcount32(KNIGHT_MASKS[square * 2 + 1] & ~ownHigh);
  const allLow = occupancy[0] | occupancy[2];
  const allHigh = occupancy[1] | occupancy[3];
  let count = 0;
  const file = square & 7;
  const rank = square >> 3;
  if (type !== BISHOP) {
    const shift = rank * 8;
    const row = ((square < 32 ? allLow : allHigh) >>> shift) & 255;
    const own = (square < 32 ? ownLow : ownHigh) >>> shift;
    count += POPCOUNT8[LINE_ATTACKS[file * 256 + row] & ~own];
    count += POPCOUNT8[LINE_ATTACKS[rank * 256 + fileBits(allLow, allHigh, file)] & ~fileBits(ownLow, ownHigh, file)];
  }
  if (type !== ROOK) {
    for (let i = square * 4; i < square * 4 + 4; i += 2) {
      const low = DIAGONALS[i];
      const high = DIAGONALS[i + 1];
      const blockers = fold((low & allLow) | (high & allHigh));
      const own = fold((low & ownLow) | (high & ownHigh));
      count += POPCOUNT8[LINE_ATTACKS[file * 256 + blockers] & fold(low | high) & ~own];
    }
  }
  return count;
};

const hasRank = (mask: number, rank: number): boolean => rank >= 0 && rank < 8 && ((mask >> rank) & 1) === 1;

/**
 * King safety of the king on `king`, with the weights' shield and attack
 * values: the pawn shield, and the enemy knights, bishops, rooks and queens
 * in the 5x5 zone around it, found in the officer and occupancy bitboards.
 */
export const kernelKingSafety = (position: SearchPosition, king: number, myPawns: Uint8Array, color: 'w' | 'b',
  weights: KernelEvalWeights = DEFAULT_KERNEL_EVAL_WEIGHTS): number => {
  const kingRank = king >> 3; const kingFile = king & 7;
  const shield = weights.kingShield;
  let score = 0;
  const shieldDir = color === 'w' ? -1 : 1;
  for (let df = -1; df <= 1; df += 1) {
    const f = kingFile + df;
    if (f < 0 || f >= 8) continue;
    const side = df === 0 ? 0 : 1;
    if (hasRank(myPawns[f], kingRank + shieldDir)) score += shield[side];
    else if (hasRank(myPawns[f], kingRank + shieldDir * 2)) score += shield[2 + side];
    else if (myPawns[f] === 0) score += shield[4 + side];
    else score += shield[6 + side];
  }
  const cappedAttack = kingZoneAttackUnits(position, king, color, weights);
  score += cappedAttack * weights.kingZoneAttack;
  return score + Math.floor((cappedAttack * cappedAttack) / 64) * weights.kingZoneAttackQuadratic;
};

/** Attack units of the enemy officers in the 5x5 zone of the king on `king`, capped at 80. */
export const kingZoneAttackUnits = (position: SearchPosition, king: number, color: 'w' | 'b',
  weights: KernelEvalWeights = DEFAULT_KERNEL_EVAL_WEIGHTS): number => {
  const occupancy = position.occupancy;
  const officers = position.officerOccupancy;
  const enemy = color === 'w' ? 2 : 0;
  const squares = position.squares;
  const byType = weights.kingAttackByType;
  let attackScore = 0;
  for (let word = 0; word < 2; word += 1) {
    let bits = KING_ZONE_MASKS[king * 2 + word] & officers[word] & occupancy[enemy + word];
    while (bits !== 0) {
      const bit = bits & -bits;
      bits ^= bit;
      const piece = squares[(word << 5) | (31 - Math.clz32(bit))];
      attackScore += byType[piece > 0 ? piece : -piece];
    }
  }
  return Math.min(attackScore, 80);
};

export const KERNEL_PAWN_TABLE_DEFAULT_BITS = 12;
/**
 * Pawn-table slot layout (Int32 words):
 *   [0..3]  pawn file masks, as SearchPosition.pawnFileMasks (the verification)
 *   [4]     1 when the slot is filled
 *   [5] [6] white pawn-structure score (passed pawns included), middlegame and endgame
 *   [7] [8] the same for black
 *   [9..10] white passed-pawn file masks, packed like the pawn masks
 *   [11..12] black passed-pawn file masks
 *   [13] [14] white and black pawn counts
 */
const SLOT = 16;

const unpack = (low: number, high: number, out: Uint8Array): void => {
  out[0] = low & 0xff; out[1] = (low >>> 8) & 0xff; out[2] = (low >>> 16) & 0xff; out[3] = low >>> 24;
  out[4] = high & 0xff; out[5] = (high >>> 8) & 0xff; out[6] = (high >>> 16) & 0xff; out[7] = high >>> 24;
};
const packLow = (files: Uint8Array): number => files[0] | (files[1] << 8) | (files[2] << 16) | (files[3] << 24);
const packHigh = (files: Uint8Array): number => files[4] | (files[5] << 8) | (files[6] << 16) | (files[7] << 24);
const countPawns = (files: Uint8Array): number => {
  let count = 0;
  for (let file = 0; file < 8; file += 1) count += POPCOUNT8[files[file]];
  return count;
};

// Ranks at or nearer the promotion rank than `rank`, and strictly nearer (bit r = rank index r, 0 = eighth rank).
const atOrAhead = (rank: number, white: boolean): number => (white ? (2 << rank) - 1 : 0xff & ~((1 << rank) - 1));
const ahead = (rank: number, white: boolean): number => (white ? (1 << rank) - 1 : 0xff & ~((2 << rank) - 1));
const hasBit = (mask: number, rank: number): boolean => rank >= 0 && rank < 8 && ((mask >> rank) & 1) === 1;

/**
 * An advanced knight supported by a pawn, on a square that no enemy pawn can
 * ever attack.
 */
export const hasKnightOutpost = (rank: number, file: number, white: boolean, myPawns: Uint8Array, oppPawns: Uint8Array): boolean => {
  if (white ? rank > 3 : rank < 4) return false;
  const supportRank = white ? rank + 1 : rank - 1;
  if (!(file > 0 && hasBit(myPawns[file - 1], supportRank)) && !(file < 7 && hasBit(myPawns[file + 1], supportRank))) return false;
  const attackers = ahead(rank, white);
  return !((file > 0 && (oppPawns[file - 1] & attackers) !== 0) || (file < 7 && (oppPawns[file + 1] & attackers) !== 0));
};

// Mop-up: with a decisive material edge against a bare (or nearly bare) king,
// reward driving that king to the edge and walking our own king towards it.
// Basic mates are far beyond the search horizon otherwise, and the endgame
// king table alone is too weak to stop the engine shuffling into a 50-move draw.
const MOPUP_EDGE_WEIGHT = 10;
const MOPUP_KING_PROXIMITY_WEIGHT = 10;
const MOPUP_MAX_WEAK_MATERIAL = 330; // at most one minor piece
const MOPUP_MIN_MATERIAL_EDGE = 400; // e.g. a rook against nothing

const centerDistance = (rank: number, file: number): number =>
  Math.max(3 - rank, rank - 4) + Math.max(3 - file, file - 4);

export const evaluateMopUp = (
  strongNonPawnMaterial: number, weakNonPawnMaterial: number, weakPawnCount: number,
  strongKingRank: number, strongKingFile: number, weakKingRank: number, weakKingFile: number,
): number => {
  if (
    weakPawnCount > 0
    || weakNonPawnMaterial > MOPUP_MAX_WEAK_MATERIAL
    || strongNonPawnMaterial - weakNonPawnMaterial < MOPUP_MIN_MATERIAL_EDGE
  ) {
    return 0;
  }
  const kingDistance = Math.abs(strongKingRank - weakKingRank) + Math.abs(strongKingFile - weakKingFile);
  return MOPUP_EDGE_WEIGHT * centerDistance(weakKingRank, weakKingFile)
    + MOPUP_KING_PROXIMITY_WEIGHT * (14 - kingDistance);
};

/**
 * Doubled, isolated, backward, connected and passed pawns of one side, with
 * the weights' middlegame and endgame values. Marks the passed pawns in
 * `passed`; writes the middlegame and endgame scores to out[0] and out[1].
 */
export const kernelPawnStructure = (myPawns: Uint8Array, oppPawns: Uint8Array, white: boolean,
  passed: Uint8Array, weights: KernelEvalWeights, out: Int32Array | number[]): void => {
  let mg = 0; let eg = 0;
  for (let file = 0; file < 8; file += 1) {
    passed[file] = 0;
    const pawns = myPawns[file];
    if (pawns === 0) continue;
    const count = POPCOUNT8[pawns];
    if (count > 1) { mg += weights.doubledPawnMg * (count - 1); eg += weights.doubledPawnEg * (count - 1); }
    const left = file > 0 ? myPawns[file - 1] : 0;
    const right = file < 7 ? myPawns[file + 1] : 0;
    if (left === 0 && right === 0) { mg += weights.isolatedPawnMg * count; eg += weights.isolatedPawnEg * count; }
    const oppLeft = file > 0 ? oppPawns[file - 1] : 0;
    const oppRight = file < 7 ? oppPawns[file + 1] : 0;
    for (let rank = 0; rank < 8; rank += 1) {
      if (((pawns >> rank) & 1) === 0) continue;
      const blockers = atOrAhead(rank, white);
      const isPassed = ((oppLeft | oppPawns[file] | oppRight) & blockers) === 0;
      if (isPassed) {
        const advancement = white ? 7 - rank : rank;
        mg += weights.passedPawnMg[advancement]; eg += weights.passedPawnEg[advancement];
        passed[file] |= 1 << rank;
      } else if (((left | right) & blockers) === 0 && ((oppLeft | oppRight) & ahead(rank, white)) !== 0) {
        // Support is an adjacent friendly pawn level with or nearer promotion. (The textbook definition uses
        // pawns level with or behind; changing it needs retuning and a match.)
        mg += weights.backwardPawnMg; eg += weights.backwardPawnEg;
      }
      const behind = white ? rank + 1 : rank - 1;
      if (hasBit(left, behind) || hasBit(right, behind)) { mg += weights.connectedPawnMg; eg += weights.connectedPawnEg; }
    }
  }
  out[0] = mg; out[1] = eg;
};

/** Style terms of the evaluator for the pieces of the side being evaluated; the same amount goes to both phases. */
const styleTerm = (squares: Int8Array, myWhite: boolean, aggressive: boolean, myKing: number, oppKing: number): number => {
  let score = 0;
  const myKingRank = myKing >> 3; const myKingFile = myKing & 7;
  const oppKingRank = oppKing >> 3; const oppKingFile = oppKing & 7;
  for (let square = 0; square < 64; square += 1) {
    const piece = squares[square];
    if (piece === 0 || (piece > 0) !== myWhite) continue;
    const type = piece > 0 ? piece : -piece;
    const rank = square >> 3;
    const file = square & 7;
    if (aggressive) {
      if (type !== KING && type !== 1) score += (14 - (Math.abs(rank - oppKingRank) + Math.abs(file - oppKingFile))) * 2;
      if (rank >= 2 && rank <= 5 && file >= 2 && file <= 5) score += 10;
    } else if (type !== KING) {
      const dist = Math.abs(rank - myKingRank) + Math.abs(file - myKingFile);
      if (dist <= 2) score += 15;
      else if (dist > 5 && type !== 1) score -= 5;
    }
  }
  return score;
};

export class KernelEvaluator {
  private readonly table: Int32Array;
  private readonly mask: number;
  private readonly whitePawns = new Uint8Array(8);
  private readonly blackPawns = new Uint8Array(8);
  private readonly whitePassed = new Uint8Array(8);
  private readonly blackPassed = new Uint8Array(8);
  /** Offset of the current position's slot after `loadPawns`. */
  private slot = 0;
  private readonly pawnScores = new Int32Array(2);
  private readonly psqMg: Int32Array;
  private readonly psqEg: Int32Array;
  /** Probe statistics, for tuning the table size. */
  probes = 0;
  hits = 0;

  constructor(private readonly style: AiStyle, sizeBits = KERNEL_PAWN_TABLE_DEFAULT_BITS,
    private readonly weights: KernelEvalWeights = DEFAULT_KERNEL_EVAL_WEIGHTS) {
    if (!Number.isInteger(sizeBits) || sizeBits < 0 || sizeBits > 20) throw new Error('invalid pawn table size');
    const pawnWeights = [weights.doubledPawnMg, weights.doubledPawnEg, weights.isolatedPawnMg, weights.isolatedPawnEg,
      weights.backwardPawnMg, weights.backwardPawnEg, weights.connectedPawnMg, weights.connectedPawnEg,
      ...weights.passedPawnMg, ...weights.passedPawnEg];
    if (!pawnWeights.every(Number.isInteger)) throw new Error('pawn-structure weights must be integers');
    this.mask = 2 ** sizeBits - 1;
    this.table = new Int32Array(2 ** sizeBits * SLOT);
    ({ mg: this.psqMg, eg: this.psqEg } = pieceSquareTables(weights));
  }

  /** Unpack the pawn and passed-pawn files of `position`, computing its pawn terms on a miss. */
  private loadPawns(position: SearchPosition): void {
    const files = position.pawnFileMasks;
    const table = this.table;
    const slot = (position.pawnKey & this.mask) * SLOT;
    this.slot = slot;
    unpack(files[0], files[1], this.whitePawns);
    unpack(files[2], files[3], this.blackPawns);
    this.probes += 1;
    if (table[slot + 4] === 1 && table[slot] === files[0] && table[slot + 1] === files[1]
      && table[slot + 2] === files[2] && table[slot + 3] === files[3]) {
      this.hits += 1;
      return;
    }
    const scores = this.pawnScores;
    kernelPawnStructure(this.whitePawns, this.blackPawns, true, this.whitePassed, this.weights, scores);
    table[slot + 5] = scores[0]; table[slot + 6] = scores[1];
    kernelPawnStructure(this.blackPawns, this.whitePawns, false, this.blackPassed, this.weights, scores);
    table[slot + 7] = scores[0]; table[slot + 8] = scores[1];
    table[slot] = files[0]; table[slot + 1] = files[1]; table[slot + 2] = files[2]; table[slot + 3] = files[3];
    table[slot + 4] = 1;
    table[slot + 9] = packLow(this.whitePassed); table[slot + 10] = packHigh(this.whitePassed);
    table[slot + 11] = packLow(this.blackPassed); table[slot + 12] = packHigh(this.blackPassed);
    table[slot + 13] = countPawns(this.whitePawns); table[slot + 14] = countPawns(this.blackPawns);
  }

  /** The score of `position` from `color`'s side. */
  evaluate(position: SearchPosition, color: 'w' | 'b'): number {
    const weights = this.weights;
    // Positions start on the tables of the default weights; switching is a no-op when they match.
    if (position.pieceSquareTableMg !== this.psqMg || position.pieceSquareTableEg !== this.psqEg) {
      position.usePieceSquareTables(this.psqMg, this.psqEg);
    }
    this.loadPawns(position);
    const table = this.table;
    const slot = this.slot;
    const squares = position.squares;
    const myWhite = color === 'w';
    const opponent = myWhite ? 'b' : 'w';
    const myPawns = myWhite ? this.whitePawns : this.blackPawns;
    const oppPawns = myWhite ? this.blackPawns : this.whitePawns;
    const myKing = myWhite ? position.whiteKingSquare : position.blackKingSquare;
    const oppKing = myWhite ? position.blackKingSquare : position.whiteKingSquare;
    const myKingRank = myKing >> 3; const myKingFile = myKing & 7;
    const oppKingRank = oppKing >> 3; const oppKingFile = oppKing & 7;

    const sign = myWhite ? 1 : -1;
    let mg = sign * position.pieceSquareMg;
    let eg = sign * position.pieceSquareEg;
    const officers = position.officerOccupancy;
    const sliders = position.sliderOccupancy;
    for (let word = 0; word < 2; word += 1) {
      let bits = officers[word];
      while (bits !== 0) {
        const bit = bits & -bits;
        bits ^= bit;
        const square = (word << 5) | (31 - Math.clz32(bit));
        const piece = squares[square];
        const white = piece > 0;
        const type = white ? piece : -piece;
        const mine = white === myWhite;
        const rank = square >> 3;
        const file = square & 7;
        let mgSigned = 0;
        let egSigned = 0;
        if (type === ROOK) {
          const friendlyPawns = mine ? myPawns : oppPawns;
          const enemyPawns = mine ? oppPawns : myPawns;
          const rooks = rookFile(sliders, white, file);
          if (friendlyPawns[file] === 0) {
            if (enemyPawns[file] === 0) { mgSigned += weights.rookOpenFileMg; egSigned += weights.rookOpenFileEg; }
            else { mgSigned += weights.rookSemiOpenFileMg; egSigned += weights.rookSemiOpenFileEg; }
          }
          if (rank === (white ? 1 : 6)) { mgSigned += weights.rookSeventhRankMg; egSigned += weights.rookSeventhRankEg; }
          if (POPCOUNT8[rooks] >= 2) { mgSigned += weights.doubledRooksMg; egSigned += weights.doubledRooksEg; }
        }
        const mobility = kernelMobility(position, square, type, white);
        mgSigned += mobility * weights.mobilityMg[type];
        egSigned += mobility * weights.mobilityEg[type];
        if (type === KNIGHT
          && hasKnightOutpost(rank, file, white, mine ? myPawns : oppPawns, mine ? oppPawns : myPawns)) {
          mgSigned += weights.knightOutpostMg;
          egSigned += weights.knightOutpostEg;
        }
        if (mine) { mg += mgSigned; eg += egSigned; } else { mg -= mgSigned; eg -= egSigned; }
      }
    }

    if (this.style !== 'balanced') {
      const style = styleTerm(squares, myWhite, this.style === 'aggressive', myKing, oppKing);
      mg += style;
      eg += style;
    }

    const myBishops = myWhite ? position.whiteBishopCount : position.blackBishopCount;
    const oppBishops = myWhite ? position.blackBishopCount : position.whiteBishopCount;
    const bishopPairs = (myBishops >= 2 ? 1 : 0) - (oppBishops >= 2 ? 1 : 0);
    mg += bishopPairs * weights.bishopPairMg;
    eg += bishopPairs * weights.bishopPairEg;

    const mine = myWhite ? 5 : 7;
    const theirs = myWhite ? 7 : 5;
    mg += table[slot + mine] - table[slot + theirs];
    eg += table[slot + mine + 1] - table[slot + theirs + 1];

    // Each set bit represents one passer. Read the cached words directly,
    // including multiple passers on one file, without unpacking empty files.
    if ((table[slot + 9] | table[slot + 10] | table[slot + 11] | table[slot + 12]) !== 0) {
      let kingDistanceNet = 0;
      let rooksBehindNet = 0;
      for (let word = 0; word < 4; word++) {
        const white = word < 2;
        let bits = table[slot + 9 + word];
        while (bits) {
          const bit = 31 - Math.clz32(bits & -bits);
          bits &= bits - 1;
          const file = (word & 1) * 4 + (bit >> 3);
          const rank = bit & 7;
          // Both sides contribute opponent distance minus our distance
          // from our perspective. Truncate separately for every pawn.
          const delta = (white ? oppKingRank - myKingRank : myKingRank - oppKingRank)
            + Math.abs(oppKingFile - file) - Math.abs(myKingFile - file);
          const advancement = Math.max(1, white ? 7 - rank : rank);
          kingDistanceNet += Math.trunc(delta * PASSED_PAWN_KING_DISTANCE_FACTOR * advancement / 4);
          if (rookFile(sliders, white, file) & ~atOrAhead(rank, white)) rooksBehindNet += white === myWhite ? 1 : -1;
        }
      }
      mg += Math.trunc(kingDistanceNet / 2);
      eg += kingDistanceNet;
      mg += rooksBehindNet * weights.rookBehindPassedMg;
      eg += rooksBehindNet * weights.rookBehindPassedEg;
    }

    const kingSafetyNet = kernelKingSafety(position, myKing, myPawns, color, weights)
      - kernelKingSafety(position, oppKing, oppPawns, opponent, weights);
    mg += (kingSafetyNet * weights.kingSafetyPct) / 100;

    const myNonPawn = myWhite ? position.whiteNonPawnMaterial : position.blackNonPawnMaterial;
    const oppNonPawn = myWhite ? position.blackNonPawnMaterial : position.whiteNonPawnMaterial;
    const myPawnCount = table[slot + (myWhite ? 13 : 14)];
    const oppPawnCount = table[slot + (myWhite ? 14 : 13)];
    eg += evaluateMopUp(myNonPawn, oppNonPawn, oppPawnCount, myKingRank, myKingFile, oppKingRank, oppKingFile)
      - evaluateMopUp(oppNonPawn, myNonPawn, myPawnCount, oppKingRank, oppKingFile, myKingRank, myKingFile);

    const phase = Math.max(0, Math.min(MAX_PHASE, position.phaseWeight));
    return Math.round((mg * phase + eg * (MAX_PHASE - phase)) / MAX_PHASE)
      + ((position.sideToMove === 1) === myWhite ? weights.tempo : -weights.tempo);
  }
}
