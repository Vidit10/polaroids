# Polaroids

A single-page photo gallery that shows one polaroid per screen. Scroll, swipe or
press a key to move through the stack — it loops forever. Dark and light themes.

It exists so a folder of photos can be browsed like a pile of prints instead of a
grid of thumbnails. Plain HTML, CSS and JS, served by a small zero-dependency
Node script. No build step, no framework, no external requests.

## Quick start

```bash
npm start
```

Open <http://localhost:5173>. The server also prints a `network` address, so you
can open the same gallery on your phone and swipe through it.

Requires Node 18 or newer.

## Adding photos

There are two separate places a photo can live.

**The shared gallery** — files in `photos/`. Drop images in and reload; they are
served to everyone who opens the site.

`jpg`, `jpeg`, `png`, `webp`, `gif`, `avif`, `bmp`, `tif`, `tiff`.

Ordering is chronological, taken from the `YYYYMMDD_HHMMSS` in the filename
(`20261018_112943.jpg` → 18 Oct 2026). Files without a date fall back to their
modification time, and their border starts blank — nothing is invented for them.

**A visitor's own photos** — drag images onto the page, or press the `+` button.
These never reach the server: they are resized to fit 1800px, stored in the
browser's IndexedDB, and only that browser can see them. They survive a reload,
and can be removed again from their caption panel.

## Captions

Click the white border under a photo to write on it. Three fields:

- **Date** — pre-filled from the filename when it has one, e.g. `18 Oct 2026`
- **Place** — where it was, e.g. `Marina Beach`
- **Note** — anything you like, e.g. `the day we got lost`

`Enter` saves, `Esc` or a click elsewhere cancels. Clear a field to drop that
line. A photo whose filename carries no date starts with a blank border rather
than a generated "No. 1" — write whatever you like on it.

Captions live in `captions.json`, keyed by filename, so you can also write them
by hand:

```json
{
  "20261018_112943.jpg": {
    "date": "18 Oct 2026",
    "place": "Marina Beach",
    "note": "the day we got lost"
  }
}
```

Photos a visitor added themselves keep their caption in the browser instead,
alongside the image.

## Framing a photo

The frame is always square, so a wide or tall photo gets cropped. To choose what
survives the crop, hover a photo and click the crop button in its corner, then:

- **drag** the photo to move it inside the frame
- **zoom** with the slider, the scroll wheel, or a pinch on touch

`Reset` returns to the plain centre crop, `Done` (or `Esc`) saves. The photo can
never be dragged far enough to show an empty edge — the limit is worked out from
the image's aspect ratio and the current zoom.

Framing is stored in `frames.json`:

```json
{
  "20261018_112943.jpg": { "zoom": 1.8, "x": -10.9, "y": 0 }
}
```

`x` and `y` are percentages of the frame; `zoom` is 1–4. Photos a visitor added
themselves keep their framing in the browser too.

## Saving a PNG

The download button in a photo's corner renders the whole polaroid — paper,
cropped photo, print look and caption — to a 1000×1216 PNG and saves it. What you
see is what you get: the film and B&W toggles and the frame crop are baked in.

## Controls

| Input | Action |
| --- | --- |
| Scroll / swipe | next photo |
| `↓` `↑` `PgDn` `PgUp` `Space` `j` `k` | next / previous |
| `Home` `End` | first / last |
| Photo number | click it to jump to a photo |
| Tick rail | jump to a photo |
| Caption | click to edit place and note |
| Crop button | drag and zoom the photo in its frame |
| Download button | save the polaroid as a PNG |
| Film button | polaroid print look |
| B&W button | black and white |
| Date button | show or hide the date stamp |
| Sun / moon | switch theme |
| `+` | add photos from this device |
| `?` | this list of features |

## Print looks

Three independent toggles in the top right, all remembered between visits.

- **Film** — the polaroid print look: faded contrast, warm highlights, cool
  shadows, a milky lift in the blacks and a soft vignette.
- **B&W** — grayscale.
- **Date** — show or hide the date stamp on the border.

