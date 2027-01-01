import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import { reportError } from '../utils/errorReporting';
import { getTabStorage } from '../utils/resumeToken';
import { forgetActiveRoom, withRoom } from '../utils/roomLink';
import { FeedbackButton } from './Feedback';

function returnToLobby(): void {
  forgetActiveRoom(getTabStorage());
  window.location.replace(withRoom(window.location.href, null));
}

export function CrashScreen() {
  const { t } = useI18n();
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div role="alert" className="surface-panel w-full max-w-md space-y-6 rounded-2xl p-6 text-center">
        <div className="space-y-2">
          <h1 className="title-serif text-2xl font-semibold text-[var(--text-primary)]">{t('common.crashTitle')}</h1>
          <p className="text-[var(--text-muted)]">{t('common.crashBody')}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={returnToLobby}
            className="button-neutral min-h-11 flex-1 rounded-lg px-4 py-2 text-sm font-semibold"
          >
            {t('common.backToLobby')}
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="button-accent min-h-11 flex-1 rounded-lg px-4 py-2 text-sm font-semibold"
          >
            {t('common.reload')}
          </button>
        </div>
        <FeedbackButton className="min-h-11 text-sm text-[var(--text-muted)] underline underline-offset-4 hover:text-[var(--text-primary)]">
          {t('feedback.report')}
        </FeedbackButton>
      </div>
    </main>
  );
}

interface ErrorBoundaryState {
  failed: boolean;
}

/** Shows a way out instead of a blank page when rendering fails. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    reportError('render-failed', error);
  }

  render() {
    return this.state.failed ? <CrashScreen /> : this.props.children;
  }
}
