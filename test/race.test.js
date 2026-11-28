import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Race, formatMs } from '../src/race.js';

function startedRace(options = {}) {
  const race = new Race({ drivers: ['Ana', 'José'], laps: 2, ...options });
  race.startCountdown();
  race.go(1000);
  return race;
}

// Start crossing at 1100 + lane * 50, then one lap every `lapMs`.
function drive(race, lane, laps, lapMs = 4000) {
  const start = 1100 + lane * 50;
  const events = [race.crossing(lane, start)];
  for (let i = 1; i <= laps; i++) events.push(race.crossing(lane, start + i * lapMs));
  return events;
}

test('first crossing starts the lap clock, later crossings are laps', () => {
  const race = startedRace();
  assert.equal(race.crossing(0, 1200).type, 'start');
  const lap = race.crossing(0, 5200);
  assert.deepEqual(lap, {
    type: 'lap',
    lane: 0,
    lap: 1,
    lapMs: 4000,
    best: true,
    fastest: false,
    manual: false,
    leadChange: false,
  });
});

test('crossings faster than the minimum lap time are ignored, and the minimum can be changed', () => {
  const race = startedRace();
  race.crossing(0, 1200);
  assert.equal(race.crossing(0, 1500), null);
  assert.equal(race.lanes[0].laps.length, 0);

  const quick = startedRace({ minLapMs: 200 });
  quick.crossing(0, 1200);
  assert.equal(quick.crossing(0, 1500).type, 'lap');
});

test('a jump start is reported once per lane and can cost a lap', () => {
  const race = new Race({ drivers: ['Ana', 'José'], laps: 2 });
  race.startCountdown();
  assert.deepEqual(race.crossing(1, 500), { type: 'jumpStart', lane: 1, penaltyLaps: 0 });
  assert.equal(race.crossing(1, 700), null);
  assert.equal(race.lanes[1].lastCross, null);

  const strict = new Race({ drivers: ['Ana', 'José'], laps: 2, jumpStartPenaltyLaps: 1 });
  strict.startCountdown();
  assert.equal(strict.crossing(1, 500).penaltyLaps, 1);
  strict.go(1000);
  assert.equal(strict.lapCount(1), -1);
  const events = drive(strict, 1, 3);
  assert.deepEqual(events.map((event) => event.type), ['start', 'lap', 'lap', 'finish']);
});

test('race finishes with positions once every lane completes its laps', () => {
  const race = startedRace();
  race.crossing(0, 1100);
  race.crossing(1, 1150);
  race.crossing(0, 5000);
  race.crossing(1, 5500);
  const win = race.crossing(0, 8000);
  assert.equal(win.type, 'finish');
  assert.equal(win.position, 1);
  assert.equal(win.totalMs, 7000);
  assert.equal(win.best, true);
  assert.equal(race.state, 'racing');
  assert.equal(race.crossing(0, 12000), null);

  assert.equal(race.crossing(1, 10000).position, 2);
  assert.equal(race.state, 'finished');
  assert.equal(race.endReason, 'complete');
  assert.equal(race.winner, 0);
});

test('the race ends by itself some time after the winner if the other car never finishes', () => {
  const race = startedRace({ graceMs: 20000 });
  drive(race, 0, 2);
  drive(race, 1, 1);
  assert.equal(race.tick(9100 + 19000), null);
  assert.deepEqual(race.tick(9100 + 20000), { type: 'timeout' });
  assert.equal(race.state, 'finished');
  assert.deepEqual(race.lanes.map((lane) => lane.position), [1, 2]);
  assert.equal(race.lanes[1].totalMs, null);
});

test('stop ends the race and ranks by laps, then by who got there first', () => {
  const race = startedRace({ laps: 10 });
  drive(race, 0, 2);
  drive(race, 1, 2, 3000);
  assert.equal(race.stop(20000), true);
  assert.equal(race.state, 'finished');
  assert.deepEqual(race.lanes.map((lane) => lane.position), [2, 1]);
  assert.equal(race.winner, 1);
  assert.equal(race.stop(21000), false);
});

test('a lane without a driver is ignored, so one driver can finish a race alone', () => {
  const race = startedRace({ drivers: ['Ana', null] });
  assert.equal(race.crossing(1, 1100), null);
  const events = drive(race, 0, 2);
  assert.equal(events.at(-1).type, 'finish');
  assert.equal(race.state, 'finished');
  assert.equal(race.winner, null, 'nobody to beat');
  assert.equal(race.leader, null);
});

