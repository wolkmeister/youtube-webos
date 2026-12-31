import assert from 'node:assert/strict';
import test from 'node:test';
import { PickStore, videosIn } from '../src/kid/picks.js';

const plain = (list) => list.map(({ id, title }) => ({ id, title }));

export const LIST = 'PLkidsList0001';
const id = (n) => `video${String(n).padStart(6, '0')}`;

export function tile(n, extra = {}) {
  return {
    tileRenderer: {
      contentType: 'TILE_CONTENT_TYPE_VIDEO',
      header: {
        tileHeaderRenderer: {
          thumbnailOverlays: [
            {
              thumbnailOverlayTimeStatusRenderer: {
                style: extra.style ?? 'DEFAULT'
              }
            }
          ]
        }
      },
      metadata: {
        tileMetadataRenderer: { title: { simpleText: `Title ${n}` } }
      },
      onSelectCommand: extra.command ?? { watchEndpoint: { videoId: id(n) } },
      ...extra.tile
    }
  };
}

const shelf = (tiles) => ({
  shelfRenderer: { content: { horizontalListRenderer: { items: tiles } } }
});

const home = (tiles) => ({
  contents: {
    tvBrowseRenderer: {
      content: {
        tvSurfaceContentRenderer: {
          content: { sectionListRenderer: { contents: [shelf(tiles)] } }
        }
      }
    }
  }
});

const watchNext = (n, tiles, list) => ({
  currentVideoEndpoint: {
    watchEndpoint: { videoId: id(n), ...(list && { playlistId: LIST }) }
  },
  contents: {
    singleColumnWatchNextResults: {
      pivot: { sectionListRenderer: { contents: [shelf(tiles)] } },
      ...(list && {
        playlist: {
          playlist: {
            playlistId: LIST,
            contents: list.map((v) => ({
              playlistPanelVideoRenderer: {
                videoId: id(v),
                title: { runs: [{ text: 'Song ' }, { text: String(v) }] }
              }
            }))
          }
        }
      })
    }
  }
});

test('takes videos and leaves out live, upcoming, Shorts and playlists', () => {
  const list = videosIn([
    tile(1),
    tile(2, { style: 'LIVE' }),
    tile(3, { style: 'UPCOMING' }),
    tile(4, { command: { reelWatchEndpoint: { videoId: id(4) } } }),
    tile(5, { tile: { contentType: 'TILE_CONTENT_TYPE_PLAYLIST' } }),
    tile(6),
    tile(1)
  ]);
  assert.deepEqual(plain(list), [
    { id: id(1), title: 'Title 1' },
    { id: id(6), title: 'Title 6' }
  ]);
});

test('falls back to plain ids if YouTube renames its tiles', () => {
  const list = videosIn({
    newThing: [{ go: { watchEndpoint: { videoId: id(1) } } }]
  });
  assert.deepEqual(plain(list), [{ id: id(1), title: '' }]);
  // A live video that was refused never comes back this way.
  assert.deepEqual(videosIn([tile(2, { style: 'LIVE' })]), []);
});

test('reads strange input without stopping', () => {
  const loop = {};
  loop.self = loop;
  for (const odd of [null, 3, 'x', [], {}, { tileRenderer: {} }, loop]) {
    assert.deepEqual(videosIn(odd), []);
    assert.equal(new PickStore(LIST).note(odd), false);
  }
});

test("suggestions for this video come first, then the home screen's", () => {
  const store = new PickStore(LIST, () => 0.5);
  store.note(home([tile(10), tile(11), tile(12)]));
  store.note(watchNext(1, [tile(2), tile(3), tile(1)]));
  store.note(watchNext(2, [tile(20)]));
  const seen = [];
  for (let i = 0; i < 5; i++) seen.push(store.next('feed', id(1)).id);
  assert.deepEqual(seen.slice(0, 2), [id(2), id(3)]);
  assert.deepEqual(new Set(seen.slice(2)), new Set([id(10), id(11), id(12)]));
  // Everything had a turn, so it goes around, and never offers this video.
  for (let i = 0; i < 20; i++) {
    assert.notEqual(store.next('feed', id(1)).id, id(1));
  }
});

