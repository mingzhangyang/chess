import { SlidersHorizontal } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { isStockfishDifficulty, isStockfishSkillAdjustable, resolveStockfishDefaultMoveTimeMs, resolveStockfishSkill } from '../utils/aiWorkerPolicy';
import type { AppLanguage } from '../i18n/language';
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

// Keep the full names in the accessible labels and the selected level's description.
type Level = typeof LEVELS[number]['value'];
const shortNames: Record<AppLanguage, Partial<Record<Level, string>>> = {
  en: { grandmaster: 'GM', wcd: 'WCD' },
  zh: { grandmaster: '大师', wcd: '冠军' },
  fr: { grandmaster: 'GM', wcd: 'WCD', custom: 'Perso.' },
  es: { grandmaster: 'GM', wcd: 'WCD', custom: 'Ajustes' },
  ja: { expert: '上級', grandmaster: 'GM', wcd: '世界王者' },
};

export function DifficultyLadder({ value, onChange }: { value: string; onChange: (difficulty: string) => void }) {
  const { t, language } = useI18n();
  return (
    <fieldset className="difficulty-field">
      <legend className="field-label">{t('lobby.difficulty')}</legend>
      <div className="difficulty-options">
        {LEVELS.map(({ value: level, piece }) => {
          const Piece = piece && modernPieces[piece];
          const name = t(`difficulty.${level}`);
          return (
            <label key={level} title={name} className="choice">
              <input
                type="radio"
                name="difficulty"
                value={level}
                checked={value === level}
                onChange={() => onChange(level)}
                aria-label={name}
                aria-describedby="difficulty-help"
              />
              <span aria-hidden="true" className="difficulty-icon">
                {Piece ? <Piece /> : <SlidersHorizontal className="size-5" />}
              </span>
              <span>{shortNames[language][level] ?? name}</span>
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
