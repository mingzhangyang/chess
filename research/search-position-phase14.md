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
