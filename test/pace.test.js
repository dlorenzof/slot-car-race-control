import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lapDelta, pace, recentLaps, formatDelta } from '../src/pace.js';

test('the delta compares the last lap with the best lap before it', () => {
  assert.equal(lapDelta([]), null);
  assert.equal(lapDelta([3000]), null);
  assert.equal(lapDelta([3000, 2800]), -200);
  assert.equal(lapDelta([3000, 2800, 2900]), 100, 'against the best, not the previous lap');
});

test('pace is the middle of the last five laps, so a crash does not spoil it', () => {
  assert.equal(pace([]), null);
  assert.equal(pace([3000]), 3000);
  assert.equal(pace([3000, 2800]), 2900);
  assert.equal(pace([9000, 2700, 2600, 15000, 2800, 2500]), 2700, 'the first lap is too old to count');
});

test('the last five laps, oldest first, with the fastest lap of the race marked', () => {
  assert.deepEqual(recentLaps([]), []);
  const laps = [2400, 2800, 2600, 2900, 2500, 2700];
  assert.deepEqual(
    recentLaps(laps).map((lap) => [lap.lap, lap.ms, lap.fastest]),
    [
      [2, 2800, false],
      [3, 2600, false],
      [4, 2900, false],
      [5, 2500, false],
      [6, 2700, false],
    ],
    'the fastest lap was the first, which is no longer shown',
  );
  assert.deepEqual(
    recentLaps([2800, 2500, 2700]).map((lap) => lap.fastest),
    [false, true, false],
  );
});

test('the delta is shown with its sign, in hundredths', () => {
  assert.equal(formatDelta(null), '');
  assert.equal(formatDelta(-123), '−0.12');
  assert.equal(formatDelta(1500), '+1.50');
  assert.equal(formatDelta(-2), '+0.00');
});
