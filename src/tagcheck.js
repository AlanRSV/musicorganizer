// Checking an album's tags against MusicBrainz: find the release, pair each local track with a
// track on it, and list the tags that differ. Nothing is written here; main.js shows the changes and
// writes the ones the user ticks. The pure parts are tested in test/rechord.test.js.

import { mbFetch, searchQuery, normName, cleanAlbum } from './coversearch.js';
import { VARIOUS } from './naming.js';

const WS = 'https://musicbrainz.org/ws/2/';
const credit = (ac) => (ac || []).map((a) => (a.name || a.artist?.name || '') + (a.joinphrase || '')).join('');
const typeOf = (rg) => [rg?.['primary-type'], ...(rg?.['secondary-types'] || [])].filter(Boolean).join(' · ');
const TYPE_ORDER = { Album: 0, EP: 1, Single: 2 };
const OTHER_VERSION = /\b(live|remix|dj-mix|demo|karaoke|instrumental|acoustic)\b/i;

/** A few songs tagged with a Various Artists compilation: look them up by song, not by album. */
export function isCompilationSingle(album) {
  return album.tracks.length <= 3 && (VARIOUS.test(album.artist.trim()) || album.tracks.some((t) => t.tags.compilation));
}

function release(r, fallbackArtist = '') {
  const rg = r['release-group'] || {};
  const media = r.media || [];
  return {
    id: r.id,
    groupId: rg.id || '',
    title: r.title || '',
    artist: credit(r['artist-credit']) || fallbackArtist,
    date: r.date || '',
    year: (r.date || '').slice(0, 4),
    country: r.country || '',
    status: r.status || '',
    trackCount: r['track-count'] ?? media.reduce((s, m) => s + (m['track-count'] || 0), 0),
    format: [...new Set(media.map((m) => m.format).filter(Boolean))].join(' + '),
    type: typeOf(rg),
    compilation: (rg['secondary-types'] || []).includes('Compilation'),
    score: r.score ?? 0,
  };
}

/** Release search results, best first (score, then official releases). */
export function parseReleases(json, minScore = 60) {
  return (json?.releases || [])
    .filter((r) => (r.score ?? 0) >= minScore)
    .map((r) => release(r))
    .sort((a, b) => b.score - a.score || (b.status === 'Official') - (a.status === 'Official'));
}

/**
 * The releases a song is on, from a recording search: compilations and Various Artists releases
 * left out, official ones first, then oldest first (the original release), albums before EPs/singles.
 */
export function parseRecordingReleases(json, minScore = 70, title = '') {
  const seen = new Map();
  // Other versions of the song (live, remix, demo…) aren't where it first came out, unless asked for.
  const other = (s) => OTHER_VERSION.test(s || '') && !OTHER_VERSION.test(title);
  for (const rec of json?.recordings || []) {
    if ((rec.score ?? 0) < minScore || other(rec.disambiguation) || other(rec.title)) continue;
    for (const r of rec.releases || []) {
      const x = release(r, credit(rec['artist-credit']));
      if (x.compilation || other(x.type) || VARIOUS.test(x.artist.trim()) || seen.has(x.id)) continue;
      seen.set(x.id, x);
    }
  }
  return [...seen.values()].sort((a, b) =>
    (b.status === 'Official') - (a.status === 'Official')
    || (a.date || '9999').localeCompare(b.date || '9999')
    || (TYPE_ORDER[a.type.split(' · ')[0]] ?? 9) - (TYPE_ORDER[b.type.split(' · ')[0]] ?? 9));
}

/** A release lookup (inc=recordings+artist-credits+release-groups) as its tracklist. */
export function parseRelease(json) {
  const media = json?.media || [];
  const tracks = [];
  for (const m of media) {
    const of = m['track-count'] ?? (m.tracks || []).length;
    for (const t of m.tracks || []) {
      tracks.push({
        disc: m.position || 1,
        no: t.position ?? (parseInt(t.number, 10) || null),
        of,
        title: t.title || t.recording?.title || '',
        artist: credit(t['artist-credit']) || credit(json['artist-credit']),
        length: t.length ?? t.recording?.length ?? null,
      });
    }
  }
  return { ...release(json), discs: media.length || 1, tracks };
}

/** A song title for comparing: like normName, and featured-artist notes don't matter. */
export function normTitle(s) {
  return normName(String(s ?? '').replace(/\s*[([]\s*(?:feat|ft|featuring|with)\.?\s[^)\]]*[)\]]/gi, '').replace(/\s+(?:feat|ft|featuring)\.?\s.*$/i, ''));
}

