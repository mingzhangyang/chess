# Phase 15 — Device performance

**Closed with Windows Chrome measurements only.** The project owner
excluded phone testing from Phase 15. Mobile performance remains unmeasured.
The measurements initially recommended keeping the independent kernel
opt-in. The project owner then decided to enable it by default; see
[Decision](#decision) and [Rollout decision](#rollout-decision).

## Windows Chrome reference

Source c8280c5, AMD Ryzen 7 4700U, Chrome 159.0.8154.112 on Windows,
8 logical processors reported. No emulation or CPU throttling applied.
[Recorded results](results/phase15-windows.json) include two consecutive
runs in the same foreground tab and worker. Each run warms up each
combination and resets both search tables before each measured request.
The worker uses the TS backend, Expert settings, book disabled, full history
and an explicit 1,000 ms limit. Values show legacy / independent.

| Run | Calibration ms | Ply | Median visits/s | Completed depths |
| --- | ---: | ---: | ---: | --- |
| 1 | 217 | 40 | 40,462 / 819,064 | 4,5,5 / 9,9,9 |
| 1 | 217 | 80 | 52,599 / 820,262 | 9,9,9 / 13,13,13 |
| 2 | 327 | 40 | 34,453 / 526,198 | 3,4,4 / 8,8,8 |
| 2 | 327 | 80 | 50,239 / 765,750 | 9,9,9 / 12,12,12 |

The independent search finished deeper in all four comparisons.
Calibration took 51% longer in run 2. Host load was uncontrolled.
Visits count main and quiescence nodes. Work per node differs across
engines, so the rate ratio cannot predict how long a player waits.

## Default budgets

After the two runs, use the same page's profileReset before each
profileSearch. Pass the same positions and history, book off, backend ts,
and omit timeLimitMs. Set tsSearchKernel to independent only on that path.
Run Medium then Hard, legacy first at ply 40 and independent first at
ply 80. Measure from posting the request to receiving the worker response
with performance.now(), excluding reset. One sample per cell gives no
tail latency estimate. The app allows an ongoing depth to continue beyond
the soft budget up to three times that budget.

| Level | Soft budget ms | Ply | Wall ms (legacy / independent) | Depth (legacy / independent) |
| --- | ---: | ---: | ---: | ---: |
| Medium | 3,000 | 40 | 3,977 / 4,053 | 6 / 11 |
| Medium | 3,000 | 80 | 3,588 / 3,761 | 11 / 15 |
| Hard | 10,000 | 40 | 11,646 / 19,438 | 8 / 14 |
| Hard | 10,000 | 80 | 14,931 / 25,185 | 13 / 17 |

## Decision

Initial recommendation: keep the independent kernel opt-in. On Hard it took 7.8 s longer at ply 40
and 10.3 s longer at ply 80 than the legacy engine. Both searches finished
within the 30 s ceiling. The extra wait merits investigation before a
default change, even though the independent kernel reached greater depth.

All 32 recorded moves were legal in chess.js, with no reported fallback
or visibility changes. The profiling worker omits rendering and UI handling.

## Rollout decision

The project owner chose to enable the independent kernel by default for
the TS backend, overriding the recommendation above. Medium and Hard now
use it; Easy keeps its move selection and Expert still uses Stockfish.
Search budgets are unchanged.

- Accepted cost: Hard waits about 8 to 10 s longer in the two measured
  positions (one sample per cell), in exchange for deeper search.
- Rollback: `?aiKernel=default` selects the legacy search and the browser
  remembers it; `?aiKernel=independent` switches back. The worker still
  falls back automatically if the kernel fails.
- Still unverified: mobile performance and tail latency.
