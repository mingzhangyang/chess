import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWebSocketUrlCandidates, createRoomSocket } from '../../src/utils/roomSocketClient';

type Listener = (event?: any) => void;

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  sentMessages: string[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
    mockSockets.push(this);
  }

  addEventListener(type: string, handler: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(handler);
    this.listeners.set(type, set);
  }

  send(data: string): void {
    this.sentMessages.push(data);
  }

  closedWith: { code?: number; reason?: string } | null = null;

  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
    this.readyState = MockWebSocket.CLOSED;
    this.emit('close', { code: code ?? 1005 });
  }

  /** A text frame that is not JSON, such as a heartbeat answer. */
  rawMessage(data: string): void {
    this.emit('message', { data });
  }

  open(): void {
    this.readyState = MockWebSocket.OPEN;
    this.emit('open');
  }

  error(): void {
    this.emit('error');
  }

  message(payload: unknown): void {
    this.emit('message', { data: JSON.stringify(payload) });
  }

  private emit(type: string, event?: any): void {
    const handlers = this.listeners.get(type);
    if (!handlers) {
      return;
    }
    for (const handler of handlers) {
      handler(event);
    }
  }
}

const mockSockets: MockWebSocket[] = [];

interface ScheduledTimer {
  id: number;
  delayMs: number;
  callback: () => void;
}

function installBrowserMocks() {
  const originalWindow = (globalThis as any).window;
  const originalWebSocket = (globalThis as any).WebSocket;
  const originalDocument = (globalThis as any).document;

  mockSockets.length = 0;
  const scheduledTimers: ScheduledTimer[] = [];
  let timerCounter = 0;

  const browserEvents = new EventTarget();
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  (globalThis as any).document = page;
  (globalThis as any).window = {
    location: { protocol: 'http:', host: 'example.test' },
    addEventListener: browserEvents.addEventListener.bind(browserEvents),
    removeEventListener: browserEvents.removeEventListener.bind(browserEvents),
    setTimeout: (callback: () => void, delay?: number) => {
      timerCounter += 1;
      scheduledTimers.push({
        id: timerCounter,
        delayMs: typeof delay === 'number' ? delay : 0,
        callback,
      });
      return timerCounter;
    },
    clearTimeout: (id: number) => {
      const index = scheduledTimers.findIndex((timer) => timer.id === id);
      if (index >= 0) {
        scheduledTimers.splice(index, 1);
      }
    },
  };

  (globalThis as any).WebSocket = MockWebSocket;

  const restore = () => {
    (globalThis as any).window = originalWindow;
    (globalThis as any).WebSocket = originalWebSocket;
    (globalThis as any).document = originalDocument;
    mockSockets.length = 0;
  };

  const goOnline = () => { browserEvents.dispatchEvent(new Event('online')); };
  const showPage = () => { page.dispatchEvent(new Event('visibilitychange')); };
  const runNextTimer = () => {
    const timer = scheduledTimers.shift();
    assert.ok(timer, 'expected a scheduled timer');
    timer.callback();
    return timer.delayMs;
  };
  return { scheduledTimers, runNextTimer, goOnline, showPage, restore };
}

function parseWireMessage(raw: string): { type: string; payload?: unknown } {
  return JSON.parse(raw) as { type: string; payload?: unknown };
}

test('queues outbound messages before socket open and flushes after connect', () => {
  const { restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-A');
    assert.equal(mockSockets.length, 1);

    client.emit('chat-message', 'hello');
    assert.equal(mockSockets[0].sentMessages.length, 0);

    mockSockets[0].open();
    assert.equal(mockSockets[0].sentMessages.length, 1);
    assert.deepEqual(parseWireMessage(mockSockets[0].sentMessages[0]), {
      type: 'chat-message',
      payload: 'hello',
    });
  } finally {
    restore();
  }
});

test('sends the join handshake before messages queued during connection setup', () => {
  const { restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-HANDSHAKE');
    client.emit('chat-message', 'queued until joined');
    client.on('connect', () => {
      client.emit('join-room', { userName: 'Alice' });
    });

    mockSockets[0].open();

    assert.deepEqual(mockSockets[0].sentMessages.map((raw) => parseWireMessage(raw).type), [
      'join-room',
      'chat-message',
    ]);
  } finally {
    restore();
  }
});

