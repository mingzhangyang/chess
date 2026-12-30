import { SlidersHorizontal } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { isStockfishDifficulty, isStockfishSkillAdjustable, resolveStockfishDefaultMoveTimeMs, resolveStockfishSkill } from '../utils/aiWorkerPolicy';
import { modernPieces } from './ModernPieces';

// The stronger the opponent, the stronger the piece.
const LEVELS = [
  { value: 'easy', piece: 'wP' },
  { value: 'medium', piece: 'wN' },
  { value: 'hard', piece: 'wB' },
  { value: 'expert', piece: 'wR' },
  { value: 'grandmaster', piece: 'wQ' },
  { value: 'wcd', piece: 'wK' },
  { value: 'custom', piece: null },
] as const;

export function DifficultyLadder({ value, onChange }: { value: string; onChange: (difficulty: string) => void }) {
  const { t, language } = useI18n();
  return (
    <fieldset>
      <legend className="field-label">{t('lobby.difficulty')}</legend>
      <div className="grid grid-cols-7 gap-1.5">
        {LEVELS.map(({ value: level, piece }) => {
          const Piece = piece && modernPieces[piece];
          const name = t(`difficulty.${level}`);
          return (
            <label key={level} title={name} className="choice sm:min-h-13">
              <input
                type="radio"
                name="difficulty"
                value={level}
                checked={value === level}
                onChange={() => onChange(level)}
                aria-label={name}
                aria-describedby="difficulty-help"
              />
              {Piece
                ? <span aria-hidden="true" className="size-7 sm:size-8"><Piece /></span>
                : <SlidersHorizontal aria-hidden="true" className="h-5 w-5" />}
            </label>
          );
        })}
      </div>
      <p id="difficulty-help" className="field-help">
        <strong className="font-semibold text-[var(--text-primary)]">{t(`difficulty.${value}`)}</strong>
        {' · '}
        {isStockfishDifficulty(value) && !isStockfishSkillAdjustable(value)
          ? t('lobby.difficultyHelp.preset', {
              skill: resolveStockfishSkill(value),
              seconds: (resolveStockfishDefaultMoveTimeMs(value) / 1000).toLocaleString(language),
            })
          : t(`lobby.difficultyHelp.${value}`)}
      </p>
    </fieldset>
  );
}
