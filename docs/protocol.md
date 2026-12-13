# The room bridge — protocol reference

Your plugin is a web page shown inside a KhuiRai live room. It never talks to the network.
It exchanges small JSON messages with the **host** — the KhuiRai web app, or the Android or
iOS app — and the host relays them to the other people in the room.

`sdk/khuirai-sdk.js` implements everything on this page. Read this when you want to know
exactly what goes over the wire, or if you write your own adapter.

## Transport

Every message, in both directions, is one **JSON string** (not an object) holding
`{ "v": 1, "kind": "…" }` plus fields. Unknown `kind`s and unknown fields are ignored in
both directions — that is what lets the apps and your plugin update independently.

| Host | Plugin → host | Host → plugin |
|---|---|---|
| Web (iframe) | `window.parent.postMessage(json, hostOrigin)` | `message` event; accept only when `event.source === window.parent` **and** `event.origin === hostOrigin` |
| Android (WebView) | `window.KhuiRaiHost.postMessage(json)` | the host calls `window.KhuiRaiHostReceive(json)` |
| iOS (WKWebView) | `window.webkit.messageHandlers.KhuiRaiHost.postMessage(json)` | the host calls `window.KhuiRaiHostReceive(json)` |

On the web the page is loaded as `index.html?host=<origin of the app>`. `hostOrigin` is that
value. Never post with `"*"` and never accept messages without both checks.

## Plugin → host

| `kind` | Fields | Capability | What it does |
|---|---|---|---|
| `ready` | — | — | You are listening. Send once. The host then sends `room`, `visibility`, and anything it queued. |
| `send` | `id`, `type`, `payload?`, `to?` | `send` | Server-relayed message. Omit `to` to broadcast; `to` = list of participant ids for a private message. Replies with the stamped envelope. |
| `publish` | `id?`, `type`, `payload?`, `to?` | `publish` | Fast, unreliable message over the voice connection. No success reply; good for positions and cursors. |
| `getState` | `id` | `state.read` | Read the room's shared state. |
| `putState` | `id`, `state`, `version?` | `state.write` | Replace the shared state. With `version`, the write only succeeds if nobody wrote since you read that version. |
| `setVolume` | `userId`, `level` | `audio.volume` | Lower one person's voice for **you** only, 0.30–1.0. A lease: expires after 30 s, refresh every 10 s. Cannot unmute anyone. |
| `progress` | `value` (0–1) | — | Loading progress the web host shows before `ready`. Other hosts may ignore it. |
| `log` | `text` | — | Debug line. Current room hosts ignore it; the simulator shows it. Never log participant data. |

`id` is a string of at most **64** characters, and it comes back on the matching `reply`.
It is *not* the envelope id other players see. The server adds a per-sender suffix, and
for community plugins the host replaces every envelope id with an opaque per-session
token. To recognise your own message when it comes back, compare against the envelope
in the `send` reply (`await kr.send(...)` resolves with it), never against your request
id. Every client drops envelopes whose id it has already seen. The SDK generates random
request ids, which keeps retries safe.
`type` must match `^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$`. `to` holds at most 64 ids, all of them
in the current roster, or the host drops the message.

## Host → plugin

| `kind` | Fields | Meaning |
|---|---|---|
| `room` | `roomId`, `myUserId`, `myDisplayName`, `role`, `status`, `participants[]`, `participantCount?`, `participantsTruncated?` | Who is here. Sent after `ready` and again whenever it changes. |
| `deliver` | `envelope`, `rail` | A message from someone in the room. Already de-duplicated. |
| `reply` | `id`, `ok`, `envelope?`, `state?`, `version?`, `error?` | Answer to your `send` / `getState` / `putState` (and to a failed `publish`). |
| `stateChanged` | `version`, `updatedBy` | Someone wrote the shared state. Re-read it if `version` is newer than yours. |
| `visibility` | `hidden` | The person switched to the chat view. Pause animation and timers while hidden. |
| `chat` | `messageId`, `userId`, `text` | A room chat line (≤ 240 characters), if you want to show it. |

`status` is `connected` when the person's voice session is up; requests made while it is
not are refused with `not_connected`.

`role` is the person's room role, e.g. `owner`, `speaker` or `listener`. The owner is the
natural referee for anything with rules.

### A participant

```json
{ "id": "…", "displayName": "…", "role": "speaker", "spotIndex": 2,
  "state": "connected", "avatar": { "seed": "…", "recipe": { } }, "speaking": false,
  "voiceScope": "global" }
```

