/**
 * Runs the whole user script against a stand-in for YouTube's TV page.
 * It needs two tools that this repo doesn't install:
 *   TOOLS=/folder/with/node_modules node --test tests/app.e2e.js
 * where that folder has jsdom and esbuild. Add BUILT=1 to test the script that
 * `pnpm run build` made, the same one the TV gets.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const need = createRequire(path.join(process.env.TOOLS ?? root, 'x.js'));
const { JSDOM, VirtualConsole } = need('jsdom');

const LIST = 'PLeu7ArAOoINM';
const id = (n) => `video${String(n).padStart(6, '0')}`;

/** Bundles the source, without the steps that are only for old TVs. */
async function bundleSource() {
  const { build } = need('esbuild');
  const bundle = await build({
    entryPoints: [path.join(root, 'src/userScript.ts')],
    bundle: true,
    write: false,
    outdir: '/out',
    format: 'esm',
    logLevel: 'error',
    define: { __YTAF_VERSION__: '"test"' },
    alias: Object.fromEntries(
      ['whatwg-fetch', 'tiny-sha256', 'which-builtin-type'].map((name) => [
        name,
        path.join(root, 'tests/stub.js')
      ])
    )
  });
  const text = (ext) =>
    bundle.outputFiles.find((f) => f.path.endsWith(ext)).text;
  return {
    script: `(async () => { ${text('.js')} })().catch((e) => console.error(e));`,
    styles: text('.css')
  };
}

const { script, styles } = process.env.BUILT
  ? {
      script: await readFile(
        path.join(root, 'dist/webOSUserScripts/userScript.js'),
        'utf8'
      ),
      styles: ''
    }
  : await bundleSource();

