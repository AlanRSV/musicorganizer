// Pure logic for importing playlists (Exportify CSV or pasted lists) and matching them to local files.
// Tested in test/playlists.test.js.

import { naturalCompare, sanitizeSegment, FIRMWARES } from './rules.js';

const utf8Len = (s) => new TextEncoder().encode(s).length;

/**
 * ReChord's playlist limits (ReChord firmware/services/lib_m3u.h): 20 lists shown (its favourites
 * included), 2048 entries a list, lines cut at 299 bytes, file names under 32 bytes (longer: not listed).
 */
export const RECHORD_LISTS = { maxLists: 20, maxEntries: 2048, maxLineBytes: 299, maxFileNameBytes: 31 };

/** Where a playlist file goes ('' = the folder's root) and its name, for the chosen firmware. */
export function playlistFileName(name, fw = FIRMWARES.recho) {
  let stem = sanitizeSegment(name, 'Playlist');
  if (!fw.listsDir) return `${stem}.m3u`;
  // ReChord writes FAVORITE.M3U and PL_001..PL_999.M3U itself: never take those names.
  if (/^(favorite|pl_\d{3})$/i.test(stem)) stem += '_';
  while (utf8Len(`${stem}.m3u`) > RECHORD_LISTS.maxFileNameBytes) {
    stem = [...stem].slice(0, -1).join('').replace(/[. ]+$/, '');
  }
  return `${stem || 'Playlist'}.m3u`;
}

/** Path from folder `fromDir` to `path` (both relative to the root, '/'-separated). */
export function relativePath(fromDir, path) {
  const from = fromDir ? fromDir.split('/') : [];
  const to = path.split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i].toLowerCase() === to[i].toLowerCase()) i++;
  return [...Array(from.length - i).fill('..'), ...to.slice(i)].join('/');
}

/** RFC 4180-style CSV parser: quoted fields, escaped quotes, newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let i = 0;
  let inQuotes = false;
  text = text.replace(/^﻿/, '');
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ',') { row.push(field); field = ''; i++; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += c; i++;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

function findCol(header, ...names) {
  const h = header.map((x) => x.trim().toLowerCase());
  for (const n of names) {
    const i = h.indexOf(n.toLowerCase());
    if (i >= 0) return i;
  }
  return -1;
}

// Column names that hold the song title (Exportify's "Track Name", other exports' "Song" or "Title").
const TITLE_COLUMNS = ['Track Name', 'Song', 'Song Name', 'Track', 'Title', 'Name'];

/** Milliseconds from "3:25", "1:02:03", milliseconds (inMs, or a large number) or seconds; null if unknown. */
function durationMs(value, inMs) {
  const v = value.trim();
  if (!v) return null;
  if (v.includes(':')) {
    const parts = v.split(':').map(Number);
    if (parts.some((p) => !Number.isInteger(p))) return null;
    return parts.reduce((s, p) => s * 60 + p, 0) * 1000 || null;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || !n) return null;
  return inMs || n > 36000 ? n : n * 1000;
}

/**
 * Turn a playlist CSV (Exportify, or any export with a Song/Title and an Artist column)
 * (or a plain "Artist - Title" list, one per line) into
 * [{ title, artists: [], album, durationMs }].
 */
export function readPlaylistRows(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const firstLine = trimmed.split(/\r?\n/, 1)[0];
  const firstCells = (parseCsv(firstLine)[0] || []).map((h) => h.trim().toLowerCase());
  const looksCsv = firstCells.length > 1 && TITLE_COLUMNS.some((n) => firstCells.includes(n.toLowerCase()));
  if (looksCsv) {
    const rows = parseCsv(trimmed).map((r) => r.map((f) => f.trim()));
    const header = rows.shift();
    const ti = findCol(header, ...TITLE_COLUMNS);
    const ai = findCol(header, 'Artist Name(s)', 'Artist Name', 'Artist Names', 'Artists', 'Artist');
    const ali = findCol(header, 'Album Name', 'Album');
    const di = findCol(header, 'Duration (ms)', 'Track Duration (ms)', 'Duration');
    const inMs = di >= 0 && /ms/i.test(header[di]);
    return rows
      .map((r) => ({
        title: (r[ti] || '').trim(),
        // Exportify separates multiple artists with ";" (older versions use ",").
        artists: ai >= 0 ? (r[ai] || '').split(/\s*[;,]\s*/).map((s) => s.trim()).filter(Boolean) : [],
        album: ali >= 0 ? (r[ali] || '').trim() : '',
        durationMs: di >= 0 ? durationMs(r[di] || '', inMs) : null,
      }))
      .filter((r) => r.title);
  }
  // Plain list: "Artist - Title" or just "Title".
  return trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    return m ? { title: m[2].trim(), artists: [m[1].trim()], album: '', durationMs: null } : { title: line, artists: [], album: '', durationMs: null };
  });
}