`id` is an **opaque participant id**: the same value appears as `envelope.from` and in
`to`. For community plugins it is scoped to this room and this activation. Every client
in the room sees the same id for a person, but it is different in another room or the
next time the plugin is started, so it can't identify anyone outside the session.
`displayName` is the stage name the person chose for live rooms. Read
[privacy.md](privacy.md) before you use either.

`voiceScope: "global"` appears only while that person is speaking on the room-wide mic.
Treat any field you don't recognise as optional.

A room with a very large audience may send only the first part of the roster
(`participantsTruncated: true`, `participantCount` = the real size).

### The envelope

```json
{ "id": "…", "plugin_id": "your-plugin", "room_id": "…", "type": "roll",
  "payload": { "faces": [3, 5] }, "from": "…", "to": null, "ts": 1797179829838 }
```

`from` is stamped by the server (for `send`) or by the host from the voice connection (for
`publish`). It cannot be forged by another plugin instance — that is why every privileged
check uses `from`, never a name inside `payload`.

`rail` says how it arrived: `sse` (server stream) or `sfu` (voice connection) for a `send`,
and `direct` for a `publish`. A broadcast `send` goes out on both rails and the first copy
wins, so it can arrive as either. Private messages always arrive as `sfu`.

### Errors in `reply.error`

| Code | Meaning |
|---|---|
| `capability` | Your plugin was not granted that capability. |
| `not_connected` | The person's voice session is down; try again after the next `room` with `status: "connected"`. |
| `busy` | Too many requests in flight or per second. |
| `request_failed` | The server refused or failed. This includes a conditional `putState` that lost a race (re-read state and re-apply) and a signed-out guest trying to `send` or `putState` (see below). |

The SDK adds local codes before anything is sent: `bad_type`, `bad_recipients`,
`not_in_room`, `too_large`, `rate_limited`, `timeout`, `no_host`, `closed`. A message that
names someone outside the roster, or has a malformed `id` or `type`, is dropped by the
host **without a reply**. The SDK checks for these first, so you get an error instead of a
timeout.

### Signed-out guests

People can listen to a room without signing in. For them, `send` and `putState` fail with
`request_failed`, **and the host shows them a sign-in prompt**. `getState` and receiving
still work. So never send or write state automatically on load or on a timer. Only do it
in response to the person's own tap, otherwise every listening guest gets a sign-in prompt
they never asked for.

## Limits

| Ceiling | Value |
|---|---|
| One plugin → host message (whole JSON string, includes `putState`) | 8 KiB |
| `send` / `publish` payload (the SDK's budget, leaving room for the envelope) | 7 KiB |
| `send`, `getState`, `putState` | 5 per second each |
| `publish` | 10 per second |
| Requests awaiting a reply | 8 |
| Recipients in `to` | 64 |
| Server message rate per person | 300 per minute |
| Shared state writes per person | 120 per minute |
| Shared state lifetime | 24 h after the last write; **not** cleared when the room closes |

Rates shape design. 5 per second is plenty for turns and taps and far too little for a
finger drag — sample continuous motion down and interpolate, or use `publish`.

Shared state is the whole truth of your plugin, and it must fit in one 8 KiB message.
Keep it compact (ids and numbers, not names or rendered text). Write `null` or an empty
board when a game ends, or the next session in the same room inherits it.

## Guarantees and non-guarantees

- **Nothing is validated for you.** `type` and `payload` are opaque. Range-check every
  payload and check that `from` was allowed to do what it claims.
- **No ordering across senders.** Two people's messages may arrive in either order.
- **No replay.** A person who was disconnected or had the plugin hidden-and-reloaded
  missed messages. Shared state is how they catch up.
- **Private messages travel only over the voice connection.** Someone whose voice session
  is down will not receive them.
- **The plugin can disappear at any time.** Low-memory phones kill WebViews. Restore from
  state on every start.
- **Your own `send` comes back to you.** Ignore deliveries where `envelope.from === me`.
- **Anyone in the room can write state.** The host doesn't know your game's roles. Decide
  what is valid when you *read* state, and keep the referee's decisions in messages from
  `from === referee` when it matters.
- **`publish` shares the host's in-flight cap.** The host refuses with `busy` once 8
  requests, publishes included, are in flight. Keep `publish` bursts small.
