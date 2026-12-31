import type { StockfishEngineStarter } from './stockfishWasmAdapter';

/**
 * Starts Stockfish in its own worker, which takes and returns UCI lines. Its
 * search threads run in workers that the script starts from the same URL.
 */
export const startStockfishWorker: StockfishEngineStarter = async (onLine, onError) => {
  const [script, wasm] = await Promise.all([
    import('stockfish/bin/stockfish-19-lite.js?url'),
    import('stockfish/bin/stockfish-19-lite.wasm?url'),
  ]);
  // The script never reports a failed download, so check it here. Its own
  // request is then answered from the browser's cache.
  const download = await fetch(wasm.default);
  if (!download.ok) throw new Error(`stockfish-wasm-download-failed: HTTP ${download.status}`);
  await download.arrayBuffer();
  // The script reads the address of its .wasm file from the hash. By default it
  // looks next to itself, but the build gives the two files different names.
  const worker = new Worker(`${script.default}#${encodeURIComponent(wasm.default)}`);
  worker.onmessage = ({ data }: MessageEvent<string>) => onLine(data);
  worker.onerror = ({ message }) => onError(new Error(`stockfish-wasm-worker-error: ${message || 'unknown'}`));
  return worker;
};
