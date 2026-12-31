import test from 'node:test';
import assert from 'node:assert/strict';
import { AiWorkerClient, type AiMoveRequest } from '../../src/workers/aiWorkerClient';

type Listener = (event: { data?: unknown; message?: string; type: string }) => void;

class FakeWorker {
  readonly listeners = new Map<string, Set<Listener>>();
  readonly posted: Array<Record<string, unknown>> = [];
  terminated = false;
  addEventListener(type: string, listener: Listener): void {
    (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(listener);
  }
  removeEventListener(type: string, listener: Listener): void { this.listeners.get(type)?.delete(listener); }
  postMessage(message: Record<string, unknown>): void { this.posted.push(message); }
  terminate(): void { this.terminated = true; }
  emit(type: string, event: { data?: unknown; message?: string } = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ type, ...event });
  }
  answer(overrides: Record<string, unknown> = {}): void {
    const { requestId, fen } = this.posted.at(-1)!;
    this.emit('message', { data: { type: 'best-move-result', requestId, fen, bestMove: 'e4', ...overrides } });
  }
}

const REQUEST: AiMoveRequest = { fen: 'start', difficulty: 'hard', backend: 'ts' };
const LONG = 60_000;

const setup = (createWorker?: () => Worker) => {
  const worker = new FakeWorker();
  const events: Array<[string, string]> = [];
  const log = (level: string) => (name: string) => { events.push([level, name]); };
  const results: Array<string | null> = [];
  let failures = 0;
  const client = new AiWorkerClient({
    createWorker: createWorker ?? (() => worker as unknown as Worker),
    telemetry: { info: log('info'), warn: log('warn'), error: log('error') },
    onFailure: () => { failures += 1; },
  });
  return { worker, client, events, results, failures: () => failures,
    ask: (timeoutMs = LONG) => client.request(REQUEST, timeoutMs, (move) => { results.push(move); }) };
};

test('a request is answered once, by the response with its id', () => {
  const { worker, client, results, ask } = setup();
  ask();
  assert.deepEqual(worker.posted, [{ type: 'compute-best-move', requestId: 1, ...REQUEST }]);
  worker.answer({ requestId: 0 });
  assert.deepEqual(results, []);
  worker.answer();
  worker.answer();
  assert.deepEqual(results, ['e4']);
  // The worker keeps its table and engine for the next move.
  ask();
  assert.equal(worker.posted[1].requestId, 2);
  worker.answer({ requestId: 1, bestMove: 'd4' });
  worker.answer({ bestMove: 'Nf3' });
  assert.deepEqual(results, ['e4', 'Nf3']);
  assert.equal(worker.terminated, false);
  client.stop();
});

test('a failed computation answers null and reports the error', () => {
  const { worker, client, events, results, failures, ask } = setup();
  ask();
  worker.answer({ bestMove: null, error: 'illegal engine move' });
  assert.deepEqual(results, [null]);
  assert.deepEqual(events, [['error', 'compute-request-failed']]);
  assert.equal(failures(), 0);
  client.stop();
});

test('telemetry from the worker is passed on with its level', () => {
  const { worker, client, events, results, ask } = setup();
  ask();
  for (const level of ['info', 'warn', 'error']) worker.emit('message', { data: { type: 'ai-telemetry', level, name: `n-${level}` } });
  worker.emit('message', { data: null });
  assert.deepEqual(events, [['info', 'n-info'], ['warn', 'n-warn'], ['error', 'n-error']]);
  assert.deepEqual(results, []);
  client.stop();
});

test('stopping ends the worker and drops the pending answer', () => {
  const { worker, client, results, failures, ask } = setup();
  ask();
  const message = [...worker.listeners.get('message')!][0];
  client.stop();
  assert.equal(worker.terminated, true);
  assert.equal([...worker.listeners.values()].every((set) => set.size === 0), true);
  // A message that was already queued when the worker ended.
  message({ type: 'message', data: { type: 'best-move-result', requestId: 1, fen: 'start', bestMove: 'e4' } });
  assert.deepEqual(results, []);
  assert.equal(failures(), 0);
});

for (const type of ['error', 'messageerror']) {
  test(`a worker ${type} event ends the worker and is reported once, thinking or not`, () => {
    for (const pending of [true, false]) {
      const { worker, events, results, failures, ask } = setup();
      if (pending) ask();
      worker.emit(type, { message: 'gone' });
      worker.emit(type, { message: 'gone' });
      assert.equal(failures(), 1);
      assert.equal(worker.terminated, true);
      assert.deepEqual(events, [['error', 'worker-failed']]);
      ask();
      assert.equal(failures(), 2, 'a request without a worker fails at once');
      assert.deepEqual(results, []);
    }
  });
}

test('a worker that cannot start fails, and so does a request to it', () => {
  const { events, failures, ask } = setup(() => { throw new Error('blocked'); });
  assert.equal(failures(), 1);
  assert.deepEqual(events, [['error', 'worker-failed']]);
  ask();
  assert.equal(failures(), 2);
});

test('a request that cannot be posted is a failure', () => {
  const { worker, failures, ask } = setup();
  worker.postMessage = () => { throw new Error('could not be cloned'); };
  ask();
  assert.equal(failures(), 1);
  assert.equal(worker.terminated, true);
});

test('a hung worker is ended when the time is up, but not after an answer or a stop', async () => {
  const hung = setup();
  hung.ask(5);
  const answered = setup();
  answered.ask(5);
  answered.worker.answer();
  const stopped = setup();
  stopped.ask(5);
  stopped.client.stop();
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  assert.equal(hung.failures(), 1);
  assert.equal(hung.worker.terminated, true);
  assert.deepEqual(hung.events, [['error', 'worker-failed']]);
  assert.deepEqual([answered.failures(), stopped.failures()], [0, 0]);
  assert.equal(answered.worker.terminated, false);
  answered.client.stop();
});
