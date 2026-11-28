import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentile, median, raceStats } from '../src/stats.js';

test('percentile: the middle, the slow end, and nothing for no laps', () => {
  assert.equal(median([]), null);
  assert.equal(median([3000]), 3000);
  assert.equal(median([3200, 2800, 3000]), 3000);
  assert.equal(median([2800, 3000]), 2900);
  const laps = [2700, 2800, 2900, 3000, 3100, 3200, 3300, 3400, 3500, 3600, 3700];
  assert.equal(percentile(laps, 0.9), 3600);
  assert.equal(percentile(laps, 0), 2700);
});

test('a crash does not move the typical lap, but shows in p90, the offs and the time lost', () => {
  const steady = raceStats([3000, 3050, 2950, 3000, 3020, 2980, 3000, 3010, 2990, 3000]);
  const crashy = raceStats([3000, 3050, 2950, 9000, 3020, 2980, 3000, 8000, 2990, 3000]);
  assert.equal(steady.typical, 3000);
  assert.equal(crashy.typical, 3000);
  assert.ok(steady.spread < 60);
  assert.ok(crashy.spread > 4000);
  assert.deepEqual([steady.offs, steady.offMs, steady.cleanRun], [0, 0, 10]);
  assert.deepEqual([crashy.offs, crashy.offMs, crashy.cleanRun], [2, 11000, 3]);
});

test('best ten laps in a row, and each half of the race', () => {
  const slow = Array(10).fill(3400);
  const fast = Array(10).fill(3000);
  const stats = raceStats([...slow, 3200, ...fast]);
  assert.equal(stats.bestTen, 3000);
  assert.equal(stats.firstHalf, 3400);
  assert.equal(stats.secondHalf, 3000);
  assert.equal(raceStats([3000, 3100, 3200]).bestTen, null);
  assert.equal(raceStats([3000, 3100, 3200]).firstHalf, null);
  assert.deepEqual(raceStats([]), {
    laps: 0,
    typical: null,
    p90: null,
    spread: null,
    offs: 0,
    offMs: 0,
    bestTen: null,
    cleanRun: 0,
    firstHalf: null,
    secondHalf: null,
  });
});
