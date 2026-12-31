/**
 * Several versions of the kernel against Stockfish at full strength with few
 * nodes per move. Unlike UCI_Elo, that opponent plays no weak moves on
 * purpose, and the node count can make it an even match, where a change of
 * strength shows best. Every version plays the same openings and colors.
 *
 *   git worktree add ../old <commit> && ln -s "$PWD/node_modules" ../old/node_modules
 *   node --import tsx research/scripts/kernel-vs-stockfish-nodes.ts --old ../old --new . --out games.jsonl
 *   node --import tsx research/scripts/kernel-vs-stockfish-nodes.ts --report --out games.jsonl
 *
 * Options: --nodes 900, --move-time 100 (ms, for the kernels), --openings 300
 * (of the SPRT openings), --jobs 4.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Chess } from 'chess.js';
import { describeGameResult } from '../../src/utils/gameResult';
import { startStockfishProcess } from './stockfish-node';

type Version = 'old' | 'new';
type GameRecord = { opening: number; kernelColor: 'w' | 'b'; kernel: Version; score: number; plies: number };
type Kernel = { chooseMove: (game: Chess, history: string[]) => Promise<string>; clear: () => void };

const arg = (name: string, fallback?: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index < 0 ? fallback : process.argv[index + 1];
  if (value === undefined) throw new Error(`--${name} is required`);
  return value;
};
const out = arg('out');
const nodes = Number(arg('nodes', '900'));
const moveTimeMs = Number(arg('move-time', '100'));
const openingCount = Number(arg('openings', '300'));
const jobs = Number(arg('jobs', '4'));
const shard = Number(arg('shard', '-1'));
const MAX_PLIES = 400;

const play = (game: Chess, uci: string) => game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

const loadKernel = async (root: string): Promise<Kernel> => {
  const { TsEngineAdapter, clearLoadedKernelSearchTable } = await import(
    pathToFileURL(join(resolve(root), 'src/workers/tsEngineAdapter.ts')).href) as typeof import('../../src/workers/tsEngineAdapter');
  const adapter = new TsEngineAdapter();
  return {
    clear: clearLoadedKernelSearchTable,
    chooseMove: async (game, history) => {
      const san = await adapter.computeBestMove({ fen: game.fen(), history: [...history], difficulty: 'expert',
        tuning: { openingBookEnabled: false }, timeLimitMs: moveTimeMs, tsSearchKernel: 'independent' });
      if (!san) throw new Error(`no move in ${game.fen()}`);
      const { from, to, promotion } = new Chess(game.fen()).move(san);
      return `${from}${to}${promotion ?? ''}`;
    },
  };
};

const startStockfish = async () => {
  let onLine: (line: string) => void = () => {};
  const engine = await startStockfishProcess()((line) => onLine(line), (error) => { throw error; });
  const ask = (commands: string[], reply: string) => new Promise<string>((done) => {
    onLine = (line) => { if (line.startsWith(reply)) done(line); };
    commands.forEach((command) => engine.postMessage(command));
  });
  await ask(['uci'], 'uciok');
  return {
    newGame: () => ask(['setoption name Threads value 1', 'setoption name Hash value 16', 'ucinewgame', 'isready'], 'readyok'),
    chooseMove: async (history: string[]) => (
      await ask([`position startpos moves ${history.join(' ')}`, `go nodes ${nodes}`], 'bestmove')).split(' ')[1],
  };
};

const playShard = async (): Promise<void> => {
  const kernels: Record<Version, Kernel> = { old: await loadKernel(arg('old')), new: await loadKernel(arg('new')) };
  const stockfish = await startStockfish();
  const openings = JSON.parse(readFileSync('research/results/kernel-sprt/openings.json', 'utf8')) as string[][];
  for (let opening = shard; opening < openingCount; opening += jobs) {
    // In turns, so that neither version always gets the quieter machine.
    const order: Version[] = opening % 2 ? ['new', 'old'] : ['old', 'new'];
    for (const kernelColor of ['w', 'b'] as const) {
      for (const kernel of order) {
        const game = new Chess();
        const history = [...openings[(opening * 97) % openings.length]];
        history.forEach((uci) => play(game, uci));
        kernels[kernel].clear();
        await stockfish.newGame();
        let result = describeGameResult(game, null);
        while (!result && history.length < MAX_PLIES) {
          const uci = game.turn() === kernelColor ? await kernels[kernel].chooseMove(game, history) : await stockfish.chooseMove(history);
          play(game, uci);
          history.push(uci);
          result = describeGameResult(game, null);
        }
        const winner = result?.winner ?? null;
        const record: GameRecord = { opening, kernelColor, kernel, score: winner === null ? 0.5 : Number(winner === kernelColor), plies: history.length };
        appendFileSync(out, `${JSON.stringify(record)}\n`);
      }
    }
  }
  process.exit(0);
};

const playMatch = async (): Promise<void> => {
  writeFileSync(out, '', { flag: 'wx' }); // never add to an earlier match
  await Promise.all(Array.from({ length: jobs }, (_, index) => new Promise<void>((done, failed) => {
    spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), ...process.argv.slice(2), '--shard', String(index)], { stdio: 'inherit' })
      .on('exit', (code) => (code === 0 ? done() : failed(new Error(`shard ${index} exited with ${code}`))));
  })));
};

const elo = (score: number): number => 400 * Math.log10(score / (1 - score));

/** The scores and their difference; its interval resamples whole openings. */
const report = (): void => {
  const records = readFileSync(out, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as GameRecord);
  const openings = new Map<number, Record<Version, number[]>>();
  for (const { opening, kernel, score } of records) {
    if (!openings.has(opening)) openings.set(opening, { old: [], new: [] });
    openings.get(opening)![kernel].push(score);
  }
  // Only openings that both versions finished with both colors.
  const pairs = [...openings.values()].filter((entry) => entry.old.length === 2 && entry.new.length === 2);
  const mean = (sample: typeof pairs, kernel: Version) => sample.reduce((sum, entry) => sum + entry[kernel][0] + entry[kernel][1], 0) / sample.length / 2;
  let seed = 1;
  const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  const samples = Array.from({ length: 20_000 }, () => {
    const sample = pairs.map(() => pairs[random(pairs.length)]);
    return elo(mean(sample, 'new')) - elo(mean(sample, 'old'));
  }).sort((x, y) => x - y);
  for (const kernel of ['old', 'new'] as const) {
    const scores = pairs.flatMap((entry) => entry[kernel]);
    const count = (value: number) => scores.filter((score) => score === value).length;
    console.log(`${kernel}: ${scores.length} games, ${count(1)} won, ${count(0.5)} drawn, ${count(0)} lost, ${(100 * mean(pairs, kernel)).toFixed(1)}%`);
  }
  console.log(`new - old: ${Math.round(elo(mean(pairs, 'new')) - elo(mean(pairs, 'old')))} [${Math.round(samples[500])}, ${Math.round(samples[19_499])}] Elo`);
};

if (process.argv.includes('--report')) report();
else await (shard >= 0 ? playShard() : playMatch());
