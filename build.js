#!/usr/bin/env node
'use strict';

/**
 * Static build for Vercel.
 *
 * Copies the client files and the shared photos into dist/, and bakes
 * photos.json from photos/ + captions.json + frames.json. The deployed site
 * then needs no server at all — the browser reads photos.json directly and
 * keeps visitor uploads in IndexedDB.
 */

const fsp = require('node:fs/promises');
const path = require('node:path');

const { listPhotos, buildManifest } = require('./lib/gallery');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'dist');
const PHOTOS_DIR = path.join(ROOT, 'photos');

const CLIENT_FILES = ['index.html', 'styles.css', 'polaroids.js'];

async function main() {
  await fsp.rm(OUT, { recursive: true, force: true });
  await fsp.mkdir(path.join(OUT, 'photos'), { recursive: true });

  for (const file of CLIENT_FILES) {
    await fsp.copyFile(path.join(ROOT, file), path.join(OUT, file));
  }

  const photos = await listPhotos(PHOTOS_DIR);
  for (const photo of photos) {
    await fsp.copyFile(path.join(PHOTOS_DIR, photo.name), path.join(OUT, 'photos', photo.name));
  }

  const manifest = await buildManifest(ROOT);
  await fsp.writeFile(
    path.join(OUT, 'photos.json'),
    JSON.stringify({ photos: manifest }, null, 2) + '\n',
    'utf8'
  );

  console.log(`  dist/  ${manifest.length} photo(s), ${CLIENT_FILES.length} client files`);

  if (manifest.length === 0) {
    console.warn('');
    console.warn('  ! photos/ is empty, so the deployed gallery will only show the');
    console.warn('    photos a visitor adds themselves. To ship a shared gallery,');
    console.warn('    commit the images — they are git-ignored by default:');
    console.warn('');
    console.warn('      git add -f photos/your-photo.jpg');
    console.warn('');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
