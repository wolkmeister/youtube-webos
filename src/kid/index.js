/**
 * Ties the kids features to the YouTube app: the four picks, the color
 * puzzles, and the kids menu.
 */
import { configRead } from '../config.js';
import { ResolveCommandRegistry } from '../app_api';
import { getPlayer } from '../player_api/helpers';
import { Flow } from './flow.js';
import { COLOR_NAMES, codeOf, colorOf, loadButtons } from './keys.js';
import { Likes, mixPicks } from './likes.js';
import { KidMenu } from './menu.js';
import { PickStore } from './picks.js';
import { addResult, emptyProgress, readProgress } from './progress.js';
import { COLORS, makePuzzle } from './puzzles.js';
import { Shelf } from './shelf.js';
import { KidView } from './view.js';
import { KIDS_PLAYLIST_ID } from './playlist.js';

const PROGRESS_KEY = 'ytaf-kid-progress';
const PLAYLIST_KEY = 'ytaf-kid-playlist';
const LIKES_KEY = 'ytaf-kid-likes';
const PLAYLIST_WAIT = 8000;
/** After a puzzle, extra presses of a color button do nothing for a moment. */
const COLOR_REST = 3000;
/** Holding Down moves on at a pace that lets each picture show. */
const REPEAT_REST = 700;

const storage = window.localStorage;
const likes = new Likes({
  saved: storage.getItem(LIKES_KEY),
  save(text) {
    try {
      storage.setItem(LIKES_KEY, text);
    } catch {
      console.warn('[kid] no room to save the favorites');
    }
  },
  related: (id) => store.related(id)
});
const store = new PickStore(KIDS_PLAYLIST_ID, Math.random, likes);
let progress = readProgress(storage.getItem(PROGRESS_KEY));

try {
  const saved = JSON.parse(storage.getItem(PLAYLIST_KEY) ?? 'null');
  if (saved?.id === KIDS_PLAYLIST_ID && Array.isArray(saved.videos)) {
    store.setPlaylist(saved.videos);
  }
} catch {
  // It loads again the next time the playlist opens.
}

let playlistLoaded = null;

/** Called with every response that the app parses. */
export function notePicks(response) {
  try {
    if (!store.note(response)) return;
    storage.setItem(
      PLAYLIST_KEY,
      JSON.stringify({ id: KIDS_PLAYLIST_ID, videos: store.playlist })
    );
    playlistLoaded?.();
  } catch (err) {
    console.warn('[kid] could not read a video list', err);
  }
}

/** YouTube's own player object, once it exists. */
let yt = null;
const videoElement = () => document.querySelector('video');

