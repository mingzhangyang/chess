/**
 * Search of the independent kernel: root iteration, PVS, quiescence, pruning
 * and move-ordering heuristics, all on a SearchPosition with integer moves
 * (see moveCode.ts). No chess.js objects, square names or 8x8 grids.
 *
 * The algorithm follows the frozen shared-code search (chessAISearchCore,
 * chessAIPvsSearch, chessAIQuiescence, chessAIRootSearch and their
 * heuristics) decision for decision, with one deliberate difference: the
 * main search takes its moves from a staged MovePicker (movePicker.ts)
 * instead of sorting all of them up front. That changes the order of moves
 * the reference treats as ties, so the trees and node counts differ.
 * tests/client/independentKernel.test.ts requires the reference's move and
 * score at fixed depths, and the legacy kernel's at the benchmark depths.
 */
import { searchState } from '../chessAISearchDiagnostics';
import { checkSearchDeadline, setSearchDeadline } from '../chessAISearchTiming';
import type { AiTuning } from '../chessAITuning';
import type { SearchPosition } from '../searchPosition';
import { isTacticalMoveCode, MAX_MOVES, moveCaptured, moveFrom, moveKey, movePiece, movePromotion, moveTo } from './moveCode';
import { DEFAULT_KERNEL_EVAL_WEIGHTS, pieceSquareTables } from './kernelEvalWeights';
import { KernelEvaluator } from './kernelEvaluation';
import { TUNED_KERNEL_EVAL_WEIGHTS } from './kernelTunedWeights';
import { captureScore, historyScore, MovePicker, sortMoves, TT_MOVE_BONUS, VALUE } from './movePicker';
import { CorrectionHistory } from './correctionHistory';
import { QuietHistory, QuietHistoryTables } from './quietHistory';
import { KernelTranspositionTable, positionKeyHigh, positionKeyLow, TT_EXACT, TT_LOWER, TT_UPPER } from './kernelTranspositionTable';

export const MATE_SCORE = 1000000;
const MATE_SCORE_THRESHOLD = MATE_SCORE - 1000;
const ASPIRATION_DELTA = 50;
/** Plies whose previous moves are remembered; far beyond any real line. */
const MAX_LINE = 510;
const TIME_CHECK_MASK = 255;
const Q_TIME_CHECK_MASK = 63;

// --- Heuristic constants, identical to chessAIMoveHeuristics (more in movePicker.ts) ---
const MAX_KILLER_PLY = 10;
/** Killer slots with allPlyKillers; deeper plies (never reached in practice) get none. */
const MAX_KILLER_PLY_ALL = 127;

// --- LMR table, identical to chessAISearchHeuristics ---
const LMR_MAX = 64;
const LMR_HISTORY_GOOD_THRESHOLD = 48;
/** With historyLmr: this much history is worth one ply of reduction. */
const LMR_HISTORY_PER_PLY = 5000;
const LMR_TABLE = new Uint8Array((LMR_MAX + 1) * (LMR_MAX + 1)).fill(1);
for (let depth = 1; depth <= LMR_MAX; depth += 1) {
  for (let moveNumber = 1; moveNumber <= LMR_MAX; moveNumber += 1) {
    LMR_TABLE[depth * (LMR_MAX + 1) + moveNumber] = Math.max(1, Math.round(0.77 + (Math.log(depth) * Math.log(moveNumber)) / 2.36));
  }
}

// --- Limits of the phase 16 features (centipawns and plies) ---
const RFP_DEPTH = 6;
const RFP_MARGIN = 90;
const LATE_PRUNING_DEPTH = 6;
const LATE_FUTILITY_BASE = 100;
const LATE_FUTILITY_PER_PLY = 90;
const SEE_PRUNING_DEPTH = 6;
const SEE_QUIET_PER_PLY = 50;
const SEE_CAPTURE_PER_PLY = 100;
const SINGULAR_DEPTH = 6;
const SINGULAR_MARGIN_PER_PLY = 2;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const normalizeMateScore = (score: number, ply: number): number => (
  score >= MATE_SCORE_THRESHOLD ? score + ply : score <= -MATE_SCORE_THRESHOLD ? score - ply : score);
const denormalizeMateScore = (score: number, ply: number): number => (
  score >= MATE_SCORE_THRESHOLD ? score - ply : score <= -MATE_SCORE_THRESHOLD ? score + ply : score);

export type RootMove = { move: number; rawScore: number };
export type PreviousOwnMove = { from: number; to: number; piece: number };

/**
 * Search features that change the tree relative to the frozen reference
 * search (phase 10). Each was kept only after an SPRT match against the
 * kernel without it. REFERENCE_FEATURES turns them all off, so the
 * differential tests can still require the reference's move and score.
 */
