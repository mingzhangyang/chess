import type {
  ClientEnvelope as SharedClientEnvelope,
  GameEnd as SharedGameEnd,
  ClientEventType as SharedClientEventType,
  RoomActionType as SharedRoomActionType,
  MoveRejectCode as SharedMoveRejectCode,
  MoveRequestPayload as SharedMoveRequestPayload,
  PlayerColor as SharedPlayerColor,
  RoomUser as SharedRoomUser,
  ServerEnvelope as SharedServerEnvelope,
  WorkerErrorCode as SharedWorkerErrorCode,
} from '../../shared/realtimeProtocol';

export type PlayerColor = SharedPlayerColor;
export type RoomUser = SharedRoomUser;
export type ClientEventType = SharedClientEventType;
export type RoomActionType = SharedRoomActionType;
export type MoveRequestPayload = SharedMoveRequestPayload;
export type MoveRejectCode = SharedMoveRejectCode;
export type WorkerErrorCode = SharedWorkerErrorCode;

export type GameEnd = SharedGameEnd;

export interface StoredRoomState {
  clock?: unknown;
  result?: GameEnd;
  fen: string;
  revision?: number;
  fenHistory?: string[];
}

export type ClientEnvelope = SharedClientEnvelope;
export type ServerEnvelope = SharedServerEnvelope;

export type Env = globalThis.Env;
