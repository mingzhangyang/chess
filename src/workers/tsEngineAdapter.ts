import { Chess } from 'chess.js';
import { getMoveWithoutSearch, resolveAiTuning, type AiTuning, type KnownGameContext } from '../utils/chessAI';
import { searchKernelMove, type KernelStageHooks } from '../utils/chess-ai/independent/kernelEngine';
import type { EngineAdapter, EngineAdapterComputeInput } from './engineAdapter';

const UCI_MOVE_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export const resolveTsTuning = (input: EngineAdapterComputeInput): Partial<AiTuning> | undefined => {
  if (
    input.historyStartFen !== undefined
    || input.historyTruncated === true
    || (input.history === undefined && input.fen !== 'start')
  ) {
    return {
      ...input.tuning,
      openingBookEnabled: false,
      openingBookMaxPly: 0,
    };
  }
  return input.tuning;
};

export const createGameFromInput = (input: EngineAdapterComputeInput): Chess => {
  if (input.historyStartFen !== undefined && input.history === undefined) {
    throw new Error('invalid AI move history');
  }
  const game = input.historyStartFen === undefined ? new Chess() : new Chess(input.historyStartFen);
  if (input.history !== undefined) {
    for (const uci of input.history) {
      const match = UCI_MOVE_PATTERN.exec(uci);
      if (!match) {
        throw new Error('invalid AI move history');
      }
      let move;
      try {
        move = game.move({
          from: match[1],
          to: match[2],
          promotion: match[3],
        });
      } catch {
        throw new Error('invalid AI move history');
      }
      if (!move) {
        throw new Error('invalid AI move history');
      }
    }

    const expectedFen = input.fen === 'start' ? new Chess().fen() : input.fen;
    if (game.fen() !== expectedFen) {
      throw new Error('AI move history does not match FEN');
    }
    return game;
  }

  if (input.fen !== 'start') {
    game.load(input.fen);
  }
  return game;
};

/**
 * What createGameFromInput's replay already proves, so getMoveWithoutSearch
 * need not replay the game again: the ply count always, and the
 * standard-opening provenance when the history starts from the standard
 * position (only then can the opening book be on; see resolveTsTuning).
 */
export const knownGameContext = (input: EngineAdapterComputeInput): KnownGameContext => ({
  plyCount: input.history?.length ?? 0,
  ...(input.historyStartFen === undefined && (input.history !== undefined || input.fen === 'start')
    ? { standardOpeningProvenance: true } : {}),
});

export class TsEngineAdapter implements EngineAdapter {
  /** The hooks are for tests (cancellation, root position). */
  constructor(private readonly hooks?: KernelStageHooks) {}

  computeBestMove(input: EngineAdapterComputeInput): string | null {
    const game = createGameFromInput(input);
    const tuning = resolveAiTuning(resolveTsTuning(input));
    const move = getMoveWithoutSearch(game, input.difficulty, tuning, knownGameContext(input));
    return move === undefined ? searchKernelMove(game, input, tuning, this.hooks) : move;
  }

  dispose(): void {}
}
