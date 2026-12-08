#!/usr/bin/env node
'use strict';

/**
 * Polaroids — a tiny zero-dependency local server.
 *
 *   GET  /                 the gallery
 *   GET  /api/photos       live listing of the photos/ folder
 *   POST /api/photos?name= raw image body, saved into photos/
 *
 * It also writes photos.json on start so the page still works when opened
 * straight from disk (file://).
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const ROOT = __dirname;
const PHOTOS_DIR = path.join(ROOT, 'photos');
const MANIFEST = path.join(ROOT, 'photos.json');
const CAPTIONS = path.join(ROOT, 'captions.json');
const FRAMES = path.join(ROOT, 'frames.json');
const BASE_PORT = Number(process.env.PORT) || 5173;
const MAX_UPLOAD = 80 * 1024 * 1024;

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.tif', '.tiff']);

const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.avif', 'image/avif'],
  ['.bmp', 'image/bmp'],
  ['.tif', 'image/tiff'],
  ['.tiff', 'image/tiff'],
  ['.ico', 'image/x-icon'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.md', 'text/markdown; charset=utf-8'],
]);

const NO_CACHE = new Set(['.html', '.css', '.js', '.mjs', '.json']);

/* ------------------------------------------------------------------ helpers */

function send(res, status, body, headers = {}) {
  const payload = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': payload.length,
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(payload);
}

function sendJson(res, status, value) {
  const payload = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
}

/** Sort key from a filename: YYYYMMDD + HHMMSS when present. */
function sortKey(name) {
  const m = /(20\d{2})(\d{2})(\d{2})(?:[_-]?(\d{2})(\d{2})(\d{2}))?/.exec(name);
  if (!m) return null;

  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const time = m[4] ? m[4] + m[5] + m[6] : '000000';
  return m[1] + m[2] + m[3] + time;
}

function sanitizeName(raw) {
  if (typeof raw !== 'string' || raw === '') return null;

  let name = path.basename(raw).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim();
  if (name === '' || name === '.' || name === '..') return null;

  const ext = path.extname(name);
  if (name.length > 120) name = name.slice(0, 120 - ext.length) + ext;

  return name;
}

/* -------------------------------------------------------------------- photos */

async function listPhotos() {
  let entries;
  try {
    entries = await fsp.readdir(PHOTOS_DIR, { withFileTypes: true });
  } catch (err) {
    return [];
  }

  const files = [];

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    if (!IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) continue;

    const stat = await fsp.stat(path.join(PHOTOS_DIR, entry.name)).catch(() => null);
    if (!stat) continue;

    files.push({
      name: entry.name,
      size: stat.size,
      mtime: stat.mtimeMs,
      key: sortKey(entry.name),
    });
  }

  files.sort((a, b) => {
    if (a.key && b.key && a.key !== b.key) return a.key < b.key ? -1 : 1;
    if (a.key && !b.key) return -1;
    if (!a.key && b.key) return 1;
    if (a.mtime !== b.mtime) return a.mtime - b.mtime;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });

  return files.map((file) => ({
    name: file.name,
    url: 'photos/' + encodeURIComponent(file.name),
    size: file.size,
  }));
}

async function writeManifest() {
  const photos = await listPhotos();
  const captions = await readCaptions();
  const frames = await readFrames();

  const merged = photos.map((photo) => {
    const entry = captions[photo.name];
    const frame = frames[photo.name];
    const out = { ...photo };
    if (entry) {
      out.place = entry.place || '';
      out.note = entry.note || '';
    }
    if (frame) out.frame = frame;
    return out;
  });

  await fsp.writeFile(MANIFEST, JSON.stringify({ photos: merged }, null, 2) + '\n', 'utf8');
  return photos;
}

/* ------------------------------------------------------------- sidecar files */

