import { useCallback, useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { useI18n } from '../i18n/I18nContext';
import { capturesFromFens } from '../utils/boardPlayers';
import { changedMove } from '../utils/fenHistoryReplay';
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

interface Selection {
  index: number;
  fen: string;
  replay: boolean;
}

// Index 0 is the initial position of this history window. The final index is live.
export function useGameReview(fens: readonly string[]) {
  const { language } = useI18n();
  const text = labels[language];
  const [selection, setSelection] = useState<Selection | null>(null);
  const end = Math.max(fens.length - 1, 0);
  // A reset, takeback or sliding history window can invalidate the selected position.
  const frame = useMemo(() => selection && fens[selection.index] === selection.fen
    ? getReviewFrame(fens, selection.index)
    : null, [fens, selection]);
  const index = frame && selection ? selection.index : end;
  const active = frame !== null;
  const live = useCallback(() => setSelection(null), []);
  const go = useCallback((target: number, replay = false) => {
    const ply = Math.max(0, target);
    setSelection(ply >= end ? null : { index: ply, fen: fens[ply], replay });
  }, [end, fens]);
  useEffect(() => {
    if (!selection) return;
    if (!active) return live();
    if (!selection.replay) return;
    // If another move arrives during playback, finish at the requested move.
    const timer = window.setTimeout(() => go(selection.index + 1), 500);
    return () => window.clearTimeout(timer);
  }, [selection, active, go, live]);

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

  return useMemo(() => ({
    active, frame, index, end, go, live, text,
    label: active ? `${text.review} · ${index}/${end}` : undefined,
  }), [active, frame, index, end, go, live, text]);
}

export type GameReview = ReturnType<typeof useGameReview>;
