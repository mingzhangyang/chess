import type { ChatMessage, RoomChatMessage } from '../../shared/realtimeProtocol';

/** The oldest makes way. */
export const MAX_SAVED_MESSAGES = 200;

interface SavedMessage {
  message: ChatMessage;
  /** Recognizes the person who wrote it. Can be the secret of their seat, so it is never sent to anyone. */
  writer: string;
}

/** The latest messages of a room, for people who come back or come later. */
export class ChatLog {
  private saved: SavedMessage[] = [];

  hydrate(stored: unknown): void {
    this.saved = Array.isArray(stored) ? stored : [];
  }

  serialize(): SavedMessage[] {
    return this.saved;
  }

  add(message: ChatMessage, writer: string): void {
    this.saved = [...this.saved, { message, writer }].slice(-MAX_SAVED_MESSAGES);
  }

  /** The messages as `reader` sees them. */
  readBy(reader: string): RoomChatMessage[] {
    return this.saved.map(({ message, writer }) => ({ ...message, own: writer === reader }));
  }

  clear(): void {
    this.saved = [];
  }
}
