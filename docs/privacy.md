# Privacy rules for plugins

KhuiRai's feed is anonymous. You can't trace a post or comment to its author, or link one
person's posts across threads. Live rooms are different: people choose a stage name and are
recognisable *inside the room*. A plugin runs inside a room, so it sees the room's view of
people, and nothing more.

Your plugin must keep it that way. A plugin that breaks these rules is rejected, or removed
if it is already live.

## What a plugin can see

| Data | What it is | Rule |
|---|---|---|
| `participants[].id`, `myUserId`, `envelope.from` | an opaque participant id, scoped to this room and this activation | Use it only to address messages and to look people up in the **current** roster. It changes between rooms and activations, but it still points at a real person in this session, so treat it as personal data. |
| `displayName`, `myDisplayName` | the person's chosen stage name | Show it; don't store it. Look it up from the roster each time you render, because people rename. |
| `avatar` | public avatar seed and recipe | Use it to draw the person; don't use it to identify them. |
| `role`, `spotIndex`, `state`, `speaking` | room presence | Use for gameplay only. |
| `chat` | room chat lines already shown in the room | Display only; don't analyse, score or keep transcripts. |

A plugin never receives account data, sign-in tokens, e-mail, phone, location, microphone
audio, the person's feed activity, or anything from outside the room.

## The rules

1. **No network.** Load only your own bundled files. Don't use analytics, ads, trackers,
   CDNs, web fonts, remote images, `fetch` to anywhere else, WebSockets or beacons. The
   bundle's security policy blocks these in production anyway (`connect-src 'self'`). The
   rule exists so reviewers don't have to wonder.
2. **No persistent storage.** Don't use `localStorage`, `sessionStorage`, IndexedDB,
   cookies or Cache Storage. Every plugin is served from the same origin, so anything
   stored is readable by every other plugin. Keep data in room state, which expires after
   24 hours.
3. **Ids stay in the room.** Only put participant ids in messages, and only to address
   people or to say who did something just now. Avoid them in shared state, which outlives
   the session by 24 hours and can be read by whoever joins the room later. Store seat
   numbers or nothing instead, and reset state when a game ends. Don't derive anything
   from them, hash them into "user keys", or try to recognise a person across rooms.
4. **Never ask who someone is.** Don't ask for real names, contact details, social
   handles, school, workplace or photos. Don't build features that work better when people
   reveal them (for example "share your Instagram for bonus points").
5. **No profiling.** Don't score, rank or label people by anything other than gameplay
   inside the current session. Leaderboards reset when the session ends.
6. **No hidden channels.** Don't encode data in images, timing, URLs or text that people
   would copy out of the room.
7. **Private means private.** Use `to` for anything only one person should see (a hand of
   cards, a secret word). Never broadcast it "hidden" in a payload: every client in the room
   receives broadcasts, and anyone can read them in developer tools.
8. **Untrusted input.** Treat every payload and chat line as hostile. Render text with
   `textContent`, never `innerHTML`.
9. **No real value.** Plugins can't touch coins, diamonds or payments, and must not
   simulate wagering for anything of real-world value.
10. **Stay in your frame.** Don't navigate the page, open windows, or touch `parent` or
   `top` beyond the SDK's `postMessage`. Plugins share one origin, so don't reach into other
   frames either.

`node tools/check.mjs` catches the common mechanical cases of rules 1, 2, 8 and 10. It is
a pattern scan, not a proof, so a person reviews the source for all of them.

## Why your own logs matter too

Room hosts currently ignore `kr.log()`, but don't count on that staying true; the
simulator shows every line. Never log names, ids, chat text, or payloads that contain them.
Log event names and error codes.
