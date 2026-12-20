import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { limits, pairedStats, replay, schedule, timeLimitMs } from './phase14';

const dir = process.argv[2] ?? 'research/results/phase14';
type Game = typeof schedule[number] & {
  id: number; moves: string[]; samples: number[][]; winner: 'w' | 'b' | null;
  reason: string; timeLimitMs: number;
};
const games: Game[] = [];
for (let shard = 0; shard < 4; shard++) {
  const rows: Game[] = readFileSync(dir + '/shard-' + shard + '.jsonl', 'utf8')
    .trimEnd().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(rows.map(g => g.id), schedule.map((_, i) => i).filter(i => (i >> 1) % 4 === shard));
  for (const g of rows) {
    const { id, level, pair, opening, color, seed, moves, samples, winner, reason } = g;
    assert.deepEqual({ level, pair, opening, color, seed }, schedule[id]);
    assert.equal(g.timeLimitMs, timeLimitMs);
    assert.equal(samples.length, moves.length);
    assert.deepEqual(replay([...opening, ...moves]), { winner, reason });
    games[id] = g;
    if (level === 'easy' && color === 'b') assert.deepEqual(moves, games[id - 1].moves);
  }
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
function metrics(rows: number[][]) {
  const times = rows.map(r => r[0]).sort((a, b) => a - b);
  const depths = rows.map(r => r[1]).sort((a, b) => a - b);
  const n = rows.length;
  return { moves: n, medianDepth: (depths[(n - 1) >> 1] + depths[n >> 1]) / 2,
    meanMs: +(sum(times) / n).toFixed(2), p95Ms: times[Math.ceil(n * .95) - 1],
    maxMs: times[n - 1], overLimit: times.filter(t => t > timeLimitMs).length };
}

const results = Object.keys(limits).map(level => {
  const rows = games.filter(g => g.level === level);
  const samples: number[][][] = [[], []];
  const endings: Record<string, number> = {};
  for (const g of rows) {
    endings[g.reason] = (endings[g.reason] ?? 0) + 1;
    g.samples.forEach((sample, i) => {
      const turn = (g.opening.length + i) % 2 === 0 ? 'w' : 'b';
      const independent = turn === g.color;
      assert.equal(sample.length, 4);
      assert.ok(sample.every(x => Number.isInteger(x) && x >= 0));
      assert.equal(sample[3], Number(independent && level !== 'easy'));
      samples[Number(independent)].push(sample);
    });
  }
  const points = rows.map(g => g.winner === null ? 0.5 : Number(g.winner === g.color));
  return { level, wdl: [1, .5, 0].map(x => points.filter(p => p === x).length),
    white: sum(points.filter((_, i) => rows[i].color === 'w')),
    black: sum(points.filter((_, i) => rows[i].color === 'b')),
    ...pairedStats(points), endings, independent: metrics(samples[1]), legacy: metrics(samples[0]) };
});
console.log(JSON.stringify(results, null, 2));
