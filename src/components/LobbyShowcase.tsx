import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Pause, Play } from 'lucide-react';
import type { Color } from 'chess.js';
import { FAMOUS_GAMES } from '../data/famousGames';
import { getFamousPosition, type FamousPosition } from '../data/famousPositions';
import { SHOWCASE_GAME_ID, SHOWCASE_MOVES, showcasePieces } from '../data/showcaseGame';
import { useBoardAppearance, useBoardTilt } from '../hooks/useBoardAppearance';
import { useI18n } from '../i18n/I18nContext';
import { piecesFromFen, squarePosition } from '../utils/boardPieces';
import { BoardPiece } from './BoardPiece';
import { sculptedPieces } from './SculptedPieces';

const MOVE_MS = 1_300;
const MATE_MS = 6_000;
const KEY_PLY = SHOWCASE_MOVES.length - 3;

const record = FAMOUS_GAMES.find((game) => game.id === SHOWCASE_GAME_ID)!;
const sanMoves = `${record.opening} ${record.continuation}`.split(' ');

const place = (square: string, bottom: Color) => {
  const { column, row } = squarePosition(square, bottom);
  return { transform: `translate(${column * 100}%, ${row * 100}%)` };
};

/**
 * The board beside the lobby. It plays a famous game, or shows the position the player
 * is about to pick. Loaded only on wide screens.
 */
export default function LobbyShowcase({ position }: { position?: FamousPosition }) {
  const { t, language } = useI18n();
  const { palette, view, material } = useBoardAppearance();
  const tilt = useBoardTilt();
  const [calm] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [ply, setPly] = useState(calm ? KEY_PLY : 0);
  const [playing, setPlaying] = useState(!calm);
  const finished = ply === SHOWCASE_MOVES.length;

  useEffect(() => {
    if (!playing || position) return;
    const timer = window.setTimeout(() => setPly(finished ? 0 : ply + 1), finished ? MATE_MS : MOVE_MS);
    return () => window.clearTimeout(timer);
  }, [playing, position, ply, finished]);

  const bottom = position?.playerColor ?? 'w';
  const pieces = useMemo(
    () => (position ? piecesFromFen(position.fen).map((piece) => ({ ...piece, id: `${position.id}-${piece.square}`, captured: false })) : showcasePieces(ply)),
    [position, ply],
  );
  const lastMove = position || !ply ? [] : [SHOWCASE_MOVES[ply - 1].slice(0, 2), SHOWCASE_MOVES[ply - 1].slice(2, 4)];
  const shown = position ?? getFamousPosition(SHOWCASE_GAME_ID)!;
  const label = t(playing ? 'famous.pause' : 'famous.play');
  const Icon = playing ? Pause : Play;

  return (
    <figure className="showcase" style={{ '--board-aspect': tilt?.aspect ?? 1 } as CSSProperties}>
      <div className="chess-board-frame showcase-board" aria-hidden="true">
        <div className="relative h-full [container-type:inline-size]" data-board-theme={palette} data-board-view={view}>
          {/* boardTilt.css gives a rim to what is named a board. */}
          <div id="showcase-board" className="showcase-plane" style={tilt?.style}>
            <div className="showcase-squares">
              {lastMove.map((square) => <span key={square} className="showcase-last-move" style={place(square, bottom)} />)}
              {!position && finished && <span className="showcase-mate" style={place('e8', bottom)} />}
              {pieces.map(({ id, square, color, type, captured }) => {
                const Piece = sculptedPieces[material][color + type.toUpperCase()];
                return (
                  <span key={id} className="showcase-piece" data-captured={captured || undefined}
                    style={{
                      ...place(square, bottom),
                      '--row': squarePosition(square, bottom).row,
                      '--upright': tilt?.squareTilt(square, bottom).upright,
                    } as CSSProperties}>
                    {tilt ? <Piece /> : <BoardPiece color={color} type={type} />}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      <figcaption>
        <div className="min-w-0">
          <p className="title-serif text-xl font-semibold leading-snug">{shown.name[language]}</p>
          <p className="mt-1 text-sm leading-relaxed text-[var(--text-muted)]">
            {position
              ? position.goal[language]
              : <span aria-hidden="true" className="tabular-nums">{ply ? `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'} ${sanMoves[ply - 1]}` : '\u00a0'}</span>}
          </p>
        </div>
        {!position && (
          <button type="button" onClick={() => setPlaying(!playing)} aria-label={label} title={label} className="icon-button shrink-0">
            <Icon aria-hidden="true" className="h-5 w-5" />
          </button>
        )}
      </figcaption>
    </figure>
  );
}
