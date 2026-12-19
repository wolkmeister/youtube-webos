/**
 * Kid-friendly remote keys:
 *   GREEN  - next video (YouTube's Up next / autoplay)        -> handled in ui.js
 *   YELLOW - random video from the home feed recommendations  -> playHomeFeedVideo()
 *   BLUE   - next video in the curated playlist               -> playNextInPlaylist()
 */
import { getYTURL } from './utils';
import { getPlayer } from './player_api/helpers';
import { ResolveCommandRegistry } from './app_api';

// Playlist the BLUE key plays through. Manage it from the YouTube app on your phone.
// Paste the ID from the playlist's share link (the part after "list=").
export const KIDS_PLAYLIST_ID = 'PLeu7ArAOoINM';

const homeFeedIds = new Set();
const MAX_HOME_IDS = 300;

/** Recursively collects every videoId in a home-feed response. */
function collectVideoIds(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 40) return;
  if (Array.isArray(node)) {
    for (const child of node) collectVideoIds(child, depth + 1);
    return;
  }
  if (typeof node.videoId === 'string' && node.videoId.length === 11) {
    if (homeFeedIds.size < MAX_HOME_IDS) homeFeedIds.add(node.videoId);
  }
  for (const key in node) collectVideoIds(node[key], depth + 1);
}

/** Only the home screen's browse responses, so related-video lists aren't mixed in. */
function isHomeFeed(r) {
  try {
    if (r?.contents?.tvBrowseRenderer) return true;
    const text = JSON.stringify(r?.responseContext ?? '');
    return text.includes('FEwhat_to_watch');
  } catch {
    return false;
  }
}

// Recommendations for the video currently playing, from YouTube's "next" response,
// with the playlist's own items removed. Used by GREEN while inside the playlist.
let upNext = { videoId: null, ids: [] };

/** Collects videoIds in document order into `out`; skips subtrees under `skipKey`. */
function orderedIds(node, out, skipKey, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 40) return;
  if (Array.isArray(node)) {
    for (const child of node) orderedIds(child, out, skipKey, depth + 1);
    return;
  }
  if (typeof node.videoId === 'string' && node.videoId.length === 11) {
    out.push(node.videoId);
  }
  for (const key in node) {
    if (key !== skipKey) orderedIds(node[key], out, skipKey, depth + 1);
  }
}

function captureUpNext(r) {
  const videoId = r?.currentVideoEndpoint?.watchEndpoint?.videoId;
  if (!videoId) return;
  const playlistIds = [];
  // Gather the playlist's items so they can be excluded.
  (function findPlaylist(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 40) return;
    for (const key in node) {
      if (key === 'playlist') orderedIds(node[key], playlistIds);
      else findPlaylist(node[key], depth + 1);
    }
  })(r.contents);
  const all = [];
  orderedIds(r.contents, all, 'playlist');
  const skip = new Set([videoId, ...playlistIds]);
  const ids = [...new Set(all)].filter((id) => !skip.has(id));
  upNext = { videoId, ids };
}

const origParse = JSON.parse;
JSON.parse = function () {
  const r = origParse.apply(this, arguments);
  if (r && typeof r === 'object') {
    if (isHomeFeed(r)) collectVideoIds(r);
    else if (r.currentVideoEndpoint) captureUpNext(r);
  }
  return r;
};

/**
 * GREEN inside the playlist: leave it and play the first recommendation.
 * Returns false when not in the playlist (or nothing captured), so the caller
 * uses the normal Up next skip.
 */
export function playUpNextOutsidePlaylist() {
  if (!location.href.includes('list=')) return false;
  const current = currentVideoId();
  if (!upNext.ids.length || (current && upNext.videoId !== current)) return false;
  console.info('[kid-keys] leaving playlist for', upNext.ids[0]);
  navigate({ v: upNext.ids[0] });
  return true;
}

function currentVideoId() {
  const m = location.href.match(/[?&]v=([\w-]{11})/);
  return m ? m[1] : null;
}

/**
 * Opens a video or playlist inside the running app (no page reload, so no
 * account picker). Falls back to a full reload if nothing changed after 2.5s.
 */
async function navigate(params) {
  const before = location.href;
  try {
    const registry = await ResolveCommandRegistry.getInstance();
    const watchEndpoint = {};
    if (params.v) watchEndpoint.videoId = params.v;
    if (params.list) watchEndpoint.playlistId = params.list;
    registry.dispatchCommand({ watchEndpoint });
    await new Promise((r) => setTimeout(r, 2500));
    if (location.href !== before) return;
    console.warn('[kid-keys] in-app navigation did nothing, reloading');
  } catch (err) {
    console.warn('[kid-keys] in-app navigation failed, reloading', err);
  }
  const url = getYTURL();
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  window.location.href = url.toString();
}

export function playHomeFeedVideo() {
  const current = currentVideoId();
  const choices = [...homeFeedIds].filter((id) => id !== current);
  if (!choices.length) {
    console.info('[kid-keys] home feed not loaded yet, going home');
    window.location.href = getYTURL().toString();
    return;
  }
  const pick = choices[Math.floor(Math.random() * choices.length)];
  console.info('[kid-keys] home feed pick', pick);
  navigate({ v: pick });
}

export async function playNextInPlaylist() {
  if (!KIDS_PLAYLIST_ID || KIDS_PLAYLIST_ID.startsWith('PASTE')) {
    console.warn('[kid-keys] KIDS_PLAYLIST_ID not set');
    return;
  }

  // Already inside the playlist: the player's "next" moves to the next item.
  if (location.href.includes(`list=${KIDS_PLAYLIST_ID}`)) {
    try {
      const player = await getPlayer();
      if (typeof player.nextVideo === 'function') {
        player.nextVideo();
        return;
      }
    } catch (err) {
      console.warn('[kid-keys] playlist next failed', err);
    }
  }

  // Not in the playlist yet (or next failed): start it.
  navigate({ list: KIDS_PLAYLIST_ID });
}
