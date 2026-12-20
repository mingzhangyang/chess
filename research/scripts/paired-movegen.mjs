// Run from repo root with Node 22. Pass the baseline searchPosition.ts (or kernelEvaluation.ts with --eval) as argv[2].
// With --state pass a directory containing searchPosition.ts and searchPositionRepetition.ts.
// Both bundles use the same dependencies, fixtures, features and build options.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { build } from 'esbuild';

const trace = process.argv.includes('--trace');
const evaluation = process.argv.includes('--eval');
const state = process.argv.includes('--state');
assert.ok(!(state && evaluation));
const target = evaluation ? 'independent/kernelEvaluation.ts' : 'searchPosition.ts';

async function bundle(source, repetition) {
  const result = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      ${trace ? `
        export { SearchPosition } from './src/utils/chess-ai/searchPosition';
        export { KernelEvaluator } from './src/utils/chess-ai/independent/kernelEvaluation';
      ` : ''}export { goldenCases, runGoldenCase } from './tests/client/fixtures/kernelGolden';
      export { searchForComparison } from './src/utils/chess-ai/independentSearch';
    ` },
    platform: 'node', format: 'esm', bundle: true, write: false,
    plugins: [{
      name: target,
      setup(builder) {
        if (state) builder.onLoad({ filter: /\/chess-ai\/searchPositionRepetition\.ts$/ }, () => ({
          contents: repetition, loader: 'ts', resolveDir: process.cwd() + '/src/utils/chess-ai',
        }));
        builder.onLoad({ filter: evaluation ? /\/chess-ai\/independent\/kernelEvaluation\.ts$/ : /\/chess-ai\/searchPosition\.ts$/ }, () => ({
          contents: source, loader: 'ts', resolveDir: process.cwd() + '/src/utils/chess-ai' + (evaluation ? '/independent' : ''),
        }));
      },
    }],
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
}
const sources = (path) => state
  ? [target, 'searchPositionRepetition.ts'].map(file => readFileSync(path + '/' + file, 'utf8'))
  : [readFileSync(path, 'utf8')];
const baseline = sources(process.argv[2]);
const candidate = sources('src/utils/chess-ai' + (state ? '' : '/' + target));
assert.notDeepEqual(baseline, candidate);
const engines = [await bundle(...baseline), await bundle(...candidate)];
const cases = engines[0].goldenCases().filter(c => !c.tuning && !c.name.includes('no history'));
const controls = cases.filter(c => ['ply 40', 'ply 80'].includes(c.name));
for (const c of controls) c.depth = c.name === 'ply 40' ? 7 : 11;
// Keep instrumentation out of measured runs. Compare the ordered move,
// null, undo and evaluation events directly, one fixture at a time.
if (trace) {
  const search = (id, c) => controls.includes(c)
    ? engines[id].searchForComparison({
      backend: 'independent', input: c.input, maxDepth: c.depth, timeLimitMs: 60_000, random: () => 0,
    })
    : engines[id].runGoldenCase(c);
  // Compare each restored/advanced position directly, even at leaves that
  // never reach evaluation. Keep one immutable string per transition.
  const snapshot = p => [
    p.toFen({ rawEnPassant: true }), p.drawHalfmoveClock, p.ply, p.positionHash,
    p.transpositionKeyLow, p.transpositionKeyHigh, p.repetitionCount, p.repetitionWindowLength,
    p.hasCompleteHistory, p.materialBalance, p.pieceSquareMg, p.pieceSquareEg, p.phaseWeight,
    p.whiteNonPawnMaterial, p.blackNonPawnMaterial, p.whiteBishopCount, p.blackBishopCount,
    p.whiteKingSquare, p.blackKingSquare, p.pawnKey, p.pawnFileMasks, p.occupancy,
    p.officerOccupancy, p.sliderOccupancy,
  ].join('|');
  let snapshots = 0;
  const events = [];
  let cursor = 0;
  let total = 0;
  for (const [id, engine] of engines.entries()) {
    const record = value => {
      if (id === 0) events.push(value);
      else assert.equal(value, events[cursor++]);
    };
    const position = engine.SearchPosition.prototype;
    for (const [tag, method] of ['makeMoveCode', 'makeNullMove', 'undo'].entries()) {
      const original = position[method];
      position[method] = function (...args) {
        record(tag);
        if (tag === 0) record(args[0]);
        const result = original.apply(this, args);
        if (state) {
          record(snapshot(this));
          if (id === 1) snapshots++;
        }
        return result;
      };
    }
    const evaluator = engine.KernelEvaluator.prototype;
    const evaluate = evaluator.evaluate;
    evaluator.evaluate = function (position, color) {
      const score = evaluate.call(this, position, color);
      record(color === 'w' ? 3 : 4);
      record(score);
      return score;
    };
  }
  for (const c of cases) {
    events.length = cursor = 0;
    const expected = search(0, c);
    assert.equal(expected.completedDepth, c.depth);
    assert.deepEqual(search(1, c), expected, c.name);
    assert.ok(cursor > 0);
    assert.equal(cursor, events.length, c.name);
    total += cursor;
  }
  console.log(JSON.stringify({ positions: cases.length, matchedValues: total - snapshots, snapshots }));
  process.exit(0);
}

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
const digest = source => createHash('sha256').update(source.join('\0')).digest('hex');
const summary = {
  [state ? 'stateSha256' : evaluation ? 'evaluationSha256' : 'generatorSha256']: { baseline: digest(baseline), candidate: digest(candidate) },
  node: process.version, cpu: cpus()[0].model, positions: rows.length,
  medianSavingPct: median(rows.map(r => r.savingPct)), p95Ms: [p95(0), p95(1)] };
console.log(JSON.stringify({ summary, rows, timed }));
