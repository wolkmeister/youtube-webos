import assert from 'node:assert/strict';
import test from 'node:test';
import { canLearn, colorOf, readButtons } from '../src/kid/keys.js';

const color = (evt, only, own) =>
  colorOf({ charCode: 0, keyCode: 0, ...evt }, only, own);

test('finds a color in any place that a TV puts it', () => {
  assert.equal(color({ charCode: 403 }), 'red');
  assert.equal(color({ keyCode: 403 }), 'red');
  assert.equal(color({ key: 'ColorF0Red' }), 'red');
  assert.equal(color({ charCode: 172 }), 'green');
  assert.equal(color({ keyCode: 40 }), null);
});

test('a keyboard key counts as a color only when nothing can be typed', () => {
  assert.equal(color({ keyCode: 191 }), null);
  assert.equal(color({ keyCode: 191 }, true), 'blue');
});

test('taught buttons come first', () => {
  const own = { 1009: 'red', 404: 'blue' };
  assert.equal(color({ keyCode: 1009 }, false, own), 'red');
  assert.equal(color({ charCode: 1009 }, false, own), 'red');
  assert.equal(color({ keyCode: 404 }, false, own), 'blue');
});

test('damaged or dangerous saved buttons are dropped', () => {
  for (const bad of [null, '', '{', '7', '[]']) {
    assert.deepEqual(readButtons(bad), {});
  }
  assert.deepEqual(
    readButtons('{"40":"red","13":"green","x":"blue","1009":"red","5":"pink"}'),
    { 1009: 'red' }
  );
  assert.equal(canLearn(40), false);
  assert.equal(canLearn(461), false);
  assert.equal(canLearn(1009), true);
});
