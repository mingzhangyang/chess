import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, WifiOff } from 'lucide-react';
import type { MatchFoundPayload } from '../../shared/realtimeProtocol';
import { useMatchmaking, type SearchStatus } from '../hooks/useMatchmaking';
import { useI18n } from '../i18n/I18nContext';

/** After this long, offer other ways to play. */
const SLOW_SEARCH_MS = 30_000;

interface OpponentSearchActions {
  /** One of `TIME_CONTROLS`, or empty for no time limit. */
  timeControl: string;
  onCancel: () => void;
  onPlayComputer: () => void;
  onCreateRoom: () => void;
}

interface OpponentSearchViewProps extends OpponentSearchActions {
  status: SearchStatus;
  waitedMs: number;
  onRetry: () => void;
}

export function OpponentSearchView({
  status,
  waitedMs,
  timeControl,
  onRetry,
  onCancel,
  onPlayComputer,
  onCreateRoom,
}: OpponentSearchViewProps) {
  const { t } = useI18n();
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const isUnavailable = status === 'unavailable';
  const seconds = Math.floor(waitedMs / 1_000);

  // The button that started the search is gone.
  useEffect(() => cancelButtonRef.current?.focus(), []);

  return (
    <div className="enter-fade space-y-6 text-center">
      <div className="space-y-3">
        {isUnavailable
          ? <WifiOff aria-hidden="true" className="mx-auto h-10 w-10 text-[var(--danger)]" />
          : <LoaderCircle aria-hidden="true" className="mx-auto h-10 w-10 text-[var(--accent)] motion-safe:animate-spin" />}
        <p role="status" className="text-lg font-semibold text-[var(--text-primary)]">{t(`search.${status}`)}</p>
        <p className="flex items-center justify-center gap-3 text-sm text-[var(--text-muted)]">
          <span>{timeControl ? timeControl.replace('+', ' + ') : t('lobby.noTimeLimit')}</span>
          {!isUnavailable && (
            <>
              <span aria-hidden="true">·</span>
              <span role="timer" aria-label={t('search.waited')} className="tabular-nums">
                {`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}
              </span>
            </>
          )}
        </p>
      </div>

      <div className={`grid gap-3 ${isUnavailable ? 'grid-cols-2' : ''}`}>
        {isUnavailable && (
          <button
            type="button"
            onClick={onRetry}
            className="button-accent min-h-12 rounded-xl px-4 py-3 font-semibold transition-colors"
          >
            {t('search.retry')}
          </button>
        )}
        <button
          ref={cancelButtonRef}
          type="button"
          onClick={onCancel}
          className="button-neutral min-h-12 rounded-xl px-4 py-3 font-semibold transition-colors"
        >
          {t('common.cancel')}
        </button>
      </div>

      {(isUnavailable || waitedMs >= SLOW_SEARCH_MS) && (
        <div className="enter-fade space-y-3 border-t border-[var(--panel-border)] pt-5">
          {status === 'searching' && (
            <p role="status" className="text-sm leading-relaxed text-[var(--text-muted)]">{t('search.slow')}</p>
          )}
          <div className={`grid gap-3 ${isUnavailable ? '' : 'grid-cols-2'}`}>
            <button
              type="button"
              onClick={onPlayComputer}
              className="button-neutral min-h-12 rounded-xl px-4 py-3 text-sm font-semibold transition-colors"
            >
              {t('search.playComputer')}
            </button>
            {!isUnavailable && (
              <button
                type="button"
                onClick={onCreateRoom}
                className="button-neutral min-h-12 rounded-xl px-4 py-3 text-sm font-semibold transition-colors"
              >
                {t('game.inviteOpponent')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface OpponentSearchProps extends OpponentSearchActions {
  onMatch: (match: MatchFoundPayload) => void;
}

export function OpponentSearch({ onMatch, ...actions }: OpponentSearchProps) {
  const { status, retry } = useMatchmaking(actions.timeControl, onMatch);
  const [startedAt] = useState(() => performance.now());
  const [waitedMs, setWaitedMs] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setWaitedMs(performance.now() - startedAt), 1_000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  return <OpponentSearchView {...actions} status={status} waitedMs={waitedMs} onRetry={retry} />;
}
