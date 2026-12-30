/** The kids menu. Up and Down choose a row, Left, Right and OK change it. */
import { configRead, configWrite } from '../config.js';
import { KID_SETTINGS, stepValue, valueLabel } from './settings.js';
import { LEVELS } from './puzzles.js';

export class KidMenu {
  #root = null;
  #rows = [];
  #foot;
  #at = 0;
  #sure = false;
  #on;

  /**
   * @param {{ progress(): object, reset(): void, tryPuzzle(): void }} on
   */
  constructor(on) {
    this.#on = on;
  }

  get visible() {
    return !!this.#root && this.#root.style.display !== 'none';
  }

  #build() {
    const root = document.createElement('div');
    root.className = 'ytaf-kid-menu';
    const title = document.createElement('div');
    title.className = 'ytaf-kid-menu-title';
    title.textContent = 'Kids menu';
    root.appendChild(title);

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
      root.appendChild(row);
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
      'Left and Right change a setting, and Back closes this menu.';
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
