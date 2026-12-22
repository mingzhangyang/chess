import type { Color } from 'chess.js';

export interface BoardMark { from: string; to: string }

/** Fractional coordinates within the board, excluding the frame. */
export function squareAt(x: number, y: number, bottom: Color): string | null {
  if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) return null;
  const file = Math.floor(x * 8);
  const rank = Math.floor(y * 8);
  return 'abcdefgh'[bottom === 'w' ? file : 7 - file] + (bottom === 'w' ? 8 - rank : rank + 1);
}

export function toggleMark(marks: BoardMark[], from: string, to: string): BoardMark[] {
  const index = marks.findIndex(mark => mark.from === from && mark.to === to);
  if (index === -1) return [...marks, { from, to }];
  return marks.filter((_, i) => i !== index);
}
