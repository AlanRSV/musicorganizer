// Finding an album's cover online: MusicBrainz finds the album (a "release group"), the Cover Art
// Archive serves its front cover. Both are free, need no key and allow requests from a web page.
// MusicBrainz takes about one request a second from a computer and answers 503 above that, so
// searches are spaced out and retried. Nothing is sent until the user presses Search.
// The pure parts (query, parsing, URLs) are tested in test/rechord.test.js.

const MB = 'https://musicbrainz.org/ws/2/release-group/';
const CAA = 'https://coverartarchive.org/release-group/';

/** A value as a Lucene phrase or term: MusicBrainz's search syntax characters escaped. */
export function luceneEscape(s) {
  return String(s ?? '').replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');
}

/** Drop edition notes that keep an exact search from matching: "(Deluxe)", "[Remastered 2011]"... */
export function cleanAlbum(s) {
  return String(s ?? '')
    .replace(/\s*[([][^)\]]*(?:deluxe|remaster|edition|expanded|anniversary|bonus|explicit|version)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+(?:single|ep)$/i, '')
    .trim();
}

/**
 * The search for an album: exact phrases first (`loose` = false), else each word on its own.
 * Artist "Various Artists" or empty searches the album title alone.
 */
export function searchQuery(artist, album, loose = false, field = 'releasegroup') {
  const al = field === 'recording' ? String(album ?? '').trim() : cleanAlbum(album);
  const ar = /^various( artists)?$|^unknown artist$/i.test(String(artist ?? '').trim()) ? '' : String(artist ?? '').trim();
  const phrase = (f, v) => `${f}:"${luceneEscape(v)}"`;
  const words = (f, v) => `${f}:(${v.split(/\s+/).filter(Boolean).map(luceneEscape).join(' ')})`;
  const f = loose ? words : phrase;
  return [al && f(field, al), ar && f('artist', ar)].filter(Boolean).join(' AND ');
}

/** MusicBrainz's answer as [{ id, title, artist, type, year, score }], best first, weak matches dropped. */
export function parseGroups(json, minScore = 60) {
  const order = { Album: 0, EP: 1, Single: 2 };
  return (json?.['release-groups'] || [])
    .filter((g) => (g.score ?? 0) >= minScore)
    .map((g) => ({
      id: g.id,
      title: g.title || '',
      artist: (g['artist-credit'] || []).map((a) => (a.name || a.artist?.name || '') + (a.joinphrase || '')).join(''),
      type: [g['primary-type'], ...(g['secondary-types'] || [])].filter(Boolean).join(' · '),
      year: (g['first-release-date'] || '').slice(0, 4),
      score: g.score ?? 0,
    }))
    .sort((a, b) => b.score - a.score || (order[a.type.split(' · ')[0]] ?? 9) - (order[b.type.split(' · ')[0]] ?? 9));
}

/** A name reduced for comparing: case, accents, punctuation, "the" and "&"/"and" don't matter. */
export function normName(s) {
  return cleanAlbum(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\bthe\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

/**
 * Batch search: the results in the order to try them, each marked `sure` when its title is the
 * album's and its artist is the album's (or the album has none). Sure ones come first; the rest
 * keep MusicBrainz's order and need the user's look before they're used.
 */
export function rankMatches(groups, artist, album) {
  const al = normName(album);
  const ar = /^various( artists)?$|^unknown artist$/i.test(String(artist ?? '').trim()) ? '' : normName(artist);
  const marked = groups.map((g) => {
    const ga = normName(g.artist);
    const sure = !!al && normName(g.title) === al && (!ar || ga === ar || ga.includes(ar) || (!!ga && ar.includes(ga)));
    return { ...g, sure };
  });
  return [...marked.filter((g) => g.sure), ...marked.filter((g) => !g.sure)];
}

/** The Cover Art Archive's front cover of a release group: thumbnail, then the sizes to download. */
export function coverUrls(id) {
  return {
    thumb: `${CAA}${id}/front-250`,
    sizes: [`${CAA}${id}/front-1200`, `${CAA}${id}/front-500`, `${CAA}${id}/front`],
  };
}

// ---- network (browser) ----

let last = 0;                                   // when the last MusicBrainz request went out
const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

const mbGet = (query, signal) => mbFetch(`${MB}?fmt=json&limit=12&query=${encodeURIComponent(query)}`, signal);

/** A MusicBrainz web service URL as JSON, spaced out to MusicBrainz's rate limit and retried when busy. */
export async function mbFetch(url, signal) {
  for (let attempt = 0; ; attempt++) {
    const gap = 1250 - (Date.now() - last);
    if (gap > 0) await wait(gap, signal);
    last = Date.now();
    const r = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (r.ok) return r.json();
    // Busy: back off longer each time (a batch search runs many in a row).
    if (r.status === 503 && attempt < 5) { await wait(2000 * (attempt + 1), signal); continue; }
    throw new Error(r.status === 503 ? 'MusicBrainz is busy. Try again in a moment.' : `MusicBrainz answered ${r.status}.`);
  }
}

/** Search for an album's release groups: exact first, then loose if nothing matched. */
export async function searchAlbums(artist, album, { signal } = {}) {
  const exact = searchQuery(artist, album);
  if (!exact) return [];
  let found = parseGroups(await mbGet(exact, signal));
  if (!found.length) {
    const loose = searchQuery(artist, album, true);
    if (loose !== exact) found = parseGroups(await mbGet(loose, signal));
  }
  return found;
}

/** Download a release group's front cover (1200 px if there is one) as a File; null if it has none. */
export async function downloadCover(id, { signal } = {}) {
  for (const url of coverUrls(id).sizes) {
    const r = await fetch(url, { signal });
    if (r.status === 404) continue;
    if (!r.ok) throw new Error(`Cover Art Archive answered ${r.status}.`);
    const blob = await r.blob();
    return new File([blob], `${id}.jpg`, { type: blob.type || 'image/jpeg' });
  }
  return null;
}
