import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../sdk/khuirai-sdk.js', import.meta.url), 'utf8');
const HOST = 'https://app.example';

/** A fake window: the plugin page inside an iframe, with its parent recording posts. */
function iframeWindow({ host = HOST } = {}) {
  const posted = [];
  const handlers = [];
  const parent = { postMessage: (json, origin) => posted.push({ json: JSON.parse(json), origin }) };
  const win = {
    location: { search: host ? `?host=${encodeURIComponent(host)}` : '' },
    parent,
    addEventListener: (name, fn) => { if (name === 'message') handlers.push(fn); },
    removeEventListener: () => {},
    console,
    crypto: globalThis.crypto,
  };
  const context = vm.createContext({ window: win, URL, URLSearchParams, TextEncoder, setTimeout, clearTimeout, Date, JSON, Promise, Number, Math, Object, Array, Error, String, isFinite, globalThis: win });
  vm.runInContext(SOURCE, context);
  win.KhuiRai = context.window.KhuiRai;
  const fromHost = (message, { origin = host, source = parent } = {}) =>
    handlers.forEach(fn => fn({ origin, source, data: typeof message === 'string' ? message : JSON.stringify({ v: 1, ...message }) }));
  return { win, posted, fromHost, sdk: context.window.KhuiRai };
}

const ROOM = { kind: 'room', roomId: 'r1', myUserId: 'me', myDisplayName: 'Me', role: 'owner', status: 'connected', participants: [{ id: 'me' }, { id: 'p2' }] };

test('ready posts {v:1, kind:"ready"} to the host origin only', () => {
  const { sdk, posted } = iframeWindow();
  const kr = sdk.connect();
  assert.equal(kr.transport, 'iframe');
  kr.ready();
  assert.deepEqual(posted, [{ json: { kind: 'ready', v: 1 }, origin: HOST }]);
});

test('no host query parameter means no iframe transport', () => {
  const { sdk } = iframeWindow({ host: null });
  const kr = sdk.connect();
  assert.equal(kr.transport, null);
  assert.throws(() => kr.ready(), { code: 'no_host' });
});

test('buffers early host messages until ready(), then delivers in order', () => {
  const { sdk, fromHost } = iframeWindow();
  const kr = sdk.connect();
  const seen = [];
  kr.on('room', m => seen.push(m.kind));
  kr.on('visibility', m => seen.push(m.kind));
  fromHost(ROOM);
  fromHost({ kind: 'visibility', hidden: true });
  assert.deepEqual(seen, []);
  kr.ready();
  assert.deepEqual(seen, ['room', 'visibility']);
  assert.equal(kr.me, 'me');
  assert.equal(kr.hidden, true);
});

test('ignores foreign origin, foreign source, wrong version and unknown kinds', () => {
  const { sdk, fromHost } = iframeWindow();
  const kr = sdk.connect();
  kr.ready();
  let rooms = 0;
  kr.on('room', () => rooms++);
  fromHost(ROOM, { origin: 'https://evil.example' });
  fromHost(ROOM, { source: {} });
  fromHost(JSON.stringify({ ...ROOM, v: 2 }));
  fromHost({ kind: 'surprise' });
  fromHost('not json');
  assert.equal(rooms, 0);
  fromHost(ROOM);
  assert.equal(rooms, 1);
});

test('send resolves with the envelope from the matching reply', async () => {
  const { sdk, posted, fromHost } = iframeWindow();
  const kr = sdk.connect();
  kr.ready();
  const promise = kr.send('roll', { value: 4 });
  const out = posted.at(-1).json;
  assert.equal(out.kind, 'send');
  assert.equal(out.type, 'roll');
  fromHost({ kind: 'reply', id: out.id, ok: true, envelope: { id: 'e1', type: 'roll' } });
  assert.deepEqual(await promise, { id: 'e1', type: 'roll' });
});

