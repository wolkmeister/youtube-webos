/** The favorites, for a parent to look through, play from and tidy up. */
import { PAINT, el, empty } from './draw.js';
import { JOINS_AT, reason } from './likes.js';

const ACROSS = 4;
const ROWS = 2;
/** Like the kids menu, it goes away when nobody uses it. */
const IDLE = 60000;

const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

export class Shelf {
  #root = null;
  #title;
  #grid;
  #foot;
  #at = 0;
  /** @type {import('./likes.js').Video[]} */
  #videos = [];
  /** Taken off since the app started, for putting them back. */
  #removed = [];
  #timer;
  #on;

  /**
   * @param {{ list(): import('./likes.js').Video[], close(): number,
   *   remove(id: string): void, putBack(id: string): void,
   *   play(video: import('./likes.js').Video): void, closed(): void }} on
   */
  constructor(on) {
    this.#on = on;
  }

  get visible() {
    return !!this.#root && this.#root.style.display !== 'none';
  }

  #build() {
    const root = el('ytaf-kid-menu ytaf-kid-shelf', document.body);
    this.#title = el('ytaf-kid-menu-title', root);
    this.#grid = el('ytaf-kid-grid', root);
    this.#foot = el('ytaf-kid-menu-foot', root);
    this.#root = root;
  }

  show() {
    if (!this.#root) this.#build();
    this.#root.style.display = 'block';
    this.#at = 0;
    this.#videos = this.#on.list();
    this.#refresh();
  }

  hide() {
    clearTimeout(this.#timer);
    if (this.#root) this.#root.style.display = 'none';
  }

  close() {
    this.hide();
    this.#on.closed();
  }

  #refresh() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.close(), IDLE);
    const total = this.#videos.length;
    this.#at = Math.max(0, Math.min(this.#at, total - 1));
    this.#title.textContent = total
      ? `Favorites (${this.#at + 1} of ${total})`
      : 'Favorites';
    empty(this.#grid);
    const row = Math.floor(this.#at / ACROSS);
    const top = Math.floor(row / ROWS) * ROWS * ACROSS;
    this.#videos.slice(top, top + ROWS * ACROSS).forEach((video, i) => {
      this.#cell(video, top + i);
    });
    if (!total) {
      el('ytaf-kid-none', this.#grid).textContent =
        `No favorites yet. A video joins by itself at ${JOINS_AT} points: 2 for ` +
        'picking it, 3 for watching it to the end, and 3 for coming back to it ' +
        'on another day.';
    }
    this.#help(total);
  }

  #cell(video, at) {
    const cell = el(
      at === this.#at ? 'ytaf-kid-cell ytaf-kid-cell-on' : 'ytaf-kid-cell',
      this.#grid
    );
    cell.setAttribute('data-video', video.id);
    const picture = el('ytaf-kid-still', cell);
    picture.style.backgroundImage = [
      video.cover,
      `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`
    ]
      .filter(Boolean)
      .map((address) => `url("${address}")`)
      .join(', ');
    el('ytaf-kid-name', cell).textContent = video.title || 'No title';
    el('ytaf-kid-why', cell).textContent = reason(video);
    cell.addEventListener('click', () => {
      if (this.#at === at) this.key('ok');
      else {
        this.#at = at;
        this.#refresh();
      }
    });
  }

  /** What the buttons do, each beside a dot of its color. */
  #help(total) {
    empty(this.#foot);
    const say = (text, color) => {
      if (color) {
        el('ytaf-kid-dot', this.#foot).style.backgroundColor = PAINT[color];
      }
      this.#foot.appendChild(document.createTextNode(text));
    };
    if (total) say('Red takes it off.   ', 'red');
    if (this.#removed.length) say('Green puts the last one back.   ', 'green');
    if (total) say('OK plays it.   ');
    say('Back closes this.');
    el('ytaf-kid-close', this.#foot).textContent =
      `${count(this.#on.close(), 'more video')} with points so far.`;
  }

  /** @param {string} name */
  key(name) {
    const video = this.#videos[this.#at];
    const steps = { left: -1, right: 1, up: -ACROSS, down: ACROSS };
    if (name in steps) {
      const to = this.#at + steps[name];
      if (to >= 0 && to < this.#videos.length) this.#at = to;
      // Down from a full row still reaches a shorter last one.
      else if (
        name === 'down' &&
        Math.floor(this.#at / ACROSS) <
          Math.floor((this.#videos.length - 1) / ACROSS)
      ) {
        this.#at = this.#videos.length - 1;
      }
      this.#refresh();
    } else if (name === 'red' && video) {
      this.#on.remove(video.id);
      this.#removed.push({ video, at: this.#at });
      this.#videos = this.#videos.filter((v) => v !== video);
      this.#refresh();
    } else if (name === 'green' && this.#removed.length) {
      const { video: back, at } = this.#removed.pop();
      this.#on.putBack(back.id);
      this.#at = Math.min(at, this.#videos.length);
      this.#videos.splice(this.#at, 0, back);
      this.#refresh();
    } else if (name === 'ok' && video) {
      this.hide();
      this.#on.play(video);
    } else if (name === 'back') this.close();
  }
}
