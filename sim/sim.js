// Local stand-in for the KhuiRai room host. It frames your plugin once per player and applies
// the same rules the real web host applies (khuirai web: host-bridge.ts): origin + source checks,
// capabilities, 8 KiB messages, per-second gates, conditional state, roster-checked recipients.
// It is a development tool only — it has no network, no accounts and no real identities.
(function () {
  'use strict';

  var CAPS = ['send', 'publish', 'state.read', 'state.write', 'audio.volume'];
  var KIND_CAP = { send: 'send', publish: 'publish', getState: 'state.read', putState: 'state.write', setVolume: 'audio.volume' };
  var MAX = 8192;
  var TYPE_RE = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/;
  var ROOM_ID = 'sim-room';
  var PLUGIN_ID = 'dev-plugin';
  var $ = function (id) { return document.getElementById(id); };
  var bytes = function (s) { return new TextEncoder().encode(s).byteLength; };
  var randomId = function (prefix) { return prefix + Math.random().toString(36).slice(2, 10); };

  // Production frames the plugin from another origin; so does the simulator, when served by
  // tools/serve.mjs (sim on 127.0.0.1, plugins on localhost, same port).
  var PLUGIN_ORIGIN = location.hostname === '127.0.0.1' ? 'http://localhost:' + location.port : location.origin;
  if (PLUGIN_ORIGIN === location.origin) {
    console.warn('Simulator and plugin share an origin: cross-origin mistakes will not show. Open http://127.0.0.1:<port>/sim/ via tools/serve.mjs.');
  }
  var players = [];
  var shared = { state: null, version: 0 };
  var envSeq = 0;

  $('caps').innerHTML = CAPS.map(function (c) {
    return '<label><input type="checkbox" value="' + c + '" checked> ' + c + '</label>';
  }).join('');
  function granted() {
    return Array.prototype.filter.call($('caps').querySelectorAll('input'), function (i) { return i.checked; })
      .map(function (i) { return i.value; });
  }

  function log(text, warn) {
    var li = document.createElement('li');
    li.textContent = new Date().toISOString().slice(11, 23) + '  ' + text;
    if (warn) li.className = 'warn';
    $('log').appendChild(li);
    li.scrollIntoView({ block: 'nearest' });
  }
  function later(fn) { setTimeout(fn, 40 + Math.random() * 110); }

  function roster() {
    return players.map(function (p) {
      return { id: p.id, displayName: p.name, role: p.role, spotIndex: p.index, state: p.connected ? 'connected' : 'reconnecting',
        avatar: null, speaking: false };
    });
  }
  function post(p, message) {
    if (!p.frame.contentWindow) return;
    message.v = 1;
    p.frame.contentWindow.postMessage(JSON.stringify(message), PLUGIN_ORIGIN);
  }
  function emit(p, message) {
    if (p.ready) post(p, message);
    else { if (p.queue.length === 64) p.queue.shift(); p.queue.push(message); }
  }
  function roomFor(p) {
    return { kind: 'room', roomId: ROOM_ID, myUserId: p.id, myDisplayName: p.name, role: p.role,
      status: p.connected ? 'connected' : 'reconnecting', participants: roster() };
  }
  function broadcastRoom() { players.forEach(function (p) { if (p.ready) post(p, roomFor(p)); }); }
  function reply(p, id, ok, fields) {
    var m = { kind: 'reply', id: typeof id === 'string' ? id : '', ok: ok };
    Object.keys(fields || {}).forEach(function (k) { m[k] = fields[k]; });
    later(function () { post(p, m); });
  }
  function permit(p, name, limit) {
    var now = Date.now(), g = p.gates[name];
    if (!g || now - g.start >= 1000) g = p.gates[name] = { start: now, count: 0 };
    return ++g.count <= limit;
  }
  function deliverTo(targets, envelope, rail) {
    targets.forEach(function (q) {
      if (envelope.to && envelope.to.indexOf(q.id) === -1) return;
      later(function () {
        // Hosts drop envelopes whose id they have already seen — exactly as production does,
        // so a plugin that reuses message ids loses messages here too.
        if (q.seen[envelope.id]) return log('   ' + q.name + ' dropped duplicate envelope id ' + envelope.id, true);
        q.seen[envelope.id] = true;
        var r = typeof rail === 'function' ? rail() : rail;
        emit(q, { kind: 'deliver', envelope: envelope, rail: r });
      });
    });
  }

  function onPluginMessage(p, raw) {
    if (typeof raw !== 'string' || bytes(raw) > MAX) return log(p.name + ' ✗ dropped: not a string or over 8 KiB', true);
    var m;
    try { m = JSON.parse(raw); } catch (e) { return log(p.name + ' ✗ dropped: invalid JSON', true); }
    if (!m || m.v !== 1 || typeof m.kind !== 'string') return log(p.name + ' ✗ dropped: missing v:1 / kind', true);
    log(p.name + ' → ' + raw.slice(0, 200));

    if (m.kind === 'progress' || m.kind === 'log' || m.kind === 'error') return;
    if (m.kind === 'ready') {
      if (p.ready) return;
      p.ready = true;
      post(p, roomFor(p));
      post(p, { kind: 'visibility', hidden: p.hidden });
      p.queue.forEach(function (q) { post(p, q); }); p.queue = [];
      return;
    }
    if (!p.ready) return;
    var cap = KIND_CAP[m.kind];
    if (!cap) return;                                       // unknown kinds are ignored
    if (granted().indexOf(cap) === -1) return reply(p, m.id, false, { error: 'capability' });
    if (!p.connected) return reply(p, m.id, false, { error: 'not_connected' });
    if (m.kind === 'setVolume') {
      var target = players.filter(function (q) { return q.id === m.userId; })[0];
      if (!target || target === p || typeof m.level !== 'number' || !isFinite(m.level)) return log(p.name + ' ✗ setVolume ignored: self, unknown id or bad level', true);
      return log('   ' + p.name + ' hears ' + target.name + ' at ' + Math.round(Math.min(1, Math.max(0.3, m.level)) * 100) + '% for 30 s');
    }
    if (!permit(p, m.kind, m.kind === 'publish' ? 10 : 5)) return reply(p, m.id, false, { error: 'busy' });
    if (m.kind !== 'publish' && (typeof m.id !== 'string' || !m.id || m.id.length > 128)) return log(p.name + ' ✗ dropped: bad id', true);
    var ids = players.map(function (q) { return q.id; });
    if (m.to !== undefined && (!Array.isArray(m.to) || m.to.length > 64 || m.to.some(function (id) { return ids.indexOf(id) === -1; }))) {
      return log(p.name + ' ✗ dropped: `to` names someone not in the room', true);
    }
    if ((m.kind === 'send' || m.kind === 'publish') && (typeof m.type !== 'string' || !TYPE_RE.test(m.type))) {
      return log(p.name + ' ✗ dropped: bad type', true);
    }

    if (m.kind === 'send' || m.kind === 'publish') {
      // Like production: the server suffixes a per-sender tag to a client id, and the host
      // gives community plugins an opaque token instead. A plugin must use the reply's
      // envelope, never its own request id, to recognise its message.
      var envelope = { id: (m.kind === 'send' ? m.id : (m.id || 'pub-' + (++envSeq))) + '.' + p.tag, plugin_id: PLUGIN_ID, room_id: ROOM_ID, type: m.type, payload: m.payload,
        from: p.id, to: m.to || null, ts: Date.now() };
      if (m.kind === 'send') {
        reply(p, m.id, true, { envelope: envelope });
        // Private messages travel only over the media channel; disconnected players miss them.
        var targets = players.filter(function (q) { return m.to ? q.connected : true; });
        // Broadcasts go out on both rails in production and the first copy wins.
        deliverTo(targets, envelope, m.to ? 'sfu' : function () { return Math.random() < 0.5 ? 'sfu' : 'sse'; });
      } else {
        deliverTo(players.filter(function (q) { return q !== p && q.connected; }), envelope, 'direct');
      }
      return;
    }
    if (m.kind === 'getState') return reply(p, m.id, true, { state: shared.state, version: shared.version });
    if (m.kind === 'putState') {
      if (m.version !== undefined && m.version !== shared.version) {
        log('   putState conflict: ' + p.name + ' wrote against v' + m.version + ', current v' + shared.version, true);
        return reply(p, m.id, false, { error: 'request_failed' });
      }
      shared = { state: m.state === undefined ? null : m.state, version: shared.version + 1 };
      reply(p, m.id, true, { state: shared.state, version: shared.version });
      players.forEach(function (q) { later(function () { emit(q, { kind: 'stateChanged', version: shared.version, updatedBy: p.id }); }); });
    }
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== PLUGIN_ORIGIN) return;
    var p = players.filter(function (x) { return x.frame.contentWindow === event.source; })[0];
    if (p) onPluginMessage(p, event.data);
  });

  function playerCard(p) {
    var card = document.createElement('div');
    card.className = 'player ' + $('size').value;
    var head = document.createElement('header');
    var title = document.createElement('strong'); title.textContent = p.name + ' · ' + p.role;
    var conn = document.createElement('button'); conn.type = 'button';
    var vis = document.createElement('button'); vis.type = 'button';
    var reload = document.createElement('button'); reload.type = 'button'; reload.textContent = 'Reload frame';
    function paint() {
      conn.textContent = p.connected ? 'Disconnect voice' : 'Reconnect voice';
      vis.textContent = p.hidden ? 'Show activity' : 'Hide activity (chat view)';
      card.classList.toggle('hidden', p.hidden);
    }
    conn.onclick = function () { p.connected = !p.connected; paint(); broadcastRoom(); };
    vis.onclick = function () { p.hidden = !p.hidden; paint(); if (p.ready) post(p, { kind: 'visibility', hidden: p.hidden }); };
    reload.onclick = function () { p.ready = false; p.queue = []; p.seen = {}; p.frame.src = p.frame.src; };
    head.append(title, conn, vis, reload);
    card.append(head, p.frame);
    paint();
    return card;
  }

  function start() {
    players = [];
    shared = { state: null, version: 0 };
    $('players').textContent = '';
    $('log').textContent = '';
    var count = Math.max(1, Math.min(8, parseInt($('count').value, 10) || 1));
    var url = new URL($('path').value, PLUGIN_ORIGIN + location.pathname);
    url.searchParams.set('host', location.origin);
    for (var i = 0; i < count; i++) {
      var frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
      frame.setAttribute('allow', "microphone 'none'; camera 'none'; geolocation 'none'; payment 'none'");
      frame.referrerPolicy = 'no-referrer';
      frame.src = url.href;
      players.push({ id: randomId('sim-'), name: 'Player ' + (i + 1), role: i === 0 ? 'owner' : (i < 3 ? 'speaker' : 'listener'),
        index: i, frame: frame, ready: false, queue: [], connected: true, hidden: false, gates: {}, seen: {},
        tag: randomId('').slice(0, 8) });
    }
    players.forEach(function (p) { $('players').appendChild(playerCard(p)); });
    $('chatFrom').innerHTML = players.map(function (p, i) { return '<option value="' + i + '">' + p.name + '</option>'; }).join('');
    log('room started with ' + count + ' players; plugin at ' + url.pathname);
  }

  $('start').onclick = start;
  $('chatSend').onclick = function () {
    var from = players[parseInt($('chatFrom').value, 10)];
    var text = $('chatText').value.trim();
    if (!from || !text) return;
    var message = { kind: 'chat', messageId: randomId('msg-'), userId: from.id, text: Array.from(text).slice(0, 240).join('') };
    players.forEach(function (p) { if (p.ready && p.connected) later(function () { post(p, message); }); });
    $('chatText').value = '';
  };
  $('resetState').onclick = function () {
    shared = { state: null, version: shared.version + 1 };
    players.forEach(function (p) { emit(p, { kind: 'stateChanged', version: shared.version, updatedBy: null }); });
    log('shared state cleared by the simulator');
  };
  start();
})();
