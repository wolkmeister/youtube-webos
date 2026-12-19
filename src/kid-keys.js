/**
 * Kid-friendly remote keys:
 *   GREEN  - next video (YouTube's Up next / autoplay)        -> handled in ui.js
 *   YELLOW - random video from the home feed recommendations  -> playHomeFeedVideo()
 *   BLUE   - next video in the curated playlist               -> playNextInPlaylist()
 */
import { getYTURL } from './utils';
import { getPlayer } from './player_api/helpers';

// Playlist the BLUE key plays through. Manage it from the YouTube app on your phone.
// Paste the ID from the playlist's share link (the part after "list=").
export const KIDS_PLAYLIST_ID = 'PASTE_PLAYLIST_ID_HERE';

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

const origParse = JSON.parse;
JSON.parse = function () {
  const r = origParse.apply(this, arguments);
  if (r && typeof r === 'object' && isHomeFeed(r)) {
    collectVideoIds(r);
  }
  return r;
};

function currentVideoId() {
  const m = location.href.match(/[?&]v=([\w-]{11})/);
  return m ? m[1] : null;
}

function navigate(params) {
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
