import assert from 'node:assert/strict';
import test from 'node:test';
import { Flow, previewPoint } from '../src/kid/flow.js';

/** A stand-in for the TV: a clock, a player and a list of what was shown. */
function tv(settings = {}, options = {}) {
  const config = {
    kidStyle: 'one',
    kidRowTime: 20,
    kidRowEnd: 'keep',
    kidThumbTime: 5,
    kidPreviewTime: 10,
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
    nextPick: options.nextPick ?? (() => ({ id: `v${++n}`, title: '' })),
    nextFew:
      options.nextFew ??
      ((_id, howMany) =>
        Array.from({ length: howMany }, () => ({ id: `v${++n}`, title: '' }))),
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
      thumb: (p, s) => log.push(`thumb ${p.id} ${s}`),
      loading: (p) => log.push(`loading ${p.id}`),
      preview: (p, s) => log.push(`preview ${p.id} ${s}`),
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

test('picture, preview, then the video from its beginning', async () => {
  const t = tv();
  t.flow.down();
  assert.equal(t.shown(), 'thumb v1 5');
  assert.equal(t.video.playing, false);
  await t.pass(4999);
  assert.equal(t.video.id, 'old');
  await t.pass(1);
  assert.equal(t.shown(), 'preview v1 10');
  assert.equal(t.video.time, 60, 'the preview starts a fifth of the way in');
  t.video.time = 70;
  await t.pass(10000);
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.time, 0);
  assert.equal(t.video.playing, true);
  assert.equal(t.shown(), 'hide');
  assert.equal(t.timers.size, 0);
});

test('Down shows a new picture each time and starts its countdown over', async () => {
  const t = tv();
  t.flow.down();
  await t.pass(4000);
  t.flow.down();
  await t.pass(4000);
  t.flow.down();
  assert.equal(t.shown(), 'thumb v3 5');
  assert.equal(t.log.filter((x) => x.startsWith('play')).length, 0);
  await t.pass(5000);
  assert.equal(t.video.id, 'v3');
  t.flow.down();
  assert.equal(t.shown(), 'thumb v4 5');
  assert.equal(t.video.playing, false, 'the preview stops');
});

test('Up goes back to the picture before', async () => {
  const t = tv();
  t.flow.down();
  t.flow.up();
  assert.equal(t.shown(), 'thumb v1 5');
  t.flow.down();
  t.flow.down();
  t.flow.up();
  assert.equal(t.shown(), 'thumb v2 5');
  t.flow.up();
  assert.equal(t.shown(), 'thumb v1 5');
  await t.pass(5000);
  assert.equal(t.video.id, 'v1');
});

test('OK skips what is left of the wait', async () => {
  const t = tv();
  t.flow.down();
  t.flow.ok();
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.id, 'v1');
  assert.ok(!t.log.some((x) => x.startsWith('preview')));

  t.flow.down();
  await t.pass(5000);
  assert.equal(t.flow.state, 'preview');
  t.flow.ok();
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.time, 0);
});

test('the times in the menu are used, and the preview can be off', async () => {
  const t = tv({ kidThumbTime: 3, kidPreviewTime: 0 });
  t.flow.down();
  await t.pass(3000);
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.id, 'v1');
  assert.equal(t.video.time, 0);
});

test('Back returns to the old video at the same spot', async () => {
  const t = tv();
  t.flow.down();
  assert.equal(t.flow.cancel(), true);
  assert.equal(t.video.playing, true);
  assert.equal(t.video.time, 50);

  t.flow.down();
  await t.pass(5000);
  assert.equal(t.flow.state, 'preview');
  assert.equal(t.flow.cancel(), true);
  assert.equal(t.video.id, 'old');
  assert.equal(t.video.time, 50);
  assert.equal(t.flow.state, 'idle');
  await t.pass(60000);
  assert.equal(t.video.id, 'old', 'nothing else starts later');
});

test('Back after a video ended is left to YouTube', async () => {
  const t = tv();
  t.flow.open(true);
  assert.equal(t.flow.cancel(), false);
});

test('a puzzle comes before every 2nd video, and previews are not counted', async () => {
  const t = tv({ kidPuzzleEvery: 2 });
  t.flow.down();
  await t.pass(5000);
  t.flow.down();
  await t.pass(15000);
  assert.equal(t.flow.state, 'idle', 'first video, no puzzle');

  t.flow.down();
  await t.pass(15000);
  assert.equal(t.flow.state, 'puzzle');
  assert.equal(t.video.playing, false);
  t.flow.down();
  t.flow.up();
  t.flow.ok();
  assert.equal(t.flow.state, 'puzzle', 'other keys do not skip it');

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
  await t.pass(15000);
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
  await t.pass(5000 + 12000);
  assert.equal(t.shown(), 'thumb v2 5');
  await t.pass((5000 + 12000) * 2);
  assert.equal(t.flow.state, 'idle');
  assert.ok(t.log.some((x) => x.startsWith('say')));
  assert.equal(t.video.playing, true, 'the old video goes on');
  assert.equal(t.timers.size, 0);
});

