import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { describeGameResult } from '../../src/utils/gameResult';
import { shuffleOpeningPairs } from './sprt-openings';

const source = JSON.parse(readFileSync('research/results/kernel-sprt/openings.json', 'utf8'));
const openings = shuffleOpeningPairs(source, 14).slice(0, 50);
const positions = openings.map(line => {
  const game = new Chess();
  for (const move of line) game.move(move);
  return game.fen().split(' ').slice(0, 4).join(' ');
});
assert.equal(new Set(positions).size, 50);

export const limits = { expert: 50, hard: 16, medium: 16, easy: 16 };
export const schedule = Object.entries(limits).flatMap(([level, count]) =>
  openings.slice(0, count).flatMap((opening, pair) => {
    const seed = { w: 14000 + pair * 2, b: 14001 + pair * 2 };
    return (['w','b'] as const).map(color => ({ level, pair, opening, color, seed }));
  }));
export const timeLimitMs = 300;
export const maxPlies = 400;

export function replay(moves: string[]) {
  const game = new Chess();
  assert.ok(moves.length <= maxPlies);
  for (const uci of moves) {
    assert.equal(describeGameResult(game, null), null);
    assert.equal(game.move(uci).lan, uci);
  }
  const result = describeGameResult(game, null);
  assert.ok(result || moves.length === maxPlies);
  return { winner: result?.winner ?? null, reason: result?.reason ?? 'maxPlies' };
}

function elo(p: number) {
  if (p === 1 || p === 0) return p === 1 ? '+∞' : '−∞';
  return Math.round(400 * Math.log10(p / (1 - p)));
}

export function pairedStats(points: number[]) {
  assert.ok(points.length > 0 && points.length % 2 === 0);
  const pairs = points.length / 2;
  const score = points.reduce((sum, x) => sum + x, 0) / points.length;
  // Equal weighting: each independent bounded observation is the mean of two games.
  const radius = Math.sqrt(Math.log(40) / (2 * pairs));
  const score95 = [Math.max(0, score - radius), Math.min(1, score + radius)];
  return { pairs, score, score95, elo: elo(score), elo95: score95.map(elo) };
}
