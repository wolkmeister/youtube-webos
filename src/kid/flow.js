/**
 * What happens between pressing a button and watching a video:
 *
 *   row      four picks over the video that is on, which keeps playing
 *   loading  the chosen pick stays up while its video starts
 *   puzzle   when one is due
 *   idle     the video plays from its beginning
 *
 * Down brings four other picks at any point before the puzzle, and Up brings
 * back the ones before. Everything this needs from the page comes in through
 * `env`, so it can be tested without one.
 */

const START_LIMIT = 12000;
const MAX_FAILURES = 3;
const HINT_AFTER = 25000;
const PUZZLE_LIMIT = 90000;
const CELEBRATE = 1300;
const IN_A_ROW = 4;

export class Flow {
  state = 'idle';
  /** @type {import('./picks.js').Pick | null} */
  pick = null;

  #env;
  #timer = null;
  #watchdog = null;
  #token = 0;
  #from = null;
  #moved = false;
  #failures = 0;
  #puzzle = null;
  #misses = 0;
  #afterPuzzle = null;
  #back = null;
  #sinceLast = 0;
  #startedId = null;
  #wasPlaying = false;
  /** @type {import('./picks.js').Pick[]} */
  #row = [];
  /** @type {import('./picks.js').Pick[][]} */
  #passedRows = [];
  #at = 0;

  constructor(env) {
    this.#env = env;
  }

  get active() {
    return this.state !== 'idle';
  }

  get puzzle() {
    return this.#puzzle;
  }

