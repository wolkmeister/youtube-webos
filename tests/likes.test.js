import assert from 'node:assert/strict';
import test from 'node:test';
import { Likes, mixPicks, reason } from '../src/kid/likes.js';
import { PickStore } from '../src/kid/picks.js';

const id = (n) => `video${String(n).padStart(6, '0')}`;
const pick = (n) => ({ id: id(n), title: `Title ${n}` });
const DAY = 24 * 3600 * 1000;

/** Steady numbers that look random. */
function dice(seed = 7) {
  let n = seed;
  return () => (n = (n * 48271) % 2147483647) / 2147483647;
}

/** A child in front of the TV, with a clock. */
function room({ saved = null, near = {} } = {}) {
  let text = saved;
  const r = {
    now: new Date(2027, 0, 4, 9).getTime(),
    text: () => text,
    data: () => JSON.parse(text),
    video: (n) => r.data().videos.find((v) => v.id === id(n)),
    points: (n) => r.video(n)?.points ?? 0,
    names: () => r.likes.favorites.map((v) => Number(v.id.slice(5)))
  };
  r.likes = new Likes({
    saved,
    save: (t) => (text = t),
    related: (of) => (typeof near === 'function' ? near(of) : near[of]) ?? [],
    rand: dice(),
    now: r.now
  });
  /** Lets a video run. `from` and `to` are parts of it. */
  r.watch = (n, { from = 0, to = 1, length = 300 } = {}) => {
    for (let t = from * length; t <= to * length; t += 0.5) {
      r.likes.tick(pick(n), t, length, r.now);
      r.now += 500;
    }
  };
  r.choose = (n) => {
    r.likes.pressed('red', r.now);
    r.likes.starting(true);
    r.watch(n, { to: 0.002 });
  };
  return r;
}

test('picking a video and watching it to the end makes it a favorite', () => {
  const r = room();
  r.choose(1);
  assert.equal(r.points(1), 2);
  assert.deepEqual(r.names(), []);
  r.watch(1, { to: 0.85 });
  assert.equal(r.points(1), 2);
  r.watch(1, { from: 0.85 });
  assert.equal(r.points(1), 5);
  assert.deepEqual(r.names(), [1]);
  r.watch(1, { from: 0.95 });
  assert.equal(r.points(1), 5, 'one end counts once');
  assert.equal(reason(r.video(1)), 'Finished once, picked once');
});

test('coming back another day counts, the same day does not', () => {
  const r = room();
  r.likes.pressed('left', r.now);
  r.watch(1, { to: 0.5 });
  assert.equal(r.points(1), 0);
  r.watch(2, { to: 0.5 });
  r.watch(1, { to: 0.5 });
  assert.equal(r.points(1), 0);
  r.now += DAY;
  r.likes.pressed('left', r.now);
  r.watch(2, { to: 0.1 });
  assert.equal(r.points(2), 0, 'half a minute is no visit');
  r.watch(1, { to: 0.5 });
  assert.equal(r.points(1), 3);
  assert.match(reason(r.video(1)), /back on 1 more day/i);
});

test('jumping to the end is not watching it', () => {
  const r = room();
  r.choose(1);
  r.watch(1, { from: 0.9 });
  assert.equal(r.points(1), 2);
});

test('leaving in the first minute costs points, unless it ended by itself', () => {
  const r = room();
  r.choose(1);
  r.watch(1, { to: 0.15 });
  r.choose(2);
  assert.equal(r.points(1), 0);
  r.watch(2, { to: 0.3 });
  r.choose(3);
  assert.equal(r.points(2), 2, 'after a minute it is no skip');
  r.watch(3, { to: 1, length: 40 });
  r.choose(4);
  assert.equal(r.points(3), 5, 'a short one that ran to its end');
  r.likes.pressed('back', r.now);
  r.likes.left(r.now);
  assert.equal(r.points(4), 0, 'going to the home screen is leaving too');
});

test('three times passed over is one point', () => {
  const r = room();
  for (let i = 0; i < 2; i++) r.likes.passedOver([pick(1), pick(2)], r.now);
  assert.equal(r.points(1), 0);
  r.likes.passedOver([pick(1)], r.now);
  assert.equal(r.points(1), -1);
  assert.equal(r.points(2), 0);
});

test('starting over is one point, once', () => {
  const r = room();
  r.likes.pressed('ok', r.now);
  r.watch(1, { to: 0.4 });
  r.likes.restarted(r.now);
  r.likes.restarted(r.now);
  assert.equal(r.points(1), 2 + 1, 'the OK that started it counted as well');
});

test('an OK in YouTube counts as picking, chance does not', () => {
  const r = room();
  r.likes.pressed('ok', r.now);
  r.now += 3000;
  r.watch(1, { to: 0.5 });
  assert.equal(r.points(1), 2);
  r.likes.pressed('ok', r.now);
  r.likes.starting(false);
  r.watch(2, { to: 0.5 });
  assert.equal(r.points(2), 0);
  r.likes.pressed('ok', r.now);
  r.likes.goingBack();
  r.watch(3, { to: 0.5 });
  assert.equal(r.points(3), 0);
});

