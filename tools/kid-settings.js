/**
 * Carries the app's own settings over an install, because LG says that an
 * update erases what an app saved. Some TVs keep it, and then nothing changes.
 *
 *   node tools/kid-settings.js save [device] [file]
 *   node tools/kid-settings.js restore [device] [file]
 *
 * It opens LG's inspector for the running app, the way `ares-inspect` does, and
 * reads or writes only the entries that start with "ytaf". The copy stays in a
 * file on this computer. A failure is reported and never stops an install.
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ url?: string, webSocketDebuggerUrl?: string }} Page */

const APP = 'youtube.leanback.v4';
const PREFIX = 'ytaf';

/** @param {number} ms */
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const defaultFile = () =>
  path.join(
    process.env.APPDATA ?? path.join(homedir(), '.config'),
    'youtube-webos-kids.json'
  );

/**
 * Keeps only our own entries, each a piece of text.
 * @param {unknown} entries
 * @returns {Record<string, string>}
 */
export function clean(entries) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, value] of Object.entries(entries ?? {})) {
    if (key.startsWith(PREFIX) && typeof value === 'string') out[key] = value;
  }
  return out;
}

const READ = `JSON.stringify(Object.keys(localStorage)
  .filter(function (k) { return k.indexOf('${PREFIX}') === 0; })
  .reduce(function (o, k) { o[k] = localStorage.getItem(k); return o; }, {}))`;

/** The favorites and what they were learned from. It says when it began. */
const LIKES = `${PREFIX}-kid-likes`;

/**
 * Fills in what is missing, so newer settings on the TV win. The favorites are
 * different: after an erase, the app begins a new list by itself within minutes.
 * So the list that began first is the one to keep.
 * @param {unknown} entries
 */
export const writeScript = (entries) => `(function (saved) {
  function began(text) {
    try { return Number(JSON.parse(text).since) || Infinity; }
    catch (err) { return Infinity; }
  }
  var count = 0;
  for (var k in saved) {
    var now = localStorage.getItem(k);
    if (now === null || (k === '${LIKES}' && began(saved[k]) < began(now))) {
      localStorage.setItem(k, saved[k]);
      count += 1;
    }
  }
  if (count) setTimeout(function () { location.reload(); }, 200);
  return String(count);
})(${JSON.stringify(clean(entries))
  // Older TVs take these two for the end of a line of code.
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029')})`;

/**
 * What to keep on the laptop: the TV's entries, except that a list of favorites
 * that began later never takes the place of an earlier one.
 * @param {unknown} fromTv
 * @param {unknown} kept
 */
export function merge(fromTv, kept) {
  const out = clean(fromTv);
  const old = clean(kept)[LIKES];
  /** @param {string | undefined} text */
  const began = (text) => {
    try {
      return Number(JSON.parse(text ?? '').since) || Infinity;
    } catch {
      return Infinity;
    }
  };
  if (old && began(old) < began(out[LIKES])) out[LIKES] = old;
  return out;
}

/**
 * Runs one script in the YouTube page that listens on this port.
 * @param {number} port
 * @param {string} script
 * @param {number} [limit]
 * @returns {Promise<string>}
 */
export async function evaluate(port, script, limit = 25000) {
  const end = Date.now() + limit;
  /** @type {Page | undefined} */
  let page;
  while (!page) {
    if (Date.now() > end) throw new Error('the app did not answer in time');
    try {
      // eslint-disable-next-line no-await-in-loop -- asks until it is there
      const answer = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(3000)
      });
      // eslint-disable-next-line no-await-in-loop -- asks until it is there
      const pages = /** @type {Page[]} */ (await answer.json());
      page = pages.find(
        (p) =>
          p.webSocketDebuggerUrl &&
          /^https:\/\/www\.youtube\.com\/tv/.test(p.url ?? '')
      );
    } catch {
      // Not listening yet.
    }
    // eslint-disable-next-line no-await-in-loop -- asks until it is there
    if (!page) await wait(500);
  }

  const address = new URL(page.webSocketDebuggerUrl ?? '');
  address.hostname = '127.0.0.1';
  address.port = String(port);
  const socket = new WebSocket(address);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('the app did not answer in time')),
        Math.max(3000, end - Date.now())
      );
      socket.addEventListener('open', () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression: script, returnByValue: true }
          })
        )
      );
      socket.addEventListener('message', ({ data }) => {
        const reply = JSON.parse(String(data));
        if (reply.id !== 1) return;
        const value = reply.result?.result?.value;
        clearTimeout(timer);
        if (typeof value === 'string') resolve(value);
        else reject(new Error('the app could not read its settings'));
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('the connection to the app failed'));
      });
    });
  } finally {
    socket.close();
  }
}

/** @returns {Promise<number>} */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Opens the inspector for as long as `act` needs it.
 * @param {string} device
 * @param {(port: number) => Promise<string>} act
 */
async function withInspector(device, act) {
  const port = await freePort();
  const cli = fileURLToPath(
    new URL(
      '../node_modules/@webos-tools/cli/bin/ares-inspect.js',
      import.meta.url
    )
  );
  const inspector = spawn(
    process.execPath,
    [cli, '--device', device, '--app', APP, '--host-port', String(port)],
    { stdio: 'ignore' }
  );
  try {
    return await act(port);
  } finally {
    inspector.kill();
  }
}

/**
 * @param {string} device
 * @param {string} file
 */
async function save(device, file) {
  let before;
  let kept;
  try {
    before = await readFile(file, 'utf8');
    kept = JSON.parse(before);
  } catch {
    // The first time, or a copy that is no use.
  }
  const entries = merge(
    JSON.parse(await withInspector(device, (port) => evaluate(port, READ))),
    kept
  );
  const count = Object.keys(entries).length;
  if (!count) {
    console.log(
      'The TV has no kids settings yet, so there is nothing to keep.'
    );
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  // The copy from last time stays beside it, in case this one is worse.
  if (before) await writeFile(file.replace(/\.json$/, '-before.json'), before);
  await writeFile(file, JSON.stringify(entries, null, 2));
  console.log(`Kept the kids settings from the TV in ${file}`);
}

/**
 * @param {string} device
 * @param {string} file
 */
async function restore(device, file) {
  let entries;
  try {
    entries = clean(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    console.log('No kept settings to put back.');
    return;
  }
  const count = await withInspector(device, (port) =>
    evaluate(port, writeScript(entries), 45000)
  );
  console.log(
    count === '0'
      ? 'The TV still has its kids settings.'
      : 'Put the kids settings back on the TV.'
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , action, device = 'tv', file = defaultFile()] = process.argv;
  try {
    if (action === 'save') await save(device, file);
    else if (action === 'restore') await restore(device, file);
    else console.log('Use: node tools/kid-settings.js save|restore [device]');
  } catch (err) {
    console.log(
      `Could not ${action === 'save' ? 'keep' : 'put back'} the kids settings: ` +
        `${err instanceof Error ? err.message : err}. If they are gone after the install, set them again in ` +
        'the Kids menu.'
    );
  }
  process.exit(0);
}
