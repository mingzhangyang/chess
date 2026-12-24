import test from 'node:test';
import assert from 'node:assert/strict';
import { TIME_CONTROLS, formatClock, parseTimeControl, remainingMs } from '../../src/utils/clock';
import { isTimeControl } from '../../shared/realtimeProtocol';

test('time is rounded up, so 0:00 only shows once it is gone', () => {
  assert.equal(formatClock(300_000), '5:00');
  assert.equal(formatClock(299_001), '5:00');
  assert.equal(formatClock(61_000), '1:01');
  assert.equal(formatClock(3_600_000), '1:00:00');
  assert.equal(formatClock(3_725_000), '1:02:05');
});

test('the last seconds show tenths', () => {
  assert.equal(formatClock(9_940), '0:10.0');
  assert.equal(formatClock(9_840), '0:09.9');
  assert.equal(formatClock(1), '0:00.1');
  assert.equal(formatClock(0), '0:00.0');
});

test('only the running side loses time between messages', () => {
  const clock = {
    snapshot: { initialMs: 300_000, incrementMs: 0, w: 5_000, b: 9_000, running: 'w' as const },
    receivedAt: 1_000,
  };
  assert.equal(remainingMs(clock, 'w', 3_000), 3_000);
  assert.equal(remainingMs(clock, 'b', 3_000), 9_000);
  assert.equal(remainingMs(clock, 'w', 60_000), 0);
});

test('every offered time control is one the server accepts', () => {
  for (const option of TIME_CONTROLS) assert.ok(isTimeControl(parseTimeControl(option)), option);
  assert.deepEqual(parseTimeControl('5+3'), { initialMs: 300_000, incrementMs: 3_000 });
  assert.equal(parseTimeControl(''), undefined);
});
