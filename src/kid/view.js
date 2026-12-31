/** Draws the picks, the previews and the puzzles over the YouTube app. */
import { COLORS } from './puzzles.js';
import { PAINT, el, empty, svg } from './draw.js';
import { PickRow } from './row.js';
import './kid.css';

/** Shapes in a 100 by 100 box. */
const PATHS = {
  circle: ['M50 6a44 44 0 1 0 .01 0Z'],
  star: [
    'M50 4 63.5 35.4 97.6 38.5 71.9 61.1 79.4 94.5 50 77 20.6 94.5 28.1 61.1 2.4 38.5 36.5 35.4Z'
  ],
  heart: [
    'M50 93C18 68 5 51 5 33 5 18 16 8 29 8c9 0 17 5 21 13C54 13 62 8 71 8c13 0 24 10 24 25 0 18-13 35-45 60Z'
  ],
  balloon: [
    'M50 4c20 0 33 15 33 34 0 21-16 38-30 41l5 8H42l5-8C33 76 17 59 17 38 17 19 30 4 50 4Z',
    'M49 87h2c0 4 3 5 3 9h-2c0-4-3-5-3-9Z'
  ],
  fish: [
    'M4 50C18 24 48 20 70 42L95 22C90 40 90 60 95 78L70 58C48 80 18 76 4 50Z'
  ],
  // Five round petals.
  flower: [
    [50, 24],
    [74, 41],
    [65, 70],
    [35, 70],
    [26, 41]
  ].map(([x, y]) => `M${x} ${y - 21}a21 21 0 1 0 .01 0Z`)
};

function drawShape(parent, shape, color, x, y, size) {
  const scale = size / 100;
  const g = svg(
    'g',
    { transform: `translate(${x} ${y}) scale(${scale})`, 'data-color': color },
    parent
  );
  for (const d of PATHS[shape] ?? PATHS.circle) {
    svg('path', { d, fill: PAINT[color] }, g);
  }
  if (shape === 'fish')
    svg('circle', { cx: 24, cy: 44, r: 5, fill: '#fff' }, g);
  if (shape === 'flower') {
    svg('circle', { cx: 50, cy: 49, r: 15, fill: '#fff' }, g);
  }
}

function drawGap(parent, x, y, size) {
  const g = svg('g', { class: 'ytaf-kid-gap' }, parent);
  svg(
    'rect',
    {
      x: x + size * 0.05,
      y: y + size * 0.05,
      width: size * 0.9,
      height: size * 0.9,
      rx: size * 0.12,
      fill: 'none',
      stroke: '#fff',
      'stroke-width': size * 0.06,
      'stroke-dasharray': `${size * 0.16} ${size * 0.1}`
    },
    g
  );
  // A question mark as a path, so it looks the same with any font.
  svg(
    'path',
    {
      d: 'M35 38a15 15 0 1 1 21 14c-4 2-6 5-6 9M50 73v1',
      transform: `translate(${x} ${y}) scale(${size / 100})`,
      fill: 'none',
      stroke: '#fff',
      'stroke-width': 9,
      'stroke-linecap': 'round'
    },
    g
  );
}

/** The puzzle as one picture. */
export function drawPuzzle(puzzle) {
  const { cells, across, kind, shape } = puzzle;
  const size = 100;
  const step = kind === 'quilt' ? 104 : 116;
  const down = Math.ceil(cells.length / across);
  const root = svg('svg', {
    viewBox: `0 0 ${step * across - (step - size)} ${step * down - (step - size)}`,
    class: `ytaf-kid-picture ytaf-kid-${kind}`
  });
  cells.forEach((color, i) => {
    const x = (i % across) * step;
    const y = Math.floor(i / across) * step;
    if (!color) drawGap(root, x, y, size);
    else if (kind === 'quilt') {
      svg(
        'rect',
        {
          x,
          y,
          width: size,
          height: size,
          rx: 10,
          fill: PAINT[color],
          'data-color': color
        },
        root
      );
    } else drawShape(root, shape, color, x, y, size);
  });
  return root;
}

export class KidView {
  #root = null;
  #puzzle;
  #picture;
  #buttons = new Map();
  #on;
  #focused = -1;
  #row;

