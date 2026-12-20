# Phase 13.3 — Independent kernel evaluation

Baseline `perf/phase-13-2` at `cd9a97d`. [Phase 13.1](search-position-phase13-1.md)
attributed 23.09% of the independent search CPU sample to evaluation.
That historical share motivated this change. The timings below measure
whole fixed-depth searches using the [Phase 13.2](search-position-phase13-2.md)
protocol.

## Implementation

- Gather rank, file and diagonal occupancy into bytes. A shared 2 KiB line
  table stops at the first blocker in each direction. Mask off friendly
  blockers and squares beyond the diagonal before counting destinations.
  The 1 KiB diagonal masks and line table replace the distance and ray-length
  arrays. Knights keep their original masks.
- Visit officers once in the same square order. Extract rook files from the
  orthogonal slider masks minus diagonal sliders, excluding queens.
- On pawn hits leave passers packed. Visit only set bits and retain per-pawn
  truncation before combining sides. King and rook terms still use the live
  position. The shared evaluator exports its existing distance factor.
- No changes to tuning, search decisions, default engine or Stockfish routing.

## Verification

The independent trace run compares move codes, null moves, undos, evaluation
perspectives and scores in order. All 1,643,163 recorded values across the
21 cases matched. Each measured run also checks complete fixed-depth results
including main and quiescence counts. Trace instrumentation stays outside
timed runs. The differential tests cover every slider origin for both sides
on 256 occupancies, doubled passers and rooks, queens, and independently
disabled passer terms.

## Reproduction

Use Node 22 and `npm ci` at the candidate. Both bundles share dependencies
and the unchanged value of the newly exported constant. The harness swaps
only kernelEvaluation.ts and records both source digests.

```sh
git show cd9a97d:src/utils/chess-ai/independent/kernelEvaluation.ts > /tmp/base.ts
node research/scripts/paired-movegen.mjs /tmp/base.ts --eval --trace
for run in 1 2 3 4 5 6 7 8; do
  node research/scripts/paired-movegen.mjs /tmp/base.ts --eval > "/tmp/eval-$run.json"
done
node research/scripts/summarize-movegen.mjs /tmp/eval-*.json
npm run lint
npm test
npm run build
```

## Results

[Raw runs](results/phase13-3/) on Node 22.24.0, AMD EPYC 9V74.
Each fresh process alternates the two engines, with two warmup pairs then
eight measured pairs per position. The first three runs gave 5.51% median
savings but a pooled p95 increase from 151.299 to 191.508 ms. We then
scheduled five more runs with the same evaluator and workloads. All samples
are retained. The expanded sample is a follow-up to that initial result.

| Run | Paired median saving | Baseline p95 (ms) | Candidate p95 (ms) |
| --- | ---: | ---: | ---: |
| 1 | 4.65% | 200.489 | 199.148 |
| 2 | 6.04% | 146.288 | 138.013 |
| 3 | 6.81% | 144.911 | 191.508 |
| 4 | 6.87% | 171.124 | 140.756 |
| 5 | 7.26% | 152.549 | 162.230 |
| 6 | 7.46% | 169.405 | 151.930 |
| 7 | 8.39% | 162.191 | 144.230 |
| 8 | 6.58% | 166.022 | 150.959 |
| Pooled | **6.86%** | **166.022** | **151.930** |

For each position take the median of 64 fractional time savings, then
the median across 21 positions. All position medians improved. Summing
all 1,344 measured pairs gives 41,991.878 → 38,925.698 ms (7.30% less).
Nearest-rank p95 over each engine's full sample improved 8.49%. Both
pooled targets pass. Runs 3 and 5 individually exceeded the 3% tail
regression limit. With ply 80 alone accounting for 1/21 of the workload,
p95 is sensitive to a few slower ply 40 samples. At 400 ms the median
completed depth went from 7 to 7.5 at ply 40 and stayed at 11 at ply 80.
These measurements apply to this Node workload. No strength inference
or change to the production default follows from them.

Node 22 verification passed TypeScript checking, all 617 tests with zero
skips, and the production build. The full suite ran outside the sandbox
because two tests require child processes blocked by the sandbox.
