/**
 * Collects the videos the Down button can offer, from the lists that YouTube
 * already loads: the home screen, the suggestions beside a video, and the kids
 * playlist. Nothing here sends a request.
 */

const VIDEO_ID = /^[\w-]{11}$/;
const SKIP_STYLES = new Set(['LIVE', 'UPCOMING', 'SHORTS']);
const MAX_DEPTH = 40;
const MAX_HOME = 300;
const MAX_PLAYLIST = 200;
const MAX_RELATED = 6;

/**
 * `cover` is the thumbnail that YouTube lists for the video, and `clip` its own
 * short moving one, which not every video has.
 * @typedef {{ id: string, title: string, list?: string, cover?: string,
 *   clip?: string }} Pick
 */

/** Which pictures of a video these are, by the folder in their address. */
const COVER = 'vi|vi_webp';
const CLIP = 'an|an_webp';

/** The widest one that fits a pick, if it is YouTube's picture of this video. */
function pictureIn(list, id, folder) {
  const mine = new RegExp(
    `^https://i\\d?\\.ytimg\\.com/(?:${folder})/${id}/[\\w./?=&%-]+$`
  );
  const good = (Array.isArray(list) ? list : []).filter((p) =>
    mine.test(p?.url ?? '')
  );
  const fits = good.filter((p) => !(p.width > 720));
  return (fits.length ? fits : good).reduce(
    (best, p) => (best && (best.width ?? 0) >= (p.width ?? 0) ? best : p),
    null
  )?.url;
}

function textOf(value) {
  if (typeof value === 'string') return value;
  if (typeof value?.simpleText === 'string') return value.simpleText;
  if (Array.isArray(value?.runs)) {
    return value.runs.map((r) => r?.text ?? '').join('');
  }
  return '';
}