test('reconnects after disconnect and flushes queued payload on recovered connection', () => {
  const { scheduledTimers, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-B');
    const reconnectingEvents: Array<{ attempt: number; delayMs: number }> = [];
    const connectEvents: Array<{ recovered: boolean }> = [];

    client.on('reconnecting', (payload) => reconnectingEvents.push(payload));
    client.on('connect', (payload) => connectEvents.push(payload));

    assert.equal(mockSockets.length, 1);
    mockSockets[0].open();
    assert.equal(connectEvents.length, 1);
    assert.equal(connectEvents[0].recovered, false);

    mockSockets[0].close();
    assert.equal(client.connectionState, 'reconnecting');
    assert.equal(reconnectingEvents.length, 1);
    assert.ok(reconnectingEvents[0].delayMs >= 500);
    assert.equal(scheduledTimers.length, 1);

    client.emit('chat-message', 'after-close');

    const reconnectTimer = scheduledTimers.shift();
    assert.ok(reconnectTimer);
    reconnectTimer!.callback();

    assert.equal(mockSockets.length, 2);
    mockSockets[1].open();
    assert.equal(connectEvents.length, 2);
    assert.equal(connectEvents[1].recovered, true);

    assert.equal(mockSockets[1].sentMessages.length, 1);
    assert.deepEqual(parseWireMessage(mockSockets[1].sentMessages[0]), {
      type: 'chat-message',
      payload: 'after-close',
    });
  } finally {
    restore();
  }
});

test('ignores late messages from a superseded websocket', () => {
  const { scheduledTimers, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-LATE-MESSAGE');
    let receivedMessages = 0;
    client.on('chat-message', () => {
      receivedMessages += 1;
    });

    mockSockets[0].open();
    mockSockets[0].close();
    const reconnectTimer = scheduledTimers.shift();
    assert.ok(reconnectTimer);
    reconnectTimer!.callback();
    mockSockets[1].open();

    mockSockets[0].message({
      type: 'chat-message',
      payload: { id: 'late', senderId: 'old', senderName: 'Old', text: 'stale', timestamp: 1 },
    });
    assert.equal(receivedMessages, 0);

    mockSockets[1].message({
      type: 'chat-message',
      payload: { id: 'current', senderId: 'new', senderName: 'New', text: 'fresh', timestamp: 2 },
    });
    assert.equal(receivedMessages, 1);
  } finally {
    restore();
  }
});

test('updates client id from connected event payload', () => {
  const { restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-C');
    assert.equal(mockSockets.length, 1);
    assert.equal(client.id, null);

    mockSockets[0].open();
    mockSockets[0].message({
      type: 'connected',
      payload: { id: 'client-42' },
    });

    assert.equal(client.id, 'client-42');
  } finally {
    restore();
  }
});

test('buildWebSocketUrlCandidates returns default primary and fallback websocket paths', () => {
  const urls = buildWebSocketUrlCandidates({
    roomId: 'ROOM-D',
    location: { protocol: 'https:', host: 'example.test' },
  });

  assert.deepEqual(urls, [
    'wss://example.test/ws/ROOM-D',
    'wss://example.test/api/ws/ROOM-D',
  ]);
});

test('switches to fallback websocket path before first successful connect', () => {
  const { restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-E', {
      websocketPaths: ['/ws', '/api/ws'],
      maxReconnectAttempts: 2,
    });

    assert.equal(mockSockets.length, 1);
    assert.equal(mockSockets[0].url, 'ws://example.test/ws/ROOM-E');

    const fallbackEvents: Array<{ url: string; index: number; total: number }> = [];
    client.on('transport-fallback', (payload) => fallbackEvents.push(payload));

    mockSockets[0].close();
    assert.equal(mockSockets.length, 2);
    assert.equal(mockSockets[1].url, 'ws://example.test/api/ws/ROOM-E');
    assert.equal(fallbackEvents.length, 1);
    assert.equal(fallbackEvents[0].index, 2);
  } finally {
    restore();
  }
});

test('emits unavailable after exhausting reconnect attempts', () => {
  const { scheduledTimers, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-F', {
      websocketPaths: ['/ws'],
      maxReconnectAttempts: 2,
    });

    const unavailableEvents: Array<{ reason: string; attempts: number }> = [];
    client.on('unavailable', (payload) => unavailableEvents.push(payload));

    assert.equal(mockSockets.length, 1);
    mockSockets[0].close();
    assert.equal(scheduledTimers.length, 1);
    scheduledTimers.shift()!.callback();

    assert.equal(mockSockets.length, 2);
    mockSockets[1].close();
    assert.equal(scheduledTimers.length, 1);
    scheduledTimers.shift()!.callback();

    assert.equal(mockSockets.length, 3);
    mockSockets[2].close();

    assert.equal(unavailableEvents.length, 1);
    assert.equal(unavailableEvents[0].reason, 'reconnect-exhausted');
    assert.equal(unavailableEvents[0].attempts, 2);
    assert.equal(client.connectionState, 'disconnected');
  } finally {
    restore();
  }
});

