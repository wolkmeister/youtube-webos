/**
 * Learns which videos a child likes from what they pick and watch. Videos join
 * the favorites by themselves, and the picks come partly from there.
 *
 * All of this stays on the TV, in the app's own storage. It has no names or
 * numbers of videos in its messages, and nothing here sends anything.
 */

/** What each sign is worth. */
export const POINTS = {
  finished: 3,
  picked: 2,
  cameBack: 3,
  restarted: 1,
  skipped: -2,
  passed: -1
};
/** A video joins the favorites here. */
export const JOINS_AT = 5;
/** Passed over this often counts once. */
const PASSES = 3;
/** Videos below this give way to others when there are any. */
const TIRED = -2;

/** Leaving before this many seconds of watching is a skip. */
const FIRST_MINUTE = 60;
/** Near the end, and with at least half of it really watched. */
const NEAR_END = 0.9;
const REALLY_WATCHED = 0.5;
/** Videos in a row that start with nobody pressing anything. */
const EMPTY_ROOM = 2;
/** An OK this long before a video starts is what started it, in ms. */
const OK_STARTS = 8000;

const MOST_POINTS = 50;
const LEAST_POINTS = -10;
const MAX_VIDEOS = 400;
const MAX_FAVORITES = 100;
const MAX_NEAR = 10;
const VIDEO_ID = /^[\w-]{11}$/;

/**
 * @typedef {import('./picks.js').Pick} Pick
 * @typedef {{ id: string, title: string, cover?: string, points: number,
 *   last: number, picked?: number, finished?: number, cameBack?: number,
 *   passes?: number, day?: string, joined?: number, out?: boolean,
 *   near?: Pick[] }} Video
 */

const dayOf = (now) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

const number = (n) => (Number.isFinite(n) ? n : 0);

/** Reads what was stored, and drops whatever doesn't look right. */
function readVideos(text) {
  const videos = new Map();
  let since = null;
  try {
    const saved = JSON.parse(text ?? 'null');
    if (Number.isFinite(saved?.since)) since = saved.since;
    for (const v of Array.isArray(saved?.videos) ? saved.videos : []) {
      if (!VIDEO_ID.test(v?.id ?? '')) continue;
      videos.set(v.id, {
        ...v,
        title: typeof v.title === 'string' ? v.title : '',
        points: number(v.points),
        last: number(v.last),
        near: Array.isArray(v.near)
          ? v.near.filter((p) => VIDEO_ID.test(p?.id ?? ''))
          : undefined
      });
    }
  } catch {
    // It starts over with an empty list.
  }
  return { videos, since };
}