function find(node, key, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return undefined;
  if (!Array.isArray(node) && Object.hasOwn(node, key)) return node[key];
  for (const k in node) {
    const hit = find(node[k], key, depth + 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function fromTile(tile) {
  const command = tile.onSelectCommand;
  if (find(command, 'reelWatchEndpoint')) return null;
  const id = find(command, 'watchEndpoint')?.videoId;
  if (!VIDEO_ID.test(id ?? '')) return null;

  const type = tile.contentType;
  if (typeof type === 'string' && !/VIDEO$/.test(type)) return null;

  const overlays = tile.header?.tileHeaderRenderer?.thumbnailOverlays;
  for (const overlay of Array.isArray(overlays) ? overlays : []) {
    const style = overlay?.thumbnailOverlayTimeStatusRenderer?.style;
    if (SKIP_STYLES.has(style)) return null;
  }
  const header = tile.header?.tileHeaderRenderer;
  return {
    id,
    title: textOf(tile.metadata?.tileMetadataRenderer?.title),
    cover: pictureIn(header?.thumbnail?.thumbnails, id, COVER),
    clip:
      pictureIn(header?.movingThumbnail?.thumbnails, id, CLIP) ??
      pictureIn(header?.onFocusThumbnail?.thumbnails, id, CLIP)
  };
}

/**
 * Lists the videos in a response, in the order they appear on screen.
 * @param {unknown} root
 * @param {string} [skipKey] Leaves out everything under this key
 * @returns {Pick[]}
 */
export function videosIn(root, skipKey) {
  const good = new Map();
  const bare = new Set();
  const refused = new Set();

  (function walk(node, depth) {
    if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, depth + 1);
      return;
    }
    for (const key in node) {
      const value = node[key];
      if (key === skipKey || !value || typeof value !== 'object') continue;
      if (key === 'tileRenderer') {
        const pick = fromTile(value);
        if (pick) {
          if (!good.has(pick.id)) good.set(pick.id, pick);
        } else {
          const id = find(value.onSelectCommand, 'videoId');
          if (id) refused.add(id);
        }
      } else if (/VideoRenderer$/.test(key) && VIDEO_ID.test(value.videoId)) {
        const title = textOf(value.title);
        if (!good.has(value.videoId)) {
          good.set(value.videoId, {
            id: value.videoId,
            title,
            cover: pictureIn(value.thumbnail?.thumbnails, value.videoId, COVER)
          });
        }
      } else {
        if (key === 'watchEndpoint' && VIDEO_ID.test(value.videoId)) {
          bare.add(value.videoId);
        }
        walk(value, depth + 1);
      }
    }
  })(root, 0);

  if (good.size) return [...good.values()];
  // YouTube may rename its tiles one day. Ids alone still give a thumbnail.
  return [...bare]
    .filter((id) => !refused.has(id))
    .map((id) => ({ id, title: '' }));
}

export class PickStore {
  /** @type {Map<string, Pick>} */
  #home = new Map();
  /** @type {Map<string, Pick[]>} Suggestions, by the video they belong to */
  #related = new Map();
  /** @type {Pick[]} */
  #playlist = [];
  #shown = new Set();
  #turn = 0;
  #listId;
  #rand;

  constructor(listId, rand = Math.random) {
    this.#listId = listId;
    this.#rand = rand;
  }

  get playlist() {
    return this.#playlist;
  }

  setPlaylist(list) {
    this.#playlist = list
      .filter((p) => VIDEO_ID.test(p?.id ?? ''))
      .slice(0, MAX_PLAYLIST)
      .map((p) => ({
        id: p.id,
        title: textOf(p.title),
        list: this.#listId,
        // These may come out of storage, so they are checked again.
        cover: pictureIn([{ url: p.cover }], p.id, COVER),
        clip: pictureIn([{ url: p.clip }], p.id, CLIP)
      }));
  }

  /**
   * Reads one response from YouTube.
   * @returns {boolean} true when it held the kids playlist
   */
  note(response) {
    if (!response || typeof response !== 'object') return false;

    const watch = response.currentVideoEndpoint?.watchEndpoint;
    if (watch?.videoId) {
      this.#related.delete(watch.videoId);
      this.#related.set(
        watch.videoId,
        videosIn(response.contents, 'playlist').filter(
          (p) => p.id !== watch.videoId
        )
      );
      if (this.#related.size > MAX_RELATED) {
        this.#related.delete(this.#related.keys().next().value);
      }

      let panel = find(response.contents, 'playlist');
      if (panel?.playlist) panel = panel.playlist;
      const panelId = panel?.playlistId ?? watch.playlistId;
      if (panel && panelId === this.#listId) {
        const list = videosIn(panel);
        if (list.length) {
          this.setPlaylist(list);
          return true;
        }
      }
      return false;
    }

    if (response.contents?.tvBrowseRenderer) {
      for (const pick of videosIn(response.contents)) {
        if (this.#home.size >= MAX_HOME) break;
        if (!this.#home.has(pick.id)) this.#home.set(pick.id, pick);
      }
    }
    return false;
  }

  #suggestions(currentId) {
    const home = [...this.#home.values()];
    for (let i = home.length - 1; i > 0; i--) {
      const j = Math.floor(this.#rand() * (i + 1));
      [home[i], home[j]] = [home[j], home[i]];
    }
    return [...(this.#related.get(currentId) ?? []), ...home];
  }

  #from(source, currentId, taken) {
    const list =
      source === 'playlist' ? this.#playlist : this.#suggestions(currentId);
    const usable = list.filter((p) => p.id !== currentId && !taken.has(p.id));
    const fresh = usable.find((p) => !this.#shown.has(p.id));
    if (fresh) return fresh;
    // Every one has had a turn, so go around again.
    for (const p of usable) this.#shown.delete(p.id);
    return usable[0] ?? null;
  }

  /**
   * @param {'feed' | 'playlist' | 'mix'} source
   * @param {string | null} currentId The video being watched, never offered
   * @param {Set<string>} [taken] Ids that are already on the screen
   * @returns {Pick | null}
   */
  next(source, currentId, taken = new Set()) {
    let order = [source];
    if (source === 'mix') {
      order = this.#turn++ % 2 ? ['playlist', 'feed'] : ['feed', 'playlist'];
    }
    for (const from of order) {
      const pick = this.#from(from, currentId, taken);
      if (pick) {
        this.#shown.add(pick.id);
        return pick;
      }
    }
    return null;
  }

  /**
   * Several different picks at once.
   * @returns {Pick[]} Fewer when there aren't enough videos
   */
  nextFew(source, currentId, howMany) {
    const out = [];
    const taken = new Set();
    while (out.length < howMany) {
      const pick = this.next(source, currentId, taken);
      if (!pick) break;
      taken.add(pick.id);
      out.push(pick);
    }
    return out;
  }
}
