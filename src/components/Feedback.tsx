import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  DIAGNOSTIC_FIELDS, FEEDBACK_KINDS, MAX_EMAIL_LENGTH, MAX_FEEDBACK_LENGTH, type Diagnostics, type FeedbackKind,
} from '../../shared/feedback';
import { useI18n } from '../i18n/I18nContext';
import { CONTACT_EMAIL, collectDiagnostics, feedbackMailLink, sendFeedback } from '../utils/feedback';

const EMPTY_DRAFT = { kind: 'bug' as FeedbackKind, text: '', email: '', hasDiagnostics: true };
/** What was written but not sent yet. It stays when the dialog is closed, until the page is. */
let draft = EMPTY_DRAFT;

const LABEL = 'mb-1 block font-semibold text-[var(--text-primary)]';

interface FeedbackFormProps {
  diagnostics: Diagnostics;
  onClose: () => void;
}

export function FeedbackForm({ diagnostics, onClose }: FeedbackFormProps) {
  const { t } = useI18n();
  const id = useId();
  const [form, setForm] = useState(draft);
  const [status, setStatus] = useState<'writing' | 'sending' | 'sent' | 'failed'>('writing');
  const { kind, text, email, hasDiagnostics } = form;
  const change = (part: Partial<typeof EMPTY_DRAFT>) => {
    draft = { ...form, ...part };
    setForm(draft);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === 'sending') return;
    const website = String(new FormData(event.currentTarget).get('website') ?? '');
    setStatus('sending');
    const hasArrived = await sendFeedback({ kind, text, email, website, ...(hasDiagnostics && { diagnostics }) });
    if (hasArrived) draft = EMPTY_DRAFT;
    setStatus(hasArrived ? 'sent' : 'failed');
  };

  if (status === 'sent') {
    return (
      <div className="space-y-5">
        <p id={`${id}-sent`} role="status" className="text-[var(--text-primary)]">{t('feedback.sent')}</p>
        <button type="button" autoFocus onClick={onClose} aria-describedby={`${id}-sent`}
          className="button-accent min-h-11 w-full rounded-xl px-4 py-2 text-sm font-semibold">
          {t('common.close')}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-4 text-sm">
      <fieldset>
        <legend className={LABEL}>{t('feedback.kind')}</legend>
        <div className="grid grid-cols-3 gap-2">
          {FEEDBACK_KINDS.map((option) => (
            <label key={option} className="choice">
              <input type="radio" name="kind" value={option} checked={kind === option} onChange={() => change({ kind: option })} />
              {t(`feedback.kinds.${option}`)}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor={`${id}-text`} className={LABEL}>{t('feedback.text')}</label>
        <textarea id={`${id}-text`} required rows={5} maxLength={MAX_FEEDBACK_LENGTH} value={text}
          onChange={(event) => change({ text: event.target.value })}
          className="input-control block w-full rounded-xl px-3 py-2 text-base" />
      </div>

      <div>
        <label htmlFor={`${id}-email`} className={LABEL}>{t('feedback.email')}</label>
        <input id={`${id}-email`} type="email" autoComplete="email" maxLength={MAX_EMAIL_LENGTH} value={email}
          onChange={(event) => change({ email: event.target.value })} aria-describedby={`${id}-email-help`}
          className="input-control w-full rounded-xl px-3 py-2 text-base" />
        <p id={`${id}-email-help`} className="mt-1 text-xs text-[var(--text-muted)]">{t('feedback.emailHelp')}</p>
      </div>

      {/* A trap: only bots fill this in. */}
      <div aria-hidden="true" className="sr-only">
        <label htmlFor={`${id}-website`}>Website</label>
        <input id={`${id}-website`} name="website" type="text" tabIndex={-1} autoComplete="off" />
      </div>

      <div className="rounded-xl border border-[var(--panel-border)] px-3 pb-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium">
          <input type="checkbox" checked={hasDiagnostics} onChange={(event) => change({ hasDiagnostics: event.target.checked })}
            className="size-4 shrink-0 accent-[var(--accent)]" />
          {t('feedback.include')}
        </label>
        <dl className={`space-y-1 text-xs text-[var(--text-muted)] ${hasDiagnostics ? '' : 'line-through opacity-50'}`}>
          {DIAGNOSTIC_FIELDS.map((field) => (
            <div key={field}>
              <dt className="inline font-semibold">{t(`feedback.details.${field}`)}: </dt>
              <dd className="inline whitespace-pre-wrap [overflow-wrap:anywhere]">{diagnostics[field] || t('feedback.noErrors')}</dd>
            </div>
          ))}
        </dl>
      </div>

      {status === 'failed' && (
        <p role="alert" className="rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[var(--text-primary)]">
          {t('feedback.failed')}{' '}
          <a href={feedbackMailLink({ kind, text, ...(hasDiagnostics && { diagnostics }) })} className="font-semibold underline">
            {t('feedback.byMail', { address: CONTACT_EMAIL })}
          </a>
        </p>
      )}

      <button type="submit" aria-disabled={status === 'sending'} className="button-accent min-h-11 w-full rounded-xl px-4 py-2 text-sm font-semibold">
        {t(status === 'sending' ? 'feedback.sending' : 'feedback.send')}
      </button>
    </form>
  );
}

function FeedbackDialog({ diagnostics, onClosed }: { diagnostics: Diagnostics; onClosed: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  // Closing the element gives the focus back to the button. Then it can go.
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClosed}
      // The room behind it reacts to keys too, such as the arrows.
      onKeyDown={(event) => event.stopPropagation()}
      className="surface-panel-strong m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-[var(--panel-border)] p-5 text-[var(--text-primary)] shadow-2xl backdrop:bg-slate-900/60"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={titleId} className="title-serif text-xl font-semibold">{t('feedback.title')}</h2>
        <button type="button" onClick={close} className="icon-button shrink-0" title={t('common.close')} aria-label={t('common.close')}>
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <FeedbackForm diagnostics={diagnostics} onClose={close} />
    </dialog>
  );
}

/** Opens the form for feedback, wherever it stands. */
export function FeedbackButton({ className, title, children }: { className?: string; title?: string; children: ReactNode }) {
  const { language } = useI18n();
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  return (
    <>
      <button type="button" title={title} onClick={() => setDiagnostics(collectDiagnostics(language))} className={className}>
        {children}
      </button>
      {diagnostics && createPortal(
        <FeedbackDialog diagnostics={diagnostics} onClosed={() => setDiagnostics(null)} />,
        document.body,
      )}
    </>
  );
}