test('a head start counts on the scoreboard and shortens the race for that lane', () => {
  const race = startedRace({ laps: 3, handicaps: [2, 0] });
  assert.equal(race.lapCount(0), 2);
  const events = drive(race, 0, 1);
  assert.equal(events.at(-1).type, 'finish');
  assert.equal(events.at(-1).lap, 3);

  const capped = startedRace({ laps: 3, handicaps: [9, 0] });
  assert.equal(capped.lapCount(0), 2, 'at least one lap must be driven');
});

test('the leader is tracked and a change of leader is reported', () => {
  const race = startedRace({ laps: 10 });
  race.crossing(0, 1100);
  race.crossing(1, 1150);
  assert.equal(race.leader, 0);
  assert.equal(race.crossing(0, 5100).leadChange, false, 'was already leading');
  assert.equal(race.crossing(1, 5150).leadChange, false, 'same lap, but later');
  assert.equal(race.crossing(1, 8000).leadChange, true);
  assert.equal(race.leader, 1);
});

test('fastest lap is only news when it beats a lap somebody already set', () => {
  const race = startedRace({ laps: 10 });
  race.crossing(0, 1100);
  race.crossing(1, 1150);
  assert.equal(race.crossing(0, 5100).fastest, false);
  assert.equal(race.crossing(1, 4650).fastest, true);
  assert.equal(race.crossing(0, 9000).fastest, false);
  assert.deepEqual(race.fastest, { lane: 1, ms: 3500 });
});

test('removing a lap undoes the crossing: the next lap runs from the crossing before', () => {
  const race = startedRace({ laps: 10 });
  drive(race, 0, 1);
  race.crossing(0, 7000);
  assert.deepEqual(race.removeLap(0), { type: 'removed', lane: 0, lapMs: 1900 });
  assert.deepEqual(race.lanes[0].laps, [4000]);
  assert.equal(race.crossing(0, 9100).lapMs, 4000);
  race.removeLap(0);
  race.removeLap(0);
  assert.equal(race.lanes[0].bestMs, null);
  assert.equal(race.removeLap(0).lapMs, null, 'the start crossing');
  assert.equal(race.lanes[0].lastCross, null);
  assert.equal(race.removeLap(0), null);
});

test('removing the lap that finished the race puts the race back on', () => {
  const race = startedRace();
  drive(race, 1, 2);
  drive(race, 0, 2, 4100);
  assert.equal(race.state, 'finished');
  assert.equal(race.winner, 1);
  race.removeLap(1);
  assert.equal(race.state, 'racing');
  assert.deepEqual(race.lanes.map((lane) => lane.position), [1, null]);
  assert.equal(race.crossing(1, 20000).position, 2);
  assert.equal(race.winner, 0);
});

test('timed mode: most laps when the time runs out wins', () => {
  const race = startedRace({ mode: 'timed', durationMs: 10000 });
  drive(race, 0, 2, 3000);
  drive(race, 1, 1, 3000);
  assert.equal(race.state, 'racing', 'no lap target');
  assert.equal(race.tick(10999), null);
  assert.deepEqual(race.tick(11020), { type: 'timeUp' });
  assert.equal(race.endTime, 11000);
  assert.equal(race.winner, 0);
  assert.equal(race.crossing(1, 11100), null);

  const unticked = startedRace({ mode: 'timed', durationMs: 10000 });
  drive(unticked, 0, 2, 3000);
  assert.equal(unticked.crossing(0, 11100), null, 'a crossing after time is up does not count');
  assert.equal(unticked.state, 'finished');
});

test('practice mode runs until stopped and has no winner', () => {
  const race = startedRace({ mode: 'practice' });
  drive(race, 0, 5);
  assert.equal(race.state, 'racing');
  assert.equal(race.tick(1e9), null);
  race.stop(30000);
  assert.equal(race.winner, null);
});

test('a lap is marked manual when either of its crossings was entered by hand', () => {
  const race = startedRace({ laps: 10 });
  race.crossing(0, 1100);
  assert.equal(race.crossing(0, 5000, { manual: true }).manual, true);
  assert.equal(race.crossing(0, 9000).manual, true);
  assert.equal(race.crossing(0, 13000).manual, false);
});