Film and B&W compose: both on gives a faded monochrome print. The paper frame is
always a polaroid; these only change the photo inside it, and all three default
to off (except the date, which starts on) so you see the original first.

## How it works

The deck holds three copies of the photo list inside a scroll-snap container and
starts in the middle copy. When scrolling settles it silently re-centres by one
copy — the content is identical, so the jump is invisible and the loop never
runs out.

On desktop a wheel gesture is captured and moves exactly one photo, because a
snap container on its own will not advance on a single wheel notch.

On touch, native scrolling is replaced by a drag: the card follows your finger
one-to-one, tilts and lifts as it goes, and on release either settles on the next
photo or springs back. A short flick counts as a swipe.

## Hosting

There are two ways to run this, and they behave slightly differently.

### Vercel (static)

`vercel.json` builds a static site into `dist/`:

```bash
npm run build     # the same command Vercel runs
```

`build.js` copies the client files and `photos/`, then bakes `photos.json` from
`photos/` + `captions.json` + `frames.json`. Deploy with the Vercel CLI or by
connecting the repo — no environment variables, no functions, no database.

Two things in this repo exist purely to keep Vercel from guessing wrong:

- `vercel.json` sets `"framework": null`. Without it Vercel's auto-detection can
  pick the **Node** preset (it sees `server.js` in the repo) and then treat a
  client file as a server entrypoint, which fails at runtime with
  `FUNCTION_INVOCATION_FAILED`.
- The client script is `polaroids.js`, not `app.js`, because `app.js` is a
  conventional Node entrypoint name and gets picked up the same way.

On the deployed site there is no server, so:

- the shared gallery comes from the baked `photos.json`
- visitor uploads still work, in IndexedDB
- caption and frame edits to **shared** photos are kept in that visitor's
  browser instead of being written back to the repo

To change a shared caption or crop permanently, run the local server, make the
edit, and commit `captions.json` / `frames.json`.

**Photos are git-ignored**, so a deploy from a git repo ships an empty shared
gallery. To include images, force-add them:

```bash
git add -f photos/20261018_112943.jpg
```

Deploying with the Vercel CLI (`vercel`) uploads your working directory instead,
so local photos are picked up even though git ignores them.

### Local / self-hosted

`npm start` runs `server.js`, which also serves the write endpoints, so caption
and frame edits land in the JSON files on disk. That is the authoring mode.

```bash
PORT=8080 npm start
```

It binds `0.0.0.0` and honours `PORT` (default 5173). Put a reverse proxy in
front of it and you are done — no database, no object storage, no upload
endpoint to secure.

### Docker

```bash
docker build -t polaroids .
docker run -p 8080:5173 polaroids
```

Mount your own photos and sidecars if you would rather not bake them in:

```bash
docker run -p 8080:5173 \
  -v "$PWD/photos:/app/photos" \
  -v "$PWD/captions.json:/app/captions.json" \
  -v "$PWD/frames.json:/app/frames.json" \
  polaroids
```

## Files

```
index.html    markup
styles.css    all styling, both themes
polaroids.js  carousel, theming, captions, framing, local uploads
server.js     local authoring server (static files + read/write endpoints)
lib/gallery.js  photo listing and manifest building, shared by both
build.js      static build for Vercel — writes dist/
vercel.json   build command, output directory, cache headers
photos/       the shared gallery (git-ignored)
captions.json place and note for each shared photo
frames.json   crop and zoom for each shared photo
photos.json   generated manifest, only used when opened without the server
Dockerfile    optional container build
```

## Notes

- Shared images are served at full resolution. The card is never wider than
  ~460px, so downscale first if you are adding hundreds of large photos.
- Visitor uploads are capped at 1800px on the long edge and re-encoded as JPEG,
  so a phone photo lands around 300–600 KB in the browser's storage.
- `captions.json` and `frames.json` are tracked in git — they are the content,
  not build output. If you would rather keep your notes private, add them to
  `.gitignore`.
- `photos.json` is rewritten on every server start and after each caption or
  frame change. It is only a fallback for opening `index.html` straight from
  disk.
- Everything runs on your machine. Nothing is uploaded anywhere.

