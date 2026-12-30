/**
 * Color puzzles. Every answer is one of the four color buttons on the remote.
 * This file has no access to the page, so `node --test` can run it.
 */

/** In the order of the buttons on the remote. */
export const COLORS = ['red', 'green', 'yellow', 'blue'];

export const SHAPES = ['balloon', 'star', 'heart', 'fish', 'flower', 'circle'];

export const LEVELS = [
  'Match, two colors',
  'Match, four colors',
  'What comes next, two colors',
  'What comes next, doubles',
  'What comes next, three colors',
  'Missing square, two colors',
  'Missing square, three colors',
  'Missing square, mirror quilt'
];

/**
 * @typedef {'red' | 'green' | 'yellow' | 'blue'} Color
 * @typedef {object} Puzzle
 * @property {number} level 1 to 8
 * @property {'match' | 'next' | 'quilt'} kind
 * @property {string} shape Shape used to draw a match or a row
 * @property {(Color | null)[]} cells Colors to draw. `null` is the gap.
 * @property {number} across Cells in one row
 * @property {Color[]} choices Buttons that are offered, in remote order
 * @property {Color} answer
 */

/** Small repeatable random number generator (mulberry32). */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, rand) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const pickOne = (list, rand) => list[Math.floor(rand() * list.length)];
const inRemoteOrder = (list) => COLORS.filter((c) => list.includes(c));

function match(rand, howMany) {
  const colors = shuffled(COLORS, rand).slice(0, howMany);
  return {
    kind: 'match',
    cells: [colors[0]],
    across: 1,
    choices: inRemoteOrder(colors),
    answer: colors[0]
  };
}

function row(rand, units, shown) {
  const [a, b, c] = shuffled(COLORS, rand);
  const unit = pickOne(units, rand)
    .split('')
    .map((ch) => ({ a, b, c })[ch]);
  const cells = [];
  for (let i = 0; i < shown; i++) cells.push(unit[i % unit.length]);
  return {
    kind: 'next',
    cells: [...cells, null],
    across: shown + 1,
    choices: COLORS.slice(),
    answer: unit[shown % unit.length]
  };
}

function quilt(rand, size, colorAt) {
  const cells = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) cells.push(colorAt(x, y));
  }
  const gap = Math.floor(rand() * cells.length);
  const answer = cells[gap];
  cells[gap] = null;
  return {
    kind: 'quilt',
    cells,
    across: size,
    choices: COLORS.slice(),
    answer
  };
}

function plainQuilt(rand, howMany) {
  const c = shuffled(COLORS, rand).slice(0, howMany);
  const rules = [
    (x) => c[x % howMany],
    (x, y) => c[y % howMany],
    (x, y) => c[(x + y) % howMany]
  ];
  if (howMany > 2) rules.push((x, y) => c[(x + howMany - (y % howMany)) % 3]);
  return quilt(rand, 3, pickOne(rules, rand));
}

function mirrorQuilt(rand) {
  const half = [];
  // Two different colors in each half row, so the mirror is what gives it away.
  for (let i = 0; i < 4; i++) half.push(...shuffled(COLORS, rand).slice(0, 2));
  return quilt(rand, 4, (x, y) => half[y * 2 + (x < 2 ? x : 3 - x)]);
}

function draft(level, rand) {
  switch (level) {
    case 1:
      return match(rand, 2);
    case 2:
      return match(rand, 4);
    case 3:
      return row(rand, ['ab'], 4 + Math.floor(rand() * 2));
    case 4:
      return row(rand, ['aab', 'abb'], 6 + Math.floor(rand() * 2));
    case 5:
      return row(rand, ['abc'], 6 + Math.floor(rand() * 2));
    case 6:
      return plainQuilt(rand, 2);
    case 7:
      return plainQuilt(rand, 3);
    default:
      return mirrorQuilt(rand);
  }
}

/**
 * Works a puzzle out from its picture alone, without the recorded answer.
 * @returns {string[]} Every answer that some sensible rule supports.
 */
export function solve(puzzle) {
  const { kind, cells, across } = puzzle;
  if (kind === 'match') return [cells[0]];

  const found = new Set();
  const gap = cells.indexOf(null);

  if (kind === 'next') {
    // Any repeating unit that has been shown at least twice.
    for (let size = 1; size * 2 <= gap; size++) {
      let holds = true;
      for (let i = size; i < gap; i++) {
        if (cells[i] !== cells[i - size]) holds = false;
      }
      if (holds) found.add(cells[gap - size]);
    }
    return [...found];
  }

  const at = (x, y) => cells[y * across + x];
  const wrap = (n) => ((n % across) + across) % across;
  // Each rule sends a square to another one that must have the same color.
  const rules = [
    (x, y) => [x, wrap(y + 1)],
    (x, y) => [wrap(x + 1), y],
    (x, y) => [across - 1 - x, y],
    (x, y) => [x, across - 1 - y]
  ];
  for (let dx = 1; dx < across; dx++) {
    rules.push((x, y) => [wrap(x + dx), wrap(y + 1)]);
  }
  if (across === 3) {
    // A checkerboard on three squares repeats every second diagonal step.
    rules.push((x, y) => (x + 1 < 3 && y > 0 ? [x + 1, y - 1] : null));
    rules.push((x, y) => (x + 2 < 3 ? [x + 2, y] : null));
    rules.push((x, y) => (y + 2 < 3 ? [x, y + 2] : null));
  }

  const gx = gap % across;
  const gy = Math.floor(gap / across);
  for (const rule of rules) {
    let holds = true;
    const says = new Set();
    for (let y = 0; y < across; y++) {
      for (let x = 0; x < across; x++) {
        const to = rule(x, y);
        if (!to || (to[0] === x && to[1] === y)) continue;
        const here = at(x, y);
        const there = at(to[0], to[1]);
        if (here !== null && there !== null) {
          if (here !== there) holds = false;
        } else if (x === gx && y === gy) says.add(there);
        else says.add(here);
      }
    }
    if (holds) for (const color of says) found.add(color);
  }
  return [...found];
}

/**
 * Makes a puzzle that has exactly one answer.
 * @param {number} level 1 to 8
 * @param {() => number} [rand]
 * @returns {Puzzle}
 */
export function makePuzzle(level, rand = Math.random) {
  const wanted = Math.min(LEVELS.length, Math.max(1, Math.round(level) || 1));
  for (let i = 0; i < 200; i++) {
    const puzzle = draft(wanted, rand);
    const answers = solve(puzzle);
    const usesTwoColors =
      wanted < 3 || new Set(puzzle.cells.filter((c) => c)).size > 1;
    if (
      usesTwoColors &&
      answers.length === 1 &&
      answers[0] === puzzle.answer &&
      puzzle.choices.includes(puzzle.answer)
    ) {
      return { ...puzzle, level: wanted, shape: pickOne(SHAPES, rand) };
    }
  }
  return { ...match(rand, 2), level: 1, shape: 'circle' };
}
