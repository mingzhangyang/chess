import { Chess } from 'chess.js';
import type { EngineAdapterComputeInput } from '../../../src/workers/engineAdapter';

/**
 * A recorded game: the app's first TypeScript search (since removed) playing
 * itself at depth 2 from the start. The golden trees and the recorded timings
 * in research/ use its positions, so the moves must not change.
 */
const GAME = `
  b1c3 b8c6 g1f3 g8f6 d2d3 d7d6 c1e3 c8e6 a2a3 a7a6 h2h3 h7h6 g2g4 h6h5 f3g5 e6d7 g4h5 d7f5 g5e4 f5e4
  c3e4 f6e4 d3e4 h8h5 h1g1 e7e6 d1d3 d8f6 e1c1 h5b5 e4e5 f6e5 c2c3 b5d5 d3c4 d5d1 c1d1 d6d5 c4b3 e8c8
  g1g4 d5d4 c3d4 c6d4 e3d4 d8d4 g4d4 e5d4 d1e1 f8c5 e2e3 d4e4 f1d3 e4f3 b3c4 c5d6 c4d4 g7g6 d4h8 c8d7
  h8h4 b7b5 d3e4 d6b4 a3b4 f3e4 h4e4 d7e7 e4c6 e7d8 c6a6 g6g5 a6b5 f7f5 b5c6 f5f4 e3f4 g5f4 c6e6 f4f3
`.trim().split(/\s+/);

/** The positions after `checkpoints` plies (at most 80), each with its complete history. */
export const selfPlayHistoryPositions = (checkpoints: readonly number[]): Map<number, EngineAdapterComputeInput> => new Map(
  checkpoints.map((ply) => {
    const history = GAME.slice(0, ply);
    const game = new Chess();
    for (const uci of history) game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return [ply, { fen: game.fen(), history, difficulty: 'expert', tuning: { openingBookEnabled: false } }];
  }),
);
