import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const singlePlayerPath = path.resolve(process.cwd(), 'src/components/SinglePlayerRoom.tsx');
const aiHookPath = path.resolve(process.cwd(), 'src/hooks/useSinglePlayerAi.ts');
const workerPath = path.resolve(process.cwd(), 'src/workers/chessAiWorker.ts');

test('single-player routes expert and WCD difficulty to stockfish backend', () => {
  const source = readFileSync(singlePlayerPath, 'utf8');
  assert.match(source, /const aiBackend: 'ts' \| 'stockfish-wasm' = isStockfishDifficulty\(difficulty\) \? 'stockfish-wasm' : 'ts';/);
  const hook = readFileSync(aiHookPath, 'utf8');
  assert.match(hook, /\.request\(\{[\s\S]*?difficulty,\s*backend: aiBackend,/);
});

test('single-player sends stockfish expert options separately from ts tuning', () => {
  const source = readFileSync(singlePlayerPath, 'utf8');
  assert.match(source, /const aiTuning = useMemo<Partial<AiTuning>>\(\(\) => \{/);
  assert.match(source, /const stockfishSkillLevel = resolveStockfishSkill\(difficulty,/);
  assert.match(source, /const stockfishMoveTimeMs = resolveAiSearchTimeMs\('stockfish-wasm', difficulty,/);
  const hook = readFileSync(aiHookPath, 'utf8');
  assert.match(hook, /tuning: aiBackend === 'ts' \? aiTuning : undefined,/);
  assert.match(hook, /stockfishSkillLevel: aiBackend === 'stockfish-wasm' \? stockfishSkillLevel : undefined,/);
  assert.match(hook, /timeLimitMs: aiBackend === 'stockfish-wasm' \? stockfishMoveTimeMs : undefined,/);
});

test('single-player sends move history with the FEN to preserve opening context', () => {
  const source = readFileSync(aiHookPath, 'utf8');
  assert.match(source, /const historyWindow = getAiHistoryWindow\(game\);/);
  assert.match(source, /\.request\(\{\s*fen,\s*history: historyWindow\.history,/);
  assert.match(source, /historyStartFen: historyWindow\.historyStartFen/);
  assert.match(source, /historyTruncated: historyWindow\.historyTruncated/);
});

test('after a failure the computer moves again only on retry', () => {
  const hook = readFileSync(aiHookPath, 'utf8');
  assert.match(hook, /if \(!isThinking && !aiComputeError && game\.turn\(\) !== playerColor/);
  assert.match(hook, /const restart = useCallback\(\(\) => \{\s*clientRef\.current\?\.stop\(\);\s*setAiComputeError\(false\);/);
  assert.match(hook, /retryComputerMove: restart,/);
  assert.match(readFileSync(singlePlayerPath, 'utf8'), /onClick=\{retryComputerMove\}/);
});

test('AI worker converts async runtime failures into a terminal response', () => {
  const source = readFileSync(workerPath, 'utf8');
  assert.match(source, /try \{[\s\S]*?handleAiComputeRequest\(data, runtimeDeps\)/);
  assert.match(source, /type: 'best-move-result'/);
  assert.match(source, /bestMove: null/);
});

test('AI worker validates message data before reading its type in the failure path', () => {
  const source = readFileSync(workerPath, 'utf8');
  assert.match(source, /typeof data !== 'object' \|\| data === null/);
  assert.match(source, /requestId: request\?\.requestId/);
});

test('single-player handles a worker that fails before the AI turn', () => {
  const source = readFileSync(aiHookPath, 'utf8');
  assert.match(source, /onFailure: \(\) => \{\s*setIsThinking\(false\);\s*if \(!isGameOver\(latestRef\.current\.game\)\) setAiComputeError\(true\);/);
  const ui = readFileSync(singlePlayerPath, 'utf8');
  assert.match(ui, /applyGameState\(prepared\.game, prepared\.move\);[^;]*if \(aiComputeError\) retryComputerMove\(\);/s);
  assert.match(ui, /\|\| \(aiComputeError && game\.turn\(\) !== playerColor\)/);
});

test('single-player reads AI style from storage defensively', () => {
  const source = readFileSync(singlePlayerPath, 'utf8');
  const aiStyleInitializer = source.match(/const \[aiStyle,[\s\S]*?\n  \}\);/);
  assert.ok(aiStyleInitializer, 'expected AI style state initializer');
  assert.match(aiStyleInitializer[0], /try \{/);
  assert.match(aiStyleInitializer[0], /catch \{/);
});

test('player clicks and drops reuse a prepared move rather than repeating history', () => {
  const source = readFileSync(singlePlayerPath, 'utf8');
  assert.match(source, /const prepared = validated \?\? prepareSinglePlayerMove\(game, sourceSquare, targetSquare, promotion\)/);
  assert.match(source, /commitPlayerMove\(moveFrom, square, 'q', prepared\)/);
  assert.match(source, /commitPlayerMove\(sourceSquare, targetSquare, 'q', prepared, true\)/);
});

test('single-player UI delegates all AI worker orchestration without importing search runtime', () => {
  const ui = readFileSync(singlePlayerPath, 'utf8');
  const hook = readFileSync(aiHookPath, 'utf8');
  assert.match(ui, /\} = useSinglePlayerAi\(\{/);
  assert.match(ui, /const onAiMove = useCallback\(\(nextGame: Chess, move: Move\) => \{/);
  assert.match(ui, /playMoveSound\(getMoveSoundKind\(nextGame, move\), captureSoundDelay\(move\)\)/);
  assert.match(ui, /playMoveSound\(getMoveSoundKind\(prepared\.game, prepared\.move\), captureSoundDelay\(prepared\.move, \{ dropped \}\)\)/);
  assert.doesNotMatch(ui, /new Worker\(|AiWorkerClient/);
  assert.doesNotMatch(ui, /import \{[^\n]*\} from '\.\.\/utils\/chessAI'/);
  assert.match(hook, /new Worker\(new URL\('\.\.\/workers\/chessAiWorker\.ts', import\.meta\.url\)/);
  assert.match(hook, /const \[isThinking, setIsThinking\] = useState\(false\)/);
  assert.match(hook, /const \[aiComputeError, setAiComputeError\] = useState\(false\)/);
});

test('AI hook plays an answer only in the position it was asked for', () => {
  const source = readFileSync(aiHookPath, 'utf8');
  assert.match(source, /latest\.game\.fen\(\) === fen && latest\.game\.turn\(\) !== latest\.playerColor/);
  assert.match(source, /if \(reply\) latest\.onAiMove\(reply\.game, reply\.move\);\s*else setAiComputeError\(true\);/);
});
