import test from 'node:test';
import assert from 'node:assert/strict';
import { createComputerGameCounter, createUsageReporter, declinesCounting, deviceKind } from '../../src/utils/usage';

function setup({ today = '2027-01-06', stored = {} as Record<string, string>, online = true } = {}) {
  const sent: string[][] = [];
  const state = { today, online, stored };
  const reporter = createUsageReporter({
    storage: {
      getItem: (key) => state.stored[key] ?? null,
      setItem: (key, value) => { state.stored[key] = value; },
    },
    now: () => new Date(`${state.today}T12:00:00Z`),
    isOnline: () => state.online,
    send: (counters) => { sent.push(counters); },
  });
  return { sent, state, reporter };
}

test('a browser counts as new once, and as returning once in every later week', () => {
  const { sent, state, reporter } = setup();
  reporter.reportVisit('phone', 'zh');
  reporter.reportVisit('phone', 'zh');
  state.today = '2027-01-10';
  reporter.reportVisit('phone', 'zh');
  assert.deepEqual(sent, [['visit/new', 'device/phone', 'language/zh']]);

  state.today = '2027-01-11';
  reporter.reportVisit('desktop', 'en');
  reporter.reportVisit('desktop', 'en');
  assert.deepEqual(sent.slice(1), [['visit/returning', 'device/desktop', 'language/en']]);
});

test('the browser remembers the week and nothing else', () => {
  const { state, reporter } = setup();
  reporter.reportVisit('phone', 'zh');
  reporter.count('feature/famous-watch');
  reporter.countOnce('feature/tilted-board');
  assert.deepEqual(state.stored, { 'usage-week': '2027-01-04' });
});

test('a browser that cannot remember the week does not report a visit each time', () => {
  for (const storage of [null, { getItem: () => null, setItem: () => { throw new Error('blocked'); } }]) {
    const sent: string[][] = [];
    const reporter = createUsageReporter({ storage, now: () => new Date(), isOnline: () => true, send: (counters) => { sent.push(counters); } });
    reporter.reportVisit('phone', 'zh');
    assert.deepEqual(sent, []);
  }
});

test('offline nothing is counted, now or later', () => {
  const { sent, state, reporter } = setup({ online: false });
  reporter.reportVisit('phone', 'zh');
  reporter.count('game-started/easy');
  assert.deepEqual(state.stored, {});
  state.online = true;
  reporter.count('game-finished/easy');
  assert.deepEqual(sent, [['game-finished/easy']]);
});

test('some things count once per page load', () => {
  const { sent, reporter } = setup();
  reporter.countOnce('feature/tilted-board');
  reporter.countOnce('feature/tilted-board');
  reporter.countOnce('stockfish/fallback');
  assert.deepEqual(sent, [['feature/tilted-board'], ['stockfish/fallback']]);
});

test('browsers that ask not to be tracked count nothing', () => {
  assert.equal(declinesCounting({ globalPrivacyControl: true }), true);
  assert.equal(declinesCounting({ doNotTrack: '1' }), true);
  assert.equal(declinesCounting({ globalPrivacyControl: false, doNotTrack: '0' }), false);
  assert.equal(declinesCounting({ doNotTrack: null }), false);
  assert.equal(declinesCounting({}), false);
});

test('phones are touch devices with a small screen, however they are held', () => {
  const screen = (width: number, height: number) => ({ width, height });
  assert.equal(deviceKind(true, screen(390, 844)), 'phone');
  assert.equal(deviceKind(true, screen(844, 390)), 'phone');
  assert.equal(deviceKind(true, screen(820, 1180)), 'desktop');
  assert.equal(deviceKind(false, screen(1366, 700)), 'desktop');
});

test('a game against the computer counts once when it starts and once when it ends', () => {
  const counted: string[] = [];
  const note = createComputerGameCounter((counter) => { counted.push(counter); }, { moves: 0, isFinished: false });
  note('easy', { round: 0, moves: 1, isFinished: false });
  assert.deepEqual(counted, []);
  note('easy', { round: 0, moves: 2, isFinished: false });
  note('easy', { round: 0, moves: 0, isFinished: false });
  note('easy', { round: 0, moves: 2, isFinished: false });
  note('easy', { round: 0, moves: 40, isFinished: true });
  note('easy', { round: 0, moves: 38, isFinished: false });
  note('easy', { round: 0, moves: 40, isFinished: true });
  assert.deepEqual(counted, ['game-started/easy', 'game-finished/easy']);

  note('easy', { round: 1, moves: 0, isFinished: false });
  note('easy', { round: 1, moves: 2, isFinished: false });
  assert.deepEqual(counted.slice(2), ['game-started/easy']);
});

test('a resumed game has counted as started already', () => {
  const counted: string[] = [];
  const note = createComputerGameCounter((counter) => { counted.push(counter); }, { moves: 12, isFinished: false });
  note('rated', { round: 0, moves: 12, isFinished: false });
  note('rated', { round: 0, moves: 30, isFinished: true });
  assert.deepEqual(counted, ['game-finished/rated']);
});

test('a game given up before it began counts neither way', () => {
  const counted: string[] = [];
  const note = createComputerGameCounter((counter) => { counted.push(counter); }, { moves: 0, isFinished: false });
  note('rated', { round: 0, moves: 1, isFinished: true });
  assert.deepEqual(counted, []);
});
