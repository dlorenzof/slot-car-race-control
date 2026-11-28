import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fireworks } from '../src/fireworks.js';

test('the show bursts into sparks in the given colours, stays on screen and ends by itself', () => {
  const show = new Fireworks({ colors: ['#e63946', '#ffd23f'], aspect: 2, durationMs: 3000 });
  let most = 0;
  let steps = 0;
  const colors = new Set();
  while (show.step(16)) {
    steps++;
    most = Math.max(most, show.sparks.length);
    for (const spark of show.sparks) {
      colors.add(spark.color);
      assert.ok(spark.y > -0.2 && spark.y < 1.2 && spark.x > -0.2 && spark.x < 2.2, 'spark flew off the screen');
    }
    assert.ok(steps < 1000, 'the show never ended');
  }
  assert.ok(most > 100, `only ${most} sparks at once`);
  assert.ok(colors.has('#e63946') && colors.has('#ffd23f'));
  assert.ok(steps * 16 >= 3000 && steps * 16 < 6000, `lasted ${steps * 16} ms`);
  assert.equal(show.sparks.length, 0);
});
