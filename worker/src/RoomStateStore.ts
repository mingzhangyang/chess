import {
  canResetGame,
  canonicalFen,
  hasOnlyKing,
  isGameFinished,
  newGameFen,
  sideToMove,
  validateMove,
} from './chessRules';
import { createClock, flagFallsAt, parseClock, pressClock, snapshotClock, stopClock, type GameClock } from './gameClock';
import type { GameEnd, MoveRejectCode, MoveRequestPayload, PlayerColor, StoredRoomState } from './types';
import { MAX_FEN_HISTORY, isObjectRecord, type ClockSnapshot, type TimeControl } from '../../shared/realtimeProtocol';

const ROOM_STORAGE_KEY = 'room-state';

interface SessionRoleContext {
  role: 'player' | 'spectator';
  color: PlayerColor | null;
}

type MoveApplyResult =
  | { ok: true; fen: string }
  | { ok: false; code: MoveRejectCode };

export class RoomStateStore {
  private readonly state: DurableObjectState;
  private revision = 0;
  private fen = newGameFen();
  private fenHistory: string[] = [this.fen];
  private clock: GameClock | null = null;
  /** Set when the game ended for a reason the position does not show. */
  private result: GameEnd | null = null;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  getRevision(): number {
    return this.revision;
  }

  getFen(): string {
    return this.fen;
  }

  getFenHistory(): string[] {
    return [...this.fenHistory];
  }

  getResult(): GameEnd | undefined {
    return this.result ?? undefined;
  }

  getClock(now: number): ClockSnapshot | undefined {
    return this.clock ? snapshotClock(this.clock, sideToMove(this.fen), now) : undefined;
  }

  isFinished(): boolean {
    return this.result !== null || isGameFinished(this.fen, this.fenHistory);
  }

  getTimeControl(): TimeControl | null {
    return this.clock;
  }

  getMoveCount(): number {
    return this.fenHistory.length - 1;
  }

  /** Both sides have moved and the game is not over. Until then nobody can lose by being away. */
  isUnderWay(): boolean {
    return this.getMoveCount() > 1 && !this.isFinished();
  }

  /** A move has been played and the game is not over. */
  isRunning(): boolean {
    return this.fenHistory.length > 1 && !this.isFinished();
  }

  flagFallsAt(): number | null {
    return flagFallsAt(this.clock, sideToMove(this.fen));
  }

  /** The time control is settled before a room is used for the first time. */
  async setTimeControl(timeControl: TimeControl): Promise<void> {
    if (this.revision > 0 || this.clock) {
      return;
    }
    this.clock = createClock(timeControl);
    await this.persist();
  }

  async finish(result: GameEnd, now: number): Promise<void> {
    this.result = result;
    this.clock = this.clock && stopClock(this.clock, sideToMove(this.fen), now);
    await this.persist();
  }

  /** Ends the game if the side to move has run out of time. */
  async settleTimeout(now: number): Promise<boolean> {
    const deadline = this.flagFallsAt();
    if (deadline === null || deadline > now) {
      return false;
    }
    const opponent = sideToMove(this.fen) === 'w' ? 'b' : 'w';
    await this.finish({ winner: hasOnlyKing(this.fen, opponent) ? null : opponent, reason: 'timeout' }, now);
    return true;
  }

  /** Forgets the game in memory after its storage was deleted. */
  clear(): void {
    this.revision = 0;
    this.fen = newGameFen();
    this.fenHistory = [this.fen];
    this.clock = null;
    this.result = null;
  }

