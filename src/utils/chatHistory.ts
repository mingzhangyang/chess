import type { RoomChatMessage } from '../../shared/realtimeProtocol';

/** Adds the messages the room has kept to those on the page, which may have some the room has not. */
export function mergeChatHistory(shown: readonly RoomChatMessage[], history: readonly RoomChatMessage[]): RoomChatMessage[] {
  const kept = new Set(history.map(({ id }) => id));
  return [...shown.filter(({ id }) => !kept.has(id)), ...history].sort((a, b) => a.timestamp - b.timestamp);
}
