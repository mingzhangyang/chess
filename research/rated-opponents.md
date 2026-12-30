# Level-test opponents

How the ratings in `src/utils/ratedOpponents.ts` were set. All matches are in
[`results/rated-opponents.json`](results/rated-opponents.json) and were played
with `research/scripts/rated-opponents.ts`, which uses the app's own move code.
Colors alternate and every opening is played from both sides.

## 1350 to 1950: Stockfish's own scale

`UCI_Elo` is the scale Stockfish's authors calibrated against other engines at
60 s + 0.6 s per game. The app takes it as it is.

**The search must be fixed.** Stockfish chooses its weakened move at a low
depth, but the rest of the search stays in its hash table and improves the next
moves. The same `UCI_Elo` with 400 ms per move beat itself stopped at that low
depth by 269 points at 1350, 490 at 1650 and 338 at 1950 (80 games each). With
a time limit, a fast laptop would therefore be a much stronger "1350" than a
slow phone. The app uses 200,000 nodes on one thread instead, about 0.2 s here.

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

## Below 1350: a share of easy moves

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
- The measured steps up to 1950 are a little larger than Stockfish's, so ratings
  near 1950 may come out somewhat low.
