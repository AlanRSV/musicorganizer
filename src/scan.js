// Reads tags and audio info from each file with music-metadata (runs in the browser).

import { parseBlob, selectCover } from 'music-metadata';
import { PLAYABLE_EXT, extOf } from './rules.js';

function first(v) {
  return Array.isArray(v) ? v[0] : v;
}

export async function readTrack(entry, id) {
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
  return t;
}

/** Read many files with limited concurrency. */
export async function readAll(entries, onProgress, concurrency = 6) {
  const out = new Array(entries.length);
  let next = 0;
  let finished = 0;
  async function worker() {
    while (next < entries.length) {
      const i = next++;
      out[i] = await readTrack(entries[i], i + 1);
      finished++;
      if (finished % 10 === 0 || finished === entries.length) onProgress?.(finished, entries.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker));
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
