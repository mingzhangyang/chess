import React, { useEffect, useRef } from 'react';
import { useI18n } from '../i18n/I18nContext';
import type { RoomActionType } from '../../shared/realtimeProtocol';

/** Confirmations of the player's own action, as opposed to requests from the opponent. */
type LocalAction = 'localReset' | 'localResign' | 'localLeave' | 'localStop' | 'localRatingClear';

/** `rematch` is a reset asked for once the game is over. */
type RequestedAction = RoomActionType | 'rematch';

const LOCAL_ACTIONS: Record<LocalAction, { title: string; prompt: string }> = {
  localReset: { title: 'single.resetGame', prompt: 'single.confirmReset' },
  localResign: { title: 'game.resign', prompt: 'game.confirmResign' },
  localLeave: { title: 'game.leaveRoom', prompt: 'game.confirmLeave' },
  localStop: { title: 'agent.stopGame', prompt: 'agent.confirmStop' },
  localRatingClear: { title: 'rating.startOver', prompt: 'rating.confirmStartOver' },
};

const REQUEST_PROMPTS: Record<RequestedAction, string> = {
  undo: 'game.undoRequestPrompt',
  swap: 'game.swapRequestPrompt',
  reset: 'game.resetRequestPrompt',
  rematch: 'game.rematchRequestPrompt',
  draw: 'game.drawRequestPrompt',
};

const isLocalAction = (action: RequestedAction | LocalAction): action is LocalAction => action in LOCAL_ACTIONS;

interface RoomActionDialogProps {
  action: RequestedAction | LocalAction;
  requesterName?: string;
  onRespond: (accept: boolean) => void;
}

export function RoomActionDialog({ action, requesterName, onRespond }: RoomActionDialogProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const declineButtonRef = useRef<HTMLButtonElement>(null);
  const local = isLocalAction(action) ? LOCAL_ACTIONS[action] : null;
  const title = t(local?.title ?? 'game.actionRequestTitle');
  const prompt = isLocalAction(action)
    ? t(LOCAL_ACTIONS[action].prompt)
    : t(REQUEST_PROMPTS[action], { requesterName: requesterName ?? '' });

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    declineButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onRespond(false);
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const focusable: HTMLElement[] = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>('[data-dialog-focusable="true"]') ?? [],
      );
      if (focusable.length === 0) {
        return;
      }
      const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);
      const nextIndex = event.shiftKey
        ? (currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1)
        : (currentIndex + 1) % focusable.length;
      event.preventDefault();
      focusable[nextIndex]?.focus();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus();
    };
  }, [onRespond]);

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="room-action-dialog-title"
        aria-describedby="room-action-dialog-prompt"
        className="surface-panel-strong relative w-full max-w-sm rounded-3xl border border-[var(--panel-border)] p-6 shadow-2xl"
      >
        <h2 id="room-action-dialog-title" className="title-serif mb-3 text-xl font-bold">
          {title}
        </h2>
        <p id="room-action-dialog-prompt" className="mb-6 text-sm text-[var(--text-muted)]">{prompt}</p>
        <div className="grid grid-cols-2 gap-3">
          <button
            ref={declineButtonRef}
            type="button"
            data-dialog-focusable="true"
            onClick={() => onRespond(false)}
            className="button-neutral rounded-xl px-2 py-3 text-sm font-semibold"
          >
            {t(local ? 'common.cancel' : 'game.decline')}
          </button>
          <button
            type="button"
            data-dialog-focusable="true"
            onClick={() => onRespond(true)}
            className="button-accent rounded-xl px-2 py-3 text-sm font-semibold"
          >
            {t(local?.title ?? 'game.approve')}
          </button>
        </div>
      </div>
    </div>
  );
}
