import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';
import vm from 'node:vm';
import { clean, evaluate, merge, writeScript } from '../tools/kid-settings.js';

/** A stand-in for the TV's inspector: a page list and one tiny web socket. */
async function inspector(run) {
  const server = createServer((req, res) => {
    res.end(
      JSON.stringify([
        { url: 'file:///other', webSocketDebuggerUrl: 'ws://tv:9998/other' },
        {
          url: 'https://www.youtube.com/tv#/',
          webSocketDebuggerUrl: 'ws://192.0.2.7:9998/devtools/page/1'
        }
      ])
    );
  });
  const sockets = [];
  server.on('upgrade', (req, socket) => {
    sockets.push(socket);
    const accept = createHash('sha1')
      .update(
        `${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`
      )
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
        `Connection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.on('error', () => {});
    socket.on('data', (frame) => {
      if ((frame[0] & 15) !== 1) return;
      let size = frame[1] & 127;
      let at = 2;
      if (size === 126) {
        size = frame.readUInt16BE(2);
        at = 4;
      }
      const mask = frame.subarray(at, at + 4);
      const text = Buffer.from(
        frame.subarray(at + 4, at + 4 + size).map((b, i) => b ^ mask[i % 4])
      ).toString();
      const { id, params } = JSON.parse(text);
      const value = run(params.expression);
      const body = Buffer.from(
        JSON.stringify({ id, result: { result: { value } } })
      );
      const head = Buffer.from(
        body.length < 126
          ? [129, body.length]
          : [129, 126, body.length >> 8, body.length & 255]
      );
      socket.write(Buffer.concat([head, body]));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    close() {
      for (const socket of sockets) socket.destroy();
      server.closeAllConnections();
      server.close();
    }
  };
}

function page(entries) {
  const kept = new Map(Object.entries(entries));
  let reloads = 0;
  const context = {
    localStorage: {
      getItem: (k) => kept.get(k) ?? null,
      setItem: (k, v) => kept.set(k, v)
    },
    location: { reload: () => (reloads += 1) },
    setTimeout: (fn) => fn()
  };
  return {
    kept,
    reloads: () => reloads,
    run: (script) => vm.runInNewContext(script, context)
  };
}

test('keeps only our own entries', () => {
  assert.deepEqual(clean({ 'ytaf-a': '1', token: 'x', 'ytaf-b': 2 }), {
    'ytaf-a': '1'
  });
  assert.deepEqual(clean(null), {});
});

test('puts back what is missing and leaves newer settings alone', () => {
  const tv = page({ 'ytaf-a': 'new' });
  const saved = { 'ytaf-a': 'old', 'ytaf-b': '{"403":"red"}', other: 'no' };
  assert.equal(tv.run(writeScript(saved)), '1');
  assert.deepEqual(Object.fromEntries(tv.kept), {
    'ytaf-a': 'new',
    'ytaf-b': '{"403":"red"}'
  });
  assert.equal(tv.reloads(), 1);
  assert.equal(tv.run(writeScript(saved)), '0');
  assert.equal(tv.reloads(), 1);
});

test('talks to the YouTube page through the inspector', async () => {
  const tv = page({});
  const fake = await inspector(tv.run);
  try {
    const script = writeScript({ 'ytaf-long': 'x'.repeat(400) });
    assert.equal(await evaluate(fake.port, script, 5000), '1');
    assert.equal(tv.kept.get('ytaf-long').length, 400);
  } finally {
    fake.close();
  }
});

test('gives up in time when no app answers', async () => {
  await assert.rejects(evaluate(9, '1', 600), /in time/);
});

test('the favorites that began first survive an erase, on the way out and back', () => {
  const key = 'ytaf-kid-likes';
  const list = (since, n) =>
    JSON.stringify({ since, videos: Array(n).fill(1) });
  const old = list(100, 9);
  const young = list(900, 1);

  const erased = page({ [key]: young });
  assert.equal(erased.run(writeScript({ [key]: old })), '1');
  assert.equal(erased.kept.get(key), old);
  const grown = page({ [key]: list(100, 12) });
  assert.equal(grown.run(writeScript({ [key]: old })), '0', 'the same list');
  const odd = page({ [key]: 'not a list' });
  assert.equal(odd.run(writeScript({ [key]: old })), '1');

  assert.equal(
    merge({ [key]: young, 'ytaf-a': '2' }, { [key]: old })[key],
    old
  );
  assert.equal(merge({ 'ytaf-a': '2' }, { [key]: old })[key], old);
  assert.equal(merge({ [key]: old }, { [key]: young })[key], old);
  assert.equal(
    merge({ [key]: list(100, 12) }, { [key]: old })[key],
    list(100, 12)
  );
  assert.deepEqual(merge({ 'ytaf-a': '2' }, undefined), { 'ytaf-a': '2' });
});

test('odd line marks in a title do not break the script', () => {
  const script = writeScript({ 'ytaf-a': 'x\u2028y\u2029z' });
  assert.ok(!/[\u2028\u2029]/.test(script));
  const tv = page({});
  tv.run(script);
  assert.equal(tv.kept.get('ytaf-a'), 'x\u2028y\u2029z');
});
