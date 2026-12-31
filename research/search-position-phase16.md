# Independent TypeScript search: phase 16, search strength

This phase makes the kernel's search more selective and gives it a better
memory. The evaluation, the worker and the level budgets are unchanged.

**Result:** at 300 ms per move the new default beats the kernel before this
phase by **+560 =32 −8**, or **+552 Elo [+503, +619]**. All 300 openings were
played with both colors. The new default completes 13.6 plies on average, the
old one 9.4.

**Against Stockfish the gain is about +140 Elo:** +141 [+78, +207] at
`UCI_Elo` 2250 and +139 [+17, +271] at 1950. This is the figure to expect
against other opponents. Self-play between two versions of one engine
exaggerates: both share the same evaluation, so the deeper search sees
everything the other sees, and more. See
[Against Stockfish](#against-stockfish).

Medium and Hard use this kernel, so both get stronger. Easy
(`chessAIEasy.ts`) and the level test, which plays Easy and Stockfish, are
unchanged.

## What changed

Every change is a flag in `KernelFeatures`. The previous default is kept as
`PHASE_11_FEATURES`: the comparisons with the legacy search and the Texel
scripts stay on it.

| Flag | What it does |
| --- | --- |
| `positionKey` | Keys the transposition table by the board alone |
| `quiescenceTable` | Quiescence reads and writes the table |
| `symmetricPruning` | Null-move and delta pruning for both sides |
| `adaptiveNullMove` | Null-move reduction grows with depth and margin |
| `reverseFutility` | Returns early at shallow nodes far beyond the bound |
| `latePruning` | Skips late quiet moves up to depth 6 |
| `seePruning` | Skips moves that lose material at shallow nodes |
| `gravityHistory` | Larger history bonuses that decay by use |
| `colorHistory` | One history table per color |
| `continuationHistory` | History after the opponent's last move and our own |
| `widerLmr` | Reductions at principal-variation nodes and for losing captures |
| `singularExtension` | Searches a clearly best table move a ply deeper |
| `persistentHistory` | Keeps the quiet-move history between moves |
| `keepTableMove` | A node that fails low keeps its table move |

**Why the key mattered.** The old key mixed in both clocks and the set of
positions that could still repeat. Two quiet move orders that reach the same
position therefore rarely shared an entry, and null-move subtrees never used
the table. The new key leaves this out until 70 plies on the fifty-move
clock. A position that has already occurred gives only its move, not its
score, so repetitions are still seen.

This is also why symmetric pruning was tried again after measuring neutral in
phase 10.

**Speed.** The static-exchange test no longer allocates a closure, and stops
early when the captured piece is worth at least the capturing one. In the
development runner the new search went from about 356,000 to 495,000 nodes
per second. Part of that is overhead that only the `tsx` runner has.

## Method

- **One change at a time.** After the first package, each flag was matched
  against the best set so far, at 100 ms per move.
- **Openings.** Each opening is played with both colors, in a seeded shuffled
  order. The package used the 300 SPRT openings and the single flags the
  4,000 Texel openings.
- **Gate.** A sequential test (SPRT) of 0 against +20 Elo, 5% error each way,
  100 to 1,000 games. The package's gate was 0 against +25, up to 600 games.
- **Adoption.** Only a flag that the test accepted joined the set.
- **Final match.** A fixed 600 games against `be26f2c`, the commit before
  this phase, without early stopping. The interval treats the two games of an
  opening as one sample.

## Results

At 100 ms per move:

| Change | Games | W / D / L | Elo | LLR | Verdict |
| --- | ---: | --- | ---: | ---: | --- |
| First ten flags together | 105 | 64 / 14 / 27 | +128 | 3.22 | **Adopted** |
| `widerLmr` | 230 | 121 / 38 / 71 | +77 | 3.17 | **Adopted** |
| `historyLmr` | 962 | 393 / 159 / 410 | −6 | −3.08 | Rejected |
| `correctionHistory` | 1,000 | 453 / 146 / 401 | +18 | 1.57 | Undecided, off |
| `singularExtension` | 757 | 352 / 118 / 287 | +30 | 2.97 | **Adopted** |
| `repetitionDraw` | 1,000 | 444 / 166 / 390 | +19 | 1.75 | Undecided, off |
| `persistentHistory` | 183 | 97 / 34 / 52 | +87 | 3.03 | **Adopted** |
| `keepTableMove` | 489 | 226 / 92 / 171 | +39 | 2.95 | **Adopted** |

At 300 ms per move, all 300 openings with both colors:

| Match | Games | W / D / L | Score | Elo (paired 95%) |
| --- | ---: | --- | ---: | --- |
| New default against `be26f2c` | 600 | 560 / 32 / 8 | 96.0% | **+552 [+503, +619]** |

How to read them:
- **The 100 ms figures are too high** where the test stopped early on a gain,
  and they cannot be added up. They have no reliable interval.
- **The package was tested as a whole.** The ten flags were not separated, so
  one of them may contribute nothing.
- **`repetitionDraw` crossed the acceptance line once**, at 645 games with an
  LLR of 3.01. Games still in progress then pulled it back to 1.92. All
  recorded games count, so it was played on to 1,000 and stayed undecided.
- **`positionKey` alone** was stopped after 51 games (+26 =8 −17) to test the
  package instead. That run supports no conclusion.
- `correctionHistory` and `repetitionDraw` lean positive. They are the first
  candidates for a longer test.

## Against Stockfish

The gain is checked against an engine that shares no code with the kernel,
because phase 11's first self-play gain, +132, shrank to +6 there.

**Setup:** `stockfish.wasm` 0.10.0, the app's Stockfish at the time, on one
thread at a fixed `UCI_Elo` and 200,000 nodes per move, as in the level test
then. The kernel gets 300 ms per move, always plays its best move and uses no
opening book. Both kernels play the same openings and colors.

**The app has since moved to Stockfish 19** at 50,000 nodes, where the same
`UCI_Elo` means another strength. These scores do not carry over to it. The
difference between the two kernels was measured with one and the same opponent
and stands. `kernel-match.ts --stockfish-elo` now plays Stockfish 19 and writes
to `kernel-vs-stockfish19-elo*`; to repeat this match, check out
`61fbe8b` from the pull request of this phase.

| Stockfish | Kernel | Games | W / D / L | Score | Elo (paired 95%) | Mean depth |
| --- | --- | ---: | --- | ---: | --- | ---: |
| 2250 | **New default** | 200 | 97 / 7 / 96 | 50.3% | +2 [−42, +45] | 13.0 |
| 2250 | `be26f2c` | 200 | 52 / 20 / 128 | 31.0% | −139 [−191, −93] | 9.3 |
| 1950 | **New default** | 100 | 79 / 1 / 20 | 79.5% | +235 [+161, +335] | 12.7 |
| 1950 | `be26f2c` | 100 | 63 / 1 / 36 | 63.5% | +96 [+21, +182] | 8.7 |

| Difference, new − old | Games per kernel | Score difference (95%) | Elo (95%) |
| --- | ---: | ---: | --- |
| At 2250 | 200 | +19.3 per 100 [+10.8, +27.8] | **+141 [+78, +207]** |
| At 1950 | 100 | +16.0 per 100 [+2.0, +30.5] | **+139 [+17, +271]** |

- **The gain is real outside self-play.** Both intervals lie above zero, and
  the two levels agree.
- **It is about a quarter of the self-play figure.**
- **The new default is level with this Stockfish at 2250.** That number is
  Stockfish's own scale, which was not calibrated at 200,000 nodes per move.
  It is not a rating against people.

The difference is taken game by game on the same opening and color. Its
interval resamples whole openings (20,000 bootstrap samples). At each level
the new kernel's games were played before the old one's, not in turns, but
both kernels got the same time per move (281 to 286 ms).

**Two setups that did not work:**
- **The browser match** (`--opponent stockfish --skill`) gives Stockfish up to
  four threads. On this four-core container they starved its timer: it took
  3.2 s per move with a 300 ms limit. The run was stopped after one game.
- **`rated-opponents.ts`** plays the kernel as Hard and sends only the moves
  since the last irreversible one. Hard counts fewer than eight moves of
  history as the opening and then picks at random among near-best moves, so
  it did that for most of the game. The app sends up to 512 plies of history
  and is not affected this way. With that handicap, 60 games per kernel at
  1950 gave the new kernel 50% and the old one 33%. The `ts:` yardsticks in
  `rated-opponents.md` were measured under the same handicap.

## Checks

- Lint, build, all unit tests and the browser tests pass with the new default,
  also after merging Stockfish 19.
- The golden search trees were regenerated, since the default tree changed on
  purpose. With the flags off they had matched node for node.
- In one endgame the old default sees a mate at depth 11 after 197,000 nodes.
  The new one needs depth 16, but only 162,000 nodes.
- `tests/client/kernelSearchUpgrades.test.ts` covers how each flag works.

## Limits

- **Medium and Hard were not measured.** The matches always play the best
  move at a fixed time. Medium and Hard pick among near-best moves and have
  longer budgets.
- **No phone was measured.** Phase 15's limits still apply.

- **The outside check covers the whole phase, not each flag.** The single
  flags were only compared in self-play.

Records:
- **Kept here:** every match's settings and summary in
  `results/kernel-sprt/p16-*`, and all games of the final match
  (`p16-final-300ms`) and of the Stockfish matches
  (`results/kernel-vs-stockfish-elo{1950,2250}-300ms-{phase16,phase11}*`, where
  `phase11` is `be26f2c`).
- **Removed to save 8.6 MB:** the single games of the 100 ms matches. They are
  in commit `e6ab231` of this phase's pull request (#60). Continuing the
  matches of `correctionHistory` and `repetitionDraw` needs them. The stopped
  `positionKey` run has no summary, so its result stands only in this file.
