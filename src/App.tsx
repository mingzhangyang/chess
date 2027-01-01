import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import Lobby, { type OpponentSearchRequest, type SinglePlayerStart } from './components/Lobby';
import { isMoveSoundEnabled, playMoveSound, setMoveSoundEnabled } from './utils/moveSound';
import { getBrowserStorage, readSavedSinglePlayerGame, type SavedSinglePlayerGame } from './utils/singlePlayerSavedGame';
import { useI18n } from './i18n/I18nContext';
import type { MatchFoundPayload, PlayerColor, TimeControl } from '../shared/realtimeProtocol';
import { parseTimeControl } from './utils/clock';
import { createRoomId } from '../shared/roomId';
import { getTabStorage } from './utils/resumeToken';
import {
  forgetActiveRoom, readActiveRoom, rememberActiveRoom, roomIdFromUrl, withRoom, type ActiveRoom,
} from './utils/roomLink';
import { hasPositionParameter, positionFromUrl, withPosition } from './utils/positionLink';
import { FAMOUS_GAMES, type FamousGame } from './data/famousGames';
import { getFamousPosition } from './data/famousPositions';
import { RatingTestPanel, formatRatingProgress } from './components/RatingTestPanel';
import { useRatingTest } from './hooks/useRatingTest';
import type { RatedGame, RatingTest } from './utils/ratingTest';
import { countOnce, reportVisit } from './utils/usage';
import { LANGUAGE_PATHS, OG_LANGUAGE_TAGS, normalizeLanguageTag } from './i18n/language';

