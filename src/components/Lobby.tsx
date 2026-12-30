import { isStockfishDifficulty, isStockfishSkillAdjustable, resolveStockfishSkill, resolveStockfishDefaultMoveTimeMs } from '../utils/aiWorkerPolicy';
import React, { useRef, useState } from 'react';
import { BookOpen, CircleCheck, ChevronDown, History, Play, User, UserSearch, Users } from 'lucide-react';
import { LANGUAGE_OPTIONS, useI18n } from '../i18n/I18nContext';
import { PRIVACY_PATHS } from '../i18n/language';
import { TIME_CONTROLS, type MatchFoundPayload, type TimeControl } from '../../shared/realtimeProtocol';
import { parseTimeControl } from '../utils/clock';
import { OpponentSearch } from './OpponentSearch';
import { readPlayerName, storePlayerName } from '../utils/playerName';
import { createRoomId, isValidRoomId } from '../../shared/roomId';
import { getBrowserStorage, getSavedGameMoveNumber, type SavedSinglePlayerGame } from '../utils/singlePlayerSavedGame';
import { FAMOUS_GAMES, type FamousGame } from '../data/famousGames';
import { readFamousProgress } from '../utils/famousProgress';
import { famousGameLength } from '../utils/famousGameLength';
import {
  FAMOUS_POSITIONS,
  FAMOUS_POSITION_CATEGORIES,
  getFamousPosition,
  type FamousPosition,
} from '../data/famousPositions';

/** A famous position to practice from, and the side the player takes. */
export interface SinglePlayerStart {
  position: FamousPosition;
  playerColor: 'w' | 'b';
}

/** A player looking for a random opponent. */
export interface OpponentSearchRequest {
  userName: string;
  /** One of `TIME_CONTROLS`, or empty for no time limit. */
  timeControl: string;
}

const startButton = 'flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl px-2 py-2.5 text-center text-sm font-semibold leading-tight transition-all duration-200 sm:flex-row sm:gap-2 sm:px-4 sm:text-base';

interface LobbyProps {
  onJoinMultiplayer: (roomId: string, userName: string, timeControl?: TimeControl) => void;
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
  /** Open on the famous games tab, for example after leaving one. */
  openFamousGames?: boolean;
  /** Open on famous game practice in the vs-computer tab, for example after leaving one. */
  openFamousPractice?: boolean;
  /** The level test, shown under its own button in the vs-computer tab. */
  ratingTestPanel?: React.ReactNode;
  /** Open on the level test, for example after leaving one of its games. */
  openRatingTest?: boolean;
  onLanguageChange: (language: string) => void;
  hasInstallBanner?: boolean;
  savedGame?: SavedSinglePlayerGame | null;
  onResumeSinglePlayer?: (savedGame: SavedSinglePlayerGame) => void;
}

