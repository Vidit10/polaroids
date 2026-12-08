/* ==========================================================================
   Polaroids — infinite, scroll-snapped polaroid carousel
   ========================================================================== */

(() => {
  'use strict';

  const COPIES = 3; // the deck holds three copies of the list so it can wrap
  const THEME_KEY = 'polaroids:theme';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const deck = document.getElementById('deck');
  const ticksEl = document.getElementById('ticks');
  const hintEl = document.getElementById('hint');
  const statusEl = document.getElementById('status');
  const dropEl = document.getElementById('dropzone');
  const countCurrentEl = document.getElementById('count-current');
  const countTotalEl = document.getElementById('count-total');
  const themeBtn = document.getElementById('theme-toggle');
  const toastEl = document.getElementById('toast');
  const editorEl = document.getElementById('editor');
  const editorPlace = document.getElementById('editor-place');
  const editorNote = document.getElementById('editor-note');
  const editorCancel = document.getElementById('editor-cancel');
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarsePointer = window.matchMedia('(hover: none) and (pointer: coarse)');

  const state = {
    photos: [],
    n: 0,
    raw: 0,        // index inside the 3x list
    index: 0,      // index inside the real list
    activeEl: null,
    tickEls: null,
    prevTick: null,
    ready: false,
  };

  /* ------------------------------------------------------------------ utils */

  const pad = (n) => String(n).padStart(2, '0');

  const scrollBehavior = () => (reduceMotion.matches ? 'auto' : 'smooth');

  function slideHeight() {
    return deck.clientHeight || window.innerHeight || 1;
  }

  /** Pull a YYYYMMDD date out of a filename and render it as "18 Oct 2026". */
  function captionFor(name, i) {
    const m = /(20\d{2})(\d{2})(\d{2})/.exec(name || '');
    if (m) {
      const y = Number(m[1]);
      const mo = Number(m[2]);
      const d = Number(m[3]);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return `${d} ${MONTHS[mo - 1]} ${y}`;
      }
    }
    return `No. ${pad(i + 1)}`;
  }

  /** Deterministic, evenly spread tilt in [-2.1deg, 2.1deg]. */
  function tiltFor(i) {
    const x = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
    const r = x - Math.floor(x);
    return (r * 2 - 1) * 2.1;
  }

  function altFor(photo) {
    return ['Polaroid', photo.place, photo.note, photo.date].filter(Boolean).join(', ');
  }

  /* ------------------------------------------------------------------ theme */

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    if (colorSchemeMeta) colorSchemeMeta.setAttribute('content', theme);
    themeBtn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    themeBtn.setAttribute('title', theme === 'dark' ? 'Light' : 'Dark');
  }

  function initTheme() {
    const current = document.documentElement.dataset.theme;
    applyTheme(current === 'light' ? 'light' : 'dark');
  }

  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (err) {
      /* private mode / file:// — the choice just will not persist */
    }
  });

  /* -------------------------------------------------------------- print look */

  const FILM_KEY = 'polaroids:film';
  const BW_KEY = 'polaroids:bw';

  const filmBtn = document.getElementById('look-film');
  const bwBtn = document.getElementById('look-bw');

  function applyLook(btn, className, key, on) {
    document.documentElement.classList.toggle(className, on);
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
    try {
      localStorage.setItem(key, on ? '1' : '0');
    } catch (err) {
      /* not persisted */
    }
  }

  function initLooks() {
    const root = document.documentElement;
    const film = root.classList.contains('look-film');
    const bw = root.classList.contains('look-bw');

    filmBtn.classList.toggle('is-on', film);
    filmBtn.setAttribute('aria-pressed', String(film));
    bwBtn.classList.toggle('is-on', bw);
    bwBtn.setAttribute('aria-pressed', String(bw));
  }

  filmBtn.addEventListener('click', () => {
    const on = !document.documentElement.classList.contains('look-film');
    applyLook(filmBtn, 'look-film', FILM_KEY, on);
  });

  bwBtn.addEventListener('click', () => {
    const on = !document.documentElement.classList.contains('look-bw');
    applyLook(bwBtn, 'look-bw', BW_KEY, on);
  });

  /* ----------------------------------------------------------------- render */

  /** The lines written on the polaroid's bottom border. */
  function buildCaption(photo) {
    const frag = document.createDocumentFragment();
    const hasCaption = Boolean(photo.place || photo.note);

    if (photo.place) {
      const place = document.createElement('span');
      place.className = 'polaroid__place';
      place.textContent = photo.place;
      frag.appendChild(place);
    }

    if (photo.note) {
      const note = document.createElement('span');
      note.className = photo.place ? 'polaroid__note' : 'polaroid__place';
      note.textContent = photo.note;
      frag.appendChild(note);
    }

    const date = document.createElement('span');
    date.className = hasCaption ? 'polaroid__date' : 'polaroid__date is-main';
    date.textContent = photo.date;
    frag.appendChild(date);

    return frag;
  }

  function buildDeck() {
    const frag = document.createDocumentFragment();
    const n = state.n;

    for (let copy = 0; copy < COPIES; copy++) {
      state.photos.forEach((photo, i) => {
        const slide = document.createElement('div');
        slide.className = 'slide';
        slide.dataset.index = String(i);

        const card = document.createElement('figure');
        card.className = 'polaroid';
        card.style.setProperty('--tilt', `${tiltFor(i).toFixed(2)}deg`);

        const frame = document.createElement('div');
        frame.className = 'polaroid__photo';

        const img = document.createElement('img');
        img.src = photo.url;
        img.alt = photo.alt;
        img.decoding = 'async';
        img.draggable = false;
        // Only the photo you land on (and its neighbours) load immediately.
        const nearStart = copy === 1 && i < 2;
        const wrapsStart = (copy === 0 && i === n - 1) || (copy === 2 && i === 0);
        img.loading = nearStart || wrapsStart ? 'eager' : 'lazy';
        frame.appendChild(img);

        const caption = document.createElement('figcaption');
        caption.className = 'polaroid__caption';

        const captionBtn = document.createElement('button');
        captionBtn.type = 'button';
        captionBtn.className = 'polaroid__caption-btn';
        captionBtn.dataset.index = String(i);
        captionBtn.title = 'Add or edit a caption';
        captionBtn.appendChild(buildCaption(photo));

        caption.appendChild(captionBtn);
        card.append(frame, caption);
        slide.appendChild(card);
        frag.appendChild(slide);
      });
    }

    deck.replaceChildren(frag);
  }

  function buildTicks() {
    state.tickEls = null;
    state.prevTick = null;
    ticksEl.replaceChildren();

    if (state.n === 0 || state.n > 24) {
      ticksEl.hidden = true;
      return;
    }

    ticksEl.hidden = false;
    const frag = document.createDocumentFragment();
    const els = [];

    for (let i = 0; i < state.n; i++) {
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'tick';
      tick.setAttribute('aria-label', `Photo ${i + 1}`);
      tick.addEventListener('click', () => jumpTo(i));
      els.push(tick);
      frag.appendChild(tick);
    }

    ticksEl.appendChild(frag);
    state.tickEls = els;
  }

  /** Redraw one photo's caption on all three copies of its slide. */
  function refreshCaption(index) {
    const photo = state.photos[index];
    if (!photo) return;

    photo.alt = altFor(photo);

    deck.querySelectorAll(`.slide[data-index="${index}"]`).forEach((slide) => {
      const btn = slide.querySelector('.polaroid__caption-btn');
      if (btn) btn.replaceChildren(buildCaption(photo));

      const img = slide.querySelector('img');
      if (img) img.alt = photo.alt;
    });
  }

  function paint() {
    const el = deck.children[state.raw] || null;

    if (state.activeEl !== el) {
      if (state.activeEl) state.activeEl.classList.remove('is-active');
      if (el) el.classList.add('is-active');
      state.activeEl = el;
    }

    countCurrentEl.textContent = pad(state.index + 1);

    if (state.tickEls) {
      if (state.prevTick) state.prevTick.classList.remove('is-on');
      const tick = state.tickEls[state.index];
      if (tick) tick.classList.add('is-on');
      state.prevTick = tick;
    }
  }

  /** Read the scroll position and update the active slide. */
  function sync(force) {
    if (!state.ready || !state.n) return;

    const h = slideHeight();
    const last = COPIES * state.n - 1;
    const raw = Math.max(0, Math.min(last, Math.round(deck.scrollTop / h)));

    if (!force && raw === state.raw) return;

    state.raw = raw;
    state.index = ((raw % state.n) + state.n) % state.n;
    paint();
  }

  /* ------------------------------------------------------------- navigation */

  /** Silently hop one full copy so the scroll position never runs out. */
  function recenter() {
    if (!state.ready || !state.n) return;

    const h = slideHeight();
    const raw = Math.round(deck.scrollTop / h);
    let next = raw;

    if (raw < state.n) next = raw + state.n;
    else if (raw >= 2 * state.n) next = raw - state.n;

    if (next === raw) return;

    deck.scrollTop = next * h;
    sync(true);
  }

  function step(delta) {
    if (!state.ready || !state.n) return;
    const h = slideHeight();
    const target = Math.max(0, Math.min(COPIES * state.n - 1, state.raw + delta));
    deck.scrollTo({ top: target * h, behavior: scrollBehavior() });
  }

  /** Jump to a photo, taking the shortest route around the loop. */
  function jumpTo(photoIndex) {
    if (!state.ready || !state.n) return;

    const h = slideHeight();
    let best = state.n + photoIndex;
    let bestDistance = Infinity;

    for (let copy = 0; copy < COPIES; copy++) {
      const candidate = copy * state.n + photoIndex;
      const distance = Math.abs(candidate - state.raw);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = candidate;
      }
    }

    deck.scrollTo({ top: best * h, behavior: scrollBehavior() });
  }

  /* --------------------------------------------------------------- mounting */

  function mount(photos) {
    state.photos = photos;
    state.n = photos.length;
    state.ready = false;
    state.activeEl = null;
    state.prevTick = null;
    state.raw = state.n;
    state.index = 0;

    buildDeck();
    buildTicks();

    countTotalEl.textContent = pad(state.n);

    // Start at the beginning of the middle copy: there is a full loop of
    // content in both directions from here.
    deck.scrollTop = state.n * slideHeight();

    state.ready = true;
    sync(true);
  }

  /* ----------------------------------------------------------------- events */

  let scrollRaf = 0;
  let settleTimer = 0;
  let hintHidden = false;

  function hideHint() {
    if (hintHidden) return;
    hintHidden = true;
    hintEl.classList.add('is-hidden');
  }

  deck.addEventListener(
    'scroll',
    () => {
      hideHint();

      if (!scrollRaf) {
        scrollRaf = requestAnimationFrame(() => {
          scrollRaf = 0;
          sync(false);
        });
      }

      clearTimeout(settleTimer);
      settleTimer = setTimeout(recenter, 160);
    },
    { passive: true }
  );

  deck.addEventListener('scrollend', recenter);

  /* A wheel gesture moves exactly one photo — flipping through prints, not
     free-scrolling. Touch keeps the browser's native momentum and snapping. */
  let wheelAccum = 0;
  let wheelLockedUntil = 0;
  let wheelIdleTimer = 0;

  deck.addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey || !state.ready || !state.n) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;

      event.preventDefault();

      const now = performance.now();
      if (now < wheelLockedUntil) return;

      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? slideHeight() : 1;
      wheelAccum += event.deltaY * unit;

      clearTimeout(wheelIdleTimer);
      wheelIdleTimer = setTimeout(() => {
        wheelAccum = 0;
      }, 200);

      if (Math.abs(wheelAccum) < 18) return;

      const direction = wheelAccum > 0 ? 1 : -1;
      wheelAccum = 0;
      wheelLockedUntil = now + 420;
      step(direction);
    },
    { passive: false }
  );

  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    const tag = event.target && event.target.tagName;
    if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    switch (event.key) {
      case 'ArrowDown':
      case 'PageDown':
      case 'j':
        event.preventDefault();
        step(1);
        break;
      case 'ArrowUp':
      case 'PageUp':
      case 'k':
        event.preventDefault();
        step(-1);
        break;
      case ' ':
      case 'Spacebar':
        event.preventDefault();
        step(event.shiftKey ? -1 : 1);
        break;
      case 'Home':
        event.preventDefault();
        jumpTo(0);
        break;
      case 'End':
        event.preventDefault();
        jumpTo(state.n - 1);
        break;
      default:
        break;
    }
  });

  // Keep the same photo in view when the viewport changes size.
  let resizeRaf = 0;
  function onResize() {
    if (!state.ready || !state.n) return;
    if (resizeRaf) return;

    const keep = state.index;

    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      deck.scrollTop = (state.n + keep) * slideHeight();
      sync(true);
    });
  }

  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(deck);

  /* ----------------------------------------------------------------- status */

  function showStatus(html) {
    statusEl.innerHTML = `<div class="status__inner">${html}</div>`;
    statusEl.hidden = false;
  }

  function hideStatus() {
    statusEl.hidden = true;
    statusEl.replaceChildren();
  }

  let toastTimer = 0;
  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2400);
  }

  /* ------------------------------------------------------------------- data */

  async function fetchPhotos(url) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      return data && Array.isArray(data.photos) ? data.photos : null;
    } catch (err) {
      return null;
    }
  }

  function normalize(list, captions) {
    return list
      .filter((item) => item && typeof item.url === 'string' && item.url)
      .map((item, i) => {
        const name = typeof item.name === 'string' && item.name ? item.name : item.url.split('/').pop();
        const entry = (captions && captions[name]) || item;
        const place = typeof entry.place === 'string' ? entry.place.trim() : '';
        const note = typeof entry.note === 'string' ? entry.note.trim() : '';
        const date = captionFor(name, i);
        return { url: item.url, name, date, place, note, alt: altFor({ place, note, date }) };
      });
  }

  async function fetchCaptions() {
    try {
      const res = await fetch('api/captions', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      return data && data.captions && typeof data.captions === 'object' ? data.captions : null;
    } catch (err) {
      return null;
    }
  }

  /** Prefer the live folder listing; fall back to the generated manifest. */
  async function loadPhotos() {
    const live = await fetchPhotos('api/photos');
    if (live) {
      const captions = await fetchCaptions();
      return { photos: live, captions: captions || {}, live: true };
    }

    const manifest = await fetchPhotos('photos.json');
    if (manifest) return { photos: manifest, captions: {}, live: false };

    return { photos: null, captions: {}, live: false };
  }

  /** Put a photo on screen without animating. */
  function placeAt(photoIndex) {
    deck.scrollTop = (state.n + photoIndex) * slideHeight();
    sync(true);
  }

  /* ----------------------------------------------------------------- upload */

  let canUpload = false;
  let dragDepth = 0;

  function hasFiles(event) {
    const types = event.dataTransfer && event.dataTransfer.types;
    if (!types) return false;
    for (let i = 0; i < types.length; i++) {
      if (types[i] === 'Files') return true;
    }
    return false;
  }

  async function uploadFile(file) {
    try {
      const res = await fetch(`api/photos?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      return res.ok;
    } catch (err) {
      return false;
    }
  }

  window.addEventListener('dragenter', (event) => {
    if (!canUpload || !hasFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    dropEl.classList.add('is-on');
  });

  window.addEventListener('dragover', (event) => {
    if (!canUpload || !hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (event) => {
    if (!canUpload || !hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropEl.classList.remove('is-on');
  });

  window.addEventListener('drop', async (event) => {
    if (!canUpload || !hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    dropEl.classList.remove('is-on');

    const files = Array.from(event.dataTransfer.files).filter((file) => /^image\//.test(file.type));
    if (files.length === 0) return;

    toast(files.length === 1 ? 'Adding photo…' : `Adding ${files.length} photos…`);

    const results = await Promise.all(files.map(uploadFile));
    const added = results.filter(Boolean).length;

    if (added === 0) {
      toast('Could not add those files');
      return;
    }

    const keep = state.index;
    const { photos, captions } = await loadPhotos();
    const list = photos ? normalize(photos, captions) : [];

    if (list.length === 0) {
      toast('Could not reload the gallery');
      return;
    }

    mount(list);
    placeAt(Math.min(keep, list.length - 1));
    toast(added === 1 ? 'Photo added' : `${added} photos added`);
  });

  /* ---------------------------------------------------------------- captions */

  let editingIndex = -1;

  function openEditor(index) {
    const photo = state.photos[index];
    if (!photo) return;

    editingIndex = index;
    editorPlace.value = photo.place;
    editorNote.value = photo.note;
    editorEl.hidden = false;
    editorPlace.focus();
    editorPlace.select();
  }

  function closeEditor() {
    editingIndex = -1;
    editorEl.hidden = true;
  }

  async function saveEditor(event) {
    event.preventDefault();
    if (editingIndex < 0) return;

    const index = editingIndex;
    const photo = state.photos[index];
    if (!photo) {
      closeEditor();
      return;
    }

    const place = editorPlace.value.trim();
    const note = editorNote.value.trim();
    const previous = { place: photo.place, note: photo.note };

    closeEditor();

    photo.place = place;
    photo.note = note;
    refreshCaption(index);

    try {
      const res = await fetch('api/captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: photo.name, place, note }),
      });
      if (!res.ok) throw new Error('save failed');
      toast(place || note ? 'Caption saved' : 'Caption cleared');
    } catch (err) {
      photo.place = previous.place;
      photo.note = previous.note;
      refreshCaption(index);
      toast('Could not save the caption');
    }
  }

  deck.addEventListener('click', (event) => {
    if (!canUpload) return;
    const btn = event.target.closest ? event.target.closest('.polaroid__caption-btn') : null;
    if (!btn) return;
    openEditor(Number(btn.dataset.index));
  });

  editorEl.addEventListener('submit', saveEditor);
  editorCancel.addEventListener('click', closeEditor);

  editorEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeEditor();
  });

  document.addEventListener('pointerdown', (event) => {
    if (editorEl.hidden) return;
    if (editorEl.contains(event.target)) return;
    if (event.target.closest && event.target.closest('.polaroid__caption-btn')) return;
    closeEditor();
  });

  /* ------------------------------------------------------------------- boot */

  async function init() {
    initTheme();
    initLooks();
    hintEl.textContent = coarsePointer.matches ? 'Swipe' : 'Scroll';

    const { photos, captions, live } = await loadPhotos();
    canUpload = live;

    if (!photos) {
      showStatus(
        '<strong>No photo list found</strong>' +
          'Start the local server with <code>npm start</code>, then open ' +
          '<code>http://localhost:5173</code>.'
      );
      return;
    }

    const list = normalize(photos, captions);

    if (list.length === 0) {
      showStatus(
        '<strong>Nothing here yet</strong>' +
          'Drop a few images into the <code>photos</code> folder and reload.'
      );
      return;
    }

    hideStatus();
    mount(list);

    // Nudge the hint away on its own if the visitor never scrolls.
    setTimeout(hideHint, 6000);
  }

  init();
})();
