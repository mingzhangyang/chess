import { isObjectRecord } from '../../shared/realtimeProtocol';
import { isValidRoomId } from '../../shared/roomId';

const ROOM_PARAMETER = 'room';
const ACTIVE_ROOM_KEY = 'active-room';

export interface ActiveRoom {
  roomId: string;
  userName: string;
  /** Set when the opponent was found by matching: the time control searched for, empty for no limit. */
  matchedTimeControl?: string;
}

export function roomIdFromUrl(url: string): string | null {
  const roomId = new URL(url).searchParams.get(ROOM_PARAMETER);
  return roomId && isValidRoomId(roomId) ? roomId.trim().toUpperCase() : null;
}

/** The same page with the room added, or removed when `roomId` is null. */
export function withRoom(url: string, roomId: string | null): string {
  const next = new URL(url);
  if (roomId) {
    next.searchParams.set(ROOM_PARAMETER, roomId);
  } else {
    next.searchParams.delete(ROOM_PARAMETER);
  }
  return next.toString();
}

export function rememberActiveRoom({ roomId, userName, matchedTimeControl }: ActiveRoom, storage: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(ACTIVE_ROOM_KEY, JSON.stringify({ roomId, userName, matchedTimeControl }));
  } catch {
    // Without storage a reload shows the lobby with the room filled in.
  }
}

export function forgetActiveRoom(storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(ACTIVE_ROOM_KEY);
  } catch {
    // See above.
  }
}

/** The room this tab was in before a reload, if the page still points at it. */
export function readActiveRoom(roomId: string | null, storage: Pick<Storage, 'getItem'> | null): ActiveRoom | null {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(ACTIVE_ROOM_KEY) ?? 'null');
    return roomId && isObjectRecord(stored) && stored.roomId === roomId && typeof stored.userName === 'string'
      ? {
          roomId,
          userName: stored.userName,
          ...(typeof stored.matchedTimeControl === 'string' && { matchedTimeControl: stored.matchedTimeControl }),
        }
      : null;
  } catch {
    return null;
  }
}
