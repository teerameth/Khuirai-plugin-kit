# Getting your plugin into KhuiRai rooms

Rooms only load plugins from KhuiRai's own plugin hosting, at a versioned path on the
plugin's **own origin**: `https://<id>.<KhuiRai's plugin content domain>/static/plugins/<id>/<version>/index.html`.
Each community plugin gets its own origin, so no plugin can see another's data. Its
storage is wiped on every load. A plugin hosted
anywhere else, such as GitHub Pages or your own server, can't be opened in a room. This is
deliberate. Every version a room runs has been reviewed, is immutable, and is served under
a strict security policy.

So the path is: **build here → check → submit → review → the KhuiRai team publishes it.**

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

- `id`: lowercase, starts with a letter, up to 32 characters of `a-z 0-9 -`, and
  doesn't end with `-`. It becomes your plugin's own hostname, so `_` isn't allowed. It
  is permanent, so pick it once.
- `version`: `major.minor.patch`. Every change is a new version, because a published
  version is never overwritten.
- `capabilities`: ask only for what you use. Each one is reviewed.
  `send`, `publish`, `state.read`, `state.write`, `audio.volume`.
- `layout`: `overlay` (a panel beside chat, the default) or `immersive` (full-surface world).
- Don't put names, e-mail or other contact details here. The submission issue is where we
  talk.

## 2. Build a plain static folder

The submitted bundle is a folder with `index.html` at its root plus its own files:
`.js`, `.css`, images, fonts, audio, `.wasm`. If you use a bundler (Vite, esbuild,
Parcel…), submit its **output** folder, and set relative asset paths (Vite: `base: './'`).

- No inline `<script>` blocks or `onclick=` attributes. Put all code in `.js` files.
- No CDN links. Copy libraries into the bundle, and check their licences allow it.
- Keep it small. People open it over mobile data in the middle of a voice call. Aim for
  under 5 MB; 20 MB is the hard limit.

## 3. Check it

```bash
node tools/check.mjs path/to/your/bundle
```

Then run it in the simulator with the production security policy:

```bash
PLUGIN_DIRS=path/to/your/bundle node tools/serve.mjs
# open http://127.0.0.1:8790/sim/ and set "Plugin path" to /path/to/your/bundle/index.html
```

The path in `PLUGIN_DIRS` is relative to this repository's root. Open three or more players
and go through [review-checklist.md](review-checklist.md) yourself first.

## 4. Submit

> **Status:** the per-plugin hosting described above is being set up. Submissions
> will be reviewed once it is live; until then you can build and test everything here.

Open a **Plugin submission** issue in this repository. It asks for:

- a link to the plugin's **public source**: a repository, plus the tag or commit to
  publish. Reviewers read the source, not only the built bundle.
- the built bundle, either committed in that repository or attached to a release at that
  tag.
- the manifest values and a short description of how to play.
- confirmation that you have run the checklist.

Your source must be under an open licence that lets KhuiRai host and serve it. MIT, like
this kit, is simplest.

## 5. What happens next

A KhuiRai maintainer reviews the source and the bundle against the checklist, and tests it
in a private room. If it's accepted, they pack the exact files you pointed to and publish
them at `/static/plugins/<id>/<version>/`, then add the plugin to the room catalogue. Room
owners can then start it from the plugin picker.

- Updates are new versions, submitted the same way.
- KhuiRai can switch off any plugin or version at any time, for example after abuse
  reports, a privacy problem or a performance issue. We'll say why in your issue.
- Review times aren't guaranteed. Small, focused plugins get through fastest.
