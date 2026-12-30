import { useCallback, useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { useI18n } from '../i18n/I18nContext';
import { capturesFromFens } from '../utils/boardPlayers';
import { changedMove } from '../utils/fenHistoryReplay';
import { getFenMoveCounter } from '../utils/gameStartFen';
import { buildCurrentSquareStyles, findCheckedKingSquare } from '../utils/moveHighlights';

const labels = {
  en: { review: 'Review', previous: 'Previous move', next: 'Next move', live: 'Return to live game', replay: 'Replay last move' },
  zh: { review: '复盘', previous: '上一步', next: '下一步', live: '回到当前局面', replay: '重播最后一步' },
  fr: { review: 'Analyse', previous: 'Coup précédent', next: 'Coup suivant', live: 'Revenir à la partie', replay: 'Rejouer le dernier coup' },
  es: { review: 'Revisión', previous: 'Jugada anterior', next: 'Jugada siguiente', live: 'Volver a la partida', replay: 'Repetir la última jugada' },
  ja: { review: '棋譜再生', previous: '前の手', next: '次の手', live: '現在の局面に戻る', replay: '最後の手を再生' },
};

export function getReviewFrame(fens: readonly string[], index: number) {
  if (!Number.isInteger(index) || index < 0 || index >= fens.length - 1) return null;
  const fen = fens[index];
  let game: Chess;
  try {
    game = new Chess(fen);
  } catch {
    return null;
  }
  const lastMove = index > 0 ? changedMove(fens[index - 1], fen) : null;
  return {
    fen,
    captures: capturesFromFens(fens.slice(0, index + 1)),
    inCheck: game.isCheck(),
    squareStyles: buildCurrentSquareStyles({
      lastMove: lastMove ?? undefined,
      checkedKingSquare: findCheckedKingSquare(game),
      optionSquares: {},
    }),
  };
}

// Halfmoves since the game's first position, as recorded in the FEN.
function fenPly(fen: string): number {
  const { firstMoveNumber, startsWithBlack } = getFenMoveCounter(fen);
  return firstMoveNumber * 2 + (startsWithBlack ? 1 : 0);
}

/** Where a selected position is now that the history may have slid, shrunk or restarted. */
export function locateReviewPosition(
  fens: readonly string[], selected: { index: number; fen: string },
): number | null {
  if (fens.length < 2) return null;
  // A sliding window only moves a position towards the start.
  const index = fens.lastIndexOf(selected.fen, selected.index);
  if (index !== -1) return index < fens.length - 1 ? index : null;
  // Older than everything retained: show the oldest position still available.
  return fenPly(selected.fen) < fenPly(fens[0]) ? 0 : null;
}

/** Play the last move again, or keep playing until the end. */
type Replay = 'move' | 'game';

interface Selection {
  index: number;
  fen: string;
  replay?: Replay;
}

// Index 0 is the initial position of this history window. The final index is live.
export function useGameReview(fens: readonly string[]) {
  const { language } = useI18n();
  const text = labels[language];
  const [selection, setSelection] = useState<Selection | null>(null);
  const end = Math.max(fens.length - 1, 0);
  // A reset or takeback can remove the selected position; a full history window slides it.
  const found = useMemo(() => selection && locateReviewPosition(fens, selection), [fens, selection]);
  const frame = useMemo(() => found === null ? null : getReviewFrame(fens, found), [fens, found]);
  const index = frame && found !== null ? found : end;
  const active = frame !== null;
  const live = useCallback(() => setSelection(null), []);
  const go = useCallback((target: number, replay?: Replay) => {
    const ply = Math.max(0, target);
    setSelection(ply >= end ? null : { index: ply, fen: fens[ply], replay });
  }, [end, fens]);
  useEffect(() => {
    if (!selection) return;
    if (!active) return live();
    // Remember the new place before the window slides again.
    if (fens[index] !== selection.fen || index !== selection.index) {
      setSelection({ ...selection, index, fen: fens[index] });
      return;
    }
    if (!selection.replay) return;
    // One replayed move always ends in the live game, even if another move
    // arrived meanwhile: a review that nobody asked for would lock the board.
    const timer = selection.replay === 'game'
      ? window.setTimeout(() => go(selection.index + 1, 'game'), 1000)
      : window.setTimeout(live, 500);
    return () => window.clearTimeout(timer);
  }, [selection, active, fens, index, go, live]);

  useEffect(() => {
    if (!end) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [data-board-cell]')) return;
      switch (event.key) {
        case 'ArrowLeft': go(index - 1); break;
        case 'ArrowRight': go(index + 1); break;
        case 'Home': go(0); break;
        case 'End': live(); break;
        default: return;
      }
      event.preventDefault();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [end, go, index, live]);

  // True while the moves play on by themselves to the end.
  const replaying = active && selection?.replay === 'game';
  return useMemo(() => ({
    active, frame, index, end, go, live, text, replaying,
    label: active ? `${text.review} · ${index}/${end}${language === 'zh' ? ' 手' : ''}` : undefined,
  }), [active, frame, index, end, go, live, text, replaying, language]);
}

export type GameReview = ReturnType<typeof useGameReview>;
