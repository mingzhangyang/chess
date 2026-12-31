import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chess, Move } from 'chess.js';
import { cloneGameWithHistory } from '../utils/cloneGameWithHistory';
import { isGameOver } from '../utils/gameResult';
import { createTelemetry } from '../utils/telemetry';
import { resolveAiWorkerResponseTimeoutMs } from '../utils/aiWorkerPolicy';
import { getAiHistoryWindow } from '../utils/chess-ai/chessAIRepetition';
import type { AiTuning } from '../utils/chessAI';
import { AiWorkerClient } from '../workers/aiWorkerClient';

/** UI-facing orchestration only. All chess search code executes in the worker. */
interface SinglePlayerAiOptions {
  game: Chess;
  playerColor: 'w' | 'b';
  difficulty: string;
  aiBackend: 'ts' | 'stockfish-wasm';
  aiTuning: Partial<AiTuning>;
  stockfishSkillLevel: number;
  stockfishMoveTimeMs: number;
  /** The opponent of a `rated` game, by its rating. */
  opponentRating?: number;
  /** The player resigned: ask for no more moves. */
  stopped?: boolean;
  onAiMove: (game: Chess, move: Move) => void;
}

const createWorker = (): Worker => new Worker(new URL('../workers/chessAiWorker.ts', import.meta.url), { type: 'module' });

/** `game` after `san`, or null when the engine gave no legal move. */
const playReply = (game: Chess, san: string | null): { game: Chess; move: Move } | null => {
  if (!san) return null;
  const next = cloneGameWithHistory(game);
  try {
    return { game: next, move: next.move(san) };
  } catch {
    return null;
  }
};

export function useSinglePlayerAi({
  game,
  playerColor,
  difficulty,
  aiBackend,
  aiTuning,
  stockfishSkillLevel,
  stockfishMoveTimeMs,
  opponentRating,
  stopped = false,
  onAiMove,
}: SinglePlayerAiOptions) {
  const aiTelemetry = useMemo(() => createTelemetry('single-player-ai'), []);
  const [isThinking, setIsThinking] = useState(false);
  const [aiComputeError, setAiComputeError] = useState(false);
  const [workerVersion, setWorkerVersion] = useState(0);
  const clientRef = useRef<AiWorkerClient | null>(null);
  // What an answer or a failure that arrives later has to look at.
  const latestRef = useRef({ game, playerColor, onAiMove });

  useEffect(() => {
    latestRef.current = { game, playerColor, onAiMove };
  }, [game, playerColor, onAiMove]);

  useEffect(() => {
    const client = new AiWorkerClient({
      createWorker,
      telemetry: aiTelemetry,
      onFailure: () => {
        setIsThinking(false);
        if (!isGameOver(latestRef.current.game)) setAiComputeError(true);
      },
    });
    clientRef.current = client;
    return () => {
      client.stop();
      setIsThinking(false);
    };
  }, [aiBackend, aiTelemetry, difficulty, workerVersion]);

  const makeComputerMove = useCallback(() => {
    const fen = game.fen();
    const historyWindow = getAiHistoryWindow(game);
    setAiComputeError(false);
    setIsThinking(true);
    clientRef.current?.request({
      fen,
      history: historyWindow.history,
      historyStartFen: historyWindow.historyStartFen,
      historyTruncated: historyWindow.historyTruncated,
      difficulty,
      backend: aiBackend,
      tuning: aiBackend === 'ts' ? aiTuning : undefined,
      stockfishSkillLevel: aiBackend === 'stockfish-wasm' ? stockfishSkillLevel : undefined,
      timeLimitMs: aiBackend === 'stockfish-wasm' ? stockfishMoveTimeMs : undefined,
      ...(opponentRating === undefined ? {} : { opponentRating }),
    }, resolveAiWorkerResponseTimeoutMs(aiBackend, difficulty, stockfishMoveTimeMs), (bestMove) => {
      setIsThinking(false);
      const latest = latestRef.current;
      const isCurrent = latest.game.fen() === fen && latest.game.turn() !== latest.playerColor && !isGameOver(latest.game);
      const reply = isCurrent ? playReply(latest.game, bestMove) : null;
      if (reply) latest.onAiMove(reply.game, reply.move);
      else setAiComputeError(true);
    });
  }, [aiBackend, aiTuning, difficulty, game, opponentRating, stockfishMoveTimeMs, stockfishSkillLevel]);

  /** Drop the request in progress and start over with a new worker; the effect below asks again if it is the computer's turn. */
  const restart = useCallback(() => {
    clientRef.current?.stop();
    setAiComputeError(false);
    setIsThinking(false);
    setWorkerVersion((version) => version + 1);
  }, []);

  useEffect(() => {
    if (!isThinking && !aiComputeError && game.turn() !== playerColor && !isGameOver(game) && !stopped) {
      makeComputerMove();
    }
  }, [aiComputeError, game, isThinking, makeComputerMove, playerColor, stopped, workerVersion]);

  return {
    isThinking,
    aiComputeError,
    cancelComputerMove: restart,
    retryComputerMove: restart,
  };
}