/**
 * Pair local tracks with the release's: same title first, then the same disc and track number
 * (when the lengths agree), then a unique length within 2 s. Returns an array like `local`, with
 * the release track or null.
 */
export function matchTracks(local, rel) {
  const used = new Set();
  const out = local.map(() => null);
  const near = (t, r, s) => !t.format?.duration || !r.length || Math.abs(t.format.duration - r.length / 1000) <= s;
  local.forEach((t, i) => {
    const want = normTitle(t.tags.title);
    if (!want) return;
    const hits = rel.tracks.filter((r) => !used.has(r) && normTitle(r.title) === want);
    const r = hits.find((h) => h.no === t.tags.track && h.disc === (t.tags.disc || 1)) || hits.find((h) => near(t, h, 5)) || hits[0];
    if (r) { out[i] = r; used.add(r); }
  });
  local.forEach((t, i) => {
    if (out[i] || !t.tags.track) return;
    const r = rel.tracks.find((x) => !used.has(x) && x.no === t.tags.track && x.disc === (t.tags.disc || 1));
    if (r && r.length && t.format?.duration && near(t, r, 5)) { out[i] = r; used.add(r); }
  });
  local.forEach((t, i) => {
    if (out[i] || !t.format?.duration) return;
    const close = rel.tracks.filter((x) => !used.has(x) && x.length && near(t, x, 2));
    if (close.length === 1) { out[i] = close[0]; used.add(close[0]); }
  });
  return out;
}

