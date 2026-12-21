import React, { useRef } from 'react';
import type { Color, PieceSymbol } from 'chess.js';
import { BoardPiece } from './BoardPiece';
import { useI18n } from '../i18n/I18nContext';
import { useMaxSquareSize } from '../utils/useMaxSquareSize';
import { materialBalance, type Captures } from '../utils/boardPlayers';
import { AiThinkingActivity } from './AiThinkingIndicator';

export interface BoardPlayers {
  names: Record<Color, string>;
  captures: Captures;
  inCheck: boolean;
  finished: boolean;
  thinking?: boolean;
}

interface BoardStageProps extends BoardPlayers {
  fen: string;
  bottom: Color;
  children: React.ReactNode;
}

const pieceNames = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

function CapturedPieces({ pieces, color }: { pieces: PieceSymbol[]; color: Color }) {
  const { t } = useI18n();
  if (!pieces.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <span className="sr-only">{t('game.captured')}</span>
      {(['p', 'n', 'b', 'r', 'q'] as const).map(type => {
        const count = pieces.filter(piece => piece === type).length;
        if (!count) return null;
        const label = t('game.pieces.' + pieceNames[type]);
        return (
          <span key={type} title={label} className="inline-flex items-center text-xs font-semibold tabular-nums">
            <span className="sr-only">{label}</span>
            <span aria-hidden="true" className="size-4 md:size-5">
              <BoardPiece color={color} type={type} />
            </span>
            {count > 1 && count}
          </span>
        );
      })}
    </span>
  );
}

export function BoardStage({ fen, bottom, names, captures, inCheck, finished, thinking, children }: BoardStageProps) {
  const { t } = useI18n();
  const viewport = useRef<HTMLDivElement>(null);
  const size = useMaxSquareSize(viewport);
  const balance = materialBalance(fen);
  const turn = fen.split(' ')[1];

  function player(color: Color) {
    const active = !finished && turn === color;
    const ahead = color === 'w' ? balance : -balance;
    const side = t(color === 'w' ? 'common.white' : 'common.black');
    const check = active && inCheck;
    return (
      <div data-player={color} className={`board-player ${color === bottom ? 'top-full' : 'bottom-full'}`}>
        <span aria-hidden="true" className="size-6 shrink-0"><BoardPiece color={color} type="k" /></span>
        <span className="sr-only">{side}</span>
        <bdi title={names[color]} className="truncate text-sm font-semibold md:text-base">{names[color]}</bdi>
        <CapturedPieces pieces={captures[color]} color={color === 'w' ? 'b' : 'w'} />
        {ahead > 0 && (
          <span className="text-xs font-bold tabular-nums text-[var(--accent)]" title={t('game.materialLead')}>
            <span className="sr-only">{t('game.materialLead')}</span>+{ahead}
          </span>
        )}
        {active && (
          <span className={`relative ml-auto inline-flex shrink-0 items-center gap-1 overflow-hidden rounded-full px-2 py-1 text-xs font-semibold ${check
            ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
            : 'bg-[var(--accent-soft)] text-[var(--accent)]'}`}>
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            <span className="sr-only">{t('common.sideToMove', { side })}</span>
            {check ? t('game.check') : !thinking && t('game.toMove')}
            {thinking && <AiThinkingActivity />}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="board-stage h-full w-full">
      <div ref={viewport} className="flex h-full w-full items-center justify-center">
        <div className="relative" style={{ width: size, height: size }}>
          {player(bottom === 'w' ? 'b' : 'w')}
          <div className="chess-board-frame h-full w-full overflow-hidden rounded-xl p-[3px]">
            <div className="h-full w-full overflow-hidden rounded-lg">{children}</div>
          </div>
          {player(bottom)}
        </div>
      </div>
    </div>
  );
}
