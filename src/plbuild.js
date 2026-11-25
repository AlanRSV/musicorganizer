// Pure logic for the playlist builder: reading .m3u files from the player, editing a list (add,
// move, remove, undo), checking it against GILB's limits and writing it back.
// Tested in test/plbuild.test.js.

import { lineTarget, relativePath, matchPlaylist, RECHORD_LISTS } from './playlists.js';

const utf8Len = (s) => new TextEncoder().encode(s).length;

let seq = 0;
/** A new entry id, unique in this browser. */
export const newId = () => `e${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * An entry is one line of a playlist:
 *   { id, path }            a file in the library (path from the root)
 *   { id, row }             an imported song ({ title, artists, album, durationMs }), matched live
 *   { id, line, info, secs, path? }   read from a file: its own line and #EXTINF, kept as written
 */

/** Read an .m3u / .m3u8 in folder `listDir`: { name, entries }. name: its #PLAYLIST line, or ''. */
export function parseM3u(text, listDir = '') {
  let name = '';
  let info = null;
  const entries = [];
  for (const raw of String(text).replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      if (/^#PLAYLIST:/i.test(line)) name = line.slice(10).trim();
      else if (/^#EXTINF:/i.test(line)) {
        const body = line.slice(8);
        const comma = body.indexOf(',');
        info = { secs: parseInt(body, 10), text: comma >= 0 ? body.slice(comma + 1).trim() : '' };
      }
      continue;
    }
    const e = { id: newId(), line };
    if (info) {
      e.info = info.text;
      if (Number.isFinite(info.secs) && info.secs >= 0) e.secs = info.secs;
    }
    const target = lineTarget(line, listDir);
    if (target) e.path = target.rooted;
    entries.push(e);
    info = null;
  }
  return { name, entries };
}

/** The name the player shows for a list file: its #PLAYLIST, "Playlist 7" for PL_007.M3U, else the file name. */
export function listTitle(fileName, name = '') {
  if (name) return name;
  const stem = fileName.replace(/\.m3u8?$/i, '');
  const pl = stem.match(/^PL_(\d{3})$/i);
  if (pl) return `Playlist ${Number(pl[1])}`;
  if (/^favorite$/i.test(stem)) return 'Favourites';
  return stem;
}

/**
 * Each entry with the file it plays now:
 * [{ entry, track|null, status }] — status 'ok' (in the library), 'likely' (imported, title matches
 * but the artist differs), 'missing' (imported, not in the library: not written), 'absent' (a path
 * that isn't in the library, such as a file that was removed: written as it was), 'kept' (a line we
 * can't follow, such as the SD card's "/SD/...": written as it was).
 */
export function resolveEntries(entries, tracks) {
  const byPath = new Map(tracks.map((t) => [t.path.toLowerCase(), t]));
  const rowAt = [];
  entries.forEach((e, i) => { if (!e.path && e.row) rowAt.push(i); });
  const matched = new Map();
  if (rowAt.length) matchPlaylist(rowAt.map((i) => entries[i].row), tracks).forEach((m, k) => matched.set(rowAt[k], m));
  return entries.map((entry, i) => {
    if (entry.path) {
      const track = byPath.get(entry.path.toLowerCase()) || null;
      return { entry, track, status: track ? 'ok' : 'absent' };
    }
    if (entry.row) {
      const m = matched.get(i);
      return { entry, track: m.track, status: m.track ? (m.status === 'likely' ? 'likely' : 'ok') : 'missing' };
    }
    return { entry, track: null, status: 'kept' };
  });
}

/** The path line an entry is written as, or null when it isn't written (a missing song). */
export function entryLine(r, listsDir = '') {
  const e = r.entry;
  if (r.status === 'missing') return null;
  if (e.line && (!r.track || (e.path && e.path.toLowerCase() === r.track.path.toLowerCase()))) return e.line;
  if (r.track) return relativePath(listsDir, r.track.path);
  return e.line ?? (e.path ? relativePath(listsDir, e.path) : null);
}

/** The title shown for an entry: { title, artist, secs }. */
export function entryLabel(r) {
  const e = r.entry;
  const t = r.track;
  if (t) {
    return {
      title: t.tags?.title || t.name.replace(/\.[^.]+$/, ''),
      artist: t.tags?.artist || t.tags?.albumartist || '',
      secs: t.format?.duration ? Math.round(t.format.duration) : null,
    };
  }
  if (e.row) return { title: e.row.title, artist: e.row.artists.join(', '), secs: e.row.durationMs ? Math.round(e.row.durationMs / 1000) : null };
  if (e.info) {
    const m = e.info.match(/^(.+?) - (.+)$/);
    return { title: m ? m[2] : e.info, artist: m ? m[1] : '', secs: e.secs ?? null };
  }
  const file = String(e.line || e.path || '').split(/[\\/]/).pop();
  return { title: file.replace(/\.[^.]+$/, ''), artist: '', secs: e.secs ?? null };
}

/**
 * Write a list as an extended M3U, in folder `listsDir`. Lines longer than maxLineBytes are left
 * out (the player would skip them), entries past maxEntries are cut, missing songs aren't written.
 * Returns { text, written, tooLong, cut, missing }.
 */
export function buildListText(name, resolved, { listsDir = '', maxEntries = Infinity, maxLineBytes = Infinity } = {}) {
  const lines = ['#EXTM3U', `#PLAYLIST:${String(name).replace(/[\r\n]+/g, ' ')}`];
  let written = 0, tooLong = 0, cut = 0, missing = 0;
  for (const r of resolved) {
    const line = entryLine(r, listsDir);
    if (line == null) { missing++; continue; }
    if (utf8Len(line) > maxLineBytes) { tooLong++; continue; }
    if (written >= maxEntries) { cut++; continue; }
    const l = entryLabel(r);
    const text = r.track || r.entry.row ? `${l.artist ? l.artist + ' - ' : ''}${l.title}` : (r.entry.info ?? l.title);
    lines.push(`#EXTINF:${l.secs ?? -1},${text}`);
    lines.push(line);
    written++;
  }
  return { text: lines.join('\r\n') + '\r\n', written, tooLong, cut, missing };
}