/** Normalise a title for matching: drops accents, "feat." credits, remaster/version notes and punctuation. */
// Unicode-aware: keeps letters and digits from every script (Japanese, Korean, Cyrillic…), folds
// full-width characters, and drops only Latin accents (é → e) so kana marks like ゛ stay intact.
const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').normalize('NFC').toLowerCase();
const NON_WORD = /[^\p{L}\p{N}]+/gu;

export function normTitle(s) {
  return fold(s)
    .replace(/[([](?:feat|ft|with|featuring)\.?\s[^)\]]*[)\]]/g, ' ')
    .replace(/\s(?:feat|ft|featuring)\.?\s.*$/, ' ')
    .replace(/\s[-–—]\s.*(?:remaster|version|edit|mix|live|mono|stereo|bonus|demo|acoustic|radio).*$/, ' ')
    .replace(/[([][^)\]]*(?:remaster|version|edit|mono|stereo|bonus|deluxe)[^)\]]*[)\]]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(NON_WORD, ' ')
    .trim();
}

export function normArtist(s) {
  return fold(s)
    .replace(/^the\s+/, '')
    .replace(/&/g, ' and ')
    .replace(NON_WORD, ' ')
    .trim();
}

/**
 * Match playlist rows to local tracks.
 * Returns [{ row, track|null, status: 'found' | 'likely' | 'missing' }].
 * found  = same title and a shared artist
 * likely = same title, artist doesn't match but it's the only file with that title and length is close
 */
export function matchPlaylist(rows, tracks) {
  const byTitle = new Map();
  for (const t of tracks) {
    const k = normTitle(t.tags?.title || t.name.replace(/\.[^.]+$/, '').replace(/^\d+[\s._-]*/, ''));
    if (!k) continue;
    if (!byTitle.has(k)) byTitle.set(k, []);
    byTitle.get(k).push(t);
  }
  return rows.map((row) => {
    const cands = byTitle.get(normTitle(row.title)) || [];
    if (!cands.length) return { row, track: null, status: 'missing' };
    const rowArtists = row.artists.map(normArtist).filter(Boolean);
    const durDiff = (t) => (row.durationMs && t.format?.duration ? Math.abs(t.format.duration - row.durationMs / 1000) : 0);
    const artistOk = (t) => {
      if (!rowArtists.length) return true;
      const local = `${normArtist(t.tags?.artist)} | ${normArtist(t.tags?.albumartist)}`;
      return rowArtists.some((a) => a && local.includes(a));
    };
    const rowAlbum = normTitle(row.album);
    const albumOk = (t) => (rowAlbum && normTitle(t.tags?.album) === rowAlbum ? 1 : 0);
    const quality = (t) => (t.format?.lossless ? 1e7 : 0) + (t.format?.bitrate || 0);
    const close = (t) => (durDiff(t) <= 3 ? 0 : durDiff(t));
    const good = cands.filter(artistOk).sort((a, b) =>
      albumOk(b) - albumOk(a) || close(a) - close(b) || quality(b) - quality(a) || naturalCompare(a.path, b.path));
    if (good.length) return { row, track: good[0], status: 'found' };
    if (cands.length === 1 && (!row.durationMs || durDiff(cands[0]) <= 3)) return { row, track: cands[0], status: 'likely' };
    return { row, track: null, status: 'missing' };
  });
}

/**
 * Build an extended M3U playlist. Paths are relative to `listsDir`, the folder the playlist is saved
 * in ('' = the root). Returns { text, written, tooLong, cut }: entries whose path line is longer than
 * maxLineBytes are left out (tooLong), and entries past maxEntries are cut.
 */
