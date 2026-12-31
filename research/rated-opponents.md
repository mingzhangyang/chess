# Level-test opponents

How the ratings in `src/utils/ratedOpponents.ts` were set. All matches are in
[`results/rated-opponents.json`](results/rated-opponents.json) and were played
with `research/scripts/rated-opponents.ts`, which uses the app's own move code.
Colors alternate and every opening is played from both sides.

The ratings were first measured with `stockfish.wasm` 0.10.0. The app now uses
Stockfish 19 with settings that play at the same ratings, so results saved in a
browser stay valid. [Stockfish 19](#stockfish-19) describes the current
settings, the sections after it the original measurement.

## Stockfish 19

The same `UCI_Elo` means another strength in Stockfish 19. Each opponent was
therefore matched against the old engine at the setting it had in the app
(200,000 nodes). The match is direct: at equal strength it does not matter that
games between related engines exaggerate differences.

**The search is shorter.** Stockfish 19 takes about twice as long per position,
0.4 s for 200,000 nodes here. A phone ten times slower would run into the limit
of 5 s, and the opponent would get weaker with the device. The app searches
50,000 nodes instead, about 0.1 s here.

| Rating | New setting | Against the old opponent (96 games) |
| --- | --- | --- |
| 450 | 1320 with 78% easy moves | 0 [−60, +60] |
| 750 | 1320 with 47% easy moves | −25 [−94, +42] |
| 1200 | 1320 with 11% easy moves | −7 [−76, +61] |
| 1350 | 1350 | −14 [−86, +55] |
| 1500 | 1500 with 5% easy moves | −11 [−80, +57] |
| 1650 | 1580 with 3% easy moves | −7 [−77, +62] |
| 1800 | 1770 | −7 [−77, +62] |
| 1950 | 2065 | +4 [−64, +72] |

Below 1350 the shares of easy moves stay as they were. Three of the seven
opponents were checked; 300, 600, 900 and 1050 were not.

**The strength moves in jumps.** Other settings that were tried:

| Old opponent | New setting | Difference (95%) |
| --- | --- | --- |
| 1500 | 1420 | −70 [−143, −2] |
| 1500 | 1500 | +120 [+23, +241] |
| 1500 | 1500 with 7% easy moves | −36 [−109, +33] |
| 1650 | 1555 | −66 [−140, +2] |
| 1650 | 1580 | +81 [+13, +155] |
| 1650 | 1580 with 5% easy moves | −44 [−116, +25] |
| 1650 | 1650 | +89 [−4, +196] |
| 1800 | 1800 | +36 [−59, +138] |
| 1950 | 1950 | −145 [−271, −49] |
| 1950 | 2100 | +44 [−50, +145] |

From 1580 to 1650 almost nothing changes, but from 1555 to 1580 the difference
grows by about 150. Stockfish picks its weakened move at a whole search depth,
which would explain it. Another `UCI_Elo` can therefore not be interpolated and
has to be played. The ratings 1500 and 1650 fall into such gaps: their opponents
use the stronger side of the jump and a small share of easy moves, which does
change the strength gradually.

**To repeat this for another version,** put the old engine behind a UCI process
for Node and play it as `--b-engine`:

```bash
npx tsx research/scripts/rated-opponents.ts --a 1770:0 --b 1800:0 \
  --b-engine <old engine> --b-nodes 200000 --games 96
```

From now on the old engine is Stockfish 19 with the settings in the table and
50,000 nodes.

### Full strength

| Level | Time per move | New against old (48 games) | Difference (95%) |
| --- | --- | --- | --- |
| Skill 20 (WCD, Custom at its maximum) | 200 ms | 38 wins, 9 draws, 1 loss | +355 [+263, +517] |
| Skill 15 (Expert) | 200 ms | 37 wins, 4 draws, 7 losses | +255 [+155, +413] |

One thread each, 16 MB hash. The app gives the engine up to four threads and
more time, where draws are more frequent and the difference may be smaller.

## The original measurement: 1350 to 1950

`UCI_Elo` is the scale Stockfish's authors calibrated against other engines at
60 s + 0.6 s per game. The app took it as it was.

**The search must be fixed.** Stockfish chooses its weakened move at a low
depth, but the rest of the search stays in its hash table and improves the next
moves. The same `UCI_Elo` with 400 ms per move beat itself stopped at that low
depth by 269 points at 1350, 490 at 1650 and 338 at 1950 (80 games each). With
a time limit, a fast laptop would therefore be a much stronger "1350" than a
slow phone. The app used 200,000 nodes on one thread instead, about 0.2 s here.

**Matches between two Stockfish levels exaggerate.** At the fixed depth, 1950
scored 418 points above 1800. So levels are checked against an engine that
shares no code with Stockfish: the app's own search at its minimum depth
(`ts:1`) and at 200 ms per move (`ts:200`).

| Opponent | Yardstick | Score | Difference (95%) |
| --- | --- | --- | --- |
| 1350 | `ts:1` | 53% (200 games) | +23 [−25, +72] |
| 1650 | `ts:1` | 89% (140 games) | +362 [+286, +477] |
| 1650 | `ts:200` | 18% (80 games) | −262 [−379, −181] |
| 1950 | `ts:200` | 66% (80 games) | +112 [+38, +198] |
| 2250 | `ts:200` | 98% (80 games) | +636 [+516, +1180] |

Each step is 300 points on Stockfish's scale. The first two measure 339 and 374,
which is within the error. The step from 1950 to 2250 measures 524, so 2250 is
too strong for its number and would make the test underrate strong players. The
app's opponents therefore end at 1950, and a stronger player sees "Above".

## The original measurement: a share of easy moves below 1350

Stockfish cannot go lower, so the opponent plays a share of its moves with the
Easy level, which avoids losing material at once and is otherwise random. The
ratings are the maximum-likelihood fit of 19 matches with 4,620 games: chains
between neighbouring shares, and matches against `ts:1` and a half-easy `ts:1`.
Both kinds agree, so the exaggeration above does not occur here.

| Easy share | Rating (95%) |
| --- | --- |
| 12% | 1184 ± 33 |
| 24% | 1042 ± 42 |
| 37% | 879 ± 51 |
| 51% | 700 ± 57 |
| 67% | 572 ± 65 |
| 83% | 395 ± 69 |
| 100% | 234 ± 73 |

The app's shares are interpolated from this table in steps of 150 points.

## The estimate

The player's rating gets a wide normal prior around the self-assessment
(standard deviation 500) and is updated under the Elo model. The app shows the
central 80%. In 700 simulated tests per length, with true ratings from 500 to
1900 and a self-assessment picked at random, the range contained the true rating
in 80% of the tests after 6 games, 76% after 10 and 79% after 20. It was ±215,
±161 and ±109 points wide on average. The simulation assumes the Elo model and
exact opponent ratings.

## Limits

- The scale comes from games between engines. How it maps to people is not
  measured, and weakened engines make different mistakes than people.
- 1500 and 1800 were not checked against an independent engine.
- The settings for Stockfish 19 were matched to within about 70 points (95%), on
  top of the errors of the original measurement.
- The measured steps up to 1950 are a little larger than Stockfish's, so ratings
  near 1950 may come out somewhat low.
