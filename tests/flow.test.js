import assert from 'node:assert/strict';
import test from 'node:test';
import { Flow } from '../src/kid/flow.js';

/** A stand-in for the TV: a clock, a player and a list of what was shown. */
function tv(settings = {}, options = {}) {
  const config = {
    kidCoverTime: 5,
    kidRowTime: 15,
    kidRowEnd: 'keep',
    kidPuzzleEvery: 0,
    kidFromStart: true,
    ...settings
  };
  let now = 0;
  let nextTimer = 1;
  const timers = new Map();
  const log = [];
  let n = 0;
  const t = {
    log,
    config,
    video: { id: 'old', time: 50, duration: 300, playing: true },
    results: [],
    choices: [],
    passed: [],
    starts: true,
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, x]) => x.at <= end)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        // eslint-disable-next-line no-await-in-loop -- in order, on purpose
        await null;
      }
      now = end;
    },
    timers,
    shown: () => log.at(-1)
  };
  const v = t.video;
  const env = {
    setTimeout(fn, ms) {
      timers.set(nextTimer, { fn, at: now + ms });
      return nextTimer++;
    },
    clearTimeout: (id) => timers.delete(id),
    config: (key) => config[key],
    player: {
      id: () => v.id,
      time: () => v.time,
      duration: () => v.duration,
      isPlaying: () => v.playing,
      pause: () => (v.playing = false),
      resume() {
        v.playing = true;
        t.flow.playing();
      },
      seek: (time) => (v.time = time)
    },
    play(pick) {
      log.push(`play ${pick.id}`);
      if (!t.starts) return;
      v.id = pick.id;
      v.time = options.resumeAt ?? 0;
      v.playing = true;
      t.flow.playing();
    },
    nextFew:
      options.nextFew ??
      ((_id, howMany) =>
        Array.from({ length: howMany }, () => ({ id: `v${++n}`, title: '' }))),
    nothing: () => log.push('nothing'),
    offered() {},
    goingBack() {},
    chosen: (pick, byHand) => t.choices.push([pick.id, byHand]),
    passedOver: (picks) => t.passed.push(picks.map((p) => p.id).join()),
    loadMore: options.loadMore ?? (async () => false),
    makePuzzle: () => ({ answer: 'red', choices: ['red', 'blue'] }),
    record: (first) => t.results.push(first),
    view: {
      wait: () => log.push('wait'),
      row: (picks, { over, way }) =>
        log.push(
          `row ${picks.map((p) => p.id).join()} ${over ? 'over' : 'alone'} ${way}`
        ),
      place: (at, seconds) => (t.place = [at, seconds]),
      cover: () => log.push('cover'),
      loading: (at) => log.push(`loading ${at}`),
      puzzle: () => log.push('puzzle'),
      miss: (c) => log.push(`miss ${c}`),
      hint: (c) => log.push(`hint ${c}`),
      right: (c) => log.push(`right ${c}`),
      hide: () => log.push('hide'),
      say: (s) => log.push(`say ${s}`)
    }
  };
  t.flow = new Flow(env);
  return t;
}

test('Back after a video ended is left to YouTube', async () => {
  const t = tv();
  t.flow.open(true);
  assert.equal(t.flow.cancel(), false);
});

test('a puzzle comes before every 2nd video, and other keys do not skip it', async () => {
  const t = tv({ kidPuzzleEvery: 2 });
  t.flow.down();
  t.flow.ok();
  assert.equal(t.flow.state, 'idle', 'first video, no puzzle');

  t.flow.down();
  t.flow.ok();
  assert.equal(t.flow.state, 'puzzle');
  assert.equal(t.video.playing, false);
  t.flow.down();
  t.flow.up();
  t.flow.ok();
  assert.equal(t.flow.state, 'puzzle');

  t.flow.answer('green');
  assert.equal(t.shown(), 'puzzle', 'a color that is not offered does nothing');
  t.flow.answer('blue');
  assert.equal(t.shown(), 'miss blue');
  t.flow.answer('blue');
  assert.equal(t.shown(), 'hint red');
  t.flow.answer('red');
  assert.equal(t.shown(), 'right red');
  t.flow.answer('red');
  assert.deepEqual(t.results, [false], 'counted once');
  await t.pass(1300);
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.time, 0);
  assert.equal(t.video.playing, true);

  t.flow.down();
  t.flow.ok();
  assert.equal(t.flow.state, 'idle', 'the count starts over');
});

