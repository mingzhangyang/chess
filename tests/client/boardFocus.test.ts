import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../src/i18n/I18nContext';
import { FocusActions, FocusButton } from '../../src/components/BoardFocus';

function render(child: React.ReactNode) {
  return renderToStaticMarkup(React.createElement(I18nProvider, { children: child }));
}

test('board focus has a labeled entry and a single escape control while playing alone', () => {
  const entry = render(React.createElement(FocusButton, { onClick() {} }));
  assert.match(entry, /Focus mode/);
  const actions = render(React.createElement(FocusActions, { onExit() {} }));
  assert.match(actions, /Exit focus/);
  assert.equal(actions.match(/<button/g)?.length, 1);
});

test('an active call keeps microphone and camera controls accessible while the previews are hidden', () => {
  const actions = render(React.createElement(FocusActions, {
    onExit() {},
    call: { isMicOn: true, isVideoOn: false, toggleMic() {}, toggleVideo() {} },
  }));
  assert.match(actions, /aria-label="Mute microphone"/);
  assert.match(actions, /aria-label="Turn camera on"/);
  assert.match(actions, /Exit focus/);
  assert.equal(actions.match(/<button/g)?.length, 3);
});