export default function Lobby({
  onJoinMultiplayer,
  search = null,
  onSearch,
  onMatch,
  invitedRoomId = null,
  onJoinSinglePlayer,
  onPlayFamousGame,
  onWatchFamousGame,
  openFamousGames = false,
  openFamousPractice = false,
  ratingTestPanel,
  openRatingTest = false,
  onLanguageChange,
  hasInstallBanner = false,
  savedGame = null,
  onResumeSinglePlayer,
}: LobbyProps) {
  const { t, language } = useI18n();
  // Open on the vs-computer tab when there is a game to continue.
  const [mode, setMode] = useState<'multi' | 'single' | 'famous'>(() => {
    if (openFamousGames) return 'famous';
    if (openFamousPractice || openRatingTest) return 'single';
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
  const [positionId, setPositionId] = useState('');
  const [playerColor, setPlayerColor] = useState<'w' | 'b'>('w');
  const [formError, setFormError] = useState<string | null>(null);

  const handleJoinMulti = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedName = userName.trim();
    const normalizedRoomId = roomId.trim().toUpperCase();

    if (isJoining && !isValidRoomId(normalizedRoomId)) {
      setFormError(t('lobby.invalidRoomId'));
      return;
    }

    setFormError(null);
    storePlayerName(normalizedName);
    if (isJoining) {
      onJoinMultiplayer(normalizedRoomId, normalizedName);
    } else {
      onJoinMultiplayer(createRoomId(), normalizedName, parseTimeControl(timeControl));
    }
  };

  const toggleJoining = () => {
    setIsJoining(!isJoining);
    setRoomId('');
    setFormError(null);
  };

  const findOpponent = () => {
    // The browser points out a missing name, as it does for the submit button.
    if (!formRef.current?.reportValidity()) return;
    const normalizedName = userName.trim();
    storePlayerName(normalizedName);
    onSearch({ userName: normalizedName, timeControl });
  };

  const selectedPosition = getFamousPosition(positionId);
  const savedPosition = savedGame ? getFamousPosition(savedGame.positionId) : undefined;

  const handlePositionChange = (id: string) => {
    setPositionId(id);
    const position = getFamousPosition(id);
    // Default to the side the position is set up for; the player may switch.
    if (position) setPlayerColor(position.playerColor);
  };

  const handleJoinSingle = (e: React.FormEvent) => {
    e.preventDefault();
    onJoinSinglePlayer(difficulty, selectedPosition ? { position: selectedPosition, playerColor } : undefined);
  };

  const singleModeSwitch = (
    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--accent-soft)] p-1.5 sm:gap-2">
      {([
        { value: 'game', label: t('famous.playGame') },
        { value: 'rating', label: t('rating.tab') },
        { value: 'practice', label: t('famous.practiceTab') },
      ] as const).map(({ value, label }) => (
        <button
          key={value}
          type="button"
          onClick={() => setSingleMode(value)}
          aria-pressed={singleMode === value}
          className={`min-h-11 min-w-0 rounded-xl px-1 py-2 text-xs font-semibold leading-tight transition-all duration-200 [overflow-wrap:anywhere] sm:px-3 sm:text-sm ${singleMode === value ? 'button-accent shadow-lg shadow-teal-800/20' : 'text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text-primary)]'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`flex min-h-dvh items-center justify-center px-4 pt-4 sm:px-6 sm:pt-8 ${hasInstallBanner ? 'pb-32' : 'pb-4 sm:pb-8'}`}>
      <div className="surface-panel enter-fade-up w-full max-w-xl space-y-5 rounded-3xl p-5 sm:space-y-7 sm:p-9">
        <div className="enter-fade space-y-2 text-center sm:space-y-3">
          <div className="flex items-center justify-center gap-3 sm:flex-col">
            <img
              src="/logo.svg"
              alt={t('lobby.logoAlt')}
              width={84}
              height={84}
              className="h-11 w-11 shrink-0 rounded-xl border border-[var(--panel-border)] bg-[var(--panel-strong)] p-1 shadow-lg sm:h-16 sm:w-16 sm:rounded-2xl sm:p-1.5"
            />
            <h1 className="title-serif text-2xl font-bold sm:text-5xl">{t('lobby.title')}</h1>
          </div>
          <p className="mx-auto max-w-md text-sm text-[var(--text-muted)] sm:text-base">
            {t('lobby.subtitle')}
          </p>
        </div>

        {!search && (
          <div className="enter-fade enter-delay-1 grid grid-cols-3 gap-1 rounded-2xl bg-[var(--accent-soft)] p-1.5 sm:gap-2">
            {([
              { value: 'multi', Icon: Users, label: t('lobby.playOnline') },
              { value: 'single', Icon: User, label: t('lobby.vsComputer') },
              { value: 'famous', Icon: BookOpen, label: t('famous.gamesTab') },
            ] as const).map(({ value, Icon, label }) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                aria-pressed={mode === value}
                className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-center text-xs font-semibold leading-tight transition-all duration-200 sm:flex-row sm:gap-2 sm:px-2 sm:py-2.5 sm:text-sm ${mode === value ? 'button-accent shadow-lg shadow-teal-800/20' : 'text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text-primary)]'}`}
              >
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
          <form ref={formRef} onSubmit={handleJoinMulti} className="enter-fade enter-delay-2 space-y-4 sm:space-y-5">
            {isJoining && invitedRoomId && roomId === invitedRoomId && (
              <p role="status" className="rounded-xl bg-[var(--accent-soft)] px-4 py-3 text-sm font-medium text-[var(--text-primary)] [overflow-wrap:anywhere]">
                {t('lobby.invited', { roomId: invitedRoomId })}
              </p>
            )}
            <div>
              <label htmlFor="userName" className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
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

            {isJoining ? (
              <>
                <div>
                  <label htmlFor="roomId" className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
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
                      const nextRoomId = e.target.value.toUpperCase();
                      setRoomId(nextRoomId);
                      setFormError(nextRoomId && !isValidRoomId(nextRoomId) ? t('lobby.invalidRoomId') : null);
                    }}
                    className="input-control w-full rounded-xl px-4 py-3 uppercase transition-colors"
                    aria-invalid={!!formError}
                    aria-describedby={formError ? 'room-id-error' : undefined}
                  />
                  {formError && (
                    <p id="room-id-error" role="alert" className="mt-2 text-sm text-[var(--danger)]">
                      {formError}
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={!!formError}
                  className="button-accent flex w-full min-h-12 items-center justify-center gap-2 rounded-xl px-4 py-3 font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play className="w-5 h-5" />
                  {t('lobby.joinRoom')}
                </button>
              </>
            ) : (
              <>
                <div>
                  <label htmlFor="time-control" className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
                    {t('lobby.timeControl')}
                  </label>
                  <div className="relative">
                    <select
                      id="time-control"
                      aria-describedby="time-control-help"
                      value={timeControl}
                      onChange={(event) => setTimeControl(event.target.value)}
                      className="input-control w-full appearance-none rounded-xl py-3 pl-4 pr-12 transition-colors"
                    >
                      <option value="">{t('lobby.noTimeLimit')}</option>
                      {TIME_CONTROLS.map((option) => (
                        <option key={option} value={option}>{option.replace('+', ' + ')}</option>
                      ))}
                    </select>
                    <ChevronDown
                      aria-hidden="true"
                      className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                    />
                  </div>
                  <p id="time-control-help" className="mt-2 text-sm text-[var(--text-muted)]">{t('lobby.timeControlHelp')}</p>
                </div>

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
                  <p id="start-help" className="mt-2 text-sm text-[var(--text-muted)]">{t('lobby.startHelp')}</p>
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
        ) : mode === 'famous' ? (
          <div className="enter-fade enter-delay-2 space-y-4">
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">{t('famous.gamesIntro')}</p>
            <ul className="space-y-2">
              {FAMOUS_GAMES.map((game) => (
                <li key={game.id}>
                  <button
                    type="button"
                    data-famous-game={game.id}
                    onClick={() => onWatchFamousGame(game)}
                    className="button-neutral flex w-full min-h-14 items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">{getFamousPosition(game.id)?.name[language]}</span>
                      <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                        {t('famous.gameLength', { count: famousGameLength(game) })}
                      </span>
                    </span>
                    <Play aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  </button>
                </li>
              ))}
            </ul>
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
            <ul className="space-y-2">
              {FAMOUS_GAMES.map((game) => {
                const score = famousProgress[game.id];
                const finished = score !== undefined;
                return (
                  <li key={game.id}>
                    <button
                      type="button"
                      data-famous-practice={game.id}
                      onClick={() => onPlayFamousGame(game)}
                      className="button-neutral flex w-full min-h-14 items-center gap-3 rounded-xl px-4 py-3 text-left transition-colors"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">{getFamousPosition(game.id)?.name[language]}</span>
                        <span className="mt-0.5 block text-xs text-[var(--text-muted)]">
                          {finished
                            ? t('famous.bestScore', { score, count: game.guesses })
                            : t('famous.movesToFind', { count: game.guesses })}
                        </span>
                      </span>
                      {finished
                        ? <CircleCheck aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--accent)]" />
                        : <Play aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <form onSubmit={handleJoinSingle} className="enter-fade enter-delay-2 space-y-4 sm:space-y-6">
            {singleModeSwitch}
            <div>
              <label htmlFor="famous-position" className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
                {t('famous.title')}
              </label>
              <div className="relative">
                <select
                  id="famous-position"
                  value={positionId}
                  onChange={(e) => handlePositionChange(e.target.value)}
                  className="input-control w-full appearance-none rounded-xl py-3 pl-4 pr-12 transition-colors"
                >
                  <option value="">{t('famous.standardGame')}</option>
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
              {selectedPosition && (
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                  <strong className="font-semibold text-[var(--text-primary)]">{t('famous.goalLabel')}:</strong>{' '}
                  {selectedPosition.goal[language]}
                </p>
              )}
            </div>

            {selectedPosition && (
              <div role="group" aria-labelledby="famous-play-as">
                <span id="famous-play-as" className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
                  {t('famous.playAs')}
                </span>
                <div className="grid grid-cols-2 gap-2 rounded-2xl bg-[var(--accent-soft)] p-1.5">
                  <button
                    type="button"
                    onClick={() => setPlayerColor('w')}
                    aria-pressed={playerColor === 'w'}
                    className={`min-h-11 rounded-xl px-3 py-2 text-sm font-semibold transition-all duration-200 ${playerColor === 'w' ? 'button-accent shadow-lg shadow-teal-800/20' : 'text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text-primary)]'}`}
                  >
                    {t('common.white')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlayerColor('b')}
                    aria-pressed={playerColor === 'b'}
                    className={`min-h-11 rounded-xl px-3 py-2 text-sm font-semibold transition-all duration-200 ${playerColor === 'b' ? 'button-accent shadow-lg shadow-teal-800/20' : 'text-[var(--text-muted)] hover:bg-[var(--panel)] hover:text-[var(--text-primary)]'}`}
                  >
                    {t('common.black')}
                  </button>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="difficulty" className="mb-2 block text-sm font-medium text-[var(--text-primary)]">
                {t('lobby.difficulty')}
              </label>
              <div className="relative">
                <select
                  id="difficulty"
                  aria-describedby="difficulty-help"
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value)}
                  className="input-control w-full appearance-none rounded-xl py-3 pl-4 pr-12 transition-colors"
                >
                  <option value="easy">{t('difficulty.easy')}</option>
                  <option value="medium">{t('difficulty.medium')}</option>
                  <option value="hard">{t('difficulty.hard')}</option>
                  <option value="expert">{t('difficulty.expert')}</option>
                  <option value="grandmaster">{t('difficulty.grandmaster')}</option>
                  <option value="wcd">{t('difficulty.wcd')}</option>
                  <option value="custom">{t('difficulty.custom')}</option>
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                />
              </div>
              <p id="difficulty-help" className="mt-2 text-sm text-[var(--text-muted)]">
                {isStockfishDifficulty(difficulty) && !isStockfishSkillAdjustable(difficulty)
                  ? t('lobby.difficultyHelp.preset', {
                      skill: resolveStockfishSkill(difficulty),
                      seconds: (resolveStockfishDefaultMoveTimeMs(difficulty) / 1000).toLocaleString(language),
                    })
                  : t(`lobby.difficultyHelp.${difficulty}`)}
              </p>
            </div>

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

        <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
          <a
            href={PRIVACY_PATHS[language]}
            className="surface-panel-strong inline-flex h-11 items-center justify-center rounded-lg border border-[var(--panel-border)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:text-[var(--accent)]"
          >
            {t('lobby.privacyPolicy')}
          </a>
          <a
            href="/third-party-notices.txt"
            className="surface-panel-strong inline-flex h-11 items-center justify-center rounded-lg border border-[var(--panel-border)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:text-[var(--accent)]"
          >
            {t('lobby.licenses')}
          </a>
          <label htmlFor="language-switcher" className="sr-only">
            {t('language.label')}
          </label>
          <div className="relative">
            <select
              id="language-switcher"
              value={language}
              onChange={(event) => onLanguageChange(event.target.value)}
              className="surface-panel-strong h-11 cursor-pointer appearance-none rounded-lg border border-[var(--panel-border)] pl-3 pr-9 text-xs font-semibold leading-none text-[var(--text-primary)] transition-colors hover:text-[var(--accent)]"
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
        </div>
      </div>
    </div>
  );
}