export type KernelFeatures = {
  /** Null-move and delta pruning for the side to move at minimizing nodes too, not only the AI's. */
  symmetricPruning: boolean;
  /** A table passed in is kept from the previous search (newSearch) instead of cleared. */
  persistentTable: boolean;
  /** Quiescence skips captures that lose material by static exchange (not in check, not promotions). */
  seeQuiescence: boolean;
  /** The move picker splits good and losing captures by static exchange. */
  seeOrdering: boolean;
  /**
   * A move that gives check without losing material (static exchange >= 0)
   * is searched one ply deeper and not reduced, at most half the iteration
   * depth (rounded up) times on one line.
   */
  checkExtension: boolean;
  /** Killer moves at every ply, not only the first ten. */
  allPlyKillers: boolean;
  /** Internal iterative reduction: one ply less at nodes of depth 4 or more without a table move. */
  iir: boolean;
  /** A root aspiration failure doubles the window instead of opening it completely. */
  aspirationWidening: boolean;
  /** Evaluate with the Texel-tuned weights (kernelTunedWeights.ts, phase 11) instead of the shared evaluator's. */
  tunedEvaluation: boolean;
  /** Key the table by the board alone, so move orders transpose and null-move subtrees use the table (positionKeyLow). */
  positionKey: boolean;
  /** One from/to history table per color. */
  colorHistory: boolean;
  /** Larger history bonuses that decay by use, ordering quiet moves by the exact score (quietHistory.ts). */
  gravityHistory: boolean;
  /** History of a quiet move after the opponent's last move and after our own. */
  continuationHistory: boolean;
  /** Late-move reductions vary with the history score in both directions, instead of one ply less above a threshold. */
  historyLmr: boolean;
  /** Static evaluation shifted by how far earlier searches of the same pawn structure missed it (correctionHistory.ts). */
  correctionHistory: boolean;
  /** Search the table move a ply deeper when every other move is clearly worse; cut when one is good enough too. */
  singularExtension: boolean;
  /** Null-move reduction grows with the depth and with the margin above the bound. */
  adaptiveNullMove: boolean;
  /** Return at shallow nodes whose static evaluation beats the bound by a margin per ply. */
  reverseFutility: boolean;
  /** Late-move and futility pruning of quiet moves up to depth 6, by move count or evaluation alone. */
  latePruning: boolean;
  /** Skip moves that lose material by static exchange at shallow nodes. */
  seePruning: boolean;
  /** Quiescence reads and writes the transposition table. */
  quiescenceTable: boolean;
  /** Late-move reductions also at principal-variation nodes (one ply less) and for losing captures (one ply less). */
  widerLmr: boolean;
  /** A position that occurs a second time counts as a draw below the root, not only the third time. */
  repetitionDraw: boolean;
  /** Quiet-move history passed in is kept from the previous search instead of starting empty. */
  persistentHistory: boolean;
  /** A node that fails low keeps the table move it had, since none of its moves proved better. */
  keepTableMove: boolean;
};
export const REFERENCE_FEATURES: Readonly<KernelFeatures> = Object.freeze({
  symmetricPruning: false, persistentTable: false, seeQuiescence: false, seeOrdering: false, checkExtension: false,
  allPlyKillers: false, iir: false, aspirationWidening: false, tunedEvaluation: false,
  positionKey: false, colorHistory: false, gravityHistory: false, continuationHistory: false, historyLmr: false,
  correctionHistory: false, singularExtension: false, adaptiveNullMove: false, reverseFutility: false, latePruning: false, seePruning: false, quiescenceTable: false,
  widerLmr: false, repetitionDraw: false, persistentHistory: false, keepTableMove: false });
/** Every feature on: what the tests of their mechanics use. */
export const ALL_FEATURES: Readonly<KernelFeatures> = Object.freeze({
  symmetricPruning: true, persistentTable: true, seeQuiescence: true, seeOrdering: true, checkExtension: true,
  allPlyKillers: true, iir: true, aspirationWidening: true, tunedEvaluation: true,
  positionKey: true, colorHistory: true, gravityHistory: true, continuationHistory: true, historyLmr: true,
  correctionHistory: true, singularExtension: true, adaptiveNullMove: true, reverseFutility: true, latePruning: true, seePruning: true, quiescenceTable: true,
  widerLmr: true, repetitionDraw: true, persistentHistory: true, keepTableMove: true });
/**
 * The default from the phase 10 matches (search-position-phase10.md): the
 * persistent table (accepted by SPRT), and static-exchange quiescence and
 * ordering (positive inside the accepted package). Phase 11
 * (search-position-phase11.md) added the tuned evaluation, accepted by SPRT
 * at 100 ms and at 1 s per move. The tests that compare the kernel with the
 * legacy search and the Texel scripts stay on this set.
 */
export const PHASE_11_FEATURES: Readonly<KernelFeatures> = Object.freeze({
  ...REFERENCE_FEATURES, persistentTable: true, seeQuiescence: true, seeOrdering: true, tunedEvaluation: true });
/**
 * The default. Phase 16 (search-position-phase16.md) added the features its
 * matches accepted: first the package of ten that starts with symmetric
 * pruning, then the last four one at a time.
 */
export const KERNEL_FEATURES: Readonly<KernelFeatures> = Object.freeze({
  ...PHASE_11_FEATURES,
  symmetricPruning: true, positionKey: true, quiescenceTable: true, reverseFutility: true, latePruning: true, seePruning: true,
  adaptiveNullMove: true, gravityHistory: true, colorHistory: true, continuationHistory: true,
  widerLmr: true, singularExtension: true, persistentHistory: true, keepTableMove: true });

export type KernelSearchOptions = {
  color: 'w' | 'b';
  tuning: AiTuning;
  difficulty: string;
  maxDepth: number;
  openingPhase: boolean;
  previousOwnMove: PreviousOwnMove | null;
  /** performance.now() deadlines: depth 1, start of a new depth, and hard stop. */
  firstDepthDeadline: number;
  softDeadline: number;
  hardDeadline: number;
  /**
   * A table to reuse: cleared first, or with features.persistentTable kept
   * (the caller clears it when the perspective or tuning changes). Omitted: a
   * new one is allocated.
   */
  table?: KernelTranspositionTable;
  /** Quiet-move history to continue with features.persistentHistory (createHistoryTables). */
  history?: QuietHistoryTables;
  /** Defaults to KERNEL_FEATURES. */
  features?: Readonly<KernelFeatures>;
};

export type KernelSearchResult = { rootMoves: RootMove[]; completedDepth: number; partialDepth: number };