test('formatMs shows seconds, and minutes only when needed', () => {
  assert.equal(formatMs(4321), '04.32');
  assert.equal(formatMs(75500), '1:15.50');
  assert.equal(formatMs(null), '–');
});

test('red light: crossing on red costs a lap, after a moment to react', () => {
  const race = startedRace({ laps: 10, redGraceMs: 1000 });
  drive(race, 0, 1);
  drive(race, 1, 1);
  race.setRedLight(8000);
  const quick = race.crossing(0, 8900);
  assert.equal(quick.ranRedLight, undefined, 'still within the time to react');
  assert.equal(race.lapCount(0), 2);
  const late = race.crossing(1, 9200);
  assert.equal(late.ranRedLight, true);
  assert.equal(late.lap, 1, 'the lap is driven but the penalty takes it away');
  race.clearRedLight();
  assert.equal(race.crossing(1, 13200).ranRedLight, undefined);
  assert.equal(race.lapCount(1), 2);
});

test('red light: taking back a crossing that ran the red light takes back its penalty', () => {
  const race = startedRace({ laps: 10 });
  drive(race, 0, 1);
  race.setRedLight(6000);
  race.crossing(0, 9100);
  assert.equal(race.lapCount(0), 1);
  race.removeLap(0);
  assert.equal(race.lapCount(0), 1);
  assert.equal(race.lanes[0].penalty, 0);
});

test('red light: the pumps are off until it is green again', () => {
  const race = startedRace({ laps: 10, fuelLaps: 4, refuelMs: 3000 });
  drive(race, 0, 2);
  race.setRedLight(10000);
  assert.equal(race.refuel(0, 1500), null);
  assert.equal(race.refuel(0, Infinity), null, 'not by hand either');
  race.clearRedLight();
  assert.equal(race.refuel(0, 1500).full, true);
});

test('fuel: laps burn fuel, an empty tank stops laps counting, standing on the line fills it', () => {
  const race = startedRace({ laps: 10, fuelLaps: 2, refuelMs: 3000 });
  const events = drive(race, 0, 3);
  assert.deepEqual(events.map((event) => [event.type, event.fuel]), [
    ['start', undefined],
    ['lap', 1],
    ['lap', 0],
    ['noFuel', undefined],
  ]);
  assert.equal(race.lapCount(0), 2);
  assert.deepEqual(race.refuel(0, 1500), { type: 'refuel', lane: 0, fuel: 1, full: false }, 'half the time, half a tank');
  assert.equal(race.refuel(0, 1500).full, true);
  assert.equal(race.refuel(0, 1500), null, 'already full');
  const next = race.crossing(0, 1100 + 4 * 4000);
  assert.equal(next.type, 'lap');
  assert.equal(next.lapMs, 4000, 'timed from the crossing that did not count');
  assert.equal(race.refuel(1, 1000), null, 'lane 2 has not used any fuel');
});

test('fuel: a short stop gives a little fuel, and any fuel at all is enough for one more lap', () => {
  const race = startedRace({ laps: 10, fuelLaps: 20, refuelMs: 3000 });
  race.lanes[0].fuel = 0;
  race.crossing(0, 1100);
  assert.equal(race.refuel(0, 60).fuel, 0.4);
  assert.deepEqual([race.crossing(0, 5100).type, race.lanes[0].fuel], ['lap', 0]);
  assert.equal(race.crossing(0, 9100).type, 'noFuel');
  assert.equal(race.refuel(0, Infinity).full, true, 'filled by hand');
});

test('without the fuel game there is no fuel in the events and no pit stop', () => {
  const race = startedRace({ laps: 10 });
  assert.equal(drive(race, 0, 1).at(-1).fuel, undefined);
  assert.equal(race.refuel(0, 3000), null);
});

test('slow zone: a lap driven inside it quicker than allowed costs the lap', () => {
  const race = startedRace({ laps: 50 });
  drive(race, 0, 2, 3000);
  drive(race, 1, 2, 3000);
  assert.equal(race.startSlow(8000, 12000, { lapMs: 4500 }), 4500);
  assert.equal(race.slowLimit(0, 9000), 4500);
  assert.equal(race.crossing(0, 10100).tooFast, undefined, 'this lap began before the zone');
  assert.equal(race.lapCount(0), 3);
  const fast = race.crossing(0, 13100);
  assert.equal(fast.tooFast, true);
  assert.equal(fast.lap, 3, 'driven, but taken away');
  assert.equal(race.crossing(0, 17700).tooFast, undefined, 'slow enough');
  assert.equal(race.lapCount(0), 4);
  assert.equal(race.slowLimit(0, 20000), null);
  assert.equal(race.crossing(0, 20700).tooFast, undefined, 'the zone is over, so a quick lap is fine');
  race.removeLap(0);
  race.removeLap(0);
  race.removeLap(0);
  assert.equal(race.lapCount(0), 3, 'taking the fast lap back gives back the lap it cost');
});

