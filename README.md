# KhuiRai plugin kit — HTML5 + JavaScript

Build a game or activity for [KhuiRai](https://khuirai.com) live voice rooms using plain
web technology. Everyone in the room plays together on web, Android and iOS while the
voice call keeps running underneath.

This repository is a **template**. Press **Use this template** on GitHub, or clone it, and
you have:

| Path | What it is |
|---|---|
| `sdk/khuirai-sdk.js` | The bridge to the room. One file, no dependencies, no network. |
| `plugin/` | A working starter plugin, *Shared Dice*. Edit this folder. |
| `sim/` | A simulator: one page that runs your plugin as several players in a fake room. |
| `tools/serve.mjs` | A local server that applies the production security policy to your plugin. |
| `tools/check.mjs` | The automatic pre-submission check. |
| `docs/` | [Protocol](docs/protocol.md) · [Privacy rules](docs/privacy.md) · [Submitting](docs/submitting.md) · [Review checklist](docs/review-checklist.md) |

You need a browser and Node.js 20 or newer. There is nothing to install.

## Quick start

```bash
node tools/serve.mjs
# open http://127.0.0.1:8790/sim/
```

You'll see three players. Press **Roll** in one, and the others see the dice and the shared
history. Use the buttons above each player to disconnect their voice, hide the activity, or
reload the frame. Then edit `plugin/app.js` and press **Start room** again.

```bash
npm test          # SDK and checker tests (node --test)
npm run check     # node tools/check.mjs plugin
```

## The API in one screen

```html
<script src="khuirai-sdk.js"></script>
<script src="app.js"></script>
```

```js
const kr = KhuiRai.connect();

kr.on('room', room => {               // who is here; sent on join and on every change
  // room.myUserId, room.role ('owner' | 'speaker' | 'listener'), room.status,
  // room.participants: [{ id, displayName, role, spotIndex, state, avatar, speaking }]
});

kr.on('deliver', ({ envelope }) => {  // a message from someone in the room
  if (envelope.from === kr.me) return;            // your own echo
  if (envelope.type === 'move') applyMove(envelope.payload);   // validate first!
});

kr.on('stateChanged', ({ version }) => { /* re-read if newer */ });
kr.on('visibility', ({ hidden }) => { /* pause your loop while hidden */ });
kr.on('chat', ({ userId, text }) => { /* optional: room chat lines */ });

kr.ready();                                        // once, after the listeners

// call these from a person's tap — never on load (signed-out guests get a sign-in prompt)
await kr.send('move', { x: 3 });                   // to everyone, via the server
await kr.send('hand', { cards }, { to: [id] });    // privately to one person
kr.publish('cursor', { x, y });                    // fast and unreliable, ~10/s
const { state, version } = await kr.getState();    // the room's shared state
await kr.putState(next, version);                  // conditional write
```

The mental model, in short:

- **Messages are for immediacy; state is the truth.** A late joiner or a reloaded frame
  learns the game from `getState()`. Messages that were missed are never replayed.
- **Nothing validates for you.** Check every payload, and check that `envelope.from` was
  allowed to do it.
- **The plugin never touches the network.** It talks only to the host, which relays.

Limits: 8 KiB per message (including state), 5 `send` and 10 `publish` per second. The
full reference is in [docs/protocol.md](docs/protocol.md).

## Anonymity comes first

KhuiRai is built so that people can speak without saying who they are. Plugins see only the
room's view of people, which is their chosen stage name, avatar and an opaque participant
id, and they must not collect, store, send out or correlate it. No network, no storage, no
asking who someone is. Read [docs/privacy.md](docs/privacy.md) before you design anything.

## Publishing

Rooms load plugins only from KhuiRai's own plugin hosting, after review. Each community
plugin runs on its own origin (`https://<id>.plugin.khuirai.com`) with opaque, per-session
participant ids. Build, run `tools/check.mjs`, go through the checklist, then upload a zip of
the built bundle at <https://plugin.khuirai.com> (sign in with a linked KhuiRai account),
try it in a room with friends and press **Submit for review**. The portal opens when KhuiRai
announces it. See [docs/submitting.md](docs/submitting.md).

## Building with Unity instead?

KhuiRai also has a Unity WebGL kit for 3D worlds. It uses the same bridge protocol, so
everything in `docs/protocol.md` applies to it too. Ask in an issue if you want to build with it.

---

## ภาษาไทย

ชุดเริ่มต้นสำหรับสร้างปลั๊กอิน (เกม/กิจกรรม) ในห้องคุยเสียงของ KhuiRai ด้วย HTML5 + JavaScript ล้วน
ทุกคนในห้องเล่นด้วยกันได้ทั้งบนเว็บ Android และ iOS โดยเสียงคุยยังทำงานอยู่ตลอด

**เริ่มต้น:** กด *Use this template* แล้วรัน `node tools/serve.mjs` จากนั้นเปิด
`http://127.0.0.1:8790/sim/` ตัวจำลองจะเปิดปลั๊กอินของคุณเป็นผู้เล่นหลายคนในหน้าเดียว
ให้แก้โค้ดในโฟลเดอร์ `plugin/` (ตัวอย่างคือเกมทอยลูกเต๋า)

**หลักการสำคัญ**
- ข้อความ (`send` / `publish`) ใช้ส่งเหตุการณ์ให้ทุกคนเห็นทันที ส่วนสถานะกลาง (`getState` / `putState`) คือความจริงของเกม คนที่เข้าห้องทีหลังจะอ่านจากสถานะนี้
- ทุก payload ที่ได้รับถือว่าไม่น่าเชื่อถือ ให้ตรวจค่าทุกครั้ง และตรวจว่า `envelope.from` มีสิทธิ์ทำสิ่งนั้นจริง
- ปลั๊กอินห้ามเชื่อมต่อเครือข่ายเอง ห้ามใช้ CDN, analytics หรือฟอนต์จากภายนอก ทุกอย่างต้องอยู่ในโฟลเดอร์ของปลั๊กอิน

**ความเป็นนิรนามมาก่อน** — KhuiRai ออกแบบมาให้คนพูดได้โดยไม่ต้องบอกว่าเป็นใคร
ปลั๊กอินเห็นแค่ข้อมูลในห้อง (ชื่อในห้อง อวาตาร์ และรหัสผู้เข้าร่วม) และ**ห้าม**เก็บ ส่งออก หรือเชื่อมโยงข้อมูลเหล่านี้
ห้ามใช้ `localStorage`/คุกกี้ ห้ามถามชื่อจริงหรือช่องทางติดต่อ อ่านรายละเอียดที่ [docs/privacy.md](docs/privacy.md)

**การเผยแพร่** — ห้องจะโหลดปลั๊กอินจากเซิร์ฟเวอร์ปลั๊กอินของ KhuiRai เท่านั้น (ใช้ GitHub Pages หรือเว็บของตัวเองไม่ได้)
ให้รัน `node tools/check.mjs` ทดสอบตาม [รายการตรวจ](docs/review-checklist.md) แล้วอัปโหลดไฟล์ zip ของบันเดิลที่บิลด์แล้วที่
<https://plugin.khuirai.com> (ล็อกอินด้วยบัญชี KhuiRai ที่ผูกไว้) ลองเล่นในห้องทดลองกับเพื่อน แล้วกด **Submit for review**
ปลั๊กอินที่ผ่านการตรวจจะรันที่ `https://<id>.plugin.khuirai.com` พอร์ทัลจะเปิดเมื่อ KhuiRai ประกาศ ดูขั้นตอนที่ [docs/submitting.md](docs/submitting.md)

## License

MIT — see [LICENSE](LICENSE).
