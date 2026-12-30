/** The kids menu. Up and Down choose a row, Left, Right and OK change it. */
import { configRead, configWrite } from '../config.js';
import { KID_SETTINGS, stepValue, valueLabel } from './settings.js';
import { LEVELS } from './puzzles.js';
import { COLOR_NAMES, canLearn, saveButtons } from './keys.js';
import { PAINT } from './view.js';

export class KidMenu {
  #root = null;
  #rows = [];
  #foot;
  #at = 0;
  #sure = false;
  #on;
  #list;
  #lesson;
  #swatch;
  #ask;
  /** @type {number} Which color is being learned, or -1 */
  #learning = -1;
  #buttons = {};

  /**
   * @param {{ progress(): object, reset(): void, tryPuzzle(): void,
   *   settings(): void }} on
   */
  constructor(on) {
    this.#on = on;
  }

  get visible() {
    return !!this.#root && this.#root.style.display !== 'none';
  }

  get learning() {
    return this.visible && this.#learning >= 0;
  }

  #build() {
    const root = document.createElement('div');
    root.className = 'ytaf-kid-menu';
    const title = document.createElement('div');
    title.className = 'ytaf-kid-menu-title';
    title.textContent = 'Kids menu';
    root.appendChild(title);
    this.#list = document.createElement('div');
    root.appendChild(this.#list);

    const add = (label, act, value) => {
      const row = document.createElement('div');
      row.className = 'ytaf-kid-row';
      row.textContent = label;
      const right = document.createElement('span');
      right.className = 'ytaf-kid-value';
      row.appendChild(right);
      const index = this.#rows.length;
      row.addEventListener('click', () => {
        this.#move(index);
        act(1);
      });
      this.#list.appendChild(row);
      this.#rows.push({ row, right, act, value });
    };

    for (const setting of KID_SETTINGS) {
      add(
        setting.label,
        (step) => {
          const now = configRead(setting.key);
          configWrite(setting.key, stepValue(setting, now, step));
          this.#refresh();
        },
        () => valueLabel(setting, configRead(setting.key))
      );
    }
    add('Try a puzzle now', (step) => {
      if (step < 0) return;
      this.hide();
      this.#on.tryPuzzle();
    });
    add('Set up the color buttons', (step) => {
      if (step > 0) this.#teach(0);
    });
    add('Ads, SponsorBlock and other settings', (step) => {
      if (step < 0) return;
      this.hide();
      this.#on.settings();
    });
    add(
      'Start puzzle progress over',
      (step) => {
        if (step < 0) return;
        if (this.#sure) this.#on.reset();
        this.#sure = !this.#sure;
        this.#refresh();
      },
      () => (this.#sure ? 'Press OK again to erase it' : '')
    );

    this.#lesson = document.createElement('div');
    this.#lesson.className = 'ytaf-kid-lesson';
    this.#swatch = document.createElement('div');
    this.#swatch.className = 'ytaf-kid-swatch';
    this.#ask = document.createElement('div');
    this.#lesson.appendChild(this.#swatch);
    this.#lesson.appendChild(this.#ask);
    root.appendChild(this.#lesson);

    this.#foot = document.createElement('div');
    this.#foot.className = 'ytaf-kid-menu-foot';
    root.appendChild(this.#foot);
    document.body.appendChild(root);
    this.#root = root;
  }

  #refresh() {
    this.#rows.forEach(({ row, right, value }, i) => {
      right.textContent = value ? value() : '';
      row.className =
        i === this.#at ? 'ytaf-kid-row ytaf-kid-row-on' : 'ytaf-kid-row';
    });
    const { level, solved, first } = this.#on.progress();
    this.#foot.textContent =
      `Puzzle level ${level} of ${LEVELS.length} (${LEVELS[level - 1]}). ` +
      `${solved} solved, ${first} on the first press. ` +
      'Left and Right change a setting, and Back closes this menu. ' +
      (configRead('kidDown') === 'off'
        ? 'Red opens it, and so do Up and Down in turn, three times each.'
        : 'Red opens it, and so does Down, then Left three times.');
    this.#list.style.display = 'block';
    this.#lesson.style.display = 'none';
  }

  /** Asks for one color button after another. */
  #teach(index, note = '') {
    if (index === 0 && !note) this.#buttons = {};
    this.#learning = index;
    if (index >= COLOR_NAMES.length) {
      this.#learning = -1;
      saveButtons(this.#buttons);
      this.#refresh();
      return;
    }
    const color = COLOR_NAMES[index];
    this.#list.style.display = 'none';
    this.#lesson.style.display = 'block';
    this.#swatch.style.backgroundColor = PAINT[color];
    this.#ask.textContent = `Press the ${color} button on the remote.`;
    this.#foot.textContent =
      `${note} OK skips a button that the remote doesn't have or that does ` +
      'nothing here. Back stops without saving.';
  }

  /** A press while the buttons are being learned. */
  learn(name, code) {
    if (name === 'back') {
      this.#learning = -1;
      this.#refresh();
    } else if (name === 'ok') this.#teach(this.#learning + 1, 'Skipped.');
    else if (canLearn(code) && this.#buttons[code]) {
      this.#teach(
        this.#learning,
        `That was the ${this.#buttons[code]} button again (code ${code}).`
      );
    } else if (canLearn(code)) {
      this.#buttons[code] = COLOR_NAMES[this.#learning];
      this.#teach(this.#learning + 1, `Got it: code ${code}.`);
    }
  }

  #move(to) {
    if (to !== this.#at) this.#sure = false;
    this.#at = (to + this.#rows.length) % this.#rows.length;
    this.#refresh();
  }

  show() {
    if (!this.#root) this.#build();
    this.#root.style.display = 'block';
    this.#at = 0;
    this.#sure = false;
    this.#refresh();
  }

  hide() {
    this.#learning = -1;
    if (this.#root) this.#root.style.display = 'none';
  }

  /** @param {'up' | 'down' | 'left' | 'right' | 'ok' | 'back'} name */
  key(name) {
    if (name === 'up') this.#move(this.#at - 1);
    else if (name === 'down') this.#move(this.#at + 1);
    else if (name === 'left') this.#rows[this.#at].act(-1);
    else if (name === 'right' || name === 'ok') this.#rows[this.#at].act(1);
    else if (name === 'back') this.hide();
  }
}
