import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLap, removeLap, removeBest, bestOf, fromFlatList, winsOn, localDay } from '../src/records.js';

const lap = (name, ms, id) => ({ name, ms, date: '2026-11-16', id });
const build = (...laps) => laps.reduce((records, entry) => addLap(records, entry).records, []);

test('one entry per driver, fastest driver first', () => {
  const records = build(lap('José', 3000, 'a'), lap('Ana', 3500, 'b'), lap('José', 2900, 'c'), lap('ana ', 2800, 'd'));
  assert.deepEqual(records.map((record) => [record.name, record.laps[0].ms]), [['ana ', 2800], ['José', 2900]]);
  assert.equal(bestOf(records, 'ANA'), 2800);
  assert.equal(bestOf(records, 'Lucía'), null);
});

test('addLap says whether the lap is a personal best or a track record', () => {
  const first = addLap([], lap('Ana', 3000, 'a'));
  assert.deepEqual([first.personalBest, first.trackRecord], [false, false], 'nothing to beat yet');
  const slower = addLap(first.records, lap('José', 3200, 'b'));
  assert.deepEqual([slower.personalBest, slower.trackRecord], [false, false]);
  const better = addLap(slower.records, lap('José', 3100, 'c'));
  assert.deepEqual([better.personalBest, better.trackRecord], [true, false]);
  const record = addLap(better.records, lap('José', 2900, 'd'));
  assert.deepEqual([record.personalBest, record.trackRecord], [true, true]);
});

test('removing a wrong lap brings back the lap before it', () => {
  const records = build(lap('Ana', 3000, 'a'), lap('Ana', 1600, 'ghost'), lap('José', 2900, 'c'));
  assert.equal(bestOf(records, 'Ana'), 1600);
  assert.equal(bestOf(removeLap(records, 'ghost'), 'Ana'), 3000);
  assert.equal(bestOf(removeBest(records, 'Ana'), 'Ana'), 3000);
  assert.deepEqual(removeBest(removeBest(records, 'Ana'), 'Ana').map((record) => record.name), ['José']);
  assert.deepEqual(removeLap(records, 'unknown'), records);
});

test('the old flat top-ten list is converted', () => {
  const records = fromFlatList([
    { name: 'José', ms: 1800, date: '2026-11-16' },
    { name: 'José', ms: 1800, date: '2026-11-16' },
    { name: 'Ana', ms: 2000, date: '2026-11-16' },
  ]);
  assert.deepEqual(records.map((record) => record.name), ['José', 'Ana']);
});

test('wins are counted per driver for one day', () => {
  const history = [
    { day: '2026-11-16', winner: 'Ana' },
    { day: '2026-11-16', winner: 'José' },
    { day: '2026-11-16', winner: 'ana' },
    { day: '2026-11-16', winner: null },
    { day: '2026-11-15', winner: 'José' },
  ];
  assert.deepEqual(winsOn(history, '2026-11-16'), [{ name: 'Ana', wins: 2 }, { name: 'José', wins: 1 }]);
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
