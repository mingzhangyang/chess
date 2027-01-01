import test from 'node:test';
import assert from 'node:assert/strict';
import { createErrorReporter, recentErrors, reportError, type ErrorReport } from '../../src/utils/errorReporting';

function setup() {
  const sent: ErrorReport[] = [];
  return { sent, report: createErrorReporter({ build: 'b1', page: () => '/zh/', send: (item) => { sent.push(item); } }) };
}

test('an error is sent with its stack, page and build', () => {
  const { sent, report } = setup();
  const error = new TypeError('x is undefined');
  report('uncaught', error);
  assert.deepEqual(sent, [{ name: 'uncaught', message: 'TypeError: x is undefined', stack: error.stack, page: '/zh/', build: 'b1' }]);
  report('odd', 'just text');
  assert.equal(sent[1].message, 'just text');
});

test('room ids never leave the browser', () => {
  const { sent, report } = setup();
  report('socket', new Error('failed: wss://chess.example/api/ws/ABCDEFGHJK on /?theme=x&room=abcdefghjk'));
  assert.doesNotMatch(JSON.stringify(sent), /ABCDEFGHJK/i);
});

test('repeated errors are sent once and the total is limited', () => {
  const { sent, report } = setup();
  for (let i = 0; i < 3; i += 1) report('same', new Error('again'));
  assert.equal(sent.length, 1);
  for (let i = 0; i < 20; i += 1) report('many', new Error(`e${i}`));
  assert.equal(sent.length, 5);
});

test('long messages fit the limit of the endpoint', () => {
  const { sent, report } = setup();
  const error = new Error('棋'.repeat(5_000));
  error.stack = '棋'.repeat(50_000);
  report('huge', error);
  assert.ok(new TextEncoder().encode(JSON.stringify(sent[0])).length <= 8_192);
});

test('the last errors are kept for feedback, without room ids', () => {
  for (let i = 0; i < 8; i += 1) reportError('odd', new Error(`e${i} at /?room=ABCDEFGHJK`));
  reportError('odd', new Error('e7 at /?room=ABCDEFGHJK'));
  assert.deepEqual(recentErrors(), [3, 4, 5, 6, 7].map((i) => `odd: Error: e${i} at /?room=…`));
  reportError('long', 'x'.repeat(5_000));
  assert.ok(recentErrors().at(-1)!.length <= 320);
});
