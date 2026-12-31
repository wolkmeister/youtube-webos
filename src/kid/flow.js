/**
 * What happens between pressing Down and watching a video:
 *
 *   row      four picks over the video that is on, which keeps playing
 *   thumb    or one big picture of a pick, with a countdown
 *   loading  the picture stays up while the video starts
 *   preview  after a big picture, the video plays with its own countdown
 *   puzzle   when one is due
 *   idle     the video plays from its beginning
 *
 * Down moves on to other picks at any point before the puzzle, and Up goes back
 * to the ones before. Everything this needs from the page comes in through
 * `env`, so it can be tested without one.
 */

const START_LIMIT = 12000;
const MAX_FAILURES = 3;
const HINT_AFTER = 25000;
const PUZZLE_LIMIT = 90000;
const CELEBRATE = 1300;
const IN_A_ROW = 4;

/** Where a preview starts: far enough in to show what the video is about. */
export function previewPoint(duration) {
  if (!Number.isFinite(duration) || duration < 60) return 0;
  return Math.min(120, Math.floor(duration * 0.2));
}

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
  #full = false;
  #failures = 0;
  #puzzle = null;
  #misses = 0;
  #afterPuzzle = null;
  #back = null;
  #sinceLast = 0;
  #startedId = null;
  #wasPlaying = false;
  /** @type {import('./picks.js').Pick[]} */
  #passed = [];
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
    this.#passed = [];
    this.#passedRows = [];
    this.#row = [];
    this.pick = null;
    this.#wasPlaying = player.isPlaying();
    this.next();
  }

  /** Shows the next pick. */
  async next() {
    if (this.state === 'puzzle') return;
    this.#clear();
    const token = this.#token;
    this.state = 'waiting';
    if (this.#env.config('kidStyle') === 'four') {
      await this.#nextRow(token);
      return;
    }
    this.#env.player.pause();
    if (this.pick) this.#passed.push(this.pick);

    let pick = this.#env.nextPick(this.#from?.id ?? null);
    if (!pick) {
      this.#env.view.wait();
      const more = await this.#env.loadMore(() => {
        this.#moved = true;
      });
      if (token !== this.#token) return;
      if (more) pick = this.#env.nextPick(this.#from?.id ?? null);
    }
    if (!pick) {
      this.#env.view.say('No videos to show yet. Open the home screen first.');
      this.cancel();
      return;
    }
    this.#show(pick);
  }

  async #nextRow(token) {
    const { player, view } = this.#env;
    if (!this.#over) player.pause();
    if (this.#row.length) this.#passedRows.push(this.#row);

    const few = () => this.#env.nextFew(this.#from?.id ?? null, IN_A_ROW);
    let row = few();
    if (!row.length) {
      player.pause();
      view.wait();
      const more = await this.#env.loadMore(() => {
        this.#moved = true;
      });
      if (token !== this.#token) return;
      if (more) row = few();
    }
    if (!row.length) {
      view.say('No videos to show yet. Open the home screen first.');
      this.cancel();
      return;
    }
    this.#showRow(row, 1);
  }

  /** @param {1 | -1} way Which way the row slides in */
  #showRow(row, way) {
    this.#row = row;
    this.#at = 0;
    this.state = 'row';
    this.#env.view.row(row, { over: this.#over, way });
    this.#waitForPick();
  }

  /** Starts the time for picking over. Every press in the row does this. */
  #waitForPick() {
    this.#clear();
    // After a video ended there is nothing to go back to, so one has to start.
    const starts =
      !!this.#from?.ended || this.#env.config('kidRowEnd') === 'start';
    const seconds = this.#env.config('kidRowTime');
    this.#env.view.place(this.#at, starts ? seconds : 0);
    this.#timer = this.#env.setTimeout(() => {
      if (starts) this.choose(this.#at);
      else this.cancel();
    }, seconds * 1000);
  }

  /** Starts one of the four, by its place from the left. */
  choose(place) {
    if (this.state !== 'row' || !this.#row[place]) return;
    this.pick = this.#row[place];
    this.#full = true;
    this.#start();
  }

  /**
   * Arrow keys in the row.
   * @returns {boolean} false at the end of the row
   */
  move(step) {
    if (this.state !== 'row') return false;
    const to = this.#at + step;
    const inside = to >= 0 && to < this.#row.length;
    if (inside) this.#at = to;
    this.#waitForPick();
    return inside;
  }

  /** The video under the picks ran out. */
  ranOut() {
    if (this.state !== 'row' || !this.#over) return;
    this.#from.ended = true;
    this.#env.player.pause();
    this.#env.view.cover();
    this.#waitForPick();
  }

  /** Up button: what was shown before this. */
  up() {
    if (
      this.state === 'row' ||
      (this.state === 'loading' && this.#row.length)
    ) {
      if (this.#passedRows.length) this.#showRow(this.#passedRows.pop(), -1);
      return;
    }
    if (!this.active || this.state === 'puzzle' || !this.#passed.length) return;
    this.#clear();
    this.#env.player.pause();
    this.#show(this.#passed.pop());
  }

  #show(pick) {
    this.pick = pick;
    this.#full = false;
    this.state = 'thumb';
    const seconds = this.#env.config('kidThumbTime');
    this.#env.view.thumb(pick, seconds);
    this.#timer = this.#env.setTimeout(() => this.#start(), seconds * 1000);
  }

  /** Down button. */
  down() {
    if (this.active) this.next();
    else this.open();
  }

  /** OK button: play this one now. */
  ok() {
    if (this.state === 'row') this.choose(this.#at);
    else if (this.state === 'thumb') {
      this.#full = true;
      this.#start();
    } else if (this.state === 'loading') this.#full = true;
    else if (this.state === 'preview') this.#commit();
  }

  #start() {
    this.#clear();
    const { player, view } = this.#env;
    if (this.#over) this.#from.time = player.time();
    this.state = 'loading';
    this.#moved = true;
    view.loading(this.pick);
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
      if (this.state !== 'preview') player.pause();
      return;
    }
    if (id !== this.pick.id) return;

    this.#env.clearTimeout(this.#watchdog);
    this.#failures = 0;
    this.#startedId = id;
    const seconds = this.#env.config('kidPreviewTime');
    if (this.#full || !seconds) {
      this.#commit();
      return;
    }
    this.state = 'preview';
    const point = previewPoint(player.duration());
    if (point) player.seek(point);
    this.#env.view.preview(this.pick, seconds);
    this.#timer = this.#env.setTimeout(() => this.#commit(), seconds * 1000);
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
    this.#env.view.puzzle(this.#puzzle, this.pick);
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
