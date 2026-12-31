import type { ChatMessage, PlayerColor } from '../../shared/realtimeProtocol';

export type TranscriptMessage = Pick<ChatMessage, 'senderName' | 'text' | 'timestamp' | 'afterMove'>;

/** The chat as plain text. Moves are noted along with it, because most of it is about them. */
export function buildChatTranscript(
  messages: readonly TranscriptMessage[],
  names: Record<PlayerColor, string>,
  language: string,
): string {
  const lines = [`${names.w} – ${names.b}`];
  let lastDay = '';
  for (const { senderName, text, timestamp, afterMove } of messages) {
    const at = new Date(timestamp);
    const day = at.toLocaleDateString(language, { dateStyle: 'medium' });
    if (day !== lastDay) {
      lines.push('', day);
      lastDay = day;
    }
    const time = at.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    lines.push(`${time} ${afterMove && `[${afterMove}] `}${senderName}: ${text}`);
  }
  return lines.join('\n');
}
