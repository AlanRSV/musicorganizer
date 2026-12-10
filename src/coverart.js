// Making GILB's cover files in the browser: find an album's picture, draw it at 56 x 56 and
// 112 x 112, write them next to the tracks. The format and the planning are in covers.js.

import { parseBlob, selectCover, updateBuffer } from 'music-metadata';
import { COVER_FILES, COVER_SIZE, COVER_MAX, COVER_FILE, IMAGE_NAMES, packRgb565, squareCrop, fitWithin } from './covers.js';
import { getDir, writeFileData } from './fsops.js';

/** Draw `img` (a region sx, sy, sw, sh of it) at w x h, halving first for a clean downscale. */
function drawScaled(img, sx, sy, sw, sh, w, h, background) {
  let cur = { img, sx, sy, sw, sh };
  while (cur.sw > w * 2 && cur.sh > h * 2) {
    const nw = Math.max(w, Math.round(cur.sw / 2)), nh = Math.max(h, Math.round(cur.sh / 2));
    const c = new OffscreenCanvas(nw, nh);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur.img, cur.sx, cur.sy, cur.sw, cur.sh, 0, 0, nw, nh);
    cur = { img: c, sx: 0, sy: 0, sw: nw, sh: nh };
  }
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d');
  if (background) {            // (JPEG has no transparency: a transparent PNG would turn black)
    g.fillStyle = background;
    g.fillRect(0, 0, w, h);
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(cur.img, cur.sx, cur.sy, cur.sw, cur.sh, 0, 0, w, h);
  return c;
}

/**
 * An image the user picked, ready to save: a JPEG of at most COVER_MAX px a side. A JPEG that's
 * already small enough is kept byte for byte. Returns { blob, data (Uint8Array), width, height }.
 * Throws when the browser can't read it as an image.
 */
export async function prepareCover(file) {
  const bmp = await createImageBitmap(file);
  try {
    const { width, height } = bmp;
    if (file.type === 'image/jpeg' && Math.max(width, height) <= COVER_MAX && file.size <= 1_500_000) {
      return { blob: file, data: new Uint8Array(await file.arrayBuffer()), width, height };
    }
    const { w, h } = fitWithin(width, height);
    const blob = await drawScaled(bmp, 0, 0, width, height, w, h, '#fff').convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    return { blob, data: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
  } finally {
    bmp.close();
  }
}

/**
 * Set an album's cover. `tracks`: the album's tracks; `writable(t)`: whether its tags can be
 * written. Options: embed (in every writable track, replacing its pictures), folderFile (cover.jpg
 * in every folder the album's tracks are in), rechord (remake cover56.rgb there; `existing` is the
 * Set of folders that have one). Returns { embedded: [track], notEmbedded: [track], folders, failed }.
 */
export async function setAlbumCover(root, tracks, cover, { embed, folderFile, rechord, existing = new Set(), writable, onStep } = {}) {
  const res = { embedded: [], notEmbedded: [], folders: 0, failed: [] };
  const dirs = [...new Set(tracks.map((t) => t.dir))];
  const picture = [{ format: 'image/jpeg', type: 'Cover (front)', description: '', data: cover.data, width: cover.width, height: cover.height }];
  const steps = (embed ? tracks.length : 0) + dirs.length;
  let n = 0;
  if (embed) {
    for (const t of tracks) {
      onStep?.(n++, steps, t.name);
      if (!writable(t)) { res.notEmbedded.push(t); continue; }
      try {
        const bytes = await updateBuffer(await t.handle.getFile(), { picture });
        await writeFileData(t.handle, bytes);
        res.embedded.push(t);
      } catch (e) {
        res.failed.push({ what: t.path, error: e.message || String(e) });
      }
    }
  }
  for (const dir of dirs) {
    onStep?.(n++, steps, dir || '/');
    try {
      const d = await getDir(root, dir);
      if (folderFile) await writeFileData(await d.getFileHandle(COVER_FILE, { create: true }), cover.blob);
      if (rechord) {
        await writeCovers(d, cover.blob);
        existing.add(dir);
      }
      res.folders++;
    } catch (e) {
      res.failed.push({ what: dir || '/', error: e.message || String(e) });
    }
  }
  onStep?.(steps, steps, '');
  return res;
}

/** The first cover image file (cover.jpg, folder.jpg...) in one of `dirs`, as an object URL; null if none. */
export async function folderImageUrl(root, dirs) {
  for (const dir of dirs) {
    try {
      const names = new Map();
      for await (const [name, h] of (await getDir(root, dir)).entries()) if (h.kind === 'file') names.set(name.toLowerCase(), h);
      for (const n of IMAGE_NAMES) {
        const h = names.get(n);
        if (h) return URL.createObjectURL(await h.getFile());
      }
    } catch { /* folder gone */ }
  }
  return null;
}

/**
 * Whether an album has a cover: a cover image file beside its tracks, or a picture embedded in
 * one of its first `look` tracks (what the album grid shows). Unreadable files count as no picture.
 */
export async function albumHasCover(root, tracks, look = 3) {
  for (const dir of new Set(tracks.map((t) => t.dir))) {
    try {
      for await (const [name, h] of (await getDir(root, dir)).entries()) {
        if (h.kind === 'file' && IMAGE_NAMES.includes(name.toLowerCase())) return true;
      }
    } catch { /* folder gone */ }
  }
  for (const t of tracks.slice(0, look)) {
    try {
      if (selectCover((await parseBlob(await t.handle.getFile(), { duration: false })).common.picture)) return true;
    } catch { /* unreadable: try the next one */ }
  }
  return false;
}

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

/** A picture as size x size RGB565 bytes (cover56.rgb, cover112.rgb): centred square, scaled down in
 * halving steps (a clean average). */
export async function renderCover(blob, size = COVER_SIZE) {
  const bmp = await createImageBitmap(blob);
  try {
    const { sx, sy, s } = squareCrop(bmp.width, bmp.height);
    let cur = { img: bmp, x: sx, y: sy, s };
    while (cur.s > size * 2) {
      const n = Math.max(size, Math.round(cur.s / 2));
      const c = new OffscreenCanvas(n, n);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(cur.img, cur.x, cur.y, cur.s, cur.s, 0, 0, n, n);
      cur = { img: c, x: 0, y: 0, s: n };
    }
    const c = new OffscreenCanvas(size, size);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur.img, cur.x, cur.y, cur.s, cur.s, 0, 0, size, size);
    const px = packRgb565(g.getImageData(0, 0, size, size).data);
    if (px.length !== size * size * 2) throw new Error('cover size');
    return px;
  } finally {
    bmp.close();
  }
}

