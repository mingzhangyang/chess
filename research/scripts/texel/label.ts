/**
 * Stockfish's judgement of the Texel positions, as tuning targets.
 *
 *   node --import tsx research/scripts/texel/label.ts --jobs 4   # positions.jsonl -> positions-stockfish.jsonl
 *   node --import tsx research/scripts/texel/tune.ts --tune --positions research/results/texel/positions-stockfish.jsonl
 *
 * All positions of a game share its result, so 4,000 games teach little about
 * a single weight. Here every position gets its own target: the expected score
 * for the score of the app's Stockfish after a search of NODES nodes on one
 * thread. The file has the format of positions.jsonl, with that target as the
 * result.
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import type { DataPosition } from './dataset';

const ROOT = 'research/results/texel';
const NODES = 4000;
/** Points of a logistic curve through the results of the self-play games: 280 centipawns are odds of e to 1. */
const CENTIPAWNS_PER_LOGIT = 280;
const MATE_CENTIPAWNS = 3000;

/** The score in a UCI info line from White's side, or undefined if it has none or only a bound. */
export const whiteCentipawns = (info: string, sideToMove: string): number | undefined => {
  const match = / score (cp|mate) (-?\d+)(?! (?:lower|upper)bound)\b/.exec(info);
  if (!match) return undefined;
  const value = match[1] === 'cp' ? Number(match[2]) : Math.sign(Number(match[2])) * MATE_CENTIPAWNS;
  return sideToMove === 'w' ? value : -value;
};

export const expectedScore = (centipawns: number): number => 1 / (1 + Math.exp(-centipawns / CENTIPAWNS_PER_LOGIT));

/** Expected scores of `positions`, by one engine process. */
const labelWithEngine = async (positions: DataPosition[], onDone: () => void): Promise<(number | undefined)[]> => {
  const script = createRequire(import.meta.url).resolve('stockfish/bin/stockfish-19-lite.js');
  const engine = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: engine.stdout })[Symbol.asyncIterator]();
  const send = (command: string) => engine.stdin.write(`${command}\n`);
  send('setoption name Threads value 1');
  send('setoption name Hash value 16');
  const labels: (number | undefined)[] = [];
  for (const { fen } of positions) {
    send(`position fen ${fen}`);
    send(`go nodes ${NODES}`);
    let score: number | undefined;
    for (;;) {
      const { value: line, done } = await lines.next();
      if (done) throw new Error('Stockfish stopped');
      if (line.startsWith('bestmove')) break;
      score = whiteCentipawns(line, fen.split(' ')[1]) ?? score;
    }
    labels.push(score === undefined ? undefined : expectedScore(score));
    onDone();
  }
  engine.kill();
  return labels;
};

const main = async (jobs: number): Promise<void> => {
  const positions = readFileSync(`${ROOT}/positions.jsonl`, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as DataPosition);
  let done = 0;
  const started = Date.now();
  const report = () => {
    done += 1;
    if (done % 25_000 === 0) console.log(`${done} of ${positions.length}, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  };
  const size = Math.ceil(positions.length / jobs);
  const labels = (await Promise.all(Array.from({ length: jobs }, (_, job) => (
    labelWithEngine(positions.slice(job * size, (job + 1) * size), report))))).flat();
  const lines = positions.flatMap((position, index) => {
    const result = labels[index];
    return result === undefined ? [] : [JSON.stringify({ ...position, result: Number(result.toFixed(4)) })];
  });
  writeFileSync(`${ROOT}/positions-stockfish.jsonl`, `${lines.join('\n')}\n`);
  console.log(`${lines.length} positions labelled in ${((Date.now() - started) / 1000).toFixed(0)} s`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const index = process.argv.indexOf('--jobs');
  await main(index < 0 ? 4 : Number(process.argv[index + 1]));
}
