# Kids features

This branch adds a video picker for the Down button, color puzzles, and a kids
menu. It builds on the color keys from `skip-button`: red opens the kids menu,
green restarts the video, yellow plays something from the home screen, and blue
plays the kids playlist.

## What it does

- **Down** while a video is on shows a full-screen picture of another video with
  a countdown bar. Each press shows a new one, and Up goes back to the one before.
- When the countdown runs out, the video plays a preview from a fifth of the way
  in. Down still moves on during the preview.
- When the preview runs out, the video starts at its beginning. OK skips the rest
  of either wait, and Back returns to the old video where it was.
- **Color puzzles** come before every few videos. The four color buttons are the
  answers. The arrows with OK, or a click with the pointer, work too.
- A wrong press shakes the button. After two, the right one lights up. The video
  always follows, and a puzzle that nobody answers gives way after 90 seconds.
- At the end of a video the next pick comes up by itself.
- A video that YouTube would resume halfway starts at its beginning.

## Kids menu

Red opens it. So does Down during a video, then Left three times, which works on a
remote whose red button isn't recognized. With Down turned off, press Up and Down in
turn, three times each.

Every time and rule above is a row there: where Down works, where the videos come
from, how long the picture and the preview last, how often a puzzle comes, and which
level it uses. "Ads, SponsorBlock and other settings" opens the app's own settings.

"Set up the color buttons" asks for each color in turn, shows the code that the TV
sent, and remembers it for the menu and the puzzles. TVs and remotes send different
codes, and one known set has no code on record for red.

"On every screen" gives Down to the picker on YouTube's own screens too, so moving
down in their lists stops working until the setting is changed back.

"Our kids playlist" uses the playlist in `src/kid/playlist.js`.

## Puzzle levels

1. Match, two colors
2. Match, four colors
3. What comes next, two colors
4. What comes next, doubles
5. What comes next, three colors
6. Missing square, two colors
7. Missing square, three colors
8. Missing square, mirror quilt

Four of the last five right on the first press moves up a level. Three misses in a
row moves down one. A second piece of code works out each puzzle from its picture
alone, and a puzzle is used only when that gives one answer.

## Files

| File                  | What it holds                                       |
| --------------------- | --------------------------------------------------- |
| `src/kid/index.js`    | Keys, player and storage, wired to the parts below  |
| `src/kid/flow.js`     | The steps from a press of Down to a playing video   |
| `src/kid/keys.js`     | Tells which color button was pressed, on any remote |
| `src/kid/picks.js`    | Reads videos out of the lists that YouTube loads    |
| `src/kid/puzzles.js`  | Makes the puzzles and solves them again as a check  |
| `src/kid/progress.js` | Decides the level                                   |
| `src/kid/settings.js` | The rows of the menu and their values               |
| `src/kid/view.js`     | Draws the pictures, previews and puzzles            |
| `src/kid/menu.js`     | The kids menu                                       |
| `src/kid/playlist.js` | The id of the kids playlist                         |

## Tests

`pnpm test` runs the logic. `tests/app.e2e.js` runs the whole script against a
stand-in for YouTube's page and says at its top what it needs.

The stand-in follows the shapes that this code already relied on. A TV is the only
place to see the real ones, so check there first after YouTube changes something.
