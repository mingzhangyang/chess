import { ChevronLeft, ChevronRight, CirclePlay, SkipForward } from 'lucide-react';
import type { GameReview } from '../hooks/useGameReview';
import React, { useEffect, useMemo, useRef } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { groupMoveHistory } from '../utils/fenHistoryReplay';

interface MoveHistoryProps {
  moves: readonly string[];
  firstMoveNumber?: number;
  startsWithBlack?: boolean;
  compact?: boolean;
  review?: GameReview;
}

export function ReviewControls({ review }: { review: GameReview }) {
  const { text, index, end, active, go, live } = review;
  if (!end) return null;
  return (
    <div className="flex shrink-0 items-center">
      {[
        { title: text.previous, Icon: ChevronLeft, action: () => go(index - 1), disabled: index === 0, shortcut: 'ArrowLeft' },
        { title: text.next, Icon: ChevronRight, action: () => go(index + 1), disabled: !active, shortcut: 'ArrowRight' },
        { title: text.live, Icon: SkipForward, action: live, disabled: !active, shortcut: 'End' },
        { title: text.replay, Icon: CirclePlay, action: () => go(end - 1, 'move'), disabled: false, shortcut: undefined },
      ].map(({ title, Icon, action, disabled, shortcut }) => (
        <button key={title} type="button" title={title} aria-label={title} aria-keyshortcuts={shortcut}
          onClick={action} disabled={disabled}
          className="flex size-9 items-center justify-center rounded-lg hover:bg-[var(--accent-soft)] disabled:opacity-40">
          <Icon size={17} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

function isHistoryVisible(container: HTMLElement, compact: boolean): boolean {
  return compact ? container.clientWidth > 0 : container.clientHeight > 0;
}

export const MoveHistory = React.memo(function MoveHistory({
  moves,
  firstMoveNumber = 1,
  startsWithBlack = false,
  compact = false,
  review,
}: MoveHistoryProps) {
  const { t } = useI18n();
  const rows = useMemo(
    () => groupMoveHistory(moves, firstMoveNumber, startsWithBlack),
    [moves, firstMoveNumber, startsWithBlack],
  );
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;

    const scrollToLatest = () => {
      if (compact) {
        container.scrollLeft = container.scrollWidth;
        return;
      }
      container.scrollTop = container.scrollHeight;
    };

    scrollToLatest();
    let hidden = !isHistoryVisible(container, compact);
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
        const visible = isHistoryVisible(container, compact);
        if (hidden && visible) scrollToLatest();
        hidden = !visible;
      })
      : null;
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [compact, moves]);

  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !review) return;
    const current = container.querySelector<HTMLElement>('[aria-current="step"]');
    if (container.contains(document.activeElement)) {
      (current ?? container).focus({ preventScroll: true });
    }
    if (!current) {
      container.scrollLeft = container.scrollTop = 0;
      return;
    }
    const bounds = container.getBoundingClientRect();
    const selected = current.getBoundingClientRect();
    if (selected.left < bounds.left || selected.right > bounds.right) {
      container.scrollLeft += selected.left - bounds.left - (bounds.width - selected.width) / 2;
    }
    if (selected.top < bounds.top || selected.bottom > bounds.bottom) {
      container.scrollTop += selected.top - bounds.top;
    }
  }, [review, moves]);

  const moveButton = (san: string, ply: number) => review ? (
    <button type="button" data-ply={ply} onClick={() => review.go(ply)}
      tabIndex={review.index === ply ? 0 : -1}
      aria-current={review.index === ply ? 'step' : undefined}
      className={`rounded-md font-medium hover:bg-[var(--accent-soft)] aria-[current=step]:bg-[var(--accent)] aria-[current=step]:text-[var(--accent-contrast)] ${compact ? 'min-h-8 px-1.5' : ''}`}
    >{san}</button>
  ) : <span>{san}</span>;

  return (
    <section aria-label={t('single.moveHistory')} className={compact
      ? 'move-strip mx-2 mt-1 flex min-h-8 shrink-0 items-center gap-2 overflow-hidden rounded-lg bg-[var(--panel-strong)]/70 px-3 py-1.5 text-xs md:hidden'
      : 'flex min-h-0 w-full flex-1 flex-col'}>
      {compact ? (
        <h2 className={moves.length ? 'sr-only' : 'shrink-0 font-semibold text-[var(--text-muted)]'}>
          {t('single.moveHistory')}
        </h2>
      ) : (
        <div className="mb-1 flex min-h-9 shrink-0 items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('single.moveHistory')}</h2>
          {review && <ReviewControls review={review} />}
        </div>
      )}
      <div
        ref={scrollRef}
        role="log"
        tabIndex={review?.index ? -1 : 0}
        aria-live="off"
        aria-label={t('single.moveHistory')}
        className={compact
          ? 'flex min-w-0 flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]'
          : 'thin-scrollbar min-h-0 flex-1 overflow-y-auto text-sm text-[var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]'}
      >
        {rows.length === 0 ? (
          <span className="text-[var(--text-muted)]">{t('single.noMoves')}</span>
        ) : (
          rows.map((row, index) => {
            const whitePly = index * 2 + (startsWithBlack ? 0 : 1);
            return (
              <span key={row.moveNumber} {...(compact
                ? { className: 'inline-flex shrink-0 items-center gap-1.5 tabular-nums' }
                : { className: 'move-row', 'data-move-row': '' })}>
                <span className="text-[var(--text-muted)]">{row.moveNumber}.</span>
                {row.white
                  ? moveButton(row.white, whitePly)
                  : <span className="text-[var(--text-muted)]">…</span>}
                {row.black && moveButton(row.black, whitePly + 1)}
              </span>
            );
          })
        )}
      </div>
      {compact && review && <ReviewControls review={review} />}
    </section>
  );
});