async function readJsonFile(file) {
  try {
    const raw = await fsp.readFile(file, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    return data;
  } catch (err) {
    return {};
  }
}

async function writeJsonFile(file, data) {
  await fsp.writeFile(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

const readCaptions = () => readJsonFile(CAPTIONS);
const writeCaptions = (data) => writeJsonFile(CAPTIONS, data);
const readFrames = () => readJsonFile(FRAMES);
const writeFrames = (data) => writeJsonFile(FRAMES, data);

/** Trim, collapse whitespace and cap the length of a caption field. */
function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function readJsonBody(req, limit) {
  const chunks = [];
  let size = 0;

  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        return null;
      }
      chunks.push(chunk);
    }
  } catch (err) {
    return null;
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (err) {
    return null;
  }
}

async function handleCaptionSave(req, res) {
  const payload = await readJsonBody(req, 16 * 1024);
  if (!payload || typeof payload !== 'object') return send(res, 400, 'Bad request');

  const name = sanitizeName(payload.name);
  if (!name) return send(res, 400, 'Missing file name');

  const place = cleanText(payload.place);
  const note = cleanText(payload.note);

  const captions = await readCaptions();

  if (place === '' && note === '') delete captions[name];
  else captions[name] = { place, note };

  await writeCaptions(captions);
  await writeManifest();

  return sendJson(res, 200, { name, place, note });
}

/** Clamp a frame to sane values; null means "no adjustment". */
function cleanFrame(value) {
  if (!value || typeof value !== 'object') return null;

  const zoom = Number(value.zoom);
  const x = Number(value.x);
  const y = Number(value.y);
  if (!Number.isFinite(zoom) || !Number.isFinite(x) || !Number.isFinite(y)) return null;

  const frame = {
    zoom: Math.min(4, Math.max(1, Math.round(zoom * 1000) / 1000)),
    x: Math.min(100, Math.max(-100, Math.round(x * 100) / 100)),
    y: Math.min(100, Math.max(-100, Math.round(y * 100) / 100)),
  };

  if (frame.zoom === 1 && frame.x === 0 && frame.y === 0) return null;
  return frame;
}

async function handleFrameSave(req, res) {
  const payload = await readJsonBody(req, 16 * 1024);
  if (!payload || typeof payload !== 'object') return send(res, 400, 'Bad request');

  const name = sanitizeName(payload.name);
  if (!name) return send(res, 400, 'Missing file name');

  const frame = cleanFrame(payload.frame);
  const frames = await readFrames();

  if (frame) frames[name] = frame;
  else delete frames[name];

  await writeFrames(frames);
  await writeManifest();

  return sendJson(res, 200, { name, frame: frames[name] || null });
}

/* ------------------------------------------------------------------- upload */

async function uniquePath(dir, name) {
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let candidate = path.join(dir, name);
  let i = 1;

  for (;;) {
    try {
      await fsp.access(candidate);
    } catch (err) {
      return candidate;
    }
    candidate = path.join(dir, `${base}-${i}${ext}`);
    i += 1;
  }
}

async function handleUpload(req, res, rawName) {
  const name = sanitizeName(rawName);
  if (!name) return send(res, 400, 'Missing or invalid file name');

  const ext = path.extname(name).toLowerCase();
  if (!IMAGE_EXT.has(ext)) return send(res, 415, 'Unsupported image type');

  const chunks = [];
  let size = 0;

  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_UPLOAD) {
        req.destroy();
        return send(res, 413, 'File too large');
      }
      chunks.push(chunk);
    }
  } catch (err) {
    return send(res, 400, 'Upload failed');
  }

  if (size === 0) return send(res, 400, 'Empty upload');

  await fsp.mkdir(PHOTOS_DIR, { recursive: true });
  const target = await uniquePath(PHOTOS_DIR, name);
  await fsp.writeFile(target, Buffer.concat(chunks));
  await writeManifest();

  const saved = path.basename(target);
  console.log(`  + ${saved} (${(size / 1024 / 1024).toFixed(1)} MB)`);

  return sendJson(res, 201, { name: saved, url: 'photos/' + encodeURIComponent(saved) });
}

/* ------------------------------------------------------------------- static */

async function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(ROOT, '.' + relative);

  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    return send(res, 403, 'Forbidden');
  }

  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch (err) {
    return send(res, 404, 'Not found');
  }

  if (!stat.isFile()) return send(res, 404, 'Not found');

  const ext = path.extname(filePath).toLowerCase();
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const cacheControl = NO_CACHE.has(ext) ? 'no-cache' : 'public, max-age=86400';

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl });
    return res.end();
  }

  res.writeHead(200, {
    'Content-Type': MIME.get(ext) || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  });

  if (req.method === 'HEAD') return res.end();

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

/* ------------------------------------------------------------------ routing */

async function handle(req, res) {
  let parsed;
  try {
    parsed = new URL(req.url, 'http://localhost');
  } catch (err) {
    return send(res, 400, 'Bad request');
  }

  let pathname;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch (err) {
    return send(res, 400, 'Bad request');
  }

  if (pathname === '/api/photos') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return sendJson(res, 200, { photos: await listPhotos() });
    }
    if (req.method === 'POST') {
      return handleUpload(req, res, parsed.searchParams.get('name'));
    }
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD, POST' });
  }

  if (pathname === '/api/captions') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return sendJson(res, 200, { captions: await readCaptions() });
    }
    if (req.method === 'POST') {
      return handleCaptionSave(req, res);
    }
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD, POST' });
  }

  if (pathname === '/api/frames') {
    if (req.method === 'GET' || req.method === 'HEAD') {
      return sendJson(res, 200, { frames: await readFrames() });
    }
    if (req.method === 'POST') {
      return handleFrameSave(req, res);
    }
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD, POST' });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  }

  return serveStatic(req, res, pathname);
}

/* --------------------------------------------------------------------- boot */

function lanAddress() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const net of interfaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return null;
}

function listen(port, attemptsLeft) {
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) send(res, 500, 'Server error');
      else res.destroy();
    });
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      listen(port + 1, attemptsLeft - 1);
      return;
    }
    console.error(`\n  Could not start the server: ${err.message}\n`);
    process.exit(1);
  });

  server.listen(port, '0.0.0.0', async () => {
    const photos = await writeManifest();
    const lan = lanAddress();

    console.log('');
    console.log('  Polaroids');
    console.log(`  local    http://localhost:${port}`);
    if (lan) console.log(`  network  http://${lan}:${port}`);
    console.log(`  photos   ${PHOTOS_DIR}  (${photos.length} found)`);
    console.log('');
    console.log('  Drop images into that folder, or drag them onto the page.');
    console.log('  Ctrl+C to stop.');
    console.log('');
  });
}

listen(BASE_PORT, 12);
