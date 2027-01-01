import test from 'node:test';
import assert from 'node:assert/strict';
import { formatFeedback } from '../../scripts/feedbackList';
import { formatUsage, reportedWeek } from '../../shared/usageReport';
import type { StoredFeedback } from '../../shared/feedback';
import type { UsageTotals } from '../../shared/usage';

/** The line that begins with a label, with single spaces. */
const line = (report: string, label: string) =>
  report.split('\n').map((text) => text.trim().replace(/\s+/g, ' ')).find((text) => text.startsWith(label));

test('the last complete week is reported unless another one is asked for', () => {
  const now = new Date('2027-01-06T12:00:00Z');
  assert.deepEqual(reportedWeek(undefined, now), { from: '2026-12-28', to: '2027-01-03', lastFrom: '2026-12-21', lastTo: '2026-12-27', isComplete: true });
  assert.deepEqual(reportedWeek('now', now), { from: '2027-01-04', to: '2027-01-10', lastFrom: '2026-12-28', lastTo: '2027-01-03', isComplete: false });
  assert.equal(reportedWeek('2026-12-24', now).from, '2026-12-21');
  assert.throws(() => reportedWeek('last week', now), /2027-01-06/);
});

const week = reportedWeek('2026-12-30', new Date('2027-01-06T12:00:00Z'));
const report = (days: Record<string, UsageTotals>) => formatUsage(days, week);

test('the days of a week add up and are set against the week before', () => {
  const text = report({
    '2026-12-22': { 'match/entered': 2, 'match/matched': 2 },
    '2026-12-28': { 'match/entered': 6, 'match/matched': 2, 'match/cancelled': 1 },
    '2027-01-03': { 'match/entered': 4, 'match/matched': 2, 'match/cancelled': 3, 'match/dropped': 2 },
  });
  assert.match(text, /2026-12-28 to 2027-01-03/);
  assert.equal(line(text, 'entered the queue'), 'entered the queue 10 2');
  assert.equal(line(text, 'matched'), 'matched 4 40% 2 100%');
  assert.equal(line(text, 'gave up waiting'), 'gave up waiting 4 40% 0 0%');
  assert.equal(line(text, 'closed the page or lost the connection'), 'closed the page or lost the connection 2 20% 0 0%');
});

test('the way of an agent and the end of games are shown as shares', () => {
  const text = report({
    '2026-12-28': {
      'agent/invited': 10, 'agent/copied': 9, 'agent/joined': 5, 'agent/ten-moves': 4,
      'game-started/agent-opponent': 3, 'game-started/agent-coach': 1, 'game-started/agent-watch': 1,
      'game-finished/agent-opponent': 2, 'game-finished/agent-watch': 1,
      'game-started/easy': 7, 'game-started/rated': 1, 'game-finished/easy': 2,
    },
  });
  assert.equal(line(text, 'invited'), 'invited 10 0');
  assert.equal(line(text, 'message copied *'), 'message copied * 9 90% 0 –');
  assert.equal(line(text, 'joined'), 'joined 5 50% 0 –');
  assert.equal(line(text, 'finished the game'), 'finished the game 3 30% 0 –');
  assert.equal(line(text, 'AI agent, finished'), 'AI agent, finished 3 60% 0 –');
  assert.equal(line(text, 'computer *, finished'), 'computer *, finished 2 25% 0 –');
});

test('errors are listed by name once they happen, and features also when nobody uses them', () => {
  const text = report({ '2026-12-28': { 'client-error/game-room/socket-unavailable': 3, 'agent-error/illegal-move': 2, 'visit/new': 3, 'visit/returning': 1 } });
  assert.equal(line(text, 'browser errors'), 'browser errors 3 0');
  assert.equal(line(text, 'game-room/socket-unavailable'), 'game-room/socket-unavailable 3 0');
  assert.equal(line(text, 'illegal-move'), 'illegal-move 2 0');
  assert.doesNotMatch(text, /render-failed|not-your-turn/);
  assert.equal(line(text, 'video calls'), 'video calls 0 0');
  assert.equal(line(text, 'new *'), 'new * 3 75% 0 –');
});

test('feedback is listed with what is needed to answer and to mark it', () => {
  const item: StoredFeedback = {
    id: 'abc-1', createdAt: '2027-01-06T12:00:00.000Z', kind: 'bug', text: 'One.\nTwo.', email: 'a@b.example',
    diagnostics: { version: '1', page: '/zh/', browser: 'Test/1', language: 'zh', screen: '390 × 844', errors: '' },
  };
  const text = formatFeedback([item, { id: 'abc-0', createdAt: '2027-01-05T12:00:00.000Z', kind: 'idea', text: 'Three.', handled: true }]);
  for (const part of ['abc-1', '2027-01-06 12:00', 'bug', '  One.\n  Two.', 'a@b.example', 'browser: Test/1', 'abc-0', 'handled']) {
    assert.ok(text.includes(part), part);
  }
  assert.doesNotMatch(text, /errors:/);
  assert.match(formatFeedback([]), /No feedback/);
});