const picture = (folder, n, name) => ({
  thumbnails: [
    { url: `https://i.ytimg.com/${folder}/${id(n)}/${name}`, width: 320 }
  ]
});
/** The TV lists a clip for some videos only. Here, for the even ones. */
const tile = (n) => ({
  tileRenderer: {
    header: {
      tileHeaderRenderer: {
        thumbnail: picture('vi', n, 'hq720.jpg?sqp=a-b&rs=c_d'),
        ...(n % 2 === 0 && {
          onFocusThumbnail: picture('an_webp', n, 'mqdefault_6s.webp?du=3000')
        })
      }
    },
    contentType: 'TILE_CONTENT_TYPE_VIDEO',
    metadata: { tileMetadataRenderer: { title: { simpleText: `Title ${n}` } } },
    onSelectCommand: { watchEndpoint: { videoId: id(n) } }
  }
});
const shelves = (tiles) => ({
  sectionListRenderer: {
    contents: [
      {
        shelfRenderer: { content: { horizontalListRenderer: { items: tiles } } }
      }
    ]
  }
});
const homeResponse = {
  contents: {
    tvBrowseRenderer: {
      content: {
        tvSurfaceContentRenderer: { content: shelves([1, 2, 3, 4].map(tile)) }
      }
    }
  }
};
const nextResponse = (videoId, list) => ({
  currentVideoEndpoint: {
    watchEndpoint: { videoId, ...(list && { playlistId: LIST }) }
  },
  contents: {
    singleColumnWatchNextResults: {
      pivot: shelves([21, 22, 23].map(tile)),
      ...(list && {
        playlist: {
          playlist: {
            playlistId: LIST,
            contents: [31, 32, 33].map((n) => ({
              playlistPanelVideoRenderer: {
                videoId: id(n),
                title: { simpleText: `Song ${n}` }
              }
            }))
          }
        }
      })
    }
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Opens the page with the script in it. `speed` shortens every wait. */
async function openTv({
  config = {},
  saved = {},
  start = 7,
  speed = 50,
  where = 'charCode',
  home = true
} = {}) {
  const problems = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => problems.push(e));
  virtualConsole.on('error', (...e) => problems.push(e));

  const dom = new JSDOM(
    '<!doctype html><html><head></head><body><div class="html5-video-player"><video></video></div></body></html>',
    {
      url: `https://www.youtube.com/tv#/${start ? `watch?v=${id(start)}` : ''}`,
      runScripts: 'outside-only',
      pretendToBeVisual: true,
      virtualConsole
    }
  );
  const { window } = dom;
  const { document } = window;

  const slow = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...rest) => slow(fn, (ms ?? 0) / speed, ...rest);
  const often = window.setInterval.bind(window);
  window.setInterval = (fn, ms, ...rest) =>
    often(fn, (ms ?? 0) / speed, ...rest);
  const realNow = window.Date.now.bind(window.Date);
  const born = realNow();
  window.Date.now = () => born + (realNow() - born) * speed;

  window.localStorage.setItem('ytaf-configuration', JSON.stringify(config));
  // Pictures: the first scene of each video is missing in its big size.
  window.Image = class {
    set src(address) {
      this.naturalWidth = /hq1|maxres|\/\d\.jpg/.test(address) ? 120 : 480;
      slow(() => this.onload(), 1);
    }
  };
  for (const key in saved) {
    window.localStorage.setItem(key, JSON.stringify(saved[key]));
  }
  window.fetch = async () => ({ ok: false, status: 404, json: async () => [] });
  window.structuredClone = structuredClone;
  window.Response = class {};
  window.Request = class {};

  // The player and the element that plays.
  const video = document.querySelector('video');
  const state = { paused: true, time: 0, duration: 200, id: null };
  Object.defineProperties(video, {
    paused: { get: () => state.paused },
    ended: { get: () => state.time >= state.duration },
    seeking: { get: () => false },
    duration: { get: () => state.duration },
    currentTime: {
      get: () => state.time,
      set(t) {
        state.time = t;
      }
    }
  });
  const fire = (type) => video.dispatchEvent(new window.Event(type));
  video.play = async () => {
    state.paused = false;
    fire('play');
    fire('playing');
  };
  video.pause = () => {
    if (state.paused) return;
    state.paused = true;
    fire('pause');
  };
  const box = document.querySelector('.html5-video-player');
  box.getVideoData = () => ({ video_id: state.id });
  box.getPlayerStateObject = () => ({ isPlaying: !state.paused });
  box.isInline = () => false;
  box.getVideoStats = () => ({});
  box.nextVideo = () => tv.commands.push({ next: true });

  // YouTube's own command handler, which opens videos.
  const tv = {
    window,
    document,
    state,
    video,
    fire,
    problems,
    commands: [],
    reached: [],
    resumeAt: 0,
    loadTime: 2,
    parse: (value) => window.JSON.parse(JSON.stringify(value)),
    async load(videoId, list) {
      state.id = videoId;
      window.location.hash = `/watch?v=${videoId}${list ? `&list=${LIST}` : ''}`;
      await sleep(tv.loadTime);
      if (state.id !== videoId) return; // Another one took its place.
      tv.parse(nextResponse(videoId, list));
      state.time = tv.resumeAt;
      await video.play();
    },
    key(code, type = 'keydown', extra = {}) {
      const evt = new window.KeyboardEvent(type, {
        keyCode: code,
        // Where the TV puts the code of a color button differs. See `where`.
        charCode: code > 400 && code < 407 && where !== 'keyCode' ? code : 0,
        bubbles: true,
        cancelable: true,
        ...extra
      });
      (document.activeElement ?? document.body).dispatchEvent(evt);
      return evt;
    },
    press(code) {
      tv.key(code);
      tv.key(code, 'keyup');
    },
    mode: () =>
      document.querySelector('.ytaf-kid')?.getAttribute('data-mode') ?? 'off',
    menuOpen: () =>
      document.querySelector('.ytaf-kid-menu')?.style.display === 'block',
    /** The videos on offer, and whether anything fills the screen. */
    picks: () => [...document.querySelectorAll('.ytaf-kid-card')].map(pickId),
    async until(what, why) {
      for (let i = 0; i < 400; i++) {
        if (what()) return;
        // eslint-disable-next-line no-await-in-loop -- waits for the page
        await sleep(5);
      }
      assert.fail(`never happened: ${why ?? what}`);
    },
    close: () => window.close()
  };
  document.body.addEventListener('keydown', (e) => tv.reached.push(e.keyCode));

  const App = function () {};
  App.instance = {
    resolveCommand(command) {
      tv.commands.push(command);
      const to = command.watchEndpoint;
      if (to) tv.load(to.videoId ?? id(31), !!to.playlistId);
    }
  };
  window._yttv = { App };

  window.eval(script);
  const sheet = document.createElement('style');
  sheet.textContent = styles;
  document.head.appendChild(sheet);
  await sleep(30);

  if (home) tv.parse(homeResponse);
  if (start) await tv.load(id(start), false);
  tv.commands.length = 0;
  return tv;
}

/** Longer than the moment in which a new puzzle ignores presses. */
const REST = 20;

const DOWN = 40;
const UP = 38;
const LEFT = 37;
const RIGHT = 39;
const OK = 13;
const BACK = 27;
const RED = 403;
const YELLOW = 405;
const BLUE = 406;
const CODE = { red: 403, green: 404, yellow: 405, blue: 406 };

/** What a parent presses for the kids menu during a video. */
function parent(tv) {
  tv.press(DOWN);
  tv.press(RIGHT);
}

/** Longer than the moment in which a menu that just opened ignores presses. */
const MENU_REST = 25;
async function openMenu(tv) {
  parent(tv);
  assert.ok(tv.menuOpen());
  await sleep(MENU_REST);
}

/** Presses Down until this row of the menu is the chosen one. */
function goTo(tv, label) {
  for (let i = 0; i < 20; i++) {
    const on = tv.document.querySelector('.ytaf-kid-row-on');
    if (on.firstChild.textContent === label) return;
    tv.press(DOWN);
  }
  assert.fail(`no row ${label}`);
}

const answerOf = (tv) => {
  const cells = [
    ...tv.document.querySelectorAll('.ytaf-kid-frame [data-color]')
  ];
  return cells[0].getAttribute('data-color');
};

test('holding Down moves on slowly', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 }, speed: 1 });
  tv.key(DOWN);
  const first = tv.picks();
  for (let i = 0; i < 20; i++) tv.key(DOWN, 'keydown', { repeat: true });
  assert.deepEqual(tv.picks(), first);
  tv.close();
});

test('Down stays with YouTube on the home screen, unless the menu says so', async () => {
  const tv = await openTv({ start: 0 });
  tv.press(DOWN);
  assert.equal(tv.mode(), 'off');
  assert.deepEqual(tv.reached, [DOWN]);
  tv.close();

  const all = await openTv({ start: 0, config: { kidDown: 'all' } });
  all.press(DOWN);
  assert.equal(all.mode(), 'row');
  all.press(BACK);
  assert.equal(all.mode(), 'off');
  assert.deepEqual(all.reached, []);
  all.close();

  const off = await openTv({ config: { kidDown: 'off' } });
  off.press(DOWN);
  assert.equal(off.mode(), 'off');
  assert.deepEqual(off.reached, [DOWN]);
  off.close();
});

