import { useI18n } from '../i18n/I18nContext';

const LINE = 'max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-snug';

/** Shows people who have never brought an AI agent what a game with one is like. */
export function AgentGameIntro() {
  const { t } = useI18n();
  return (
    <>
      <p className="text-sm leading-relaxed text-[var(--text-primary)]">{t('agent.intro')}</p>
      <figure aria-label={t('agent.exampleLabel')} className="flex flex-col gap-2 rounded-xl border border-[var(--panel-border)] p-3">
        <figcaption aria-hidden="true" className="text-xs text-[var(--text-muted)]">{t('agent.exampleLabel')}</figcaption>
        <p className={`${LINE} self-end rounded-br-sm bg-[var(--accent)] text-[var(--accent-contrast)]`}>{t('agent.exampleQuestion')}</p>
        <p className={`${LINE} self-start rounded-bl-sm bg-[var(--accent-soft)] text-[var(--text-primary)]`}>{t('agent.exampleAnswer')}</p>
      </figure>
    </>
  );
}
