export function adjacentSquare(square: string, key: string, orientation: 'white' | 'black' = 'white') {
  const step = orientation === 'black' ? -1 : 1;
  let file = square.charCodeAt(0);
  let rank = Number(square[1]);
  switch (key) {
    case 'ArrowLeft': file -= step; break;
    case 'ArrowRight': file += step; break;
    case 'ArrowUp': rank += step; break;
    case 'ArrowDown': rank -= step; break;
    default: return undefined;
  }
  if (file < 97 || file > 104 || rank < 1 || rank > 8) return square;
  return String.fromCharCode(file) + rank;
}
