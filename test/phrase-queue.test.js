import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhraseQueue } from '../src/phrase-queue.js';

test('the most important fresh phrase goes next; old ones are dropped', () => {
  const queue = new PhraseQueue();
  queue.add({ text: 'fast lap', priority: 0, expires: 2000 });
  queue.add({ text: 'last lap', priority: 1, expires: 2500 });
  queue.add({ text: 'record', priority: 2, expires: 5000 });
  queue.add({ text: 'new leader', priority: 1, expires: 2600 });
  assert.equal(queue.next(1000).text, 'record');
  assert.equal(queue.next(1500).text, 'last lap', 'same priority: first in, first out');
  assert.equal(queue.next(2550).text, 'new leader');
  assert.equal(queue.next(2560), null);
  queue.add({ text: 'stale', priority: 3, expires: 3000 });
  assert.equal(queue.next(3000), null);
});

test('keep drops what is less important', () => {
  const queue = new PhraseQueue();
  queue.add({ text: 'rain', priority: 3, expires: 9000 });
  queue.add({ text: 'low fuel', priority: 2, expires: 9000 });
  queue.keep(3);
  assert.equal(queue.next(1000).text, 'rain');
  assert.equal(queue.next(1000), null);
});
