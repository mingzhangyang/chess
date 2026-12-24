import assert from 'node:assert/strict';
import { RoomDurableObject } from '../../worker/src/RoomDurableObject';

export interface WireEnvelope {
  type: string;
  payload?: unknown;
}

export class MockSocketEndpoint {
  peer: MockSocketEndpoint | null = null;
  readonly incoming: string[] = [];
  private attachment: unknown = null;

  send(data: string): void {
    if (!this.peer) {
      return;
    }
    this.peer.incoming.push(data);
  }

  /** The server closing its end. Browsers report the close back to the room later. */
  closed: { code?: number; reason?: string } | null = null;

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

export class MockDurableObjectStorage {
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

  async deleteAll(): Promise<void> {
    this.values.clear();
  }

  get size(): number {
    return this.values.size;
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmAt = scheduledTime instanceof Date ? scheduledTime.getTime() : scheduledTime;
  }

  async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
  }
}

export class MockDurableObjectState {
  readonly storage = new MockDurableObjectStorage();
  autoResponse: { request: string; response: string } | null = null;
  private sockets: MockSocketEndpoint[] = [];
  private readonly blockers: Promise<unknown>[] = [];

  acceptWebSocket(webSocket: WebSocket): void {
    this.sockets.push(webSocket as unknown as MockSocketEndpoint);
  }

  setWebSocketAutoResponse(pair: { request: string; response: string }): void {
    this.autoResponse = pair;
  }

  /** A deploy or crash drops every socket without telling the room. */
  loseSockets(): void {
    this.sockets = [];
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

export function createSocketPair(): { client: MockSocketEndpoint; server: MockSocketEndpoint } {
  const client = new MockSocketEndpoint();
  const server = new MockSocketEndpoint();
  client.peer = server;
  server.peer = client;
  return { client, server };
}

export function parseMessages(messages: string[]): WireEnvelope[] {
  return messages.map((raw) => JSON.parse(raw) as WireEnvelope);
}

export function findLastMessage(messages: string[], type: string): WireEnvelope | undefined {
  const parsed = parseMessages(messages);
  for (let i = parsed.length - 1; i >= 0; i -= 1) {
    if (parsed[i].type === type) {
      return parsed[i];
    }
  }
  return undefined;
}

export async function flushAsyncWork(): Promise<void> {
  // Drain the command queue and all nested mock storage promises.
  await new Promise<void>((resolve) => setImmediate(resolve));
}

(globalThis as { WebSocketRequestResponsePair?: unknown }).WebSocketRequestResponsePair ??= class {
  constructor(readonly request: string, readonly response: string) {}
};

export interface TestSession {
  client: MockSocketEndpoint;
  server: MockSocketEndpoint;
  connectedId: string;
  roomFen: string;
}

export async function createRoom(state = new MockDurableObjectState(), env: Record<string, unknown> = {}) {
  const room = new RoomDurableObject(state as unknown as DurableObjectState, env as never);
  await state.waitForReady();
  return { room, state };
}

/** Opens a socket the way fetch() does, without joining. */
export function openSocket(room: RoomDurableObject) {
  const { client, server } = createSocketPair();
  room.openSession(server as unknown as WebSocket);
  const connected = findLastMessage(client.incoming, 'connected');
  assert.ok(connected);
  return { client, server, connectedId: (connected.payload as { id: string }).id };
}

export async function sendTo(
  room: RoomDurableObject,
  session: { server: MockSocketEndpoint },
  type: string,
  payload?: unknown,
): Promise<void> {
  room.webSocketMessage(session.server as unknown as WebSocket, JSON.stringify({ type, payload }));
  await flushAsyncWork();
}

export async function joinRoom(
  room: RoomDurableObject,
  userName: string,
  options: Record<string, unknown> = {},
): Promise<TestSession> {
  const socket = openSocket(room);
  await sendTo(room, socket, 'join-room', { userName, supportsResetApproval: true, ...options });
  const roomState = findLastMessage(socket.client.incoming, 'room-state');
  return { ...socket, roomFen: (roomState?.payload as { fen: string } | undefined)?.fen ?? '' };
}

export async function closeSocket(
  room: RoomDurableObject,
  session: { server: MockSocketEndpoint },
  code = 1006,
): Promise<void> {
  room.webSocketClose(session.server as unknown as WebSocket, code);
  await flushAsyncWork();
}

/** "player/w", "spectator/null", or undefined when never told. */
export function seatOf(session: { client: MockSocketEndpoint }): string | undefined {
  const payload = findLastMessage(session.client.incoming, 'room-state')?.payload as
    { role: string; myColor: string | null } | undefined;
  return payload && `${payload.role}/${payload.myColor}`;
}