test('Back while a pick is starting returns to the old video where it was', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 }, speed: 1 });
  tv.state.time = 77;
  tv.loadTime = 60;
  tv.press(DOWN);
  tv.press(CODE.green);
  await sleep(20);
  assert.equal(tv.mode(), 'loading');
  assert.equal(tv.state.id, id(22));
  tv.loadTime = 2;
  tv.press(BACK);
  assert.equal(tv.mode(), 'off');
  await tv.until(() => tv.state.id === id(7) && !tv.state.paused);
  await sleep(80);
  assert.equal(tv.state.id, id(7));
  assert.equal(tv.state.time, 77);
  assert.deepEqual(tv.reached, []);
  tv.close();
});

test('the color puzzle takes the color keys, then gives them back', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 1 } });
  tv.press(DOWN);
  tv.press(OK);
  await tv.until(() => tv.mode() === 'puzzle');
  await sleep(REST);
  assert.ok(tv.state.paused);
  const right = answerOf(tv);
  const buttons = [...tv.document.querySelectorAll('.ytaf-kid-color')];
  const open = buttons.filter((b) => b.style.visibility === 'visible');
  assert.equal(open.length, 2, 'level 1 offers two colors');
  const wrong = open
    .map((b) => b.getAttribute('data-choice'))
    .find((c) => c !== right);
  tv.press(CODE[wrong]);
  assert.equal(tv.mode(), 'puzzle');
  assert.ok(tv.document.querySelector('.ytaf-kid-miss'));
  tv.press(CODE[right]);
  tv.press(CODE[right]);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.paused, false);
  assert.equal(tv.state.time, 0);

  const before = tv.commands.length;
  tv.press(RED);
  tv.press(YELLOW);
  assert.equal(tv.mode(), 'off', 'and bring up no picks yet');
  assert.equal(
    tv.document.querySelector('.ytaf-ui-container').style.display,
    'none',
    'extra presses right after a puzzle do nothing'
  );
  assert.equal(tv.commands.length, before);
  assert.ok(!tv.menuOpen());
  await sleep(120);
  tv.press(RED);
  assert.equal(tv.mode(), 'row', 'after a moment they work again');
  const saved = JSON.parse(tv.window.localStorage.getItem('ytaf-kid-progress'));
  assert.deepEqual(saved, { level: 1, recent: [false], solved: 1, first: 0 });
  assert.deepEqual(tv.problems, []);
  tv.close();
});

test('arrows and OK, or a click, can answer without color buttons', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 1 } });
  tv.press(DOWN);
  tv.press(OK);
  await tv.until(() => tv.mode() === 'puzzle');
  await sleep(REST);
  const right = answerOf(tv);
  for (let i = 0; i < 4; i++) {
    tv.press(RIGHT);
    const on = tv.document.querySelector('.ytaf-kid-focus');
    if (on.getAttribute('data-choice') === right) break;
  }
  tv.press(OK);
  await tv.until(() => tv.mode() === 'off');

  tv.press(DOWN);
  tv.press(OK);
  await tv.until(() => tv.mode() === 'puzzle');
  await sleep(REST);
  const next = answerOf(tv);
  tv.document
    .querySelector(`[data-choice="${next}"]`)
    .dispatchEvent(new tv.window.MouseEvent('click', { bubbles: true }));
  await tv.until(() => tv.mode() === 'off');
  tv.close();
});

test('with picks off, yellow and blue do their old jobs, puzzle first when due', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 2, kidDown: 'off' } });
  tv.press(BLUE);
  await tv.until(() => tv.commands.length === 1);
  assert.equal(tv.commands[0].watchEndpoint.playlistId, LIST);
  await sleep(20);
  tv.press(YELLOW);
  assert.equal(tv.mode(), 'puzzle');
  await sleep(REST);
  tv.press(CODE[answerOf(tv)]);
  await tv.until(() => tv.commands.length === 2);
  assert.ok(tv.commands[1].watchEndpoint.videoId);
  assert.equal(tv.mode(), 'off');
  tv.close();
});

test("a video's end can be left to YouTube", async () => {
  const auto = await openTv({ config: { kidAtEnd: false } });
  auto.state.time = 199.7;
  auto.fire('timeupdate');
  assert.equal(auto.mode(), 'off');
  auto.close();
});

test('the blue playlist carries on at the end of its videos', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 } });
  await openMenu(tv);
  goTo(tv, 'Play our kids playlist');
  tv.press(OK);
  await tv.until(() => tv.state.id === id(31) && !tv.state.paused);
  tv.state.time = 199.7;
  tv.fire('timeupdate');
  assert.deepEqual(tv.picks(), [id(32), id(33)]);
  tv.press(BACK);
  tv.press(DOWN);
  assert.equal(tv.picks().length, 4, 'Down follows the menu again');
  tv.close();
});

