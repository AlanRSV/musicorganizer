// Pure logic behind the Player preview: how RECHO lists folders and moves through a play queue.
// Tested in test/device.test.js. Behaviour follows the RECHO site's description; anything it
// doesn't specify (like folders listed before files) is our best guess.

import { naturalCompare, PLAYABLE_EXT, extOf } from './rules.js';

export const PLAY_MODES = ['in order', 'shuffle', 'repeat track', 'repeat all', 'infinite shuffle'];

/** Folders and playable files directly inside `dir` ('' = root), in logical name order. */
export function listDir(tracks, dir) {
  const prefix = dir ? dir + '/' : '';
  const folders = new Set();
  const files = [];
  for (const t of tracks) {
    if (!PLAYABLE_EXT.has(extOf(t.name))) continue;
    if (!t.path.startsWith(prefix)) continue;
    const rest = t.path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash >= 0) folders.add(rest.slice(0, slash));
    else files.push(t);
  }
  return [
    ...[...folders].sort(naturalCompare).map((name) => ({ type: 'folder', name, path: prefix + name })),
    ...files.sort((a, b) => naturalCompare(a.name, b.name)).map((t) => ({ type: 'file', name: t.name, path: t.path, track: t })),
  ];
}

/** Every playable file under `dir`, subfolders included, in browsing order (holding play on a folder). */
export function collectUnder(tracks, dir) {
  const out = [];
  for (const e of listDir(tracks, dir)) {
    if (e.type === 'folder') out.push(...collectUnder(tracks, e.path));
    else out.push(e.track);
  }
  return out;
}

/** Holding vol+/vol− in the file list jumps to the next/previous entry starting with a different letter. */
export function jumpByName(entries, index, dir) {
  if (!entries.length) return index;
  const key = (i) => (entries[i]?.name[0] || '').toLowerCase();
  const start = key(index);
  let i = index;
  while (i + dir >= 0 && i + dir < entries.length) {
    i += dir;
    if (key(i) !== start) {
      if (dir < 0) {
        // land on the first entry of that letter group
        const k = key(i);
        while (i - 1 >= 0 && key(i - 1) === k) i--;
      }
      return i;
    }
  }
  return i;
}

function shuffled(n, first, rand) {
  const order = [...Array(n).keys()].filter((i) => i !== first);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return first == null ? order : [first, ...order];
}

/**
 * A play queue. `items` keep their browsing order; `order` is the sequence actually played.
 * next()/prev() return the index into `items` to play, or null when playback should stop.
 */
export class Queue {
  constructor(items, startIndex = 0, mode = 'in order', rand = Math.random) {
    this.items = items;
    this.rand = rand;
    this.mode = mode;
    this.reorder(startIndex);
  }

  reorder(current) {
    this.order = this.mode === 'shuffle' ? shuffled(this.items.length, current, this.rand) : [...this.items.keys()];
    this.pos = this.order.indexOf(current);
  }

  get current() {
    return this.order[this.pos];
  }

  setMode(mode) {
    const cur = this.current;
    this.mode = mode;
    this.reorder(cur);
  }

  /** Track finished on its own (auto = true) or the user skipped forward (auto = false). */
  next(auto = false) {
    const n = this.items.length;
    if (!n) return null;
    if (this.mode === 'repeat track' && auto) return this.current;
    if (this.mode === 'infinite shuffle') {
      if (n === 1) return this.current;
      let i;
      do { i = Math.floor(this.rand() * n); } while (i === this.current);
      this.pos = this.order.indexOf(i);
      return i;
    }
    if (this.pos + 1 < n) { this.pos++; return this.current; }
    if (this.mode === 'repeat all' || this.mode === 'repeat track') { this.pos = 0; return this.current; }
    return null; // end of queue
  }

  prev() {
    if (!this.items.length) return null;
    if (this.pos > 0) this.pos--;
    else if (this.mode === 'repeat all') this.pos = this.items.length - 1;
    return this.current;
  }
}

/** RECHO volume: whole dB steps, capped at −10 dBFS. */
export const VOLUME_MAX_DB = -10;
export const VOLUME_MIN_DB = -80;
export function clampVolume(db) {
  return Math.max(VOLUME_MIN_DB, Math.min(VOLUME_MAX_DB, Math.round(db)));
}
export const dbToGain = (db) => (db <= VOLUME_MIN_DB ? 0 : 10 ** (db / 20));

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
