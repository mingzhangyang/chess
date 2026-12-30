import React from 'react';
import { Video, Mic, MicOff, VideoOff } from 'lucide-react';
import { useI18n } from '../../i18n/I18nContext';

interface MediaPanelProps {
  remoteStream: MediaStream | null;
  remoteVideoRef: React.RefObject<HTMLVideoElement | null>;
  localVideoRef: React.RefObject<HTMLVideoElement | null>;
  opponentName: string;
  isOpponentPresent: boolean;
  isOpponentBlocked: boolean;
  userName: string;
  mobilePrimaryView: 'opponent' | 'self';
  canEnableMedia: boolean;
  isMediaEnabled: boolean;
  isMicOn: boolean;
  isVideoOn: boolean;
  onTogglePrimaryView: () => void;
  onToggleMic: () => void;
  onToggleVideo: () => void;
  onEnableMedia: () => void;
}

const TILE = 'relative aspect-video max-h-28 flex-1 overflow-hidden rounded-xl md:max-h-none border border-slate-700/30 bg-slate-950 shadow-inner';
const TILE_NAME = 'absolute bottom-1 left-1 rounded bg-black/50 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm sm:bottom-2 sm:left-2';

const toggleClass = (isOn: boolean) => `inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg p-2 backdrop-blur-sm transition-colors ${isOn ? 'bg-black/50 text-white hover:bg-black/70' : 'bg-red-500/80 text-white hover:bg-red-500'}`;

export const MediaPanel = React.memo(function MediaPanel({
  remoteStream,
  remoteVideoRef,
  localVideoRef,
  opponentName,
  isOpponentPresent,
  isOpponentBlocked,
  userName,
  mobilePrimaryView,
  canEnableMedia,
  isMediaEnabled,
  isMicOn,
  isVideoOn,
  onTogglePrimaryView,
  onToggleMic,
  onToggleVideo,
  onEnableMedia,
}: MediaPanelProps) {
  const { t } = useI18n();

  // The opponent's picture needs this player's camera too, so there is nothing to show yet.
  if (!isMediaEnabled) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--panel-border)] px-3 py-1 text-xs text-[var(--text-muted)] md:px-5 md:py-3 md:text-sm">
        <VideoOff aria-hidden="true" className="h-4 w-4 shrink-0" />
        <p className="min-w-0 flex-1">{t(isOpponentBlocked ? 'game.blocked' : 'game.mediaDisabled')}</p>
        {!isOpponentBlocked && (
          <button
            type="button"
            onClick={onEnableMedia}
            disabled={!canEnableMedia}
            className="button-neutral min-h-11 shrink-0 rounded-lg px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45"
            title={t('game.enableMedia')}
            aria-label={t('game.enableMedia')}
          >
            {t('game.enable')}
          </button>
        )}
      </div>
    );
  }

  const isOpponentPrimary = mobilePrimaryView === 'opponent';
  const toggles = (
    <>
      <button
        type="button"
        onClick={onToggleMic}
        className={toggleClass(isMicOn)}
        aria-label={isMicOn ? t('game.muteMicrophone') : t('game.unmuteMicrophone')}
        aria-pressed={isMicOn}
      >
        {isMicOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
      </button>
      <button
        type="button"
        onClick={onToggleVideo}
        className={toggleClass(isVideoOn)}
        aria-label={isVideoOn ? t('game.turnCameraOff') : t('game.turnCameraOn')}
        aria-pressed={isVideoOn}
      >
        {isVideoOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
      </button>
    </>
  );

  return (
    <div className="shrink-0 border-b border-[var(--panel-border)] px-2 py-1 md:p-4">
      <div className="mb-1 flex items-center justify-between px-1 md:hidden">
        <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
          {isOpponentPrimary ? t('game.showingOpponent', { opponentName }) : t('game.showingYou', { userName })}
        </span>
        <button
          type="button"
          onClick={onTogglePrimaryView}
          className="button-neutral rounded-md px-2 py-1 text-xs font-semibold uppercase tracking-[0.08em]"
          title={t('game.switchMainVideo')}
          aria-label={t('game.switchMainVideo')}
        >
          {isOpponentPrimary ? t('game.showMe') : t('game.showOpponent')}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2">
        <div className={`${TILE} ${isOpponentPrimary ? '' : 'hidden md:block'}`}>
          {remoteStream ? (
            <video ref={remoteVideoRef} autoPlay playsInline className="h-full w-full object-cover" />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center p-2 text-center text-xs text-slate-400 md:text-sm">
              {t(isOpponentBlocked ? 'game.blocked' : isOpponentPresent ? 'game.opponentNoVideo' : 'game.waitingOpponent')}
            </div>
          )}
          <div className={TILE_NAME}>{opponentName}</div>
          <div className="absolute bottom-1 right-1 flex gap-1 md:hidden">{toggles}</div>
        </div>

        <div className={`${TILE} ${isOpponentPrimary ? 'hidden md:block' : ''}`}>
          <video ref={localVideoRef} autoPlay playsInline muted className="h-full w-full scale-x-[-1] transform object-cover" />
          <div className={TILE_NAME}>{t('game.youLabel', { userName })}</div>
          <div className="absolute bottom-1 right-1 flex gap-1 md:bottom-2 md:right-2">{toggles}</div>
        </div>
      </div>
    </div>
  );
});