test('slow zone: it can be for one driver only, and the limit comes from the slowest driver', () => {
  const race = startedRace({ laps: 50 });
  assert.equal(race.slowLap(), 4100, 'nobody has driven yet: a good deal over the shortest lap');
  drive(race, 0, 3, 3000);
  drive(race, 1, 3, 4000);
  assert.equal(race.slowLap(), 5400);
  race.startSlow(14000, 10000, { lanes: [0] });
  assert.equal(race.slowLimit(0, 15000), 5400);
  assert.equal(race.slowLimit(1, 15000), null);
  race.crossing(1, 17150);
  assert.equal(race.crossing(1, 20150).tooFast, undefined);
});

test('star laps: every lap that ends in them counts double', () => {
  const race = startedRace({ laps: 50 });
  drive(race, 0, 2, 3000);
  race.startDouble(8000, 10000);
  assert.equal(race.isDouble(0, 9000), true);
  const lap = race.crossing(0, 10100);
  assert.equal(lap.double, true);
  assert.equal(lap.lap, 4);
  race.removeLap(0);
  assert.equal(race.lapCount(0), 2, 'taking it back takes both');
  race.crossing(0, 10100);
  assert.equal(race.crossing(0, 19000).double, undefined, 'over');
  assert.equal(race.lapCount(0), 5);
});

test('star laps can win the race', () => {
  const race = startedRace({ laps: 4 });
  drive(race, 0, 2, 3000);
  race.startDouble(8000, 10000);
  assert.equal(race.crossing(0, 10100).type, 'finish');
});

test('rain: on the wrong tyres every third lap does not count, until the car stops to change them', () => {
  const race = startedRace({ laps: 50, tyreMs: 2000, skidEvery: 3 });
  race.crossing(0, 1100);
  race.setWeather('rain');
  assert.equal(race.wrongTyres(0), true);
  const laps = [4100, 7100, 10100].map((time) => race.crossing(0, time));
  assert.deepEqual(laps.map((lap) => lap.skid), [undefined, undefined, true]);
  assert.equal(race.lapCount(0), 2);
  assert.deepEqual(race.changeTyres(0, 1000), { type: 'tyres', lane: 0, tyres: 'dry', share: 0.5, done: false });
  assert.deepEqual(race.changeTyres(0, 1000), { type: 'tyres', lane: 0, tyres: 'rain', share: 1, done: true });
  assert.equal(race.changeTyres(0, 1000), null, 'nothing to change');
  for (const time of [14100, 17100, 20100]) assert.equal(race.crossing(0, time).skid, undefined);
  assert.equal(race.lapCount(0), 5);

  race.setWeather('dry');
  assert.equal(race.wrongTyres(0), true, 'rain tyres on a dry track skid too');
  race.setRedLight(21000);
  assert.equal(race.changeTyres(0, 2000), null, 'the pit is closed on red');
  race.clearRedLight();
  race.setWeather('dry', { resetTyres: true });
  assert.equal(race.wrongTyres(0), false);
});

test('freeLaps leaves out laps entered by hand and laps the race itself slowed down', () => {
  const race = startedRace({ laps: 50, fuelLaps: 10 });
  race.crossing(0, 1100);
  race.crossing(0, 4100);
  race.setRedLight(5000);
  race.crossing(0, 7600); // stood at the red light
  race.clearRedLight();
  race.crossing(0, 10600); // set off from the red light
  race.crossing(0, 13600);
  race.refuel(0, 1000);
  race.crossing(0, 18100); // pit stop
  race.crossing(0, 21100, { manual: true });
  race.crossing(0, 24100); // timed from a crossing entered by hand
  race.crossing(0, 27200);
  assert.deepEqual(race.lanes[0].laps, [3000, 3500, 3000, 3000, 4500, 3000, 3000, 3100]);
  assert.deepEqual(race.freeLaps(0), [3000, 3000, 3100]);
});
