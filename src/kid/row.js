/**
 * The row of four picks. Each has the color of a button on the remote, in the
 * remote's own order, and moves through still scenes from its video. A TV app
 * can play one video at a time, so these are pictures.
 */
import { COLORS } from './puzzles.js';
import { PAINT, el, empty, svg } from './draw.js';

const SCENES = 3;
/** Scenes wait this long, so that skipping past a row loads only its covers. */
const SCENES_AFTER = 500;
/** One picture changes at a time, which is easier on a slow TV. */
const TICK = 450;
/** Below this many frames a second, the slow zoom is left out. */
const SMOOTH = 40;

const url = (id, name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`;

/** Loads the first of these pictures that YouTube really has. */
function load(id, names, done) {
  const [name, ...others] = names;
  const image = new Image();
  const next = () => (others.length ? load(id, others, done) : done(null));
  image.onload = () => {
    // For a missing picture YouTube sends a gray one, 120 dots wide.
    if (image.naturalWidth > 120 || !others.length) done(url(id, name));
    else next();
  };
  image.onerror = next;
  image.src = url(id, name);
}

export class PickRow {
  #root;
  #cards = [];
  #timers = [];
  #calm = false;
  #onPick;
  /** What the kids menu tells about the last row. */
  stats = { wanted: 0, loaded: 0, speed: 0 };

  /** @param {(place: number) => void} onPick */
  constructor(parent, onPick) {
    this.#root = el('ytaf-kid-band', parent);
    this.#onPick = onPick;
  }

  /** @param {import('./picks.js').Pick[]} picks */
  show(picks, way) {
    this.stop();
    empty(this.#root);
    const holder = el(
      `ytaf-kid-row4 ytaf-kid-from-${way > 0 ? 'below' : 'above'}`,
      this.#root
    );
    this.#cards = picks.map((pick, i) => {
      const color = COLORS[i];
      const card = el('ytaf-kid-card', holder);
      card.setAttribute('data-pick', color);
      card.style.borderColor = PAINT[color];
      card.addEventListener('click', () => this.#onPick(i));
      const zoom = el('ytaf-kid-zoom', card);
      const cover = el('ytaf-kid-scene ytaf-kid-scene-on', zoom);
      cover.style.backgroundImage = `url("${url(pick.id, 'hqdefault')}")`;
      const tab = el('ytaf-kid-tab', card);
      tab.style.backgroundColor = PAINT[color];
      const bar = el('ytaf-kid-card-bar', card);
      return { pick, card, zoom, bar, scenes: [cover], on: 0 };
    });
    const more = el('ytaf-kid-more', this.#root);
    const icon = svg('svg', { viewBox: '0 0 100 100' }, more);
    svg('path', { d: 'M20 35h60L50 75Z', fill: 'currentColor' }, icon);

    this.#timers.push(setTimeout(() => this.#loadScenes(), SCENES_AFTER));
    this.#move();
  }

  #loadScenes() {
    const cards = this.#cards;
    // A row that was skipped past never gets here, so it leaves no numbers.
    this.stats = { ...this.stats, wanted: cards.length * SCENES, loaded: 0 };
    for (const card of cards) {
      for (let n = 1; n <= SCENES; n++) {
        load(card.pick.id, [`hq${n}`, `mq${n}`, `${n}`], (address) => {
          if (!address || cards !== this.#cards) return;
          const scene = el('ytaf-kid-scene', card.zoom);
          scene.style.backgroundImage = `url("${address}")`;
          card.scenes.push(scene);
          this.stats.loaded += 1;
        });
      }
    }
  }

  #move() {
    let turn = 0;
    this.#timers.push(
      setInterval(() => {
        const card = this.#cards[turn++ % this.#cards.length];
        if (!card || card.scenes.length < 2) return;
        card.scenes[card.on].className = 'ytaf-kid-scene';
        card.on = (card.on + 1) % card.scenes.length;
        card.scenes[card.on].className = 'ytaf-kid-scene ytaf-kid-scene-on';
      }, TICK)
    );
    if (this.#calm) return;
    for (const { zoom } of this.#cards) {
      zoom.className = 'ytaf-kid-zoom ytaf-kid-zooming';
    }
    this.#measure();
  }

  /** Counts drawn frames for a while, and drops the zoom on a slow TV. */
  #measure() {
    const cards = this.#cards;
    const start = performance.now();
    let frames = 0;
    const count = (now) => {
      if (cards !== this.#cards) return;
      frames += 1;
      if (now - start < 2000) {
        requestAnimationFrame(count);
        return;
      }
      this.stats.speed = Math.round((frames * 1000) / (now - start));
      if (this.stats.speed >= SMOOTH) return;
      this.#calm = true;
      for (const { zoom } of cards) zoom.className = 'ytaf-kid-zoom';
    };
    requestAnimationFrame(count);
  }

  /** Marks the pick that OK would start, with its countdown if it has one. */
  place(at, seconds) {
    this.#cards.forEach(({ card, bar }, i) => {
      card.className = i === at ? 'ytaf-kid-card ytaf-kid-at' : 'ytaf-kid-card';
      empty(bar);
      if (i !== at || !seconds) return;
      el('ytaf-kid-fill', bar).style.animationDuration = `${seconds}s`;
    });
  }

  stop() {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
    this.#cards = [];
  }
}
