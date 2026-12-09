'use strict';

/**
 * Shared gallery helpers — used by the local server and by build.js.
 * Nothing here writes to the photos folder; it only reads and merges.
 */

const fsp = require('node:fs/promises');
const path = require('node:path');

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.tif', '.tiff']);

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

async function listPhotos(photosDir) {
  let entries;
  try {
    entries = await fsp.readdir(photosDir, { withFileTypes: true });
  } catch (err) {
    return [];
  }

  const files = [];

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    if (!IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) continue;

    const stat = await fsp.stat(path.join(photosDir, entry.name)).catch(() => null);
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

/** Photos with their captions and frames folded in — the shape the client reads. */
async function buildManifest(root) {
  const photos = await listPhotos(path.join(root, 'photos'));
  const captions = await readJsonFile(path.join(root, 'captions.json'));
  const frames = await readJsonFile(path.join(root, 'frames.json'));

  return photos.map((photo) => {
    const entry = captions[photo.name];
    const frame = frames[photo.name];
    const out = { ...photo };

    if (entry) {
      if (typeof entry.date === 'string') out.date = entry.date;
      out.place = entry.place || '';
      out.note = entry.note || '';
    }
    if (frame) out.frame = frame;

    return out;
  });
}

module.exports = { IMAGE_EXT, sortKey, listPhotos, readJsonFile, writeJsonFile, buildManifest };