const GameRoom = lazy(() => import('./components/GameRoom'));
const SinglePlayerRoom = lazy(() => import('./components/SinglePlayerRoom'));
const FamousGameRoom = lazy(() => import('./components/FamousGameRoom'));
const FamousGameViewer = lazy(() => import('./components/FamousGameViewer'));
const PositionSetupRoom = lazy(() => import('./components/PositionSetupRoom'));
const APP_THEME_STORAGE_KEY = 'app-theme';
const INSTALL_BANNER_HANDLED_STORAGE_KEY = 'install-banner-handled';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface OpenRoom extends ActiveRoom {
  timeControl?: TimeControl;
  /** The color given by the matchmaker. */
  color?: PlayerColor;
  /** The room was opened to play against the player's own AI agent. */
  bringsAgent?: boolean;
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

export default function App() {
  const { language, setLanguage, t } = useI18n();
  // Only when the page opens: a later change of the language is no new visit.
  useEffect(() => reportVisit(language), []);
  const [invitedRoomId, setInvitedRoomId] = useState(() => roomIdFromUrl(window.location.href));
  // After a reload, go straight back to the room this tab was in.
  const [roomData, setRoomData] = useState<OpenRoom | null>(
    () => readActiveRoom(invitedRoomId, getTabStorage()),
  );
  const [search, setSearch] = useState<OpponentSearchRequest | null>(null);
  // A shared position opens its own page, unless the link is also an invite to a room.
  const [positionSetup, setPositionSetup] = useState<{ fen: string | null; fromLink: boolean; editing: boolean } | null>(
    () => (!invitedRoomId && hasPositionParameter(window.location.href)
      ? { fen: positionFromUrl(window.location.href), fromLink: true, editing: false }
      : null),
  );
  // The last position set up, offered as a starting position against the computer.
  const [customPosition, setCustomPosition] = useState<string | null>(null);
  const [openCustomPosition, setOpenCustomPosition] = useState(false);
  const leavePositionSetup = useCallback(() => {
    window.history.replaceState(window.history.state, '', withPosition(window.location.href, null));
    setPositionSetup(null);
  }, []);
  const playFromPosition = useCallback((fen: string) => {
    leavePositionSetup();
    setCustomPosition(fen);
    setOpenCustomPosition(true);
  }, [leavePositionSetup]);
  const enterRoom = useCallback((room: OpenRoom) => {
    window.history.replaceState(window.history.state, '', withRoom(window.location.href, room.roomId));
    rememberActiveRoom(room, getTabStorage());
    setSearch(null);
    setRoomData(room);
  }, []);
  const enterMatch = useCallback(({ roomId, color }: MatchFoundPayload, { userName, timeControl }: OpponentSearchRequest) => {
    // The player may have looked away while waiting.
    playMoveSound('match-found');
    enterRoom({ roomId, userName, color, timeControl: parseTimeControl(timeControl), matchedTimeControl: timeControl });
  }, [enterRoom]);
  const leaveRoom = useCallback(() => {
    window.history.replaceState(window.history.state, '', withRoom(window.location.href, null));
    forgetActiveRoom(getTabStorage());
    setInvitedRoomId(null);
    setRoomData(null);
  }, []);
  const findNewOpponent = ({ userName, matchedTimeControl = '' }: OpenRoom) => {
    leaveRoom();
    setSearch({ userName, timeControl: matchedTimeControl });
  };
  const [singlePlayerMode, setSinglePlayerMode] = useState<{
    difficulty: string;
    savedGame: SavedSinglePlayerGame | null;
    /** A famous position chosen in the lobby; absent for a standard or resumed game. */
    start?: SinglePlayerStart;
    /** A game of the level test, and its number so that each one gets a new room. */
    rated?: { game: RatedGame; number: number };
  } | null>(null);
  // Re-read whenever the lobby is shown: the room saves after every move.
  const [savedSinglePlayerGame, setSavedSinglePlayerGame] = useState(() => readSavedSinglePlayerGame(getBrowserStorage()));
  const leaveSinglePlayer = useCallback(() => {
    setSavedSinglePlayerGame(readSavedSinglePlayerGame(getBrowserStorage()));
    setSinglePlayerMode(null);
  }, []);
  const [famousGame, setFamousGame] = useState<FamousGame | null>(null);
  // Remember which list to return to after watching or practicing.
  const [famousMode, setFamousMode] = useState<'watch' | 'practice'>('watch');
  // The lobby reopens where the player came from.
  const [openAgent, setOpenAgent] = useState(false);
  const [openFamousGames, setOpenFamousGames] = useState(false);
  const [openFamousPractice, setOpenFamousPractice] = useState(false);
  const [openRatingTest, setOpenRatingTest] = useState(false);
  const openFamousGame = useCallback((game: FamousGame, mode: 'watch' | 'practice') => {
    countOnce(`feature/famous-${mode}`);
    setOpenAgent(false);
    setFamousGame(game);
    setFamousMode(mode);
    setOpenFamousGames(mode === 'watch');
    setOpenFamousPractice(mode === 'practice');
    setOpenRatingTest(false);
  }, []);
  const leaveLobbyTabs = useCallback(() => {
    setOpenAgent(false);
    setOpenCustomPosition(false);
    setOpenFamousGames(false);
    setOpenFamousPractice(false);
    setOpenRatingTest(false);
  }, []);
  const ratingTest = useRatingTest();
  const openRatedGame = (test: RatingTest | null) => {
    if (!test?.current) return;
    leaveLobbyTabs();
    setOpenRatingTest(true);
    setSinglePlayerMode({ difficulty: 'rated', savedGame: null, rated: { game: test.current, number: test.results.length } });
  };
  const [isDark, setIsDark] = useState(() => {
    if (typeof window === 'undefined') {
      return true;
    }
    try {
      const storedTheme = window.localStorage.getItem(APP_THEME_STORAGE_KEY);
      if (storedTheme === 'light') {
        return false;
      }
    } catch {
      // Ignore storage failures in privacy modes.
    }
    return true;
  });
  const [isSoundEnabled, setIsSoundEnabled] = useState(() => isMoveSoundEnabled());
  const [isOnline, setIsOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [isAppInstalled, setIsAppInstalled] = useState(() => isStandaloneMode());
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [hasHandledInstallBanner, setHasHandledInstallBanner] = useState(() => {
    if (typeof window === 'undefined') {
      return false;
    }
    try {
      return window.localStorage.getItem(INSTALL_BANNER_HANDLED_STORAGE_KEY) === 'true';
    } catch {
      // Ignore storage failures in privacy modes.
      return false;
    }
  });
  const baseTitle = t('app.baseTitle');
  const baseDescription = t('app.baseDescription');

  const markInstallBannerHandled = useCallback(() => {
    setHasHandledInstallBanner(true);
    try {
      window.localStorage.setItem(INSTALL_BANNER_HANDLED_STORAGE_KEY, 'true');
    } catch {
      // Ignore persistence failures in privacy modes.
    }
  }, []);

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(APP_THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore persistence failures in privacy modes.
    }
  }, [isDark]);

  useEffect(() => {
    let title = baseTitle;
    let description = baseDescription;

    if (positionSetup) {
      title = `${t('setup.title')} | ${t('lobby.title')}`;
    } else if (roomData) {
      title = roomData.matchedTimeControl === undefined
        ? t('app.roomTitle', { roomId: roomData.roomId })
        : t('app.matchTitle');
      description = t('app.roomDescription', { roomId: roomData.roomId });
    } else if (search) {
      title = `${t('search.searching')} | ${t('lobby.title')}`;
    } else if (singlePlayerMode) {
      const difficultyLabel = t(`difficulty.${singlePlayerMode.difficulty}`);
      title = t('app.aiTitle', { difficulty: difficultyLabel });
      description = t('app.aiDescription', { difficulty: difficultyLabel });
    } else if (famousGame) {
      const name = getFamousPosition(famousGame.id)?.name[language] ?? '';
      title = t('app.famousTitle', { name });
      description = t(famousMode === 'watch' ? 'app.famousWatchDescription' : 'app.famousDescription', { name });
    }

    document.title = title;
    const metaDescription = document.querySelector<HTMLMetaElement>('meta[name=\"description\"]');
    if (metaDescription) {
      metaDescription.content = description;
    }
  }, [positionSetup, roomData, search, singlePlayerMode, famousGame, famousMode, baseTitle, baseDescription, t, language]);

  useEffect(() => {
    const canonicalHref = new URL(LANGUAGE_PATHS[language], window.location.origin).toString();
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical) {
      canonical.href = canonicalHref;
    }

    const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (ogUrl) {
      ogUrl.content = canonicalHref;
    }

    const ogLocale = document.querySelector<HTMLMetaElement>('meta[property="og:locale"]');
    if (ogLocale) {
      ogLocale.content = OG_LANGUAGE_TAGS[language];
    }
  }, [language]);

  useEffect(() => {
    const handleNetworkChange = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', handleNetworkChange);
    window.addEventListener('offline', handleNetworkChange);
    return () => {
      window.removeEventListener('online', handleNetworkChange);
      window.removeEventListener('offline', handleNetworkChange);
    };
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const updateInstallState = () => setIsAppInstalled(isStandaloneMode());
    updateInstallState();

    const handleAppInstalled = () => {
      setIsAppInstalled(true);
      setInstallPromptEvent(null);
      markInstallBannerHandled();
    };

    mediaQuery.addEventListener('change', updateInstallState);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      mediaQuery.removeEventListener('change', updateInstallState);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [markInstallBannerHandled]);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      if (isStandaloneMode() || hasHandledInstallBanner) {
        return;
      }
      setInstallPromptEvent(event as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, [hasHandledInstallBanner]);

  const handleInstallApp = useCallback(async () => {
    markInstallBannerHandled();
    if (!installPromptEvent) {
      return;
    }
    try {
      await installPromptEvent.prompt();
      await installPromptEvent.userChoice;
    } finally {
      setInstallPromptEvent(null);
    }
  }, [installPromptEvent, markInstallBannerHandled]);

  const handleToggleSound = useCallback(() => {
    setIsSoundEnabled((prev) => {
      const next = !prev;
      setMoveSoundEnabled(next);
      return next;
    });
  }, []);

  const handleToggleTheme = useCallback(() => {
    setIsDark((prev) => !prev);
  }, []);

  const handleLanguageChange = useCallback((rawLanguage: string) => {
    const nextLanguage = normalizeLanguageTag(rawLanguage);
    setLanguage(nextLanguage);
    const nextPath = LANGUAGE_PATHS[nextLanguage];
    if (window.location.pathname !== nextPath) {
      window.history.replaceState(window.history.state, '', `${nextPath}${window.location.search}${window.location.hash}`);
    }
  }, [setLanguage]);

  const canInstall = !!installPromptEvent && !isAppInstalled;
  const showInstallBanner = canInstall && !hasHandledInstallBanner && !roomData && !singlePlayerMode && !famousGame && !positionSetup;

  return (
    <div className="app-shell transition-colors duration-300">
      {!isOnline && (
        <div className="fixed left-[calc(1rem+env(safe-area-inset-left))] top-[calc(1rem+env(safe-area-inset-top))] z-50">
          <span className="surface-panel-strong rounded-full px-3 py-1.5 text-xs font-semibold tracking-[0.02em] text-amber-700 dark:text-amber-300">
            {t('app.offline')}
          </span>
        </div>
      )}

      {showInstallBanner && (
        <div className="fixed inset-x-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 mx-auto flex w-auto max-w-md items-center justify-between gap-3 rounded-2xl surface-panel-strong p-3 shadow-2xl">
          <p className="text-xs text-[var(--text-primary)] sm:text-sm">
            {t('app.installBanner')}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={markInstallBannerHandled}
              className="button-neutral rounded-lg px-3 py-1.5 text-xs font-medium sm:text-sm"
            >
              {t('app.later')}
            </button>
            <button
              type="button"
              onClick={() => {
                void handleInstallApp();
              }}
              className="button-accent rounded-lg px-3 py-1.5 text-xs font-semibold sm:text-sm"
            >
              {t('app.install')}
            </button>
          </div>
        </div>
      )}

      <div className="portrait-only-notice" role="status" aria-live="polite">
        <div className="surface-panel-strong rounded-2xl px-6 py-7 text-center">
          <p className="text-lg font-semibold text-[var(--text-primary)]">
            {t('app.portraitNotice.title')}
          </p>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            {t('app.portraitNotice.body')}
          </p>
        </div>
      </div>

      <main className="portrait-app-content relative z-10 min-h-dvh">
        {positionSetup && !roomData && !singlePlayerMode && !famousGame ? (
          <Suspense fallback={<div className="flex min-h-dvh items-center justify-center text-sm text-[var(--text-muted)]">{t('app.loadingPracticeBoard')}</div>}>
            <PositionSetupRoom
              initialFen={positionSetup.fen}
              fromLink={positionSetup.fromLink}
              startEditing={positionSetup.editing}
              onLeave={leavePositionSetup}
              onPlay={playFromPosition}
            />
          </Suspense>
        ) : !roomData && !singlePlayerMode && !famousGame ? (
          <Lobby
            onJoinMultiplayer={(roomId, userName, timeControl) => {
              setOpenAgent(false);
              enterRoom({ roomId, userName, timeControl });
            }}
            onPlayAgent={(userName) => {
              leaveLobbyTabs();
              setOpenAgent(true);
              enterRoom({ roomId: createRoomId(), userName, bringsAgent: true });
            }}
            openAgent={openAgent}
            search={search}
            onSearch={setSearch}
            onMatch={enterMatch}
            invitedRoomId={invitedRoomId}
            onJoinSinglePlayer={(difficulty, start) => {
              leaveLobbyTabs();
              setSinglePlayerMode({ difficulty, savedGame: null, start });
            }}
            onPlayFamousGame={(game) => openFamousGame(game, 'practice')}
            onWatchFamousGame={(game) => openFamousGame(game, 'watch')}
            openFamousGames={openFamousGames}
            openFamousPractice={openFamousPractice}
            openRatingTest={openRatingTest}
            customPosition={customPosition}
            openCustomPosition={openCustomPosition}
            onSetUpPosition={(fen) => {
              // Back from the setup page returns to the vs-computer tab.
              setOpenCustomPosition(true);
              setPositionSetup({ fen, fromLink: false, editing: true });
            }}
            ratingTestPanel={(
              <RatingTestPanel
                test={ratingTest.test}
                onStart={(level) => openRatedGame(ratingTest.start(level))}
                onPlay={() => openRatedGame(ratingTest.play())}
                onClear={ratingTest.clear}
              />
            )}
            savedGame={savedSinglePlayerGame}
            onResumeSinglePlayer={(savedGame) => {
              leaveLobbyTabs();
              setSinglePlayerMode({ difficulty: savedGame.difficulty, savedGame });
            }}
            onLanguageChange={handleLanguageChange}
            hasInstallBanner={showInstallBanner}
            isDark={isDark}
            onToggleTheme={handleToggleTheme}
          />
        ) : roomData ? (
          <Suspense fallback={<div className="flex min-h-dvh items-center justify-center text-sm text-[var(--text-muted)]">{t('app.loadingMatchRoom')}</div>}>
            <GameRoom
              roomId={roomData.roomId}
              userName={roomData.userName}
              timeControl={roomData.timeControl}
              matchedColor={roomData.color}
              bringsAgent={roomData.bringsAgent}
              onNewOpponent={roomData.matchedTimeControl === undefined ? undefined : () => findNewOpponent(roomData)}
              onLeave={leaveRoom}
              isDark={isDark}
              isSoundEnabled={isSoundEnabled}
              onToggleTheme={handleToggleTheme}
              onToggleSound={handleToggleSound}
            />
          </Suspense>
        ) : singlePlayerMode ? (
          <Suspense fallback={<div className="flex min-h-dvh items-center justify-center text-sm text-[var(--text-muted)]">{t('app.loadingPracticeBoard')}</div>}>
            <SinglePlayerRoom
              key={singlePlayerMode.rated?.number}
              difficulty={singlePlayerMode.difficulty}
              rated={singlePlayerMode.rated && {
                game: singlePlayerMode.rated.game,
                onMoves: ratingTest.recordMoves,
                onFinish: ratingTest.finish,
                onNext: () => openRatedGame(ratingTest.play()),
                summary: ratingTest.test ? formatRatingProgress(ratingTest.test, t) : '',
              }}
              savedGame={singlePlayerMode.savedGame}
              position={singlePlayerMode.start?.position}
              customFen={singlePlayerMode.start?.fen}
              initialPlayerColor={singlePlayerMode.start?.playerColor}
              onLeave={leaveSinglePlayer}
              isDark={isDark}
              isSoundEnabled={isSoundEnabled}
              onToggleTheme={handleToggleTheme}
              onToggleSound={handleToggleSound}
            />
          </Suspense>
        ) : famousGame ? (
          <Suspense fallback={<div className="flex min-h-dvh items-center justify-center text-sm text-[var(--text-muted)]">{t('app.loadingPracticeBoard')}</div>}>
            {famousMode === 'watch' ? (
              <FamousGameViewer
                onPractice={() => openFamousGame(famousGame, 'practice')}
                key={famousGame.id}
                game={famousGame}
                onLeave={() => setFamousGame(null)}
                onNext={() => setFamousGame(FAMOUS_GAMES[(FAMOUS_GAMES.indexOf(famousGame) + 1) % FAMOUS_GAMES.length])}
              />
            ) : (
              <FamousGameRoom
                key={famousGame.id}
                game={famousGame}
                onLeave={() => setFamousGame(null)}
                onNext={() => setFamousGame(FAMOUS_GAMES[(FAMOUS_GAMES.indexOf(famousGame) + 1) % FAMOUS_GAMES.length])}
              />
            )}
          </Suspense>
        ) : null}
      </main>
    </div>
  );
}
