import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement, createRef, type ComponentProps, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Lobby from '../../src/components/Lobby';
import { GameResultModal } from '../../src/components/GameResultModal';
import { OpponentSearchView } from '../../src/components/OpponentSearch';
import { RoomActionDialog } from '../../src/components/RoomActionDialog';
import { ChatPanel } from '../../src/components/game-room/ChatPanel';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { SUPPORTED_LANGUAGES } from '../../src/i18n/language';
import { TRANSLATIONS } from '../../src/i18n/translations';

const noop = () => undefined;
const render = (element: ReactElement): string => renderToStaticMarkup(createElement(I18nProvider, null, element));
const lobby = (props: Partial<ComponentProps<typeof Lobby>> = {}) => render(createElement(Lobby, {
  onJoinMultiplayer: noop, onJoinSinglePlayer: noop, onPlayFamousGame: noop, onWatchFamousGame: noop,
  onLanguageChange: noop, onSearch: noop, onMatch: noop, ...props,
}));
const search = (props: Partial<ComponentProps<typeof OpponentSearchView>> = {}) => render(createElement(OpponentSearchView, {
  status: 'searching', waitedMs: 0, timeControl: '5+3',
  onRetry: noop, onCancel: noop, onPlayComputer: noop, onCreateRoom: noop, ...props,
}));

test('the lobby offers a random opponent next to creating a room, but not when joining one', () => {
  assert.match(lobby(), /<button type="button"[^>]*>(?:(?!<\/button>).)*Find an opponent<\/button>/);
  assert.match(lobby(), /<button type="submit"[^>]*>(?:(?!<\/button>).)*Create Room<\/button>/);
  assert.doesNotMatch(lobby({ invitedRoomId: 'ABCDEFGHJK' }), /Find an opponent/);
});

test('a search replaces the form and the tabs', () => {
  const html = lobby({ search: { userName: 'Alice', timeControl: '5+3' } });
  assert.match(html, /Connecting…/);
  assert.match(html, /5 \+ 3/);
  assert.match(html, /Cancel<\/button>/);
  assert.doesNotMatch(html, /id="userName"|vs Computer/);
});

test('alternatives appear only after half a minute', () => {
  assert.match(search({ waitedMs: 12_400 }), /role="timer"[^>]*>0:12</);
  assert.doesNotMatch(search({ waitedMs: 29_999 }), /Play the computer/);
  const slow = search({ waitedMs: 75_000 });
  assert.match(slow, />1:15</);
  assert.match(slow, /Play the computer/);
  assert.match(slow, /Invite a friend/);
  assert.match(slow, /Looking for an opponent…/);
  // They appear below, so that Cancel does not move away from the pointer.
  assert.ok(slow.indexOf('Cancel') < slow.indexOf('Play the computer'));
});

test('without a connection the search says so instead of pretending to look', () => {
  assert.match(search({ status: 'connecting' }), /Connecting…/);
  const html = search({ status: 'unavailable', waitedMs: 75_000 });
  assert.match(html, /Cannot reach the server/);
  assert.match(html, /Try again/);
  assert.match(html, /Play the computer/);
  assert.doesNotMatch(html, /Looking for an opponent|Nobody else/);
});

test('a finished match offers a new opponent; other games do not', () => {
  const modal = (onNewOpponent?: () => void) => render(createElement(GameResultModal, {
    isOpen: true, onClose: noop, onRestart: noop, onNewOpponent, title: 'You won!', subtitle: 'Checkmate',
  }));
  assert.match(modal(noop), /Find a new opponent/);
  assert.doesNotMatch(modal(), /Find a new opponent/);
});

test('once the opponent has gone, a new one is the main choice', () => {
  const modal = (onRestart?: () => void) => render(createElement(GameResultModal, {
    isOpen: true, onClose: noop, onRestart, restartLabel: 'Rematch', onNewOpponent: noop, title: 'You won!', subtitle: 'Resignation',
  }));
  const accent = (html: string) => html.match(/<button[^>]*button-accent[^>]*>(?:(?!<\/button>).)*<\/button>/g)?.map((tag) => tag.replace(/<[^>]*>/g, ''));
  assert.deepEqual(accent(modal(noop)), ['Rematch']);
  assert.deepEqual(accent(modal()), ['Find a new opponent']);
});

test('a rematch is asked for as one, not as clearing the current game', () => {
  const dialog = (action: ComponentProps<typeof RoomActionDialog>['action']) =>
    render(createElement(RoomActionDialog, { action, requesterName: 'Bob', onRespond: noop }));
  assert.match(dialog('rematch'), /Bob would like a rematch/);
  assert.match(dialog('reset'), /Bob wants to restart and clear the current game/);
});

test('blocking hides what others write and says so', () => {
  const messages = [
    { id: '1', senderId: 'me', senderName: 'Alice', text: 'hello', timestamp: 0, own: true, afterMove: '' },
    { id: '2', senderId: 'other', senderName: 'Bob', text: 'rude words', timestamp: 0, own: false, afterMove: '' },
  ];
  const chat = (isBlocked: boolean) => render(createElement(ChatPanel, {
    messages, emptyText: '', chatInput: '', onChatInputChange: noop, onSendMessage: noop, isBlocked, onToggleBlock: noop,
    messagesContainerRef: createRef<HTMLDivElement>(), messagesEndRef: createRef<HTMLDivElement>(),
  }));
  assert.match(chat(false), /rude words/);
  assert.match(chat(false), /<button[^>]*min-h-11[^>]*aria-pressed="false"[^>]*>(?:(?!<\/button>).)*Block</);
  assert.doesNotMatch(chat(true), /rude words|Bob/);
  assert.match(chat(true), /hello/);
  assert.match(chat(true), /Messages, video and sound from others are hidden/);
});

test('matching is translated into every language', () => {
  type Section = Record<string, unknown>;
  const pick = (language: (typeof SUPPORTED_LANGUAGES)[number]) => {
    const { app, lobby, search, game } = TRANSLATIONS[language] as unknown as Record<string, Section>;
    return {
      ...search,
      ...Object.fromEntries(['findOpponent', 'startHelp', 'haveRoomId', 'startNew'].map((key) => [key, lobby[key]])),
      ...Object.fromEntries([
        'newOpponent', 'newOpponentShort', 'block', 'unblock', 'blockHelp', 'blocked', 'startAsWhite', 'startAsBlack',
        'rematch', 'rematchRequestPrompt', 'awaitingResetApproval', 'resetRequestRejected', 'emptyChatGreeting', 'enable', 'mediaDisabled',
        'claimLater', 'claimNow', 'claimWin', 'claimWinShort', 'confirmLeave',
      ].map((key) => [key, game[key]])),
      matchTitle: app.matchTitle,
    };
  };
  const english = pick('en');
  for (const language of SUPPORTED_LANGUAGES) {
    const translated = pick(language);
    assert.deepEqual(Object.keys(translated), Object.keys(english), language);
    for (const [key, text] of Object.entries(translated)) {
      assert.ok(typeof text === 'string' && text.length > 0, `${language}.${key}`);
      if (language !== 'en') assert.notEqual(text, english[key as keyof typeof english], `${language}.${key}`);
    }
  }
});
