// Finding song lyrics on LRCLIB (https://lrclib.net): free, no key, open to web pages. Timed
// ("synced") lyrics come as LRC text and are embedded as they are: FLAC's LYRICS tag, MP3's USLT
// frame. Navidrome and most players read LRC timestamps from there. Nothing is sent until the
// user starts a search; each song's title, artist, album and length are sent.
// The pure parts are tested in test/rechord.test.js.

import { normName } from './coversearch.js';
import { normTitle } from './tagcheck.js';

const API = 'https://lrclib.net/api/';
// LRCLIB asks clients to name themselves; browsers can't set User-Agent, so this header is its
// alternative. A generic name only: nothing about the user.
const HEADERS = { 'Lrclib-Client': 'Echo Library 1.0' };
const GAP = 800;   // ms between requests: identified clients get about 90 a minute

/** The /api/get query for a track; null if it has no title or artist to search with. */
export function lyricsQuery(t) {
  const title = (t.tags.title || '').trim(), artist = (t.tags.artist || t.tags.albumartist || '').trim();
  if (!title || !artist) return null;
  const q = { track_name: title, artist_name: artist };
  if (t.tags.album) q.album_name = t.tags.album;
  if (t.format?.duration) q.duration = String(Math.round(t.format.duration));
  return q;
}

/** An LRCLIB record as { kind: 'synced' | 'plain' | 'instrumental', text }; null if it has nothing. */
export function lyricsOf(rec, preferSynced = true) {
  if (!rec) return null;
  if (rec.instrumental) return { kind: 'instrumental', text: '' };
  const synced = (rec.syncedLyrics || '').trim(), plain = (rec.plainLyrics || '').trim();
  if (synced && (preferSynced || !plain)) return { kind: 'synced', text: synced };
  if (plain) return { kind: 'plain', text: plain };
  return null;
}

/**
 * The best search result for a track: same title (featured artists ignored), the artist matching,
 * length within 3 s when both are known; ones with synced lyrics first, then the closest length.
 */
export function pickResult(results, t) {
  const title = normTitle(t.tags.title), artist = normName(t.tags.artist || t.tags.albumartist);
  const dur = t.format?.duration;
  const ok = (results || []).filter((r) => {
    if (normTitle(r.trackName) !== title) return false;
    const ra = normName(r.artistName);
    if (artist && !(ra === artist || ra.includes(artist) || artist.includes(ra))) return false;
    return !dur || !r.duration || Math.abs(r.duration - dur) <= 3;
  });
  const off = (r) => (dur && r.duration ? Math.abs(r.duration - dur) : 0);
  return ok.sort((a, b) => !!b.syncedLyrics - !!a.syncedLyrics || off(a) - off(b))[0] || null;
}

/** First lines of lyrics for a preview, timestamps removed. */
export function previewLines(text, n = 4) {
  return text.split('\n').map((l) => l.replace(/^(\[[^\]]*\])+\s*/, '').trim()).filter(Boolean).slice(0, n);
}

// ---- network (browser) ----

let last = 0;
const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

async function get(path, params, signal) {
  for (let attempt = 0; ; attempt++) {
    const gap = GAP - (Date.now() - last);
    if (gap > 0) await wait(gap, signal);
    last = Date.now();
    const r = await fetch(`${API}${path}?${new URLSearchParams(params)}`, { signal, headers: HEADERS });
    if (r.status === 404) return null;
    if (r.ok) return r.json();
    if ((r.status === 429 || r.status === 503) && attempt < 4) {
      const after = Number(r.headers.get('Retry-After')) || 2;
      await wait(after * 1000 * (1 + Math.random() * 0.3), signal);   // as LRCLIB asks: honour it, add jitter
      continue;
    }
    throw new Error(r.status === 429 ? 'LRCLIB is limiting requests. Try again in a minute.' : `LRCLIB answered ${r.status}.`);
  }
}

/**
 * Lyrics for a track: the exact lookup (title, artist, album, length within 2 s), else a search
 * filtered by pickResult. Returns { kind, text, from: { track, artist, album }, exact } or null.
 */
export async function findLyrics(t, { preferSynced = true, signal } = {}) {
  const q = lyricsQuery(t);
  if (!q) return null;
  let rec = await get('get', q, signal);
  let exact = !!rec;
  if (!lyricsOf(rec, preferSynced)) {
    rec = pickResult(await get('search', { track_name: q.track_name, artist_name: q.artist_name }, signal), t);
    exact = false;
  }
  const l = lyricsOf(rec, preferSynced);
  return l && { ...l, exact, from: { track: rec.trackName, artist: rec.artistName, album: rec.albumName } };
}