test('in an empty room nothing counts until a button is pressed', () => {
  const r = room();
  r.choose(1);
  r.watch(1);
  r.likes.starting(false);
  r.watch(2);
  assert.equal(r.points(2), 3, 'the first one by itself still counts');
  for (const n of [3, 4, 5]) {
    r.likes.starting(false);
    r.watch(n);
    assert.equal(r.points(n), 0);
  }
  r.likes.starting(false);
  r.watch(6, { to: 0.6 });
  r.likes.pressed('down', r.now);
  r.choose(7);
  assert.equal(r.points(6), 0, 'and leaving it then is no skip');
  r.watch(7);
  assert.equal(r.points(7), 5);
});

test('a removed one stays out, whatever happens, until it is put back', () => {
  const r = room();
  r.choose(1);
  r.watch(1);
  r.likes.remove(id(1));
  assert.deepEqual(r.names(), []);
  r.now += DAY;
  r.choose(1);
  r.watch(1);
  assert.deepEqual(r.names(), []);
  assert.ok(r.likes.isOut(id(1)));
  const later = room({ saved: r.text() });
  assert.ok(later.likes.isOut(id(1)), 'also after a restart');
  later.likes.putBack(id(1));
  assert.deepEqual(later.names(), [1]);
});

test('it carries on after a restart, and shrugs off a broken list', () => {
  const r = room();
  r.choose(1);
  r.watch(1);
  const again = room({ saved: r.text() });
  assert.deepEqual(again.names(), [1]);
  again.now += DAY;
  again.choose(1);
  again.watch(1, { to: 0.5 });
  assert.equal(again.points(1), 10);
  assert.equal(again.data().since, r.data().since, 'the same list');
  for (const saved of [
    'nonsense',
    '[]',
    '{"videos":7}',
    '{"videos":[null,{"id":"short"},{"id":"abcdefghijk","points":"x","near":3}]}'
  ]) {
    const odd = room({ saved });
    odd.choose(2);
    assert.equal(odd.points(2), 2, saved);
  }
});

test('the history has a limit, and favorites and removals outlive it', () => {
  const r = room();
  r.choose(1);
  r.watch(1);
  r.choose(2);
  r.likes.remove(id(2));
  for (let n = 10; n < 900; n += 4) {
    r.now += 1000;
    r.likes.passedOver(
      [0, 1, 2, 3].map((k) => pick(n + k)),
      r.now
    );
  }
  assert.ok(r.data().videos.length <= 400);
  assert.deepEqual(r.names(), [1]);
  assert.ok(r.likes.isOut(id(2)));

  for (let n = 1000; n < 1110; n++) {
    r.choose(n);
    r.watch(n, { length: 20 });
  }
  assert.equal(r.names().length, 100);
  assert.ok(r.text().length < 400000);
});

/** Home has 100 to 139. Beside video n, YouTube shows n * 1000 and up. */
function lists(likes, playlist = []) {
  const store = new PickStore('LIST', dice(3), likes);
  const tile = (n) => ({
    tileRenderer: {
      metadata: { tileMetadataRenderer: { title: { simpleText: `T ${n}` } } },
      onSelectCommand: { watchEndpoint: { videoId: id(n) } }
    }
  });
  store.note({
    contents: {
      tvBrowseRenderer: Array.from({ length: 40 }, (_, i) => tile(100 + i))
    }
  });
  store.setPlaylist(playlist.map(pick));
  return store;
}
const near = Object.fromEntries(
  Array.from({ length: 20 }, (_, n) => [
    id(n),
    Array.from({ length: 6 }, (__, i) => pick(n * 1000 + i))
  ])
);
const kind = (p) => {
  const n = Number(p.id.slice(5));
  return n < 20 ? 'favorite' : n >= 1000 ? 'similar' : 'new';
};
function grow(r, ...ns) {
  for (const n of ns) {
    r.choose(n);
    r.watch(n);
  }
}
const mix = (r, store, extra = {}) =>
  mixPicks(
    {
      likes: r.likes,
      store,
      source: 'feed',
      learn: true,
      currentId: null,
      shown: [],
      ...extra
    },
    4
  );

test('the first days: new videos fill the places that favorites leave', () => {
  const r = room({ near });
  const store = lists(r.likes);
  assert.deepEqual(mix(r, store).map(kind), Array(4).fill('new'));
  grow(r, 1);
  assert.deepEqual(mix(r, store).map(kind), [
    'favorite',
    'similar',
    'new',
    'new'
  ]);
  grow(r, 2);
  const row = mix(r, store);
  assert.deepEqual(row.map(kind), ['favorite', 'favorite', 'similar', 'new']);
  assert.deepEqual(
    row.map((p) => !!p.favorite),
    [true, true, false, false]
  );
  assert.deepEqual(
    mix(r, store, { shown: row.map((p) => p.id) })
      .map(kind)
      .filter((k) => k === 'favorite'),
    [],
    'two favorites do not come up again on the next Down'
  );
});