test('learns the kids playlist and keeps its songs out of suggestions', () => {
  const store = new PickStore(LIST);
  assert.equal(store.next('playlist', null), null);
  assert.equal(store.note(watchNext(1, [tile(9)], [1, 2, 3])), true);
  assert.deepEqual(
    store.playlist.map((p) => p.title),
    ['Song 1', 'Song 2', 'Song 3']
  );
  const picks = [1, 2, 3].map(() => store.next('playlist', id(1)));
  assert.deepEqual(
    picks.map((p) => p.id),
    [id(2), id(3), id(2)]
  );
  assert.equal(picks[0].list, LIST);
  assert.equal(store.next('feed', id(1)).id, id(9));
});

test('another playlist is not mistaken for the kids playlist', () => {
  const store = new PickStore('PLsomethingElse');
  assert.equal(store.note(watchNext(1, [], [1, 2, 3])), false);
  assert.equal(store.playlist.length, 0);
});

test('a mix takes turns, and uses whichever list has videos', () => {
  const store = new PickStore(LIST);
  store.note(home([tile(10), tile(11), tile(12)]));
  assert.ok(store.next('mix', null));
  assert.ok(store.next('mix', null));
  store.setPlaylist([
    { id: id(1), title: 'a' },
    { id: id(2), title: 'b' },
    { id: 'bad', title: 'c' }
  ]);
  assert.equal(store.playlist.length, 2);
  const lists = [1, 2, 3, 4].map(() => !!store.next('mix', null).list);
  assert.equal(lists.filter((x) => x).length, 2);
});

test('four at once are always different', () => {
  const store = new PickStore(LIST);
  store.note(home([1, 2, 3, 4, 5, 6].map((n) => tile(n))));
  for (let i = 0; i < 20; i++) {
    const ids = store.nextFew('feed', id(1), 4).map((p) => p.id);
    assert.equal(new Set(ids).size, 4);
    assert.ok(!ids.includes(id(1)));
  }
  const few = new PickStore(LIST);
  few.note(home([tile(1), tile(2), tile(3)]));
  assert.equal(few.nextFew('feed', id(1), 4).length, 2);
  assert.deepEqual(few.nextFew('playlist', null, 4), []);
});

test('a pick carries only pictures that YouTube has of that video', () => {
  const store = new PickStore('L');
  const id = 'abcdefghijk';
  const at = (url, width) => ({ url, width });
  const tile = (header) => ({
    contents: {
      tvBrowseRenderer: {
        tileRenderer: {
          header: { tileHeaderRenderer: header },
          onSelectCommand: { watchEndpoint: { videoId: id } }
        }
      }
    }
  });
  const ours = `https://i.ytimg.com/vi/${id}`;
  store.note(
    tile({
      thumbnail: {
        thumbnails: [
          at(`${ours}/default.jpg`, 120),
          at(`${ours}/hq720.jpg?sqp=-a&rs=b`, 720),
          at(`${ours}/maxresdefault.jpg`, 1280)
        ]
      },
      movingThumbnail: {
        thumbnails: [
          at(`https://i.ytimg.com/an_webp/${id}/mq_6s.webp?du=3`, 320)
        ]
      }
    })
  );
  const [pick] = store.nextFew('feed', null, 1);
  assert.equal(pick.cover, `${ours}/hq720.jpg?sqp=-a&rs=b`);
  assert.match(pick.clip, /an_webp/);

  const other = new PickStore('L');
  other.note(
    tile({
      thumbnail: { thumbnails: [at('https://example.com/vi/x.jpg', 320)] },
      onFocusThumbnail: { thumbnails: [at(`${ours}/hq720.jpg")`, 320)] }
    })
  );
  const [bare] = other.nextFew('feed', null, 1);
  assert.equal(bare.cover, undefined);
  assert.equal(bare.clip, undefined, 'a still picture is no clip');
});
