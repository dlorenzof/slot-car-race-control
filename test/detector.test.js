import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZoneDetector, colorDistance, solidShare } from '../src/detector.js';

const PIXELS = 100;
const FRAME_MS = 33;

// A grey zone where the first `carPixels` pixels are covered by a car.
function frame(carPixels = 0, base = 60, car = [230, 230, 230]) {
  const data = new Uint8ClampedArray(PIXELS * 4);
  for (let p = 0; p < PIXELS; p++) {
    data.set(p < carPixels ? [...car, 255] : [base, base, base, 255], p * 4);
  }
  return data;
}

// Feeds frames at a steady frame rate and collects what update() returned.
function feeder(detector, frameMs = FRAME_MS) {
  let now = 0;
  const feed = (data, times = 1, options) => {
    let crossings = 0;
    for (let i = 0; i < times; i++) {
      if (detector.update(data, now, options)) crossings++;
      now += frameMs;
    }
    return crossings;
  };
  feed(frame(), 2);
  return feed;
}

test('a car counts once it has gone through, timed from when it entered', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  assert.equal(feed(frame(50), 3), 0, 'still in the zone');
  assert.equal(feed(frame()), 1);
  assert.equal(detector.crossedAt, 2 * FRAME_MS);
  assert.equal(feed(frame(), 3), 0);
  assert.equal(feed(frame(50), 2), 0);
  assert.equal(feed(frame()), 1, 'the next car');
  assert.equal(detector.crossedAt, 9 * FRAME_MS);
});

test('small changes and slow lighting drift do not trigger', () => {
  const feed = feeder(new ZoneDetector());
  assert.equal(feed(frame(5)), 0);
  for (let base = 60; base <= 140; base += 1) {
    assert.equal(feed(frame(0, base)), 0, `drift to ${base}`);
  }
});

for (const frameMs of [16, 33, 66]) {
  test(`a car that stops in the zone has crossed, after the same time at ${Math.round(1000 / frameMs)} fps`, () => {
    const detector = new ZoneDetector({ settleMs: 400 });
    const feed = feeder(detector, frameMs);
    assert.equal(feed(frame(50), Math.floor(300 / frameMs)), 0);
    assert.equal(detector.active, true, 'still waiting at 0.3 s');
    assert.equal(feed(frame(50), Math.ceil(200 / frameMs) + 1), 1);
    assert.equal(detector.crossedAt, 2 * frameMs, 'timed from when it entered');
    assert.equal(detector.active, false, 'absorbed by 0.5 s');
    assert.equal(detector.occupied, true);
  });
}

test('a parked car driving or being lifted away is not a crossing, and the zone works again at once', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  assert.equal(feed(frame(50), 21), 1, 'stopping');
  assert.equal(feed(frame(), 20), 0, 'leaving');
  assert.equal(detector.active, false);
  assert.equal(detector.occupied, false);
  assert.equal(feed(frame(50), 2) + feed(frame()), 1, 'next car');
});

test('a car that drives through next to something parked is still counted', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  feed(frame(30), 20);
  assert.equal(detector.occupied, true);
  assert.equal(feed(frame(80), 2), 0);
  assert.equal(feed(frame(30)), 1, 'counted when the picture is back to what it was');
  assert.equal(feed(frame(80), 2) + feed(frame(30)), 1, 'and so is the one after it');
});

test('a zone that keeps changing without settling is accepted after stuckMs', () => {
  const detector = new ZoneDetector({ stuckMs: 1000 });
  const feed = feeder(detector);
  for (let i = 0; i < 40; i++) feed(frame(i % 2 ? 50 : 90));
  assert.equal(detector.active, false);
});

test('with a car colour learned, other colours passing through are ignored', () => {
  const red = [200, 30, 30];
  const skin = [200, 150, 120];
  const detector = new ZoneDetector();
  detector.targetColor = red;
  const feed = feeder(detector);
  assert.equal(feed(frame(50, 60, skin), 3) + feed(frame(), 2), 0, 'a hand');
  assert.equal(detector.lastPass.ignored, 'colour');
  assert.equal(feed(frame(50, 60, [30, 60, 200]), 3) + feed(frame(), 2), 0, 'the other car');
  assert.equal(feed(frame(50, 60, [120, 35, 35]), 3) + feed(frame(), 2), 1, 'the right car, darker from motion blur');
});

test('a car whose nose is another colour is counted, because its body shows later', () => {
  const detector = new ZoneDetector();
  detector.targetColor = [200, 30, 30];
  const feed = feeder(detector);
  feed(frame(25, 60, [20, 20, 20]));
  feed(frame(60, 60, [200, 30, 30]), 2);
  assert.equal(feed(frame()), 1);
});

test('lastPass reports the peak level, the colour at the peak and whether it counted', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  feed(frame(30, 60, [200, 30, 30]));
  feed(frame(60, 60, [200, 30, 30]));
  feed(frame());
  assert.deepEqual(detector.lastPass, {
    since: 2 * FRAME_MS,
    peak: 0.6,
    color: [200, 30, 30],
    counted: true,
    settled: false,
    ignored: null,
  });
});

