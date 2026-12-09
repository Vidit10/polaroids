#!/usr/bin/env node
'use strict';

/**
 * Polaroids — a tiny zero-dependency local server.
 *
 *   GET  /                 the gallery
 *   GET  /api/photos       live listing of the photos/ folder
 *   GET  /api/captions     place and note for each photo
 *   POST /api/captions     save one photo's place and note
 *   GET  /api/frames       crop and zoom for each photo
 *   POST /api/frames       save one photo's crop and zoom
 *
 * This is the local authoring server. The Vercel deployment is static — see
 * build.js — so nothing here is required in production.
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { listPhotos, readJsonFile, writeJsonFile, buildManifest } = require('./lib/gallery');

const ROOT = __dirname;
const PHOTOS_DIR = path.join(ROOT, 'photos');
const MANIFEST = path.join(ROOT, 'photos.json');
const CAPTIONS = path.join(ROOT, 'captions.json');
const FRAMES = path.join(ROOT, 'frames.json');
const BASE_PORT = Number(process.env.PORT) || 5173;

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

/** Strip directories and control characters from a client-supplied filename. */
function sanitizeName(raw) {
  if (typeof raw !== 'string' || raw === '') return null;

  let name = path.basename(raw).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim();
  if (name === '' || name === '.' || name === '..') return null;

  const ext = path.extname(name);
  if (name.length > 120) name = name.slice(0, 120 - ext.length) + ext;

  return name;
}

/* -------------------------------------------------------------------- photos */

async function writeManifest() {
  const merged = await buildManifest(ROOT);
  await fsp.writeFile(MANIFEST, JSON.stringify({ photos: merged }, null, 2) + '\n', 'utf8');
  return merged;
}

/* ------------------------------------------------------------- sidecar files */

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

  const date = cleanText(payload.date);
  const place = cleanText(payload.place);
  const note = cleanText(payload.note);

  const captions = await readCaptions();

  // Always store, so clearing the date sticks instead of re-deriving it from
  // the filename on the next load.
  captions[name] = { date, place, note };

  await writeCaptions(captions);
  await writeManifest();

  return sendJson(res, 200, { name, date, place, note });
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
      return sendJson(res, 200, { photos: await listPhotos(PHOTOS_DIR) });
    }
    return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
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
    console.log('  Add photos by dropping files into that folder.');
    console.log('  Visitors can add their own; those stay in their browser.');
    console.log('  Ctrl+C to stop.');
    console.log('');
  });
}

listen(BASE_PORT, 12);