/** Score deducted at selection time from a quiet move that undoes our last move. */
export const backtrackPenalty = (move: number, previous: PreviousOwnMove | null, tuning: AiTuning): number => (
  previous && moveFrom(move) === previous.to && moveTo(move) === previous.from
    && movePiece(move) === previous.piece && !isTacticalMoveCode(move) ? tuning.backtrackPenalty : 0);

const selectionBand = (difficulty: string, openingPhase: boolean, tuning: AiTuning): number => {
  if (difficulty === 'hard') return openingPhase ? tuning.hardOpeningFallbackBand : tuning.hardBand;
  if (difficulty === 'medium') return tuning.mediumBand + tuning.mediumNoise;
  return 0;
};

/** Empty quiet-move history for searches with `features`. */
export const createHistoryTables = (features: Readonly<KernelFeatures>): QuietHistoryTables => new QuietHistoryTables({
  byColor: features.colorHistory, gravity: features.gravityHistory, continuation: features.continuationHistory });

class Kernel {
  private readonly table: KernelTranspositionTable;
  private readonly killers = new Int32Array((MAX_KILLER_PLY_ALL + 1) * 2);
  private readonly killerPlyLimit: number;
  private readonly iir: boolean;
  private readonly aspirationWidening: boolean;
  private readonly historyTables: QuietHistoryTables;
  /** One view of the history per active recursion frame. */
  private readonly histories: QuietHistory[] = [];
  /** line[ply + 1] is the move that led to the node at `ply`; 0 for a null move. line[0] stays 0. */
  private readonly line = new Int32Array(MAX_LINE + 2);
  private readonly positionKey: boolean;
  private readonly exactHistory: boolean;
  private readonly historyLmr: boolean;
  private readonly corrections: CorrectionHistory | null;
  private readonly singularExtension: boolean;
  private readonly adaptiveNullMove: boolean;
  private readonly reverseFutility: boolean;
  private readonly latePruning: boolean;
  private readonly seePruning: boolean;
  private readonly quiescenceTable: boolean;
  private readonly widerLmr: boolean;
  private readonly repetitionDraw: boolean;
  private readonly keepTableMove: boolean;
  /** Set just before a singular test: the move its node must leave out. */
  private excluded = 0;
  private rootDepth = 0;
  private readonly countermoves = new Uint16Array(2 * 64 * 64);
  /** Move and score lists, one pair per active recursion frame. */
  private readonly moveStack: Int32Array[] = [];
  private readonly scoreStack: Int32Array[] = [];
  private readonly quietStack: Int32Array[] = [];
  private readonly pickers: MovePicker[] = [];
  private frameTop = 0;
  private qChecks = 0;
  private readonly isWhite: boolean;
  private readonly evaluator: KernelEvaluator;

  private readonly symmetricPruning: boolean;
  private readonly seeQuiescence: boolean;
  private readonly seeOrdering: boolean;
  private readonly checkExtension: boolean;
  /**
   * Checks are extended while depth + ply stays below this. Each ply lowers
   * depth by one unless extended, so depth + ply - root depth counts the
   * extensions on the line (net of reductions): at most half the root depth.
   */
  private extensionLimit = 0;

  constructor(private readonly position: SearchPosition, private readonly color: 'w' | 'b', private readonly tuning: AiTuning,
    table?: KernelTranspositionTable, features: Readonly<KernelFeatures> = KERNEL_FEATURES, history?: QuietHistoryTables) {
    this.symmetricPruning = features.symmetricPruning;
    this.seeQuiescence = features.seeQuiescence;
    this.seeOrdering = features.seeOrdering;
    this.checkExtension = features.checkExtension;
    this.positionKey = features.positionKey;
    this.exactHistory = features.gravityHistory || features.continuationHistory;
    this.historyLmr = features.historyLmr;
    this.corrections = features.correctionHistory ? new CorrectionHistory() : null;
    this.singularExtension = features.singularExtension;
    this.adaptiveNullMove = features.adaptiveNullMove;
    this.reverseFutility = features.reverseFutility;
    this.latePruning = features.latePruning;
    this.seePruning = features.seePruning;
    this.widerLmr = features.widerLmr;
    this.repetitionDraw = features.repetitionDraw;
    this.keepTableMove = features.keepTableMove;
    this.quiescenceTable = features.quiescenceTable;
    this.historyTables = features.persistentHistory && history ? history : createHistoryTables(features);
    this.killerPlyLimit = features.allPlyKillers ? MAX_KILLER_PLY_ALL : MAX_KILLER_PLY;
    this.iir = features.iir;
    this.aspirationWidening = features.aspirationWidening;
    if (table) { if (features.persistentTable) table.newSearch(); else table.clear(); }
    this.table = table ?? new KernelTranspositionTable();
    this.isWhite = color === 'w';
    const weights = features.tunedEvaluation ? TUNED_KERNEL_EVAL_WEIGHTS : DEFAULT_KERNEL_EVAL_WEIGHTS;
    this.evaluator = new KernelEvaluator(tuning, undefined, weights);
    // The position sums the weights' material and piece-square tables; it can switch only here, at the root.
    const tables = pieceSquareTables(weights);
    position.usePieceSquareTables(tables.mg, tables.eg);
  }

  private evaluate(): number { return this.evaluator.evaluate(this.position, this.color); }
  staticEvaluation(): number { return this.evaluate(); }
  private correct(evaluation: number): number {
    return this.corrections === null ? evaluation : evaluation + this.corrections.offset(this.position);
  }

  private pushFrame(): number {
    const frame = this.frameTop++;
    if (frame === this.moveStack.length) {
      this.moveStack.push(new Int32Array(MAX_MOVES));
      this.scoreStack.push(new Int32Array(MAX_MOVES));
      this.quietStack.push(new Int32Array(MAX_MOVES));
      const picker = new MovePicker();
      picker.seeOrdering = this.seeOrdering;
      picker.exactHistory = this.exactHistory;
      this.pickers.push(picker);
      this.histories.push(new QuietHistory(this.historyTables));
    }
    return frame;
  }

