import test from 'node:test';
import assert from 'node:assert/strict';
import { searchForComparison } from '../../src/utils/chess-ai/independentSearch';
import { selfPlayHistoryPositions } from './fixtures/selfPlayHistory';

test('default kernel preserves the Phase 13.1 deep search trees', () => {
  const inputs = selfPlayHistoryPositions([40, 80]);
  for (const [ply, maxDepth, move, score, nodes, qNodes] of [
    [40, 7, 'd1c1', -121, 58475, 55335],
    [80, 11, 'b4b5', 999992, 138072, 59089],
  ] as const) {
    const result = searchForComparison({
      backend: 'independent', input: inputs.get(ply)!, maxDepth, timeLimitMs: 60_000, random: () => 0,
    });
    assert.deepEqual([result.completedDepth, result.uci, result.score, result.diagnostics.nodes, result.diagnostics.qNodes],
      [maxDepth, move, score, nodes, qNodes]);
  }
});