test('the kids playlist as the source: read once, then remembered', async () => {
  const tv = await openTv({
    config: { kidPuzzleEvery: 0, kidSource: 'playlist' }
  });
  tv.press(DOWN);
  assert.equal(tv.mode(), 'wait');
  await tv.until(() => tv.mode() === 'row');
  assert.ok(tv.picks().every((v) => /3[123]$/.test(v)));
  tv.press(OK);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.commands.at(-1).watchEndpoint.playlistId, LIST);
  const saved = JSON.parse(tv.window.localStorage.getItem('ytaf-kid-playlist'));
  assert.equal(saved.videos.length, 3);
  tv.close();

  const again = await openTv({
    config: { kidPuzzleEvery: 0, kidSource: 'playlist' },
    saved: { 'ytaf-kid-playlist': saved }
  });
  again.press(DOWN);
  assert.equal(again.mode(), 'row');
  assert.equal(again.picks().length, 3);
  again.close();
});

test('half-watched videos start over from any screen, and the menu can stop that', async () => {
  const tv = await openTv();
  tv.resumeAt = 120;
  await tv.load(id(50), false);
  assert.equal(tv.state.time, 0);
  tv.close();
  const off = await openTv({ config: { kidFromStart: false } });
  off.resumeAt = 120;
  await off.load(id(50), false);
  assert.equal(off.state.time, 120);
  off.close();
});

test('with picks off, red opens the kids menu, wherever its code is', async () => {
  for (const where of ['charCode', 'keyCode']) {
    // eslint-disable-next-line no-await-in-loop -- one page at a time
    const tv = await openTv({ where, config: { kidDown: 'off' } });
    tv.press(RED);
    assert.ok(tv.menuOpen(), where);
    assert.deepEqual(tv.reached, [], 'YouTube never sees it');
    // eslint-disable-next-line no-await-in-loop -- lets the clock move on
    await sleep(10);
    tv.press(RED);
    assert.ok(!tv.menuOpen(), 'and closes it');
    tv.close();
  }
  const twice = await openTv({ speed: 1, config: { kidDown: 'off' } });
  twice.press(RED);
  twice.press(RED);
  assert.ok(twice.menuOpen(), 'one press reported twice opens it once');
  twice.close();
});

test('Right opens the kids menu while the picks are up', async () => {
  for (const config of [{}, { kidDown: 'all' }]) {
    // eslint-disable-next-line no-await-in-loop -- one page at a time
    const tv = await openTv({ config });
    tv.press(RIGHT);
    assert.ok(!tv.menuOpen(), 'Right by itself stays with YouTube');
    tv.reached.length = 0;
    parent(tv);
    assert.ok(tv.menuOpen());
    assert.equal(tv.mode(), 'off');
    assert.equal(tv.state.paused, false);
    tv.press(BACK);
    assert.ok(!tv.menuOpen());
    assert.equal(tv.mode(), 'off');
    assert.deepEqual(tv.reached, []);
    tv.close();
  }
  // From the home screen, and after other presses in the row.
  const home = await openTv({ start: 0 });
  home.press(RED);
  home.press(DOWN);
  home.press(LEFT);
  home.press(UP);
  assert.ok(!home.menuOpen());
  home.press(RIGHT);
  assert.ok(home.menuOpen());
  home.close();
});

test('more presses of Right change nothing, and the menu goes away alone', async () => {
  const tv = await openTv();
  tv.state.time = 80;
  tv.press(DOWN);
  for (let i = 0; i < 6; i++) tv.press(RIGHT);
  for (let i = 0; i < 9; i++) tv.key(RIGHT, 'keydown', { repeat: true });
  await sleep(MENU_REST);
  tv.press(RIGHT);
  tv.press(LEFT);
  assert.ok(tv.menuOpen(), 'the first rows wait for OK');
  assert.equal(tv.state.time, 80);
  assert.equal(tv.commands.length, 0);
  await tv.until(() => !tv.menuOpen());
  assert.equal(tv.state.paused, false);
  tv.close();
});

test('after a video ended, closing the menu brings the picks back', async () => {
  const tv = await openTv();
  tv.state.time = 199.7;
  tv.fire('timeupdate');
  assert.equal(tv.mode(), 'row');
  tv.press(RIGHT);
  assert.ok(tv.menuOpen());
  tv.press(BACK);
  assert.ok(!tv.menuOpen());
  assert.equal(tv.mode(), 'row');
  tv.close();
});

test('with no videos to show, Right still leads to the menu', async () => {
  const tv = await openTv({ start: 0, home: false });
  tv.press(RED);
  await tv.until(() => tv.document.querySelector('.ytaf-kid-note'));
  assert.equal(tv.mode(), 'off');
  tv.press(RIGHT);
  assert.ok(tv.menuOpen());
  tv.close();
});

test('with a red that nobody knows, the menu still opens and learns it', async () => {
  const STRANGE = { red: 1009, green: 1010, yellow: 1011, blue: 1012 };
  const tv = await openTv({ config: { kidPuzzleEvery: 1 } });
  tv.press(STRANGE.red);
  assert.equal(tv.mode(), 'off', 'YouTube gets a press that nobody knows');
  await openMenu(tv);
  goTo(tv, 'Set up the color buttons');
  tv.press(OK);
  const text = () => tv.document.querySelector('.ytaf-kid-lesson').textContent;
  assert.match(text(), /red button/);
  tv.press(STRANGE.red);
  assert.match(text(), /green button/);
  tv.press(STRANGE.red);
  assert.match(text(), /green button/, 'the same button twice is refused');
  tv.press(DOWN);
  assert.match(text(), /green button/, 'an arrow can not be a color');
  tv.press(STRANGE.green);
  tv.press(STRANGE.yellow);
  tv.press(STRANGE.blue);
  assert.equal(
    tv.document.querySelector('.ytaf-kid-lesson').style.display,
    'none'
  );
  const saved = tv.window.localStorage.getItem('ytaf-kid-buttons');
  assert.equal(JSON.parse(saved)[STRANGE.red], 'red');

  await sleep(10);
  tv.press(STRANGE.red);
  assert.ok(!tv.menuOpen(), 'red now closes the menu');
  tv.press(STRANGE.green);
  assert.equal(tv.mode(), 'row', 'and green brings up the picks');
  tv.press(OK);
  await tv.until(() => tv.mode() === 'puzzle');
  await sleep(REST);
  tv.press(STRANGE[answerOf(tv)]);
  await tv.until(() => tv.mode() === 'off');
  tv.close();

  const again = await openTv({
    saved: { 'ytaf-kid-buttons': JSON.parse(saved) }
  });
  again.press(STRANGE.red);
  assert.equal(again.mode(), 'row', 'and it is remembered');
  again.close();
});