export function buildPlaylist(name, matches, { listsDir = '', maxEntries = Infinity, maxLineBytes = Infinity } = {}) {
  const lines = ['#EXTM3U', `#PLAYLIST:${name}`];
  let written = 0, tooLong = 0, cut = 0;
  for (const m of matches) {
    if (!m.track) continue;
    const line = relativePath(listsDir, m.track.path);
    if (utf8Len(line) > maxLineBytes) { tooLong++; continue; }
    if (written >= maxEntries) { cut++; continue; }
    const secs = Math.round(m.track.format?.duration || (m.row.durationMs || 0) / 1000) || -1;
    const artist = m.track.tags?.artist || m.row.artists.join(', ');
    const title = m.track.tags?.title || m.row.title;
    lines.push(`#EXTINF:${secs},${artist ? artist + ' - ' : ''}${title}`);
    lines.push(line);
    written++;
  }
  return { text: lines.join('\r\n') + '\r\n', written, tooLong, cut };
}

/** The playlist as the chosen firmware wants it: { dir, fileName, text, written, tooLong, cut }. */
export function playlistFor(name, matches, fw = FIRMWARES.recho) {
  const limits = fw.listsDir ? { maxEntries: RECHORD_LISTS.maxEntries, maxLineBytes: RECHORD_LISTS.maxLineBytes } : {};
  return { dir: fw.listsDir, fileName: playlistFileName(name, fw), ...buildPlaylist(name, matches, { listsDir: fw.listsDir, ...limits }) };
}

/** Extended M3U with paths from the root (the RECHO layout: the playlist sits beside the music). */
export function buildM3u(name, matches) {
  return buildPlaylist(name, matches).text;
}

/**
 * The file a playlist line points at, for a list in folder `listDir`: { rooted, form, back } —
 * rooted: its path from the root ('/'-separated); form(x): path x written the way the line was
 * (relative, "/x" or "X:/x"); back: the line used '\'. Null for blank lines, comments, URLs and
 * device paths ("/Internal/...", "/SD/...").
 */
export function lineTarget(line, listDir = '') {
  line = String(line ?? '').trim();
  if (!line || line.startsWith('#') || /^[a-z][a-z0-9+.-]*:\/\//i.test(line)) return null;
  const back = line.includes('\\') && !line.includes('/');
  const p = line.replace(/\\/g, '/');
  const drive = p.match(/^([A-Za-z]:)\/(.*)$/);
  if (drive) return { rooted: drive[2], form: (x) => `${drive[1]}/${x}`, back };
  if (/^\/(internal|sd)\//i.test(p)) return null;
  if (p.startsWith('/')) return { rooted: p.replace(/^\/+/, ''), form: (x) => `/${x}`, back };
  const segs = listDir ? listDir.split('/') : [];
  for (const s of p.split('/')) {
    if (s === '..') segs.pop();
    else if (s && s !== '.') segs.push(s);
  }
  return { rooted: segs.join('/'), form: (x) => relativePath(listDir, x), back };
}

/**
 * Point a playlist's entries at files that moved. `moves` maps old -> new paths (relative to the
 * root, '/'-separated; looked up case-insensitively); `listDir` is the folder the playlist is in.
 * Reads the path forms ReChord reads: relative ("..", "."), from the root ("/x", "\x", "X:\x"),
 * '\' or '/'. Each changed line keeps its form and separator; device paths ("/Internal/...",
 * "/SD/..."), URLs and lines for files that didn't move are left as they are.
 * Returns { text, changed }.
 */
export function rewriteM3u(text, moves, listDir = '') {
  const byLower = new Map([...moves].map(([from, to]) => [from.toLowerCase(), to]));
  let changed = 0;
  const parts = text.split(/(\r?\n)/);
  for (let i = 0; i < parts.length; i += 2) {
    const raw = parts[i];
    const line = raw.trim();
    const target = lineTarget(line, listDir);
    if (!target) continue;
    const to = byLower.get(target.rooted.toLowerCase());
    if (!to) continue;
    let out = target.form(to);
    if (target.back) out = out.replace(/\//g, '\\');
    parts[i] = raw.replace(line, () => out);   // (a function: no "$&" patterns from file names)
    changed++;
  }
  return { text: parts.join(''), changed };
}

/**
 * Songs that weren't found, as a CSV in Exportify's column format, so the Nicotine+
 * Playlist Import plugin (or anything that reads Exportify files) can use it.
 */
export function missingCsv(matches) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['"Track Name","Artist Name(s)","Album Name","Duration (ms)"'];
  for (const m of matches) {
    if (m.status !== 'missing') continue;
    lines.push([m.row.title, m.row.artists.join(';'), m.row.album, m.row.durationMs ?? ''].map(q).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}