test('colorDistance ignores brightness', () => {
  assert.ok(colorDistance([200, 30, 30], [100, 15, 15]) < 0.001);
  assert.ok(colorDistance([200, 30, 30], [30, 60, 200]) > 1);
});

test('parked is true exactly while a car stands still in the zone', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  feed(frame(50), 2);
  feed(frame(), 5);
  assert.equal(detector.parked, false, 'driving through is not parking');
  feed(frame(50), 11);
  assert.equal(detector.parked, false, 'not yet sure it has stopped');
  feed(frame(50), 5);
  assert.equal(detector.parked, true);
  feed(frame(50), 60);
  assert.equal(detector.parked, true, 'still there two seconds later');
  feed(frame(20));
  assert.equal(detector.parked, false, 'the moment it moves');
  feed(frame(), 30);
  assert.equal(detector.parked, false);
});

test('a parked car of the wrong colour is not parked for this lane', () => {
  const detector = new ZoneDetector();
  detector.targetColor = [200, 30, 30];
  const feed = feeder(detector);
  feed(frame(50, 60, [30, 60, 200]), 30);
  assert.equal(detector.occupied, true);
  assert.equal(detector.parked, false);
});

test('while blocked, a hand passing through is not a crossing, and the next car still is', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  assert.equal(feed(frame(80), 3, { blocked: true }), 0);
  assert.equal(feed(frame(80), 3), 0, 'still the same hand once the guard is quiet');
  assert.equal(feed(frame(), 2), 0);
  assert.equal(detector.lastPass.ignored, 'guard');
  assert.equal(feed(frame(50), 2) + feed(frame()), 1);
});

test('a hand that comes while the car is in the zone spoils that crossing', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  feed(frame(50), 2);
  feed(frame(90), 2, { blocked: true });
  assert.equal(feed(frame(), 2), 0);
});

test('a track pushed while blocked is not a lap and not a parked car, and cars count on the new picture', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  assert.equal(feed(frame(40), 1, { blocked: true }), 0);
  assert.equal(feed(frame(40), 20), 0);
  assert.equal(detector.active, false, 'the pushed track is the picture now');
  assert.equal(detector.parked, false, 'so nobody gets fuel');
  assert.equal(feed(frame(80), 2) + feed(frame(40)), 1, 'a car over the new picture');
  assert.equal(feed(frame(80), 2) + feed(frame(40)), 1, 'and the one after it');
});

test('both zones changing together and staying changed is the track being moved, not two cars', () => {
  const [a, b] = [new ZoneDetector(), new ZoneDetector()];
  let now = 0;
  const feed = (dataA, dataB, times = 1) => {
    let crossings = 0;
    for (let i = 0; i < times; i++) {
      if (a.update(dataA, now, { other: b })) crossings++;
      if (b.update(dataB, now, { other: a })) crossings++;
      now += FRAME_MS;
    }
    return crossings;
  };
  feed(frame(), frame(), 2);
  assert.equal(feed(frame(40), frame(30), 30), 0);
  assert.deepEqual([a.parked, b.parked], [false, false], 'nobody gets fuel');
  assert.deepEqual([a.lastPass.ignored, b.lastPass.ignored], ['moved', 'moved']);

  assert.equal(feed(frame(90), frame(80), 3) + feed(frame(40), frame(30)), 2, 'two cars side by side still count');
  feed(frame(40), frame(30), 3);

  feed(frame(90), frame(30));
  feed(frame(90), frame(80), 3);
  assert.equal(feed(frame(90), frame(30), 20), 2, 'one stops on the line while the other drives past');
  assert.deepEqual([a.parked, b.parked], [true, false]);
});

// Whole rows of a 10 x 10 zone changed.
function rows(...changed) {
  const data = frame();
  for (const row of changed) for (let x = 0; x < 10; x++) data.set([230, 230, 230, 255], (row * 10 + x) * 4);
  return data;
}

test('thin lines are a nudged track, not a car; a blob of the same size is a car', () => {
  const detector = new ZoneDetector();
  const feed = feeder(detector);
  assert.equal(feed(rows(1, 4, 7), 3, { width: 10 }) + feed(frame(), 2, { width: 10 }), 0);
  assert.equal(detector.lastPass.ignored, 'lines');
  assert.equal(feed(rows(3, 4, 5), 3, { width: 10 }) + feed(frame(), 2, { width: 10 }), 1);
});

test('solidShare: the share of changed pixels with changed pixels all around', () => {
  const mask = (data) => Uint8Array.from({ length: PIXELS }, (_, p) => (data[p * 4] === 230 ? 1 : 0));
  assert.equal(solidShare(mask(frame()), 10), 0);
  assert.equal(solidShare(mask(rows(1, 4, 7)), 10), 0);
  assert.equal(solidShare(mask(rows(2, 3)), 10), 0, 'two pixels thick is still a line');
  assert.equal(solidShare(mask(rows(3, 4, 5)), 10), 1 / 3);
  assert.equal(solidShare(mask(frame(100)), 10), 1);
});
