import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { RoomDurableObject } from '../../worker/src/RoomDurableObject';

interface WireEnvelope {
  type: string;
  payload?: unknown;
}

class MockSocketEndpoint {
  peer: MockSocketEndpoint | null = null;
  readonly incoming: string[] = [];
  private attachment: unknown = null;

  send(data: string): void {
    if (!this.peer) {
      return;
    }
    this.peer.incoming.push(data);
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class MockDurableObjectStorage {
  private readonly values = new Map<string, unknown>();
  alarmAt: number | null = null;

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.values.get(key) as T | undefined;
  }

  async put<T = unknown>(key: string, value: T): Promise<void> {
    this.values.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<boolean> {
    return this.values.delete(key);
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmAt = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }

  async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
  }
}

class MockDurableObjectState {
  readonly storage = new MockDurableObjectStorage();
  private readonly sockets: MockSocketEndpoint[] = [];
  private readonly blockers: Promise<unknown>[] = [];

  acceptWebSocket(webSocket: WebSocket): void {
    this.sockets.push(webSocket as unknown as MockSocketEndpoint);
  }

  getWebSockets(): WebSocket[] {
    return this.sockets as unknown as WebSocket[];
  }

  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    const pending = callback();
    this.blockers.push(pending);
    return pending;
  }

  async waitForReady(): Promise<void> {
    await Promise.all(this.blockers);
  }
}

function createSocketPair(): { client: MockSocketEndpoint; server: MockSocketEndpoint } {
  const client = new MockSocketEndpoint();
  const server = new MockSocketEndpoint();
  client.peer = server;
  server.peer = client;
  return { client, server };
}

function parseMessages(messages: string[]): WireEnvelope[] {
  return messages.map((raw) => JSON.parse(raw) as WireEnvelope);
}

function findLastMessage(messages: string[], type: string): WireEnvelope | undefined {
  const parsed = parseMessages(messages);
  for (let i = parsed.length - 1; i >= 0; i -= 1) {
    if (parsed[i].type === type) {
      return parsed[i];
    }
  }
  return undefined;
}

async function flushAsyncWork(): Promise<void> {
  // Drain the command queue and all nested mock storage promises.
  await new Promise<void>((resolve) => setImmediate(resolve));
}

let sessionCounter = 0;

async function createJoinedSession(
  room: RoomDurableObject,
  state: MockDurableObjectState,
  userName: string,
  supportsResetApproval = true,
): Promise<{ client: MockSocketEndpoint; server: MockSocketEndpoint; connectedId: string; roomFen: string }> {
  const { client, server } = createSocketPair();
  const session = {
    id: `session-${sessionCounter++}`,
    name: 'Anonymous',
    role: 'spectator' as const,
    color: null,
    joined: false,
  };

  state.acceptWebSocket(server as unknown as WebSocket);
  server.serializeAttachment(session);
  (room as any).sessions.add(server, session);
  (room as any).send(server, {
    type: 'connected',
    payload: { id: session.id },
  });

  await state.waitForReady();

  const connected = findLastMessage(client.incoming, 'connected');
  assert.ok(connected);
  assert.equal(typeof (connected.payload as { id?: unknown })?.id, 'string');
  const connectedId = (connected.payload as { id: string }).id;

  room.webSocketMessage(
    server as unknown as WebSocket,
    JSON.stringify({
      type: 'join-room',
      payload: { userName, supportsResetApproval },
    }),
  );
  await flushAsyncWork();

  const roomState = findLastMessage(client.incoming, 'room-state');
  assert.ok(roomState);
  assert.equal(typeof (roomState.payload as { fen?: unknown })?.fen, 'string');

  return {
    client,
    server,
    connectedId,
    roomFen: (roomState.payload as { fen: string }).fen,
  };
}

