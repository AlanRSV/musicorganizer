// Making ReChord's cover56.rgb files in the browser: find an album's picture, draw it at 56 x 56,
// write it next to the tracks. The format and the planning are in covers.js.

import { parseBlob, selectCover } from 'music-metadata';
import { COVER_NAME, COVER_SIZE, COVER_BYTES, IMAGE_NAMES, packRgb565, squareCrop } from './covers.js';
import { getDir, writeFileData } from './fsops.js';

/** The album picture for a folder: an image file in it, else the first track with an embedded one. */
export async function coverSource(dirHandle, tracksInDir) {
  const files = new Map();
  for await (const [name, h] of dirHandle.entries()) {
    if (h.kind === 'file') files.set(name.toLowerCase(), h);
  }
  for (const n of IMAGE_NAMES) {
    const h = files.get(n);
    if (h) return { blob: await h.getFile(), from: h.name };
  }
  for (const t of tracksInDir) {
    try {
      const md = await parseBlob(await t.handle.getFile(), { duration: false });
      const pic = selectCover(md.common.picture);
      if (pic) return { blob: new Blob([pic.data], { type: pic.format || 'image/jpeg' }), from: t.name };
    } catch { /* unreadable file: try the next one */ }
  }
  return null;
}

/** A picture as cover56.rgb bytes: centred square, scaled down in halving steps (a clean average). */
export async function renderCover(blob) {
  const bmp = await createImageBitmap(blob);
  try {
    const { sx, sy, s } = squareCrop(bmp.width, bmp.height);
    let cur = { img: bmp, x: sx, y: sy, s };
    while (cur.s > COVER_SIZE * 2) {
      const n = Math.max(COVER_SIZE, Math.round(cur.s / 2));
      const c = new OffscreenCanvas(n, n);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(cur.img, cur.x, cur.y, cur.s, cur.s, 0, 0, n, n);
      cur = { img: c, x: 0, y: 0, s: n };
    }
    const c = new OffscreenCanvas(COVER_SIZE, COVER_SIZE);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur.img, cur.x, cur.y, cur.s, cur.s, 0, 0, COVER_SIZE, COVER_SIZE);
    const px = packRgb565(g.getImageData(0, 0, COVER_SIZE, COVER_SIZE).data);
    if (px.length !== COVER_BYTES) throw new Error('cover size');
    return px;
  } finally {
    bmp.close();
  }
}

/**
 * Make covers for the folders `dirs` (paths from the root) holding `tracks`. Folders in `existing`
 * (a Set, updated as covers are written) are skipped unless `force`.
 * Returns { made, kept, none: [dir], failed: [{ dir, error }] }.
 */
export async function makeCovers(root, tracks, dirs, { existing = new Set(), force = false, onStep } = {}) {
  const byDir = new Map();
  for (const t of tracks) {
    if (!byDir.has(t.dir)) byDir.set(t.dir, []);
    byDir.get(t.dir).push(t);
  }
  const res = { made: 0, kept: 0, none: [], failed: [] };
  let n = 0;
  for (const dir of dirs) {
    onStep?.(n++, dirs.length);
    if (existing.has(dir) && !force) { res.kept++; continue; }
    try {
      const handle = await getDir(root, dir);
      const src = await coverSource(handle, byDir.get(dir) || []);
      if (!src) { res.none.push(dir); continue; }
      const px = await renderCover(src.blob);
      await writeFileData(await handle.getFileHandle(COVER_NAME, { create: true }), px);
      existing.add(dir);
      res.made++;
    } catch (e) {
      res.failed.push({ dir, error: e.message || String(e) });
    }
  }
  onStep?.(dirs.length, dirs.length);
  return res;
}

/**
 * Carry out coverPlan(): read the covers that follow their albums, delete every cover whose music
 * left (followed or orphaned), write the followers into their new folders. Reading everything first
 * means a folder's old cover is gone before another one arrives. Returns { followed, removed, failed }.
 */
export async function applyCoverPlan(root, { follow, remove }, existing) {
  const res = { followed: 0, removed: 0, failed: [] };
  const carried = [];
  for (const f of follow) {
    try {
      const h = await (await getDir(root, f.from)).getFileHandle(COVER_NAME);
      carried.push({ from: f.from, to: f.to, data: new Uint8Array(await (await h.getFile()).arrayBuffer()) });
    } catch (e) {
      res.failed.push({ dir: f.from, error: e.message || String(e) });   // (not read: left where it is)
    }
  }
  const drop = async (dir) => {
    await (await getDir(root, dir)).removeEntry(COVER_NAME);
    existing.delete(dir);
  };
  for (const c of carried) {
    try { await drop(c.from); } catch { /* already gone */ }
  }
  for (const dir of remove) {
    try { await drop(dir); res.removed++; } catch { /* already gone */ }
  }
  for (const c of carried) {
    try {
      await writeFileData(await (await getDir(root, c.to, true)).getFileHandle(COVER_NAME, { create: true }), c.data);
      existing.add(c.to);
      res.followed++;
    } catch (e) {
      res.failed.push({ dir: c.to, error: e.message || String(e) });
    }
  }
  return res;
}
