/** Messages from others after the last one read. All of them if that one is unknown or no longer kept. */
export function countUnread(messages: readonly { id: string; own: boolean }[], lastReadId: string | null): number {
  const lastRead = messages.map((message): string | null => message.id).lastIndexOf(lastReadId);
  return messages.slice(lastRead + 1).filter((message) => !message.own).length;
}
