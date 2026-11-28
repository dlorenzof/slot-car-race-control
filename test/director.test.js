import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Director, RAIN_LAPS } from '../src/director.js';

const none = { redLight: false, safetyCar: false, star: false, rain: false, box: false };
// Drives lap after lap and collects what the director asked for: [[lap, type], ...].
function run(director, enabled, laps, { from = 1, trailing = null, onAction = () => {} } = {}) {
  const log = [];
  for (let lap = from; lap < from + laps; lap++) {
    for (const action of director.check({ leaderLaps: lap, enabled, trailing })) {
      log.push([lap, action.type]);
      onAction(action, lap);
    }
  }
  return log;
}

test('with nothing switched on, nothing happens', () => {
  assert.deepEqual(run(new Director(), none, 300), []);
});

test('events come about every so many laps, one at a time, and only the kinds switched on', () => {
  const director = new Director({ every: 20, random: () => 0.5 });
  const log = run(director, { ...none, safetyCar: true, star: true }, 100, {
    onAction: (action, lap) => director.windowOver(lap + 2),
  });
  assert.deepEqual(log.map(([lap]) => lap), [21, 43, 65, 87], 'the next one is counted from the end of the last');
  assert.ok(log.every(([, type]) => type === 'safetyCar' || type === 'star'));

  const stuck = new Director({ every: 20, random: () => 0.5 });
  assert.equal(run(stuck, { ...none, redLight: true }, 200).length, 1, 'no second event while the first is on');
});

test('which event comes is drawn from the ones switched on', () => {
  const draws = [0.5, 0, 0.5, 0.99];
  const director = new Director({ every: 10, random: () => draws.shift() ?? 0.5 });
  const log = run(director, { ...none, redLight: true, safetyCar: true, star: true }, 40, {
    onAction: (action, lap) => director.windowOver(lap),
  });
  assert.deepEqual(log.slice(0, 2).map(([, type]) => type), ['redLight', 'star']);
});

test('rain comes, lasts a few laps nobody knows beforehand, and comes back later', () => {
  const director = new Director({ every: 20, random: () => 0.5 });
  const log = run(director, { ...none, rain: true }, 200);
  assert.deepEqual(log.slice(0, 4).map(([, type]) => type), ['rain', 'sun', 'rain', 'sun']);
  const shower = log[1][0] - log[0][0];
  assert.ok(shower >= RAIN_LAPS[0] && shower <= RAIN_LAPS[1]);
  assert.ok(log[0][0] >= 20, 'not in the first laps');
  assert.ok(log[2][0] - log[1][0] >= 40, 'a long dry spell in between');
});

test('switching the rain off brings the sun out and the dry tyres back, in a shower or after it', () => {
  const director = new Director({ every: 4, random: () => 0 });
  const log = run(director, { ...none, rain: true }, 6);
  assert.deepEqual(log.map(([, type]) => type), ['rain']);
  const [sun] = director.check({ leaderLaps: 8, enabled: none });
  assert.deepEqual(sun, { type: 'sun', reset: true });
  assert.deepEqual(director.check({ leaderLaps: 9, enabled: none }), []);

  const later = new Director({ every: 4, random: () => 0 });
  assert.deepEqual(run(later, { ...none, rain: true }, 12).map(([, type]) => type), ['rain', 'sun']);
  assert.deepEqual(later.check({ leaderLaps: 13, enabled: none }), [{ type: 'sun', reset: true }], 'rain tyres still on');
});

test('a surprise box is for laps lost: three behind earns one, three more the next', () => {
  const director = new Director({ every: 20, random: () => 0 });
  const enabled = { ...none, box: true };
  const check = (leaderLaps, gap, lane = 1) => director.check({ leaderLaps, enabled, trailing: { lane, gap } });
  assert.deepEqual(check(10, 2), []);
  assert.deepEqual(check(11, 3), [{ type: 'box', lane: 1, gift: 'double' }]);
  assert.deepEqual(check(12, 6), [], 'not while the gift lasts');
  director.boxOver();
  assert.deepEqual(check(13, 6), [], 'nor straight after it');
  assert.equal(check(16, 5).length, 0, 'still the same three laps');
  assert.equal(check(20, 6).length, 1, 'three more lost');
  director.boxOver();
  assert.equal(check(30, 2).length, 0);
  assert.equal(check(40, 5).length, 1, 'caught up to two behind, then lost three again');
  director.boxOver();
  assert.equal(check(50, 3, 0).length, 1, 'now the other driver is behind');
  assert.deepEqual(director.check({ leaderLaps: 60, enabled, trailing: null }), [], 'nobody to help when racing alone');
});

test('boxes do not put off the other events, and a full tank is only for somebody low on fuel', () => {
  const director = new Director({ every: 20, random: () => 0.99 });
  const enabled = { ...none, box: true, star: true };
  const [box] = director.check({ leaderLaps: 5, enabled, trailing: { lane: 0, gap: 3, lowFuel: false } });
  assert.equal(box.gift, 'slow');
  director.boxOver();
  const next = run(director, enabled, 40, { from: 6, trailing: { lane: 0, gap: 3 } });
  assert.deepEqual(next, [[30, 'star']], 'planned at lap 5, a box or not');
  director.windowOver(32);
  const [fuel] = director.check({ leaderLaps: 33, enabled, trailing: { lane: 0, gap: 6, lowFuel: true } });
  assert.equal(fuel.gift, 'fuel');
  assert.equal(director.busy, false);
});

test('no event starts as the weather changes, nor on the two laps after', () => {
  const director = new Director({ every: 4, random: () => 0.5 });
  const log = run(director, { ...none, rain: true, star: true }, 40, {
    onAction: (action, lap) => action.type === 'star' && director.windowOver(lap),
  });
  const weather = log.filter(([, type]) => type !== 'star').map(([lap]) => lap);
  const stars = log.filter(([, type]) => type === 'star').map(([lap]) => lap);
  assert.ok(weather.length >= 2 && stars.length >= 4, JSON.stringify(log));
  for (const star of stars) {
    assert.ok(weather.every((change) => star < change - 2 || star >= change + 2), `star at ${star}: ${JSON.stringify(log)}`);
  }
});
