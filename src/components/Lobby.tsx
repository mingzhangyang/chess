import React, { lazy, Suspense, useRef, useState } from 'react';
import { BookOpen, Bot, ChevronDown, Cpu, History, LayoutGrid, Moon, Play, Sun, UserSearch, Users } from 'lucide-react';
import { LANGUAGE_OPTIONS, useI18n } from '../i18n/I18nContext';
import { PRIVACY_PATHS } from '../i18n/language';
import { TIME_CONTROLS, type MatchFoundPayload, type TimeControl } from '../../shared/realtimeProtocol';
import { parseTimeControl } from '../utils/clock';
import { AgentGameIntro } from './AgentGameIntro';
import { DifficultyLadder } from './DifficultyLadder';
import { FamousGameList } from './FamousGameList';
import { FeedbackButton } from './Feedback';
import { MiniBoard } from './MiniBoard';
import { OpponentSearch } from './OpponentSearch';
import { useBoardAppearance } from '../hooks/useBoardAppearance';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { readPlayerName, storePlayerName } from '../utils/playerName';
import { createRoomId, isValidRoomId } from '../../shared/roomId';
import { getBrowserStorage, getSavedGameMoveNumber, type SavedSinglePlayerGame } from '../utils/singlePlayerSavedGame';
import type { FamousGame } from '../data/famousGames';
import { readFamousProgress } from '../utils/famousProgress';
import { famousGameLength } from '../utils/famousGameLength';
import {
  FAMOUS_POSITIONS,
  FAMOUS_POSITION_CATEGORIES,
  getFamousPosition,
  type FamousPosition,
} from '../data/famousPositions';

// Only wide screens have room for the board, so phones never load it.
const LobbyShowcase = lazy(() => import('./LobbyShowcase'));

/** A famous position, or one the player set up, to play from, and the side the player takes. */
export interface SinglePlayerStart {
  position?: FamousPosition;
  /** A position the player set up or opened from a link, when there is no famous one. */
  fen?: string;
  playerColor: 'w' | 'b';
}

const sideToMove = (fen: string): 'w' | 'b' => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

/** A player looking for a random opponent. */
export interface OpponentSearchRequest {
  userName: string;
  /** One of `TIME_CONTROLS`, or empty for no time limit. */
  timeControl: string;
}

const startButton = 'flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center text-sm font-semibold leading-tight transition-all duration-200 sm:flex-row sm:gap-2 sm:px-4 sm:text-base';

interface LobbyProps {
  onJoinMultiplayer: (roomId: string, userName: string, timeControl?: TimeControl) => void;
  /** Open a room and invite the player's own AI agent to it. */
  onPlayAgent?: (userName: string) => void;
  /** Set while looking for a random opponent. */
  search?: OpponentSearchRequest | null;
  onSearch: (search: OpponentSearchRequest | null) => void;
  onMatch: (match: MatchFoundPayload, search: OpponentSearchRequest) => void;
  /** The room from an invite link. */
  invitedRoomId?: string | null;
  onJoinSinglePlayer: (difficulty: string, start?: SinglePlayerStart) => void;
  /** Practice a famous game: find the moves that were played. */
  onPlayFamousGame: (game: FamousGame) => void;
  /** Watch a famous game move by move. */
  onWatchFamousGame: (game: FamousGame) => void;
  /** Open on the AI agent tab, for example after leaving a game with one. */
  openAgent?: boolean;
  /** Open on the famous games tab, for example after leaving one. */
  openFamousGames?: boolean;
  /** Open on famous game practice in the vs-computer tab, for example after leaving one. */
  openFamousPractice?: boolean;
  /** The level test, shown under its own button in the vs-computer tab. */
  ratingTestPanel?: React.ReactNode;
  /** Open on the level test, for example after leaving one of its games. */
  openRatingTest?: boolean;
  /** A position the player set up, offered as a starting position. */
  customPosition?: string | null;
  /** Open on the vs-computer tab, with that position chosen if there is one. */
  openCustomPosition?: boolean;
  /** Open the page for setting up a position, starting from `fen` or the standard position. */
  onSetUpPosition?: (fen: string | null) => void;
  onLanguageChange: (language: string) => void;
  hasInstallBanner?: boolean;
  savedGame?: SavedSinglePlayerGame | null;
  onResumeSinglePlayer?: (savedGame: SavedSinglePlayerGame) => void;
  isDark?: boolean;
  onToggleTheme?: () => void;
}

