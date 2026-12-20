// node research/scripts/summarize-movegen.mjs run-1.json run-2.json ...
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const round = n => Number(n.toFixed(2));
const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

function validate(run) {
  const { node, cpu, positions } = run.summary;
  const key = run.summary.stateSha256 ? 'stateSha256' : run.summary.evaluationSha256 ? 'evaluationSha256' : 'generatorSha256';
  const source = run.summary[key];
  assert.match(source?.baseline, /^[0-9a-f]{64}$/, 'missing baseline source ID');
  assert.match(source?.candidate, /^[0-9a-f]{64}$/, 'missing candidate source ID');
  assert.notEqual(source.baseline, source.candidate);
  assert.ok(Number.isInteger(positions) && positions > 0);
  const samples = run.rows[0].ms.length;
  assert.ok(samples > 0 && samples % 2 === 0, 'expected balanced alternating pairs');
  assert.equal(run.rows.length, positions);
  const names = new Set(run.rows.map(row => row.name));
  assert.equal(names.size, positions);
  const rows = run.rows.map(({ name, depth, nodes, qNodes, ms }) => {
    assert.ok([depth, nodes, qNodes].every(n => Number.isInteger(n) && n >= 0), name);
    assert.equal(ms.length, samples, name);
    for (const pair of ms) {
      assert.ok(pair.length === 2 && pair.every(n => Number.isFinite(n) && n > 0), name);
    }
    return { name, depth, nodes, qNodes };
  });
  const timed = run.timed.map(({ name, depths }) => {
    assert.ok(names.has(name) && depths.length === 2 && depths.every(n => Number.isInteger(n) && n >= 0));
    return name;
  });
  return { node, cpu, key, source, samples, rows, timed };
}

export function summarizePairs(runs) {
  assert.ok(runs.length > 0, 'pass paired-movegen JSON reports for one comparison');
  const first = runs[0];
  const layout = validate(first);
  for (const run of runs.slice(1)) assert.deepEqual(validate(run), layout, 'inconsistent workload');
  const times = [[], []];
  const savings = [];
  const positions = first.rows.map(({ name }, i) => {
    const pairs = runs.flatMap(run => run.rows[i].ms);
    for (const [a, b] of pairs) {
      times[0].push(a);
      times[1].push(b);
    }
    const pct = 100 * median(pairs.map(([a, b]) => 1 - b / a));
    savings.push(pct);
    return { name, savingPct: round(pct) };
  });
  const p95Ms = times.map(values => values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]);
  const depths = [...new Set(layout.timed)].map(name => {
    const entries = runs.flatMap(run => run.timed.filter(row => row.name === name));
    return { name, median: [0, 1].map(i => median(entries.map(row => row.depths[i]))) };
  });
  return { [layout.key]: layout.source, runs: runs.length, pairsPerPosition: layout.samples * runs.length,
    medianSavingPct: round(median(savings)), p95Ms, depths, positions };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const runs = process.argv.slice(2).map(path => JSON.parse(readFileSync(path, 'utf8')));
  console.log(JSON.stringify(summarizePairs(runs), null, 2));
}
