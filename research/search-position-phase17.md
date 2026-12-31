# Independent TypeScript search: phase 17, weights from Stockfish's judgement

The kernel's evaluation weights are tuned again. Phase 11 fitted them to game
results; this phase fits them to Stockfish's score of every single position.
Only numbers change, so speed and size stay the same.

**Result:** against Stockfish at an even level the kernel gains **+41 Elo
[+4, +78]**. Against its previous self it gains +88 [+61, +115], but such
matches exaggerate (phases 11 and 16). The gain is real but modest, and one of
the three confirmation matches could not show it.

Medium and Hard use these weights. Easy and the Stockfish levels do not.

## Why another target

All positions of a game share its result. With 4,000 games phase 11 could move
only 144 weights, mostly by a point or two, before the validation error rose.

`texel/label.ts` gives each of the 315,618 quiet positions its own target: the
score of the app's Stockfish 19 after 4,000 nodes `cp`, as the expected game
score `1 / (1 + exp(-cp / 280))`. The scale 280 was fitted to the results of the
same self-play games.

## Tuning

- **Start:** the weights in use, which an L2 term also pulls toward.
- **K** = 0.7417, fitted with those weights and then fixed, so scores keep the
  scale the search margins expect.
- **Split:** about one game in five is kept out for validation, as in phase 11.

| L2 pull | Weights changed | Largest change | Validation error |
| --- | ---: | ---: | ---: |
| before | – | – | 0.014136 |
| 1e-6 | 58 | 6 | 0.013572 |
| 1e-7 | 201 | 12 | 0.013110 |
| **1e-8 (chosen)** | 560 | 30 | **0.012652** |
| 0 | 629 | 302 | 0.012611 |

The error falls by 10.5%, against 1.3% in phase 11. The largest changes to
single terms (middlegame / endgame):

| Weight | Before | After |
| --- | --- | --- |
| Knight | 351 / 330 | 375 / 317 |
| Rook on an open file | 38 / 38 | 51 / 8 |
| Knight outpost | 4 / 12 | 27 / 13 |
| Queen mobility | 0 / 9 | 3 / 1 |
| Doubled pawn | −17 / −17 | −3 / −19 |
| Attack on the king zone, squared term | −1 | −15 |
| Tempo | 1 | 15 |

## Matches

**Choice of the candidate**, 50 ms per move against the weights before, up to
200 games. The first one stopped early, which makes its figure too high:

| L2 pull | Games | W / D / L | Elo (paired 95%) |
| --- | ---: | --- | --- |
| 1e-8 | 134 | 73 / 24 / 37 | +96 [+41, +156] |
| 0 | 200 | 105 / 25 / 70 | +61 [+15, +111] |
| 1e-7 | 200 | 92 / 29 / 79 | +23 [−22, +69] |

**Confirmation** of the chosen one, with fixed numbers of games:

| Match | Games per version | Before | After | Difference (95%) |
| --- | ---: | --- | --- | --- |
| Against the weights before, 100 ms | 600 | | 330 / 88 / 182 | +88 [+61, +115] |
| Stockfish 19 at `UCI_Elo` 2400, 300 ms | 200 | 159 / 12 / 29 | 162 / 8 / 30 | +6 [−79, +94] |
| **Stockfish 19 at 900 nodes, 100 ms** | 600 | 332 / 65 / 203 | 359 / 76 / 165 | **+41 [+4, +78]** |

How to read them:
- **The second match could not decide.** The opponent was too weak: both
  versions scored over 80%, and it plays weak moves on purpose.
- **The third match was added after seeing the second.** Opponent, number of
  games and the rule to pass, an interval entirely above zero, were fixed
  before it began. It was played to the end, although the new weights were
  behind (−43 [−115, +31]) after 60 of 300 openings.
- **The lower end is close to zero.** The gain may be small.
- The search is as deep and as fast as before: 11.2 plies and 45,000 nodes per
  move in the first match, for both.

```bash
node --import tsx research/scripts/texel/tune.ts --extract
node --import tsx research/scripts/texel/label.ts
node --import tsx research/scripts/texel/tune.ts --tune --positions research/results/texel/positions-stockfish.jsonl --start research/results/texel/tuned-weights.json --l2 1e-8 --max-passes 120 --out research/results/texel/stockfish-weights.json --summary research/results/texel/stockfish-tune-summary.json
node --import tsx research/scripts/texel/tune.ts --emit --out research/results/texel/stockfish-weights.json
node --import tsx research/scripts/kernel-vs-stockfish-nodes.ts --report --out research/results/phase17-vs-stockfish-900-nodes.jsonl
```

## Checks

- The golden search trees and the two deep trees were regenerated, since the
  evaluation changed on purpose. The endgame still finds its mate at depth 16,
  with 10% fewer nodes.
- `tests/client/kernelTunedEvaluation.test.ts` requires the weights in the app
  to be the recorded result of the tuner.

## Limits

- Medium and Hard were not measured as players meet them. The matches always
  play the best move at a fixed time.
- The match against the previous weights ran before `main` was merged; nothing
  in the engine changed there.
- `research/rated-opponents.md` measured its `ts:` yardsticks with older
  weights. The level test itself plays Easy and Stockfish and is unaffected.
