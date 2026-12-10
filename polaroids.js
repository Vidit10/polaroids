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
  const countInput = document.getElementById('count-input');
  const countTotalEl = document.getElementById('count-total');
  const themeBtn = document.getElementById('theme-toggle');
  const dateBtn = document.getElementById('look-date');
  const toastEl = document.getElementById('toast');
  const editorEl = document.getElementById('editor');
  const editorDate = document.getElementById('editor-date');
  const editorPlace = document.getElementById('editor-place');
  const editorNote = document.getElementById('editor-note');
  const editorCancel = document.getElementById('editor-cancel');
  const editorRemove = document.getElementById('editor-remove');
  const addBtn = document.getElementById('add-toggle');
  const fileInput = document.getElementById('file-input');
  const helpBtn = document.getElementById('help-toggle');
  const helpEl = document.getElementById('help');
  const helpClose = document.getElementById('help-close');
  const framerEl = document.getElementById('framer');
  const framerZoom = document.getElementById('framer-zoom');
  const framerValue = document.getElementById('framer-value');
  const framerIn = document.getElementById('framer-in');
  const framerOut = document.getElementById('framer-out');
  const framerReset = document.getElementById('framer-reset');
  const framerDone = document.getElementById('framer-done');
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarsePointer = window.matchMedia('(hover: none) and (pointer: coarse)');

  const state = {
    photos: [],
    serverPhotos: [],
    live: false,   // true when the local authoring server answered
    n: 0,
    raw: 0,        // index inside the 3x list
    index: 0,      // index inside the real list
    framing: -1,   // photo index being re-framed, or -1
    dragging: false,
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

  /**
   * Pull a YYYYMMDD date out of a filename and render it as "18 Oct 2026".
   * Returns '' when the name carries no date — the border is left blank so the
   * owner can write their own line instead of a generated "No. 1".
   */
  function captionFor(name) {
    const m = /(20\d{2})(\d{2})(\d{2})/.exec(name || '');
    if (!m) return '';

    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';

    return `${d} ${MONTHS[mo - 1]} ${y}`;
  }

  /** Deterministic, evenly spread tilt in [-2.1deg, 2.1deg]. */
  function tiltFor(i) {
    const x = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
    const r = x - Math.floor(x);
    return (r * 2 - 1) * 2.1;
  }

  function altFor(photo) {
    const parts = [photo.place, photo.note, photo.date].filter(Boolean);
    return parts.length ? 'Polaroid, ' + parts.join(', ') : 'Polaroid photo';
  }

  /* ------------------------------------------------------------- frame maths */

  const MIN_ZOOM = 1;
  const MAX_ZOOM = 4;

  function normalizeFrame(value) {
    if (!value || typeof value !== 'object') return null;

    const zoom = Number(value.zoom);
    const x = Number(value.x);
    const y = Number(value.y);
    if (!Number.isFinite(zoom) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (zoom === 1 && x === 0 && y === 0) return null;

    return { zoom, x, y };
  }

  /**
   * How far the photo can travel, as a percentage of the frame, before an edge
   * would show. `object-fit: cover` already crops one axis at zoom 1.
   */
  function frameLimits(img, zoom) {
    const nw = img ? img.naturalWidth : 0;
    const nh = img ? img.naturalHeight : 0;
    if (!nw || !nh) return { maxX: 100, maxY: 100 };

    const aspect = nw / nh;
    return {
      maxX: (aspect > 1 ? (aspect - 1) / 2 : 0) * zoom * 100,
      maxY: (aspect < 1 ? (1 / aspect - 1) / 2 : 0) * zoom * 100,
    };
  }

  function clampFrame(frame, img) {
    const { maxX, maxY } = frameLimits(img, frame.zoom);
    return {
      zoom: frame.zoom,
      x: Math.max(-maxX, Math.min(maxX, frame.x)),
      y: Math.max(-maxY, Math.min(maxY, frame.y)),
    };
  }

  function frameTransform(frame) {
    if (!frame) return '';
    return `translate(${frame.x.toFixed(2)}%, ${frame.y.toFixed(2)}%) scale(${frame.zoom.toFixed(3)})`;
  }

  function applyFrame(img, frame) {
    img.style.transform = frame ? frameTransform(clampFrame(frame, img)) : '';
  }

  /* -------------------------------------------------------------- local store */

  const DB_NAME = 'polaroids';
  const DB_STORE = 'photos';
  const DB_OVERRIDES = 'overrides';
  const MAX_EDGE = 1800;

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('no indexeddb'));
        return;
      }

      const request = indexedDB.open(DB_NAME, 2);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(DB_OVERRIDES)) {
          db.createObjectStore(DB_OVERRIDES, { keyPath: 'name' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('db failed'));
    });

    return dbPromise;
  }

  async function dbAll(store) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const request = db.transaction(store, 'readonly').objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async function dbPut(store, record) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbDelete(store, id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  /** Photos this browser has added, oldest first. */
  async function loadLocalPhotos() {
    let records;
    try {
      records = await dbAll(DB_STORE);
    } catch (err) {
      return [];
    }

    return records
      .sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))
      .map((record) => ({
        id: 'local:' + record.id,
        localId: record.id,
        source: 'local',
        name: record.name || 'photo.jpg',
        blob: record.blob,
        url: URL.createObjectURL(record.blob),
        addedAt: record.addedAt || 0,
        date: typeof record.date === 'string' ? record.date : undefined,
        place: typeof record.place === 'string' ? record.place : '',
        note: typeof record.note === 'string' ? record.note : '',
        frame: normalizeFrame(record.frame),
      }));
  }

  /**
   * Caption and frame edits for shared photos, kept in the browser. Used when
   * the site is deployed without a server (Vercel), where nothing can be
   * written back to disk.
   */
  async function loadOverrides() {
    try {
      const records = await dbAll(DB_OVERRIDES);
      const map = {};
      records.forEach((record) => {
        map[record.name] = record;
      });
      return map;
    } catch (err) {
      return {};
    }
  }

  function saveOverride(photo) {
    // Keep the in-memory server list in step so a later rebuild keeps the edit.
    const target = state.serverPhotos.find((item) => item.name === photo.name);
    if (target) {
      target.date = photo.date;
      target.place = photo.place;
      target.note = photo.note;
      target.frame = photo.frame;
    }

    return dbPut(DB_OVERRIDES, {
      name: photo.name,
      date: photo.date,
      place: photo.place,
      note: photo.note,
      frame: photo.frame,
    });
  }

  function applyOverrides(list, overrides) {
    return list.map((photo) => {
      const override = overrides[photo.name];
      if (!override) return photo;

      const hasFrame = Object.prototype.hasOwnProperty.call(override, 'frame');

      return {
        ...photo,
        date: typeof override.date === 'string' ? override.date : photo.date,
        place: typeof override.place === 'string' ? override.place : photo.place,
        note: typeof override.note === 'string' ? override.note : photo.note,
        frame: hasFrame ? normalizeFrame(override.frame) : photo.frame,
      };
    });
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

  /* ------------------------------------------------------------- date stamp */

  const DATE_KEY = 'polaroids:date';

  function applyDate(show) {
    document.documentElement.classList.toggle('hide-date', !show);
    dateBtn.classList.toggle('is-on', show);
    dateBtn.setAttribute('aria-pressed', String(show));
    dateBtn.setAttribute('aria-label', show ? 'Hide date' : 'Show date');
    try {
      localStorage.setItem(DATE_KEY, show ? '1' : '0');
    } catch (err) {
      /* not persisted */
    }
  }

  function initDate() {
    const show = !document.documentElement.classList.contains('hide-date');
    dateBtn.classList.toggle('is-on', show);
    dateBtn.setAttribute('aria-pressed', String(show));
    dateBtn.setAttribute('aria-label', show ? 'Hide date' : 'Show date');
  }

  dateBtn.addEventListener('click', () => {
    applyDate(document.documentElement.classList.contains('hide-date'));
  });

  /* ----------------------------------------------------------------- render */

  /** True when the border has nothing written on it yet. */
  function captionIsEmpty(photo) {
    return !photo.place && !photo.note && !photo.date;
  }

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

    if (photo.date) {
      const date = document.createElement('span');
      date.className = hasCaption ? 'polaroid__date' : 'polaroid__date is-main';
      date.textContent = photo.date;
      frag.appendChild(date);
    }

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
        applyFrame(img, photo.frame);
        img.addEventListener('load', () => applyFrame(img, photo.frame));
        frame.appendChild(img);

        const frameBtn = document.createElement('button');
        frameBtn.type = 'button';
        frameBtn.className = 'polaroid__frame-btn';
        frameBtn.dataset.index = String(i);
        frameBtn.title = 'Adjust frame';
        frameBtn.setAttribute('aria-label', 'Adjust frame');
        frameBtn.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M6.5 2.5v15h15" /><path d="M2.5 6.5h15v15" /></svg>';
        frame.appendChild(frameBtn);

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'polaroid__save-btn';
        saveBtn.dataset.index = String(i);
        saveBtn.title = 'Download as PNG';
        saveBtn.setAttribute('aria-label', 'Download as PNG');
        saveBtn.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M12 3.5v10.5" /><path d="M7.8 10.2 12 14.4l4.2-4.2" /><path d="M4.6 18.6h14.8" /></svg>';
        frame.appendChild(saveBtn);

        const caption = document.createElement('figcaption');
        caption.className = 'polaroid__caption';

        const captionBtn = document.createElement('button');
        captionBtn.type = 'button';
        captionBtn.className = 'polaroid__caption-btn';
        captionBtn.dataset.index = String(i);
        captionBtn.title = 'Add or edit a caption';
        captionBtn.classList.toggle('is-empty', captionIsEmpty(photo));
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
      if (btn) {
        btn.replaceChildren(buildCaption(photo));
        btn.classList.toggle('is-empty', captionIsEmpty(photo));
      }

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
    // Freeze the active card while a finger is dragging, so the tilt does not
    // jump to the next card halfway through the gesture.
    if (state.dragging && !force) return;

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
    if (!state.ready || !state.n || state.dragging) return;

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
    if (!state.ready || !state.n || state.framing >= 0) return;
    const h = slideHeight();
    const target = Math.max(0, Math.min(COPIES * state.n - 1, state.raw + delta));
    deck.scrollTo({ top: target * h, behavior: scrollBehavior() });
  }

  /** Jump to a photo, taking the shortest route around the loop. */
  function jumpTo(photoIndex) {
    if (!state.ready || !state.n || state.framing >= 0) return;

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
      if (event.ctrlKey) return;

      // While framing, the wheel zooms the photo instead of turning the page.
      if (state.framing >= 0) {
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
        const frame = currentFrame();
        setFrame({
          zoom: frame.zoom * Math.exp(-event.deltaY * unit * 0.0015),
          x: frame.x,
          y: frame.y,
        });
        return;
      }

      if (!state.ready || !state.n) return;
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

  /* ------------------------------------------------------------------ swipe */

  let drag = null;
  let snapTimer = 0;

  function dragSlideFor(event) {
    const el = event.target;
    if (!el || !el.closest) return null;
    return el.closest('.slide');
  }

  deck.addEventListener(
    'touchstart',
    (event) => {
      if (!state.ready || !state.n || state.framing >= 0) return;
      if (event.touches.length !== 1) return;

      const slide = dragSlideFor(event);
      if (!slide) return;

      clearTimeout(snapTimer);
      deck.style.scrollSnapType = 'none';

      drag = {
        startY: event.touches[0].clientY,
        startScroll: deck.scrollTop,
        lastY: event.touches[0].clientY,
        lastTime: performance.now(),
        velocity: 0,
        slide,
      };

      state.dragging = true;
      slide.classList.add('is-dragging');
    },
    { passive: true }
  );

  deck.addEventListener(
    'touchmove',
    (event) => {
      if (!drag || event.touches.length !== 1) return;

      event.preventDefault();

      const y = event.touches[0].clientY;
      const dy = drag.startY - y;

      deck.scrollTop = drag.startScroll + dy;

      const now = performance.now();
      const dt = now - drag.lastTime;
      if (dt > 0) drag.velocity = (drag.lastY - y) / dt;
      drag.lastY = y;
      drag.lastTime = now;

      const progress = Math.max(-1, Math.min(1, dy / slideHeight()));
      const away = Math.abs(progress);

      drag.slide.style.setProperty('--drag-rot', (progress * 5).toFixed(2) + 'deg');
      drag.slide.style.setProperty('--drag-scale', (1 - away * 0.06).toFixed(3));
      drag.slide.style.setProperty('--drag-fade', (1 - away * 0.3).toFixed(3));
    },
    { passive: false }
  );

  function endDrag() {
    if (!drag) return;

    const h = slideHeight();
    const startIndex = Math.round(drag.startScroll / h);
    const progress = (deck.scrollTop - drag.startScroll) / h;

    let direction = 0;
    if (progress > 0.2 || drag.velocity > 0.6) direction = 1;
    else if (progress < -0.2 || drag.velocity < -0.6) direction = -1;

    const target = Math.max(0, Math.min(COPIES * state.n - 1, startIndex + direction)) * h;

    drag.slide.classList.remove('is-dragging');
    drag.slide.style.removeProperty('--drag-rot');
    drag.slide.style.removeProperty('--drag-scale');
    drag.slide.style.removeProperty('--drag-fade');
    drag = null;
    state.dragging = false;

    deck.scrollTo({ top: target, behavior: reduceMotion.matches ? 'auto' : 'smooth' });

    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      deck.style.scrollSnapType = '';
      sync(true);
    }, 420);
  }

  deck.addEventListener('touchend', endDrag);
  deck.addEventListener('touchcancel', endDrag);

  /* ------------------------------------------------------------------- jump */

  function openCountInput() {
    if (!state.n) return;

    countInput.min = '1';
    countInput.max = String(state.n);
    countInput.value = String(state.index + 1);
    countCurrentEl.hidden = true;
    countInput.hidden = false;
    countInput.focus();
    countInput.select();
  }

  function closeCountInput() {
    countInput.hidden = true;
    countCurrentEl.hidden = false;
  }

  function commitCountInput() {
    const value = Number(countInput.value);
    closeCountInput();
    if (!Number.isFinite(value) || !state.n) return;

    jumpTo(Math.max(1, Math.min(state.n, Math.round(value))) - 1);
  }

  countCurrentEl.addEventListener('click', openCountInput);

  countInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitCountInput();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeCountInput();
    }
  });

  countInput.addEventListener('blur', closeCountInput);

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

  function showStatus(html, withAdd) {
    statusEl.innerHTML = `<div class="status__inner">${html}</div>`;
    statusEl.hidden = false;

    if (!withAdd) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'status__add';
    btn.textContent = '+ Add photos';
    btn.addEventListener('click', () => fileInput.click());
    statusEl.querySelector('.status__inner').appendChild(btn);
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

  function normalizeServer(list, captions, frames) {
    return list
      .filter((item) => item && typeof item.url === 'string' && item.url)
      .map((item) => {
        const name = typeof item.name === 'string' && item.name ? item.name : item.url.split('/').pop();
        const entry = (captions && captions[name]) || item;
        return {
          id: 'server:' + name,
          source: 'server',
          url: item.url,
          name,
          date: typeof entry.date === 'string' ? entry.date : undefined,
          place: typeof entry.place === 'string' ? entry.place.trim() : '',
          note: typeof entry.note === 'string' ? entry.note.trim() : '',
          frame: normalizeFrame((frames && frames[name]) || item.frame),
        };
      });
  }

  /** Stamp the display date and alt text once the final order is known. */
  function finalize(list) {
    return list.map((photo) => {
      const date = photo.date === undefined ? captionFor(photo.name) : photo.date;
      return { ...photo, date, alt: altFor({ place: photo.place, note: photo.note, date }) };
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

  async function fetchFrames() {
    try {
      const res = await fetch('api/frames', { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      return data && data.frames && typeof data.frames === 'object' ? data.frames : null;
    } catch (err) {
      return null;
    }
  }

  /** Prefer the live folder listing; fall back to the generated manifest. */
  async function loadPhotos() {
    const live = await fetchPhotos('api/photos');
    if (live) {
      const [captions, frames] = await Promise.all([fetchCaptions(), fetchFrames()]);
      return { photos: live, captions: captions || {}, frames: frames || {}, live: true };
    }

    const manifest = await fetchPhotos('photos.json');
    if (manifest) return { photos: manifest, captions: {}, frames: {}, live: false };

    return { photos: null, captions: {}, frames: {}, live: false };
  }

  /** Put a photo on screen without animating. */
  function placeAt(photoIndex) {
    deck.scrollTop = (state.n + photoIndex) * slideHeight();
    sync(true);
  }

  /* ----------------------------------------------------------------- upload */

  let dragDepth = 0;

  function hasFiles(event) {
    const types = event.dataTransfer && event.dataTransfer.types;
    if (!types) return false;
    for (let i = 0; i < types.length; i++) {
      if (types[i] === 'Files') return true;
    }
    return false;
  }

  function loadImageElement(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('decode failed'));
      img.src = url;
    });
  }

  /** Shrink big uploads before they go into the browser's storage. */
  async function prepareImage(file) {
    if (file.type === 'image/gif') return file;

    const url = URL.createObjectURL(file);
    try {
      const img = await loadImageElement(url);
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h) return file;

      const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
      if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return file;

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
      return blob || file;
    } catch (err) {
      return file;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** Rebuild the deck from the server photos plus this browser's photos. */
  async function rebuildWithLocal() {
    const local = await loadLocalPhotos();
    const next = finalize([...state.serverPhotos, ...local]);
    const oldUrls = state.photos.filter((photo) => photo.source === 'local').map((photo) => photo.url);

    if (next.length === 0) {
      state.photos = [];
      state.n = 0;
      state.ready = false;
      state.activeEl = null;
      deck.replaceChildren();
      ticksEl.replaceChildren();
      ticksEl.hidden = true;
      countCurrentEl.textContent = '00';
      countTotalEl.textContent = '00';
      showStatus(
        '<strong>Nothing here yet</strong>' +
          'Drop a few images into the <code>photos</code> folder, or add your own from this device.',
        true
      );
      oldUrls.forEach((url) => URL.revokeObjectURL(url));
      return;
    }

    hideStatus();
    mount(next);
    oldUrls.forEach((url) => URL.revokeObjectURL(url));
  }

  async function addFiles(files) {
    const images = Array.from(files).filter((file) => /^image\//.test(file.type));
    if (images.length === 0) return;

    toast(images.length === 1 ? 'Adding photo…' : `Adding ${images.length} photos…`);

    const added = [];

    for (const file of images) {
      try {
        const blob = await prepareImage(file);
        const record = {
          id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
          name: file.name || 'photo.jpg',
          type: blob.type || file.type,
          blob,
          addedAt: Date.now(),
          place: '',
          note: '',
          frame: null,
        };
        await dbPut(DB_STORE, record);
        added.push(record);
      } catch (err) {
        /* skip anything the browser refuses to store */
      }
    }

    if (added.length === 0) {
      toast('Could not add those photos');
      return;
    }

    await rebuildWithLocal();

    const firstNew = state.photos.findIndex((photo) => photo.localId === added[0].id);
    if (firstNew >= 0) placeAt(firstNew);

    toast(added.length === 1 ? 'Photo added' : `${added.length} photos added`);
  }

  window.addEventListener('dragenter', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth += 1;
    dropEl.classList.add('is-on');
  });

  window.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (event) => {
    if (!hasFiles(event)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropEl.classList.remove('is-on');
  });

  window.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    dropEl.classList.remove('is-on');
    addFiles(event.dataTransfer.files).catch(() => toast('Could not add those photos'));
  });

  addBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files.length) {
      addFiles(fileInput.files).catch(() => toast('Could not add those photos'));
    }
    fileInput.value = '';
  });

  /* ---------------------------------------------------------------- captions */

  let editingIndex = -1;

  function openEditor(index) {
    const photo = state.photos[index];
    if (!photo) return;

    editingIndex = index;
    editorDate.value = photo.date || '';
    editorPlace.value = photo.place;
    editorNote.value = photo.note;
    editorRemove.hidden = photo.source !== 'local';
    editorEl.hidden = false;

    // Start in the first empty field, so a blank border is quick to fill.
    const target = !photo.date ? editorDate : !photo.place ? editorPlace : editorNote;
    target.focus();
    target.select();
  }

  function closeEditor() {
    editingIndex = -1;
    editorEl.hidden = true;
  }

  /** Write a local photo's record back to IndexedDB. */
  async function persistLocal(photo) {
    await dbPut(DB_STORE, {
      id: photo.localId,
      name: photo.name,
      type: photo.blob ? photo.blob.type : 'image/jpeg',
      blob: photo.blob,
      addedAt: photo.addedAt,
      date: photo.date,
      place: photo.place,
      note: photo.note,
      frame: photo.frame,
    });
  }

  async function persistCaption(photo) {
    if (photo.source === 'local') {
      try {
        await persistLocal(photo);
        return true;
      } catch (err) {
        return false;
      }
    }

    // No server (Vercel): keep the edit in this browser instead.
    if (!state.live) {
      try {
        await saveOverride(photo);
        return true;
      } catch (err) {
        return false;
      }
    }

    try {
      const res = await fetch('api/captions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: photo.name, date: photo.date, place: photo.place, note: photo.note }),
      });
      return res.ok;
    } catch (err) {
      return false;
    }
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

    const date = editorDate.value.trim();
    const place = editorPlace.value.trim();
    const note = editorNote.value.trim();
    const previous = { date: photo.date, place: photo.place, note: photo.note };

    closeEditor();

    photo.date = date;
    photo.place = place;
    photo.note = note;
    refreshCaption(index);

    if (await persistCaption(photo)) {
      toast(date || place || note ? 'Caption saved' : 'Caption cleared');
      return;
    }

    photo.date = previous.date;
    photo.place = previous.place;
    photo.note = previous.note;
    refreshCaption(index);
    toast('Could not save the caption');
  }

  async function removeLocalPhoto(index) {
    const photo = state.photos[index];
    if (!photo || photo.source !== 'local') return;

    closeEditor();

    try {
      await dbDelete(DB_STORE, photo.localId);
    } catch (err) {
      toast('Could not remove that photo');
      return;
    }

    const keep = Math.min(index, Math.max(0, state.photos.length - 2));
    await rebuildWithLocal();

    if (state.photos.length > 0) placeAt(Math.min(keep, state.photos.length - 1));

    toast('Photo removed');
  }

  editorRemove.addEventListener('click', () => {
    const index = editingIndex;
    if (index >= 0) removeLocalPhoto(index);
  });

  deck.addEventListener('click', (event) => {
    const btn = event.target.closest ? event.target.closest('.polaroid__caption-btn') : null;
    if (!btn) return;
    openEditor(Number(btn.dataset.index));
  });

  editorEl.addEventListener('submit', saveEditor);
  editorCancel.addEventListener('click', closeEditor);

  document.addEventListener('pointerdown', (event) => {
    if (editorEl.hidden) return;
    if (editorEl.contains(event.target)) return;
    if (event.target.closest && event.target.closest('.polaroid__caption-btn')) return;
    closeEditor();
  });

  /* ------------------------------------------------------------------ frame */

  let frameEl = null;
  const framePointers = new Map();
  let frameDrag = null;
  let framePinch = null;
  let frameSaveTimer = 0;

  function currentFrame() {
    const photo = state.photos[state.framing];
    return photo && photo.frame ? { ...photo.frame } : { zoom: 1, x: 0, y: 0 };
  }

  function applyFrameToAll(index) {
    const photo = state.photos[index];
    if (!photo) return;
    deck.querySelectorAll(`.slide[data-index="${index}"] img`).forEach((img) => {
      applyFrame(img, photo.frame);
    });
  }

  function updateFramerUI() {
    const frame = currentFrame();
    framerZoom.value = String(frame.zoom);
    framerValue.textContent = frame.zoom.toFixed(1) + '×';
  }

  function setFrame(next) {
    const index = state.framing;
    if (index < 0) return;

    const photo = state.photos[index];
    if (!photo) return;

    const img = frameEl ? frameEl.querySelector('img') : null;
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next.zoom));
    const clamped = clampFrame({ zoom, x: next.x, y: next.y }, img);

    photo.frame =
      clamped.zoom === 1 && Math.abs(clamped.x) < 0.01 && Math.abs(clamped.y) < 0.01 ? null : clamped;

    applyFrameToAll(index);
    updateFramerUI();
    scheduleFrameSave();
  }

  function scheduleFrameSave() {
    clearTimeout(frameSaveTimer);
    frameSaveTimer = setTimeout(flushFrameSave, 500);
  }

  function flushFrameSave() {
    clearTimeout(frameSaveTimer);
    frameSaveTimer = 0;
    if (state.framing >= 0) saveFrame(state.framing);
  }

  async function saveFrame(index) {
    const photo = state.photos[index];
    if (!photo) return;

    try {
      if (photo.source === 'local') {
        await persistLocal(photo);
        return;
      }

      if (!state.live) {
        await saveOverride(photo);
        return;
      }

      const res = await fetch('api/frames', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: photo.name, frame: photo.frame }),
      });
      if (!res.ok) throw new Error('save failed');
    } catch (err) {
      toast('Could not save the frame');
    }
  }

  function pinchDistance() {
    const points = Array.from(framePointers.values());
    if (points.length < 2) return 0;
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) || 1;
  }

  function onFrameDown(event) {
    if (state.framing < 0 || !frameEl) return;

    event.preventDefault();
    try {
      frameEl.setPointerCapture(event.pointerId);
    } catch (err) {
      /* capture is best-effort */
    }

    framePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (framePointers.size === 1) {
      const frame = currentFrame();
      frameDrag = { px: event.clientX, py: event.clientY, x: frame.x, y: frame.y };
      framePinch = null;
    } else if (framePointers.size === 2) {
      framePinch = { distance: pinchDistance(), zoom: currentFrame().zoom };
      frameDrag = null;
    }
  }

  function onFrameMove(event) {
    if (state.framing < 0 || !frameEl || !framePointers.has(event.pointerId)) return;

    framePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (framePointers.size >= 2 && framePinch) {
      const frame = currentFrame();
      setFrame({
        zoom: framePinch.zoom * (pinchDistance() / framePinch.distance),
        x: frame.x,
        y: frame.y,
      });
      return;
    }

    if (!frameDrag) return;

    const width = frameEl.offsetWidth || 1;
    const height = frameEl.offsetHeight || 1;
    const frame = currentFrame();

    setFrame({
      zoom: frame.zoom,
      x: frameDrag.x + ((event.clientX - frameDrag.px) / width) * 100,
      y: frameDrag.y + ((event.clientY - frameDrag.py) / height) * 100,
    });
  }

  function onFrameUp(event) {
    framePointers.delete(event.pointerId);

    if (framePointers.size === 0) {
      frameDrag = null;
      framePinch = null;
      flushFrameSave();
      return;
    }

    if (framePointers.size === 1) {
      const frame = currentFrame();
      const point = framePointers.values().next().value;
      frameDrag = { px: point.x, py: point.y, x: frame.x, y: frame.y };
      framePinch = null;
    }
  }

  function attachFrameGestures(el) {
    frameEl = el;
    el.addEventListener('pointerdown', onFrameDown);
    el.addEventListener('pointermove', onFrameMove);
    el.addEventListener('pointerup', onFrameUp);
    el.addEventListener('pointercancel', onFrameUp);
  }

  function detachFrameGestures() {
    if (!frameEl) return;
    frameEl.removeEventListener('pointerdown', onFrameDown);
    frameEl.removeEventListener('pointermove', onFrameMove);
    frameEl.removeEventListener('pointerup', onFrameUp);
    frameEl.removeEventListener('pointercancel', onFrameUp);
    frameEl = null;
    framePointers.clear();
    frameDrag = null;
    framePinch = null;
  }

  function enterFrame(index, el) {
    const photo = state.photos[index];
    if (!photo) return;

    if (state.framing >= 0) exitFrame();

    state.framing = index;
    document.documentElement.classList.add('is-framing');
    framerEl.hidden = false;
    updateFramerUI();

    const target = el || deck.querySelector('.slide.is-active .polaroid__photo');
    if (target) attachFrameGestures(target);
  }

  function exitFrame() {
    if (state.framing < 0) return;

    const index = state.framing;
    clearTimeout(frameSaveTimer);
    frameSaveTimer = 0;

    state.framing = -1;
    document.documentElement.classList.remove('is-framing');
    framerEl.hidden = true;
    detachFrameGestures();

    saveFrame(index);
  }

  deck.addEventListener('click', (event) => {
    const btn = event.target.closest ? event.target.closest('.polaroid__frame-btn') : null;
    if (!btn) return;
    enterFrame(Number(btn.dataset.index), btn.closest('.polaroid__photo'));
  });

  framerZoom.addEventListener('input', () => {
    const frame = currentFrame();
    setFrame({ zoom: Number(framerZoom.value), x: frame.x, y: frame.y });
  });

  framerIn.addEventListener('click', () => {
    const frame = currentFrame();
    setFrame({ zoom: frame.zoom + 0.15, x: frame.x, y: frame.y });
  });

  framerOut.addEventListener('click', () => {
    const frame = currentFrame();
    setFrame({ zoom: frame.zoom - 0.15, x: frame.x, y: frame.y });
  });

  framerReset.addEventListener('click', () => {
    setFrame({ zoom: 1, x: 0, y: 0 });
  });

  framerDone.addEventListener('click', exitFrame);

  /* ----------------------------------------------------------------- export */

  const EXPORT_WIDTH = 1000;

  /** Shorten a line with an ellipsis so it fits. */
  function fitText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;

    let out = text;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out.trimEnd() + '…';
  }

  /** Break a line into at most `maxLines` lines, ellipsising the overflow. */
  function wrapText(ctx, text, maxWidth, maxLines) {
    const words = text.split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';

    for (let i = 0; i < words.length; i++) {
      const next = line ? line + ' ' + words[i] : words[i];

      if (ctx.measureText(next).width <= maxWidth || !line) {
        line = next;
        continue;
      }

      lines.push(line);
      line = words[i];

      if (lines.length === maxLines - 1) {
        lines.push(fitText(ctx, words.slice(i).join(' '), maxWidth));
        return lines;
      }
    }

    if (line) lines.push(line);
    return lines;
  }

  /** Paint the border text onto the exported canvas. */
  function drawCaption(ctx, photo, width, pad, size, bottom) {
    const serif = 'Georgia, "Times New Roman", serif';
    const sans = '"Segoe UI", Helvetica, Arial, sans-serif';

    const placeSize = width * 0.036;
    const noteSize = width * 0.028;
    const dateSize = width * 0.019;
    const gap = width * 0.012;
    const maxWidth = width * 0.82;
    const hasCaption = Boolean(photo.place || photo.note);

    const blocks = [];

    if (photo.place) {
      const font = `italic ${placeSize}px ${serif}`;
      ctx.font = font;
      blocks.push({ font, lines: [fitText(ctx, photo.place, maxWidth)], size: placeSize, color: '#46423a', height: 1.15 });
    }

    if (photo.note) {
      const font = `italic ${noteSize}px ${serif}`;
      ctx.font = font;
      blocks.push({ font, lines: wrapText(ctx, photo.note, maxWidth, 2), size: noteSize, color: '#6f6a60', height: 1.25 });
    }

    if (photo.date) {
      if (hasCaption) {
        const font = `500 ${dateSize}px ${sans}`;
        blocks.push({
          font,
          lines: [photo.date.toUpperCase()],
          size: dateSize,
          color: '#9c968b',
          height: 1,
          tracking: dateSize * 0.18,
        });
      } else {
        const font = `italic ${placeSize}px ${serif}`;
        ctx.font = font;
        blocks.push({ font, lines: [photo.date], size: placeSize, color: '#46423a', height: 1.15 });
      }
    }

    if (blocks.length === 0) return;

    const total =
      blocks.reduce((sum, block) => sum + block.lines.length * block.size * block.height, 0) +
      gap * (blocks.length - 1);

    let y = pad + size + (bottom - total) / 2;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    blocks.forEach((block, index) => {
      ctx.font = block.font;
      ctx.fillStyle = block.color;
      if ('letterSpacing' in ctx) ctx.letterSpacing = (block.tracking || 0).toFixed(1) + 'px';

      block.lines.forEach((line) => {
        ctx.fillText(line, width / 2, y);
        y += block.size * block.height;
      });

      if (index < blocks.length - 1) y += gap;
    });

    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  }

  /** Render the polaroid — paper, photo, print look and caption — to a PNG. */
  async function exportPolaroid(photo) {
    const img = await loadImageElement(photo.url);

    const width = EXPORT_WIDTH;
    const height = Math.round((width * 107) / 88);
    const pad = Math.round(width * 0.051);
    const size = width - pad * 2;
    const bottom = height - pad - size;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(0, 0, width, height);

    const frame = photo.frame || { zoom: 1, x: 0, y: 0 };
    const cover = Math.max(size / img.naturalWidth, size / img.naturalHeight);
    const drawWidth = img.naturalWidth * cover * frame.zoom;
    const drawHeight = img.naturalHeight * cover * frame.zoom;
    const centreX = pad + size / 2 + (frame.x / 100) * size;
    const centreY = pad + size / 2 + (frame.y / 100) * size;

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad, pad, size, size);
    ctx.clip();

    const filter = getComputedStyle(document.documentElement).getPropertyValue('--photo-filter').trim();
    if (filter && filter !== 'none') ctx.filter = filter;
    ctx.drawImage(img, centreX - drawWidth / 2, centreY - drawHeight / 2, drawWidth, drawHeight);
    ctx.filter = 'none';

    const root = document.documentElement;
    const film = root.classList.contains('look-film');
    const bw = root.classList.contains('look-bw');

    if (film && !bw) {
      ctx.globalCompositeOperation = 'soft-light';

      const warm = ctx.createRadialGradient(
        pad + size * 0.5,
        pad + size * 0.24,
        0,
        pad + size * 0.5,
        pad + size * 0.24,
        size * 0.78
      );
      warm.addColorStop(0, 'rgba(255, 226, 168, 0.9)');
      warm.addColorStop(0.62, 'rgba(255, 226, 168, 0)');
      ctx.fillStyle = warm;
      ctx.fillRect(pad, pad, size, size);

      const cast = ctx.createLinearGradient(pad, pad, pad + size, pad + size);
      cast.addColorStop(0, 'rgba(255, 184, 100, 0.6)');
      cast.addColorStop(0.46, 'rgba(255, 255, 255, 0)');
      cast.addColorStop(1, 'rgba(56, 126, 158, 0.55)');
      ctx.fillStyle = cast;
      ctx.fillRect(pad, pad, size, size);

      ctx.globalCompositeOperation = 'source-over';
    }

    if (film || bw) {
      const vignette = ctx.createRadialGradient(
        pad + size * 0.5,
        pad + size * 0.44,
        size * 0.24,
        pad + size * 0.5,
        pad + size * 0.44,
        size * 0.59
      );
      vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vignette.addColorStop(1, 'rgba(44, 31, 17, 0.34)');
      ctx.fillStyle = vignette;
      ctx.fillRect(pad, pad, size, size);

      ctx.fillStyle = 'rgba(255, 246, 228, 0.09)';
      ctx.fillRect(pad, pad, size, size);
    }

    ctx.restore();

    drawCaption(ctx, photo, width, pad, size, bottom);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('export failed');

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = (photo.name.replace(/\.[^.]+$/, '') || 'polaroid') + '.png';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  deck.addEventListener('click', (event) => {
    const btn = event.target.closest ? event.target.closest('.polaroid__save-btn') : null;
    if (!btn) return;

    const photo = state.photos[Number(btn.dataset.index)];
    if (!photo) return;

    exportPolaroid(photo)
      .then(() => toast('Saved PNG'))
      .catch(() => toast('Could not save the PNG'));
  });

  /* ------------------------------------------------------------------- help */

  function openHelp() {
    helpEl.hidden = false;
    helpClose.focus();
  }

  function closeHelp() {
    helpEl.hidden = true;
    helpBtn.focus();
  }

  helpBtn.addEventListener('click', openHelp);
  helpClose.addEventListener('click', closeHelp);

  helpEl.addEventListener('click', (event) => {
    if (event.target === helpEl) closeHelp();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;

    if (!helpEl.hidden) {
      closeHelp();
      return;
    }
    if (!editorEl.hidden) {
      closeEditor();
      return;
    }
    if (state.framing >= 0) exitFrame();
  });

  /* ------------------------------------------------------------------- boot */

  async function init() {
    initTheme();
    initLooks();
    initDate();
    hintEl.textContent = coarsePointer.matches ? 'Swipe' : 'Scroll';

    const { photos, captions, frames, live } = await loadPhotos();

    if (!photos) {
      showStatus(
        '<strong>No photo list found</strong>' +
          'Start the local server with <code>npm start</code>, then open ' +
          '<code>http://localhost:5173</code>.'
      );
      return;
    }

    state.live = live;

    const overrides = live ? {} : await loadOverrides();
    state.serverPhotos = applyOverrides(normalizeServer(photos, captions, frames), overrides);

    const local = await loadLocalPhotos();
    const list = finalize([...state.serverPhotos, ...local]);

    if (list.length === 0) {
      showStatus(
        '<strong>Nothing here yet</strong>' +
          'Drop a few images into the <code>photos</code> folder, or add your own from this device.',
        true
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