test('a silent connection is detected and replaced', () => {
  const { runNextTimer, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-SILENT');
    mockSockets[0].open();

    runNextTimer();
    assert.deepEqual(mockSockets[0].sentMessages, ['ping']);
    mockSockets[0].rawMessage('pong');
    runNextTimer();
    assert.equal(client.connectionState, 'connected');

    runNextTimer();
    assert.deepEqual(mockSockets[0].sentMessages, ['ping', 'ping']);
    runNextTimer();
    assert.equal(client.connectionState, 'reconnecting');
    runNextTimer();
    assert.equal(mockSockets.length, 2);
  } finally {
    restore();
  }
});

test('coming back online retries at once, even after giving up', () => {
  const { scheduledTimers, runNextTimer, goOnline, showPage, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-WAKE', { websocketPaths: ['/ws'], maxReconnectAttempts: 1 });
    mockSockets[0].open();
    mockSockets[0].close();
    goOnline();
    assert.equal(mockSockets.length, 2);
    assert.equal(scheduledTimers.length, 0, 'the scheduled retry is no longer needed');

    mockSockets[1].close();
    runNextTimer();
    mockSockets[2].close();
    assert.equal(client.connectionState, 'disconnected');
    showPage();
    assert.equal(mockSockets.length, 4);

    client.disconnect();
    goOnline();
    assert.equal(mockSockets.length, 4);
  } finally {
    restore();
  }
});

test('returning to the page checks an open connection right away', () => {
  const { showPage, runNextTimer, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-RESUME');
    mockSockets[0].open();
    showPage();
    assert.deepEqual(mockSockets[0].sentMessages, ['ping']);
    runNextTimer();
    assert.equal(client.connectionState, 'reconnecting');
  } finally {
    restore();
  }
});

for (const [code, reason] of [[4001, 'replaced'], [4003, 'room-full']] as const) {
  test(`a room closing the socket as ${reason} is final`, () => {
    const { scheduledTimers, goOnline, restore } = installBrowserMocks();
    try {
      const client = createRoomSocket('ROOM-FINAL');
      const reasons: string[] = [];
      client.on('closed-by-room', (payload) => reasons.push(payload.reason));
      mockSockets[0].open();
      mockSockets[0].close(code);

      assert.deepEqual(reasons, [reason]);
      assert.equal(client.connectionState, 'disconnected');
      goOnline();
      assert.equal(mockSockets.length, 1);
      assert.equal(scheduledTimers.length, 0);
    } finally {
      restore();
    }
  });
}

test('leaving tells the room to release the seat', () => {
  const { restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-LEAVE');
    mockSockets[0].open();
    client.disconnect();
    assert.deepEqual(mockSockets[0].closedWith, { code: 1000, reason: 'leave' });
  } finally {
    restore();
  }
});

test('a move that is not answered soon brings a new connection', () => {
  const { runNextTimer, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-M');
    mockSockets[0].open();
    client.emit('chess-move', { requestId: '1', fen: 'x' });
    assert.equal(mockSockets[0].sentMessages.at(-1), 'ping');

    assert.equal(runNextTimer(), 5_000);
    assert.equal(client.connectionState, 'reconnecting');
    runNextTimer();
    assert.equal(mockSockets.length, 2);
  } finally {
    restore();
  }
});

test('a move that is answered leaves the connection alone', () => {
  const { runNextTimer, restore } = installBrowserMocks();
  try {
    const client = createRoomSocket('ROOM-M');
    mockSockets[0].open();
    client.emit('chess-move', { requestId: '1', fen: 'x' });
    mockSockets[0].rawMessage('pong');

    assert.equal(runNextTimer(), 5_000);
    assert.equal(client.connectionState, 'connected');
    assert.equal(mockSockets.length, 1);
    // Back to the usual pace.
    assert.equal(runNextTimer(), 20_000);
  } finally {
    restore();
  }
});