const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** Why a video is a favorite, in a few words. */
export function reason(video) {
  const why = [];
  if (video.finished) why.push(`finished ${times(video.finished)}`);
  if (video.picked) why.push(`picked ${times(video.picked)}`);
  if (video.cameBack) {
    const days = video.cameBack === 1 ? 'day' : 'days';
    why.push(`back on ${video.cameBack} more ${days}`);
  }
  const text = why.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export class Likes {
  /** @type {Map<string, Video>} */
  #videos;
  #since;
  #save;
  #related;
  #rand;

  /** The video that is on, and how much of it was watched. */
  #on = null;
  #pressed = true;
  #alone = 0;
  #okAt = -Infinity;
  /** Who started the next video: 'picked', 'other', or unknown yet. */
  #startedBy = null;
  /** When each favorite was last among the picks, for taking turns. */
  #turns = new Map();
  #turn = 0;

  /**
   * @param {{ saved: string | null, save(text: string): void,
   *   related(id: string): Pick[], rand?: () => number, now?: number }} env
   */
  constructor({ saved, save, related, rand = Math.random, now = Date.now() }) {
    const { videos, since } = readVideos(saved);
    this.#videos = videos;
    this.#since = since ?? now;
    this.#save = save;
    this.#related = related;
    this.#rand = rand;
  }

  /** The favorites, the best liked first. */
  get favorites() {
    return [...this.#videos.values()]
      .filter((v) => v.joined && !v.out)
      .sort((a, b) => b.points - a.points || b.last - a.last);
  }

  /** How many videos have points but haven't joined yet. */
  get close() {
    return [...this.#videos.values()].filter(
      (v) => v.points > 0 && !v.joined && !v.out
    ).length;
  }

  isFavorite(id) {
    const video = this.#videos.get(id);
    return !!video?.joined && !video.out;
  }

  /** Taken off the favorites by hand, so it is never offered again. */
  isOut(id) {
    return !!this.#videos.get(id)?.out;
  }

  isTired(id) {
    return (this.#videos.get(id)?.points ?? 0) <= TIRED;
  }

  /** Whether it was watched or picked before. */
  isKnown(id) {
    const video = this.#videos.get(id);
    return !!video && !!(video.picked || video.finished || video.day);
  }

  #store() {
    if (this.#videos.size > MAX_VIDEOS) {
      const spare = [...this.#videos.values()]
        .filter((v) => !v.joined && !v.out)
        .sort(
          (a, b) => Math.abs(a.points) - Math.abs(b.points) || a.last - b.last
        );
      for (const v of spare.slice(0, this.#videos.size - MAX_VIDEOS)) {
        this.#videos.delete(v.id);
      }
    }
    this.#save(
      JSON.stringify({ since: this.#since, videos: [...this.#videos.values()] })
    );
  }

  /** @returns {Video} */
  #entry({ id, title, cover }, now) {
    let video = this.#videos.get(id);
    if (!video) {
      video = { id, title: '', points: 0, last: now };
      this.#videos.set(id, video);
    }
    if (title) video.title = title;
    if (cover) video.cover = cover;
    return video;
  }

  #score(pick, sign, now) {
    const video = this.#entry(pick, now);
    // One that was removed stays out, so it needs no points.
    if (video.out) return;
    video.points = Math.max(
      LEAST_POINTS,
      Math.min(MOST_POINTS, video.points + POINTS[sign])
    );
    if (sign !== 'passed') video.last = now;
    if (sign === 'picked' || sign === 'finished' || sign === 'cameBack') {
      video[sign] = (video[sign] ?? 0) + 1;
    }
    if (!video.joined && video.points >= JOINS_AT) {
      video.joined = now;
      this.#noteNear(video);
      const all = this.favorites;
      // Room for a new one: the least liked goes back to being a video.
      for (const old of all.slice(MAX_FAVORITES)) {
        delete old.joined;
        delete old.near;
        old.points = 0;
      }
    }
    this.#store();
  }

  /** What YouTube shows beside a favorite is where similar picks come from. */
  #noteNear(video) {
    const near = this.#related(video.id).slice(0, MAX_NEAR);
    if (near.length) {
      video.near = near.map(({ id, title, cover }) => ({ id, title, cover }));
    }
  }

  /** Any button. Somebody is there. */
  pressed(name, now) {
    this.#pressed = true;
    this.#alone = 0;
    if (name === 'ok') this.#okAt = now;
    if (this.#on) this.#on.counts = true;
  }

  /** A pick is starting. `byHand` is false when it starts by itself. */
  starting(byHand) {
    this.#startedBy = byHand ? 'picked' : 'other';
  }

  /** The video from before comes back, which is nobody's new choice. */
  goingBack() {
    this.#startedBy = null;
    this.#okAt = -Infinity;
  }

  /**
   * The clock of the video that is on.
   * @param {{ id: string, title?: string, cover?: string }} pick
   */
  tick(pick, time, duration, now) {
    if (!Number.isFinite(duration) || duration <= 0) return;
    if (this.#on?.pick.id !== pick.id) this.#start(pick, time, now);
    const on = this.#on;
    const step = time - on.time;
    on.time = time;
    on.duration = duration;
    // A jump ahead isn't watching.
    const played = step > 0 && step < 3 ? step : 0;
    on.played += played;
    if (!on.counts) return;
    on.watched += played;

    const some = Math.min(FIRST_MINUTE, duration * REALLY_WATCHED);
    if (!on.settled && on.watched >= some) {
      on.settled = true;
      this.#watchedToday(pick, now);
    }
    if (
      !on.finished &&
      time >= duration * NEAR_END &&
      on.watched >= duration * REALLY_WATCHED
    ) {
      on.finished = true;
      this.#score(pick, 'finished', now);
    }
  }

  #start(pick, time, now) {
    this.left(now);
    this.#alone = this.#pressed ? 0 : this.#alone + 1;
    const byHand =
      this.#startedBy === 'picked' ||
      (!this.#startedBy && now - this.#okAt < OK_STARTS);
    this.#startedBy = null;
    this.#pressed = false;
    this.#okAt = -Infinity;
    this.#on = {
      pick,
      time,
      duration: 0,
      played: 0,
      watched: 0,
      restarted: false,
      settled: false,
      finished: false,
      counts: this.#alone < EMPTY_ROOM
    };
    if (byHand) this.#score(pick, 'picked', now);
  }

  #watchedToday(pick, now) {
    const video = this.#entry(pick, now);
    const today = dayOf(now);
    const before = video.day;
    video.day = today;
    if (video.joined) this.#noteNear(video);
    if (before && before !== today) this.#score(pick, 'cameBack', now);
    else this.#store();
  }

  /** The video that was on gave way to something else. */
  left(now) {
    const on = this.#on;
    this.#on = null;
    if (!on || !on.counts || on.finished || on.played >= FIRST_MINUTE) return;
    // Only a press ends a video early, and a very short one says little.
    if (!this.#pressed || on.duration < FIRST_MINUTE * 2) return;
    this.#score(on.pick, 'skipped', now);
  }

  /** Started over by hand. */
  restarted(now) {
    const on = this.#on;
    if (!on) return;
    if (!on.restarted) this.#score(on.pick, 'restarted', now);
    this.#on = { ...on, time: 0, watched: 0, restarted: true, finished: false };
  }

  /** These were on offer, and somebody moved on or chose another. */
  passedOver(picks, now) {
    let changed = false;
    for (const pick of picks) {
      const video = this.#entry(pick, now);
      if (video.out) continue;
      video.passes = (video.passes ?? 0) + 1;
      changed = true;
      if (video.passes % PASSES === 0) this.#score(pick, 'passed', now);
    }
    if (changed) this.#store();
  }

  remove(id) {
    const video = this.#videos.get(id);
    if (!video) return;
    video.out = true;
    this.#store();
  }

  /** Takes a removal back. */
  putBack(id) {
    const video = this.#videos.get(id);
    if (!video) return;
    delete video.out;
    this.#store();
  }

  /** One of these by chance, the ones with more points more often. */
  #draw(videos) {
    const weight = (v) => Math.max(1, Math.min(20, v.points));
    let left = this.#rand() * videos.reduce((sum, v) => sum + weight(v), 0);
    for (const v of videos) {
      left -= weight(v);
      if (left < 0) return v;
    }
    return videos[videos.length - 1];
  }

  /**
   * Favorites for the picks. They take turns, so that a long list comes around.
   * @param {(id: string) => boolean} usable
   * @returns {Pick[]}
   */
  some(howMany, usable) {
    const out = [];
    this.#turn += 1;
    while (out.length < howMany) {
      const open = this.favorites
        .filter((v) => usable(v.id) && !out.includes(v))
        .sort(
          (a, b) => (this.#turns.get(a.id) ?? 0) - (this.#turns.get(b.id) ?? 0)
        );
      if (!open.length) break;
      // Half of them, the ones that waited longest, have the next turn.
      const longest = open.slice(0, Math.max(3, Math.ceil(open.length / 2)));
      const video = this.#draw(longest);
      this.#turns.set(video.id, this.#turn);
      out.push(video);
    }
    return out.map(({ id, title, cover }) => ({
      id,
      title,
      cover,
      favorite: true
    }));
  }

  /**
   * One that YouTube shows beside a favorite, and new if there is one.
   * @param {(id: string) => boolean} usable
   * @returns {Pick | null}
   */
  similar(usable) {
    const open = this.favorites
      .map((v) => ({
        points: v.points,
        near: (v.near ?? []).filter(
          (p) => usable(p.id) && !this.isFavorite(p.id) && !this.isTired(p.id)
        )
      }))
      .filter((v) => v.near.length);
    const fresh = open
      .map((v) => ({ ...v, near: v.near.filter((p) => !this.isKnown(p.id)) }))
      .filter((v) => v.near.length);
    const from = this.#draw(fresh.length ? fresh : open);
    if (!from) return null;
    return from.near[Math.floor(this.#rand() * from.near.length)];
  }
}

/**
 * The next picks: two favorites, one like them, and the rest new, in that order,
 * so each kind keeps its color. Places that favorites can't fill yet go to the
 * list that the menu names, which is all of them in the first days.
 *
 * @param {object} env
 * @param {Likes} env.likes
 * @param {import('./picks.js').PickStore} env.store
 * @param {'feed' | 'playlist' | 'mix'} env.source
 * @param {boolean} env.learn Whether favorites belong in the picks
 * @param {string | null} env.currentId
 * @param {string[]} env.shown Offered since the picks came up
 * @param {number} howMany
 * @returns {Pick[]}
 */
export function mixPicks(
  { likes, store, source, learn, currentId, shown },
  howMany
) {
  const taken = new Set(shown);
  if (currentId) taken.add(currentId);
  // With only the playlist chosen, nothing from outside it may come in.
  const inPlaylist = new Set(store.playlist.map((p) => p.id));
  const usable = (id) =>
    !taken.has(id) &&
    !likes.isOut(id) &&
    (source !== 'playlist' || inPlaylist.has(id));
  const out = [];
  const add = (pick) => {
    taken.add(pick.id);
    // YouTube's lists may know a clip, or a newer picture. A video opens inside
    // the playlist only when that is where the picks come from.
    const found = store.find(pick.id);
    out.push({
      id: pick.id,
      title: found?.title || pick.title,
      cover: found?.cover ?? pick.cover,
      clip: found?.clip,
      favorite: pick.favorite,
      ...(source === 'playlist' && { list: found?.list })
    });
  };

  if (learn) {
    likes.some(2, usable).forEach(add);
    const like = out.length ? likes.similar(usable) : null;
    if (like) add(like);
  }
  const already = new Set(out.map((p) => p.id));
  const rest = store.nextFew(source, currentId, howMany - out.length, already);
  for (const pick of rest) {
    out.push(likes.isFavorite(pick.id) ? { ...pick, favorite: true } : pick);
  }
  return out;
}
