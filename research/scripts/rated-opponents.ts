/**
 * Measures the level-test opponents (src/utils/ratedOpponents.ts) against each
 * other with the app's own move code.
 *
 *   npx tsx research/scripts/rated-opponents.ts --a 1350:0 --b 1350:0.3 --games 100 [--jobs 4]
 *
 * An opponent is `<Stockfish Elo>:<easy move share>`, or
 * `ts:<ms>:<easy move share>` for the app's own search, as a yardstick that
 * shares no code with Stockfish, or `skill:<level>:<ms>` for Stockfish at a
 * skill level on one thread (20 is full strength). With --b-engine <script>
 * and --b-nodes <count>, b plays another UCI engine for Node, such as the
 * previous Stockfish with the search it had in the app. Colors alternate, and
 * each opening is played twice.
 * Prints a's score and the rating difference.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import type { RatedOpponent } from '../../src/utils/ratedOpponents';
import { describeGameResult } from '../../src/utils/gameResult';
import { computeRatedMove } from '../../src/workers/aiWorkerRuntime';
import { StockfishWasmAdapter } from '../../src/workers/stockfishWasmAdapter';
import { TsEngineAdapter } from '../../src/workers/tsEngineAdapter';
import { startStockfishProcess } from './stockfish-node';

const arg = (name: string, fallback?: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index < 0 ? fallback : process.argv[index + 1];
  if (value === undefined) throw new Error(`--${name} is required`);
  return value;
};
const parseOpponent = (text: string): RatedOpponent | { tsMs: number; easyMoveShare: number } | { skill: number; ms: number } => {
  if (text.startsWith('skill:')) {
    const [, skill, ms] = text.split(':').map(Number);
    return { skill, ms };
  }
  if (text.startsWith('ts:')) {
    const [, ms, easyMoveShare] = text.split(':').map(Number);
    return { tsMs: ms, easyMoveShare: easyMoveShare || 0 };
  }
  const [elo, share] = text.split(':').map(Number);
  return { rating: elo, stockfishElo: elo, easyMoveShare: share || 0 };
};
const a = parseOpponent(arg('a'));
const b = parseOpponent(arg('b'));
const games = Number(arg('games', '100'));
const jobs = Number(arg('jobs', '4'));
const shard = Number(arg('shard', '-1'));

const OPENINGS = [
  '', 'e4 e5 Nf3 Nc6', 'd4 d5 c4 e6', 'e4 c5 Nf3 d6', 'c4 e5 Nc3 Nf6', 'd4 Nf6 c4 g6', 'e4 e6 d4 d5',
  'e4 c6 d4 d5', 'Nf3 d5 g3 Nf6', 'e4 d5 exd5 Qxd5', 'd4 f5 g3 Nf6', 'e4 e5 Bc4 Nf6', 'd4 d5 Nf3 Nf6',
];
const MAX_PLIES = 400;

const createSide = (engine?: string, nodes?: number) => {
  const ts = new TsEngineAdapter();
  const stockfish = new StockfishWasmAdapter({
    resolveThreads: () => 1,
    resolveHashMb: () => 16,
    initTimeoutMs: 20_000,
    createEngine: startStockfishProcess(engine, nodes),
  });
  return { adapter: (backend: string) => (backend === 'ts' ? ts : stockfish), dispose: () => stockfish.dispose() };
};

const playShard = async (): Promise<void> => {
  const sides = { a: createSide(), b: createSide(arg('b-engine', '') || undefined, Number(arg('b-nodes', '0'))) };
  for (let index = shard; index < games; index += jobs) {
    const aIsWhite = index % 2 === 0;
    const game = new Chess();
    // The moves since the last irreversible one, as the app sends them. Kept
    // here because chess.js rebuilds the whole game to list its history.
    let historyStartFen = game.fen();
    let history: string[] = [];
    let plies = 0;
    const play = (san: string): void => {
      const move = game.move(san);
      plies += 1;
      history.push(move.lan);
      const [, , rightsBefore] = move.before.split(' ');
      const [, , rightsAfter, , halfMoves] = move.after.split(' ');
      if (halfMoves !== '0' && rightsBefore === rightsAfter) return;
      historyStartFen = move.after;
      history = [];
    };
    OPENINGS[(index >> 1) % OPENINGS.length].split(' ').filter(Boolean).forEach(play);
    let result = describeGameResult(game, null);
    while (!result && plies < MAX_PLIES) {
      const aMoves = (game.turn() === 'w') === aIsWhite;
      const opponent = aMoves ? a : b;
      const { adapter } = sides[aMoves ? 'a' : 'b'];
      const input = { fen: game.fen(), history, historyStartFen, historyTruncated: false, difficulty: 'rated' };
      const move = await ('skill' in opponent
        ? adapter('stockfish-wasm').computeBestMove({ ...input, difficulty: 'custom', stockfishSkillLevel: opponent.skill, timeLimitMs: opponent.ms })
        : 'tsMs' in opponent
        ? adapter('ts').computeBestMove({ ...input, difficulty: Math.random() < opponent.easyMoveShare ? 'easy' : 'hard', timeLimitMs: opponent.tsMs, tsSearchKernel: 'independent' })
        : computeRatedMove(opponent, input, adapter));
      if (!move) throw new Error(`no move in ${game.fen()}`);
      play(move);
      result = describeGameResult(game, null);
    }
    const winner = result?.winner ?? null;
    console.log(JSON.stringify({ score: winner === null ? 0.5 : (winner === 'w') === aIsWhite ? 1 : 0, plies }));
  }
  sides.a.dispose();
  sides.b.dispose();
  process.exit(0);
};

const elo = (score: number): number => -400 * Math.log10(1 / Math.min(0.9999, Math.max(0.0001, score)) - 1);

const runAll = async (): Promise<void> => {
  const scores: number[] = [];
  let plies = 0;
  await Promise.all(Array.from({ length: jobs }, (_, index) => new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [
      '--import', 'tsx', fileURLToPath(import.meta.url), ...process.argv.slice(2), '--shard', String(index),
    ], { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.on('close', (code) => {
      for (const line of output.split('\n').filter((entry) => entry.startsWith('{"score"'))) {
        const record = JSON.parse(line) as { score: number; plies: number };
        scores.push(record.score);
        plies += record.plies;
      }
      if (code === 0) resolve(); else reject(new Error(`shard ${index} exited with ${code}`));
    });
  })));
  const total = scores.length;
  const count = (value: number) => scores.filter((score) => score === value).length;
  const mean = scores.reduce((sum, score) => sum + score, 0) / total;
  const error = 1.96 * Math.sqrt(scores.reduce((sum, score) => sum + (score - mean) ** 2, 0) / total / total);
  console.log(JSON.stringify({
    a: arg('a'), b: arg('b'), games: total,
    wins: count(1), draws: count(0.5), losses: count(0), score: Number(mean.toFixed(3)),
    ratingDifference: Math.round(elo(mean)),
    interval95: [Math.round(elo(mean - error)), Math.round(elo(mean + error))],
    averagePlies: Math.round(plies / total),
  }));
};

await (shard >= 0 ? playShard() : runAll());
