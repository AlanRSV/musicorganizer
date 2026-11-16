// Missing songs: compare an album with its tracklist on MusicBrainz, hand the missing songs to the
// Nicotine+ Playlist Import plugin as a CSV, and bring the downloaded files back into the album.
// The pure parts are tested in test/rechord.test.js; the network part reuses tagcheck.js.

import { buildPath, extOf, albumArtistOf } from './rules.js';
import { normName } from './coversearch.js';
import { matchTracks, normTitle, findReleases, getRelease, isCompilationSingle } from './tagcheck.js';
import { VARIOUS } from './naming.js';

/** The release's songs that none of the album's tracks matched. */
export function missingFrom(tracks, rel) {
  const got = new Set(matchTracks(tracks, rel).filter(Boolean));
  return rel.tracks.filter((rt) => !got.has(rt));
}

/**
 * A wanted song, as stored until it's downloaded: enough to find the album again (key, folder)
 * and to tag and name the downloaded file the way the album's tracks are.
 */
export function wantedItem(album, rel, rt) {
  const t0 = album.tracks[0];
  return {
    id: `${album.key}\u0001${rt.disc}\u0001${rt.no}`,
    albumKey: album.key,
    albumTitle: album.title,
    dir: t0?.dir || '',
    tags: { album: t0?.tags.album || rel.title, albumartist: albumArtistOf(t0 || { tags: {} }) || rel.artist, year: t0?.tags.year ?? (Number(rel.year) || null) },
    release: { id: rel.id, title: rel.title, discs: rel.discs },
    song: { title: rt.title, artist: rt.artist, disc: rt.disc, no: rt.no, of: rt.of, length: rt.length },
  };
}

/** The artist to search Nicotine+ with: the album's artist (file names usually carry it), else the song's. */
export function searchArtist(item) {
  const aa = item.tags.albumartist || '';
  return aa && !VARIOUS.test(aa.trim()) ? aa : item.song.artist;
}

/** The CSV the Nicotine+ Playlist Import plugin reads (Exportify's columns). */
export function wantedCsv(items) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['"Track Name","Artist Name(s)","Album Name","Duration (ms)"'];
  for (const it of items) lines.push([it.song.title, searchArtist(it), it.tags.album, it.song.length ?? ''].map(q).join(','));
  return lines.join('\r\n') + '\r\n';
}

/** A file's title for matching: its title tag, else its name without "01 - " and "Artist - ". */
function fileTitle(f, artist) {
  if (f.tags.title) return f.tags.title;
  let s = f.name.replace(/\.[^.]+$/, '').replace(/^\s*\d{1,3}\s*[-._)]?\s*/, '');
  const a = normName(artist);
  const dash = s.indexOf(' - ');
  if (dash > 0 && normName(s.slice(0, dash)) === a) s = s.slice(dash + 3);
  return s;
}

/**
 * Downloaded files for wanted songs: same title (featured artists ignored), the artist in its tags
 * or path, length within 5 s when both are known. Each file is used once; FLAC is preferred over
 * other formats, then the closest length. Returns [{ item, file }].
 */
export function matchDownloads(files, items, playable) {
  const used = new Set();
  const out = [];
  for (const it of items) {
    const want = normTitle(it.song.title);
    const artists = [searchArtist(it), it.song.artist].map(normName).filter(Boolean);
    const len = it.song.length ? it.song.length / 1000 : null;
    const hits = files.filter((f) => {
      if (used.has(f) || !playable(f.name)) return false;
      if (normTitle(fileTitle(f, it.song.artist)) !== want) return false;
      const where = normName(`${f.tags.artist} ${f.tags.albumartist} ${f.path}`);
      if (artists.length && !artists.some((a) => where.includes(a))) return false;
      return !len || !f.format?.duration || Math.abs(f.format.duration - len) <= 5;
    });
    const off = (f) => (len && f.format?.duration ? Math.abs(f.format.duration - len) : 0);
    hits.sort((a, b) => (extOf(b.name) === 'flac') - (extOf(a.name) === 'flac') || off(a) - off(b));
    if (hits[0]) { used.add(hits[0]); out.push({ item: it, file: hits[0] }); }
  }
  return out;
}

/** Where a downloaded file goes: the album's folder, named by the Organize pattern's last part. */
export function targetPath(item, fileName, pattern, dir = item.dir) {
  const t = { name: fileName, tags: { ...item.tags, title: item.song.title, artist: item.song.artist, track: item.song.no, disc: item.song.disc } };
  const name = buildPath(pattern, t, { multiDisc: item.release?.discs > 1 }).split('/').pop();
  return dir ? `${dir}/${name}` : name;
}

/** The tags written on a downloaded file so it joins its album. */
export function tagPatch(item) {
  const p = {
    title: item.song.title,
    artist: item.song.artist,
    album: item.tags.album,
    albumartist: item.tags.albumartist,
    track: { no: item.song.no, of: item.song.of || null },
  };
  if (item.release.discs > 1) p.disk = { no: item.song.disc, of: item.release.discs };
  if (item.tags.year) p.date = String(item.tags.year);
  return p;
}

// ---- network (browser) ----

/**
 * The release an album is most likely from: of the first few candidates with at least as many
 * tracks, the one most tracks match; on a tie, the one with the fewest tracks (the plain edition,
 * so a deluxe edition's bonus songs don't count as missing). null if none matches any track.
 */
export async function bestRelease(album, { signal, onStep } = {}) {
  if (isCompilationSingle(album)) return null;
  const cands = await findReleases(album, { signal });
  const tries = cands.filter((r) => !r.compilation && (!r.trackCount || r.trackCount >= album.tracks.length)).slice(0, 3);
  let best = null, bestScore = 0;
  for (const r of tries) {
    onStep?.();
    const rel = await getRelease(r.id, { signal });
    const score = matchTracks(album.tracks, rel).filter(Boolean).length;
    if (score > bestScore || (score === bestScore && best && rel.tracks.length < best.tracks.length)) { best = rel; bestScore = score; }
  }
  return best;
}
