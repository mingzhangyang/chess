import { useSyncExternalStore } from 'react';
import { TILTS, type BoardTilt } from '../utils/boardTilt';
import { useMediaQuery } from './useMediaQuery';

export const PALETTES = ['green', 'walnut', 'slate'] as const;
export const PIECE_SETS = ['classic', 'modern'] as const;
/** 'tilted' is the 2.5D view: the board seen at an angle, with sculpted pieces. */
export const VIEWS = ['flat', 'tilted'] as const;
/** What the sculpted pieces are made of. Their pictures come from scripts/renderPieces.ts. */
export const MATERIALS = ['ivory', 'wood', 'sandalwood', 'jade', 'crystal', 'marble', 'porcelain', 'brass'] as const;
export type Material = typeof MATERIALS[number];
interface BoardAppearance {
  palette: typeof PALETTES[number];
  pieces: typeof PIECE_SETS[number];
  view: typeof VIEWS[number];
  material: Material;
}

const STORAGE_KEY = 'chess.boardAppearance';
const defaults: BoardAppearance = { palette: 'green', pieces: 'classic', view: 'flat', material: 'ivory' };

export function readBoardAppearance(storage?: Pick<Storage, 'getItem'>): BoardAppearance {
  try {
    const saved = JSON.parse((storage ?? window.localStorage).getItem(STORAGE_KEY) ?? '{}');
    return {
      palette: PALETTES.includes(saved?.palette) ? saved.palette : defaults.palette,
      pieces: PIECE_SETS.includes(saved?.pieces) ? saved.pieces : defaults.pieces,
      view: VIEWS.includes(saved?.view) ? saved.view : defaults.view,
      material: MATERIALS.includes(saved?.material) ? saved.material : defaults.material,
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

/** How the board leans on this screen, or null while it is seen flat. */
export function useBoardTilt(): BoardTilt | null {
  const { view } = useBoardAppearance();
  const tall = useMediaQuery('(orientation: portrait)');
  if (view === 'flat') return null;
  return tall ? TILTS.tall : TILTS.wide;
}
