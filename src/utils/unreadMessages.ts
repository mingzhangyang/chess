/** Messages from others after the last one read. All of them if that one is unknown or no longer kept. */
export function countUnread(messages: readonly { id: string; own: boolean }[], lastReadId: string | null): number {
  const lastRead = messages.map((message): string | null => message.id).lastIndexOf(lastReadId);
  return messages.slice(lastRead + 1).filter((message) => !message.own).length;
}

const storageKey = (roomId: string) => `room-read:${roomId}`;

/** The last message read in this tab before a reload. */
export function readLastRead(roomId: string, storage: Pick<Storage, 'getItem'> | null): string | null {
  try {
    return storage?.getItem(storageKey(roomId)) ?? null;
  } catch {
    return null;
  }
}

export function rememberLastRead(roomId: string, messageId: string, storage: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(storageKey(roomId), messageId);
  } catch {
    // Without storage the messages count as new again after a reload.
  }
}
