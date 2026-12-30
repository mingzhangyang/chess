import { useState } from 'react';
import { Play } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import {
  FIRST_ESTIMATE_GAMES,
  SELF_LEVELS,
  describeEstimate,
  type RatedScore,
  type RatingTest,
  type SelfLevel,
  type ShownEstimate,
} from '../utils/ratingTest';
import { RoomActionDialog } from './RoomActionDialog';

type Translate = (key: string, params?: Record<string, string | number>) => string;

const SHOWN_RESULTS = 12;
const RESULT_KEYS: Record<RatedScore, string> = { 0: 'loss', 0.5: 'draw', 1: 'win' };

const formatRange = ({ kind, low, high }: ShownEstimate, t: Translate): string => t(`rating.${kind}`, { low, high });

/** Where the test stands, in one line. */
export function formatRatingProgress(test: RatingTest, t: Translate): string {
  const games = test.results.length;
  const estimate = describeEstimate(test);
  return estimate
    ? `${t('rating.yourLevel')}: ${formatRange(estimate, t)} (${t('rating.confidence', { games })})`
    : t('rating.progress', { games, count: FIRST_ESTIMATE_GAMES });
}

interface RatingTestPanelProps {
  test: RatingTest | null;
  onStart: (level: SelfLevel) => void;
  onPlay: () => void;
  onClear: () => void;
}

/** The lobby page of the level test: start it, continue it, and see the result so far. */
export function RatingTestPanel({ test, onStart, onPlay, onClear }: RatingTestPanelProps) {
  const { t } = useI18n();
  const [level, setLevel] = useState<SelfLevel>('casual');
  const [clearRequested, setClearRequested] = useState(false);
  // The rated engine needs shared memory, and no other engine has a known rating.
  const supported = typeof window === 'undefined' || window.crossOriginIsolated;
  const estimate = test && describeEstimate(test);
  const muted = 'text-sm leading-relaxed text-[var(--text-muted)]';

  return (
    <div className="space-y-4">
      {!test ? (
        <>
          <p className={muted}>{t('rating.intro', { count: FIRST_ESTIMATE_GAMES })}</p>
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-[var(--text-primary)]">{t('rating.selfLevel')}</legend>
            <div className="space-y-2">
              {SELF_LEVELS.map((value) => (
                <label key={value} className="button-neutral flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-medium">
                  <input
                    type="radio"
                    name="self-level"
                    value={value}
                    checked={level === value}
                    onChange={() => setLevel(value)}
                    className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  {t(`rating.level.${value}`)}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <>
          <section aria-label={t('rating.tab')} className="rounded-2xl bg-[var(--accent-soft)] px-4 py-4 text-center">
            {estimate ? (
              <>
                <p className="text-sm font-medium text-[var(--text-muted)]">{t('rating.yourLevel')}</p>
                <p className="title-serif my-1 text-3xl font-bold tabular-nums text-[var(--text-primary)]">{formatRange(estimate, t)}</p>
                <p className="text-sm text-[var(--text-muted)]">{t('rating.confidence', { games: test.results.length })}</p>
              </>
            ) : (
              <p className="font-semibold text-[var(--text-primary)]">{formatRatingProgress(test, t)}</p>
            )}
          </section>
          {estimate && <p className={muted}>{t('rating.more')} {t('rating.note')}</p>}
          {test.results.length > 0 && (
            <div>
              <h2 className="mb-2 text-sm font-medium text-[var(--text-primary)]">{t('rating.recent')}</h2>
              <ol className="flex flex-wrap gap-2">
                {test.results.slice(-SHOWN_RESULTS).map(({ opponent, score }, index) => (
                  <li key={index} className="rounded-lg bg-[var(--panel-strong)] px-2.5 py-1 text-xs font-medium tabular-nums text-[var(--text-primary)]">
                    {opponent} · {t(`rating.${RESULT_KEYS[score]}`)}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}

      <p className="text-xs leading-relaxed text-[var(--text-muted)]">{t('rating.rules')}</p>
      {!supported && <p role="alert" className="text-sm text-[var(--danger)]">{t('rating.unsupported')}</p>}
      <button
        type="button"
        disabled={!supported}
        onClick={() => (test ? onPlay() : onStart(level))}
        className="button-accent flex w-full min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <Play aria-hidden="true" className="h-5 w-5" />
        {t(!test ? 'rating.start' : test.current ? 'rating.continue' : 'famous.nextGame')}
      </button>
      {test && (
        <button
          type="button"
          onClick={() => setClearRequested(true)}
          className="button-neutral w-full min-h-11 rounded-xl px-4 py-2 text-sm font-medium transition-colors"
        >
          {t('rating.startOver')}
        </button>
      )}
      {clearRequested && (
        <RoomActionDialog
          action="localRatingClear"
          onRespond={(accept) => {
            setClearRequested(false);
            if (accept) onClear();
          }}
        />
      )}
    </div>
  );
}