test('the other set of codes answers puzzles', async () => {
  const other = { green: 172, yellow: 170, blue: 191 };
  const tv = await openTv({ config: { kidPuzzleEvery: 1 } });
  for (let round = 0; round < 6; round++) {
    tv.press(DOWN);
    tv.press(OK);
    // eslint-disable-next-line no-await-in-loop -- one puzzle after another
    await tv.until(() => tv.mode() === 'puzzle');
    // eslint-disable-next-line no-await-in-loop -- one puzzle after another
    await sleep(REST);
    tv.press(other[answerOf(tv)] ?? RED);
    // eslint-disable-next-line no-await-in-loop -- one puzzle after another
    await tv.until(() => tv.mode() === 'off');
  }
  const saved = JSON.parse(tv.window.localStorage.getItem('ytaf-kid-progress'));
  assert.equal(saved.solved, 6, 'every puzzle was answered');
  tv.close();
});

test('the kids menu leads to the settings and back, and changes every row', async () => {
  const tv = await openTv();
  await openMenu(tv);
  const settings = tv.document.querySelector('.ytaf-ui-container');
  goTo(tv, 'Ads, SponsorBlock and other settings');
  tv.press(OK);
  assert.ok(!tv.menuOpen());
  assert.equal(settings.style.display, 'block');
  await sleep(10);
  tv.press(RED);
  assert.equal(settings.style.display, 'none', 'red closes the settings');
  await sleep(10);
  parent(tv);
  assert.ok(tv.menuOpen());
  tv.press(BACK);
  tv.reached.length = 0;
  tv.window.ytaf_showOptionsPanel(true);
  tv.document.querySelector('.ytaf-ui-kids').click();
  const menu = tv.document.querySelector('.ytaf-kid-menu');
  assert.equal(menu.style.display, 'block');
  assert.equal(
    tv.document.querySelector('.ytaf-ui-container').style.display,
    'none'
  );
  const all = [...menu.querySelectorAll('.ytaf-kid-row')];
  assert.equal(
    all.filter((row) => row.style.display !== 'none').length,
    13,
    'one page of them'
  );
  const rows = all;
  const value = (i) => rows[i].querySelector('.ytaf-kid-value').textContent;
  for (let i = 0; i < 5; i++) tv.press(DOWN);
  // Every setting but the first, which decides what Down does.
  for (let i = 5; i < 14; i++) {
    const old = value(i);
    tv.press(RIGHT);
    assert.notEqual(value(i), old);
    tv.press(LEFT);
    assert.equal(value(i), old);
    tv.press(OK);
    assert.notEqual(value(i), old);
    tv.press(DOWN);
  }
  const saved = JSON.parse(
    tv.window.localStorage.getItem('ytaf-configuration')
  );
  assert.equal(saved.kidCoverTime, 15);
  assert.equal(saved.kidRowTime, 30);
  assert.equal(saved.kidPuzzleLevel, 1);

  tv.press(OK);
  assert.equal(menu.style.display, 'none');
  assert.equal(tv.mode(), 'puzzle', 'Try a puzzle now');
  await sleep(REST);
  tv.press(CODE[answerOf(tv)]);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.paused, false);
  assert.deepEqual(tv.reached, []);
  assert.deepEqual(tv.problems, []);

  await sleep(120);
  tv.document.querySelector('.ytaf-ui-kids').click();
  assert.match(menu.lastChild.textContent, /1 solved, 1 on the first press/);
  tv.press(UP);
  tv.press(OK);
  assert.match(menu.lastChild.textContent, /1 solved/, 'asks once more');
  tv.press(OK);
  assert.match(menu.lastChild.textContent, /0 solved/);
  tv.press(BACK);
  assert.equal(menu.style.display, 'none');
  tv.close();
});

const picks = (tv) => [...tv.document.querySelectorAll('.ytaf-kid-card')];
const pickId = (card) =>
  card
    .querySelector('.ytaf-kid-scene')
    .style.backgroundImage.match(/vi\/([\w-]{11})/)[1];
const rowTv = (options = {}) =>
  openTv({
    ...options,
    config: { kidPuzzleEvery: 0, ...options.config }
  });

