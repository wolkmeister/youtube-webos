# Kids features

This branch adds a row of four picks that a child can use alone, color puzzles, and
a kids menu for the parent. It builds on the color keys from `skip-button`, whose
jobs are now rows in that menu.

## What it does

- **Any color button**, or **Down** while a video is on, brings up four videos over
  the one that is playing. Their frames are red, green, yellow and blue, in the order
  of the remote.
- Each shows YouTube's own thumbnail for 10 seconds. After that comes the short
  moving clip that YouTube makes for many videos, or still scenes from the video in
  turn. A TV app can play one video at a time, and both of these are pictures. On a
  slow TV the zoom goes first, and then the clips.
- The **color of a frame** starts that video. The others step back until it plays.
  Left goes around the picks and OK starts the marked one.
- **Down** again swaps in four new picks, Up brings back the four before, and Back
  puts the row away.
- The press that brings up the row never picks from it. For one second, and for as
  long as the button is held or pressed in a hurry, colors do nothing.
- When nobody picks for 30 seconds, the row goes away and the video stays on. After a
  video has ended, the marked pick starts instead.
- **Color puzzles** come before every few videos. The four color buttons are the
  answers. The arrows with OK, or a click with the pointer, work too.
- A wrong press shakes the button. After two, the right one lights up. The video
  always follows, and a puzzle that nobody answers gives way after 90 seconds.
- At the end of a video the picks come up by themselves.
- A video that YouTube would resume halfway starts at its beginning.

## Kids menu

Press **Right** while the four picks are up, on any remote and any screen. Presses that
follow in a hurry do nothing, the first and last rows wait for OK, and the menu goes
away after a minute without a press. The app says how to open it when it starts, and so
does the bottom of the menu.

The first rows do what the colors did before: start the video over, play something
from the home screen, and play the kids playlist.

Every time and rule above is a row there too: where Down works, where the videos come
from, how long the thumbnails show, how long the previews run, what happens when nobody
picks, how often a puzzle comes, and which level it uses. The bottom tells how many
clips and scenes the last previews had, and how smoothly they ran. With picks set to
off, the colors are shortcuts again and red opens this menu. "Ads, SponsorBlock and other settings" opens the app's own settings.

"Set up the color buttons" asks for each color in turn, shows the code that the TV
sent, and remembers it for the picks and the puzzles. TVs and remotes send different
codes, and one known set has no code on record for red.

"Both on every screen" gives Down to the picker on YouTube's own screens too, so moving
down in their lists stops working until the setting is changed back.

"Our kids playlist" uses the playlist in `src/kid/playlist.js`.

## Settings and updates

LG says that an update erases what an app saved, though some TVs keep it. `tools/Install-OnTV.ps1` copies the
app's own entries to `%APPDATA%\youtube-webos-kids.json` before it installs, and
puts back what is missing after. It needs the app to open on the TV for that. If either step
fails, the install still finishes and the script says so.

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

| File                    | What it holds                                       |
| ----------------------- | --------------------------------------------------- |
| `src/kid/index.js`      | Keys, player and storage, wired to the parts below  |
| `src/kid/flow.js`       | The steps from a press to a playing video           |
| `src/kid/keys.js`       | Tells which color button was pressed, on any remote |
| `src/kid/picks.js`      | Reads videos out of the lists that YouTube loads    |
| `src/kid/puzzles.js`    | Makes the puzzles and solves them again as a check  |
| `src/kid/progress.js`   | Decides the level                                   |
| `src/kid/settings.js`   | The rows of the menu and their values               |
| `src/kid/view.js`       | Draws the row and the puzzles                       |
| `src/kid/row.js`        | The row of four picks                               |
| `src/kid/draw.js`       | Colors and helpers for drawing                      |
| `tools/kid-settings.js` | Keeps the settings through an install               |
| `src/kid/menu.js`       | The kids menu                                       |
| `src/kid/playlist.js`   | The id of the kids playlist                         |

## Tests

`pnpm test` runs the logic. `tests/app.e2e.js` runs the whole script against a
stand-in for YouTube's page and says at its top what it needs.

The stand-in follows the shapes that this code already relied on. A TV is the only
place to see the real ones, so check there first after YouTube changes something.