test('accepts legal move and emits move-accepted + chess-move broadcast payload', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);
  const session = await createJoinedSession(room, state, 'Alice');

  const nextGame = new Chess(session.roomFen);
  const move = nextGame.move('e4');
  assert.ok(move);
  const nextFen = nextGame.fen();

  const baselineCount = session.client.incoming.length;
  room.webSocketMessage(
    session.server as unknown as WebSocket,
    JSON.stringify({
      type: 'chess-move',
      payload: { requestId: 'req-1', fen: nextFen },
    }),
  );
  await flushAsyncWork();

  const newMessages = session.client.incoming.slice(baselineCount);
  const moveAccepted = findLastMessage(newMessages, 'move-accepted');
  assert.ok(moveAccepted);
  assert.deepEqual(moveAccepted.payload, {
    requestId: 'req-1',
    fen: nextFen,
  });

  const chessMove = findLastMessage(newMessages, 'chess-move');
  assert.ok(chessMove);
  assert.deepEqual(chessMove.payload, {
    fen: nextFen,
    previousFen: session.roomFen,
    actorId: session.connectedId,
  });
});

test('rejects illegal move with move-rejected and authoritative fen', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);
  const session = await createJoinedSession(room, state, 'Bob');

  const baselineCount = session.client.incoming.length;
  room.webSocketMessage(
    session.server as unknown as WebSocket,
    JSON.stringify({
      type: 'chess-move',
      payload: { requestId: 'bad-1', fen: session.roomFen },
    }),
  );
  await flushAsyncWork();

  const newMessages = session.client.incoming.slice(baselineCount);
  const rejected = findLastMessage(newMessages, 'move-rejected');
  assert.ok(rejected);
  assert.deepEqual(rejected.payload, {
    requestId: 'bad-1',
    code: 'illegal-move',
    fen: session.roomFen,
  });

  const chessMove = findLastMessage(newMessages, 'chess-move');
  assert.equal(chessMove, undefined);
});

test('spectator move is rejected with spectator-cannot-move', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);

  const white = await createJoinedSession(room, state, 'White');
  const _black = await createJoinedSession(room, state, 'Black');
  const spectator = await createJoinedSession(room, state, 'Viewer');

  const spectatorRoomState = findLastMessage(spectator.client.incoming, 'room-state');
  assert.ok(spectatorRoomState);
  assert.equal((spectatorRoomState.payload as { myColor: unknown }).myColor, null);
  assert.equal((spectatorRoomState.payload as { role: unknown }).role, 'spectator');

  const candidateMove = new Chess(white.roomFen);
  const move = candidateMove.move('e4');
  assert.ok(move);
  const attemptedFen = candidateMove.fen();

  const baselineCount = spectator.client.incoming.length;
  room.webSocketMessage(
    spectator.server as unknown as WebSocket,
    JSON.stringify({
      type: 'chess-move',
      payload: { requestId: 'spectator-1', fen: attemptedFen },
    }),
  );
  await flushAsyncWork();

  const newMessages = spectator.client.incoming.slice(baselineCount);
  const rejected = findLastMessage(newMessages, 'move-rejected');
  assert.ok(rejected);
  assert.deepEqual(rejected.payload, {
    requestId: 'spectator-1',
    code: 'spectator-cannot-move',
    fen: white.roomFen,
  });

  assert.equal(findLastMessage(newMessages, 'chess-move'), undefined);
});

test('undo request requires opponent approval before applying', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);

  const white = await createJoinedSession(room, state, 'White');
  const black = await createJoinedSession(room, state, 'Black');

  const movedGame = new Chess(white.roomFen);
  const move = movedGame.move('e4');
  assert.ok(move);
  const movedFen = movedGame.fen();

  room.webSocketMessage(
    white.server as unknown as WebSocket,
    JSON.stringify({
      type: 'chess-move',
      payload: { requestId: 'mv-undo-1', fen: movedFen },
    }),
  );
  await flushAsyncWork();

  const blackBaseline = black.client.incoming.length;
  room.webSocketMessage(
    white.server as unknown as WebSocket,
    JSON.stringify({
      type: 'request-undo',
    }),
  );
  await flushAsyncWork();

  const requestMessage = findLastMessage(black.client.incoming.slice(blackBaseline), 'action-requested');
  assert.ok(requestMessage);
  assert.equal((requestMessage.payload as { action: string }).action, 'undo');
  const requestId = (requestMessage.payload as { requestId: string }).requestId;
  assert.equal(typeof requestId, 'string');

  room.webSocketMessage(
    black.server as unknown as WebSocket,
    JSON.stringify({
      type: 'action-response',
      payload: { requestId, accept: true },
    }),
  );
  await flushAsyncWork();

  const resolved = findLastMessage(white.client.incoming, 'action-resolved');
  assert.ok(resolved);
  assert.deepEqual(resolved.payload, {
    requestId,
    action: 'undo',
    accepted: true,
  });

  const whiteRoomState = findLastMessage(white.client.incoming, 'room-state');
  assert.ok(whiteRoomState);
  assert.equal((whiteRoomState.payload as { fen: string }).fen, white.roomFen);
  assert.deepEqual((whiteRoomState.payload as { fenHistory: string[] }).fenHistory, [white.roomFen]);
});

