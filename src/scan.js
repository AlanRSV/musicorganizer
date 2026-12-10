// Reads tags and audio info from each file with music-metadata (runs in the browser).

import { parseBlob, selectCover } from 'music-metadata';
import { PLAYABLE_EXT, extOf } from './rules.js';
import { toRecord, fromRecord } from './tagcache.js';

function first(v) {
  return Array.isArray(v) ? v[0] : v;
}

/**
 * A track for a file. With `cache` (a Map of path to record, see tagcache.js), a file that hasn't
 * changed since it was last read takes its tags from there, and a file read now is put in it.
 */
export async function readTrack(entry, id, cache = null) {
  const file = await entry.handle.getFile();
  const t = {
    id,
    path: entry.path,
    name: entry.name,
    dir: entry.dir,
    handle: entry.handle,
    parent: entry.parent,
    size: file.size,
    tags: {},
    format: {},
    error: null,
  };
  const kept = cache && fromRecord(cache.get(entry.path), file);
  if (kept) return Object.assign(t, kept);
  try {
    const md = await parseBlob(file, { skipCovers: true, duration: false });
    const c = md.common;
    t.tags = {
      title: c.title || '',
      artist: c.artist || first(c.artists) || '',
      albumartist: c.albumartist || '',
      album: c.album || '',
      track: c.track?.no ?? null,
      tracks: c.track?.of ?? null,
      disc: c.disk?.no ?? null,
      discs: c.disk?.of ?? null,
      year: c.year ?? null,
      genre: first(c.genre) || '',
      compilation: !!c.compilation,
      mbAlbum: c.musicbrainz_albumid || '',
    };
    t.hasLyrics = (c.lyrics || []).some((l) => (l.text || '').trim() || l.syncText?.length);
    t.rg = { track: !!c.replaygain_track_gain, album: !!c.replaygain_album_gain };
    const f = md.format;
    t.format = {
      codec: f.codec || '',
      sampleRate: f.sampleRate || null,
      bitsPerSample: f.bitsPerSample || null,
      bitrate: f.bitrate || null,
      duration: f.duration || null,
      lossless: !!f.lossless,
    };
  } catch (e) {
    // Unsupported containers just get no tags; a broken playable file is worth flagging.
    if (PLAYABLE_EXT.has(extOf(entry.name))) t.error = e.message || String(e);
  }
  cache?.set(entry.path, toRecord(t, file));
  return t;
}

/**
 * Read many files with limited concurrency. With `cache`, unchanged files come from it, and it
 * ends up holding exactly the files read (removed files drop out).
 */
export async function readAll(entries, onProgress, concurrency = 6, cache = null) {
  const out = new Array(entries.length);
  const fresh = cache && new Map();
  const memo = cache && { get: (p) => cache.get(p), set: (p, r) => fresh.set(p, r) };
  let next = 0;
  let finished = 0;
  async function worker() {
    while (next < entries.length) {
      const i = next++;
      out[i] = await readTrack(entries[i], i + 1, memo);
      if (fresh && !fresh.has(entries[i].path)) fresh.set(entries[i].path, cache.get(entries[i].path));
      finished++;
      if (finished % 10 === 0 || finished === entries.length) onProgress?.(finished, entries.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
  if (cache) {
    cache.clear();
    for (const [p, r] of fresh) cache.set(p, r);
  }
  return out;
}

/** Load embedded cover art for one track as an object URL (or null). */
export async function loadCover(track) {
  try {
    const file = await track.handle.getFile();
    const md = await parseBlob(file, { duration: false });
    const pic = selectCover(md.common.picture);
    if (!pic) return null;
    return URL.createObjectURL(new Blob([pic.data], { type: pic.format || 'image/jpeg' }));
  } catch {
    return null;
  }
}
