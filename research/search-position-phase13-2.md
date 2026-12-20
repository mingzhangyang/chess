# Phase 13.2 — Tactical move generation

Baseline `a1e5543be1564434b2d5fab370c206ec0b193df3` includes PR #29.
The experiment changes only the independent TypeScript kernel's generator.
The production TS default, Stockfish routing, evaluation, pruning, move picker,
transposition table and weights are unchanged.

## Implementation

A 6,656-byte table stores empty-board destinations for each signed piece and
source. Intersecting it with opposing occupancy skips pieces without potential
captures. Pawns can still promote on a quiet square or capture en passant.
Knights visit the low then high word in ascending square order. Sliding pieces
skip rays without enemy targets and resolve the nearest blocker on remaining
rays. All candidates still go through the existing legality checks. King
captures, pawn moves and double-check evasions use the existing generator.

Separate experiments with direct quiet writes and additional attack shortcuts
added code without clear gains. They were left out of this change.

## Paired search results

[Raw observations](results/phase13-2-paired.json) contain baseline then candidate
in every pair. Node 22.24.0 ran both bundles in one process on a shared Linux
host. Each of 21 positions had two warmup and eight measured pairs with
alternating order. The suite uses the distinct unmodified golden cases,
including eight seeded positions. The two deep controls use the history-aware
comparison adapter at depths 7 and 11. The other 19 compare every root score
and search counter via the golden fixture. All fixed-depth pairs matched their
respective reference results, including repeated runs.

| Measure | Baseline | Candidate |
| --- | ---: | ---: |
| Pooled fixed-depth p95 (ms) | 300.499 | 283.658 |
| Ply 40 main and Q nodes | 58,475 / 55,335 | 58,475 / 55,335 |
| Ply 80 main and Q nodes | 138,072 / 59,089 | 138,072 / 59,089 |
| Ply 40 median completed depth at 400 ms | 7 | 7 |
| Ply 80 median completed depth at 400 ms | 11 | 11 |

For each position take the median of the eight paired fractional time savings,
then take the median across positions. **6.98%** falls short of the proposed
8% target. Ply 40 saved 12.00% and ply 80 saved 7.06%. Five positions were
slower, including the rook endgame (9.80%) and random position 0 (12.50%).
Shared-host scheduling and JIT effects limit precision, especially on short
searches. Pooled p95 includes all 168 samples per build and does not bound
every individual position. The equal-time controls have six pairs each.
Keep the kernel opt-in pending broader replication.

## Reproduction

Use Node 22 and install the locked dependencies with `npm ci`.

```sh
git show a1e5543be1564434b2d5fab370c206ec0b193df3:src/utils/chess-ai/searchPosition.ts > /tmp/phase13-base.ts
node research/scripts/paired-movegen.mjs /tmp/phase13-base.ts > /tmp/phase13-pairs.json
npm run lint
npm test
npm run build
```

## Direct adapter smoke match

The independent kernel scored 12 wins in 12 games against the production TS
engine via `TsEngineAdapter`. We used the first six openings from the existing
match harness, once per color, with the opening book disabled, expert settings
and a requested 150 ms per move. Each game ended in checkmate. Replaying
the recorded UCI sequences in chess.js verified legality, final results and
opening pairs. The independent engine averaged 6.35 completed plies and
149.78 ms over 487 moves. Production TS averaged 3.23 and 146.79 ms over 481.
Two match processes used separate CPU affinities while tests ran on other
cores of the same host. See [white](results/kernel-match-phase13-2/shard-0.jsonl)
and [black](results/kernel-match-phase13-2/shard-1.jsonl) game logs.

The small opening sample and short clocks limit inference. Both engines
differ in many ways beyond this patch. This smoke match cannot measure
the generator's contribution to playing strength or establish an Elo gain.
Stockfish was outside the match.

To repeat, use a fresh tag since the match harness resumes completed games.

```sh
node --import tsx research/scripts/kernel-match.ts --games 12 --move-time 150 --tag replication --shard 0/2
node --import tsx research/scripts/kernel-match.ts --games 12 --move-time 150 --tag replication --shard 1/2
```

## Browser and memory

