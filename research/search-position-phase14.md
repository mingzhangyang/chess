# Phase 14 — Direct independent vs legacy TS matches

## Fixed protocol before play

Freeze production sources at `262fe7ed809c517095ebfe3fa2bb209deb885955`.
Use four shards in Node 22. Each plays sequentially with two isolated worker
threads, one per TS adapter path. Set only the independent side's
`tsSearchKernel` flag. Both use the same difficulty, book off, 300 ms per
move explicit search limit, full history from standard start, no runtime
fallback. Clear both engines' tables and heuristics between games. End by
application rules or draw at 400 total plies. Abort on illegal or missing moves,
adapter errors or unexpected search path. Preserve completed games on restart.

Shuffle [300 book lines](results/kernel-sprt/openings.json) with
`shuffleOpeningPairs` seed 14. Play the first 50 distinct positions twice
with colors reversed on expert (primary, 100 games). Repeat on the first
16 for hard, medium and easy separately (32 games each, secondary).
Match the random stream by color within each pair, using the same LCG
as the shuffle, seeded at 14000 + twice the zero-based opening index
(+1 for Black). Easy is a shared-policy control, expected to reproduce
the same moves from both sides of the switch. No interim stopping for score.
No earlier games enter any estimate.

Report independent W/D/L, points by color, score p and relative Elo
400 log10(p/(1−p)) per level. For n opening pairs, use each pair's mean
as one bounded observation. Give a conservative nominal 95% Hoeffding
interval p ± sqrt(log(40)/(2n)), clipped to [0,1], then transform endpoints
to Elo including infinities. This assumes independent pairs, allows arbitrary
within-pair dependence and avoids a zero-width interval near sweeps.
Intervals are per comparison, without multiplicity correction.

## Results

Node 22.24.0 completed 196 games. The protocol and runner were committed
as 77edf39 before play and reapplied as 4a71dd9 after PR #30 merged.
The measured source tree at 262fe7e matches main at d127bef exactly.
Rebuilding the runner on this base produced a byte-identical bundle.

| Level | Independent W/D/L | White points | Black points | Score | Relative Elo | Conservative 95% interval |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Expert | 98/1/1 | 48.5/50 | 50/50 | 98.5% | +727 | +233 to unbounded |
| Hard | 32/0/0 | 16/16 | 16/16 | 100% | No finite estimate | +116 to unbounded |
| Medium | 32/0/0 | 16/16 | 16/16 | 100% | No finite estimate | +116 to unbounded |
| Easy control | 7/18/7 | 10.5/16 | 5.5/16 | 50% | 0 | −287 to +287 |

Expert strongly favors the independent engine at this budget. The single
loss and single draw make the magnitude uncertain. Neither sweep yields
a finite Elo estimate. Each level compares the two engines at that level.
These games cannot rank levels against each other, establish absolute ratings,
or measure changes since Phase 8. Easy bypassed both search paths. All 16
reversed pairs reproduced the same moves, with 16 games drawn at the cap.
No other level reached the cap.

## Time and depth

Each cell lists independent / legacy. Wall time includes adapter overhead.
The explicit 300 ms search budget replaces normal per-level time settings.
It is a soft limit. Recorded times are rounded to milliseconds.

| Level | Median completed depth | Mean ms | P95 ms | Calls above 300 ms |
| --- | ---: | ---: | ---: | ---: |
| Expert | 8 / 5 | 287.42 / 286.70 | 299 / 297 | 152 of 4137 / 83 of 4089 |
| Hard | 8 / 5 | 287.32 / 285.82 | 298 / 295 | 37 of 1429 / 23 of 1413 |
| Medium | 8 / 4 | 288.28 / 286.56 | 301 / 298 | 75 of 1480 / 33 of 1464 |
| Easy | 0 / 0 | 29.93 / 28.25 | 60 / 55 | 0 / 0 |

The independent engine completed deeper searches but exceeded the nominal
budget more often on every searching level. Check mobile latency and
difficulty calibration before considering a default change. These results
apply to the TS adapters only. No Stockfish games or device tests were run.

## Audit and reproduction

[Four game logs and summary](results/phase14/) retain UCI moves after
the opening. Each sample stores elapsed ms, completed depth, partial depth
and the independent path indicator. Replay verified the schedule, both
colors, seeds, move legality, path indicators, termination and outcomes.
Timing-dependent search can produce different games on rerun.

```sh
npm ci
npm run lint
node --import tsx --test tests/research/phase14.test.ts
node --import tsx research/scripts/phase14-summary.ts
# Optional fresh match in a separate output directory
out=$(mktemp -d)
node_modules/.bin/esbuild research/scripts/phase14-play.ts --bundle --platform=node --format=esm --outfile="$out/play.mjs"
for shard in 0 1 2 3; do
  node "$out/play.mjs" "$shard" "$out" &
done
wait
node --import tsx research/scripts/phase14-summary.ts "$out"
```
