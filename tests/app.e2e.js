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

const tile = (n) => ({
  tileRenderer: {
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
  where = 'charCode'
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
  const realNow = window.Date.now.bind(window.Date);
  const born = realNow();
  window.Date.now = () => born + (realNow() - born) * speed;

  window.localStorage.setItem('ytaf-configuration', JSON.stringify(config));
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
    parse: (value) => window.JSON.parse(JSON.stringify(value)),
    async load(videoId, list) {
      state.id = videoId;
      window.location.hash = `/watch?v=${videoId}${list ? `&list=${LIST}` : ''}`;
      await sleep(2);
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
    title: () => document.querySelector('.ytaf-kid-title').textContent,
    art: () =>
      document
        .querySelector('.ytaf-kid-art')
        .style.backgroundImage.match(/vi\/([\w-]{11})/)[1],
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

  tv.parse(homeResponse);
  if (start) await tv.load(id(start), false);
  tv.commands.length = 0;
  return tv;
}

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

const answerOf = (tv) => {
  const cells = [
    ...tv.document.querySelectorAll('.ytaf-kid-frame [data-color]')
  ];
  return cells[0].getAttribute('data-color');
};

test('Down: new picture each press, preview, then the video from 0:00', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 } });
  tv.press(DOWN);
  assert.equal(tv.mode(), 'thumb');
  assert.equal(tv.title(), 'Title 21');
  assert.equal(tv.art(), id(21));
  assert.ok(tv.state.paused);
  tv.press(DOWN);
  assert.equal(tv.title(), 'Title 22');
  tv.press(UP);
  assert.equal(tv.title(), 'Title 21');
  assert.deepEqual(tv.reached, [], 'YouTube never sees these presses');
  tv.resumeAt = 90;
  await tv.until(() => tv.mode() === 'preview');
  assert.equal(
    JSON.stringify(tv.commands),
    JSON.stringify([{ watchEndpoint: { videoId: id(21) } }])
  );
  assert.equal(tv.state.time, 40);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.time, 0);
  assert.equal(tv.state.paused, false);
  assert.equal(tv.state.id, id(21));
  assert.deepEqual(tv.problems, []);
  tv.close();
});

test('holding Down moves on slowly', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 }, speed: 1 });
  tv.key(DOWN);
  for (let i = 0; i < 20; i++) tv.key(DOWN, 'keydown', { repeat: true });
  assert.equal(tv.title(), 'Title 21');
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
  assert.equal(all.mode(), 'thumb');
  await all.until(() => all.mode() === 'preview');
  all.press(BACK);
  assert.equal(all.mode(), 'off');
  assert.deepEqual(all.reached, [BACK], 'Back leaves the video as usual');
  all.close();

  const off = await openTv({ config: { kidDown: 'off' } });
  off.press(DOWN);
  assert.equal(off.mode(), 'off');
  assert.deepEqual(off.reached, [DOWN]);
  off.close();
});

test('Back during a preview returns to the old video where it was', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 } });
  tv.state.time = 77;
  tv.press(DOWN);
  await tv.until(() => tv.mode() === 'preview');
  tv.press(BACK);
  assert.equal(tv.mode(), 'off');
  await tv.until(() => tv.state.id === id(7) && !tv.state.paused);
  assert.equal(tv.state.time, 77);
  assert.deepEqual(tv.reached, []);
  tv.close();
});

test('the color puzzle takes the color keys, then gives them back', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 1 } });
  tv.press(DOWN);
  tv.press(OK);
  await tv.until(() => tv.mode() === 'puzzle');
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
  assert.equal(
    tv.document.querySelector('.ytaf-ui-container').style.display,
    'none',
    'extra presses right after a puzzle do nothing'
  );
  assert.equal(tv.commands.length, before);
  assert.ok(!tv.menuOpen());
  await sleep(120);
  tv.press(RED);
  assert.ok(tv.menuOpen());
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
  const next = answerOf(tv);
  tv.document
    .querySelector(`[data-choice="${next}"]`)
    .dispatchEvent(new tv.window.MouseEvent('click', { bubbles: true }));
  await tv.until(() => tv.mode() === 'off');
  tv.close();
});

test('yellow and blue still work, with a puzzle first when one is due', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 2 } });
  tv.press(BLUE);
  await tv.until(() => tv.commands.length === 1);
  assert.equal(tv.commands[0].watchEndpoint.playlistId, LIST);
  await sleep(20);
  tv.press(YELLOW);
  assert.equal(tv.mode(), 'puzzle');
  tv.press(CODE[answerOf(tv)]);
  await tv.until(() => tv.commands.length === 2);
  assert.ok(tv.commands[1].watchEndpoint.videoId);
  assert.equal(tv.mode(), 'off');
  tv.close();
});

test('the end of a video brings the next pick', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 } });
  tv.state.time = 199.7;
  tv.fire('timeupdate');
  assert.equal(tv.mode(), 'thumb');
  assert.ok(tv.state.paused);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.id, id(21));
  tv.close();

  const auto = await openTv({ config: { kidAtEnd: false } });
  auto.state.time = 199.7;
  auto.fire('timeupdate');
  assert.equal(auto.mode(), 'off');
  auto.close();
});

test('the blue playlist carries on at the end of its videos', async () => {
  const tv = await openTv({ config: { kidPuzzleEvery: 0 } });
  tv.press(BLUE);
  await tv.until(() => tv.state.id === id(31) && !tv.state.paused);
  tv.state.time = 199.7;
  tv.fire('timeupdate');
  assert.equal(tv.title(), 'Song 32');
  tv.press(BACK);
  tv.press(DOWN);
  assert.match(tv.title(), /^Title/, 'Down follows the menu again');
  tv.close();
});

