import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { StockfishEngineStarter } from '../../src/workers/stockfishWasmAdapter';

const APP_ENGINE = createRequire(import.meta.url).resolve('stockfish/bin/stockfish-19-lite.js');

/**
 * Runs the app's Stockfish build, or another UCI engine written for Node, as a
 * process. `nodes` replaces the app's node limit, for an engine that had another.
 */
export const startStockfishProcess = (script = APP_ENGINE, nodes?: number): StockfishEngineStarter => async (onLine, onError) => {
  const engine = spawn(process.execPath, [path.resolve(script)], { stdio: ['pipe', 'pipe', 'inherit'] });
  createInterface({ input: engine.stdout }).on('line', onLine);
  engine.on('error', onError);
  engine.on('exit', (code) => onError(new Error(`Stockfish exited with ${code}`)));
  return {
    postMessage: (command) => {
      engine.stdin.write(`${nodes ? command.replace(/^go nodes \d+/, `go nodes ${nodes}`) : command}\n`);
    },
    terminate: () => { engine.kill(); },
  };
};
