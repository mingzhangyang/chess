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