/** Write every GILB cover file (cover56.rgb, cover112.rgb) of `blob` into the folder `dirHandle`. */
async function writeCovers(dirHandle, blob) {
  for (const f of COVER_FILES) {
    await writeFileData(await dirHandle.getFileHandle(f.name, { create: true }), await renderCover(blob, f.size));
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
      await writeCovers(handle, src.blob);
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
      const d = await getDir(root, f.from), files = [];
      for (const { name } of COVER_FILES) {
        let h;
        try { h = await d.getFileHandle(name); } catch { continue; }   // (an older folder: cover56.rgb only)
        files.push({ name, data: new Uint8Array(await (await h.getFile()).arrayBuffer()) });
      }
      if (!files.length) throw new Error('no cover file');
      carried.push({ from: f.from, to: f.to, files });
    } catch (e) {
      res.failed.push({ dir: f.from, error: e.message || String(e) });   // (not read: left where it is)
    }
  }
  const drop = async (dir) => {
    const d = await getDir(root, dir);
    let gone = 0;
    for (const { name } of COVER_FILES) {
      try { await d.removeEntry(name); gone++; } catch { /* not there */ }
    }
    existing.delete(dir);
    if (!gone) throw new Error('no cover file');
  };
  for (const c of carried) {
    try { await drop(c.from); } catch { /* already gone */ }
  }
  for (const dir of remove) {
    try { await drop(dir); res.removed++; } catch { /* already gone */ }
  }
  for (const c of carried) {
    try {
      const d = await getDir(root, c.to, true);
      for (const f of c.files) await writeFileData(await d.getFileHandle(f.name, { create: true }), f.data);
      existing.add(c.to);
      res.followed++;
    } catch (e) {
      res.failed.push({ dir: c.to, error: e.message || String(e) });
    }
  }
  return res;
}

/**
 * Carry out picturePlan(): copy each picture into the folders its album's audio went to, then, in
 * the folders that keep none of their audio, delete the originals whose copies are all in place.
 * A folder that already has a picture of that name keeps its own: it counts as in place when it's
 * the same size (the same picture, as when two discs of one album meet), otherwise the original
 * stays where it was, so nothing is lost. Returns { copied, cleared, kept: [dir] }.
 */
export async function applyPicturePlan(root, { copies, clear }) {
  const res = { copied: 0, cleared: 0, kept: [] };
  const listings = new Map();   // folder -> Map(lower-case name -> file handle)
  const listing = async (dir, create) => {
    if (listings.has(dir)) return listings.get(dir);
    const d = await getDir(root, dir, create);
    const m = new Map();
    for await (const [n, h] of d.entries()) if (h.kind === 'file') m.set(n.toLowerCase(), h);
    const out = { d, m };
    listings.set(dir, out);
    return out;
  };
  const missed = new Set();     // "dir/name" of originals with a copy not in place
  for (const c of copies) {
    try {
      const src = (await listing(c.from)).m.get(c.name.toLowerCase());
      if (!src) continue;
      const file = await src.getFile();
      const dst = await listing(c.to, true);
      const there = dst.m.get(c.name.toLowerCase());
      if (there) {
        if ((await there.getFile()).size !== file.size) missed.add(`${c.from}/${c.name}`);
        continue;
      }
      const h = await dst.d.getFileHandle(c.name, { create: true });
      await writeFileData(h, new Uint8Array(await file.arrayBuffer()));
      dst.m.set(c.name.toLowerCase(), h);
      res.copied++;
    } catch {
      missed.add(`${c.from}/${c.name}`);
    }
  }
  for (const dir of clear) {
    let left = false;
    for (const name of new Set(copies.filter((c) => c.from === dir).map((c) => c.name))) {
      if (missed.has(`${dir}/${name}`)) { left = true; continue; }
      try { await (await listing(dir)).d.removeEntry(name); res.cleared++; } catch { left = true; }
    }
    if (left) res.kept.push(dir);
  }
  return res;
}
