import { useSyncExternalStore } from 'react';

export const PALETTES = ['green', 'walnut', 'slate'] as const;
export const PIECE_SETS = ['classic', 'modern'] as const;
interface BoardAppearance {
  palette: typeof PALETTES[number];
  pieces: typeof PIECE_SETS[number];
}

const STORAGE_KEY = 'chess.boardAppearance';
const defaults: BoardAppearance = { palette: 'green', pieces: 'classic' };

export function readBoardAppearance(storage?: Pick<Storage, 'getItem'>): BoardAppearance {
  try {
    const saved = JSON.parse((storage ?? window.localStorage).getItem(STORAGE_KEY) ?? '{}');
    return {
      palette: PALETTES.includes(saved?.palette) ? saved.palette : defaults.palette,
      pieces: PIECE_SETS.includes(saved?.pieces) ? saved.pieces : defaults.pieces,
    };
  } catch {
    return defaults;
  }
}

// The drawer and board can mount independently. Keep the choice for this session
// even when the browser blocks persistent storage.
let current = typeof window === 'undefined' ? defaults : readBoardAppearance();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setBoardAppearance(change: Partial<BoardAppearance>) {
  current = { ...current, ...change };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // In-memory preferences still work in private browsing.
  }
  listeners.forEach(listener => listener());
}

export function useBoardAppearance() {
  return useSyncExternalStore(subscribe, () => current, () => defaults);
}
