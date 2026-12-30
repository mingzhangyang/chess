import type { PlayerColor, RoomUser } from './types';

export interface Session {
  id: string;
  name: string;
  role: 'player' | 'spectator';
  color: PlayerColor | null;
  joined?: boolean;
  resumeToken?: string;
  supportsResetApproval?: boolean;
  supportsAbandonment?: boolean;
}

export class SessionRegistry {
  private readonly sessions = new Map<WebSocket, Session>();

  add(ws: WebSocket, session: Session): void {
    this.sessions.set(ws, session);
  }

  get(ws: WebSocket): Session | null {
    return this.sessions.get(ws) ?? null;
  }

  remove(ws: WebSocket): Session | null {
    const existing = this.sessions.get(ws);
    if (!existing) {
      return null;
    }
    this.sessions.delete(ws);
    return existing;
  }

  hydrateFromWebSockets(webSockets: WebSocket[]): void {
    this.sessions.clear();
    for (const ws of webSockets) {
      const session = ws.deserializeAttachment() as Session | null;
      if (session) {
        this.sessions.set(ws, { ...session, joined: session.joined !== false });
      }
    }
  }

  /** People in the room. Sockets that have not joined are not in it yet. */
  joined(): [WebSocket, Session][] {
    return [...this.sessions].filter(([, session]) => session.joined);
  }

  /** Oldest first. */
  pending(): WebSocket[] {
    return [...this.sessions].filter(([, session]) => !session.joined).map(([ws]) => ws);
  }

  users(): RoomUser[] {
    return this.joined().map(([, session]) => ({
      id: session.id,
      name: session.name,
      role: session.role,
      color: session.color,
    }));
  }

  occupiedSeats(): Set<PlayerColor> {
    return new Set([...this.sessions.values()].flatMap((session) => session.color ?? []));
  }

  findSocketsByResumeToken(token: string): WebSocket[] {
    return this.joined().filter(([, session]) => session.resumeToken === token).map(([ws]) => ws);
  }

  nextSpectator(): { ws: WebSocket; session: Session } | null {
    const entry = this.joined().find(([, session]) => session.role === 'spectator');
    return entry ? { ws: entry[0], session: entry[1] } : null;
  }

  findPlayerSocketBySessionId(sessionId: string): { ws: WebSocket; session: Session } | null {
    for (const [ws, session] of this.sessions) {
      if (session.id === sessionId && session.role === 'player' && session.color) {
        return { ws, session };
      }
    }
    return null;
  }

  findOpponentPlayer(sessionId: string): { ws: WebSocket; session: Session } | null {
    for (const [ws, session] of this.sessions) {
      if (session.id !== sessionId && session.role === 'player' && session.color) {
        return { ws, session };
      }
    }
    return null;
  }

  swapPlayerColors(): boolean {
    let whitePlayer: Session | null = null;
    let blackPlayer: Session | null = null;

    for (const session of this.sessions.values()) {
      if (session.role !== 'player' || !session.color) {
        continue;
      }
      if (session.color === 'w') {
        whitePlayer = session;
      } else if (session.color === 'b') {
        blackPlayer = session;
      }
    }

    if (!whitePlayer || !blackPlayer) {
      return false;
    }

    whitePlayer.color = 'b';
    blackPlayer.color = 'w';
    for (const [ws, session] of this.sessions) {
      if (session === whitePlayer || session === blackPlayer) {
        ws.serializeAttachment(session);
      }
    }
    return true;
  }
}
