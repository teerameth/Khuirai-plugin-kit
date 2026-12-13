# Getting your plugin into KhuiRai rooms

Rooms only load plugins from KhuiRai's own plugin hosting, and every community plugin runs
on its **own origin**, `https://<id>.plugin.khuirai.com`, so no plugin can see another's
data. Its storage is wiped on every load. A plugin hosted anywhere else, such as GitHub
Pages or your own server, can't be opened in a room. Every version a room runs has been
reviewed, is immutable, and is served under a strict security policy.

The path is: **build here → check → upload to the portal → try it with friends → submit for
review → KhuiRai publishes it.**

> The portal at <https://plugin.khuirai.com> opens when KhuiRai announces it. Until then you
> can build and test everything in this kit.

## 1. Fill in `khuirai-plugin.json`

```json
{
  "id": "shared-dice",
  "name": "ลูกเต๋ากลางวง · Shared Dice",
  "version": "0.1.0",
  "description": "One or two sentences for the room owner's plugin picker.",
  "capabilities": ["send", "state.read", "state.write"],
  "layout": "overlay",
  "platforms": ["web", "android", "ios"]
}
```

- `id`: lowercase, starts with a letter, up to 32 characters of `a-z 0-9 -`, and doesn't end
  with `-`. It becomes your plugin's own hostname, so `_` isn't allowed. It is permanent, so
  pick it once. It can't start with `try-` and can't be one of `www`, `api`, `admin`, `app`,
  `assets`, `cdn`, `mail`, `plugins`, `static`.
- `version`: `major.minor.patch`. Every change is a new version, because an uploaded version
  is never overwritten.
- `capabilities`: ask only for what you use. Each one is reviewed.
  `send`, `publish`, `state.read`, `state.write`, `audio.volume`.
- `layout`: `overlay` (a panel beside chat, the default) or `immersive` (full-surface world).
- Don't put names, e-mail or other contact details in the manifest. The developer name shown
  with your plugin is typed in the portal.

## 2. Build a plain static folder

The bundle is a folder with `index.html` and `khuirai-plugin.json` at its root plus its own
files: `.js`, `.css`, images, fonts, audio, `.wasm`. If you use a bundler (Vite, esbuild,
Parcel…), upload its **output** folder, and set relative asset paths (Vite: `base: './'`).

- File and folder names use only letters `A-Z a-z`, digits and `. _ @ -`, start with a letter
  or digit, and no two may differ only in letter case (`Logo.png` next to `logo.png`). The
  hosting refuses anything else, and the checker tells you which name.
- `index.html` at the root is the only HTML page; other `.html` files and `.md` files are
  never served, so leave them out.
- No inline `<script>` blocks or `onclick=` attributes. Put all code in `.js` files.
- No CDN links. Copy libraries into the bundle, and check their licences allow it.
- Keep it small. People open it over mobile data in the middle of a voice call. Aim for
  under 5 MB.

## 3. Check it

```bash
node tools/check.mjs path/to/your/bundle
```

The portal runs the same checker on upload. Then run it in the simulator with the production
security policy:

```bash
PLUGIN_DIRS=path/to/your/bundle node tools/serve.mjs
# open http://127.0.0.1:8790/sim/ and set "Plugin path" to /path/to/your/bundle/index.html
```

The path in `PLUGIN_DIRS` is relative to this repository's root. Open three or more players
and go through [review-checklist.md](review-checklist.md) yourself first. The simulator stays
the quickest way to work offline.

## 4. Upload to the portal

Sign in at <https://plugin.khuirai.com> with a **linked KhuiRai account**; guest identities
can't sign in. The portal learns only an opaque developer key, never your account, device or
stage name. Each submission shows a **developer name** that you type, so use whatever you
want credited.

On your first upload you accept the terms: KhuiRai may host and serve your files, you are
responsible for their content, and your plugin must not collect personal data.

Upload a **zip of the built bundle**:

- at most 20 MiB zipped, 500 files and 50 MiB unpacked (the checker's own limit on the folder is a stricter 20 MB);
- `index.html` and `khuirai-plugin.json` at the zip root (not inside a folder);
- no `__MACOSX/` folder or `.DS_Store` files. Zip from the command line or use
  `zip -r -X -D bundle.zip . -x '*.DS_Store' -x '__MACOSX/*'` inside the folder.

Limits per developer: 5 plugins, 20 versions per plugin, 200 MiB in total and 10 uploads per
hour. If the check fails, the portal lists each problem; fix it and upload again as a new
version.

## 5. Try it with friends

Every uploaded version runs at `https://try-<submission>.plugin.khuirai.com`. From the portal,
create a **try-out room** and share its link. Friends join with a nickname (letters or
numbers are required), no sign-in, up to 12 players. The room behaves like production: the
same bridge limits, per-room participant ids, no storage. Players can report a problem from
inside the room.

Try-out rooms expire 2 hours after creation, or 15 minutes after the last person leaves.
Rooms, nicknames and chat are kept in memory only.

## 6. Submit for review

When you're happy, press **Submit for review** on a version. A submission moves through:

| Status | Meaning |
|---|---|
| Trial | Uploaded; only try-out rooms can run it. |
| Submitted | Waiting for KhuiRai review. |
| Changes requested | A reason is shown; upload a fixed version. |
| Approved | Published at `https://<id>.plugin.khuirai.com`, still hidden while KhuiRai checks it live. |
| Live | Offered in room plugin pickers, with "by <developer name>". Web first; mobile apps as they update. |
| Rejected | Not accepted; a reason is shown. |
| Withdrawn | You took it back. |
| Removed | Taken down by KhuiRai. |

- Updates are new versions, uploaded and submitted the same way.
- KhuiRai can switch off any plugin or version at any time, for example after abuse reports,
  a privacy problem or a performance issue.
- Review times aren't guaranteed. Small, focused plugins get through fastest.

## What is kept

Try-out rooms, nicknames and chat live in memory only. Rejected and withdrawn versions are
deleted after 90 days; reports after 180 days.
