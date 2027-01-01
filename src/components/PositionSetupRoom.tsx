import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChessboardOptions } from 'react-chessboard';
import type { Color, PieceSymbol, Square } from 'chess.js';
import { ArrowDownUp, Bot, Check, Eraser, LogOut, Pencil, RotateCcw, Share2, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { DARK_SQUARE_STYLE, LIGHT_SQUARE_STYLE } from '../utils/boardStyles';
import { withPosition } from '../utils/positionLink';
import {
  CASTLING_RIGHTS, PIECE_CODES, START_FEN, movePiece, parseSetup, placePiece, possibleCastling, setupError,
  setupToFen, toggleCastling, withTurn, type PieceCode, type PositionSetup,
} from '../utils/positionSetup';
import { sharePosition, type ShareResult } from '../utils/sharePosition';
import { countOnce } from '../utils/usage';
import { useMaxBoardSize } from '../utils/useMaxBoardSize';
import { useBoardTilt } from '../hooks/useBoardAppearance';
import { AccessibleChessboard } from './AccessibleChessboard';
import { PieceChoice } from './PieceChoice';

const panelButton = 'flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45';
const PIECE_NAMES = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' } as const;
const SHARE_MESSAGES: Partial<Record<ShareResult, string>> = {
  shared: 'setup.shared', copied: 'setup.copied', failed: 'setup.copyFailed',
};
const EMPTY: PositionSetup = { pieces: {}, turn: 'w', castling: 'KQkq', enPassant: '-', halfmove: 0, fullmove: 1 };

interface PositionSetupRoomProps {
  /** The position to open with; null starts from the standard position. */
  initialFen: string | null;
  /** Opened from a shared link; a position that cannot be read is then pointed out. */
  fromLink: boolean;
  /** Open with the editing tools, as when setting up a new position. */
  startEditing: boolean;
  onLeave: () => void;
  /** Play the computer from this position, after choosing a side and level. */
  onPlay: (fen: string) => void;
}

/** Shows a position from a link, and lets the player set one up and share it. */
export default function PositionSetupRoom({ initialFen, fromLink, startEditing, onLeave, onPlay }: PositionSetupRoomProps) {
  const { t } = useI18n();
  const [initial] = useState(() => (initialFen ? parseSetup(initialFen) : null));
  const linkInvalid = fromLink && !initial;
  const [setup, setSetup] = useState<PositionSetup>(() => initial ?? parseSetup(START_FEN)!);
  const [editing, setEditing] = useState(startEditing);
  const [tool, setTool] = useState<PieceCode | null>('wP');
  const [bottom, setBottom] = useState<Color>(setup.turn);
  const [shareStatus, setShareStatus] = useState<{ message: string; url?: string } | null>(null);
  useEffect(() => {
    if (editing) countOnce('feature/position-setup');
  }, [editing]);
  const fen = setupToFen(setup);
  const error = useMemo(() => setupError(fen), [fen]);
  const possible = possibleCastling(setup.pieces);

  // The address always shows the board, so it can be copied as it is.
  useEffect(() => {
    window.history.replaceState(window.history.state, '', withPosition(window.location.href, fen));
    setShareStatus(null);
  }, [fen]);

  const viewport = useRef<HTMLDivElement>(null);
  const size = useMaxBoardSize(viewport, useBoardTilt()?.aspect ?? 1);

  const boardOptions = useMemo((): ChessboardOptions => ({
    position: fen,
    allowDragging: editing,
    boardOrientation: bottom === 'w' ? 'white' : 'black',
    darkSquareStyle: DARK_SQUARE_STYLE,
    lightSquareStyle: LIGHT_SQUARE_STYLE,
    onSquareClick: editing ? ({ square }) => {
      // Tapping the same piece again takes it away. The board's own idea of the
      // square can lag behind while pieces animate, so ask the setup instead.
      setSetup((current) => placePiece(current, square as Square,
        tool && current.pieces[square as Square] !== tool ? tool : null));
    } : undefined,
    onPieceDrop: editing ? ({ sourceSquare, targetSquare }) => {
      setSetup((current) => movePiece(current, sourceSquare as Square, targetSquare as Square | null));
      return true;
    } : undefined,
  }), [fen, editing, bottom, tool]);

  const share = async () => {
    const { result, url } = await sharePosition(fen, t('setup.title'));
    const message = SHARE_MESSAGES[result];
    setShareStatus(message ? { message: t(message), url: result === 'failed' ? url : undefined } : null);
  };

  const pieceLabel = (code: PieceCode) =>
    `${t(code[0] === 'w' ? 'common.white' : 'common.black')} ${t(`game.pieces.${PIECE_NAMES[code[1] as keyof typeof PIECE_NAMES]}`)}`;
  const side = t(setup.turn === 'w' ? 'common.white' : 'common.black');

  return (
    <div className="relative flex h-dvh min-h-0 flex-col overflow-hidden text-[var(--text-primary)] md:flex-row">
      <div className="enter-fade flex min-h-0 min-w-0 flex-1 p-2 sm:p-6 md:order-last">
        <div ref={viewport} className="flex h-full w-full items-center justify-center">
          <div className="chess-board-frame overflow-hidden rounded-xl p-[3px]" style={size}>
            <div className="h-full w-full overflow-hidden rounded-lg" data-position-setup={editing ? 'edit' : 'view'}>
              <AccessibleChessboard options={boardOptions} />
            </div>
          </div>
        </div>
      </div>

      <div className="mx-2 mb-2 flex max-h-[48dvh] min-h-0 shrink-0 flex-col rounded-lg bg-[var(--panel-strong)]/70 pb-[env(safe-area-inset-bottom)] md:m-0 md:h-full md:max-h-none md:w-[19rem] md:rounded-none md:border-r md:border-[var(--panel-border)] md:bg-[var(--panel-strong)] lg:w-[21rem]">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 md:space-y-4 md:p-5">
          <h1 className="title-serif text-lg font-semibold leading-snug md:text-2xl">
            {t(editing ? 'setup.editTitle' : 'setup.title')}
          </h1>
          {linkInvalid && <p role="alert" className="text-sm text-[var(--danger)]">{t('setup.linkInvalid')}</p>}
          {!editing && fromLink && !linkInvalid && (
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">{t('setup.intro')}</p>
          )}
          {!editing && <p className="text-sm font-semibold">{t('common.sideToMove', { side })}</p>}

          {editing && (
            <>
              <p className="text-xs leading-relaxed text-[var(--text-muted)] md:text-sm">{t('setup.editHint')}</p>
              <div role="group" aria-label={t('setup.palette')} className="position-palette">
                {PIECE_CODES.map((code) => (
                  <button key={code} type="button" aria-pressed={tool === code} title={pieceLabel(code)}
                    aria-label={pieceLabel(code)} onClick={() => setTool(code)}>
                    <span aria-hidden="true"><PieceChoice color={code[0] as Color} type={code[1].toLowerCase() as PieceSymbol} /></span>
                  </button>
                ))}
                <button type="button" aria-pressed={tool === null} className="position-palette-eraser"
                  onClick={() => setTool(null)}>
                  <Eraser aria-hidden="true" size={18} />{t('setup.eraser')}
                </button>
              </div>

              <div role="group" aria-labelledby="setup-to-move">
                <span id="setup-to-move" className="field-label">{t('setup.toMove')}</span>
                <div className="segmented">
                  {(['w', 'b'] as const).map((color) => (
                    <button key={color} type="button" aria-pressed={setup.turn === color}
                      onClick={() => setSetup((current) => withTurn(current, color))}>
                      {t(color === 'w' ? 'common.white' : 'common.black')}
                    </button>
                  ))}
                </div>
              </div>

              <fieldset>
                <legend className="field-label">{t('setup.castling')}</legend>
                <div className="grid grid-cols-2 gap-1.5">
                  {CASTLING_RIGHTS.map((right) => (
                    <label key={right} className="flex min-h-9 items-center gap-2 text-sm aria-disabled:opacity-45"
                      aria-disabled={!possible.includes(right) || undefined}>
                      <input type="checkbox" disabled={!possible.includes(right)}
                        checked={possible.includes(right) && setup.castling.includes(right)}
                        onChange={() => setSetup((current) => toggleCastling(current, right))} />
                      {t(`setup.castle.${right}`)}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid grid-cols-3 gap-2">
                <button type="button" onClick={() => setSetup(parseSetup(START_FEN)!)} className={`button-neutral ${panelButton} text-xs`}>
                  <RotateCcw aria-hidden="true" className="h-4 w-4 shrink-0" />{t('setup.startPosition')}
                </button>
                <button type="button" onClick={() => setSetup(EMPTY)} className={`button-neutral ${panelButton} text-xs`}>
                  <Trash2 aria-hidden="true" className="h-4 w-4 shrink-0" />{t('setup.clear')}
                </button>
                <button type="button" onClick={() => setBottom(bottom === 'w' ? 'b' : 'w')} className={`button-neutral ${panelButton} text-xs`}>
                  <ArrowDownUp aria-hidden="true" className="h-4 w-4 shrink-0" />{t('setup.flip')}
                </button>
              </div>
            </>
          )}

          {error && <p role="alert" className="text-sm text-[var(--danger)]">{t(`setup.error.${error}`)}</p>}
          {shareStatus && (
            <div role="status" className="space-y-2 text-sm font-semibold">
              <p>{shareStatus.message}</p>
              {shareStatus.url && (
                <input readOnly value={shareStatus.url} aria-label={t('setup.shareLink')}
                  onFocus={(event) => event.currentTarget.select()}
                  className="input-control w-full rounded-lg px-3 py-2 text-sm font-normal" />
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-[var(--panel-border)] p-3 md:flex md:flex-col md:p-5">
          {editing ? (
            <button type="button" onClick={() => setEditing(false)} className={`button-accent ${panelButton} col-span-2`}>
              <Check aria-hidden="true" className="h-4 w-4" />{t('setup.done')}
            </button>
          ) : (
            <>
              <button type="button" onClick={() => onPlay(fen)} disabled={!!error} className={`button-accent ${panelButton} col-span-2`}>
                <Bot aria-hidden="true" className="h-4 w-4" />{t('setup.playComputer')}
              </button>
              <button type="button" onClick={() => { void share(); }} disabled={!!error} className={`button-neutral ${panelButton}`}>
                <Share2 aria-hidden="true" className="h-4 w-4" />{t('setup.shareLink')}
              </button>
              <button type="button" onClick={() => setEditing(true)} className={`button-neutral ${panelButton}`}>
                <Pencil aria-hidden="true" className="h-4 w-4" />{t('setup.edit')}
              </button>
            </>
          )}
          <button type="button" onClick={onLeave} className={`button-neutral ${panelButton} col-span-2`}>
            <LogOut aria-hidden="true" className="h-4 w-4" />{t('setup.back')}
          </button>
        </div>
      </div>
    </div>
  );
}
