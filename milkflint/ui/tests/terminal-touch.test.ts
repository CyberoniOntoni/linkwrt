// What a finger selects in the terminal.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { between, reach, wordAt } from '../src/features/terminal/touch-select.ts';

const SEPARATORS = ' ()[]{}\',"`';

test('a held cell takes its word, and a gap only itself', () => {
  const cells = Array.from('uci show (lan)');
  assert.deepEqual(wordAt(cells, 5, SEPARATORS), { from: 4, to: 8 });
  assert.deepEqual(wordAt(cells, 0, SEPARATORS), { from: 0, to: 3 });
  assert.deepEqual(wordAt(cells, 11, SEPARATORS), { from: 10, to: 13 });
  assert.deepEqual(wordAt(cells, 3, SEPARATORS), { from: 3, to: 4 });
  // a wide letter fills two cells, the second one empty
  assert.deepEqual(wordAt(['a', '\u6f22', '', 'b', ' '], 2, SEPARATORS), { from: 0, to: 4 });
});

test('dragging on takes more, both ways, and never less than the word', () => {
  const word = { from: 4, to: 8 };
  assert.deepEqual(reach(word, 20), { from: 4, to: 21 });
  assert.deepEqual(reach(word, 1), { from: 1, to: 8 });
  assert.deepEqual(reach(word, 5), word);
});

test('a handle can pass the other one, and something stays selected', () => {
  assert.deepEqual(between(8, 3), { from: 3, to: 8 });
  assert.deepEqual(between(8, 12), { from: 8, to: 12 });
  assert.deepEqual(between(8, 8), { from: 8, to: 9 });
});
