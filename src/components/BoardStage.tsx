import { PremoveButton } from './PremoveButton';
import { BoardTools, BoardViewContext } from './BoardTools';
import React, { useEffect, useRef, useState } from 'react';
import type { Color, PieceSymbol } from 'chess.js';
import { BoardPiece } from './BoardPiece';
import { LeavingPiece } from './LeavingPiece';
import { useI18n } from '../i18n/I18nContext';
import { useMaxBoardSize } from '../utils/useMaxBoardSize';
import { useBoardTilt } from '../hooks/useBoardAppearance';
import { useTakenPieces } from '../hooks/useTakenPieces';
import { countOnce } from '../utils/usage';
import { materialBalance, type Captures } from '../utils/boardPlayers';
import { AiThinkingActivity } from './AiThinkingIndicator';
import { CircleStop, Flag, Handshake, Trophy } from 'lucide-react';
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
  win: Trophy, decisive: Trophy, draw: Handshake, loss: Flag, stopped: CircleStop,
};

const pieceNames = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

/** The pieces of a color that the other side took. One that is still on its way has a place, but does not count yet. */
function CapturedPieces({ pieces, color, arriving }: { pieces: PieceSymbol[]; color: Color; arriving?: string }) {
  const { t } = useI18n();
  if (!pieces.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      <span className="sr-only">{t('game.captured')}</span>
      {(['p', 'n', 'b', 'r', 'q'] as const).map(type => {
        const count = pieces.filter(piece => piece === type).length;
        if (!count) return null;
        const label = t('game.pieces.' + pieceNames[type]);
        const piece = color + type.toUpperCase();
        const arrived = piece === arriving ? count - 1 : count;
        return (
          <span key={type} title={label} className="inline-flex items-center text-xs font-semibold tabular-nums">
            <span className="sr-only">{label}</span>
            <span aria-hidden="true" data-captures={piece} className={`size-4 md:size-5 ${arrived ? '' : 'invisible'}`}>
              <BoardPiece color={color} type={type} />
            </span>
            {arrived > 1 && arrived}
          </span>
        );
      })}
    </span>
  );
}

interface Turn {
  /** The side to move, in words. */
  side: string;
  you: boolean;
  check: boolean;
  thinking: boolean;
}

// As long as --turn-change in boardTools.css, delay included.
const TURN_CHANGE_MS = 400;

/** Says whose turn it is. Once the turn has passed it fades out with the words it had. */
function TurnLabel({ active, side, you, check, thinking }: Turn & { active: boolean }) {
  const { t } = useI18n();
  const [last, setLast] = useState<Turn | null>(null);
  useEffect(() => {
    if (active) {
      setLast({ side, you, check, thinking });
      return;
    }
    const timer = window.setTimeout(() => setLast(null), TURN_CHANGE_MS);
    return () => window.clearTimeout(timer);
  }, [active, side, you, check, thinking]);
  const turn = active ? { side, you, check, thinking } : last;
  if (!turn) return null;
  return (
    <span className="board-turn" data-you={turn.you || undefined} data-check={turn.check || undefined}
      data-leaving={!active || undefined} aria-hidden={!active || undefined}>
      <span className="sr-only">{t('common.sideToMove', { side: turn.side })}</span>
      {turn.check ? t('game.check') : !turn.thinking && t(turn.you ? 'game.yourTurn' : 'game.toMove')}
      {turn.thinking && <AiThinkingActivity />}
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
  const { latest, leaving, arrived, setDrop } = useTakenPieces(fen);
  const view = React.useMemo(() => ({
    bottom, drawing, cleared, reviewing: !!reviewLabel, exitReview, taken: latest, setDrop,
  }), [bottom, drawing, cleared, reviewLabel, exitReview, latest, setDrop]);
  const { t } = useI18n();
  const viewport = useRef<HTMLDivElement>(null);
  const tilt = useBoardTilt();
  const size = useMaxBoardSize(viewport, tilt?.aspect ?? 1, expanded ? Infinity : undefined);
  useEffect(() => {
    if (tilt) countOnce('feature/tilted-board');
  }, [tilt]);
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
    const drawn = shownResult?.outcome === 'draw';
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
        <CapturedPieces pieces={captures[color]} color={color === 'w' ? 'b' : 'w'} arriving={leaving[color]?.piece} />
        {ahead > 0 && (
          <span className="text-xs font-bold tabular-nums text-[var(--accent)]" title={t('game.materialLead')}>
            <span className="sr-only">{t('game.materialLead')}</span>+{ahead}
          </span>
        )}
        {!reviewLabel && <PremoveButton color={color} />}
        {active && !markTurn && (
          <span className="sr-only">{t('common.sideToMove', { side })}</span>
        )}
        <TurnLabel active={markTurn} side={side} you={yourTurn} check={check} thinking={!!thinking} />
        {clocks && <span className="board-clock">{clocks[color]}</span>}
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
        <div className="relative" style={size}>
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
          {(['w', 'b'] as const).map(side => leaving[side] && (
            <LeavingPiece key={leaving[side].id} taken={leaving[side]} bottom={bottom} onArrived={arrived} />
          ))}
        </div>
      </div>
    </div>
  );
}