export default function Lobby({
  onJoinMultiplayer,
  onPlayAgent,
  search = null,
  onSearch,
  onMatch,
  invitedRoomId = null,
  onJoinSinglePlayer,
  onPlayFamousGame,
  onWatchFamousGame,
  openAgent = false,
  openFamousGames = false,
  openFamousPractice = false,
  ratingTestPanel,
  openRatingTest = false,
  customPosition = null,
  openCustomPosition = false,
  onSetUpPosition,
  onLanguageChange,
  hasInstallBanner = false,
  savedGame = null,
  onResumeSinglePlayer,
  isDark = false,
  onToggleTheme,
}: LobbyProps) {
  const { t, language } = useI18n();
  // Open on the vs-computer tab when there is a game to continue.
  const [mode, setMode] = useState<'multi' | 'agent' | 'single' | 'famous'>(() => {
    if (openAgent && !invitedRoomId && !search) return 'agent';
    if (openFamousGames) return 'famous';
    if (openFamousPractice || openRatingTest || openCustomPosition) return 'single';
    return savedGame && !invitedRoomId && !search ? 'single' : 'multi';
  });
  // The vs-computer tab plays a game, tests the player's level, or practices finding the moves of a famous game.
  const [singleMode, setSingleMode] = useState<'game' | 'rating' | 'practice'>(
    openRatingTest ? 'rating' : openFamousPractice ? 'practice' : 'game',
  );
  const [famousProgress] = useState(() => readFamousProgress(getBrowserStorage()));
  const [userName, setUserName] = useState(() => search?.userName ?? readPlayerName());
  const [roomId, setRoomId] = useState(invitedRoomId ?? '');
  const [isJoining, setIsJoining] = useState(!!invitedRoomId);
  const formRef = useRef<HTMLFormElement>(null);
  const [timeControl, setTimeControl] = useState(search?.timeControl ?? '');
  const [difficulty, setDifficulty] = useState('easy');
  const [positionId, setPositionId] = useState(openCustomPosition && customPosition ? 'custom' : '');
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>(() => (openCustomPosition && customPosition ? sideToMove(customPosition) : 'w'));
  const [validateLength, setValidateLength] = useState(false);
  const roomIdError = /[^A-Z0-9_-]/i.test(roomId) || (validateLength && !isValidRoomId(roomId));
  const { palette } = useBoardAppearance();
  const hasShowcase = useMediaQuery('(min-width: 1024px)');
  // The famous game under the pointer or focus, drawn large beside the list.
  const [previewed, setPreviewed] = useState<FamousPosition>();

  const handleJoinMulti = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedName = userName.trim();
    const normalizedRoomId = roomId.trim().toUpperCase();

    if (isJoining && !isValidRoomId(normalizedRoomId)) {
      setValidateLength(true);
      return;
    }

    setValidateLength(false);
    storePlayerName(normalizedName);
    if (isJoining) {
      onJoinMultiplayer(normalizedRoomId, normalizedName);
    } else {
      onJoinMultiplayer(createRoomId(), normalizedName, parseTimeControl(timeControl));
    }
  };

  const handlePlayAgent = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedName = userName.trim();
    storePlayerName(normalizedName);
    onPlayAgent?.(normalizedName);
  };

  const toggleJoining = () => {
    setIsJoining(!isJoining);
    setRoomId('');
    setValidateLength(false);
  };

  const findOpponent = () => {
    // The browser points out a missing name, as it does for the submit button.
    if (!formRef.current?.reportValidity()) return;
    const normalizedName = userName.trim();
    storePlayerName(normalizedName);
    onSearch({ userName: normalizedName, timeControl });
  };

  const selectedPosition = getFamousPosition(positionId);
  const selectedCustom = positionId === 'custom' ? customPosition : null;
  const savedPosition = savedGame ? getFamousPosition(savedGame.positionId) : undefined;

  const handlePositionChange = (id: string) => {
    setPositionId(id);
    const position = getFamousPosition(id);
    // Default to the side the position is set up for; the player may switch.
    if (position) setPlayerColor(position.playerColor);
    else if (id === 'custom' && customPosition) setPlayerColor(sideToMove(customPosition));
  };

  const handleJoinSingle = (e: React.FormEvent) => {
    e.preventDefault();
    onJoinSinglePlayer(difficulty, selectedPosition ? { position: selectedPosition, playerColor }
      : selectedCustom ? { fen: selectedCustom, playerColor } : undefined);
  };

  const listsFamousGames = mode === 'famous' || (mode === 'single' && singleMode === 'practice');
  const showcased = search || mode === 'multi' || mode === 'agent' ? undefined
    : listsFamousGames ? previewed
      : singleMode === 'game' && selectedPosition ? { ...selectedPosition, playerColor } : undefined;

  const singleModeSwitch = (
    <div className="segmented">
      {([
        { value: 'game', label: t('famous.playGame') },
        { value: 'rating', label: t('rating.tab') },
        { value: 'practice', label: t('famous.practiceTab') },
      ] as const).map(({ value, label }) => (
        <button key={value} type="button" onClick={() => { setSingleMode(value); setPreviewed(undefined); }} aria-pressed={singleMode === value}>
          {label}
        </button>
      ))}
    </div>
  );

  const nameField = (
    <div>
      <label htmlFor="userName" className="field-label">
        {t('lobby.yourName')}
      </label>
      <input
        id="userName"
        type="text"
        required
        pattern=".*\S.*"
        maxLength={32}
        autoComplete="nickname"
        value={userName}
        onChange={(e) => setUserName(e.target.value)}
        className="input-control w-full rounded-xl px-4 py-3 transition-colors"
        placeholder={t('lobby.enterYourName')}
      />
    </div>
  );

  return (
    <div className="lobby">
      <div className={`lobby-panel ${hasInstallBanner ? 'pb-32' : ''}`}>
        <header className="enter-fade">
          <div className="flex items-center gap-3">
            <img
              src="/logo.svg"
              alt={t('lobby.logoAlt')}
              width={48}
              height={48}
              className="lobby-logo shrink-0 rounded-xl"
            />
            <h1 className="lobby-title title-serif font-bold leading-tight">{t('lobby.title')}</h1>
          </div>
          <p className="lobby-subtitle mt-2 text-sm leading-relaxed text-[var(--text-muted)] sm:mt-3 sm:text-base">
            {t('lobby.subtitle')}
          </p>
        </header>

        {!search && (
          <div className="enter-fade enter-delay-1 lobby-tabs">
            {([
              { value: 'multi', Icon: Users, label: t('lobby.playOnline') },
              { value: 'agent', Icon: Bot, label: t('agent.tab') },
              { value: 'single', Icon: Cpu, label: t('lobby.vsComputer') },
              { value: 'famous', Icon: BookOpen, label: t('famous.gamesTab') },
            ] as const).map(({ value, Icon, label }) => (
              <button key={value} type="button" onClick={() => { setMode(value); setPreviewed(undefined); }} aria-pressed={mode === value}>
                <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                {label}
              </button>
            ))}
          </div>
        )}

        {search ? (
          <OpponentSearch
            timeControl={search.timeControl}
            onMatch={(match) => onMatch(match, search)}
            onCancel={() => onSearch(null)}
            onPlayComputer={() => {
              onSearch(null);
              setMode('single');
              setSingleMode('game');
            }}
            onCreateRoom={() => onJoinMultiplayer(createRoomId(), search.userName, parseTimeControl(search.timeControl))}
          />
        ) : mode === 'multi' ? (
          <form ref={formRef} onSubmit={handleJoinMulti} className="online-form enter-fade enter-delay-2">
            {isJoining && invitedRoomId && roomId === invitedRoomId && (
              <p role="status" className="rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-medium text-[var(--text-primary)] [overflow-wrap:anywhere]">
                {t('lobby.invited', { roomId: invitedRoomId })}
              </p>
            )}
            {nameField}

            {isJoining ? (
              <>
                <div>
                  <label htmlFor="roomId" className="field-label">
                    {t('lobby.roomId')}
                  </label>
                  <input
                    // An invite has filled it in and needs a name instead.
                    autoFocus={roomId !== invitedRoomId}
                    id="roomId"
                    type="text"
                    required
                    maxLength={32}
                    pattern="[A-Za-z0-9_\-]{10,32}"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    value={roomId}
                    onChange={(e) => {
                      setRoomId(e.target.value.toUpperCase());
                      setValidateLength(false);
                    }}
                    onBlur={() => setValidateLength(!!roomId)}
                    onInvalid={() => setValidateLength(true)}
                    className="input-control w-full rounded-xl px-4 py-3 uppercase transition-colors"
                    aria-invalid={roomIdError}
                    aria-describedby="room-id-help"
                  />
                  <p id="room-id-help" role={roomIdError ? 'alert' : undefined}
                    className={`mt-2 text-sm ${roomIdError ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}>
                    {t('lobby.invalidRoomId')}
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={roomIdError}
                  className="button-accent flex w-full min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play className="w-5 h-5" />
                  {t('lobby.joinRoom')}
                </button>
              </>
            ) : (
              <>
                <fieldset aria-describedby="time-control-help">
                  <legend className="field-label">{t('lobby.timeControl')}</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {['', ...TIME_CONTROLS].map((option) => (
                      <label key={option} className="choice tabular-nums">
                        <input
                          type="radio"
                          name="time-control"
                          value={option}
                          checked={timeControl === option}
                          onChange={() => setTimeControl(option)}
                        />
                        {option ? option.replace('+', ' + ') : t('lobby.noTimeLimit')}
                      </label>
                    ))}
                  </div>
                  <p id="time-control-help" className="field-help">{t('lobby.timeControlHelp')}</p>
                </fieldset>

                <div>
                  <div className="grid grid-cols-2 gap-3">
                    <button type="submit" aria-describedby="start-help" className={`button-accent ${startButton}`}>
                      <Play aria-hidden="true" className="h-5 w-5 shrink-0" />
                      {t('lobby.createRoom')}
                    </button>
                    <button type="button" onClick={findOpponent} aria-describedby="start-help" className={`button-neutral ${startButton}`}>
                      <UserSearch aria-hidden="true" className="h-5 w-5 shrink-0" />
                      {t('lobby.findOpponent')}
                    </button>
                  </div>
                  <p id="start-help" className="field-help">{t('lobby.startHelp')}</p>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={toggleJoining}
              className="mx-auto flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
            >
              {t(isJoining ? 'lobby.startNew' : 'lobby.haveRoomId')}
            </button>
          </form>
        ) : mode === 'agent' ? (
          <form onSubmit={handlePlayAgent} className="online-form enter-fade enter-delay-2">
            <AgentGameIntro />
            {nameField}
            <div>
              <button
                type="submit"
                aria-describedby="agent-help"
                className="button-accent flex w-full min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold transition-all duration-200"
              >
                <Bot aria-hidden="true" className="h-5 w-5 shrink-0" />
                {t('agent.start')}
              </button>
              <p id="agent-help" className="field-help">{t('agent.startHelp')}</p>
            </div>
          </form>
        ) : mode === 'famous' ? (
          <div className="enter-fade enter-delay-2 space-y-4">
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">{t('famous.gamesIntro')}</p>
            <FamousGameList
              kind="watch"
              detail={(game) => t('famous.gameLength', { count: famousGameLength(game) })}
              onSelect={onWatchFamousGame}
              onPreview={setPreviewed}
            />
          </div>
        ) : singleMode === 'rating' ? (
          <div className="enter-fade enter-delay-2 space-y-4">
            {singleModeSwitch}
            {ratingTestPanel}
          </div>
        ) : singleMode === 'practice' ? (
          <div className="enter-fade enter-delay-2 space-y-4">
            {singleModeSwitch}
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">{t('famous.practiceIntro')}</p>
            <FamousGameList
              kind="practice"
              detail={(game) => {
                const score = famousProgress[game.id];
                return score === undefined
                  ? t('famous.movesToFind', { count: game.guesses })
                  : t('famous.bestScore', { score, count: game.guesses });
              }}
              isFinished={(game) => famousProgress[game.id] !== undefined}
              onSelect={onPlayFamousGame}
              onPreview={setPreviewed}
            />
          </div>
        ) : (
          <form onSubmit={handleJoinSingle} className="computer-form enter-fade enter-delay-2">
            {singleModeSwitch}
            <div>
              <div className="position-header">
                <label htmlFor="famous-position" className="field-label">
                  {t('famous.title')}
                </label>
                {onSetUpPosition && (
                  <button
                    type="button"
                    onClick={() => onSetUpPosition(selectedCustom)}
                    className="flex min-h-11 items-center gap-2 rounded-lg px-1 text-sm font-semibold text-[var(--accent)] underline-offset-4 hover:underline"
                  >
                    <LayoutGrid aria-hidden="true" className="h-4 w-4 shrink-0" />
                    {t(selectedCustom ? 'setup.edit' : 'setup.setUp')}
                  </button>
                )}
              </div>
              <div className="relative">
                <select
                  id="famous-position"
                  value={positionId}
                  onChange={(e) => handlePositionChange(e.target.value)}
                  className="input-control w-full appearance-none rounded-xl py-3 pl-4 pr-12 transition-colors"
                >
                  <option value="">{t('famous.standardGame')}</option>
                  {customPosition && <option value="custom">{t('setup.custom')}</option>}
                  {FAMOUS_POSITION_CATEGORIES.map((category) => (
                    <optgroup key={category} label={t(`famous.category.${category}`)}>
                      {FAMOUS_POSITIONS.filter((position) => position.category === category).map((position) => (
                        <option key={position.id} value={position.id}>{position.name[language]}</option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                />
              </div>
              {/* A wide screen shows both beside the lobby. */}
              {selectedPosition && !hasShowcase && (
                <div className="mt-3 flex items-center gap-3" data-board-theme={palette}>
                  <MiniBoard fen={selectedPosition.fen} bottom={playerColor} className="size-28" />
                  <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--text-muted)]">
                    <strong className="font-semibold text-[var(--text-primary)]">{t('famous.goalLabel')}:</strong>{' '}
                    {selectedPosition.goal[language]}
                  </p>
                </div>
              )}
              {selectedCustom && (
                <div className="mt-3 flex items-center gap-3" data-board-theme={palette}>
                  <MiniBoard fen={selectedCustom} bottom={playerColor} className="size-28" />
                  <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--text-muted)]">
                    {t('common.sideToMove', { side: t(sideToMove(selectedCustom) === 'w' ? 'common.white' : 'common.black') })}
                  </p>
                </div>
              )}
            </div>

            {(selectedPosition || selectedCustom) && (
              <div role="group" aria-labelledby="famous-play-as">
                <span id="famous-play-as" className="field-label">
                  {t('famous.playAs')}
                </span>
                <div className="segmented">
                  <button
                    type="button"
                    onClick={() => setPlayerColor('w')}
                    aria-pressed={playerColor === 'w'}
                  >
                    {t('common.white')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlayerColor('b')}
                    aria-pressed={playerColor === 'b'}
                  >
                    {t('common.black')}
                  </button>
                </div>
              </div>
            )}

            <DifficultyLadder value={difficulty} onChange={setDifficulty} />

            {savedGame && onResumeSinglePlayer && (
              <button
                type="button"
                onClick={() => onResumeSinglePlayer(savedGame)}
                className="button-accent flex w-full min-h-12 items-center justify-center gap-3 rounded-xl px-4 py-3 transition-all duration-200"
              >
                <History aria-hidden="true" className="h-5 w-5 shrink-0" />
                <span className="flex flex-col items-start text-left leading-tight">
                  <span className="font-semibold">{t('lobby.resumeGame')}</span>
                  <span className="text-xs opacity-85">
                    {t(savedPosition ? 'famous.resumeDetail' : 'lobby.resumeGameDetail', {
                      difficulty: t(`difficulty.${savedGame.difficulty}`),
                      moveNumber: getSavedGameMoveNumber(savedGame),
                      position: savedPosition?.name[language] ?? '',
                    })}
                  </span>
                </span>
              </button>
            )}

            <button
              type="submit"
              className={`${savedGame && onResumeSinglePlayer ? 'button-neutral' : 'button-accent'} flex w-full min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold transition-all duration-200`}
            >
              <Play className="w-5 h-5" />
              {t('lobby.startGame')}
            </button>
          </form>
        )}

        <div className="lobby-footer flex flex-wrap items-center gap-x-4 gap-y-1">
          <a href={PRIVACY_PATHS[language]}>
            {t('lobby.privacyPolicy')}
          </a>
          <a href="/third-party-notices.txt">
            {t('lobby.licenses')}
          </a>
          <FeedbackButton>{t('feedback.report')}</FeedbackButton>
          <div className="flex items-center gap-2 sm:ml-auto">
            <label htmlFor="language-switcher" className="sr-only">
              {t('language.label')}
            </label>
            <div className="relative">
              <select
                id="language-switcher"
                value={language}
                onChange={(event) => onLanguageChange(event.target.value)}
                className="input-control h-11 cursor-pointer appearance-none rounded-xl pl-3 pr-9 text-sm font-medium leading-none"
                aria-label={t('language.label')}
              >
                {LANGUAGE_OPTIONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
              />
            </div>
            {onToggleTheme && (
              <button type="button" onClick={onToggleTheme} className="icon-button" title={t('common.toggleTheme')} aria-label={t('common.toggleColorTheme')}>
                {isDark ? <Sun aria-hidden="true" className="h-5 w-5" /> : <Moon aria-hidden="true" className="h-5 w-5" />}
              </button>
            )}
          </div>
        </div>
      </div>

      {hasShowcase && (
        <div className="lobby-stage">
          <Suspense fallback={null}>
            <LobbyShowcase position={showcased} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
