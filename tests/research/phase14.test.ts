import test from 'node:test';
import assert from 'node:assert/strict';
import { schedule, pairedStats, replay } from '../../research/scripts/phase14';

test('Phase 14 locks complete reversed pairs with color-specific matching seeds', () => {
  assert.equal(schedule.length, 196);
  assert.equal(schedule.filter(g => g.level === 'expert').length, 100);
  for (let i = 0; i < schedule.length; i += 2) {
    const a = schedule[i], b = schedule[i+1];
    assert.deepEqual({ ...a, color: 'b' }, b);
    assert.equal(a.color, 'w');
    assert.notEqual(a.seed.w, a.seed.b);
  }
});

test('Phase 14 uses opening count for uncertainty and leaves unbounded Elo explicit', () => {
  const result = pairedStats(Array(100).fill(1));
  assert.equal(result.elo, '+∞');
  assert.equal(result.elo95[1], '+∞');
  assert.ok(Math.abs(result.score95[0] - (1 - Math.sqrt(Math.log(40) / 100))) < 1e-8);
  assert.equal(pairedStats([1,0,0.5,0.5]).elo, 0);
  assert.throws(() => pairedStats([1]));
});

test('Phase 14 checks terminal state and disallows trailing moves', () => {
  const mate = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
  assert.equal(replay(mate).winner, 'b');
  assert.throws(() => replay(mate.slice(1)));
  assert.throws(() => replay(mate.slice(0,3)));
  assert.throws(() => replay([...mate, 'a2a3']));
});