/** The value most of the tracks have for a tag. */
function common(tracks, get) {
  const n = new Map();
  for (const t of tracks) { const v = get(t) ?? ''; n.set(v, (n.get(v) || 0) + 1); }
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/**
 * What would change: { album: [{ field, label, from, to }], tracks: [{ track, rt, changes }], unmatched }.
 * Album fields (album, album artist, year) apply to every matched track; track fields are title,
 * artist, track number and disc number. Values that already agree aren't listed.
 */
export function tagChanges(tracks, rel, matches) {
  const matched = tracks.filter((_, i) => matches[i]);
  const album = [];
  const add = (list, field, label, from, to) => {
    if (to === '' || to == null) return;
    if (String(from ?? '') !== String(to)) list.push({ field, label, from: from ?? '', to });
  };
  add(album, 'album', 'Album', common(matched, (t) => t.tags.album), rel.title);
  add(album, 'albumartist', 'Album artist', common(matched, (t) => t.tags.albumartist || t.tags.artist), rel.artist);
  add(album, 'year', 'Year', common(matched, (t) => t.tags.year), rel.year ? Number(rel.year) : '');
  // The release ID is how Navidrome and other servers tell albums apart: tracks with different IDs
  // (from different editions) show as separate albums, so every track gets this release's.
  if (rel.id && matched.some((t) => t.tags.mbAlbum !== rel.id)) {
    const ids = new Set(matched.map((t) => t.tags.mbAlbum || ''));
    const without = matched.filter((t) => !t.tags.mbAlbum).length;
    const from = ids.size > 1 ? `${ids.size} different (${without} track${without === 1 ? '' : 's'} without)`.replace(' (0 tracks without)', '')
      : without ? 'none' : 'another release';
    album.push({ field: 'release', label: 'Release ID (keeps the album together in Navidrome)', from, to: 'this release' });
  }
  const out = [];
  tracks.forEach((t, i) => {
    const rt = matches[i];
    if (!rt) return;
    const changes = [];
    add(changes, 'title', 'Title', t.tags.title, rt.title);
    add(changes, 'artist', 'Artist', t.tags.artist, rt.artist);
    add(changes, 'track', 'Track #', t.tags.track, rt.no);
    if (rel.discs > 1 || (t.tags.disc && t.tags.disc !== rt.disc)) add(changes, 'disc', 'Disc #', t.tags.disc, rt.disc);
    // Leftover counts from another edition ("track 3 of 7, disc 1 of 2" on a 10-track, 1-disc album).
    const discs = rel.discs || 1, nowT = t.tags.tracks, nowD = t.tags.discs;
    if ((rt.of && nowT && nowT !== rt.of) || (nowD && nowD !== discs)) {
      const count = (n, what) => (n ? `${n} ${what}${n === 1 ? '' : 's'}` : '');
      changes.push({ field: 'totals', label: 'Track / disc count',
        from: [count(nowT, 'track'), count(nowD, 'disc')].filter(Boolean).join(', '),
        to: [count(rt.of, 'track'), count(discs, 'disc')].filter(Boolean).join(', ') });
    }
    out.push({ track: t, rt, changes });
  });
  return { album, tracks: out, unmatched: tracks.filter((_, i) => !matches[i]) };
}

/** The music-metadata tag patch for one track: the ticked album fields plus, if `withTrack`, its own. */
export function patchFor(change, albumFields, withTrack, rel) {
  const patch = {};
  for (const f of albumFields) {
    if (f.field === 'album') patch.album = f.to;
    if (f.field === 'albumartist') patch.albumartist = f.to;
    if (f.field === 'year') patch.date = String(f.to);
    if (f.field === 'release') {
      patch.musicbrainz_albumid = rel.id;
      if (rel.groupId) patch.musicbrainz_releasegroupid = rel.groupId;
    }
  }
  if (withTrack) {
    for (const c of change.changes) {
      if (c.field === 'title') patch.title = c.to;
      if (c.field === 'artist') patch.artist = c.to;
      if (c.field === 'track') patch.track = { no: c.to, of: change.rt.of || null };
      if (c.field === 'disc') patch.disk = { no: c.to, of: rel.discs || null };
    }
    if (change.changes.some((c) => c.field === 'totals')) {
      patch.track ||= { no: change.track.tags.track ?? change.rt.no, of: change.rt.of || null };
      patch.disk ||= { no: change.track.tags.disc || change.rt.disc || 1, of: rel.discs || 1 };
    }
  }
  return patch;
}

/**
 * Of the candidate releases, the one most of the album's tracks match: tries up to three (an album
 * has many editions), loading each with `load(id)`. `step(i, n)` reports progress. { rel, score } or null.
 */
export async function pickRelease(album, cands, load, step = () => {}) {
  const comp = isCompilationSingle(album);
  let tries = comp ? cands.slice(0, 1) : cands.filter((r) => !r.trackCount || r.trackCount >= album.tracks.length).slice(0, 3);
  if (!tries.length) tries = cands.slice(0, 1);
  let best = null;
  for (const [i, r] of tries.entries()) {
    step(i, tries.length);
    const rel = await load(r.id);
    const score = matchTracks(album.tracks, rel).filter(Boolean).length;
    if (!best || score > best.score) best = { rel, score };
    if (score === album.tracks.length) break;
  }
  return best;
}

const sameName = (a, b) => !!a && !!b && normName(a) === normName(b);

/**
 * Whether a release is surely this album: the same artist, nearly every track matched, and the same
 * album name (for a song tagged with a compilation: the song is on it and the artist is the song's).
 */
export function isSure(album, rel, score) {
  const n = album.tracks.length;
  if (!score || score < Math.max(1, Math.ceil(n * 0.8))) return false;
  if (isCompilationSingle(album)) return album.tracks.some((t) => sameName(t.tags.artist, rel.artist));
  return sameName(album.artist, rel.artist) && sameName(cleanAlbum(album.title), cleanAlbum(rel.title));
}

// ---- network (browser) ----

/** Candidate releases for an album: by album name, else (and for compilation singles) by its first song. */
export async function findReleases(album, { signal } = {}) {
  const artist = album.artist === 'Unknown Artist' ? '' : album.artist;
  const name = album.tracks[0]?.tags.album || '';
  let found = [];
  if (!isCompilationSingle(album) && name) {
    for (const loose of [false, true]) {
      const q = searchQuery(artist, name, loose, 'release');
      found = parseReleases(await mbFetch(`${WS}release/?fmt=json&limit=15&query=${encodeURIComponent(q)}`, signal));
      if (found.length) break;
    }
  }
  if (!found.length) {
    const t = album.tracks.find((x) => x.tags.title) || album.tracks[0];
    if (!t?.tags.title) return [];
    const q = searchQuery(t.tags.artist, t.tags.title, false, 'recording');
    found = parseRecordingReleases(await mbFetch(`${WS}recording/?fmt=json&limit=25&query=${encodeURIComponent(q)}`, signal), 70, t.tags.title);
  }
  return found;
}

export async function getRelease(id, { signal } = {}) {
  return parseRelease(await mbFetch(`${WS}release/${id}?fmt=json&inc=recordings+artist-credits+release-groups`, signal));
}