  // --- Draws and terminal scores ---

  private isDraw(): boolean {
    const p = this.position;
    return p.repetitionCount >= (this.repetitionDraw ? 2 : 3) || p.isInsufficientMaterial() || p.drawHalfmoveClock >= 100;
  }

  private drawScore(): number {
    const boardScore = this.evaluate();
    if (boardScore < -200) return 20;
    if (boardScore > 200) return -20;
    return -5;
  }

  private matedScore(ply: number): number {
    return (this.position.sideToMove === 1) === this.isWhite ? -(MATE_SCORE - ply) : MATE_SCORE - ply;
  }

  // --- Move ordering ---

  /** MVV-LVA with a geometric defence test; never used to prune. */
  private orderingScore(move: number): number { return captureScore(this.position, move); }

  private killerScore(move: number, ply: number): number {
    if (isTacticalMoveCode(move) || ply > this.killerPlyLimit) return 0;
    const key = move & 0xfff;
    if (this.killers[ply * 2] === key) return 90;
    if (this.killers[ply * 2 + 1] === key) return 80;
    return 0;
  }

  private storeKiller(move: number, ply: number): void {
    if (ply > this.killerPlyLimit) return;
    const key = move & 0xfff;
    if (this.killers[ply * 2] === key) return;
    this.killers[ply * 2 + 1] = this.killers[ply * 2];
    this.killers[ply * 2] = key;
  }

  private countermoveIndex(previousMove: number): number {
    return (this.position.sideToMove === 1 ? 0 : 4096) + (previousMove & 0xfff);
  }

  // --- Main search ---

