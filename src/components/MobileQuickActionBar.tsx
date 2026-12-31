import type { Ref } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { UnreadBadge } from './UnreadBadge';

export interface MobileQuickAction {
  key: string;
  icon: LucideIcon;
  label: string;
  ariaLabel?: string;
  onClick: () => void;
  disabled?: boolean;
  /** The likely next step. */
  primary?: boolean;
  /** How many new things wait behind it. `ariaLabel` must say it too. */
  badge?: number;
  buttonRef?: Ref<HTMLButtonElement>;
}

interface MobileQuickActionBarProps {
  actions: readonly [MobileQuickAction, MobileQuickAction, MobileQuickAction];
}

/** The board reserves space below in portrait and on the right in landscape. */
export function MobileQuickActionBar({ actions }: MobileQuickActionBarProps) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t('common.mobileActions')}
      className="mobile-quick-actions surface-panel-strong fixed inset-x-0 bottom-0 z-20 border-t border-[var(--panel-border)] shadow-lg md:hidden"
    >
      <div className="mx-auto grid w-full max-w-lg grid-cols-3 gap-2 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
        {actions.map(({ key, icon: Icon, label, ariaLabel, onClick, disabled, primary, badge = 0, buttonRef }) => {
          // Speech-control users must be able to say the exact visible label.
          // Keep any additional explanation without duplicating an included label.
          const accessibleName = ariaLabel && !ariaLabel.toLocaleLowerCase().includes(label.toLocaleLowerCase())
            ? `${label} — ${ariaLabel}`
            : ariaLabel ?? label;
          return (
          <button
            key={key}
            ref={buttonRef}
            type="button"
            onClick={onClick}
            aria-label={accessibleName}
            title={accessibleName}
            disabled={disabled}
            className={`${primary ? 'button-accent' : 'button-neutral'} flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45`}
          >
            <span className="relative shrink-0">
              <Icon aria-hidden="true" className="h-4 w-4" />
              <UnreadBadge count={badge} />
            </span>
            <span className="max-w-full truncate leading-4">{label}</span>
          </button>
          );
        })}
      </div>
    </nav>
  );
}
