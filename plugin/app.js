// Shared Dice — the starter plugin. Read this file top to bottom; it shows every pattern
// a multiplayer room plugin needs:
//   1. messages are for immediacy (everyone sees a roll at once),
//   2. shared state is the truth (a late joiner or a reloaded frame reads the history),
//   3. every incoming payload is untrusted and range-checked,
//   4. identity stays inside the room: participant ids are used only to address people and
//      to look names up in the live roster. They are never logged, and never written into
//      shared state, which outlives the session by 24 hours.
(function () {
  'use strict';

  var STRINGS = {
    th: { title: 'ลูกเต๋ากลางวง', connecting: 'กำลังเชื่อมต่อห้อง…', ready: '{n} คนในห้อง', roll: 'ทอยลูกเต๋า',
          clear: 'ล้างประวัติ', history: 'ประวัติ', rolled: '{name} ทอยได้ {total}', entry: 'ได้ {total}', someone: 'ผู้ที่ออกไปแล้ว',
          offline: 'ยังไม่ได้เชื่อมต่อเสียง — ทอยไม่ได้ชั่วคราว', noHost: 'เปิดในห้อง KhuiRai หรือในตัวจำลอง (sim/)' },
    en: { title: 'Shared Dice', connecting: 'Connecting to the room…', ready: '{n} in the room', roll: 'Roll',
          clear: 'Clear history', history: 'History', rolled: '{name} rolled {total}', entry: 'Rolled {total}', someone: 'someone who left',
          offline: 'Voice is not connected — rolling is paused', noHost: 'Open inside a KhuiRai room or the simulator (sim/)' }
  };
  var lang = /^th\b/i.test(navigator.language || 'th') ? 'th' : 'en';
  function t(key, vars) {
    return (STRINGS[lang][key] || key).replace(/\{(\w+)\}/g, function (_, k) { return vars && vars[k] != null ? vars[k] : ''; });
  }
  document.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.dataset.i18n); });

  var HISTORY_MAX = 20;          // keeps the state blob far under the 8 KB message limit
  var DICE = 2;
  var $ = function (id) { return document.getElementById(id); };

  var kr = KhuiRai.connect();
  var history = [];              // [{ faces, ts }] — deliberately no record of who rolled
  var version;                   // last state version we read

  // ---- rendering ------------------------------------------------------------------------
  function nameOf(id) {
    // Resolve names from the live roster at render time. Never copy display names into
    // state: people rename, and a stored name outlives the person's presence in the room.
    var room = kr.room;
    var p = room && room.participants.filter(function (x) { return x.id === id; })[0];
    return p ? p.displayName : t('someone');
  }
  function renderDice(faces, animate) {
    var box = $('dice');
    box.textContent = '';
    faces.forEach(function (face) {
      var d = document.createElement('div');
      d.className = 'die' + (animate && !kr.hidden ? ' spin' : '');
      d.textContent = String(face);
      box.appendChild(d);
    });
  }
  function renderHistory() {
    var list = $('history');
    list.textContent = '';
    history.slice().reverse().forEach(function (entry) {
      var li = document.createElement('li');
      li.textContent = t('entry', { total: sum(entry.faces) }) + ' (' + entry.faces.join(' + ') + ')';
      list.appendChild(li);   // textContent, never innerHTML: names and payloads are user input
    });
  }
  function renderRoom() {
    var room = kr.room;
    if (!room) return;
    var connected = room.status === 'connected';
    $('status').textContent = connected ? t('ready', { n: room.participantCount || room.participants.length }) : t('offline');
    $('roll').disabled = !connected;
    $('clear').hidden = room.role !== 'owner';
    renderHistory();
  }

  // ---- validation: everything from the bus is hostile until proven otherwise -------------
  function sum(faces) { return faces.reduce(function (a, b) { return a + b; }, 0); }
  function validFaces(faces) {
    return Array.isArray(faces) && faces.length === DICE &&
      faces.every(function (f) { return Number.isInteger(f) && f >= 1 && f <= 6; });
  }
  function validHistory(value) {
    return Array.isArray(value) && value.length <= HISTORY_MAX && value.every(function (e) {
      return e && validFaces(e.faces) && Number.isFinite(e.ts);
    });
  }
  function isParticipant(id) {
    var room = kr.room;
    return !!room && room.participants.some(function (p) { return p.id === id; });
  }
  function isOwner(id) {
    var room = kr.room;
    return !!room && room.participants.some(function (p) { return p.id === id && p.role === 'owner'; });
  }

  // ---- shared state ---------------------------------------------------------------------
  function readState() {
    return kr.getState().then(function (s) {
      version = s.version;
      history = validHistory(s.state && s.state.history) ? s.state.history : [];
      renderHistory();
      if (history.length) renderDice(history[history.length - 1].faces, false);
    }).catch(function (err) { kr.log('getState failed: ' + err.code); });
  }

  // Conditional write: if someone else wrote first the host rejects, we re-read and re-apply.
  function appendToState(entry, attempt) {
    var next = history.concat([entry]).slice(-HISTORY_MAX);
    return kr.putState({ history: next }, version).then(function (s) {
      version = s.version;
      history = next;
      renderHistory();
    }).catch(function () {
      if ((attempt || 0) >= 2) return;
      return readState().then(function () { return appendToState(entry, (attempt || 0) + 1); });
    });
  }

  // ---- actions --------------------------------------------------------------------------
  function roll() {
    var bytes = new Uint8Array(DICE);
    crypto.getRandomValues(bytes);
    var faces = Array.prototype.map.call(bytes, function (b) { return (b % 6) + 1; });
    renderDice(faces, true);
    $('last').textContent = t('rolled', { name: nameOf(kr.me), total: sum(faces) });
    var entry = { faces: faces, ts: Date.now() };
    // 1. Tell everyone now (server bus, sender id stamped by the server).
    kr.send('roll', { faces: faces }).catch(function (err) { kr.log('send failed: ' + err.code); });
    // 2. Record it as the truth.
    appendToState(entry);
  }
  function clearHistory() {
    if (!kr.room || kr.room.role !== 'owner') return;
    // Owner-only in the UI; the host lets any participant write state, so this is courtesy, not security.
    kr.putState({ history: [] }).then(function (s) { version = s.version; history = []; renderHistory(); })
      .catch(function (err) { kr.log('clear failed: ' + err.code); });
    kr.send('cleared', {}).catch(function () {});
  }
  $('roll').addEventListener('click', roll);
  $('clear').addEventListener('click', clearHistory);

  // ---- host events ----------------------------------------------------------------------
  // Read state whenever the voice session becomes connected: on join (late joiners learn the
  // board here) and after every reconnect, since messages sent meanwhile are never replayed.
  // Requests made while not connected are refused, so reading earlier would just fail.
  var wasConnected = false;
  kr.on('room', function (room) {
    renderRoom();
    var connected = room.status === 'connected';
    if (connected && !wasConnected) readState();
    wasConnected = connected;
  });

  kr.on('deliver', function (msg) {
    var e = msg.envelope;
    if (!e || e.from === kr.me || !isParticipant(e.from)) return;   // own echo, or not in the room
    if (e.type === 'roll' && e.payload && validFaces(e.payload.faces)) {
      renderDice(e.payload.faces, true);
      $('last').textContent = t('rolled', { name: nameOf(e.from), total: sum(e.payload.faces) });
    } else if (e.type === 'cleared' && isOwner(e.from)) {
      readState();
    }
    // Unknown types are ignored, never thrown on.
  });

  kr.on('stateChanged', function (msg) {
    if (version === undefined || msg.version > version) readState();
  });

  kr.on('visibility', function () { /* nothing runs per frame here; a game loop would pause */ });

  if (!kr.transport) {
    $('status').textContent = t('noHost');
    return;
  }
  kr.ready();
})();