  minimax(depth: number, alpha: number, beta: number, isMax: boolean, ply: number,
    allowNullMove: boolean, prevMaxStaticEval: number | undefined, prevMinStaticEval: number | undefined,
    previousMove: number): number {
    ++searchState.nodeCount;
    if ((searchState.nodeCount & TIME_CHECK_MASK) === 1 && checkSearchDeadline()) return 0;
    if (searchState.searchAborted) return 0;
    const excluded = this.excluded;
    this.excluded = 0;

    const position = this.position;
    const tuning = this.tuning;
    const inCheck = position.isInCheck();
    if (this.isDraw()) return inCheck && !position.hasLegalMove() ? this.matedScore(ply) : this.drawScore();

    if (depth === 0) {
      // Check extension: search every evasion at full width instead of
      // handing a checked position to quiescence.
      if (inCheck) return this.minimax(1, alpha, beta, isMax, ply, allowNullMove, prevMaxStaticEval, prevMinStaticEval, previousMove);
      return this.quiescence(alpha, beta, isMax, ply);
    }

    const originalAlpha = alpha;
    const originalBeta = beta;
    const table = this.table;
    let ttMove = 0;
    // The history-aware key costs eight mixes per word: compute it once for probe and store.
    const byPosition = this.positionKey;
    const keyed = byPosition || position.hasCompleteHistory;
    const keyLow = byPosition ? positionKeyLow(position) : keyed ? position.transpositionKeyLow : 0;
    const keyHigh = byPosition ? positionKeyHigh(position) : keyed ? position.transpositionKeyHigh : 0;
    // The position key does not know that this position already occurred: take only the move then.
    const repeated = byPosition && position.repetitionCount > 1;
    let singularScore = 0;
    let testSingular = false;
    if (keyed && excluded === 0 && table.probeKey(keyLow, keyHigh, depth)) {
      ttMove = table.move;
      if (this.singularExtension && depth >= SINGULAR_DEPTH && ttMove !== 0 && !repeated && ply < this.rootDepth * 2
        && table.entryDepth >= depth - 3 && table.entryFlag !== (isMax ? TT_UPPER : TT_LOWER)
        && Math.abs(table.score) < MATE_SCORE_THRESHOLD) {
        testSingular = true;
        singularScore = table.score;
      }
      if (table.flag !== 0 && !repeated) {
        const ttScore = denormalizeMateScore(table.score, ply);
        if (table.flag === TT_EXACT) return ttScore;
        if (table.flag === TT_LOWER && ttScore > alpha) alpha = ttScore;
        if (table.flag === TT_UPPER && ttScore < beta) beta = ttScore;
        if (beta <= alpha) return ttScore;
      }
    }

    // Without a table move this node's ordering is poor: search it a ply shallower.
    if (this.iir && depth >= 4 && ttMove === 0 && !inCheck) depth -= 1;
    const isPvNode = beta - alpha > 1;
    const rawEval = this.evaluate();
    const staticEval = this.correct(rawEval);
    const isImproving = isMax
      ? (prevMaxStaticEval !== undefined && staticEval > prevMaxStaticEval)
      : (prevMinStaticEval !== undefined && staticEval < prevMinStaticEval);
    const nextPrevMax = isMax ? staticEval : prevMaxStaticEval;
    const nextPrevMin = isMax ? prevMinStaticEval : staticEval;

    // How far the static evaluation is beyond the bound at which this node fails in its mover's favor.
    const surplus = isMax ? staticEval - beta : alpha - staticEval;
    if (this.reverseFutility && !inCheck && !isPvNode && excluded === 0 && depth <= RFP_DEPTH
      && surplus >= RFP_MARGIN * (isImproving ? depth - 1 : depth) && surplus >= 0
      && Math.abs(isMax ? beta : alpha) < MATE_SCORE_THRESHOLD && position.hasLegalMove()) {
      searchState.rfpPruneCount += 1;
      return staticEval;
    }

    // Reverse futility pruning.
    if (tuning.enableRfp && !inCheck && !isPvNode && depth <= tuning.rfpDepthLimit) {
      const margin = tuning.rfpMarginBase + depth * tuning.rfpMarginPerDepth;
      if (isMax ? staticEval - margin >= beta : staticEval + margin <= alpha) {
        // A quiet stalemate must not be returned as a static score.
        if (!position.hasLegalMove()) return this.drawScore();
        searchState.rfpPruneCount += 1;
        return staticEval;
      }
    }

    // Null-move pruning, off in endgames and without non-pawn material: if the
    // side to move could pass and still fail high (fail low, at a minimizing
    // node), the node is cut. The reference prunes only the AI's nodes.
    if (allowNullMove && excluded === 0 && (isMax || this.symmetricPruning) && depth >= 3 && !inCheck
      && this.allowNullMovePruning(isMax) && position.hasLegalMove()) {
      const guard = !tuning.enableNmpStaticGuard
        || (isMax ? staticEval >= beta - tuning.nmpStaticGuardMargin : staticEval <= alpha + tuning.nmpStaticGuardMargin);
      if (guard) {
        const R = this.adaptiveNullMove
          ? Math.min(depth - 1, 3 + Math.floor(depth / 4) + clamp(Math.floor(surplus / 200), 0, 2))
          : depth >= 5 ? 3 : 2;
        if (position.halfmoveClock < 98 && !(position.sideToMove === -1 && position.fullmoveNumber === Number.MAX_SAFE_INTEGER)) {
          searchState.nullMoveAttemptCount += 1;
          position.makeNullMove();
          this.line[ply + 2] = 0;
          const nullScore = this.minimax(depth - 1 - R, alpha, beta, !isMax, ply + 1, false, nextPrevMax, nextPrevMin, previousMove);
          position.undo();
          if (!searchState.searchAborted && (isMax ? nullScore >= beta : nullScore <= alpha)) {
            searchState.nullMoveCutCount += 1;
            return isMax ? beta : alpha;
          }
        }
      }
    }

    // Singular test: would any other move also reach the table score, less a
    // margin? If not, the table move is searched deeper. If so and that
    // reaches the bound as well, several moves refute this node.
    let singular = 0;
    if (testSingular) {
      const margin = SINGULAR_MARGIN_PER_PLY * depth;
      const target = isMax ? singularScore - margin : singularScore + margin;
      this.excluded = ttMove;
      const value = isMax
        ? this.minimax((depth - 1) >> 1, target - 1, target, true, ply, false, prevMaxStaticEval, prevMinStaticEval, previousMove)
        : this.minimax((depth - 1) >> 1, target, target + 1, false, ply, false, prevMaxStaticEval, prevMinStaticEval, previousMove);
      this.excluded = 0;
      if (searchState.searchAborted) return 0;
      if (isMax ? value < target : value > target) singular = 1;
      else if (!isPvNode && (isMax ? target >= beta : target <= alpha)) return target;
    }

    // --- PVS over the legal moves, in the picker's staged order ---
    const frame = this.pushFrame();
    const picker = this.pickers[frame];
    const quiets = this.quietStack[frame];
    const useCountermove = tuning.enableCountermove;
    const counterIndex = previousMove ? this.countermoveIndex(previousMove) : -1;
    const expectedCounter = useCountermove && counterIndex >= 0 ? this.countermoves[counterIndex] : 0;
    const killers = ply <= this.killerPlyLimit;
    const history = this.histories[frame];
    history.enter(position.sideToMove, this.line[ply + 1] | 0, this.line[ply] | 0);
    picker.reset(position, history, ttMove, killers ? this.killers[ply * 2] : 0, killers ? this.killers[ply * 2 + 1] : 0, expectedCounter);

    let bestMove = 0;
    let bestVal = isMax ? -Infinity : Infinity;
    let legalMoveCount = 0;
    let quietCount = 0;
    for (let move = picker.next(); move !== 0; move = picker.next()) {
      if (excluded !== 0 && moveKey(move) === excluded) continue;
      const moveIndex = legalMoveCount;
      const isQuiet = !isTacticalMoveCode(move);
      if (bestMove && isQuiet && !inCheck && !isPvNode) {
        if (this.latePruning && depth <= LATE_PRUNING_DEPTH && Math.abs(bestVal) < MATE_SCORE_THRESHOLD) {
          const countLimit = isImproving ? 3 + depth * depth : (3 + depth * depth) >> 1;
          const late = moveIndex >= countLimit;
          if (late || (isMax ? alpha - staticEval : staticEval - beta) >= LATE_FUTILITY_BASE + LATE_FUTILITY_PER_PLY * depth) {
            if (late) searchState.lmpPruneCount += 1; else searchState.fpPruneCount += 1;
            picker.skipQuiets();
            continue;
          }
        }
        // Both prunings depend only on the node, the bounds and the number of
        // moves searched, none of which change while quiet moves are skipped,
        // so every later quiet move would be pruned too: the picker drops
        // them without generating them. The counters count the first only.
        // Late-move pruning.
        if (tuning.enableLmp && depth <= tuning.lmpDepthLimit
          && moveIndex >= tuning.lmpMoveCountBase + depth * tuning.lmpMoveCountPerDepth) {
          const evalMargin = tuning.lmpEvalMarginBase + depth * tuning.lmpEvalMarginPerDepth;
          if (isMax ? staticEval + evalMargin <= alpha : staticEval - evalMargin >= beta) {
            searchState.lmpPruneCount += 1;
            picker.skipQuiets();
            continue;
          }
        }
        // Futility pruning.
        if (tuning.enableFp && depth <= tuning.fpDepthLimit) {
          const margin = tuning.fpMarginBase + depth * tuning.fpMarginPerDepth;
          if (isMax ? staticEval + margin <= alpha : staticEval - margin >= beta) {
            searchState.fpPruneCount += 1;
            picker.skipQuiets();
            continue;
          }
        }
      }
      if (this.seePruning && bestMove && !inCheck && !isPvNode && depth <= SEE_PRUNING_DEPTH && !movePromotion(move)
        && Math.abs(bestVal) < MATE_SCORE_THRESHOLD
        && position.exchangeLoss(move) < -(isQuiet ? SEE_QUIET_PER_PLY : SEE_CAPTURE_PER_PLY) * depth) continue;
      let reduction = 0;
      const losingCapture = this.widerLmr && !isQuiet && picker.atLosingCapture;
      if ((isQuiet || losingCapture) && !inCheck && depth >= 2 && (isPvNode ? this.widerLmr && moveIndex >= 3 : moveIndex >= 2)) {
        reduction = tuning.enableLmrTable
          ? LMR_TABLE[clamp(depth, 1, LMR_MAX) * (LMR_MAX + 1) + clamp(moveIndex + 1, 1, LMR_MAX)]
          : 1;
        if (isPvNode || losingCapture) reduction -= 1;
        if (this.killerScore(move, ply) > 0) reduction -= 1;
        if (isImproving) reduction -= 1;
        if (this.historyLmr && isQuiet) {
          reduction -= Math.trunc(history.score(move) / LMR_HISTORY_PER_PLY);
          reduction = clamp(reduction, 0, depth - 1);
        } else {
          if (historyScore(history, move) >= LMR_HISTORY_GOOD_THRESHOLD) reduction -= 1;
          reduction = clamp(reduction, 1, depth - 1);
        }
      }

      position.makeMoveCode(move);
      legalMoveCount += 1;
      this.line[ply + 2] = move;
      // A safe checking move is searched one ply deeper and never reduced.
      let childDepth = depth - 1;
      if (singular !== 0 && moveKey(move) === ttMove) { childDepth = depth; reduction = 0; }
      else if (this.checkExtension && depth + ply < this.extensionLimit && this.isSafeCheck(move)) { childDepth = depth; reduction = 0; }
      let val: number;
      if (moveIndex === 0) {
        val = this.minimax(childDepth, alpha, beta, !isMax, ply + 1, true, nextPrevMax, nextPrevMin, move);
      } else if (isMax) {
        val = this.minimax(childDepth - reduction, alpha, alpha + 1, false, ply + 1, true, nextPrevMax, nextPrevMin, move);
        if (!searchState.searchAborted) {
          if (reduction > 0 && val > alpha) {
            val = this.minimax(childDepth, alpha, alpha + 1, false, ply + 1, true, nextPrevMax, nextPrevMin, move);
          }
          if (val > alpha && val < beta) {
            val = this.minimax(childDepth, alpha, beta, false, ply + 1, true, nextPrevMax, nextPrevMin, move);
          }
        }
      } else {
        val = this.minimax(childDepth - reduction, beta - 1, beta, true, ply + 1, true, nextPrevMax, nextPrevMin, move);
        if (!searchState.searchAborted) {
          if (reduction > 0 && val < beta) {
            val = this.minimax(childDepth, beta - 1, beta, true, ply + 1, true, nextPrevMax, nextPrevMin, move);
          }
          if (val < beta && val > alpha) {
            val = this.minimax(childDepth, alpha, beta, true, ply + 1, true, nextPrevMax, nextPrevMin, move);
          }
        }
      }
      position.undo();

      // An aborted child has no valid score and must not train the heuristics.
      if (searchState.searchAborted) { this.frameTop = frame; return isMax ? -Infinity : Infinity; }

      if (isMax) {
        if (val > bestVal) { bestVal = val; bestMove = move; }
        if (bestVal > alpha) alpha = bestVal;
      } else {
        if (val < bestVal) { bestVal = val; bestMove = move; }
        if (bestVal < beta) beta = bestVal;
      }

      if (beta <= alpha) {
        if (isQuiet) {
          this.storeKiller(move, ply);
          history.update(move, depth, quiets, tuning.enableHistoryMalus ? quietCount : 0);
          if (useCountermove && counterIndex >= 0) this.countermoves[counterIndex] = moveKey(move);
        }
        break;
      }
      if (isQuiet) quiets[quietCount++] = move;
    }
    this.frameTop = frame;

    if (searchState.searchAborted) return bestVal;
    if (legalMoveCount === 0 && excluded !== 0) return isMax ? alpha : beta;
    if (legalMoveCount === 0) return inCheck ? this.matedScore(ply) : this.drawScore();

    if (bestMove && Number.isFinite(bestVal)) {
      const flag = bestVal <= originalAlpha ? TT_UPPER : bestVal >= originalBeta ? TT_LOWER : TT_EXACT;
      if (this.corrections !== null && !inCheck && excluded === 0 && !isTacticalMoveCode(bestMove)
        && Math.abs(bestVal) < MATE_SCORE_THRESHOLD
        && (flag === TT_EXACT || (flag === TT_LOWER ? bestVal > staticEval : bestVal < staticEval))) {
        this.corrections.update(position, bestVal - rawEval, depth);
      }
      if (keyed && !repeated && excluded === 0) table.storeKey(keyLow, keyHigh, depth, normalizeMateScore(bestVal, ply), flag,
        this.keepTableMove && ttMove !== 0 && flag === (isMax ? TT_UPPER : TT_LOWER) ? ttMove : moveKey(bestMove));
    }
    return bestVal;
  }

