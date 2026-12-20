# Phase 13.4 — Making moves, undo and repetition

The baseline is `17b6c453a2baf565dde4f5f7dd7246883c637b11` on PR #30.
[Phase 13.1](results/phase13-1-2026-11-10.md) attributed 15.34% of sampled
independent search time to state transitions. Its proposed gates were a 3%
paired saving, a maximum 3% p95 regression and exact parity.

## Changes

- Separate relocation from adding and removing pieces. Material, phase,
  bishop counts and non-pawn totals stay constant for the piece that moves
  unless it promotes. Toggle the same square masks and keys in all paths.
  Update castling keys only if rights change and check legal en passant
  availability only after a double push.
- Undo restores the parent and marks the existing snapshot ready for its
  next child. Entering that child consumes the flag. Move-specific fields
  are overwritten for each real move. Replacing the root piece-square
  tables invalidates the snapshot.
- A null position lies outside its new repetition window and needs no
  board copy. Keep exact board snapshots for real positions. On a match
  of both hash words, side, rights, legal en passant file and all 64
  squares, reuse the nearest match's count. It includes all earlier
  matches in the same reversible window.

Search decisions, tuning, engine defaults and Stockfish routing are unchanged.

## Measurements

[Raw runs, trace counts and both compressed V8 profiles](results/phase13-4/)
were captured on a shared AMD EPYC 9V74 with Node 22.24.0. Each fresh
process used two warmup and eight measured pairs per position, alternating
order. After the first run we scheduled four further runs of the same
candidate. All five are included.

| Run | Median saving | Baseline p95 (ms) | Candidate p95 (ms) |
| --- | ---: | ---: | ---: |
| 1 | 4.58% | 154.490 | 144.525 |
| 2 | 3.61% | 146.605 | 148.167 |
| 3 | 3.19% | 143.769 | 131.652 |
| 4 | 5.84% | 150.610 | 141.013 |
| 5 | 5.00% | 149.806 | 141.945 |
| [Pooled](results/phase13-4/summary.json) | **4.80%** | **150.610** | **143.418** |

The median of each position's 40 fractional savings improved for all
21 positions. The median across positions passed the 3% target. Nearest-rank
p95 over all 840 samples per build fell by 4.78%. Total measured time fell
from 25,557.952 to 24,491.673 ms (4.17%). At 400 ms, median completed depth
over 30 pairs per control rose from 7 to 8 at ply 40 and stayed at 11 at
ply 80. Timing and depth vary with host scheduling and JIT behavior.
These observations establish no playing-strength or mobile performance claim.

The [baseline](results/phase13-4/base-cpu.txt) and
[candidate](results/phase13-4/candidate-cpu.txt) profiles attributed
1,032.32 ms (16.63%) and 914.84 ms (14.70%) to state transitions.
GC accounted for 48.74 and 46.82 ms. The candidate processed 856,574 visits/s
versus 789,724 in the baseline. Repetition push self time actually increased
from 247.67 to 264.18 ms in this timed workload. The profiles cover different
node totals and V8 can inline helpers, so use the paired timings for the
overall effect. The profile cannot establish a separate gain for repetition.

## Correctness

All fixed-depth comparisons matched the baseline results. Main and
quiescence counts were 58,475 / 55,335 at ply 40 (depth 7) and
138,072 / 59,089 at ply 80 (depth 11). The untimed trace matched
1,643,163 ordered move, null, undo and evaluation values plus 686,124
post-transition snapshots, including raw FEN, keys, repetition state,
draw clock, incremental terms and occupancy masks. New tests exercise
sibling restoration after root retuning, captures and null moves, plus
colliding histories across capacity growth and branching.

Node 22 passed all 620 tests with zero skips, TypeScript checking and the
production Vite build. The full suite ran outside the sandbox because it
blocks synchronous child processes.

## Reproduction

Use Node 22 and the locked dependencies. The new `--state` mode swaps
both modules in the same build. The combined SHA-256 covers the files in
the order below with one NUL byte between them. Trace runs are separate
from timings.

```sh
base=$(mktemp -d)
for file in searchPosition.ts searchPositionRepetition.ts; do
  git show "17b6c45:src/utils/chess-ai/$file" > "$base/$file"
done
node research/scripts/paired-movegen.mjs "$base" --state --trace
for run in 1 2 3 4 5; do
  node research/scripts/paired-movegen.mjs "$base" --state > "$base/run-$run.json"
done
node research/scripts/summarize-movegen.mjs "$base"/run-*.json
npm run lint
npm test
npm run build
```

For each revision, run the following from its checkout with dependencies
installed. The Inspector records eight alternating rounds of 400 ms searches
at ply 40 and 80 after warmup.

```sh
out=$(mktemp -d)
node_modules/.bin/esbuild research/scripts/search-position-kernel-profile.ts \
  --bundle --platform=node --format=esm --outfile="$out/profile.mjs"
node "$out/profile.mjs" --backend=independent --profile-output="$out/search.cpuprofile"
node research/scripts/cpu-profile-summary.mjs "$out/search.cpuprofile" profileMeasuredSearch 40 --measured-window
```
