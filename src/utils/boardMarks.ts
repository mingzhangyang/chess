export interface BoardMark { from: string; to: string }

export function toggleMark(marks: BoardMark[], from: string, to: string): BoardMark[] {
  const index = marks.findIndex(mark => mark.from === from && mark.to === to);
  if (index === -1) return [...marks, { from, to }];
  return marks.filter((_, i) => i !== index);
}
