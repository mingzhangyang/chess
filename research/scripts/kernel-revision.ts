import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { EngineAdapterComputeInput } from '../../src/workers/engineAdapter';

/**
 * The kernel of a worktree, this one or another revision, through its worker
 * adapter: `expert`, without the opening book. Every worktree has its own
 * modules, so two revisions share no search state.
 */
export const loadKernel = async (root: string) => {
  const load = (path: string) => import(pathToFileURL(join(resolve(root), path)).href);
  const { TsEngineAdapter } = await load('src/workers/tsEngineAdapter.ts') as typeof import('../../src/workers/tsEngineAdapter');
  const kernelEngine = await load('src/utils/chess-ai/independent/kernelEngine.ts') as typeof import('../../src/utils/chess-ai/independent/kernelEngine');
  const { getLastSearchDiagnostics } =
    await load('src/utils/chess-ai/chessAISearchDiagnostics.ts') as typeof import('../../src/utils/chess-ai/chessAISearchDiagnostics');
  const adapter = new TsEngineAdapter();
  return {
    /** SAN of the kernel's move. */
    chooseMove: async (fen: string, history: readonly string[], timeLimitMs: number): Promise<string> => {
      const input = { fen, history: [...history], difficulty: 'expert', tuning: { openingBookEnabled: false }, timeLimitMs,
        // Older revisions also had another search, and used that one unless told otherwise.
        tsSearchKernel: 'independent' } as EngineAdapterComputeInput;
      const san = await adapter.computeBestMove(input);
      if (!san) throw new Error(`no move in ${fen}`);
      return san;
    },
    diagnostics: getLastSearchDiagnostics,
    /** Forget the previous game. */
    newGame: kernelEngine.clearKernelSearchTable,
    setFeatures: kernelEngine.setKernelFeaturesForTesting,
  };
};

export type KernelRevision = Awaited<ReturnType<typeof loadKernel>>;
