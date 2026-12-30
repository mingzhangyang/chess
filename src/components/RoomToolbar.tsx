import type { Ref } from 'react';
import { Moon, Sun, Volume2, VolumeX } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { FocusButton } from './BoardFocus';

interface RoomToolbarProps {
  focusRef: Ref<HTMLButtonElement>;
  onFocus: () => void;
  isSoundEnabled: boolean;
  onToggleSound: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

/** Focus mode, sound and theme: the same in every game room. */
export function RoomToolbar({ focusRef, onFocus, isSoundEnabled, onToggleSound, isDark, onToggleTheme }: RoomToolbarProps) {
  const { t } = useI18n();
  const soundLabel = t(isSoundEnabled ? 'common.muteMoveSound' : 'common.unmuteMoveSound');
  const SoundIcon = isSoundEnabled ? Volume2 : VolumeX;
  const ThemeIcon = isDark ? Sun : Moon;
  return (
    <div className="room-tools grid w-full grid-cols-3 gap-2">
      <FocusButton entryRef={focusRef} onClick={onFocus} />
      <button type="button" onClick={onToggleSound} className="button-neutral action-tile" title={soundLabel} aria-label={soundLabel}>
        <SoundIcon aria-hidden="true" size={16} />
        {t('common.sound')}
      </button>
      <button type="button" onClick={onToggleTheme} className="button-neutral action-tile" title={t('common.toggleTheme')} aria-label={t('common.toggleColorTheme')}>
        <ThemeIcon aria-hidden="true" size={16} />
        {t('common.theme')}
      </button>
    </div>
  );
}
