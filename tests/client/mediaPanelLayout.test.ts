import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { MediaPanel } from '../../src/components/game-room/MediaPanel';

function renderPanel(overrides: Partial<React.ComponentProps<typeof MediaPanel>>): string {
  const noop = () => {};
  const props: React.ComponentProps<typeof MediaPanel> = {
    remoteStream: null,
    remoteVideoRef: { current: null },
    localVideoRef: { current: null },
    opponentName: 'Bob',
    isOpponentPresent: true,
    isOpponentBlocked: false,
    userName: 'Alice',
    mobilePrimaryView: 'self',
    canEnableMedia: true,
    isMediaEnabled: false,
    isMicOn: true,
    isVideoOn: true,
    onTogglePrimaryView: noop,
    onToggleMic: noop,
    onToggleVideo: noop,
    onEnableMedia: noop,
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(I18nProvider, null, React.createElement(MediaPanel, props)));
}

const count = (html: string, needle: string) => html.split(needle).length - 1;

test('without a call one row offers to turn on the camera, and nothing looks switched on', () => {
  for (const isOpponentPresent of [true, false]) {
    const html = renderPanel({ isMediaEnabled: false, isOpponentPresent });
    assert.match(html, /Camera and microphone are off/);
    assert.equal(count(html, '<button'), 1);
    assert.match(html, /<button[^>]*aria-label="Enable camera and microphone"[^>]*>Enable</);
    assert.doesNotMatch(html, /<video|aria-pressed|Show Me/);
  }
});

test('the camera cannot be turned on before the player has a seat', () => {
  assert.match(renderPanel({ canEnableMedia: false }), /<button[^>]*disabled=""/);
  assert.doesNotMatch(renderPanel({ canEnableMedia: true }), /disabled=""/);
});

test('a call shows both players and labelled, touch-sized toggles', () => {
  const html = renderPanel({ isMediaEnabled: true, isMicOn: true, isVideoOn: false });
  assert.equal(count(html, '<video'), 1, 'only the own picture until the opponent sends one');
  // One pair on each tile: a phone shows one tile at a time.
  assert.equal(html.match(/<button[^>]*min-h-11 min-w-11[^>]*aria-label="Mute microphone"[^>]*aria-pressed="true"/g)?.length, 2);
  assert.equal(html.match(/<button[^>]*min-h-11 min-w-11[^>]*aria-label="Turn camera on"[^>]*aria-pressed="false"/g)?.length, 2);
  assert.equal(count(html, 'You (Alice)'), 2);
  assert.doesNotMatch(html, /Camera and microphone are off/);
});

test('a blocked opponent is not described as someone without a camera', () => {
  const hidden = /Messages, video and sound from others are hidden/;
  const call = renderPanel({ isMediaEnabled: true, isOpponentBlocked: true });
  assert.match(call, hidden);
  assert.doesNotMatch(call, /No video from your opponent yet/);
  // Turning on the camera would show the player to the person they blocked.
  const idle = renderPanel({ isMediaEnabled: false, isOpponentBlocked: true });
  assert.match(idle, hidden);
  assert.doesNotMatch(idle, /<button/);
});

test('landscape board sizing stays flexible in the md row layout', () => {
  const css = readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  assert.match(css, /\.portrait-app-content \.landscape-scroll-board \{[^}]*min-width: 0;/);
  assert.match(css, /and \(width < 48rem\) \{[\s\S]*?\.portrait-app-content \.landscape-scroll-board \{\s*position: absolute;/);
  assert.doesNotMatch(css, /\.portrait-app-content > \.h-dvh \{ height: auto;/);
});

test('every button-* style class used by components is defined in index.css', () => {
  const css = readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  const defined = new Set([...css.matchAll(/\.(button-[a-z-]+)\s*[{,:]/g)].map((m) => m[1]));
  const files = ['src/components/game-room/MediaPanel.tsx', 'src/components/GameRoom.tsx', 'src/components/SinglePlayerRoom.tsx', 'src/components/Lobby.tsx', 'src/components/game-room/ChatPanel.tsx'];
  for (const file of files) {
    const source = readFileSync(path.resolve(process.cwd(), file), 'utf8');
    for (const [, cls] of source.matchAll(/(?:^|[\s"'`])(button-[a-z-]+)(?=[\s"'`])/g)) {
      assert.ok(defined.has(cls), `${file} uses undefined class ${cls}`);
    }
  }
});

test('an opponent without video is not described as missing', () => {
  assert.match(renderPanel({ isMediaEnabled: true, isOpponentPresent: true }), /No video from your opponent yet/);
  assert.match(renderPanel({ isMediaEnabled: true, isOpponentPresent: false }), /Waiting for opponent/);
});
