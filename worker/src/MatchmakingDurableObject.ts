import { createRoomId } from '../../shared/roomId';
import {
  HEARTBEAT_REQUEST,
  HEARTBEAT_RESPONSE,
  ROOM_CLOSE_CODES,
  parseWireEnvelope,
} from '../../shared/realtimeProtocol';
import { isInboundMessageWithinLimit } from './payloadValidation';
import type { PlayerColor, ServerEnvelope } from './types';

/** What a socket remembers while its player waits. It is null once the player is matched or gone. */
interface Waiting {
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

  constructor(state: DurableObjectState) {
    this.state = state;
    this.state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE),
    );
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected websocket upgrade', { status: 426 });
    }
    const pair = new WebSocketPair();
    this.enter(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  enter(ws: WebSocket): void {
    this.state.acceptWebSocket(ws);
    const oldestFirst = this.waiting().sort((a, b) => a[1].seenAt - b[1].seenAt);
    for (const [stale] of oldestFirst.slice(0, Math.max(0, oldestFirst.length - MAX_WAITING + 1))) {
      this.release(stale, ROOM_CLOSE_CODES.joinTimeout, 'queue-full');
    }
    this.remember(ws, { seenAt: Date.now(), asked: false });
    this.askOthers(ws);
  }

  webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): void {
    if (!this.read(ws)?.asked || typeof message !== 'string' || !isInboundMessageWithinLimit(message)
      || parseWireEnvelope(message)?.type !== 'match-ready') {
      return;
    }

    const now = Date.now();
    this.remember(ws, { seenAt: now, asked: false });
    const opponent = this.waiting().find(([other, { asked, seenAt }]) =>
      other !== ws && !asked && now - seenAt <= FRESH_MS);
    if (opponent) {
      this.pair(ws, opponent[0]);
    } else {
      this.askOthers(ws);
    }
  }

  webSocketClose(ws: WebSocket): void {
    this.remember(ws, null);
  }

  webSocketError(ws: WebSocket): void {
    this.remember(ws, null);
  }

  private pair(one: WebSocket, other: WebSocket): void {
    const roomId = createRoomId();
    const colors: [PlayerColor, PlayerColor] = Math.random() < 0.5 ? ['w', 'b'] : ['b', 'w'];
    [one, other].forEach((ws, index) => {
      this.send(ws, { type: 'match-found', payload: { roomId, color: colors[index] } });
      this.release(ws, ROOM_CLOSE_CODES.leave, 'matched');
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

  /** Takes the player out of the queue. The socket stays listed until its close is confirmed. */
  private release(ws: WebSocket, code: number, reason: string): void {
    this.remember(ws, null);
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
      this.remember(ws, null);
    }
  }
}