  /** Whether the video from before is still playing under the picks. */
  get #over() {
    return !!this.#from && !this.#from.ended && !this.#moved;
  }

  /** Whether the picks came up because a video ran out. */
  get ended() {
    return this.active && !!this.#from?.ended;
  }

  /** The place in the row that OK would start. */
  get place() {
    return this.#at;
  }

  #clear() {
    this.#env.clearTimeout(this.#timer);
    this.#env.clearTimeout(this.#watchdog);
    this.#timer = null;
    this.#watchdog = null;
    this.#token += 1;
  }

  /** Starts picking. `ended` means the last video ran out by itself. */
  open(ended = false) {
    if (this.active) return;
    const { player } = this.#env;
    const id = player.id();
    this.#from = id ? { id, time: player.time(), ended } : null;
    this.#moved = false;
    this.#failures = 0;
    this.#passedRows = [];
    this.#row = [];
    this.pick = null;
    this.#wasPlaying = player.isPlaying();
    this.next();
  }

  /** Shows four new picks. */
  async next() {
    if (this.state === 'puzzle') return;
    this.#clear();
    const token = this.#token;
    if (this.state === 'row') this.#env.passedOver(this.#row);
    this.state = 'waiting';
    const { player, view } = this.#env;
    if (!this.#over) player.pause();
    if (this.#row.length) this.#passedRows.push(this.#row);

    const shown = [];
    for (const past of this.#passedRows) shown.push(...past.map((p) => p.id));
    const few = () =>
      this.#env.nextFew(this.#from?.id ?? null, IN_A_ROW, shown);
    let row = few();
    if (!row.length) {
      const more = await this.#env.loadMore(() => {
        this.#moved = true;
        player.pause();
        view.wait();
      });
      if (token !== this.#token) return;
      if (more) row = few();
    }
    if (!row.length) {
      this.cancel();
      this.#env.nothing();
      return;
    }
    this.#showRow(row, 1);
  }

  /** @param {1 | -1} way Which way the row slides in */
  #showRow(row, way) {
    this.#row = row;
    this.#at = 0;
    this.state = 'row';
    const cover = this.#env.config('kidCoverTime');
    this.#env.offered();
    this.#env.view.row(row, { over: this.#over, way, cover });
    this.#waitForPick();
  }

  /** Starts the time for picking over. Every press in the row does this. */
  #waitForPick() {
    this.#clear();
    // After a video ended there is nothing to go back to, so one has to start.
    const starts =
      !!this.#from?.ended || this.#env.config('kidRowEnd') === 'start';
    const seconds =
      this.#env.config('kidCoverTime') + this.#env.config('kidRowTime');
    this.#env.view.place(this.#at, starts ? seconds : 0);
    this.#timer = this.#env.setTimeout(() => {
      if (starts) this.choose(this.#at, false);
      else this.cancel();
    }, seconds * 1000);
  }

  /**
   * Starts one of the four, by its place from the left.
   * @param {boolean} [byHand] false when time ran out and it starts by itself
   */
  choose(place, byHand = true) {
    if (this.state !== 'row' || !this.#row[place]) return;
    this.pick = this.#row[place];
    this.#at = place;
    this.#env.chosen(this.pick, byHand);
    if (byHand) {
      this.#env.passedOver(this.#row.filter((p) => p !== this.pick));
    }
    this.#start();
  }

  /** Moves the mark in the row, going around at its ends. */
  move(step) {
    if (this.state !== 'row') return;
    const { length } = this.#row;
    this.#at = (this.#at + step + length) % length;
    this.#waitForPick();
  }

  /** The video under the picks ran out. */
  ranOut() {
    if (this.state !== 'row' || !this.#over) return;
    this.#from.ended = true;
    this.#env.player.pause();
    this.#env.view.cover();
    this.#waitForPick();
  }

  /** Up button: the four picks before these. */
  up() {
    if (this.state !== 'row' && this.state !== 'loading') return;
    if (this.#passedRows.length) this.#showRow(this.#passedRows.pop(), -1);
  }

  /** Down button. */
  down() {
    if (this.active) this.next();
    else this.open();
  }

  /** OK button: play the marked one. */
  ok() {
    this.choose(this.#at);
  }

  #start() {
    this.#clear();
    const { player, view } = this.#env;
    if (this.#over) this.#from.time = player.time();
    this.state = 'loading';
    this.#moved = true;
    view.loading(this.#at);
    this.#watchdog = this.#env.setTimeout(() => this.#failed(), START_LIMIT);

    // Already loaded underneath, so asking for it again would do nothing.
    if (player.id() === this.pick.id) player.resume();
    else this.#env.play(this.pick);
  }

  #failed() {
    this.#failures += 1;
    if (this.#failures < MAX_FAILURES) {
      this.next();
      return;
    }
    this.#env.view.say("Videos aren't starting right now.");
    this.cancel();
  }

  /** The player reports that a video is playing. */
  playing() {
    const { player } = this.#env;
    const id = player.id();

    if (this.state === 'idle') {
      this.#fromTheTop(id);
      return;
    }
    if (this.state === 'row' && this.#over) {
      // YouTube may have moved on to another video under the row.
      if (id) this.#from.id = id;
      this.#fromTheTop(id);
      return;
    }
    if (this.state !== 'loading') {
      player.pause();
      return;
    }
    if (id !== this.pick.id) return;

    this.#env.clearTimeout(this.#watchdog);
    this.#failures = 0;
    this.#startedId = id;
    this.#commit();
  }

  /** YouTube picks up a half-watched video where it stopped. Undo that once. */
  #fromTheTop(id) {
    if (!id || id === this.#startedId) return;
    this.#startedId = id;
    if (this.#back?.id === id) {
      this.#env.player.seek(this.#back.time);
      this.#back = null;
      return;
    }
    this.#back = null;
    if (!this.#env.config('kidFromStart')) return;
    if (this.#env.player.time() > 2) this.#env.player.seek(0);
  }

  /** The app left the video screen, so the same video may start again later. */
  left() {
    if (!this.active) this.#startedId = null;
  }

  #commit() {
    this.#clear();
    this.#puzzleFirst(() => {
      this.state = 'idle';
      this.#env.player.seek(0);
      this.#env.player.resume();
      this.#env.view.hide();
    });
  }

  /** Runs `then`, after a puzzle when one is due. */
  #puzzleFirst(then) {
    const every = this.#env.config('kidPuzzleEvery');
    this.#sinceLast += 1;
    if (every && this.#sinceLast >= every) this.#ask(then);
    else then();
  }

  /** For the other buttons that start a video. */
  gate(start) {
    if (this.active) return;
    this.#from = null;
    this.#moved = false;
    this.pick = null;
    this.#wasPlaying = this.#env.player.isPlaying();
    this.#puzzleFirst(() => {
      this.state = 'idle';
      this.#env.view.hide();
      start();
    });
  }

  /** A puzzle from the menu, with nothing to start afterwards. */
  tryPuzzle() {
    if (this.active) return;
    const { player, view } = this.#env;
    this.#wasPlaying = player.isPlaying();
    this.pick = null;
    this.#from = null;
    this.#moved = false;
    this.#ask(() => {
      this.state = 'idle';
      view.hide();
      if (this.#wasPlaying) player.resume();
    });
  }

  #ask(then) {
    this.#clear();
    this.#sinceLast = 0;
    this.state = 'puzzle';
    this.#afterPuzzle = then;
    this.#misses = 0;
    this.#puzzle = this.#env.makePuzzle();
    this.#env.player.pause();
    this.#env.view.puzzle(this.#puzzle);
    this.#timer = this.#env.setTimeout(
      () => this.#env.view.hint(this.#puzzle.answer),
      HINT_AFTER
    );
    // Nobody is answering, so the video goes ahead.
    this.#watchdog = this.#env.setTimeout(
      () => this.#finishPuzzle(),
      PUZZLE_LIMIT
    );
  }

  answer(color) {
    if (this.state !== 'puzzle' || !this.#puzzle) return;
    if (!this.#puzzle.choices.includes(color)) return;
    if (color !== this.#puzzle.answer) {
      this.#misses += 1;
      this.#env.view.miss(color);
      if (this.#misses >= 2) this.#env.view.hint(this.#puzzle.answer);
      return;
    }
    this.#env.record(this.#misses === 0);
    this.#env.view.right(color);
    this.#puzzle = null;
    this.#clear();
    this.#timer = this.#env.setTimeout(() => this.#finishPuzzle(), CELEBRATE);
  }

  #finishPuzzle() {
    this.#clear();
    this.#puzzle = null;
    const then = this.#afterPuzzle;
    this.#afterPuzzle = null;
    then?.();
  }

  /**
   * Back button: return to the video from before.
   * @returns {boolean} false when YouTube should handle the press as well
   */
  cancel() {
    const from = this.#from;
    const moved = this.#moved;
    const untouched = this.state === 'row' && this.#over;
    this.#clear();
    this.#puzzle = null;
    this.#afterPuzzle = null;
    this.state = 'idle';
    this.#env.view.hide();
    if (untouched) return true;

    this.#env.goingBack();
    if (from && !from.ended) {
      if (moved && this.#env.player.id() !== from.id) {
        this.#startedId = null;
        this.#back = from;
        this.#env.play({ id: from.id, title: '' });
      } else {
        this.#startedId = from.id;
        this.#env.player.resume();
      }
      return true;
    }
    if (from || moved) return false;
    if (this.#wasPlaying) this.#env.player.resume();
    return true;
  }
}
