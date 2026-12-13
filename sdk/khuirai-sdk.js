/*!
 * KhuiRai plugin SDK for HTML5 / JavaScript plugins.
 * Speaks PluginHostBridge v1 (protocol revision 1.1). No dependencies, no network.
 * MIT License — see LICENSE.
 *
 * Usage:
 *   <script src="khuirai-sdk.js"></script>
 *   <script src="app.js"></script>
 *
 *   const kr = KhuiRai.connect();
 *   kr.on('room', room => ...);
 *   kr.on('deliver', ({ envelope }) => ...);
 *   kr.ready();
 */
(function (global) {
  'use strict';

  var LIMITS = Object.freeze({
    messageBytes: 8192,        // every plugin -> host message, whole JSON string
    payloadBytes: 7168,        // payload of send/publish (the server envelope adds ~1 KB)
    receiveBytes: 262144,      // largest host -> plugin message the SDK will parse
    sendPerSecond: 5,
    publishPerSecond: 10,
    statePerSecond: 5,         // getState and putState, each
    outstanding: 8,            // concurrent requests awaiting a reply
    recipients: 64,
    earlyBuffer: 64            // host messages kept before ready()
  });
  var TYPE_RE = /^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/;
  var KINDS = ['room', 'deliver', 'reply', 'stateChanged', 'visibility', 'chat'];

  function byteLength(text) {
    return new TextEncoder().encode(text).byteLength;
  }

  // Request ids become the public envelope id of a `send`, and every client de-duplicates
  // envelopes by id — so ids must be unique across the whole room, not just this page.
  function randomTag(win) {
    var bytes = new Uint8Array(8);
    var c = win.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (c && c.getRandomValues) c.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(bytes, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
  }

  function KhuiRaiError(code, message) {
    var err = new Error(message || code);
    err.name = 'KhuiRaiError';
    err.code = code;
    return err;
  }

  function hostOriginFrom(win) {
    var raw = null;
    try { raw = new URLSearchParams(win.location.search).get('host'); } catch (e) { return null; }
    if (!raw) return null;
    try {
      var url = new URL(raw);
      return url.origin === raw ? raw : null;
    } catch (e) { return null; }
  }

  /** Picks the transport the current host provides, or null when there is no host. */
  function detectTransport(win, hostOrigin) {
    if (win.KhuiRaiHost && typeof win.KhuiRaiHost.postMessage === 'function') {
      return { name: 'android', post: function (json) { win.KhuiRaiHost.postMessage(json); } };
    }
    var handlers = win.webkit && win.webkit.messageHandlers;
    if (handlers && handlers.KhuiRaiHost && typeof handlers.KhuiRaiHost.postMessage === 'function') {
      return { name: 'ios', post: function (json) { handlers.KhuiRaiHost.postMessage(json); } };
    }
    if (hostOrigin && win.parent && win.parent !== win) {
      return { name: 'iframe', post: function (json) { win.parent.postMessage(json, hostOrigin); } };
    }
    return null;
  }

  function connect(options) {
    options = options || {};
    var win = options.window || global;
    var timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 8000;
    var hostOrigin = options.hostOrigin || hostOriginFrom(win);
    var transport = options.transport || detectTransport(win, hostOrigin);

    var listeners = {};
    var early = [];
    var isReady = false;
    var closed = false;
    var seq = 0;
    var tag = randomTag(win);       // 16 hex chars; ids stay far under the server's 64
    function nextId(prefix) { return prefix + tag + '-' + (++seq); }
    var pending = {};
    var pendingCount = 0;
    var gates = {};
    var room = null;
    var hidden = false;

    function emit(kind, data) {
      var list = listeners[kind];
      if (!list) return;
      list.slice().forEach(function (fn) {
        try { fn(data); } catch (e) { if (win.console) win.console.error('[khuirai] listener failed', e); }
      });
    }

    function permit(name, limit) {
      var now = Date.now();
      var g = gates[name];
      if (!g || now - g.start >= 1000) g = gates[name] = { start: now, count: 0 };
      return ++g.count <= limit;
    }

    function post(message) {
      if (closed) throw KhuiRaiError('closed');
      if (!transport) throw KhuiRaiError('no_host', 'No KhuiRai host. Open the plugin inside a room or the simulator.');
      message.v = 1;
      var json = JSON.stringify(message);
      if (byteLength(json) > LIMITS.messageBytes) throw KhuiRaiError('too_large', 'Message exceeds ' + LIMITS.messageBytes + ' bytes');
      transport.post(json);
    }

    function handle(message) {
      if (message.kind === 'reply') {
        var entry = pending[message.id];
        if (!entry) { if (!message.ok) emit('error', KhuiRaiError(message.error || 'request_failed')); return; }
        delete pending[message.id]; pendingCount--;
        clearTimeout(entry.timer);
        if (message.ok) entry.resolve(message);
        else entry.reject(KhuiRaiError(message.error || 'request_failed'));
        return;
      }
      if (message.kind === 'room') room = Object.freeze(message);
      if (message.kind === 'visibility') hidden = message.hidden === true;
      emit(message.kind, message);
    }

    function receive(raw) {
      if (closed || typeof raw !== 'string' || raw.length > LIMITS.receiveBytes || byteLength(raw) > LIMITS.receiveBytes) return;
      var message;
      try { message = JSON.parse(raw); } catch (e) { return; }
      if (!message || typeof message !== 'object' || message.v !== 1 || typeof message.kind !== 'string') return;
      if (KINDS.indexOf(message.kind) === -1) return;       // unknown kinds are ignored, never thrown on
      if (!isReady && message.kind !== 'reply') {
        if (early.length >= LIMITS.earlyBuffer) early.shift();
        early.push(message);
        return;
      }
      handle(message);
    }

    // Native hosts call window.KhuiRaiHostReceive(json); the web host posts a message event.
    // Only install the global for native transports: in an iframe it would be an inbound
    // path without the origin and source checks below.
    var nativeReceive = !!transport && (transport.name === 'android' || transport.name === 'ios');
    var previousReceive = win.KhuiRaiHostReceive;
    if (nativeReceive) win.KhuiRaiHostReceive = receive;
    function onMessage(event) {
      // Both checks are required: another frame on the same origin has no authority.
      if (!hostOrigin || event.source !== win.parent || event.origin !== hostOrigin) return;
      receive(event.data);
    }
    if (win.addEventListener) win.addEventListener('message', onMessage);

    function request(kind, fields, gateName, limit) {
      return new Promise(function (resolve, reject) {
        if (pendingCount >= LIMITS.outstanding) return reject(KhuiRaiError('busy'));
        if (!permit(gateName, limit)) return reject(KhuiRaiError('rate_limited'));
        var id = nextId('k');
        var message = { kind: kind, id: id };
        Object.keys(fields).forEach(function (key) { if (fields[key] !== undefined) message[key] = fields[key]; });
        try { post(message); } catch (e) { return reject(e); }
        pendingCount++;
        pending[id] = {
          resolve: resolve, reject: reject,
          timer: setTimeout(function () {
            if (!pending[id]) return;
            delete pending[id]; pendingCount--;
            reject(KhuiRaiError('timeout'));
          }, timeoutMs)
        };
      });
    }

    function checkMessage(type, payload, to) {
      if (typeof type !== 'string' || !TYPE_RE.test(type)) throw KhuiRaiError('bad_type', 'type must match ' + TYPE_RE);
      if (to !== undefined && (!Array.isArray(to) || to.length === 0 || to.length > LIMITS.recipients || to.some(function (id) { return typeof id !== 'string'; }))) {
        throw KhuiRaiError('bad_recipients');
      }
      // The host silently drops a message naming anyone outside the roster, which would
      // otherwise surface only as a timeout. A truncated roster cannot prove absence.
      if (to !== undefined && room && !room.participantsTruncated && to.some(function (id) {
        return !room.participants.some(function (p) { return p.id === id; });
      })) throw KhuiRaiError('not_in_room', 'a recipient is not in the room');
      if (payload !== undefined && byteLength(JSON.stringify(payload)) > LIMITS.payloadBytes) {
        throw KhuiRaiError('too_large', 'payload exceeds ' + LIMITS.payloadBytes + ' bytes');
      }
    }

    var client = {
      transport: transport ? transport.name : null,

      /** Register a listener: room, deliver, stateChanged, visibility, chat, error. Returns an unsubscribe function. */
      on: function (kind, fn) {
        (listeners[kind] = listeners[kind] || []).push(fn);
        return function () { listeners[kind] = (listeners[kind] || []).filter(function (f) { return f !== fn; }); };
      },

      /** Tell the host the plugin is up. Call once, after registering listeners. */
      ready: function () {
        if (isReady) return;
        isReady = true;
        post({ kind: 'ready' });
        var queued = early; early = [];
        queued.forEach(handle);
      },

      /** Server bus message. Omit `to` to broadcast; `to` = participant ids for a private message. Resolves with the server envelope. */
      send: function (type, payload, opts) {
        var to = opts && opts.to;
        try { checkMessage(type, payload, to); } catch (e) { return Promise.reject(e); }
        return request('send', { type: type, payload: payload, to: to }, 'send', LIMITS.sendPerSecond)
          .then(function (reply) { return reply.envelope; });
      },

      /** Fast unreliable message over the voice connection. No reply; failures arrive as 'error' events.
       *  The host counts publishes in flight toward its 8-request cap, so keep bursts small. */
      publish: function (type, payload, opts) {
        var to = opts && opts.to;
        checkMessage(type, payload, to);
        if (!permit('publish', LIMITS.publishPerSecond)) throw KhuiRaiError('rate_limited');
        var message = { kind: 'publish', id: nextId('p'), type: type, payload: payload };
        if (to) message.to = to;
        post(message);
      },

      /** Read the room's shared state: resolves { state, version }. */
      getState: function () {
        return request('getState', {}, 'getState', LIMITS.statePerSecond)
          .then(function (reply) { return { state: reply.state === undefined ? null : reply.state, version: reply.version }; });
      },

      /** Replace the shared state. Pass the version you last read to make the write conditional. */
      putState: function (state, version) {
        if (version !== undefined && (!Number.isSafeInteger(version) || version < 0)) return Promise.reject(KhuiRaiError('bad_version'));
        return request('putState', { state: state, version: version }, 'putState', LIMITS.statePerSecond)
          .then(function (reply) { return { state: reply.state, version: reply.version }; });
      },

      /** Lower another participant's voice for you only (0.30 – 1.0). Needs the audio.volume capability. */
      setVolume: function (userId, level) {
        if (typeof userId !== 'string' || typeof level !== 'number' || !isFinite(level)) throw KhuiRaiError('bad_volume');
        post({ kind: 'setVolume', userId: userId, level: Math.min(1, Math.max(0.3, level)) });
      },

      /** Loading progress 0..1, shown by the host before ready(). */
      progress: function (value) {
        if (isReady || typeof value !== 'number' || !(value >= 0 && value <= 1)) return;
        post({ kind: 'progress', value: value });
      },

      /** Debug line. Current hosts ignore it; useful in the simulator. Never log participant data. */
      log: function (text) { post({ kind: 'log', text: String(text).slice(0, 500) }); },

      /** Latest room snapshot (frozen), or null before the first 'room' message. */
      get room() { return room; },
      /** Your participant id in this room, or null. Do not store or transmit it outside the room. */
      get me() { return room ? room.myUserId : null; },
      /** True while the host is hiding the plugin; pause animation loops. */
      get hidden() { return hidden; },

      close: function () {
        if (closed) return;
        closed = true;
        if (win.removeEventListener) win.removeEventListener('message', onMessage);
        if (nativeReceive && win.KhuiRaiHostReceive === receive) win.KhuiRaiHostReceive = previousReceive;
        Object.keys(pending).forEach(function (id) { clearTimeout(pending[id].timer); pending[id].reject(KhuiRaiError('closed')); });
        pending = {}; pendingCount = 0; listeners = {}; early = [];
      }
    };
    return client;
  }

  global.KhuiRai = Object.freeze({ connect: connect, LIMITS: LIMITS, protocol: '1.1', sdkVersion: '0.1.0' });
})(typeof window !== 'undefined' ? window : globalThis);
