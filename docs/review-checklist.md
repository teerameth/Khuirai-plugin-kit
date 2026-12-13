# Review checklist

Reviewers use this list. Run through it yourself before you submit.

## Automatic

- [ ] `node tools/check.mjs <bundle>` reports no errors.
- [ ] The browser console in the simulator shows no security-policy violations and no
      uncaught errors.

## Privacy ([privacy.md](privacy.md))

- [ ] No network access, no storage, no third-party code that phones home.
- [ ] Participant ids appear only in messages, to address people. Shared state holds no ids,
      or is reset as soon as the game ends.
- [ ] Display names are looked up from the roster when rendering, not stored.
- [ ] Nothing asks for or rewards revealing real-world identity.
- [ ] Secret information goes with `to`, never in a broadcast.
- [ ] `kr.log()` never carries names, ids, chat text or payloads.

## Correctness in a real room

- [ ] Calls `ready()` once, after registering listeners.
- [ ] Reads shared state whenever `status` becomes `connected` (on join and after a reconnect),
      so a late joiner sees the current game.
- [ ] Never sends or writes on load or on a timer — only after a person's tap. Signed-out
      guests otherwise get a sign-in prompt.
- [ ] Re-reads state on `stateChanged` when the version is newer.
- [ ] Conditional `putState` (with `version`) for anything several people can change, with
      re-read and retry when it fails.
- [ ] Every incoming payload is type- and range-checked. Unknown `type`s are ignored.
- [ ] Privileged actions (dealing, resetting, ending a round) check `envelope.from` against
      the roster role or the game's referee.
- [ ] Own echoes are ignored (`envelope.from === kr.me`).
- [ ] Stays under the rates (5/s `send`, 10/s `publish`) with a local limit, not by luck.
- [ ] Keeps working when someone leaves mid-game, when the owner changes, and when the
      plugin's frame is reloaded.
- [ ] Clears or resets its state when a game ends.
- [ ] Shows a sensible message when `status` isn't `connected`.

## Phone quality

- [ ] Usable at 320 px wide and in landscape. Touch targets are at least 44 px.
- [ ] Works with Thai text, using a system font stack that includes Thai.
- [ ] Pauses animation loops while `hidden` is true, so it costs nothing while people chat.
- [ ] Respects `prefers-reduced-motion`.
- [ ] No sound plays without a tap, and sound stays quiet under the voice call.
- [ ] Loads in a few seconds on mobile data; reports `progress()` if it takes longer.

## Content

- [ ] Suitable for a general community app; no hate, sexual content or harassment mechanics.
- [ ] No gambling for anything of real-world value, and no imitation of real-money betting.
- [ ] No ads, external links or promotion.
- [ ] All bundled assets are yours or properly licensed; credits are listed in the source
      repository.