  /**
   * @param {{ color(name: string): void, pick(place: number): void }} on
   */
  constructor(on) {
    this.#on = on;
  }

  #build() {
    if (this.#root) return;
    const root = el('ytaf-kid', null);

    this.#row = new PickRow(root, (place) => this.#on.pick(place));

    this.#puzzle = el('ytaf-kid-puzzle', root);
    this.#picture = el('ytaf-kid-frame', this.#puzzle);
    const row = el('ytaf-kid-colors', this.#puzzle);
    for (const color of COLORS) {
      const button = el(`ytaf-kid-color ytaf-kid-is-${color}`, row);
      button.setAttribute('data-choice', color);
      button.style.backgroundColor = PAINT[color];
      button.addEventListener('click', () => this.#on.color(color));
      this.#buttons.set(color, button);
    }
    this.#root = root;
    document.body.appendChild(root);
  }

  #mode(name) {
    this.#build();
    if (name !== 'row' && name !== 'loading') this.#row.stop();
    this.#root.setAttribute('data-mode', name);
  }

  /** Nothing to show yet, because the playlist is opening. */
  wait() {
    this.#mode('wait');
  }

  /** Four picks, over the video when it is still playing. */
  row(picks, { over, way, cover }) {
    this.#mode('row');
    this.#root.setAttribute('data-over', over ? 'video' : 'nothing');
    this.#row.show(picks, way, cover);
  }

  place(at, seconds) {
    this.#row.place(at, seconds);
  }

  /** The video under the row is over. */
  cover() {
    this.#root.setAttribute('data-over', 'nothing');
  }

  get rowStats() {
    return this.#row?.stats ?? null;
  }

  /** The chosen pick stays where it is until its video plays. */
  loading(at) {
    this.#mode('loading');
    this.#row.choose(at);
  }

  puzzle(puzzle) {
    this.#mode('puzzle');
    this.#puzzle.className = 'ytaf-kid-puzzle';
    empty(this.#picture);
    this.#picture.appendChild(drawPuzzle(puzzle));
    this.#focused = -1;
    for (const [color, button] of this.#buttons) {
      button.className = `ytaf-kid-color ytaf-kid-is-${color}`;
      button.style.visibility = puzzle.choices.includes(color)
        ? 'visible'
        : 'hidden';
    }
  }

  miss(color) {
    const button = this.#buttons.get(color);
    button.classList.remove('ytaf-kid-miss');
    void button.offsetWidth; // Lets the shake play again.
    button.classList.add('ytaf-kid-miss');
  }

  hint(color) {
    this.#buttons.get(color).classList.add('ytaf-kid-hint');
  }

  /** Paints the answer into the gap and celebrates. */
  right(color) {
    for (const [name, button] of this.#buttons) {
      if (name !== color) button.style.visibility = 'hidden';
    }
    const gap = this.#picture.querySelector('.ytaf-kid-gap');
    const frame = gap?.querySelector('rect');
    if (frame) {
      frame.setAttribute('fill', PAINT[color]);
      frame.setAttribute('stroke-width', '10');
      frame.removeAttribute('stroke-dasharray');
      frame.setAttribute('stroke', PAINT[color]);
      gap.removeChild(gap.lastChild);
    }
    this.#puzzle.classList.add('ytaf-kid-right');
  }

  /** Arrow keys, for a remote without color buttons. */
  move(step) {
    const open = [...this.#buttons.values()].filter(
      (b) => b.style.visibility !== 'hidden'
    );
    if (!open.length) return;
    this.#focused =
      this.#focused < 0 && step < 0
        ? open.length - 1
        : (this.#focused + step + open.length) % open.length;
    open.forEach((b, i) => {
      if (i === this.#focused) b.classList.add('ytaf-kid-focus');
      else b.classList.remove('ytaf-kid-focus');
    });
  }

  get focusedColor() {
    const node = this.#root?.querySelector('.ytaf-kid-focus');
    return node?.getAttribute('data-choice') ?? null;
  }

  hide() {
    this.#row?.stop();
    this.#root?.setAttribute('data-mode', 'off');
  }

  say(text, ms = 4000) {
    const note = el('ytaf-kid-note', document.body);
    note.textContent = text;
    setTimeout(() => note.remove(), ms);
  }
}
