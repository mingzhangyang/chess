import { countOnce } from '../utils/usage';
import type { AiComputeRequest, AiComputeResponse, AiTelemetryMessage } from './aiWorkerRuntime';

type Log = (name: string, data?: Record<string, unknown>) => void;

export type AiMoveRequest = Omit<AiComputeRequest, 'type' | 'requestId'>;

export type AiWorkerClientOptions = {
  createWorker: () => Worker;
  telemetry: Record<AiTelemetryMessage['level'], Log>;
  /** The worker did not start, crashed or hung. It is gone: a new client is needed. */
  onFailure: () => void;
};

type PendingRequest = { requestId: number; watchdog: ReturnType<typeof setTimeout>; onResult: (bestMove: string | null) => void };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** One AI worker, started at once so that its engine can load, and the request it is answering. */
export class AiWorkerClient {
  private worker: Worker | null = null;
  private pending: PendingRequest | null = null;
  private requestId = 0;

  constructor(private readonly options: AiWorkerClientOptions) {
    try {
      this.worker = options.createWorker();
      this.worker.addEventListener('message', this.handleMessage);
      this.worker.addEventListener('error', this.handleError);
      this.worker.addEventListener('messageerror', this.handleError);
    } catch (error) {
      this.fail('create', error);
    }
  }

  /** Ask for a move: SAN, or null when the engine has none to give. An earlier request is dropped. */
  request(request: AiMoveRequest, timeoutMs: number, onResult: (bestMove: string | null) => void): void {
    this.dropPending();
    if (!this.worker) {
      this.options.onFailure();
      return;
    }
    const requestId = ++this.requestId;
    // Some hung workers never emit an error.
    const watchdog = setTimeout(() => this.fail('timeout', `no answer in ${timeoutMs} ms to ${request.fen}`), timeoutMs);
    this.pending = { requestId, watchdog, onResult };
    try {
      this.worker.postMessage({ type: 'compute-best-move', requestId, ...request } satisfies AiComputeRequest);
    } catch (error) {
      this.fail('post', error);
    }
  }

  /** End the worker, which cannot be interrupted while it searches. No callback runs after this. */
  stop(): void {
    this.dropPending();
    this.worker?.removeEventListener('message', this.handleMessage);
    this.worker?.removeEventListener('error', this.handleError);
    this.worker?.removeEventListener('messageerror', this.handleError);
    this.worker?.terminate();
    this.worker = null;
  }

  private dropPending(): void {
    if (this.pending) clearTimeout(this.pending.watchdog);
    this.pending = null;
  }

  private fail(reason: string, error: unknown): void {
    this.stop();
    this.options.telemetry.error('worker-failed', { reason, error: messageOf(error) });
    this.options.onFailure();
  }

  private readonly handleError = (event: Event): void => {
    this.fail(event.type, (event as ErrorEvent).message || 'worker error');
  };

  private readonly handleMessage = ({ data }: MessageEvent<AiComputeResponse | AiTelemetryMessage | null>): void => {
    if (data?.type === 'ai-telemetry') {
      this.options.telemetry[data.level](data.name, data.data);
      if (data.name === 'backend-compute-fallback') countOnce('stockfish/fallback');
      return;
    }
    if (data?.type !== 'best-move-result' || data.requestId !== this.pending?.requestId) return;
    const { onResult } = this.pending;
    this.dropPending();
    if (data.error) this.options.telemetry.error('compute-request-failed', { fen: data.fen, error: data.error });
    onResult(data.bestMove);
  };
}
