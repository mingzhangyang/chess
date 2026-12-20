// Run from repo root with Node 22. Pass the baseline searchPosition.ts as argv[2].
// Both bundles use the same dependencies, fixtures, features and build options.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { build } from 'esbuild';

async function bundle(source) {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { goldenCases, runGoldenCase } from './tests/client/fixtures/kernelGolden';
      export { searchForComparison } from './src/utils/chess-ai/independentSearch';
    ` },
    platform: 'node', format: 'esm', bundle: true, write: false,
    plugins: [{
      name: 'generator',
      setup(builder) {
        builder.onLoad({ filter: /\/chess-ai\/searchPosition\.ts$/ }, () => ({
          contents: source, loader: 'ts', resolveDir: process.cwd() + '/src/utils/chess-ai',
        }));
      },
    }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
}
const baseline = readFileSync(process.argv[2], 'utf8');
const candidate = readFileSync('src/utils/chess-ai/searchPosition.ts', 'utf8');
assert.notEqual(baseline, candidate);
const engines = [await bundle(baseline), await bundle(candidate)];
const cases = engines[0].goldenCases().filter(c => !c.tuning && !c.name.includes('no history'));
const controls = cases.filter(c => ['ply 40', 'ply 80'].includes(c.name));
for (const c of controls) c.depth = c.name === 'ply 40' ? 7 : 11;
const rows = cases.map(({ name, depth }) => ({ name, depth, ms: [] }));
const order = i => i % 2 ? [1, 0] : [0, 1];
const references = [];
for (let round = -2; round < 8; round++) {
  for (const [i, c] of cases.entries()) {
    const ms = [];
    for (const id of order(i + round)) {
      const start = performance.now();
      const result = controls.includes(c)
        ? engines[id].searchForComparison({
          backend: 'independent', input: c.input, maxDepth: c.depth, timeLimitMs: 60_000, random: () => 0,
        })
        : engines[id].runGoldenCase(c);
      ms[id] = +(performance.now() - start).toFixed(3);
      assert.equal(result.completedDepth, c.depth);
      references[i] ??= result;
      assert.deepEqual(result, references[i], c.name);
      rows[i].nodes = (result.counters ?? result.diagnostics).nodes;
      rows[i].qNodes = (result.counters ?? result.diagnostics).qNodes;
    }
    if (round >= 0) rows[i].ms.push(ms);
  }
}
const timed = [];
for (let round = 0; round < 6; round++) {
  for (const [i, c] of controls.entries()) {
    const depths = [];
    for (const id of order(round + i)) {
      const result = engines[id].searchForComparison({
        backend: 'independent', input: c.input, timeLimitMs: 400, random: () => 0,
      });
      depths[id] = result.completedDepth;
    }
    timed.push({ name: c.name, depths });
  }
}
const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};
const p95 = id => {
  const times = rows.flatMap(r => r.ms.map(pair => pair[id])).sort((a, b) => a - b);
  return times[Math.ceil(times.length * 0.95) - 1];
};
for (const row of rows) row.savingPct = +(100 * median(row.ms.map(([a, b]) => 1 - b / a))).toFixed(2);
const digest = source => createHash('sha256').update(source).digest('hex');
const summary = {
  generatorSha256: { baseline: digest(baseline), candidate: digest(candidate) },
  node: process.version, cpu: cpus()[0].model, positions: rows.length,
  medianSavingPct: median(rows.map(r => r.savingPct)), p95Ms: [p95(0), p95(1)] };
console.log(JSON.stringify({ summary, rows, timed }));
