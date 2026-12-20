import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizePairs } from '../../research/scripts/summarize-movegen.mjs';

const run = (a: number, b: number) => ({
  summary: {
    node: 'test', cpu: 'test', positions: 2,
    generatorSha256: { baseline: 'a'.repeat(64), candidate: 'b'.repeat(64) },
  },
  rows: [
    { name: 'short', depth: 3, nodes: 1, qNodes: 2, ms: [[10, a], [10, b]] },
    { name: 'long', depth: 5, nodes: 10, qNodes: 20, ms: [[100, 80], [200, 160]] },
  ],
  timed: [{ name: 'long', depths: [5, 6] }],
});

test('pool matched pairs by position before computing the suite median', () => {
  const result = summarizePairs([run(9, 10), run(8, 13)]);
  assert.equal(result.positions[0].savingPct, 5);
  assert.equal(result.medianSavingPct, 12.5);
  assert.deepEqual(result.p95Ms, [200, 160]);
  assert.deepEqual(result.depths, [{ name: 'long', median: [5, 6] }]);
});

test('reject mismatched trees, missing samples and invalid durations', () => {
  for (const change of [
    (r: ReturnType<typeof run>) => { r.summary.generatorSha256.baseline = 'c'.repeat(64); },
    (r: ReturnType<typeof run>) => { r.summary.generatorSha256.candidate = 'c'.repeat(64); },
    (r: ReturnType<typeof run>) => r.rows[1].qNodes++,
    (r: ReturnType<typeof run>) => r.rows[0].ms.pop(),
    (r: ReturnType<typeof run>) => r.timed.pop(),
    (r: ReturnType<typeof run>) => { r.rows[0].ms[0][1] = 0; },
  ]) {
    const altered = run(9, 10);
    change(altered);
    assert.throws(() => summarizePairs([run(9, 10), altered]));
  }
});

test('keep evaluation comparisons separate from generator comparisons', () => {
  const { summary, ...data } = run(9, 10);
  const { generatorSha256, ...runtime } = summary;
  const evaluation = { ...data, summary: { ...runtime, evaluationSha256: generatorSha256 } };
  assert.deepEqual(summarizePairs([evaluation]).evaluationSha256, generatorSha256);
  assert.throws(() => summarizePairs([evaluation, run(9, 10)]));
});

test('state comparisons require matching combined source digests', () => {
  const { summary, ...data } = run(9, 10);
  const { generatorSha256, ...runtime } = summary;
  const state = { ...data, summary: { ...runtime, stateSha256: generatorSha256 } };
  assert.deepEqual(summarizePairs([state]).stateSha256, generatorSha256);
  assert.throws(() => summarizePairs([state, run(9, 10)]));
  const other = structuredClone(state);
  other.summary.stateSha256.baseline = 'c'.repeat(64);
  assert.throws(() => summarizePairs([state, other]));
});