const onWatchPage = () => /[#/]watch\b/.test(location.hash);

function idInAddress() {
  const m = location.hash.match(/[?&]v=([\w-]{11})/);
  return m ? m[1] : null;
}

const player = {
  id() {
    if (!onWatchPage()) return null;
    try {
      return yt?.getVideoData().video_id ?? idInAddress();
    } catch {
      return idInAddress();
    }
  },
  time: () => videoElement()?.currentTime ?? 0,
  duration: () => videoElement()?.duration ?? NaN,
  isPlaying() {
    const video = videoElement();
    return !!video && !video.paused && !video.ended;
  },
  pause: () => videoElement()?.pause(),
  resume() {
    // Older versions return nothing from play().
    videoElement()
      ?.play()
      ?.catch?.((err) => console.warn('[kid] could not play', err));
  },
  seek(time) {
    const video = videoElement();
    if (video) video.currentTime = time;
  }
};

async function open(endpoint) {
  try {
    const registry = await ResolveCommandRegistry.getInstance();
    registry.dispatchCommand({ watchEndpoint: endpoint });
  } catch (err) {
    console.warn('[kid] could not open a video', err);
  }
}

/** Set when a video from the BLUE key ends, to stay with that playlist. */
let stayInPlaylist = false;
let playlistTried = false;

const source = () => (stayInPlaylist ? 'playlist' : configRead('kidSource'));

function nextFew(currentId, howMany, shown) {
  const from = source();
  // A mix needs the playlist too, so read it before the first picks.
  if (from === 'mix' && !store.playlist.length && !playlistTried) return [];
  // After a video from the kids playlist, that playlist carries on by itself.
  const learn = configRead('kidFavorites') && !stayInPlaylist;
  return mixPicks(
    { likes, store, source: from, learn, currentId, shown },
    howMany
  );
}

/** The kids playlist is listed only by its own page, so open it to read it. */
function loadPlaylist(moved) {
  const from = source();
  if (from === 'feed') return Promise.resolve(false);
  playlistTried = true;
  return new Promise((resolve) => {
    const done = (found) => {
      clearTimeout(timer);
      playlistLoaded = null;
      resolve(found || from === 'mix');
    };
    const timer = setTimeout(() => done(false), PLAYLIST_WAIT);
    playlistLoaded = () => done(true);
    moved();
    open({ playlistId: KIDS_PLAYLIST_ID });
  });
}

/** How long four picks must be up before leaving them says something. */
const LOOKED_AT = 1500;
let rowAt = 0;

const view = new KidView({
  color: (name) => answer(name),
  pick: (place) => choose(place)
});

const flow = new Flow({
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  config: configRead,
  player,
  view,
  play: (pick) =>
    open(
      pick.list
        ? { videoId: pick.id, playlistId: pick.list }
        : { videoId: pick.id }
    ),
  nextFew,
  offered: () => (rowAt = Date.now()),
  chosen: (pick, byHand) => likes.starting(byHand),
  goingBack: () => likes.goingBack(),
  passedOver(picks) {
    // A row that was flipped past in a hurry wasn't looked at.
    if (Date.now() - rowAt >= LOOKED_AT) likes.passedOver(picks, Date.now());
  },
  loadMore: loadPlaylist,
  nothing() {
    view.say(
      'No videos to show yet. Open the home screen first, or press Right for ' +
        'the kids menu.',
      NOTHING_REST
    );
    menuOfferedUntil = Date.now() + NOTHING_REST;
  },
  makePuzzle() {
    puzzleAt = Date.now();
    return makePuzzle(configRead('kidPuzzleLevel') || progress.level);
  },
  record(firstTry) {
    progress = addResult(progress, firstTry, !configRead('kidPuzzleLevel'));
    storage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  }
});

const menu = new KidMenu({
  progress: () => progress,
  reset() {
    progress = emptyProgress();
    storage.setItem(PROGRESS_KEY, JSON.stringify(progress));
  },
  tryPuzzle: () => flow.tryPuzzle(),
  settings: () => window.ytaf_showOptionsPanel(true),
  rowStats: () => view.rowStats,
  shortcut(name) {
    // A video from here is a parent's choice, or chance.
    if (name !== 'restart') likes.starting(false);
    shortcuts[name]();
  },
  favorites: () => shelf.show(),
  favoritesLabel() {
    const { length } = likes.favorites;
    return length === 1 ? '1 video' : `${length} videos`;
  },
  closed: () => pickAgain && onWatchPage() && flow.open(true)
});

const shelf = new Shelf({
  list: () => likes.favorites,
  close: () => likes.close,
  remove: (id) => likes.remove(id),
  putBack: (id) => likes.putBack(id),
  play: ({ id }) =>
    flow.gate(() => {
      likes.starting(true);
      open({ videoId: id });
    }),
  closed: () => menu.show()
});

/** Set when a video had ended, since there is nothing else to go back to. */
let pickAgain = false;

export function openKidMenu() {
  pickAgain = flow.ended;
  if (flow.active) flow.cancel();
  menuRestsUntil = 0;
  menu.show();
}

/** With no picks to press Right on, the note about that offers the menu. */
const NOTHING_REST = 6000;
let menuOfferedUntil = 0;

/** A child may press Right a few times, which must not change a setting. */
const MENU_REST = 700;
let menuRestsUntil = 0;

/** Right is the way into the kids menu while the picks are up. */
function rightForMenu() {
  menuOfferedUntil = 0;
  openKidMenu();
  menuRestsUntil = Date.now() + MENU_REST;
}

let shortcuts = { restart() {}, skip() {}, playlist() {} };

/** ui.js holds what the color buttons did before, and the menu offers it. */
export function setShortcuts(actions) {
  shortcuts = actions;
}

/** Runs `start`, after a puzzle when one is due. For the other video keys. */
export const beforeVideo = (start) =>
  flow.gate(() => {
    likes.starting(false);
    start();
  });

/** ui.js started this video over, on somebody's press. */
export const noteRestart = () => likes.restarted(Date.now());

let colorsRestUntil = 0;

/** Picking and answering use the same buttons, so a double press could do both. */
const PUZZLE_REST = 700;
let puzzleAt = 0;

function answer(color) {
  if (Date.now() - puzzleAt < PUZZLE_REST) return;
  flow.answer(color);
  colorsRestUntil = Date.now() + COLOR_REST;
}

function choose(place) {
  flow.choose(place);
  colorsRestUntil = Date.now() + COLOR_REST;
}

const KEYS = {
  13: 'ok',
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  8: 'back',
  27: 'back',
  461: 'back'
};

loadButtons();

/** Only these do something again while they are held. */
const KEY_MOVES = /^(?:up|down|left|right)$/;

let lastRed = 0;

/** Red opens the kids menu, once per press even if the TV reports it twice. */
function red() {
  const now = Date.now();
  if (now - lastRed < 150) return;
  lastRed = now;
  if (menu.visible) menu.close();
  else openKidMenu();
}

const isTyping = () =>
  /^(?:INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '');

/** A press that brings up the row must not pick from it as well. */
const OPEN_REST = 1000;
/** While the button is held or mashed, picking waits for a pause this long. */
const OPEN_PAUSE = 500;
let pickingRestsUntil = 0;

/**
 * What a color button does while nothing of ours is on the screen. This is the
 * one place that decides it.
 * @returns {boolean} false to leave it to the shortcuts in ui.js
 */
function colorJob(name) {
  if (configRead('kidDown') === 'off') {
    if (name !== 'red') return false;
    red();
    return true;
  }
  stayInPlaylist = false;
  flow.open();
  pickingRestsUntil = Date.now() + OPEN_REST;
  return true;
}

/** A color button while the row is up. */
function colorInRow(name, evt) {
  const now = Date.now();
  if (now < pickingRestsUntil) {
    pickingRestsUntil = Math.max(pickingRestsUntil, now + OPEN_PAUSE);
    return;
  }
  if (!evt.repeat) choose(COLORS.indexOf(name));
}

/** @returns {boolean} true when the press was ours */
function press(name, evt) {
  if (menu.learning) {
    if (!evt.repeat) menu.learn(name, codeOf(evt));
    return true;
  }
  if (shelf.visible) {
    if (name && (!evt.repeat || KEY_MOVES.test(name))) shelf.key(name);
    return true;
  }
  if (menu.visible) {
    if (Date.now() < menuRestsUntil) {
      if (name !== 'back') menuRestsUntil = Date.now() + MENU_REST;
      else menu.key(name);
    } else if (name === 'red' && !evt.repeat) red();
    else if (name === 'up' || name === 'down' || !evt.repeat) menu.key(name);
    return true;
  }

  const isColor = COLOR_NAMES.includes(name);

  if (flow.state === 'puzzle') {
    if (isColor) answer(name);
    else if (name === 'left') view.move(-1);
    else if (name === 'right') view.move(1);
    else if (name === 'ok' && view.focusedColor) answer(view.focusedColor);
    else if (name === 'back') return flow.cancel();
    return true;
  }

  if (
    name === 'right' &&
    (flow.state === 'row' || Date.now() < menuOfferedUntil)
  ) {
    rightForMenu();
    return true;
  }

  if (flow.state === 'row' && isColor) {
    colorInRow(name, evt);
    return true;
  }

  if (isColor && flow.state === 'loading') {
    colorsRestUntil = Date.now() + COLOR_REST;
    return true;
  }
  if (isColor && Date.now() < colorsRestUntil) return true;

  if (flow.active) {
    if (name === 'down') moveOn(() => flow.down(), evt);
    else if (name === 'up') moveOn(() => flow.up(), evt);
    else if (name === 'ok') flow.ok();
    else if (name === 'back') return flow.cancel();
    // Right opens the menu, so Left goes all the way around.
    else if (name === 'left') flow.move(-1);
    return true;
  }

  if (isColor) return colorJob(name);

  const where = configRead('kidDown');
  if (name !== 'down' || isTyping()) return false;
  if (where === 'all' || (where === 'watch' && onWatchPage())) {
    stayInPlaylist = false;
    moveOn(() => flow.open(), evt);
    return true;
  }
  return false;
}

let lastMove = 0;

function moveOn(act, evt) {
  const now = Date.now();
  if (evt.repeat && now - lastMove < REPEAT_REST) return;
  lastMove = now;
  act();
}

const held = new Set();

function optionsPanelOpen() {
  const panel = document.querySelector('.ytaf-ui-container');
  return !!panel && panel.style.display !== 'none';
}

function onKey(evt) {
  const code = evt.keyCode || evt.charCode;
  const name =
    colorOf(evt, flow.state === 'puzzle' || menu.visible || shelf.visible) ??
    KEYS[evt.keyCode];
  let ours;

  if (evt.type === 'keydown') {
    likes.pressed(name, Date.now());
    if (optionsPanelOpen()) return;
    // YouTube makes an "OK" out of each click of the Magic Remote. The click
    // itself already reached our buttons.
    const fromClick = name === 'ok' && !(evt instanceof KeyboardEvent);
    ours = fromClick
      ? menu.visible || shelf.visible || flow.active
      : press(name, evt);
    if (ours) held.add(code);
    else held.delete(code);
  } else {
    ours = held.has(code);
    if (evt.type === 'keyup') held.delete(code);
  }

  if (!ours) return;
  evt.preventDefault();
  evt.stopPropagation();
  evt.stopImmediatePropagation();
}

window.addEventListener('click', () => likes.pressed('ok', Date.now()), true);

for (const type of ['keydown', 'keypress', 'keyup']) {
  window.addEventListener(type, onKey, true);
}

// Media events don't bubble, so listen on the way down. This also keeps
// working if YouTube swaps its video element.
document.addEventListener(
  'playing',
  (evt) => {
    if (evt.target !== videoElement()) return;
    if (flow.active || onWatchPage()) flow.playing();
  },
  true
);

function ended() {
  if (configRead('kidAtEnd')) flow.ranOut();
  if (flow.active || menu.visible || shelf.visible || !onWatchPage()) return;
  if (configRead('kidDown') === 'off' || !configRead('kidAtEnd')) return;
  stayInPlaylist = location.hash.includes(`list=${KIDS_PLAYLIST_ID}`);
  if (configRead('kidSource') !== 'feed') stayInPlaylist = false;
  flow.open(true);
}

/** Tells the favorites how far the video on the screen got. */
function watched(video) {
  if (!onWatchPage()) return;
  const id = player.id();
  if (!id) return;
  const known = store.find(id);
  let title = known?.title;
  try {
    title = title || yt?.getVideoData().title;
  } catch {
    // It does without one.
  }
  likes.tick(
    { id, title, cover: known?.cover },
    video.currentTime,
    video.duration,
    Date.now()
  );
}

document.addEventListener('ended', ended, true);
document.addEventListener(
  'timeupdate',
  (evt) => {
    const video = evt.target;
    if (video !== videoElement() || video.paused || video.seeking) return;
    if (flow.active && flow.state !== 'row') {
      // The first 'playing' can come before YouTube says which video it is.
      flow.playing();
      return;
    }
    watched(video);
    // Stepping in just before the end keeps YouTube's autoplay from starting.
    if (video.duration > 10 && video.duration - video.currentTime < 0.6) {
      ended();
    }
  },
  true
);

window.addEventListener('hashchange', () => {
  if (onWatchPage()) return;
  flow.left();
  likes.left(Date.now());
});

getPlayer().then((found) => {
  yt = found;
});
