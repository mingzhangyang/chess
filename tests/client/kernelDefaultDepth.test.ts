import test from 'node:test';
import assert from 'node:assert/strict';
import { searchForComparison } from '../../src/utils/chess-ai/independentSearch';
import { selfPlayHistoryPositions } from './fixtures/selfPlayHistory';

test('default kernel keeps its deep search trees (phase 16)', () => {
  const inputs = selfPlayHistoryPositions([40, 80]);
  for (const [ply, maxDepth, move, score, nodes, qNodes] of [
    [40, 7, 'g1g5', -120, 10880, 7994],
    [80, 16, 'b4b5', 999992, 133175, 28876],
  ] as const) {
    const result = searchForComparison({
      backend: 'independent', input: inputs.get(ply)!, maxDepth, timeLimitMs: 60_000, random: () => 0,
    });
    assert.deepEqual([result.completedDepth, result.uci, result.score, result.diagnostics.nodes, result.diagnostics.qNodes],
      [maxDepth, move, score, nodes, qNodes]);
  }
});