test('four picks, in the colors and order of the remote, over the video', async () => {
  const tv = await rowTv();
  tv.press(DOWN);
  assert.equal(tv.mode(), 'row');
  assert.equal(tv.state.paused, false, 'the video keeps playing');
  assert.deepEqual(
    picks(tv).map((card) => card.getAttribute('data-pick')),
    ['red', 'green', 'yellow', 'blue']
  );
  const first = picks(tv).map(pickId);
  assert.equal(new Set(first).size, 4);
  tv.press(DOWN);
  const second = picks(tv).map(pickId);
  assert.notDeepEqual(second, first);
  tv.press(UP);
  assert.deepEqual(picks(tv).map(pickId), first);
  assert.deepEqual(tv.reached, []);
  assert.equal(tv.commands.length, 0);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.id, id(7));
  assert.equal(tv.state.paused, false);
  assert.deepEqual(tv.problems, []);
  tv.close();
});

test('each color starts its own pick', async () => {
  for (const [place, color] of ['red', 'green', 'yellow', 'blue'].entries()) {
    // eslint-disable-next-line no-await-in-loop -- one page at a time
    const tv = await rowTv();
    tv.press(DOWN);
    const wanted = pickId(picks(tv)[place]);
    tv.resumeAt = 55;
    tv.press(CODE[color]);
    tv.press(CODE[color]);
    // eslint-disable-next-line no-await-in-loop -- one page at a time
    await tv.until(() => tv.mode() === 'off');
    assert.equal(tv.state.id, wanted, color);
    assert.equal(tv.state.time, 0);
    tv.press(CODE[color]);
    assert.ok(!tv.menuOpen(), 'extra presses do nothing');
    assert.equal(tv.commands.length, 1);
    tv.close();
  }
});

test('a double press picks, and leaves the puzzle after it alone', async () => {
  const tv = await rowTv({ config: { kidPuzzleEvery: 1 }, speed: 5 });
  tv.press(DOWN);
  tv.press(RED);
  await tv.until(() => tv.mode() === 'puzzle');
  for (const code of Object.values(CODE)) tv.press(code);
  assert.equal(tv.mode(), 'puzzle');
  assert.equal(tv.document.querySelector('.ytaf-kid-miss'), null);
  tv.close();
});

test('Left with OK, or a click, picks from the row as well', async () => {
  const tv = await rowTv();
  tv.press(DOWN);
  tv.press(LEFT);
  tv.press(LEFT);
  const at = tv.document.querySelector('.ytaf-kid-at');
  assert.equal(at.getAttribute('data-pick'), 'yellow');
  const wanted = pickId(at);
  tv.press(OK);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.id, wanted);
  tv.press(DOWN);
  const last = picks(tv)[3];
  const clicked = pickId(last);
  last.dispatchEvent(new tv.window.MouseEvent('click', { bubbles: true }));
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.id, clicked);
  tv.close();
});

test("YouTube's thumbnails come first, then clips or scenes", async () => {
  const tv = await rowTv({ speed: 20, config: { kidCoverTime: 10 } });
  tv.press(DOWN);
  const on = () =>
    picks(tv).map(
      (card) => card.querySelector('.ytaf-kid-scene-on').style.backgroundImage
    );
  const covers = on();
  assert.ok(covers.every((c) => /\/vi\/[\w-]{11}\/hq720\.jpg\?sqp/.test(c)));
  assert.ok(
    covers.every((c) => /hqdefault\.jpg/.test(c)),
    'with a spare'
  );
  await sleep(400);
  assert.equal(tv.mode(), 'row');
  assert.deepEqual(on(), covers, 'eight seconds in, nothing has moved');
  await tv.until(() => on().every((c, i) => c !== covers[i]));
  const seen = on();
  tv.picks().forEach((video, i) => {
    const even = Number(video.slice(-1)) % 2 === 0;
    assert.match(seen[i], even ? /an_webp/ : /\/[hm]q[123]\.jpg/);
  });
  assert.ok(seen.some((c) => /an_webp/.test(c)));
  tv.press(RIGHT);
  assert.ok(tv.menuOpen());
  assert.match(
    tv.document.querySelector('.ytaf-kid-menu-foot').textContent,
    /[1-4] of 4 moving clips, (\d+) of \1 scenes/
  );
  tv.close();
});

test('previews can start at once, and a skipped row loads none', async () => {
  const tv = await rowTv({ speed: 5, config: { kidCoverTime: 0 } });
  tv.press(DOWN);
  tv.press(DOWN);
  assert.equal(tv.document.querySelectorAll('.ytaf-kid-scene').length, 4);
  await tv.until(
    () => tv.document.querySelectorAll('.ytaf-kid-scene').length > 6
  );
  assert.ok(
    !/\/hq1\.jpg/.test(tv.document.querySelector('.ytaf-kid-band').innerHTML),
    'a missing scene comes in its next size'
  );
  tv.close();
});

test('whatever is pressed, no full-screen picture ever shows', async () => {
  const keys = [DOWN, DOWN, DOWN, UP, LEFT, RIGHT, OK, BACK, RED, YELLOW, BLUE];
  const old = {
    kidStyle: 'one',
    kidThumbTime: 15,
    kidPreviewTime: 15,
    kidPuzzleEvery: 3
  };
  const seen = new Set();
  for (const start of [7, 0]) {
    // eslint-disable-next-line no-await-in-loop -- one page at a time
    const tv = await openTv({ start, config: old });
    let dice = 1;
    for (let i = 0; i < 400; i++) {
      dice = (dice * 48271) % 2147483647;
      tv.press(keys[dice % keys.length]);
      seen.add(tv.mode());
      if (tv.mode() === 'loading') {
        const chosen = tv.document.querySelectorAll('.ytaf-kid-at');
        assert.equal(chosen.length, 1, 'the chosen pick stays');
      }
      if (i % 40 === 39) {
        tv.state.time = 199.7;
        tv.fire('timeupdate');
      }
      // eslint-disable-next-line no-await-in-loop -- time for things to happen
      if (dice % 3 === 0) await sleep(dice % 17);
    }
    assert.deepEqual(tv.problems, []);
    tv.close();
  }
  assert.deepEqual(
    [...seen].filter((mode) => !/^(?:off|row|loading|puzzle|wait)$/.test(mode)),
    []
  );
  assert.ok(seen.has('loading') && seen.has('row'));
});

