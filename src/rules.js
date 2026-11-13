// Pure logic: no DOM, no file handles. Everything here is unit-tested in test/rules.test.js.

/** Formats RECHO can play (per the RECHO site: FLAC, WAV, MP3). */
export const PLAYABLE_EXT = new Set(['flac', 'wav', 'mp3']);

/** Formats ReChord's folder browser plays (ReChord firmware/services/dirlist.c, dirlist_kind). */
export const RECHORD_EXT = new Set(['flac', 'wav', 'aif', 'aiff', 'aifc', 'mp3', 'mp2', 'm4a', 'm4b', 'mp4', 'alac',
  'ogg', 'oga', 'opus', 'wv', 'dsf', 'dff', 'ape', 'wma', 'asf']);

/** Audio formats we recognise but RECHO can't play. */
export const OTHER_AUDIO_EXT = new Set(['m4a', 'm4b', 'mp4', 'aac', 'alac', 'ogg', 'oga', 'opus', 'ape', 'wma', 'asf',
  'aif', 'aiff', 'aifc', 'mp2', 'dsf', 'dff', 'wv', 'mka']);

/**
 * The player firmwares this app knows. RECHO: playlists beside the music, RECHO.CFG, its format and
 * sample-rate limits. ReChord: playlists in RECHORD/ (paths from there, "../Artist/..."), RECHORD.CFG,
 * the formats above; no rate limits here (its decoders take what the formats allow).
 */
export const FIRMWARES = {
  recho: { id: 'recho', name: 'RECHO', playable: PLAYABLE_EXT, cfg: 'RECHO.CFG', listsDir: '',
    limits: { minRate: 8000, maxRate: 192000, maxBits: 24 } },
  rechord: { id: 'rechord', name: 'ReChord', playable: RECHORD_EXT, cfg: 'RECHORD.CFG', listsDir: 'RECHORD',
    limits: null },
};
export const firmwareOf = (id) => FIRMWARES[id] || FIRMWARES.rechord;
export const isPlayable = (name, fw = FIRMWARES.recho) => fw.playable.has(extOf(name));