  /**
   * Called right after making `move`: whether it gives check and does not
   * lose material by static exchange. Only checks pay for the exchange test,
   * which needs the position before the move.
   */
  private isSafeCheck(move: number): boolean {
    const position = this.position;
    if (!position.isInCheck()) return false;
    position.undo();
    const safe = position.staticExchange(move) >= 0;
    position.makeMoveCode(move);
    return safe;
  }

  /** The side to move (the AI at maximizing nodes) has non-pawn material and it is not an endgame. */
  private allowNullMovePruning(isMax: boolean): boolean {
    const white = this.position.whiteNonPawnMaterial;
    const black = this.position.blackNonPawnMaterial;
    const moverWhite = isMax === this.isWhite;
    const mine = moverWhite ? white : black;
    const theirs = moverWhite ? black : white;
    return mine > 0 && !(mine < 1300 && theirs < 1300);
  }

  private qDeadline(): boolean {
    if (searchState.searchAborted) return true;
    return ((++this.qChecks) & Q_TIME_CHECK_MASK) === 0 && checkSearchDeadline();
  }

  /** Captures and promotions; every evasion when in check. */
  quiescence(alpha: number, beta: number, isMax: boolean, ply: number): number {
    searchState.qNodeCount += 1;
    if (this.qDeadline()) return 0;

    const position = this.position;
    const tuning = this.tuning;
    const inCheck = position.isInCheck();
    const originalAlpha = alpha;
    const originalBeta = beta;
    const table = this.table;
    const byPosition = this.positionKey;
    const keyed = this.quiescenceTable && (byPosition ? position.repetitionCount <= 1 : position.hasCompleteHistory);
    let keyLow = 0; let keyHigh = 0; let ttMove = 0;
    if (keyed) {
      keyLow = byPosition ? positionKeyLow(position) : position.transpositionKeyLow;
      keyHigh = byPosition ? positionKeyHigh(position) : position.transpositionKeyHigh;
      if (table.probeKey(keyLow, keyHigh, 0)) {
        ttMove = table.move;
        const score = denormalizeMateScore(table.score, ply);
        if ((table.flag === TT_EXACT || (table.flag === TT_LOWER ? score >= beta : score <= alpha))
          && !position.isInsufficientMaterial() && position.drawHalfmoveClock < 100) return score;
      }
    }
    const frame = this.pushFrame();
    const moves = this.moveStack[frame];
    const scores = this.scoreStack[frame];
    const count = position.generateMoveCodes(moves, !inCheck);

    if (count === 0) {
      if (inCheck) { this.frameTop = frame; return this.matedScore(ply); }
      if (!position.hasLegalMove()) { this.frameTop = frame; return this.drawScore(); }
    }
    if (this.isDraw()) { this.frameTop = frame; return this.drawScore(); }

    const standPat = this.correct(this.evaluate());
    if (!inCheck) {
      if (isMax) {
        if (standPat >= beta) { this.frameTop = frame; return standPat; }
        if (standPat > alpha) alpha = standPat;
      } else {
        if (standPat <= alpha) { this.frameTop = frame; return standPat; }
        if (standPat < beta) beta = standPat;
      }
    }
    if (count === 0) { this.frameTop = frame; return standPat; }

    for (let i = 0; i < count; i += 1) scores[i] = this.orderingScore(moves[i]) + (ttMove !== 0 && moveKey(moves[i]) === ttMove ? TT_MOVE_BONUS : 0);
    sortMoves(moves, scores, 0, count);

    let bestVal = isMax ? (inCheck ? -Infinity : standPat) : (inCheck ? Infinity : standPat);
    let bestMove = 0;
    for (let i = 0; i < count; i += 1) {
      if (this.qDeadline()) { this.frameTop = frame; return 0; }
      const move = moves[i];
      // A capture that loses material in the exchange cannot raise the stand-pat score.
      if (this.seeQuiescence && !inCheck && !movePromotion(move) && position.exchangeLoss(move) < 0) continue;
      position.makeMoveCode(move);
      if ((isMax || this.symmetricPruning) && !inCheck && !movePromotion(move) && tuning.enableQDelta) {
        // Delta pruning, unless the capture gives check: even winning the
        // captured piece cannot bring the score back into the window.
        const gain = VALUE[moveCaptured(move)] + tuning.qDeltaMargin;
        if ((isMax ? standPat + gain < alpha : standPat - gain > beta) && !position.isInCheck()) { position.undo(); continue; }
      }
      const value = this.quiescence(alpha, beta, !isMax, ply + 1);
      position.undo();
      if (searchState.searchAborted) { this.frameTop = frame; return 0; }
      if (isMax) {
        if (value > bestVal) { bestVal = value; bestMove = move; }
        if (bestVal > alpha) alpha = bestVal;
      } else {
        if (value < bestVal) { bestVal = value; bestMove = move; }
        if (bestVal < beta) beta = bestVal;
      }
      if (beta <= alpha) break;
    }
    this.frameTop = frame;
    if (keyed && Number.isFinite(bestVal)) {
      const flag = bestVal <= originalAlpha ? TT_UPPER : bestVal >= originalBeta ? TT_LOWER : TT_EXACT;
      table.storeKey(keyLow, keyHigh, 0, normalizeMateScore(bestVal, ply), flag, moveKey(bestMove));
    }
    return bestVal;
  }

