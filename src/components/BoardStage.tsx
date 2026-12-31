import { PremoveButton } from './PremoveButton';
import { BoardTools, BoardViewContext } from './BoardTools';
import React, { useRef, useState } from 'react';
import type { Color, PieceSymbol } from 'chess.js';
import { BoardPiece } from './BoardPiece';
import { useI18n } from '../i18n/I18nContext';
import { useMaxSquareSize } from '../utils/useMaxSquareSize';
import { materialBalance, type Captures } from '../utils/boardPlayers';
import { AiThinkingActivity } from './AiThinkingIndicator';
import { Flag, Handshake, Trophy } from 'lucide-react';
import type { GameOutcome } from '../utils/gameResult';

export interface BoardResult {
  winner: Color | null;
  outcome: GameOutcome;
  /** Who won and why, such as "You won · Checkmate". */
  text: string;
  /** Buttons such as reopening the result or starting again. */
  actions?: React.ReactNode;
}

export interface BoardPlayers {
  names: Record<Color, string>;
  captures: Captures;
  inCheck: boolean;
  finished: boolean;
  thinking?: boolean;
  clocks?: Record<Color, React.ReactNode>;
  /** Clocks start after both first moves. Until then they do not show whose turn it is. */
  clockRunning?: boolean;
  /** The side of the person at this screen. */
  you?: Color | null;
  reviewLabel?: string;
  reviewControls?: React.ReactNode;
  /** Lets a touch of the board leave the review; omit it when no move can be played. */
  exitReview?: () => void;
  /** Why the game is held up. Stays visible in focus mode and full screen. */
  notice?: React.ReactNode;
  /** Shown on the board once the game is finished. */
  result?: BoardResult;
}

interface BoardStageProps extends BoardPlayers {
  fen: string;
  bottom: Color;
  children: React.ReactNode;
}

const RESULT_ICONS: Record<GameOutcome, typeof Trophy> = {
  win: Trophy, decisive: Trophy, draw: Handshake, loss: Flag,
};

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

export function BoardStage({
  fen, bottom: playerSide, names, captures, inCheck, finished, thinking, clocks, clockRunning, you, children, reviewLabel, reviewControls, exitReview, notice, result,
}: BoardStageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const [flipped, setFlipped] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [cleared, setCleared] = useState(0);
  const bottom = flipped ? (playerSide === 'w' ? 'b' : 'w') : playerSide;
  const view = React.useMemo(() => ({
    bottom, drawing, cleared, reviewing: !!reviewLabel, exitReview,
  }), [bottom, drawing, cleared, reviewLabel, exitReview]);
  const { t } = useI18n();
  const viewport = useRef<HTMLDivElement>(null);
  const size = useMaxSquareSize(viewport, expanded ? Infinity : undefined);
  const balance = materialBalance(fen);
  const turn = fen.split(' ')[1];
  const shownResult = finished ? result : undefined;
  // The frame lights up only when the person at this screen has a move to make.
  const yourTurn = !finished && !reviewLabel && !!you && turn === you;

  function player(color: Color) {
    const active = !finished && turn === color;
    const ahead = color === 'w' ? balance : -balance;
    const side = t(color === 'w' ? 'common.white' : 'common.black');
    const check = active && inCheck;
    const markTurn = active && (!clockRunning || check);
    const won = !!shownResult && shownResult.winner === color;
    const drawn = !!shownResult && shownResult.winner === null;
    return (
      <div data-player={color} data-active={active || undefined} data-waiting={(!finished && !active) || undefined}
        data-check={check || undefined} className={`board-player ${color === bottom ? 'top-full' : 'bottom-full'}`}>
        <span aria-hidden="true" className="size-6 shrink-0"><BoardPiece color={color} type="k" /></span>
        <span className="sr-only">{side}</span>
        <bdi title={names[color]} className="truncate text-sm font-semibold md:text-base">{names[color]}</bdi>
        {won && (
          <span className="board-result-mark" data-won="true">
            <Trophy aria-hidden="true" className="size-3.5" />{t('game.winner')}
          </span>
        )}
        {drawn && (
          <span className="board-result-mark" title={t('result.draw')}>
            <span aria-hidden="true">½</span><span className="sr-only">{t('result.draw')}</span>
          </span>
        )}
        <CapturedPieces pieces={captures[color]} color={color === 'w' ? 'b' : 'w'} />
        {ahead > 0 && (
          <span className="text-xs font-bold tabular-nums text-[var(--accent)]" title={t('game.materialLead')}>
            <span className="sr-only">{t('game.materialLead')}</span>+{ahead}
          </span>
        )}
        {!reviewLabel && <PremoveButton color={color} />}
        {active && !markTurn && (
          <span className="sr-only">{t('common.sideToMove', { side })}</span>
        )}
        {markTurn && (
          <span className={`relative ml-auto inline-flex shrink-0 items-center gap-1 overflow-hidden rounded-full px-2 py-1 text-xs font-semibold ${check
            ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
            : 'bg-[var(--accent-soft)] text-[var(--accent)]'}`}>
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            <span className="sr-only">{t('common.sideToMove', { side })}</span>
            {check ? t('game.check') : !thinking && t(color === you && !reviewLabel ? 'game.yourTurn' : 'game.toMove')}
            {thinking && <AiThinkingActivity />}
          </span>
        )}
        {clocks && <span className={markTurn ? undefined : 'ml-auto'}>{clocks[color]}</span>}
      </div>
    );
  }

  return (
    <div ref={stage} className="board-stage h-full w-full" data-expanded={expanded || undefined}
      data-drawing={drawing || undefined} data-turn={yourTurn ? 'you' : undefined}
      data-check={(yourTurn && inCheck) || undefined}>
      {shownResult ? (
        <div className="board-result" role="status" data-outcome={shownResult.outcome}>
          {React.createElement(RESULT_ICONS[shownResult.outcome], { 'aria-hidden': true, className: 'size-4 shrink-0' })}
          <strong>{shownResult.text}</strong>
          {shownResult.actions && <div className="board-result-actions">{shownResult.actions}</div>}
        </div>
      ) : (reviewLabel || reviewControls || notice) && (
        <div className="board-review-strip">
          {reviewLabel ? <strong role="status">{reviewLabel}</strong> : notice}
          {(reviewLabel || !notice) && <div>{reviewControls}</div>}
        </div>
      )}
      <div ref={viewport} className="flex h-full w-full items-center justify-center">
        <div className="relative" style={{ width: size, height: size }}>
          {player(bottom === 'w' ? 'b' : 'w')}
          <BoardTools stage={stage} flipped={flipped} flip={() => setFlipped(value => !value)}
            drawing={drawing} setDrawing={setDrawing} expanded={expanded} setExpanded={setExpanded}
            clear={() => setCleared(value => value + 1)} fen={fen} />
          <div className="chess-board-frame h-full w-full overflow-hidden rounded-xl p-[3px]">
            <div className="h-full w-full overflow-hidden rounded-lg">
              <BoardViewContext.Provider value={view}>{children}</BoardViewContext.Provider>
            </div>
          </div>
          {player(bottom)}
        </div>
      </div>
    </div>
  );
}