test('the kids playlist as the source: read once, then remembered', async () => {
  const tv = await openTv({
    config: { kidPuzzleEvery: 0, kidSource: 'playlist' }
  });
  tv.press(DOWN);
  assert.equal(tv.mode(), 'wait');
  await tv.until(() => tv.mode() === 'thumb');
  assert.match(tv.title(), /^Song/);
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
  assert.equal(again.mode(), 'thumb');
  assert.equal(again.title(), 'Song 31');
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

test('red opens the kids menu, wherever the TV puts its code', async () => {
  for (const where of ['charCode', 'keyCode']) {
    // eslint-disable-next-line no-await-in-loop -- one page at a time
    const tv = await openTv({ where });
    tv.press(RED);
    assert.ok(tv.menuOpen(), where);
    assert.deepEqual(tv.reached, [], 'YouTube never sees it');
    // eslint-disable-next-line no-await-in-loop -- lets the clock move on
    await sleep(10);
    tv.press(RED);
    assert.ok(!tv.menuOpen(), 'and closes it');
    tv.close();
  }
});

test('red opens it from a picture too, and at home', async () => {
  const tv = await openTv();
  tv.press(DOWN);
  tv.press(RED);
  assert.equal(tv.mode(), 'off');
  assert.ok(tv.menuOpen());
  tv.close();
  const home = await openTv({ start: 0 });
  home.press(RED);
  assert.ok(home.menuOpen());
  home.close();
});

test('one press that the TV reports twice does not open and close it', async () => {
  const tv = await openTv({ speed: 1 });
  tv.press(RED);
  tv.press(RED);
  assert.ok(tv.menuOpen());
  tv.close();
});

test('with a red that nobody knows, the menu still opens and learns it', async () => {
  const STRANGE = { red: 1009, green: 1010, yellow: 1011, blue: 1012 };
  const tv = await openTv({ config: { kidPuzzleEvery: 1 } });
  tv.press(STRANGE.red);
  assert.ok(!tv.menuOpen(), 'this is what happened on the real TV');
  assert.deepEqual(tv.reached, [STRANGE.red]);

  tv.press(DOWN);
  tv.press(LEFT);
  tv.press(LEFT);
  assert.ok(!tv.menuOpen());
  tv.press(LEFT);
  assert.ok(tv.menuOpen(), 'Down, then Left three times');
  assert.equal(tv.mode(), 'off');
  assert.equal(tv.state.id, id(7), 'the video from before stays');

  for (let i = 0; i < 9; i++) tv.press(DOWN);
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
  tv.press(DOWN);
  tv.press(OK);
  await tv.until(() => tv.mode() === 'puzzle');
  tv.press(STRANGE[answerOf(tv)]);
  await tv.until(() => tv.mode() === 'off');
  tv.close();

  const again = await openTv({
    saved: { 'ytaf-kid-buttons': JSON.parse(saved) }
  });
  again.press(STRANGE.red);
  assert.ok(again.menuOpen(), 'and it is remembered');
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
    tv.press(other[answerOf(tv)] ?? RED);
    // eslint-disable-next-line no-await-in-loop -- one puzzle after another
    await tv.until(() => tv.mode() === 'off');
  }
  const saved = JSON.parse(tv.window.localStorage.getItem('ytaf-kid-progress'));
  assert.equal(saved.solved, 6, 'every puzzle was answered');
  tv.close();
});

test('with Down off, Up and Down in turn open the menu', async () => {
  const tv = await openTv({ config: { kidDown: 'off' } });
  for (const key of [UP, DOWN, UP, DOWN, UP]) tv.press(key);
  assert.ok(!tv.menuOpen());
  tv.press(DOWN);
  assert.ok(tv.menuOpen());
  tv.close();
});

test('the kids menu leads to the settings and back, and changes every row', async () => {
  const tv = await openTv();
  tv.press(RED);
  const settings = tv.document.querySelector('.ytaf-ui-container');
  for (let i = 0; i < 10; i++) tv.press(DOWN);
  tv.press(OK);
  assert.ok(!tv.menuOpen());
  assert.equal(settings.style.display, 'block');
  await sleep(10);
  tv.press(RED);
  assert.equal(settings.style.display, 'none', 'red closes the settings');
  await sleep(10);
  tv.press(RED);
  assert.ok(tv.menuOpen());
  tv.press(BACK);
  tv.window.ytaf_showOptionsPanel(true);
  tv.document.querySelector('.ytaf-ui-kids').click();
  const menu = tv.document.querySelector('.ytaf-kid-menu');
  assert.equal(menu.style.display, 'block');
  assert.equal(
    tv.document.querySelector('.ytaf-ui-container').style.display,
    'none'
  );
  const rows = [...menu.querySelectorAll('.ytaf-kid-row')];
  assert.equal(rows.length, 12);
  const value = (i) => rows[i].querySelector('.ytaf-kid-value').textContent;
  for (let i = 0; i < 8; i++) {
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
  assert.equal(saved.kidPreviewTime, 15);
  assert.equal(saved.kidThumbTime, 8);
  assert.equal(saved.kidPuzzleLevel, 1);

  tv.press(OK);
  assert.equal(menu.style.display, 'none');
  assert.equal(tv.mode(), 'puzzle', 'Try a puzzle now');
  tv.press(CODE[answerOf(tv)]);
  await tv.until(() => tv.mode() === 'off');
  assert.equal(tv.state.paused, false);
  assert.deepEqual(tv.reached, []);
  assert.deepEqual(tv.problems, []);

  await sleep(120);
  tv.press(RED);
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