  // --- Root ---

  searchRootDepth(rootMoves: RootMove[], depth: number, difficulty: string, openingPhase: boolean,
    previousOwnMove: PreviousOwnMove | null): { completed: boolean; scores?: number[]; partialScores?: number[] } {
    if (rootMoves.length === 0 || searchState.searchAborted) return { completed: false };
    const tuning = this.tuning;
    const penaltyOf = (move: number) => backtrackPenalty(move, previousOwnMove, tuning);
    // Search the previous best after its selection-time penalty first, so a
    // partial depth always includes it.
    rootMoves.sort((a, b) => (b.rawScore - penaltyOf(b.move)) - (a.rawScore - penaltyOf(a.move)));
    const prevBest = rootMoves[0].rawScore;
    let lo = depth > 1 ? prevBest - ASPIRATION_DELTA : -Infinity;
    let hi = depth > 1 ? prevBest + ASPIRATION_DELTA : Infinity;
    const band = selectionBand(difficulty, openingPhase, tuning);
    const depthScores: number[] = new Array(rootMoves.length);
    const position = this.position;

    this.rootDepth = depth;
    this.extensionLimit = depth + ((depth + 1) >> 1);
    const searchMove = (move: number, alpha: number, beta: number): number => {
      position.makeMoveCode(move);
      this.line[1] = move;
      const extend = this.checkExtension && this.isSafeCheck(move);
      const score = this.minimax(extend ? depth : depth - 1, alpha, beta, false, 0, true, undefined, undefined, move);
      position.undo();
      return score;
    };

    // On a root aspiration failure: open that side completely, or double the window.
    let delta = ASPIRATION_DELTA;
    const widen = (): void => { delta *= 2; };
    const failHigh = (): number => { if (!this.aspirationWidening || delta > 400) return Infinity; widen(); return hi + delta; };
    const failLow = (): number => { if (!this.aspirationWidening || delta > 400) return -Infinity; widen(); return lo - delta; };

    let resolved = 0;
    const aborted = () => (resolved > 0 ? { completed: false, partialScores: depthScores.slice(0, resolved) } : { completed: false });

    retry: for (;;) {
      let bestScore = -Infinity;
      resolved = 0;
      for (let i = 0; i < rootMoves.length; i += 1) {
        const { move } = rootMoves[i];
        if (i === 0) {
          const score = searchMove(move, lo, hi);
          if (searchState.searchAborted) return aborted();
          if (Number.isFinite(hi) && score >= hi) { hi = failHigh(); continue retry; }
          if (score <= lo) { lo = failLow(); continue retry; }
          depthScores[0] = score;
          bestScore = score - penaltyOf(move);
          resolved = 1;
          continue;
        }
        // Probe the selection edge with a zero window; only moves above it
        // need an exact score.
        const penalty = penaltyOf(move);
        const edgeAlpha = (band > 0 ? bestScore - band - 1 : bestScore) + penalty;
        let score = searchMove(move, edgeAlpha, edgeAlpha + 1);
        if (searchState.searchAborted) return aborted();
        if (score <= edgeAlpha) { depthScores[i] = -Infinity; resolved = i + 1; continue; }
        if (Number.isFinite(hi) && score >= hi) { hi = failHigh(); continue retry; }
        score = searchMove(move, edgeAlpha, hi);
        if (searchState.searchAborted) return aborted();
        if (Number.isFinite(hi) && score >= hi) { hi = failHigh(); continue retry; }
        if (score <= edgeAlpha) {
          // Search instability: settle it with an unbounded search.
          score = searchMove(move, -Infinity, Infinity);
          if (searchState.searchAborted) return aborted();
        }
        depthScores[i] = score;
        resolved = i + 1;
        if (score - penalty > bestScore) bestScore = score - penalty;
      }
      return { completed: true, scores: depthScores };
    }
  }