test('a puzzle that nobody answers hints, then lets the video go', async () => {
  const t = tv({ kidPuzzleEvery: 1 });
  t.flow.down();
  t.flow.ok();
  await t.pass(25000);
  assert.equal(t.shown(), 'hint red');
  await t.pass(65000);
  assert.equal(t.flow.state, 'idle');
  assert.deepEqual(t.results, []);
});

test('the other video keys get their puzzle too', async () => {
  const t = tv({ kidPuzzleEvery: 2 });
  let started = 0;
  t.flow.gate(() => started++);
  assert.equal(started, 1);
  t.flow.gate(() => started++);
  assert.equal(started, 1);
  t.flow.gate(() => started++);
  t.flow.answer('red');
  await t.pass(1300);
  assert.equal(started, 2);

  t.flow.gate(() => started++);
  t.video.playing = true;
  t.flow.gate(() => started++);
  assert.equal(t.flow.state, 'puzzle');
  assert.equal(t.flow.cancel(), true);
  assert.equal(t.video.playing, true, 'Back resumes the video');
  await t.pass(100000);
  assert.equal(started, 3);
});

test('a puzzle from the menu puts the video back as it was', async () => {
  const t = tv();
  t.video.playing = false;
  t.flow.tryPuzzle();
  t.flow.answer('red');
  await t.pass(1300);
  assert.equal(t.video.playing, false);
  assert.equal(t.video.time, 50);
});

test('a video that will not start gives way, and three stop the search', async () => {
  const t = tv();
  t.starts = false;
  t.flow.down();
  t.flow.ok();
  assert.equal(t.shown(), 'play v1');
  await t.pass(12000);
  assert.equal(t.shown(), 'row v5,v6,v7,v8 alone 1');
  t.flow.ok();
  await t.pass(12000);
  t.flow.ok();
  t.starts = true;
  await t.pass(12000);
  assert.equal(t.flow.state, 'idle');
  assert.ok(t.log.some((x) => x.startsWith('say')));
  assert.equal(t.video.playing, true, 'the old video goes on');
  assert.equal(t.timers.size, 0);
});

test('YouTube starting something under the picks is paused once they are alone', () => {
  const t = tv();
  t.flow.open(true);
  t.video.id = 'autoplay';
  t.video.playing = true;
  t.flow.playing();
  assert.equal(t.video.playing, false);
  assert.equal(t.flow.state, 'row');
});

test('any half-watched video starts over, once', () => {
  const t = tv();
  Object.assign(t.video, { id: 'half', time: 200 });
  t.flow.playing();
  assert.equal(t.video.time, 0);
  t.video.time = 90;
  t.flow.playing();
  assert.equal(t.video.time, 90, 'pause and play keep the place');
  t.flow.left();
  t.flow.playing();
  assert.equal(t.video.time, 0, 'opening it again starts over');

  const off = tv({ kidFromStart: false });
  Object.assign(off.video, { id: 'half', time: 200 });
  off.flow.playing();
  assert.equal(off.video.time, 200);
});

test('with no videos known it says so, and the video never stops', async () => {
  const t = tv({}, { nextFew: () => [] });
  t.flow.down();
  assert.equal(t.video.playing, true);
  await t.pass(0);
  await t.pass(0);
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.playing, true);
  assert.deepEqual(t.log, ['hide', 'nothing']);
});

test('it can wait for the playlist, and Back during the wait wins', async () => {
  let ready = false;
  let release;
  const options = {
    nextFew: () => (ready ? [{ id: 'p1', title: '' }] : []),
    loadMore: (moved) => {
      moved();
      return new Promise((r) => (release = r));
    }
  };
  const t = tv({}, options);
  t.flow.down();
  assert.equal(t.shown(), 'wait');
  ready = true;
  release(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(t.shown(), 'row p1 alone 1');

  ready = false;
  const u = tv({}, options);
  u.flow.down();
  u.flow.cancel();
  ready = true;
  release(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(u.flow.state, 'idle');
  assert.equal(u.shown(), 'hide');
});

test('four picks come up while the video keeps playing, and time puts them away', async () => {
  const t = tv();
  t.flow.down();
  assert.equal(t.shown(), 'row v1,v2,v3,v4 over 1');
  assert.equal(t.video.playing, true);
  assert.deepEqual(t.place, [0, 0]);
  await t.pass(20000);
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.shown(), 'hide');
  assert.equal(t.video.id, 'old');
  assert.equal(t.video.playing, true);
  assert.ok(!t.log.some((x) => x.startsWith('play')));
});

test('a color starts its pick from the beginning, with a puzzle when due', async () => {
  const t = tv({ kidPuzzleEvery: 2 });
  t.flow.down();
  t.flow.choose(2);
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.id, 'v3');
  assert.equal(t.video.time, 0);
  t.flow.down();
  t.flow.choose(0);
  assert.equal(t.flow.state, 'puzzle');
  t.flow.answer('red');
  await t.pass(1300);
  assert.equal(t.video.id, 'v5');
  assert.equal(t.video.playing, true);
});

