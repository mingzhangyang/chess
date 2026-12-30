import React, { useEffect, useRef, useState } from 'react';
import { Maximize, Mic, MicOff, Minimize, Video, VideoOff } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

const labels = {
  en: { enter: 'Focus mode', exit: 'Exit focus' },
  zh: { enter: '专注模式', exit: '退出专注' },
  fr: { enter: 'Mode concentration', exit: 'Quitter le mode concentration' },
  es: { enter: 'Modo concentración', exit: 'Salir del modo concentración' },
  ja: { enter: '集中モード', exit: '集中モードを終了' },
};

export function useBoardFocus(isDesktop: boolean, menuRef: React.RefObject<HTMLButtonElement | null>) {
  const { language } = useI18n();
  const [focused, setFocused] = useState(false);
  const quickFocusRef = useRef<HTMLButtonElement>(null);
  const entryRef = useRef<HTMLButtonElement>(null);
  const wasFocused = useRef(false);
  useEffect(() => {
    if (wasFocused.current && !focused) {
      const trigger = isDesktop ? entryRef.current : quickFocusRef.current ?? menuRef.current;
      trigger?.focus({ preventScroll: true });
    }
    wasFocused.current = focused;
    if (!focused) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[aria-modal="true"]')) {
        setFocused(false);
      }
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [focused, isDesktop, menuRef]);
  return { focused, setFocused, entryRef, quickFocusRef, focusLabel: labels[language].enter };
}

export function FocusButton({ onClick, entryRef }: { onClick: () => void; entryRef?: React.Ref<HTMLButtonElement> }) {
  const { language } = useI18n();
  return (
    <button type="button" ref={entryRef} onClick={onClick}
      className="button-neutral action-tile">
      <Maximize aria-hidden="true" size={16} />
      {labels[language].enter}
    </button>
  );
}

interface FocusActionsProps {
  onExit: () => void;
  call?: {
    isMicOn: boolean;
    isVideoOn: boolean;
    toggleMic: () => void;
    toggleVideo: () => void;
  };
}

export function FocusActions({ onExit, call }: FocusActionsProps) {
  const { language, t } = useI18n();
  const exit = labels[language].exit;
  return (
    <nav className="focus-actions" aria-label={t('common.mobileActions')}>
      <div>
        <button type="button" autoFocus onClick={onExit} aria-label={exit} title={exit}
          className="button-neutral flex items-center justify-center gap-2 rounded-xl px-3 text-sm font-medium">
          <Minimize aria-hidden="true" size={18} />
          <span>{exit}</span>
        </button>
        {call && <>
          <button type="button" onClick={call.toggleMic} className="button-neutral rounded-xl"
            aria-label={t(call.isMicOn ? 'game.muteMicrophone' : 'game.unmuteMicrophone')}>
            {call.isMicOn ? <Mic aria-hidden="true" size={18} /> : <MicOff aria-hidden="true" size={18} />}
          </button>
          <button type="button" onClick={call.toggleVideo} className="button-neutral rounded-xl"
            aria-label={t(call.isVideoOn ? 'game.turnCameraOff' : 'game.turnCameraOn')}>
            {call.isVideoOn ? <Video aria-hidden="true" size={18} /> : <VideoOff aria-hidden="true" size={18} />}
          </button>
        </>}
      </div>
    </nav>
  );
}