  /** Root order: the given order, then a stable sort by the capture/promotion score. */
  orderRoot(moves: number[]): RootMove[] {
    const scored = moves.map((move) => ({ move, score: this.orderingScore(move) }));
    scored.sort((a, b) => b.score - a.score);
    return scored.map(({ move }) => ({ move, rawScore: this.orderingScore(move) }));
  }
}

/**
 * Iterative deepening over the root moves of `position`. The caller must have
 * excluded draws and positions without a legal move, set the cancellation
 * hook and reset the diagnostics; the position is left as it was on return,
 * but a throw may leave moves applied (callers restore a checkpoint).
 */
export const runKernelSearch = (position: SearchPosition, rootOrder: number[], options: KernelSearchOptions): KernelSearchResult => {
  const kernel = new Kernel(position, options.color, options.tuning, options.table, options.features, options.history);
  const rootMoves = kernel.orderRoot(rootOrder);
  let completedDepth = 0; let partialDepth = 0;
  for (let depth = 1; depth <= options.maxDepth; depth += 1) {
    if (depth > 1 && performance.now() >= options.softDeadline) break;
    setSearchDeadline(depth === 1 ? options.firstDepthDeadline : options.hardDeadline);
    const result = kernel.searchRootDepth(rootMoves, depth, options.difficulty, options.openingPhase, options.previousOwnMove);
    const scores = result.completed ? result.scores : result.partialScores;
    if (scores && scores.length > 0) {
      for (let i = 0; i < rootMoves.length; i += 1) rootMoves[i].rawScore = i < scores.length ? scores[i] : -Infinity;
      if (result.completed) completedDepth = depth; else partialDepth = depth;
    }
    if (searchState.searchAborted) break;
  }
  return { rootMoves, completedDepth, partialDepth };
};

/**
 * The side to move's static evaluation and capture-search score of
 * `position`, with no deadline (research: the Texel data set keeps only
 * positions where the two agree). The position is left as it was.
 */
export const kernelStaticAndQuiescence = (position: SearchPosition, tuning: AiTuning,
  features: Readonly<KernelFeatures> = KERNEL_FEATURES, table?: KernelTranspositionTable): { staticEval: number; quiescence: number } => {
  const color = position.turn;
  // The capture search never reads the table; a small one passed in saves allocating the default.
  const kernel = new Kernel(position, color, tuning, table ?? new KernelTranspositionTable(0), features);
  setSearchDeadline(Infinity);
  searchState.searchAborted = false;
  const staticEval = kernel.staticEvaluation();
  const quiescence = kernel.quiescence(-Infinity, Infinity, true, 0);
  return { staticEval, quiescence };
};