/** The firmware's limits for a list in its folder (none for RECHO). */
export function limitsFor(fw) {
  return fw.listsDir ? { listsDir: fw.listsDir, maxEntries: RECHORD_LISTS.maxEntries, maxLineBytes: RECHORD_LISTS.maxLineBytes } : { listsDir: fw.listsDir || '' };
}

/**
 * How a list stands against the limits: { songs, tooLong: Set of entry ids, over, missing, seconds }.
 * songs: entries that will be written; over: how many of those are past maxEntries.
 */
export function checkList(resolved, { listsDir = '', maxEntries = Infinity, maxLineBytes = Infinity } = {}) {
  const tooLong = new Set();
  let songs = 0, missing = 0, seconds = 0;
  for (const r of resolved) {
    const line = entryLine(r, listsDir);
    if (line == null) { missing++; continue; }
    if (utf8Len(line) > maxLineBytes) { tooLong.add(r.entry.id); continue; }
    songs++;
    seconds += entryLabel(r).secs || 0;
  }
  return { songs: Math.min(songs, maxEntries), over: Math.max(0, songs - maxEntries), tooLong, missing, seconds };
}

// ----- editing -----

/** `items` put in at position `index` (the end when missing or past it). */
export function insertAt(entries, items, index = entries.length) {
  const i = Math.max(0, Math.min(index, entries.length));
  return [...entries.slice(0, i), ...items, ...entries.slice(i)];
}

/** The entries with these ids moved, in their order, to before the entry now at `index`. */
export function moveIds(entries, ids, index) {
  const set = new Set(ids);
  const moving = entries.filter((e) => set.has(e.id));
  if (!moving.length) return entries;
  const before = entries.slice(0, Math.max(0, index)).filter((e) => set.has(e.id)).length;
  const rest = entries.filter((e) => !set.has(e.id));
  return insertAt(rest, moving, index - before);
}

/** The selected entries one step up (-1) or down (+1); a block at the edge stays. */
export function nudgeIds(entries, ids, dir) {
  const set = new Set(ids);
  const out = [...entries];
  const order = dir < 0 ? out.map((_, i) => i) : out.map((_, i) => out.length - 1 - i);
  for (const i of order) {
    const j = i + dir;
    if (!set.has(out[i].id) || j < 0 || j >= out.length || set.has(out[j].id)) continue;
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function removeIds(entries, ids) {
  const set = new Set(ids);
  return entries.filter((e) => !set.has(e.id));
}

/** Entries moved by Organize: path entries follow `moves` (old -> new, case-insensitive). */
export function followMoves(entries, moves) {
  const byLower = new Map([...moves].map(([from, to]) => [from.toLowerCase(), to]));
  let changed = 0;
  const out = entries.map((e) => {
    const to = e.path && byLower.get(e.path.toLowerCase());
    if (!to) return e;
    changed++;
    const { line, ...rest } = e;
    return { ...rest, path: to };
  });
  return changed ? out : entries;
}

/** Undo and redo over whole states ({ name, entries }); `now` is the current one. */
export class History {
  constructor(now, max = 300) { this.now = now; this.past = []; this.future = []; this.max = max; }
  push(next) {
    this.past.push(this.now);
    if (this.past.length > this.max) this.past.shift();
    this.now = next;
    this.future = [];
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  undo() {
    if (!this.past.length) return false;
    this.future.push(this.now);
    this.now = this.past.pop();
    return true;
  }
  redo() {
    if (!this.future.length) return false;
    this.past.push(this.now);
    this.now = this.future.pop();
    return true;
  }
}

/** Does a library song match every word of the search (title, artist, album)? */
const foldText = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function searchWords(q) {
  return foldText(q).split(/\s+/).filter(Boolean);
}
export function trackMatches(t, words) {
  if (!words.length) return true;
  const hay = foldText(`${t.tags?.title || t.name} ${t.tags?.artist || ''} ${t.tags?.albumartist || ''} ${t.tags?.album || ''}`);
  return words.every((w) => hay.includes(w));
}