test('rejects bad type and oversize payload before posting', async () => {
  const { sdk, posted } = iframeWindow();
  const kr = sdk.connect();
  kr.ready();
  const before = posted.length;
  await assert.rejects(kr.send('1bad', {}), { code: 'bad_type' });
  await assert.rejects(kr.send('ok', { blob: 'x'.repeat(8000) }), { code: 'too_large' });
  assert.throws(() => kr.publish('ok', { blob: 'x'.repeat(8000) }), { code: 'too_large' });
  assert.equal(posted.length, before);
});

test('rpc timeout rejects and frees the outstanding slot', async () => {
  const { sdk } = iframeWindow();
  const kr = sdk.connect({ timeoutMs: 20 });
  kr.ready();
  await assert.rejects(kr.getState(), { code: 'timeout' });
});

test('local send gate allows 5 per second', async () => {
  const { sdk } = iframeWindow();
  const kr = sdk.connect({ timeoutMs: 50 });
  kr.ready();
  const results = await Promise.allSettled(Array.from({ length: 6 }, () => kr.send('t', 1)));
  assert.equal(results.filter(r => r.reason?.code === 'rate_limited').length, 1);
});

test('putState error surfaces so the plugin can re-read', async () => {
  const { sdk, posted, fromHost } = iframeWindow();
  const kr = sdk.connect();
  kr.ready();
  const promise = kr.putState({ a: 1 }, 3);
  const out = posted.at(-1).json;
  assert.equal(out.version, 3);
  fromHost({ kind: 'reply', id: out.id, ok: false, error: 'request_failed' });
  await assert.rejects(promise, { code: 'request_failed' });
});

test('setVolume clamps to 0.30–1.0', () => {
  const { sdk, posted } = iframeWindow();
  const kr = sdk.connect();
  kr.ready();
  kr.setVolume('p2', 0.01);
  assert.equal(posted.at(-1).json.level, 0.3);
});

test('android transport: KhuiRaiHost.postMessage + KhuiRaiHostReceive', () => {
  const sent = [];
  const win = { location: { search: '' }, KhuiRaiHost: { postMessage: j => sent.push(JSON.parse(j)) }, console };
  const context = vm.createContext({ window: win, URL, URLSearchParams, TextEncoder, setTimeout, clearTimeout, Date, JSON, Promise, Number, Math, Object, Array, Error, String, isFinite, globalThis: win });
  vm.runInContext(SOURCE, context);
  const kr = win.KhuiRai.connect();
  assert.equal(kr.transport, 'android');
  let room = null;
  kr.on('room', m => { room = m; });
  kr.ready();
  win.KhuiRaiHostReceive(JSON.stringify({ v: 1, ...ROOM }));
  assert.equal(sent[0].kind, 'ready');
  assert.equal(room.roomId, 'r1');
});

test('request ids are unique across clients (they become room-wide envelope ids)', () => {
  const a = iframeWindow(), b = iframeWindow();
  const ka = a.sdk.connect(), kb = b.sdk.connect();
  ka.ready(); kb.ready();
  ka.send('t', 1).catch(() => {}); kb.send('t', 1).catch(() => {});
  const ida = a.posted.at(-1).json.id, idb = b.posted.at(-1).json.id;
  assert.notEqual(ida, idb);
  assert.ok(ida.length <= 64);
});

test('iframe mode does not expose the unchecked native receive hook', () => {
  const { sdk, win } = iframeWindow();
  sdk.connect();
  assert.equal(win.KhuiRaiHostReceive, undefined);
});

test('send to someone outside the roster fails fast instead of timing out', async () => {
  const { sdk, fromHost, posted } = iframeWindow();
  const kr = sdk.connect();
  kr.ready();
  fromHost(ROOM);
  const before = posted.length;
  await assert.rejects(kr.send('t', 1, { to: ['gone'] }), { code: 'not_in_room' });
  assert.equal(posted.length, before);
  kr.send('t', 1, { to: ['p2'] }).catch(() => {});
  assert.equal(posted.length, before + 1);
});