test('swap request requires opponent approval and swaps player colors', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);

  const white = await createJoinedSession(room, state, 'White');
  const black = await createJoinedSession(room, state, 'Black');

  const blackBaseline = black.client.incoming.length;
  room.webSocketMessage(
    white.server as unknown as WebSocket,
    JSON.stringify({
      type: 'request-swap',
    }),
  );
  await flushAsyncWork();

  const requestMessage = findLastMessage(black.client.incoming.slice(blackBaseline), 'action-requested');
  assert.ok(requestMessage);
  assert.equal((requestMessage.payload as { action: string }).action, 'swap');
  const requestId = (requestMessage.payload as { requestId: string }).requestId;

  room.webSocketMessage(
    black.server as unknown as WebSocket,
    JSON.stringify({
      type: 'action-response',
      payload: { requestId, accept: true },
    }),
  );
  await flushAsyncWork();

  const whiteRoomState = findLastMessage(white.client.incoming, 'room-state');
  const blackRoomState = findLastMessage(black.client.incoming, 'room-state');
  assert.ok(whiteRoomState);
  assert.ok(blackRoomState);
  assert.equal((whiteRoomState.payload as { myColor: string | null }).myColor, 'b');
  assert.equal((blackRoomState.payload as { myColor: string | null }).myColor, 'w');

  const resolved = findLastMessage(white.client.incoming, 'action-resolved');
  assert.ok(resolved);
  assert.deepEqual(resolved.payload, {
    requestId,
    action: 'swap',
    accepted: true,
  });
});

test('expires pending room actions and allows a new request', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);

  const white = await createJoinedSession(room, state, 'White');
  const black = await createJoinedSession(room, state, 'Black');

  room.webSocketMessage(white.server as unknown as WebSocket, JSON.stringify({ type: 'request-swap' }));
  await flushAsyncWork();

  const firstRequest = findLastMessage(black.client.incoming, 'action-requested');
  assert.ok(firstRequest);
  assert.notEqual(state.storage.alarmAt, null);

  await room.alarm();
  const firstResolved = findLastMessage(white.client.incoming, 'action-resolved');
  assert.ok(firstResolved);
  assert.deepEqual(firstResolved.payload, {
    requestId: (firstRequest.payload as { requestId: string }).requestId,
    action: 'swap',
    accepted: false,
  });

  room.webSocketMessage(white.server as unknown as WebSocket, JSON.stringify({ type: 'request-swap' }));
  await flushAsyncWork();
  const requests = parseMessages(black.client.incoming).filter((message) => message.type === 'action-requested');
  assert.equal(requests.length, 2);
});

test('persists pending room actions across durable object rehydration', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);

  const white = await createJoinedSession(room, state, 'White');
  const black = await createJoinedSession(room, state, 'Black');

  room.webSocketMessage(white.server as unknown as WebSocket, JSON.stringify({ type: 'request-swap' }));
  await flushAsyncWork();
  const requestMessage = findLastMessage(black.client.incoming, 'action-requested');
  assert.ok(requestMessage);

  const rehydratedRoom = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);
  await state.waitForReady();
  await rehydratedRoom.alarm();

  const resolved = findLastMessage(white.client.incoming, 'action-resolved');
  assert.ok(resolved);
  assert.deepEqual(resolved.payload, {
    requestId: (requestMessage.payload as { requestId: string }).requestId,
    action: 'swap',
    accepted: false,
  });
});

