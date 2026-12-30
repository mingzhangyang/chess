import { CircleCheck, Play } from 'lucide-react';
import { FAMOUS_GAMES, type FamousGame } from '../data/famousGames';
import { getFamousPosition, type FamousPosition } from '../data/famousPositions';
import { useBoardAppearance } from '../hooks/useBoardAppearance';
import { useI18n } from '../i18n/I18nContext';
import { MiniBoard } from './MiniBoard';

interface FamousGameListProps {
  kind: 'watch' | 'practice';
  detail: (game: FamousGame) => string;
  isFinished?: (game: FamousGame) => boolean;
  onSelect: (game: FamousGame) => void;
  /** The game under the pointer or keyboard focus. */
  onPreview: (position: FamousPosition | undefined) => void;
}

export function FamousGameList({ kind, detail, isFinished, onSelect, onPreview }: FamousGameListProps) {
  const { language } = useI18n();
  const { palette } = useBoardAppearance();
  return (
    <ul data-board-theme={palette} className="space-y-2">
      {FAMOUS_GAMES.map((game) => {
        const position = getFamousPosition(game.id);
        if (!position) return null;
        const Icon = isFinished?.(game) ? CircleCheck : Play;
        return (
          <li key={game.id}>
            <button
              type="button"
              {...{ [kind === 'watch' ? 'data-famous-game' : 'data-famous-practice']: game.id }}
              onClick={() => onSelect(game)}
              onPointerEnter={() => onPreview(position)}
              onFocus={() => onPreview(position)}
              className="list-card group"
            >
              <MiniBoard fen={position.fen} bottom={position.playerColor} className="size-20" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold leading-snug">{position.name[language]}</span>
                <span className="mt-1 block text-xs text-[var(--text-muted)]">{detail(game)}</span>
              </span>
              <Icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${Icon === CircleCheck ? 'text-[var(--accent)]' : 'text-[var(--text-muted)] transition-colors group-hover:text-[var(--accent)]'}`} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
