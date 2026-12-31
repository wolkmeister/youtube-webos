/**
 * The row of four picks. Each has the color of a button on the remote, in the
 * remote's own order. It shows YouTube's thumbnail first. After that comes the
 * short moving clip that YouTube makes for many videos, or still scenes in turn.
 * A TV app can play one video at a time, and a clip is a moving picture, so four
 * of them can run at once.
 */
import { COLORS } from './puzzles.js';
import { HEART, PAINT, el, empty, svg } from './draw.js';

const SCENES = 3;
/** Previews load this long before their turn, and never for a skipped row. */
const LOAD_AHEAD = 4000;
const LOAD_AFTER = 500;
/** One picture changes at a time, which is easier on a slow TV. */
const TICK = 450;
/** Below this many frames a second, the slow zoom is left out. */
const SMOOTH = 40;
/** Below this many without the zoom, clips give way to scenes. */
const CLIPS_NEED = 20;
const MEASURE = 2000;

const url = (id, name) => `https://i.ytimg.com/vi/${id}/${name}.jpg`;

/** Loads the first of these pictures that YouTube really has. */
function load(addresses, done) {
  const [address, ...others] = addresses;
  const image = new Image();
  const next = () => (others.length ? load(others, done) : done(null));
  image.onload = () => {
    // For a missing picture YouTube sends a gray one, 120 dots wide.
    if (image.naturalWidth > 120 || !others.length) done(address);
    else next();
  };
  image.onerror = next;
  image.src = address;
}

export class PickRow {
  #root;
  #cards = [];
  #timers = [];
  /** What this TV turned out to be too slow for. */
  #calm = false;
  #noClips = false;
  #onPick;
  /** What the kids menu tells about the last previews. */
  stats = { wanted: 0, loaded: 0, clips: 0, speed: 0 };

  /** @param {(place: number) => void} onPick */
  constructor(parent, onPick) {
    this.#root = el('ytaf-kid-band', parent);
    this.#onPick = onPick;
  }

  /**
   * @param {import('./picks.js').Pick[]} picks
   * @param {number} way Up or down, for where the row slides in from
   * @param {number} seconds How long the thumbnails show before the previews
   */
  show(picks, way, seconds) {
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
      // The second one shows through if the first doesn't load.
      cover.style.backgroundImage = [pick.cover, url(pick.id, 'hqdefault')]
        .filter(Boolean)
        .map((address) => `url("${address}")`)
        .join(', ');
      const tab = el('ytaf-kid-tab', card);
      tab.style.backgroundColor = PAINT[color];
      if (pick.favorite) {
        const heart = svg('svg', { viewBox: '0 0 100 100' }, card);
        heart.setAttribute('class', 'ytaf-kid-heart');
        svg('path', { d: HEART, fill: '#fff', stroke: '#0a0c12' }, heart);
      }
      const bar = el('ytaf-kid-card-bar', card);
      return {
        pick,
        card,
        zoom,
        bar,
        cover,
        scenes: [],
        clip: null,
        shown: null,
        on: -1
      };
    });
    const more = el('ytaf-kid-more', this.#root);
    const icon = svg('svg', { viewBox: '0 0 100 100' }, more);
    svg('path', { d: 'M20 35h60L50 75Z', fill: 'currentColor' }, icon);

    const start = seconds * 1000;
    this.#after(Math.max(LOAD_AFTER, start - LOAD_AHEAD), () => this.#load());
    this.#after(start, () => this.#move());
  }

  #after(ms, act) {
    this.#timers.push(setTimeout(act, ms));
  }

  #load() {
    // A row that was skipped past never gets here, so it leaves no numbers.
    this.stats = { wanted: 0, loaded: 0, clips: 0, speed: this.stats.speed };
    const cards = this.#cards;
    for (const card of cards) {
      if (!card.pick.clip || this.#noClips) {
        this.#loadScenes(card);
        continue;
      }
      load([card.pick.clip], (address) => {
        if (cards !== this.#cards) return;
        if (!address || this.#noClips) {
          this.#loadScenes(card);
          return;
        }
        card.clip = this.#picture(card, address);
        this.stats.clips += 1;
      });
    }
  }

  #loadScenes(card) {
    const cards = this.#cards;
    const { id } = card.pick;
    this.stats.wanted += SCENES;
    for (let n = 1; n <= SCENES; n++) {
      const sizes = [`hq${n}`, `mq${n}`, `${n}`].map((name) => url(id, name));
      load(sizes, (address) => {
        if (!address || cards !== this.#cards) return;
        card.scenes.push(this.#picture(card, address));
        this.stats.loaded += 1;
      });
    }
  }

  #picture(card, address) {
    const node = el('ytaf-kid-scene', card.zoom);
    node.style.backgroundImage = `url("${address}")`;
    return node;
  }

  /** Shows one picture of a card, and lets the one before fade. */
  #turn(card, node) {
    if (card.shown === node) return;
    (card.shown ?? card.cover).className = 'ytaf-kid-scene';
    node.className = 'ytaf-kid-scene ytaf-kid-scene-on';
    card.shown = node;
  }

  #move() {
    const cards = this.#cards;
    let turn = 0;
    const next = () => {
      const card = cards[turn++ % cards.length];
      if (card.clip) this.#turn(card, card.clip);
      else if (card.scenes.length) {
        card.on = (card.on + 1) % card.scenes.length;
        this.#turn(card, card.scenes[card.on]);
        if (!this.#calm) card.zoom.className = 'ytaf-kid-zoom ytaf-kid-zooming';
      }
    };
    next();
    this.#timers.push(setInterval(next, TICK));
    // Once every card had a turn, so that all of them move.
    this.#after(TICK * cards.length, () => this.#measure());
  }

  /** Counts drawn frames for a while, and does less on a slow TV. */
  #measure() {
    const cards = this.#cards;
    const start = performance.now();
    let frames = 0;
    const count = (now) => {
      if (cards !== this.#cards) return;
      frames += 1;
      if (now - start < MEASURE) {
        requestAnimationFrame(count);
        return;
      }
      this.stats.speed = Math.round((frames * 1000) / (now - start));
      this.#ease(this.stats.speed);
    };
    requestAnimationFrame(count);
  }

  #ease(speed) {
    if (speed >= SMOOTH) return;
    if (!this.#calm) {
      this.#calm = true;
      for (const { zoom } of this.#cards) zoom.className = 'ytaf-kid-zoom';
      this.#measure();
      return;
    }
    if (speed >= CLIPS_NEED || this.#noClips) return;
    this.#noClips = true;
    this.stats.clips = 0;
    for (const card of this.#cards) {
      if (!card.clip) continue;
      this.#turn(card, card.cover);
      card.zoom.removeChild(card.clip);
      card.clip = null;
      this.#loadScenes(card);
    }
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

  /** This one is starting, so the row stands still and waits. */
  choose(at) {
    this.place(at, 0);
    this.stop();
  }

  stop() {
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers = [];
    this.#cards = [];
  }
}
