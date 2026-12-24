import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { LOW_TIME_MS, formatClock, remainingMs, type LiveClock } from '../utils/clock';

interface PlayerClockProps {
  clock: LiveClock;
  color: 'w' | 'b';
}

export function PlayerClock({ clock, color }: PlayerClockProps) {
  const { t } = useI18n();
  const running = clock.snapshot.running === color;
  const [, tick] = useState(0);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => tick((count) => count + 1), 100);
    return () => window.clearInterval(timer);
  }, [running]);

  const ms = remainingMs(clock, color, performance.now());
  const low = ms < LOW_TIME_MS;
  return (
    <span
      role="timer"
      aria-label={t('game.clockLabel', { side: t(color === 'w' ? 'common.white' : 'common.black') })}
      className={`shrink-0 rounded-md px-2 py-0.5 text-sm font-bold tabular-nums md:text-base ${
        running && low ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
          : running ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
            : 'bg-[var(--panel-strong)] text-[var(--text-muted)]'}`}
    >
      {formatClock(ms)}
    </span>
  );
}