test('no video twice in a row, and never the one that is on or removed', () => {
  const r = room({ near });
  const store = lists(r.likes);
  grow(r, ...Array.from({ length: 12 }, (_, i) => i + 1));
  r.likes.remove(id(5));
  for (let round = 0; round < 60; round++) {
    const shown = [];
    for (let down = 0; down < 4; down++) {
      const row = mix(r, store, { currentId: id(3), shown });
      assert.equal(new Set(row.map((p) => p.id)).size, 4);
      assert.ok(!row.some((p) => [id(3), id(5)].includes(p.id)));
      assert.ok(!row.slice(0, 3).some((p) => shown.includes(p.id)));
      assert.deepEqual(row.map(kind), [
        'favorite',
        'favorite',
        'similar',
        'new'
      ]);
      shown.push(...row.map((p) => p.id));
    }
  }
});

test('every favorite gets its turn, the best liked ones a little more', () => {
  const r = room({ near });
  const store = lists(r.likes);
  grow(r, ...Array.from({ length: 16 }, (_, i) => i + 1));
  const seen = new Map();
  for (let i = 0; i < 80; i++) {
    for (const p of mix(r, store).slice(0, 2)) {
      seen.set(p.id, (seen.get(p.id) ?? 0) + 1);
    }
  }
  assert.equal(seen.size, 16);
  assert.ok(Math.min(...seen.values()) >= 5, [...seen.values()].join());
});

test('the choice of where new videos come from still holds', () => {
  const r = room({ near });
  const store = lists(r.likes, [1, 50, 51, 52, 53, 54]);
  grow(r, 1, 2, 3);
  const row = mix(r, store, { source: 'playlist' });
  assert.equal(row[0].id, id(1), 'only a favorite from the playlist');
  assert.equal(row[0].list, 'LIST');
  assert.ok(row.slice(1).every((p) => /5\d$/.test(p.id)));
  assert.equal(row.length, 4);
  const feed = mix(r, store);
  assert.ok(
    feed.every((p) => !p.list),
    'and no video opens in the playlist'
  );
  const off = mix(r, store, { learn: false });
  assert.deepEqual(off.map(kind), Array(4).fill('new'));
});

test('new means new, and tired ones wait', () => {
  const r = room({ near });
  const store = lists(r.likes);
  // All but four of the home screen were watched or passed over a lot.
  for (let n = 100; n < 118; n++) {
    r.likes.pressed('left', r.now);
    r.watch(n, { to: 0.4 });
  }
  for (let i = 0; i < 6; i++) {
    r.likes.passedOver(
      Array.from({ length: 18 }, (_, k) => pick(118 + k)),
      r.now
    );
  }
  const row = mix(r, store).map((p) => Number(p.id.slice(5)));
  assert.deepEqual([...row].sort(), [136, 137, 138, 139]);
  assert.equal(mix(r, store).length, 4, 'and it never runs dry');
});

test('three weeks of use: favorites, relatives and new ones all come up', () => {
  const r = room({
    near: (of) => {
      const n = Number(of.slice(5));
      return n < 1000
        ? near[id(n % 20)].map((p) =>
            pick(Number(p.id.slice(5)) + n * 20 + 1000)
          )
        : [];
    }
  });
  const store = lists(r.likes);
  const loves = (n) => n % 3 === 0;
  const rand = dice(11);
  const kinds = {};
  for (let day = 0; day < 21; day++) {
    for (let k = 0; k < 6; k++) {
      const row = mix(r, store);
      for (const p of row) {
        const what = p.favorite ? 'favorite' : kind(p);
        kinds[what] = (kinds[what] ?? 0) + 1;
      }
      const n = (p) => Number(p.id.slice(5));
      // Any of the four that he likes, in no order.
      const good = row.filter((p) => loves(n(p)));
      const from = good.length ? good : row;
      const chosen = from[Math.floor(rand() * from.length)];
      r.likes.passedOver(
        row.filter((p) => p !== chosen),
        r.now
      );
      r.choose(n(chosen));
      r.watch(n(chosen), { to: loves(n(chosen)) ? 1 : 0.1 });
    }
    r.now += DAY;
  }
  const names = r.names();
  assert.ok(names.length >= 10, JSON.stringify([names.length, kinds]));
  assert.ok(names.every(loves), 'only what was watched to the end');
  assert.ok(kinds.new >= 100, JSON.stringify(kinds));
  assert.ok(kinds.favorite >= 150, JSON.stringify(kinds));
});
