import { createRoomId } from '../../shared/roomId';
import {
  HEARTBEAT_REQUEST,
  HEARTBEAT_RESPONSE,
  MATCH_QUEUE_PREFIX,
  ROOM_CLOSE_CODES,
  parseWireEnvelope,
} from '../../shared/realtimeProtocol';
import { logEvent } from './eventLog';
import { isInboundMessageWithinLimit } from './payloadValidation';
import { lastPathSegment } from './requestPath';
import type { Env, PlayerColor, ServerEnvelope } from './types';
import { countUsage } from './usage';

/** What a socket remembers while its player waits. It is null once the player is matched or gone. */
interface Waiting {
  /** The queue's time control, for the log. A Durable Object does not know its own name. */
  timeControl: string;
  enteredAt: number;
  /** When the player last showed to be there. */
  seenAt: number;
  /** Has been sent a `match-check` that is not answered yet. */
  asked: boolean;
}

/** A player who came or answered this recently is matched without being asked again. */
const FRESH_MS = 10_000;
/** Players who are there get paired off, so a longer queue holds only dead sockets. */
export const MAX_WAITING = 100;

/**
 * Pairs players who want a random opponent. Each time control has its own instance.
 *
 * A phone that lost its connection can look alive for minutes. So a newcomer is
 * not simply paired with whoever is waiting: everyone waiting is asked, and the
 * first to answer gets the match. The players then join the room by themselves.
 */
export class MatchmakingDurableObject {
  private readonly state: DurableObjectState;
  private readonly env: Env;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    this.state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE),
    );
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected websocket upgrade', { status: 426 });
    }
    const pair = new WebSocketPair();
    const queueId = lastPathSegment(new URL(request.url).pathname);
    this.enter(pair[1], queueId.slice(MATCH_QUEUE_PREFIX.length));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  enter(ws: WebSocket, timeControl: string): void {
    this.state.acceptWebSocket(ws);
    const oldestFirst = this.waiting().sort((a, b) => a[1].seenAt - b[1].seenAt);
    for (const [stale] of oldestFirst.slice(0, Math.max(0, oldestFirst.length - MAX_WAITING + 1))) {
      this.leave(stale, 'queue-full');
      this.close(stale, ROOM_CLOSE_CODES.joinTimeout, 'queue-full');
    }
    logEvent({ event: 'queue-entered', timeControl, waiting: this.waiting().length });
    void countUsage(this.env, 'match/entered');
    const now = Date.now();
    this.remember(ws, { timeControl, enteredAt: now, seenAt: now, asked: false });
    this.askOthers(ws);
  }

  webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): void {
    const waiting = this.read(ws);
    if (!waiting?.asked || typeof message !== 'string' || !isInboundMessageWithinLimit(message)
      || parseWireEnvelope(message)?.type !== 'match-ready') {
      return;
    }

    const now = Date.now();
    this.remember(ws, { ...waiting, seenAt: now, asked: false });
    const opponent = this.waiting().find(([other, { asked, seenAt }]) =>
      other !== ws && !asked && now - seenAt <= FRESH_MS);
    if (opponent) {
      this.pair(ws, opponent[0]);
    } else {
      this.askOthers(ws);
    }
  }

  webSocketClose(ws: WebSocket, code?: number): void {
    this.leave(ws, code === ROOM_CLOSE_CODES.leave ? 'cancelled' : 'dropped');
  }

  webSocketError(ws: WebSocket): void {
    this.leave(ws, 'dropped');
  }

  private pair(one: WebSocket, other: WebSocket): void {
    const roomId = createRoomId();
    const colors: [PlayerColor, PlayerColor] = Math.random() < 0.5 ? ['w', 'b'] : ['b', 'w'];
    [one, other].forEach((ws, index) => {
      const waiting = this.read(ws);
      if (waiting) {
        const { timeControl, enteredAt } = waiting;
        logEvent({ event: 'queue-matched', timeControl, waitedMs: Date.now() - enteredAt });
        void countUsage(this.env, 'match/matched');
      }
      this.remember(ws, null);
      this.send(ws, { type: 'match-found', payload: { roomId, color: colors[index] } });
      this.close(ws, ROOM_CLOSE_CODES.leave, 'matched');
    });
  }

  private askOthers(ws: WebSocket): void {
    for (const [other, waiting] of this.waiting()) {
      if (other !== ws) {
        this.remember(other, { ...waiting, asked: true });
        this.send(other, { type: 'match-check' });
      }
    }
  }

  private waiting(): [WebSocket, Waiting][] {
    return this.state.getWebSockets().flatMap((ws) => {
      const waiting = this.read(ws);
      return waiting ? [[ws, waiting] as [WebSocket, Waiting]] : [];
    });
  }

  private read(ws: WebSocket): Waiting | null {
    return ws.deserializeAttachment() as Waiting | null;
  }

  private remember(ws: WebSocket, waiting: Waiting | null): void {
    ws.serializeAttachment(waiting);
  }

  /** Takes a player without a match out of the queue. Does nothing the second time. */
  private leave(ws: WebSocket, reason: 'cancelled' | 'dropped' | 'queue-full'): void {
    const waiting = this.read(ws);
    if (waiting) {
      const { timeControl, enteredAt } = waiting;
      logEvent({ event: 'queue-left', timeControl, waitedMs: Date.now() - enteredAt, reason });
      void countUsage(this.env, reason === 'cancelled' ? 'match/cancelled' : 'match/dropped');
      this.remember(ws, null);
    }
  }

  /** The socket stays listed until its close is confirmed. */
  private close(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  private send(ws: WebSocket, message: ServerEnvelope): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      this.leave(ws, 'dropped');
    }
  }
}
