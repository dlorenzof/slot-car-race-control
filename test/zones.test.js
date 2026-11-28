import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitTest, dragZone, rectFromPoints, guardStrips, MIN_ZONE } from '../src/zones.js';

const zone = { x: 0.2, y: 0.2, w: 0.4, h: 0.2 };
const reach = { x: 0.03, y: 0.03 };
const near = (actual, expected) =>
  Object.keys(expected).forEach((k) => assert.ok(Math.abs(actual[k] - expected[k]) < 1e-9, `${k}: ${actual[k]}`));

test('hitTest finds corners first, then the inside, then nothing', () => {
  assert.deepEqual(hitTest([null, zone], { x: 0.61, y: 0.41 }, reach), { lane: 1, handle: 'se' });
  assert.deepEqual(hitTest([null, zone], { x: 0.19, y: 0.21 }, reach), { lane: 1, handle: 'nw' });
  assert.deepEqual(hitTest([null, zone], { x: 0.4, y: 0.3 }, reach), { lane: 1, handle: 'move' });
  assert.equal(hitTest([null, zone], { x: 0.9, y: 0.9 }, reach), null);
});

test('moving a zone keeps its size and stays inside the picture', () => {
  near(dragZone(zone, 'move', { x: 0.3, y: 0.3 }, { x: 0.4, y: 0.35 }), { x: 0.3, y: 0.25, w: 0.4, h: 0.2 });
  near(dragZone(zone, 'move', { x: 0.3, y: 0.3 }, { x: 2, y: -2 }), { x: 0.6, y: 0, w: 0.4, h: 0.2 });
});

test('dragging a corner resizes from that corner and never below the minimum size', () => {
  near(dragZone(zone, 'se', { x: 0.6, y: 0.4 }, { x: 0.7, y: 0.5 }), { x: 0.2, y: 0.2, w: 0.5, h: 0.3 });
  near(dragZone(zone, 'nw', { x: 0.2, y: 0.2 }, { x: 0.1, y: 0.1 }), { x: 0.1, y: 0.1, w: 0.5, h: 0.3 });
  near(dragZone(zone, 'nw', { x: 0.2, y: 0.2 }, { x: 0.9, y: 0.9 }), {
    x: 0.6 - MIN_ZONE,
    y: 0.4 - MIN_ZONE,
    w: MIN_ZONE,
    h: MIN_ZONE,
  });
});

test('rectFromPoints works whichever way the box was dragged', () => {
  near(rectFromPoints({ x: 0.5, y: 0.1 }, { x: 0.2, y: 0.4 }), { x: 0.2, y: 0.1, w: 0.3, h: 0.3 });
});

test('guard strips lie on both sides of the track, just outside the lanes', () => {
  const lanes = [
    { x: 0.3, y: 0.4, w: 0.3, h: 0.1 },
    { x: 0.35, y: 0.52, w: 0.3, h: 0.1 },
  ];
  const [above, below] = guardStrips(lanes);
  near(above, { x: 0.35, y: 0.318, w: 0.25, h: 0.06 });
  near(below, { x: 0.35, y: 0.642, w: 0.25, h: 0.06 });
  const upright = lanes.map((zone) => ({ x: zone.y, y: zone.x, w: zone.h, h: zone.w }));
  const [left, right] = guardStrips(upright);
  near(left, { x: 0.318, y: 0.35, w: 0.06, h: 0.25 });
  near(right, { x: 0.642, y: 0.35, w: 0.06, h: 0.25 });
});

test('guard strips: one zone is enough when it is clearly longer one way; narrow zones leave room for the car', () => {
  const [above, below] = guardStrips([null, { x: 0.3, y: 0.5, w: 0.3, h: 0.1 }]);
  near(above, { x: 0.3, y: 0.44, w: 0.3, h: 0.05 });
  near(below, { x: 0.3, y: 0.61, w: 0.3, h: 0.05 });
  const thin = guardStrips([
    { x: 0.3, y: 0.44, w: 0.3, h: 0.02 },
    { x: 0.3, y: 0.56, w: 0.3, h: 0.02 },
  ]);
  near(thin[0], { x: 0.3, y: 0.318, w: 0.3, h: 0.06 });
});

test('guard strips: none off the picture, and none when the way the track runs is not clear', () => {
  const atTheTop = [
    { x: 0.3, y: 0.0, w: 0.3, h: 0.1 },
    { x: 0.3, y: 0.12, w: 0.3, h: 0.1 },
  ];
  assert.equal(guardStrips(atTheTop).length, 1);
  assert.deepEqual(guardStrips([null, null]), []);
  assert.deepEqual(guardStrips([{ x: 0.3, y: 0.3, w: 0.15, h: 0.2 }, null]), [], 'a square zone');
  const apart = [
    { x: 0.1, y: 0.4, w: 0.2, h: 0.1 },
    { x: 0.6, y: 0.52, w: 0.2, h: 0.1 },
  ];
  assert.deepEqual(guardStrips(apart), [], 'zones far apart along the track');
});
