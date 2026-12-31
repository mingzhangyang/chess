import type { PlayerColor } from '../../shared/realtimeProtocol';
import { replayFenHistory } from './fenHistoryReplay';

export interface TranscriptMessage {
  senderName: string;
  text: string;
  timestamp: number;
  /** The last move on the board when the message arrived, see `lastMoveLabel`. */
  afterMove: string;
}

/** The last move of a game with its number, such as "12... Nf6". Empty before the first one. */
export function lastMoveLabel(fenHistory: readonly string[]): string {
  const { moves: [san], firstMoveNumber, startsWithBlack } = replayFenHistory(fenHistory.slice(-2));
  return san ? `${firstMoveNumber}${startsWithBlack ? '...' : '.'} ${san}` : '';
}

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