test('spectator cannot request undo action', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);

  await createJoinedSession(room, state, 'White');
  await createJoinedSession(room, state, 'Black');
  const spectator = await createJoinedSession(room, state, 'Viewer');

  const baselineCount = spectator.client.incoming.length;
  room.webSocketMessage(
    spectator.server as unknown as WebSocket,
    JSON.stringify({
      type: 'request-undo',
    }),
  );
  await flushAsyncWork();

  const newMessages = spectator.client.incoming.slice(baselineCount);
  const errorMessage = findLastMessage(newMessages, 'error');
  assert.ok(errorMessage);
  assert.deepEqual(errorMessage.payload, {
    code: 'spectator-cannot-request-action',
  });
});

test('reset sends authoritative single-position FEN history', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);
  const white = await createJoinedSession(room, state, 'White');
  const game = new Chess(white.roomFen);
  game.move('e4');
  room.webSocketMessage(white.server as unknown as WebSocket, JSON.stringify({
    type: 'chess-move', payload: { requestId: 'before-reset', fen: game.fen() },
  }));
  await flushAsyncWork();
  const offset = white.client.incoming.length;
  room.webSocketMessage(white.server as unknown as WebSocket, JSON.stringify({ type: 'reset-game' }));
  await flushAsyncWork();
  const messages = white.client.incoming.slice(offset);
  assert.ok(findLastMessage(messages, 'reset-game'));
  const stateMessage = findLastMessage(messages, 'room-state');
  assert.ok(stateMessage);
  const payload = stateMessage.payload as { fen: string; fenHistory: string[] };
  assert.equal(payload.fen, white.roomFen);
  assert.deepEqual(payload.fenHistory, [white.roomFen]);
});

test('rejects further moves after a threefold repetition draw', async () => {
  const state = new MockDurableObjectState();
  const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);

  const white = await createJoinedSession(room, state, 'White');
  const black = await createJoinedSession(room, state, 'Black');

  const game = new Chess(white.roomFen);
  const shuffle = ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'];
  for (const [index, san] of shuffle.entries()) {
    game.move(san);
    const mover = index % 2 === 0 ? white : black;
    const baseline = mover.client.incoming.length;
    room.webSocketMessage(
      mover.server as unknown as WebSocket,
      JSON.stringify({ type: 'chess-move', payload: { requestId: `rep-${index}`, fen: game.fen() } }),
    );
    await flushAsyncWork();
    assert.ok(findLastMessage(mover.client.incoming.slice(baseline), 'move-accepted'), `${san} accepted`);
  }

  const drawnFen = game.fen();
  game.move('e4');
  const whiteBaseline = white.client.incoming.length;
  const blackBaseline = black.client.incoming.length;
  room.webSocketMessage(
    white.server as unknown as WebSocket,
    JSON.stringify({ type: 'chess-move', payload: { requestId: 'after-draw', fen: game.fen() } }),
  );
  await flushAsyncWork();

  const rejected = findLastMessage(white.client.incoming.slice(whiteBaseline), 'move-rejected');
  assert.ok(rejected);
  assert.deepEqual(rejected.payload, { requestId: 'after-draw', code: 'game-over', fen: drawnFen });
  assert.equal(findLastMessage(black.client.incoming.slice(blackBaseline), 'chess-move'), undefined);

  room.webSocketMessage(white.server as unknown as WebSocket, JSON.stringify({ type: 'request-reset' }));
  await flushAsyncWork();
  assert.ok(findLastMessage(black.client.incoming, 'reset-game'));
  assert.equal(findLastMessage(black.client.incoming, 'action-requested'), undefined);
});

async function setupMatch(supportsResetApproval = true) {
  const state = new MockDurableObjectState();
  const restore = async () => {
    const room = new RoomDurableObject(state as unknown as DurableObjectState, {} as any);
    await state.waitForReady();
    return room;
  };
  let room = await restore();
  const white = await createJoinedSession(room, state, 'White');
  const black = await createJoinedSession(room, state, 'Black', supportsResetApproval);
  const send = async (player: typeof white, type: string, payload?: unknown) => {
    room.webSocketMessage(player.server as unknown as WebSocket, JSON.stringify({ type, payload }));
    await flushAsyncWork();
  };
  const request = () => findLastMessage(black.client.incoming, 'action-requested')?.payload as {
    requestId: string; action: string;
  };
  return { white, black, state, room, send, request, restore: async () => { room = await restore(); } };
}