  async hydrate(): Promise<void> {
    const persisted = await this.state.storage.get<StoredRoomState>(ROOM_STORAGE_KEY);
    if (!persisted?.fen) {
      return;
    }

    const revision = persisted.revision ?? 0;
    this.revision = Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
    this.clock = parseClock(persisted.clock);
    this.result = persisted.result ?? null;
    const persistedHistory = Array.isArray(persisted.fenHistory) ? persisted.fenHistory : [];
    const normalizedHistory: string[] = [];
    for (const entry of persistedHistory) {
      if (typeof entry !== 'string') {
        continue;
      }
      const normalized = canonicalFen(entry);
      if (normalized) {
        normalizedHistory.push(normalized);
      }
    }

    if (normalizedHistory.length > 0) {
      this.fenHistory = normalizedHistory;
      this.fen = normalizedHistory[normalizedHistory.length - 1];
      return;
    }

    const parsedFen = canonicalFen(persisted.fen);
    if (parsedFen) {
      this.fen = parsedFen;
      this.fenHistory = [parsedFen];
    }
  }

  parseMoveRequestPayload(payload: unknown): MoveRequestPayload | null {
    if (!isObjectRecord(payload)) {
      return null;
    }

    const rawRequestId = payload.requestId;
    const rawFen = payload.fen;
    if (typeof rawRequestId !== 'string' || typeof rawFen !== 'string') {
      return null;
    }

    const requestId = rawRequestId.trim();
    if (!requestId || requestId.length > 64) {
      return null;
    }

    return { requestId, fen: rawFen };
  }

  async applyMove(
    request: MoveRequestPayload,
    session: SessionRoleContext,
    now: number,
  ): Promise<MoveApplyResult> {
    if (this.result && session.role === 'player') {
      return { ok: false, code: 'game-over' };
    }
    const result = validateMove({
      currentFen: this.fen,
      nextFen: request.fen,
      role: session.role,
      color: session.color,
      fenHistory: this.fenHistory,
    });
    if ('code' in result) {
      return { ok: false, code: result.code };
    }

    this.clock = this.clock && pressClock(this.clock, sideToMove(this.fen), now);
    this.fen = result.nextFen;
    this.fenHistory.push(this.fen);
    if (this.fenHistory.length > MAX_FEN_HISTORY) {
      this.fenHistory = this.fenHistory.slice(-MAX_FEN_HISTORY);
    }
    this.startTurn(now);
    await this.persist();
    return { ok: true, fen: this.fen };
  }

  async reset(role: 'player' | 'spectator'): Promise<{ ok: true; fen: string } | { ok: false; code: 'spectator-cannot-reset' }> {
    const result = canResetGame(role);
    if ('code' in result) {
      return result;
    }

    this.fen = newGameFen();
    this.fenHistory = [this.fen];
    this.clock = this.clock && createClock(this.clock);
    this.result = null;
    await this.persist();
    return { ok: true, fen: this.fen };
  }

  canUndo(moves = 1): boolean {
    return this.fenHistory.length > moves && this.result === null;
  }

  /** Takes back the last `moves` moves, counting those of both sides. */
  async undo(now: number, moves = 1): Promise<{ ok: true; fen: string } | { ok: false; code: 'cannot-undo' }> {
    if (!this.canUndo(moves)) {
      return { ok: false, code: 'cannot-undo' };
    }
    this.clock = this.clock && stopClock(this.clock, sideToMove(this.fen), now);
    this.fenHistory = this.fenHistory.slice(0, -moves);
    this.fen = this.fenHistory[this.fenHistory.length - 1];
    this.startTurn(now);
    await this.persist();
    return { ok: true, fen: this.fen };
  }

  /** Time runs only after both sides have moved, so nobody loses before the opponent arrives. */
  private startTurn(now: number): void {
    if (this.clock) {
      const running = this.isUnderWay();
      this.clock = { ...this.clock, turnStartedAt: running ? now : null };
    }
  }

  private async persist(): Promise<void> {
    this.revision += 1;
    await this.state.storage.put(
      ROOM_STORAGE_KEY,
      {
        fen: this.fen,
        fenHistory: this.fenHistory,
        revision: this.revision,
        ...(this.clock && { clock: this.clock }),
        ...(this.result && { result: this.result }),
      } satisfies StoredRoomState,
    );
  }
}