test('the end of a video brings the row, and one starts by itself', async () => {
  const tv = await rowTv();
  tv.state.time = 199.7;
  tv.fire('timeupdate');
  assert.equal(tv.mode(), 'row');
  assert.ok(tv.state.paused);
  const first = pickId(picks(tv)[0]);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.id, first);

  tv.press(DOWN);
  tv.state.time = 199.7;
  tv.fire('timeupdate');
  assert.ok(tv.state.paused, 'it can also end under the row');
  assert.equal(tv.mode(), 'row');
  tv.close();
});

test('any color brings up the row, and that press picks nothing', async () => {
  for (const start of [7, 0]) {
    for (const code of Object.values(CODE)) {
      // eslint-disable-next-line no-await-in-loop -- one page at a time
      const tv = await rowTv({ start });
      tv.press(code);
      assert.equal(tv.mode(), 'row');
      tv.press(code);
      assert.equal(tv.commands.length, 0, 'a double press');
      assert.deepEqual(tv.reached, []);
      if (!start) {
        // eslint-disable-next-line no-await-in-loop -- one page at a time
        await tv.until(() => tv.mode() === 'off');
        assert.equal(tv.commands.length, 0, 'at home it just goes away');
      }
      tv.close();
    }
  }
});

test('a held color opens the row and waits until it is let go', async () => {
  const tv = await rowTv({ speed: 10 });
  tv.key(RED);
  for (let i = 0; i < 12; i++) {
    // Some remotes report a held button as many presses.
    if (i % 2) tv.press(RED);
    else tv.key(RED, 'keydown', { repeat: true });
    // eslint-disable-next-line no-await-in-loop -- holds the button
    await sleep(20);
  }
  assert.equal(tv.mode(), 'row');
  assert.equal(tv.commands.length, 0);
  await sleep(70);
  const wanted = pickId(picks(tv)[0]);
  tv.press(RED);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.id, wanted);
  tv.close();
});

test('the menu offers the old jobs of the colors', async () => {
  const tv = await rowTv();
  tv.state.time = 80;
  await openMenu(tv);
  goTo(tv, 'Start this video over');
  tv.press(OK);
  assert.ok(!tv.menuOpen());
  assert.equal(tv.state.time, 0, 'starts this video over');
  await openMenu(tv);
  goTo(tv, 'Play something from the home screen');
  tv.press(OK);
  await tv.until(() => tv.commands.length === 1);
  assert.ok(tv.commands[0].watchEndpoint.videoId);
  await openMenu(tv);
  goTo(tv, 'Play our kids playlist');
  tv.press(OK);
  await tv.until(() => tv.commands.length === 2);
  assert.equal(tv.commands[1].watchEndpoint.playlistId, LIST);
  tv.close();
});

/** Lets the video that is on run, in steps like a real one. */
function play(tv, from = 0, to = 1) {
  const { duration } = tv.state;
  for (let t = from * duration; t < to * duration; t += 1) {
    tv.state.time = t;
    tv.fire('timeupdate');
  }
}
const kept = (tv) =>
  JSON.parse(tv.window.localStorage.getItem('ytaf-kid-likes') ?? 'null');
const shelf = (tv) => tv.document.querySelector('.ytaf-kid-shelf');
const onShelf = (tv) =>
  [...shelf(tv).querySelectorAll('.ytaf-kid-cell')].map((c) =>
    c.getAttribute('data-video')
  );
/** A list as the TV would have stored it. */
const liked = (...ns) => ({
  'ytaf-kid-likes': {
    since: 1,
    videos: ns.map((n, i) => ({
      id: id(n),
      title: `Liked ${n}`,
      points: 20 - i,
      last: 5,
      joined: 5,
      finished: 2,
      picked: 1,
      near: [{ id: id(900 + n), title: 'Beside it' }]
    }))
  }
});

test('a pick that runs to its end comes back as a favorite with a heart', async () => {
  const tv = await rowTv();
  tv.press(DOWN);
  assert.equal(tv.document.querySelector('.ytaf-kid-heart'), null);
  const wanted = pickId(picks(tv)[2]);
  tv.press(CODE.yellow);
  await tv.until(() => tv.mode() === 'off');
  play(tv, 0, 0.95);
  const [video] = kept(tv).videos.filter((v) => v.joined);
  assert.equal(video.id, wanted);
  assert.equal(video.points, 5);
  assert.ok(video.title);
  assert.ok(video.near.length >= 2, 'with what YouTube shows beside it');
  tv.press(DOWN);
  assert.ok(!tv.picks().includes(wanted), 'the one that is on is not offered');
  tv.press(BACK);

  await tv.load(id(50), false);
  tv.press(DOWN);
  const [first, second] = picks(tv);
  assert.equal(pickId(first), wanted);
  assert.ok(first.querySelector('.ytaf-kid-heart'));
  assert.equal(first.getAttribute('data-pick'), 'red');
  assert.equal(second.querySelector('.ytaf-kid-heart'), null);
  assert.deepEqual(tv.problems, []);
  tv.close();
});

