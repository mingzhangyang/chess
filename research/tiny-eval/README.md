# A chess evaluation in 509 bytes

An experiment, not part of the app: how good can an evaluation get when code
and weights together must fit in a few hundred bytes?
[`tinyEvaluation.mjs`](tinyEvaluation.mjs) takes the 64 squares (a8 first, White
positive, pawn to king = 1 to 6) and returns White's score in centipawns.

## How it works

One mechanism does everything. Every piece walks along the lines it moves on.
On each square it reaches it adds one number, looked up by the piece and by what
stands there: nothing, one of six own pieces or one of six enemy pieces.

- An empty square is mobility, an enemy piece a threat, an own piece protection.
- A pawn also walks straight ahead until something blocks it, which says much
  about passed pawns. A separate term for them lowered the error by less than 1%.
- Only the value of each piece and the rank of a pawn are added on top.

That makes 104 weights (7 kinds of walk times 13, 8 pawn ranks, 5 pieces). Each
is one printable character `c`, worth `(c - 79)³ / 104` centipawns: fine steps
for small weights, and still enough range for a queen. The move directions are
bit masks of a 5x5 square, so knights and sliders share the code.

## Strength

Same search, only the evaluation differs. Every opening is played with both
colors (SPRT openings; against Stockfish the book openings of `kernel-match.ts`):

| Match | Time per move | Games | Won, drawn, lost | Difference (95%) |
| --- | --- | --- | --- | --- |
| against piece values only | 30 ms | 160 | 153, 3, 4 | +579 [+478, +825] |
| against the app's evaluation | 50 ms | 200 | 51, 14, 135 | −156 [−212, −106] |
| against Stockfish 19 at the level test's 1950 | 300 ms | 100 | 85, 4, 11 | +330 [+244, +470] |
| the app's evaluation against the same Stockfish | 300 ms | 100 | 88, 2, 10 | +363 [+272, +522] |

The limited Stockfish plays weak moves on purpose, which both evaluations
punish. The direct match shows their difference better.

It takes 1.5 to 2 µs per call here, so the search sees a quarter fewer
positions than with the app's evaluation (30,000 against 40,000 per move), which
updates part of its score move by move. That is part of the difference.

**Its main weakness is the endgame.** It has one set of weights for the whole
game, so a passed pawn is worth too little once few pieces are left: in
`8/5pk1/6p1/3P3p/7P/5KP1/8/8 w - - 0 40` it says −2, the app's evaluation +98.

```bash
node --import tsx research/scripts/tiny-eval-match.ts --a research/tiny-eval/tinyEvaluation.mjs --b kernel --games 200
```

## How the weights were found

- About 90,000 quiet positions from the Texel self-play games, scored by
  Stockfish 19 at 4,000 nodes.
- Logistic regression on the winning chance, `1 / (1 + exp(-cp / 280))`. The side
  to move was a feature of the fit, but is left out of the function.
- The characters were chosen one at a time for the smallest total error, not
  rounded one by one. The error rose only from 138.4 to 139.0 (mean squared
  error × 10⁴ on games kept out of the fit; piece values alone: 189.4).

The scripts for this were not kept.

## What did not help

- **Separate weights for the endgame** (623 bytes): a smaller error, 126 instead
  of 139, but 80 points weaker in 200 games [−124, −38]. It is slower, and a
  smaller error did not mean better play.
- **More varied positions**, reached by random moves and captures: −26 points
  [−70, +17].

## Weights from overflow

A 154-byte program that recognizes handwritten digits gets ten weights from each
character: it raises the character to the powers 11 to 20 until the integer
overflows, and keeps the characters that happen to work. Applied here:

| Weights | Characters | Error |
| --- | --- | --- |
| one character each | 104 | 139.0 |
| walk table from overflow, 13 large weights exact | 10 + 13 | 153.3 |
| no walk table, 13 large weights exact | 13 | 173.0 |
| all from overflow | 11 | 317.4 |

Ten characters for 91 weights are worth +234 points over no table [+179, +301],
and are 140 points short of the exact table [−201, −86] (160 games each at 30
ms). It only works when the few large weights are exact.

It saves nothing here: the code that makes the weights takes 89 bytes, seeds
included, and would replace 91 characters. It could pay off with a larger table.
