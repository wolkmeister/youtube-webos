import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COLORS,
  LEVELS,
  makePuzzle,
  seeded,
  solve
} from '../src/kid/puzzles.js';
import { addResult, emptyProgress, readProgress } from '../src/kid/progress.js';

for (let level = 1; level <= LEVELS.length; level++) {
  test(`level ${level}: every puzzle has one answer, and it is offered`, () => {
    const answers = new Map(COLORS.map((c) => [c, 0]));
    const pictures = new Set();
    for (let seed = 0; seed < 2000; seed++) {
      const p = makePuzzle(level, seeded(seed * 7919 + level));
      assert.equal(p.level, level, 'the fallback puzzle was used');
      assert.deepEqual(solve(p), [p.answer]);
      assert.ok(p.choices.includes(p.answer));
      assert.deepEqual(
        p.choices,
        COLORS.filter((c) => p.choices.includes(c))
      );
      assert.equal(p.choices.length, level === 1 ? 2 : 4);
      if (p.kind !== 'match') {
        assert.equal(p.cells.filter((c) => c === null).length, 1);
      }
      answers.set(p.answer, answers.get(p.answer) + 1);
      pictures.add(p.shape + p.cells.join());
    }
    for (const [color, n] of answers) {
      assert.ok(n > 350 && n < 650, `${color} was the answer ${n} times`);
    }
    assert.ok(pictures.size >= 24, `only ${pictures.size} pictures`);
  });
}

test('the solver finds no answer in a picture without a rule', () => {
  const quilt = {
    kind: 'quilt',
    across: 3,
    cells: ['red', 'blue', 'green', 'green', 'red', 'red', 'blue', 'red', null]
  };
  assert.deepEqual(solve(quilt), []);
  const row = {
    kind: 'next',
    across: 5,
    cells: ['red', 'blue', 'green', 'red', null]
  };
  assert.deepEqual(solve(row), []);
});

test('a level that is out of range still gives a puzzle', () => {
  assert.equal(makePuzzle(0).level, 1);
  assert.equal(makePuzzle(99).level, LEVELS.length);
  assert.equal(makePuzzle(NaN).level, 1);
});

test('four of five on the first press moves up', () => {
  let p = emptyProgress();
  for (const right of [true, false, true, true]) p = addResult(p, right);
  assert.equal(p.level, 1);
  p = addResult(p, true);
  assert.equal(p.level, 2);
  assert.deepEqual(p.recent, []);
  assert.equal(p.solved, 5);
  assert.equal(p.first, 4);
});

test('three misses in a row move down, and level 1 is the floor', () => {
  let p = { ...emptyProgress(), level: 3 };
  for (let i = 0; i < 3; i++) p = addResult(p, false);
  assert.equal(p.level, 2);
  for (let i = 0; i < 12; i++) p = addResult(p, false);
  assert.equal(p.level, 1);
});

test('the top level holds, and a fixed level never moves', () => {
  let p = { ...emptyProgress(), level: LEVELS.length };
  for (let i = 0; i < 9; i++) p = addResult(p, true);
  assert.equal(p.level, LEVELS.length);
  p = emptyProgress();
  for (let i = 0; i < 9; i++) p = addResult(p, true, false);
  assert.equal(p.level, 1);
  assert.equal(p.solved, 9);
});

test('damaged saved progress is repaired', () => {
  for (const bad of [null, '', '{', '[]', '7', '{"level":"x","recent":4}']) {
    assert.deepEqual(readProgress(bad), emptyProgress());
  }
  const odd = readProgress(
    '{"level":44,"solved":3,"first":9,"recent":[1,true]}'
  );
  assert.equal(odd.level, LEVELS.length);
  assert.equal(odd.first, 3);
  assert.deepEqual(odd.recent, [false, true]);
});
