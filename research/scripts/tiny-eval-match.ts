/**
 * Plays the kernel with one evaluation against the kernel with another, to
 * measure what an evaluation is worth in games (research/tiny-eval/README.md).
 *
 *   node --import tsx research/scripts/tiny-eval-match.ts --a research/tiny-eval/tinyEvaluation.mjs --b kernel --games 200
 *
 * A side is `kernel` (the app's evaluation), `material` (piece values only) or
 * a module whose default export scores the 64 squares from White's side in
 * centipawns. The search is the same for both. The SPRT openings are played
 * with both colors, at a fixed time per move (--move-time, 50 ms).
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveAiTuning } from '../../src/utils/chessAI';
import { resetSearchCounters, searchState } from '../../src/utils/chess-ai/chessAISearchDiagnostics';
import { setSearchDeadline } from '../../src/utils/chess-ai/chessAISearchTiming';
import { KernelEvaluator } from '../../src/utils/chess-ai/independent/kernelEvaluation';
import { backtrackPenalty, runKernelSearch } from '../../src/utils/chess-ai/independent/kernelSearch';
import { previousOwnMoveFromHistory } from '../../src/utils/chess-ai/independent/kernelEngine';
import { KernelTranspositionTable } from '../../src/utils/chess-ai/independent/kernelTranspositionTable';
import { MAX_MOVES, moveCodeToUci } from '../../src/utils/chess-ai/independent/moveCode';
import { SearchPosition } from '../../src/utils/chess-ai/searchPosition';
import { STANDARD_FEN, toSearchMove } from './texel/dataset';

type Evaluation = (squares: Int8Array) => number;
type Side = { evaluation?: Evaluation; table: KernelTranspositionTable; nodes: number; depth: number; moves: number };

const arg = (name: string, fallback?: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index < 0 ? fallback : process.argv[index + 1];
  if (value === undefined) throw new Error(`--${name} is required`);
  return value;
};
const names = { a: arg('a'), b: arg('b', 'kernel') };
const games = Number(arg('games', '200'));
const jobs = Number(arg('jobs', '4'));
const shard = Number(arg('shard', '-1'));
const moveTimeMs = Number(arg('move-time', '50'));
const MAX_PLIES = 400;
/** A game is won when both sides agree on this score for this many plies. */
const DECIDED_SCORE = 1000;
const DECIDED_PLIES = 8;
const TUNING = resolveAiTuning({ openingBookEnabled: false });

const MATERIAL = [0, 100, 320, 330, 500, 900, 0];
const material: Evaluation = (squares) => {
  let score = 0;
  for (const piece of squares) score += Math.sign(piece) * MATERIAL[Math.abs(piece)];
  return score;
};
const loadEvaluation = async (name: string): Promise<Evaluation | undefined> => {
  if (name === 'kernel') return undefined;
  if (name === 'material') return material;
  return ((await import(pathToFileURL(resolve(name)).href)) as { default: Evaluation }).default;
};

/** The evaluation of the side whose search is running; undefined is the kernel's own. */
let active: Evaluation | undefined;
const kernelEvaluate = KernelEvaluator.prototype.evaluate;
KernelEvaluator.prototype.evaluate = function evaluate(position, color) {
  if (!active) return kernelEvaluate.call(this, position, color);
  const score = Math.round(active(position.squares));
  return color === 'w' ? score : -score;
};

const searchMove = (position: SearchPosition, side: Side, history: string[]): { uci: string; score: number } => {
  const buffer = new Int32Array(MAX_MOVES);
  const rootOrder = Array.from(buffer.subarray(0, position.generateMoveCodes(buffer)));
  const previousOwnMove = previousOwnMoveFromHistory(position, history);
  active = side.evaluation;
  resetSearchCounters();
  searchState.searchAborted = false;
  const start = performance.now();
  const deadline = start + moveTimeMs;
  const { rootMoves, completedDepth } = runKernelSearch(position, rootOrder, {
    color: position.turn, tuning: TUNING, difficulty: 'expert', maxDepth: 20, openingPhase: history.length < 8, previousOwnMove,
    softDeadline: deadline, hardDeadline: deadline, firstDepthDeadline: start + Math.max(moveTimeMs, 250), table: side.table,
  });
  setSearchDeadline(Infinity);
  side.nodes += searchState.nodeCount + searchState.qNodeCount;
  side.depth += completedDepth;
  side.moves += 1;
  const scores = rootMoves.map(({ move, rawScore }) => rawScore - backtrackPenalty(move, previousOwnMove, TUNING));
  const best = scores.indexOf(Math.max(...scores));
  return { uci: moveCodeToUci(rootMoves[best].move), score: scores[best] };
};