test('two favorites, one like them and one new, each in its color', async () => {
  const tv = await rowTv({ saved: liked(60, 61, 62) });
  tv.press(DOWN);
  const row = tv.picks().map((v) => Number(v.slice(5)));
  assert.ok(row.slice(0, 2).every((n) => [60, 61, 62].includes(n)));
  assert.ok([960, 961, 962].includes(row[2]));
  assert.ok(row[3] < 30);
  assert.equal(tv.document.querySelectorAll('.ytaf-kid-heart').length, 2);
  tv.close();

  const off = await rowTv({
    saved: liked(60, 61, 62),
    config: { kidFavorites: false }
  });
  off.press(DOWN);
  assert.ok(off.picks().every((v) => Number(v.slice(5)) < 30));
  off.close();
});

test('the Favorites screen: look, take one off, take that back, play', async () => {
  const ten = Array.from({ length: 10 }, (_, i) => 60 + i);
  const tv = await rowTv({ saved: liked(...ten) });
  await openMenu(tv);
  goTo(tv, 'Favorites');
  assert.match(
    tv.document.querySelector('.ytaf-kid-row-on').textContent,
    /10 videos/
  );
  tv.press(OK);
  assert.ok(!tv.menuOpen());
  assert.equal(shelf(tv).style.display, 'block');
  assert.deepEqual(onShelf(tv), ten.slice(0, 8).map(id));
  assert.match(shelf(tv).textContent, /Liked 60Finished twice, picked once/);

  tv.press(RIGHT);
  tv.press(RED);
  assert.ok(!onShelf(tv).includes(id(61)));
  assert.equal(kept(tv).videos.find((v) => v.id === id(61)).out, true);
  tv.press(CODE.green);
  assert.deepEqual(onShelf(tv), ten.slice(0, 8).map(id));
  assert.ok(!kept(tv).videos.find((v) => v.id === id(61)).out);
  tv.press(CODE.green);
  // Two at once, and both come back, the last one first.
  tv.press(RED);
  tv.press(RED);
  assert.deepEqual(onShelf(tv).slice(0, 2), [id(60), id(63)]);
  tv.press(CODE.green);
  tv.press(CODE.green);
  assert.deepEqual(onShelf(tv), ten.slice(0, 8).map(id));
  tv.press(RED);
  for (let i = 0; i < 3; i++) tv.press(DOWN);
  assert.deepEqual(onShelf(tv), [68, 69].slice(1).map(id), 'the second page');
  tv.press(UP);
  tv.press(BACK);
  assert.ok(tv.menuOpen(), 'Back leads to the menu');
  tv.press(BACK);
  assert.deepEqual(tv.reached, []);
  assert.equal(tv.commands.length, 0);

  for (let i = 0; i < 6; i++) {
    tv.press(DOWN);
    assert.ok(!tv.picks().includes(id(61)), 'a removed one never comes up');
  }
  tv.press(BACK);
  await openMenu(tv);
  goTo(tv, 'Favorites');
  tv.press(OK);
  tv.press(OK);
  await tv.until(() => tv.state.id === id(60) && !tv.state.paused);
  assert.equal(shelf(tv).style.display, 'none');
  play(tv, 0, 0.02);
  assert.equal(kept(tv).videos.find((v) => v.id === id(60)).points, 22);
  assert.deepEqual(tv.problems, []);
  tv.close();
});

test('an empty Favorites screen says how videos get there', async () => {
  const tv = await rowTv();
  await openMenu(tv);
  goTo(tv, 'Favorites');
  tv.press(OK);
  assert.match(shelf(tv).textContent, /No favorites yet.*5 points/);
  for (const key of [RED, CODE.green, OK, LEFT, UP, DOWN]) tv.press(key);
  assert.equal(shelf(tv).style.display, 'block');
  await tv.until(() => shelf(tv).style.display === 'none');
  tv.close();
});

test('videos that follow each other with nobody there earn nothing', async () => {
  const tv = await rowTv();
  tv.press(DOWN);
  tv.press(RED);
  await tv.until(() => tv.mode() === 'off');
  for (let i = 0; i < 4; i++) {
    play(tv);
    tv.state.time = 199.7;
    tv.fire('timeupdate');
    assert.equal(tv.mode(), 'row');
    // eslint-disable-next-line no-await-in-loop -- one video after another
    await tv.until(() => tv.mode() === 'off');
  }
  const finished = kept(tv).videos.filter((v) => v.finished);
  assert.equal(
    finished.reduce((n, v) => n + v.finished, 0),
    2
  );
  tv.close();
});

test('nothing that was learned goes to the console', async () => {
  const tv = await rowTv({ saved: liked(60, 61) });
  const said = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    tv.window.console[level] = (...what) => said.push(what.join(' '));
  }
  tv.press(DOWN);
  tv.press(RED);
  await tv.until(() => tv.mode() === 'off');
  play(tv);
  await openMenu(tv);
  goTo(tv, 'Favorites');
  tv.press(OK);
  tv.press(RED);
  tv.press(BACK);
  // SponsorBlock, which was here before, does log the id of a video.
  const ours = said.filter(
    (line) => !/^(?:hashchange|video\d+ (?:Got it|No segments))/.test(line)
  );
  assert.ok(said.length);
  assert.ok(!/video0|Liked|Title/.test(ours.join('\n')), ours.join('\n'));
  tv.close();
});
