import { RotateCcw } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface BoardResultActionsProps {
  /** Opens the result dialog again. */
  onShowResult: () => void;
  onRestart?: () => void;
  restartLabel?: string;
}

/** The buttons on the result banner that stays on the board after a game. */
export function BoardResultActions({ onShowResult, onRestart, restartLabel }: BoardResultActionsProps) {
  const { t } = useI18n();
  return (
    <>
      {onRestart && (
        <button type="button" onClick={onRestart} className="inline-flex items-center gap-1">
          <RotateCcw aria-hidden="true" className="size-3.5" />
          {restartLabel ?? t('single.resetGame')}
        </button>
      )}
      <button type="button" onClick={onShowResult}>{t('game.showResult')}</button>
    </>
  );
}