test('swap survives hibernation and the new white can move', async () => {
  const { white, black, send, request, restore } = await setupMatch();
  await send(white, 'request-swap');
  await send(black, 'action-response', { requestId: request().requestId, accept: true });
  await restore();
  const game = new Chess();
  game.move('e4');
  await send(black, 'chess-move', { requestId: 'first', fen: game.fen() });
  assert.ok(findLastMessage(black.client.incoming, 'move-accepted'));
  assert.equal((white.server.deserializeAttachment() as { color: string }).color, 'b');
});

test('a later move invalidates pending undo even across hibernation', async () => {
  const { white, black, send, request, restore, state } = await setupMatch();
  const game = new Chess();
  game.move('e4');
  await send(white, 'chess-move', { requestId: 'first', fen: game.fen() });
  await send(white, 'request-undo');
  const { requestId } = request();
  await restore();
  game.move('e5');
  await send(black, 'chess-move', { requestId: 'second', fen: game.fen() });
  await send(black, 'action-response', { requestId, accept: true });
  assert.deepEqual(findLastMessage(white.client.incoming, 'action-resolved')?.payload,
    { requestId, action: 'undo', accepted: false });
  const stored = await state.storage.get<{ fen: string; revision: number }>('room-state');
  assert.equal(stored?.fen, game.fen());
  assert.equal(stored.revision, 2);
  assert.equal(state.storage.alarmAt, null);
});

test('pending connections do not outrank joined spectators', async () => {
  const { room, state, white } = await setupMatch();
  const { server } = createSocketPair();
  const pending = { id: 'pending', name: 'Anonymous', joined: false, role: 'spectator', color: null };
  (room as any).sessions.add(server, pending);
  const spectator = await createJoinedSession(room, state, 'C');
  room.webSocketClose(white.server as unknown as WebSocket);
  assert.equal(pending.color, null);
  assert.ok(findLastMessage(spectator.client.incoming, 'seat-updated'));
});

test('both reset events require approval in active matches and exclude spectators', async () => {
  const { room, state, white, black, send, request, restore } = await setupMatch();
  const spectator = await createJoinedSession(room, state, 'C');
  const game = new Chess();
  game.move('e4');
  await send(white, 'chess-move', { requestId: 'first', fen: game.fen() });
  await send(white, 'reset-game');
  assert.equal(findLastMessage(white.client.incoming, 'reset-game'), undefined);
  assert.equal(request().action, 'reset');
  assert.equal(findLastMessage(spectator.client.incoming, 'action-requested'), undefined);
  await send(black, 'action-response', { requestId: request().requestId, accept: false });
  assert.equal(findLastMessage(white.client.incoming, 'reset-game'), undefined);
  await send(white, 'request-reset');
  const { requestId } = request();
  await restore();
  await send(white, 'action-response', { requestId, accept: true });
  assert.equal(findLastMessage(white.client.incoming, 'reset-game'), undefined);
  await send(black, 'action-response', { requestId, accept: true });
  assert.ok(findLastMessage(white.client.incoming, 'reset-game'));
  assert.deepEqual(await state.storage.get('room-state'), {
    fen: white.roomFen, fenHistory: [white.roomFen], revision: 2,
  });
});

test('a legacy opponent cannot mistake a reset request for a color swap', async () => {
  const { white, black, send } = await setupMatch(false);
  await send(white, 'request-reset');
  assert.equal(findLastMessage(black.client.incoming, 'action-requested'), undefined);
  assert.equal(findLastMessage(black.client.incoming, 'reset-game'), undefined);
  assert.deepEqual(findLastMessage(white.client.incoming, 'error')?.payload, { code: 'reset-update-required' });
});

test('restored approvals cannot change a different revision', async () => {
  const { white, black, send, request, state, restore } = await setupMatch();
  await send(white, 'request-reset');
  const game = new Chess();
  game.move('e4');
  await state.storage.put('room-state', { fen: game.fen(), revision: 1 });
  await restore();
  await send(black, 'action-response', { requestId: request().requestId, accept: true });
  assert.equal(findLastMessage(white.client.incoming, 'reset-game'), undefined);
  assert.equal(state.storage.alarmAt, null);
  assert.equal(await state.storage.get('pending-room-action'), undefined);
});
