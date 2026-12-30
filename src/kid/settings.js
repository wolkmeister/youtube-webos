/** The rows of the kids menu, with the values each one can have. */
import { LEVELS } from './puzzles.js';

const seconds = (n) => [n, `${n} seconds`];

export const KID_SETTINGS = [
  {
    key: 'kidDown',
    label: 'Down button picks the next video',
    default: 'watch',
    values: [
      ['off', 'Off'],
      ['watch', 'While a video is on'],
      ['all', 'On every screen']
    ]
  },
  {
    key: 'kidSource',
    label: 'Videos come from',
    default: 'feed',
    values: [
      ['feed', "YouTube's suggestions"],
      ['playlist', 'Our kids playlist'],
      ['mix', 'A mix of both']
    ]
  },
  {
    key: 'kidThumbTime',
    label: 'Picture stays up for',
    default: 5,
    values: [3, 5, 8, 10, 15, 20].map(seconds)
  },
  {
    key: 'kidPreviewTime',
    label: 'Preview plays for',
    default: 10,
    values: [[0, 'No preview'], ...[5, 10, 15, 20, 30].map(seconds)]
  },
  {
    key: 'kidAtEnd',
    label: 'When a video ends',
    default: true,
    values: [
      [true, 'Show the next pick'],
      [false, "YouTube's autoplay"]
    ]
  },
  {
    key: 'kidFromStart',
    label: 'Every video starts at the beginning',
    default: true,
    values: [
      [true, 'On'],
      [false, 'Off']
    ]
  },
  {
    key: 'kidPuzzleEvery',
    label: 'Color puzzles',
    default: 3,
    values: [
      [0, 'Off'],
      [1, 'Before every video'],
      [2, 'Before every 2nd video'],
      [3, 'Before every 3rd video'],
      [5, 'Before every 5th video'],
      [10, 'Before every 10th video']
    ]
  },
  {
    key: 'kidPuzzleLevel',
    label: 'Puzzle level',
    default: 0,
    values: [
      [0, 'Moves up with practice'],
      ...LEVELS.map((name, i) => [i + 1, `${i + 1}. ${name}`])
    ]
  }
];

/** The value after this one, or before it, going around at the ends. */
export function stepValue(setting, value, step) {
  const { values } = setting;
  const at = values.findIndex(([v]) => v === value);
  if (at < 0) return setting.default;
  return values[(at + step + values.length) % values.length][0];
}

export function valueLabel(setting, value) {
  const row =
    setting.values.find(([v]) => v === value) ??
    setting.values.find(([v]) => v === setting.default);
  return row[1];
}