[Chromium 156 measurements](results/phase13-2-browser.json) used the existing
`browser-kernel-profile.ts` harness with Playwright launching the system
`/usr/bin/chromium`. This was a local build before commit, so the recorded
source SHA is null. The measured generator has Git blob ID
`493d1bddb6a9a793f8b4d7c0011e13ccbae4e91c`.
No telemetry events were recorded in 78 samples. Worker median completed
depths below use three warm requests per cell at 1,000 ms per move.

| Requested slowdown | Measured | Ply 40 TS / independent | Ply 80 TS / independent |
| --- | --- | --- | --- |
| 1× | 1.00× | 3 / 8 | 7 / 11 |
| 4× | 6.44× | 2 / 5 | 4 / 9 |
| 6× | 6.09× | 2 / 5 | 5 / 10 |

The worker used renderer duty cycling on a shared machine during the test
suite. The two throttled calibrations overlap, so they give no reliable
4× versus 6× trend. After forced GC, the TS worker held 12,752,149 bytes
of ArrayBuffer backing stores versus 29,574,496 with the independent kernel
loaded. This compares entire backends. It does not isolate the patch's memory
cost. Physical phone performance and memory remain unverified.

## Verification

Node 22.24.0 passed 610 tests with zero skips including perft, seeded
differentials, frozen move order, undo restoration, evaluation parity,
golden search trees and the two new deep control snapshots. TypeScript
checking and the production Vite build passed.

## Follow-up — skip irrelevant pin directions

The five positions that slowed down in the initial measurement all improved
on a repeat of the same build. That repeat saved 6.59% across the suite.
The sign of a single short measurement is unreliable on this host.

A combined check and pin scan saved 7.81% against the original baseline but
took 0.98% longer than the tactical-only version in a separate three-run
comparison. We discarded it. The retained change uses the existing line
masks to skip the four diagonal or orthogonal directions when no corresponding
enemy slider is aligned with the king. Existing blocker and pin tests still
decide individual rays. It adds no per-position storage.

### Measurements

[Six raw runs](results/phase13-2-pins/) compare the same final generator with
two baselines. Each comparison includes 21 positions and 24 measured pairs per
position across three fresh Node 22.24.0 processes. We alternated baselines
between runs. Each pair compares the original search with the candidate on
the same workload. The two sets cannot be subtracted or added to estimate
the incremental improvement.

| Baseline | Run medians of time saved | Pooled median saving | Pooled p95 in ms, baseline → candidate |
| --- | --- | ---: | ---: |
| Original main at a1e5543 | 7.80%, 6.53%, 7.04% | 5.37% | 329.425 → 284.482 |
| Tactical filtering at 46e8bf4 | 0.67%, 3.31%, −0.77% | 1.54% | 307.377 → 302.755 |

The pooled figure uses all 24 paired fractional savings for each position,
then takes the median of the 21 position medians. Per-run medians use only
eight pairs per position. The results differ because the median is nonlinear.
All fixed-depth results matched. At 400 ms, median depth stayed at 7 for ply 40.
For ply 80 it went from 10 to 10.5 against main and stayed at 11 in the direct
comparison. The five original slowdowns all improved against main in the
pooled data. Three other positions regressed against main, and nine against
46e8bf4. The incremental gain is small and varied across runs. The 8% target
remains unmet. Keep the production defaults unchanged.

### Reproduce and aggregate

The saved runs were annotated after measurement with SHA-256 digests of
the exact generator inputs. The revised harness adds these automatically.
The summary checks both generator digests, runtime, CPU model, case order,
depths, main and Q node counts and sample layout before pooling. Keep other
source files and build settings fixed across runs.

```sh
for base in a1e5543 46e8bf4; do
  node research/scripts/summarize-movegen.mjs research/results/phase13-2-pins/"$base"-*.json
  git show "$base":src/utils/chess-ai/searchPosition.ts > "/tmp/$base.ts"
done
for run in 1 2 3; do
  for base in 46e8bf4 a1e5543; do
    node research/scripts/paired-movegen.mjs "/tmp/$base.ts" > "/tmp/$base-$run.json"
  done
done
```

The follow-up passed all 614 tests under Node 22 with no skips, including
king checks against a naive attack scan, pins during check, sibling positions
after growing the depth cache, and validation of pooled benchmark inputs.
TypeScript checking and the production build passed.