test('Down brings four new ones and Up the four before', () => {
  const t = tv();
  t.flow.down();
  t.flow.down();
  assert.equal(t.shown(), 'row v5,v6,v7,v8 over 1');
  t.flow.up();
  assert.equal(t.shown(), 'row v1,v2,v3,v4 over -1');
  t.flow.up();
  assert.equal(t.shown(), 'row v1,v2,v3,v4 over -1');
  assert.equal(t.video.playing, true);
});

test('Left goes around the row, and each press gives more time', async () => {
  const t = tv();
  t.flow.down();
  t.flow.move(-1);
  assert.deepEqual(t.place, [3, 0]);
  await t.pass(15000);
  t.flow.move(-1);
  await t.pass(15000);
  assert.equal(t.flow.state, 'row');
  t.flow.move(-1);
  t.flow.move(-1);
  t.flow.move(-1);
  assert.deepEqual(t.place, [3, 0]);
  t.flow.ok();
  assert.ok(t.log.includes('loading 3'));
  assert.equal(t.video.id, 'v4');
});

test('it tells when the picks stand in for a video that ended', () => {
  const t = tv();
  assert.equal(t.flow.ended, false);
  t.flow.down();
  assert.equal(t.flow.ended, false);
  t.flow.ranOut();
  assert.equal(t.flow.ended, true);
  t.flow.cancel();
  assert.equal(t.flow.ended, false);
});

test('Back puts the row away without touching the video, even a paused one', () => {
  const t = tv();
  t.video.playing = false;
  t.flow.down();
  assert.equal(t.flow.cancel(), true);
  assert.equal(t.video.playing, false);
  assert.equal(t.video.time, 50);
});

test('Back while a pick is starting returns to the spot when it was chosen', () => {
  const t = tv();
  t.flow.down();
  t.video.time = 64;
  t.starts = false;
  t.flow.choose(1);
  t.video.id = 'v2';
  t.starts = true;
  t.flow.cancel();
  assert.equal(t.video.id, 'old');
  assert.equal(t.video.time, 64);
});

test('at the end of a video, or by choice, one starts by itself', async () => {
  const t = tv();
  t.flow.open(true);
  assert.equal(t.shown(), 'row v1,v2,v3,v4 alone 1');
  assert.equal(t.video.playing, false);
  assert.deepEqual(t.place, [0, 20]);
  await t.pass(20000);
  assert.equal(t.video.id, 'v1');

  const u = tv({ kidRowEnd: 'start' });
  u.flow.down();
  u.flow.move(1);
  await u.pass(20000);
  assert.equal(u.video.id, 'v2');
});

test('the video can run out under the row', async () => {
  const t = tv();
  t.flow.down();
  t.flow.ranOut();
  assert.equal(t.shown(), 'cover');
  assert.equal(t.video.playing, false);
  assert.deepEqual(t.place, [0, 20]);
  await t.pass(20000);
  assert.equal(t.video.id, 'v1');
});

test('YouTube moving on under the row is let be', () => {
  const t = tv();
  t.flow.down();
  Object.assign(t.video, { id: 'auto', time: 90 });
  t.flow.playing();
  assert.equal(t.video.playing, true);
  assert.equal(t.video.time, 0, 'and it starts at its beginning too');
  t.flow.cancel();
  assert.equal(t.video.id, 'auto');
});

test('a short row ignores the colors it has no pick for', () => {
  const t = tv({}, { nextFew: () => [{ id: 'a', title: '' }] });
  t.flow.down();
  t.flow.choose(3);
  assert.equal(t.flow.state, 'row');
  t.flow.choose(0);
  assert.equal(t.video.id, 'a');
});

test('it tells who chose, and what was left', async () => {
  const t = tv();
  t.flow.down();
  t.flow.down();
  t.flow.choose(1);
  assert.deepEqual(t.passed, ['v1,v2,v3,v4', 'v5,v7,v8']);
  assert.deepEqual(t.choices, [['v6', true]]);
  t.flow.open(true);
  await t.pass(20000);
  assert.deepEqual(t.choices[1], ['v9', false]);
  assert.equal(t.passed.length, 2, 'nobody turned these down');
  t.flow.down();
  t.flow.cancel();
  assert.equal(t.passed.length, 2, 'and Back says nothing about them');
});