test('YouTube starting something under the picture is paused again', () => {
  const t = tv();
  t.flow.down();
  t.video.id = 'autoplay';
  t.video.playing = true;
  t.flow.playing();
  assert.equal(t.video.playing, false);
  assert.equal(t.flow.state, 'thumb');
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

test('with no videos known it says so and carries on', async () => {
  const t = tv({}, { nextPick: () => null });
  t.flow.down();
  await t.pass(0);
  await t.pass(0);
  assert.equal(t.flow.state, 'idle');
  assert.equal(t.video.playing, true);
  assert.ok(t.log.some((x) => x.startsWith('say No videos')));
});

test('it can wait for the playlist, and Back during the wait wins', async () => {
  let ready = false;
  let release;
  const options = {
    nextPick: () => (ready ? { id: 'p1', title: '' } : null),
    loadMore: () => new Promise((r) => (release = r))
  };
  const t = tv({}, options);
  t.flow.down();
  assert.equal(t.shown(), 'wait');
  ready = true;
  release(true);
  await t.pass(0);
  await t.pass(0);
  await new Promise((r) => setImmediate(r));
  assert.equal(t.shown(), 'thumb p1 5');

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

test('previews of short or endless videos start at the beginning', () => {
  assert.equal(previewPoint(45), 0);
  assert.equal(previewPoint(NaN), 0);
  assert.equal(previewPoint(Infinity), 0);
  assert.equal(previewPoint(300), 60);
  assert.equal(previewPoint(7200), 120);
});

const FOUR = { kidStyle: 'four' };

test('four picks come up while the video keeps playing, and time puts them away', async () => {
  const t = tv(FOUR);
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
  const t = tv({ ...FOUR, kidPuzzleEvery: 2 });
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
  const t = tv(FOUR);
  t.flow.down();
  t.flow.down();
  assert.equal(t.shown(), 'row v5,v6,v7,v8 over 1');
  t.flow.up();
  assert.equal(t.shown(), 'row v1,v2,v3,v4 over -1');
  t.flow.up();
  assert.equal(t.shown(), 'row v1,v2,v3,v4 over -1');
  assert.equal(t.video.playing, true);
});

test('arrows move along the row, stop at its ends, and give more time', async () => {
  const t = tv(FOUR);
  t.flow.down();
  assert.equal(t.flow.move(-1), false);
  assert.equal(t.flow.move(1), true);
  await t.pass(15000);
  assert.equal(t.flow.move(1), true);
  await t.pass(15000);
  assert.equal(t.flow.state, 'row');
  t.flow.move(1);
  assert.equal(t.flow.move(1), false);
  t.flow.ok();
  assert.equal(t.video.id, 'v4');
});

test('Back puts the row away without touching the video, even a paused one', () => {
  const t = tv(FOUR);
  t.video.playing = false;
  t.flow.down();
  assert.equal(t.flow.cancel(), true);
  assert.equal(t.video.playing, false);
  assert.equal(t.video.time, 50);
});

test('Back while a pick is starting returns to the spot when it was chosen', () => {
  const t = tv(FOUR);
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
  const t = tv(FOUR);
  t.flow.open(true);
  assert.equal(t.shown(), 'row v1,v2,v3,v4 alone 1');
  assert.equal(t.video.playing, false);
  assert.deepEqual(t.place, [0, 20]);
  await t.pass(20000);
  assert.equal(t.video.id, 'v1');

  const u = tv({ ...FOUR, kidRowEnd: 'start' });
  u.flow.down();
  u.flow.move(1);
  await u.pass(20000);
  assert.equal(u.video.id, 'v2');
});

test('the video can run out under the row', async () => {
  const t = tv(FOUR);
  t.flow.down();
  t.flow.ranOut();
  assert.equal(t.shown(), 'cover');
  assert.equal(t.video.playing, false);
  assert.deepEqual(t.place, [0, 20]);
  await t.pass(20000);
  assert.equal(t.video.id, 'v1');
});

test('YouTube moving on under the row is let be', () => {
  const t = tv(FOUR);
  t.flow.down();
  Object.assign(t.video, { id: 'auto', time: 90 });
  t.flow.playing();
  assert.equal(t.video.playing, true);
  assert.equal(t.video.time, 0, 'and it starts at its beginning too');
  t.flow.cancel();
  assert.equal(t.video.id, 'auto');
});

test('a short row ignores the colors it has no pick for', () => {
  const t = tv(FOUR, { nextFew: () => [{ id: 'a', title: '' }] });
  t.flow.down();
  t.flow.choose(3);
  assert.equal(t.flow.state, 'row');
  t.flow.choose(0);
  assert.equal(t.video.id, 'a');
});
