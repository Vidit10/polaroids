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

Drop image files into `photos/` and reload — or drag them onto the page and they
are written there for you.

`jpg`, `jpeg`, `png`, `webp`, `gif`, `avif`, `bmp`, `tif`, `tiff`.

Ordering is chronological, taken from the `YYYYMMDD_HHMMSS` in the filename
(`20261018_112943.jpg` → 18 Oct 2026). Files without a date fall back to their
modification time. That date is also printed on the polaroid's bottom border.

## Captions

Click the white border under a photo to write on it. Two fields:

- **Place** — where it was, e.g. `Marina Beach`
- **Note** — anything you like, e.g. `the day we got lost`

`Enter` saves, `Esc` or a click elsewhere cancels. Clearing both removes the
caption. The date is read from the filename and always printed as a small stamp;
the place and note sit above it in the same italic serif.

Captions live in `captions.json`, keyed by filename, so you can also write them
by hand:

```json
{
  "20261018_112943.jpg": {
    "place": "Marina Beach",
    "note": "the day we got lost"
  }
}
```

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

`x` and `y` are percentages of the frame; `zoom` is 1–4.

## Controls

| Input | Action |
| --- | --- |
| Scroll / swipe | next photo |
| `↓` `↑` `PgDn` `PgUp` `Space` `j` `k` | next / previous |
| `Home` `End` | first / last |
| Tick rail | jump to a photo |
| Caption | click to edit place and note |
| Crop button | drag and zoom the photo in its frame |
| Film button | polaroid print look |
| B&W button | black and white |
| Date button | show or hide the date stamp |
| Sun / moon | switch theme |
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
snap container on its own will not advance on a single wheel notch. Touch keeps
the browser's native momentum and snapping.

## Files

```
index.html    markup
styles.css    all styling, both themes
app.js        carousel, theming, captions, framing, upload
server.js     static server + photo listing + captions + frames + upload
photos/       your images (git-ignored)
captions.json place and note for each photo
frames.json   crop and zoom for each photo
photos.json   generated manifest, only used when opened without the server
```

## Notes

- Images are served at full resolution. The card is never wider than ~460px, so
  downscale first if you are adding hundreds of large photos.
- `captions.json` and `frames.json` are tracked in git — they are the content,
  not build output. If you would rather keep your notes private, add them to
  `.gitignore`.
- `photos.json` is rewritten on every server start, after each upload and after
  each caption or frame change. It is only a fallback for opening `index.html`
  straight from disk.
- Everything runs on your machine. Nothing is uploaded anywhere.