export function extOf(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function stemOf(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

export function isAudio(name) {
  const e = extOf(name);
  return PLAYABLE_EXT.has(e) || OTHER_AUDIO_EXT.has(e);
}

/** Natural ("logical") compare: "track2" < "track10", case-insensitive. */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const naturalCompare = (a, b) => collator.compare(a, b);

/**
 * Make one path segment safe for FAT32 / exFAT:
 * strips <>:"/\|?* and control characters, trailing dots/spaces, and caps length.
 */
export function sanitizeSegment(s, fallback = '_') {
  let out = String(s ?? '')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (!out || out === '.' || out === '..') out = fallback;
  if (out.length > 120) out = out.slice(0, 120).replace(/[. ]+$/, '');
  return out;
}

/** Album artist for grouping/folders: album artist tag, else artist. */
export function albumArtistOf(t) {
  return t.tags.albumartist || t.tags.artist || '';
}

export function albumKeyOf(t) {
  const aa = albumArtistOf(t).toLowerCase().trim();
  const al = (t.tags.album || '').toLowerCase().trim();
  // Plain-text key: it ends up in HTML attributes, where a NUL character would be replaced.
  return al ? `album:${JSON.stringify([aa, al])}` : `folder:${t.dir}`;
}

const TOKEN = /\{(\w+)(?::(\d+))?\}/g;

/**
 * Build the new relative path for a track from a pattern such as
 * "{albumartist}/{album}/{track:02} - {title}". The extension is added automatically.
 */
export function buildPath(pattern, t) {
  const tags = t.tags || {};
  const values = {
    artist: tags.artist || 'Unknown Artist',
    albumartist: albumArtistOf(t) || 'Unknown Artist',
    album: tags.album || 'Unknown Album',
    title: tags.title || stemOf(t.name),
    track: tags.track ?? '',
    disc: tags.disc ?? '',
    year: tags.year ?? '',
    genre: tags.genre || 'Unknown Genre',
  };
  const segments = pattern.split('/').map((seg) => seg.trim()).filter(Boolean);
  const built = segments.map((seg, i) => {
    let s = seg.replace(TOKEN, (_, key, pad) => {
      let v = values[key];
      if (v === undefined) return `{${key}}`;
      v = String(v);
      if (pad && v !== '') v = v.padStart(Number(pad), '0');
      return v;
    });
    // Tidy separators left dangling by empty values, e.g. " - Title" when there's no track number.
    s = s.replace(/^[\s\-–_.]+/, '').replace(/[\s\-–_]+$/, '');
    const isFile = i === segments.length - 1;
    return sanitizeSegment(s, isFile ? sanitizeSegment(stemOf(t.name)) : 'Unknown');
  });
  if (!built.length) built.push(sanitizeSegment(stemOf(t.name)));
  built[built.length - 1] += '.' + extOf(t.name);
  return built.join('/');
}

/**
 * Plan moves for every track. Returns [{ track, from, to }] for files that change,
 * resolving collisions by adding " (2)", " (3)"… Unsupported formats go to unsupportedDir
 * (keeping their file name) when given, otherwise they're left alone.
 */
export function planMoves(tracks, pattern, { unsupportedDir = '_Unsupported', playable = PLAYABLE_EXT } = {}) {
  const taken = new Map(); // lower-cased target path -> track id
  const plan = [];
  const sorted = [...tracks].sort((a, b) => naturalCompare(a.path, b.path));

  // Files that won't move keep their spot, so nothing else can be planned onto them.
  // Windows, FAT32 and exFAT ignore letter case in folder names, so "Tyler, the Creator" and
  // "Tyler, The Creator" are the same folder. Reuse the spelling of a folder that already exists
  // (or that an earlier file in this plan creates) so files don't get "moved" onto themselves forever.
  const canon = new Map();
  for (const t of sorted) {
    const parts = t.dir ? t.dir.split('/') : [];
    let prefix = '';
    for (const p of parts) {
      prefix = prefix ? `${prefix}/${p}` : p;
      if (!canon.has(prefix.toLowerCase())) canon.set(prefix.toLowerCase(), prefix);
    }
  }
  const canonicalDir = (dir) => {
    let out = '';
    for (const seg of dir.split('/').filter(Boolean)) {
      const candidate = out ? `${out}/${seg}` : seg;
      const known = canon.get(candidate.toLowerCase());
      if (known) out = known;
      else { canon.set(candidate.toLowerCase(), candidate); out = candidate; }
    }
    return out;
  };

  const targets = new Map();
  for (const t of sorted) {
    let to;
    if (!playable.has(extOf(t.name))) {
      to = unsupportedDir ? `${sanitizeSegment(unsupportedDir)}/${t.name}` : t.path;
    } else {
      to = buildPath(pattern, t);
    }
    const slash = to.lastIndexOf('/');
    if (slash >= 0) to = `${canonicalDir(to.slice(0, slash))}/${to.slice(slash + 1)}`;
    targets.set(t.id, to);
  }
  for (const t of sorted) {
    if (targets.get(t.id) === t.path) taken.set(t.path.toLowerCase(), t.id);
  }
  for (const t of sorted) {
    let to = targets.get(t.id);
    if (to === t.path) continue;
    let candidate = to;
    let n = 2;
    while (taken.has(candidate.toLowerCase()) && taken.get(candidate.toLowerCase()) !== t.id) {
      const slash = to.lastIndexOf('/');
      const dir = slash >= 0 ? to.slice(0, slash + 1) : '';
      const file = to.slice(slash + 1);
      candidate = `${dir}${stemOf(file)} (${n})${file.slice(stemOf(file).length)}`;
      n++;
    }
    taken.set(candidate.toLowerCase(), t.id);
    if (candidate !== t.path) plan.push({ track: t, from: t.path, to: candidate });
  }
  return plan;
}

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Find problems the player's users care about. Returns [{ kind, track, message, fix }].
 * kinds: unplayable | missing-tags | duplicate | out-of-order
 */
export function detectIssues(tracks, fw = FIRMWARES.recho) {
  const issues = [];
  const playable = fw.playable;
  const lim = fw.limits;

  for (const t of tracks) {
    const ext = extOf(t.name);
    if (!playable.has(ext)) {
      issues.push({ kind: 'unplayable', track: t, message: `Can't play (${ext.toUpperCase() || 'unknown'})`, fix: 'Convert to FLAC or MP3 on your PC' });
      continue;
    }
    const f = t.format || {};
    if (lim && f.sampleRate && (f.sampleRate > lim.maxRate || f.sampleRate < lim.minRate)) {
      issues.push({ kind: 'unplayable', track: t, message: `Sample rate ${Math.round(f.sampleRate / 1000)} kHz not supported`, fix: `${fw.name} plays ${lim.minRate / 1000}–${lim.maxRate / 1000} kHz` });
    } else if (lim && f.bitsPerSample && f.bitsPerSample > lim.maxBits) {
      issues.push({ kind: 'unplayable', track: t, message: `${f.bitsPerSample}-bit not supported`, fix: `${fw.name} plays up to ${lim.maxBits}-bit` });
    }
    if (t.error) {
      issues.push({ kind: 'unplayable', track: t, message: 'Could not read file', fix: t.error });
      continue;
    }
    const missing = [];
    if (!t.tags.title) missing.push('title');
    if (!t.tags.artist) missing.push('artist');
    if (!t.tags.album) missing.push('album');
    if (!t.tags.track) missing.push('track #');
    if (missing.length) {
      issues.push({ kind: 'missing-tags', track: t, message: `Missing ${missing.join(', ')}`, fix: 'Edit tags' });
    }
  }

  // Duplicates: same artist + title, durations within 2 s (or unknown).
  const byKey = new Map();
  for (const t of tracks) {
    if (!t.tags.title || !t.tags.artist) continue;
    const k = `${norm(t.tags.artist)}\u0000${norm(t.tags.title)}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(t);
  }
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    const ranked = [...group].sort((a, b) => qualityRank(b) - qualityRank(a));
    const keep = ranked[0];
    for (const t of ranked.slice(1)) {
      const da = keep.format?.duration, db = t.format?.duration;
      if (da && db && Math.abs(da - db) > 2) continue;
      issues.push({ kind: 'duplicate', track: t, other: keep, message: 'Duplicate', fix: `Keep ${keep.path}` });
    }
  }

  // Out of order: inside a folder, file-name order differs from track-number order.
  const byDir = new Map();
  for (const t of tracks) {
    if (!playable.has(extOf(t.name))) continue;
    if (!byDir.has(t.dir)) byDir.set(t.dir, []);
    byDir.get(t.dir).push(t);
  }
  for (const files of byDir.values()) {
    const numbered = files.filter((t) => Number.isFinite(t.tags.track) && t.tags.track > 0);
    if (numbered.length < 2) continue;
    const byName = [...numbered].sort((a, b) => naturalCompare(a.name, b.name));
    const byNum = [...numbered].sort((a, b) => (a.tags.disc || 1) - (b.tags.disc || 1) || a.tags.track - b.tags.track);
    byName.forEach((t, i) => {
      if (t !== byNum[i]) {
        issues.push({ kind: 'out-of-order', track: t, message: 'Plays out of order', fix: `Rename so track ${t.tags.track} sorts in place` });
      }
    });
  }
  return issues;
}

function qualityRank(t) {
  const ext = extOf(t.name);
  const f = t.format || {};
  let r = ext === 'flac' ? 3000 : ext === 'wav' ? 2000 : ext === 'mp3' ? 1000 : 0;
  r += (f.bitsPerSample || 0) * 10 + (f.sampleRate || 0) / 10000 + (f.bitrate || 0) / 1e6;
  return r;
}

export function formatBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function formatDuration(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h ? `${h} h ${m} min` : `${m}:${String(s).padStart(2, '0')}`;
}

export function formatLabel(t) {
  const ext = extOf(t.name).toUpperCase();
  const f = t.format || {};
  if (f.lossless && f.bitsPerSample && f.sampleRate) return `${ext} ${f.bitsPerSample}/${+(f.sampleRate / 1000).toFixed(1)}`;
  if (f.bitrate) return `${ext} ${Math.round(f.bitrate / 1000)}`;
  return ext;
}

/** Group tracks into albums, sorted by album artist then album. */
export function groupAlbums(tracks) {
  const map = new Map();
  for (const t of tracks) {
    const k = albumKeyOf(t);
    if (!map.has(k)) {
      map.set(k, {
        key: k,
        title: t.tags.album || (t.dir.split('/').pop() || 'Loose files'),
        artist: albumArtistOf(t) || 'Unknown Artist',
        tracks: [],
      });
    }
    map.get(k).tracks.push(t);
  }
  const albums = [...map.values()];
  for (const a of albums) {
    a.tracks.sort((x, y) => (x.tags.disc || 1) - (y.tags.disc || 1) || (x.tags.track || 999) - (y.tags.track || 999) || naturalCompare(x.name, y.name));
    a.duration = a.tracks.reduce((s, t) => s + (t.format?.duration || 0), 0);
    const labels = new Set(a.tracks.map(formatLabel));
    a.formatLabel = labels.size === 1 ? [...labels][0] : 'Mixed';
  }
  return albums.sort((a, b) => naturalCompare(a.artist, b.artist) || naturalCompare(a.title, b.title));
}