/** White's score: 1, 0.5 or 0. */
const playGame = (opening: string[], white: Side, black: Side): number => {
  const moves = [...opening];
  let streak = 0;
  for (;;) {
    const position = SearchPosition.fromHistory(STANDARD_FEN, moves.map(toSearchMove), { historyComplete: true });
    const whiteToMove = position.turn === 'w';
    if (!position.hasLegalMove()) return position.isInCheck() ? Number(!whiteToMove) : 0.5;
    if (position.repetitionCount >= 3 || position.isInsufficientMaterial()
      || position.drawHalfmoveClock >= 100 || moves.length >= MAX_PLIES) return 0.5;
    const { uci, score } = searchMove(position, whiteToMove ? white : black, moves);
    const forWhite = whiteToMove ? score : -score;
    if (Math.abs(forWhite) < DECIDED_SCORE) streak = 0;
    else streak = Math.sign(streak) === Math.sign(forWhite) ? streak + Math.sign(forWhite) : Math.sign(forWhite);
    if (Math.abs(streak) >= DECIDED_PLIES) return Number(streak > 0);
    moves.push(uci);
  }
};

const playShard = async (): Promise<void> => {
  const evaluations = { a: await loadEvaluation(names.a), b: await loadEvaluation(names.b) };
  const openings = JSON.parse(readFileSync('research/results/kernel-sprt/openings.json', 'utf8')) as string[][];
  // Both games of an opening are played by one shard.
  for (let pair = shard; pair < games / 2; pair += jobs) {
    // Spread the pairs over the list, whose neighbours are alike.
    const opening = openings[(pair * 97) % openings.length];
    const scores = [true, false].map((aIsWhite) => {
      const side = (evaluation?: Evaluation): Side => ({ evaluation, table: new KernelTranspositionTable(), nodes: 0, depth: 0, moves: 0 });
      const a = side(evaluations.a);
      const b = side(evaluations.b);
      const white = aIsWhite ? playGame(opening, a, b) : playGame(opening, b, a);
      return { score: aIsWhite ? white : 1 - white, a, b };
    });
    const total = (key: 'a' | 'b', field: 'nodes' | 'depth' | 'moves') => scores.reduce((sum, game) => sum + game[key][field], 0);
    console.log(JSON.stringify({
      scores: scores.map(({ score }) => score),
      ...Object.fromEntries((['a', 'b'] as const).flatMap((key) => (['nodes', 'depth', 'moves'] as const).map((field) => [`${key}-${field}`, total(key, field)]))),
    }));
  }
};

const playMatch = async (): Promise<void> => {
  const pairs: { scores: number[]; [key: string]: number | number[] }[] = [];
  await Promise.all(Array.from({ length: jobs }, (_, index) => new Promise<void>((done, failed) => {
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), ...process.argv.slice(2), '--shard', String(index)],
      { stdio: ['ignore', 'pipe', 'inherit'] });
    createInterface({ input: child.stdout }).on('line', (line) => pairs.push(JSON.parse(line)));
    child.on('exit', (code) => (code === 0 ? done() : failed(new Error(`shard ${index} exited with ${code}`))));
  })));
  const scores = pairs.flatMap((pair) => pair.scores);
  // The two games of an opening are one sample.
  const means = pairs.map((pair) => (pair.scores[0] + pair.scores[1]) / 2);
  const mean = means.reduce((sum, value) => sum + value, 0) / means.length;
  const error = 1.96 * Math.sqrt(means.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (means.length - 1) / means.length);
  const elo = (score: number) => Math.round(400 * Math.log10(Math.min(0.999, Math.max(0.001, score)) / (1 - Math.min(0.999, Math.max(0.001, score)))));
  const perMove = (key: string, field: string) => pairs.reduce((sum, pair) => sum + Number(pair[`${key}-${field}`]), 0)
    / pairs.reduce((sum, pair) => sum + Number(pair[`${key}-moves`]), 0);
  console.log(JSON.stringify({
    a: names.a, b: names.b, moveTimeMs, games: scores.length,
    wins: scores.filter((s) => s === 1).length, draws: scores.filter((s) => s === 0.5).length, losses: scores.filter((s) => s === 0).length,
    ratingDifference: elo(mean), interval95: [elo(mean - error), elo(mean + error)],
    nodesPerMove: [Math.round(perMove('a', 'nodes')), Math.round(perMove('b', 'nodes'))],
    depth: [Number(perMove('a', 'depth').toFixed(1)), Number(perMove('b', 'depth').toFixed(1))],
  }));
};

await (shard >= 0 ? playShard() : playMatch());
