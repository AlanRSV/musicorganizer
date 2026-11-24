// Naming checks for Library health: album names that split one album in two, edition notes,
// single songs tagged with the compilation they came from, albums outside the folder pattern and
// folders with no music left. Pure functions; tested in test/rechord.test.js.

import { cleanAlbum, normName } from './coversearch.js';

export const VARIOUS = /^various( artists)?$/i;

/** The name to keep for albums that are the same once edition notes and spelling are ignored. */
function keeperName(albums) {
  return [...albums].sort((a, b) => b.tracks.length - a.tracks.length || a.title.length - b.title.length)[0].title;
}

/**
 * Naming problems, as [{ type, album?, path, message, fix, target? }]:
 * - split: the same album under two names ("X" and "X (Deluxe Edition)"); target = the name to use
 * - edition: an album name with an edition note ("(Remastered)", "- Single"); target = without it
 * - releases: tracks tagged with different MusicBrainz releases (servers split the album)
 * - compilation: a few songs tagged with a Various Artists compilation as their album
 * - unorganized: an album whose files aren't where Organize's pattern puts them (`plan` = planMoves)
 * - leftover: a folder with no music in it, only other files (`leftovers` = [{ dir, files }])
 */
export function detectNaming(albums, { plan = [], leftovers = [] } = {}) {
  const out = [];
  const tagged = albums.filter((a) => a.key.startsWith('album:'));
  const folderOf = (a) => a.tracks[0]?.dir || '/';

  const groups = new Map();
  for (const a of tagged) {
    const k = `${normName(a.artist)}\u0001${normName(a.title)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  const inSplit = new Set();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const target = keeperName(g);
    for (const a of g) {
      inSplit.add(a);
      if (a.title === target) continue;
      out.push({ type: 'split', album: a, target, path: folderOf(a),
        message: `Same album as “${target}” under another name`,
        fix: `Rename the album to “${target}”, then Organize to merge the folders` });
    }
  }

  for (const a of tagged) {
    if (inSplit.has(a)) continue;
    const clean = cleanAlbum(a.title);
    if (clean && clean !== a.title) {
      out.push({ type: 'edition', album: a, target: clean, path: folderOf(a),
        message: `Album name has an edition note: “${a.title}”`,
        fix: `Rename to “${clean}” (optional)` });
    }
  }

  // Tracks tagged with different MusicBrainz releases: servers like Navidrome show one album per release.
  for (const a of tagged) {
    const ids = new Set(a.tracks.map((t) => t.tags.mbAlbum || ''));
    if (ids.size < 2) continue;
    out.push({ type: 'releases', album: a, path: folderOf(a),
      message: `Tagged as ${ids.size} different releases (Navidrome shows ${ids.size} albums)`,
      fix: 'Check tags online to give every track the same release' });
  }

  for (const a of tagged) {
    if (a.tracks.length > 3) continue;
    if (!VARIOUS.test(a.artist.trim()) && !a.tracks.some((t) => t.tags.compilation)) continue;
    const songs = a.tracks.length === 1 ? `“${a.tracks[0].tags.title || a.tracks[0].name}”` : `${a.tracks.length} songs`;
    out.push({ type: 'compilation', album: a, path: folderOf(a),
      message: `${songs} tagged with the compilation “${a.title}”`,
      fix: 'Check tags online to find the original album' });
  }

  const moving = new Set();
  for (const p of plan) {
    const fromDir = p.from.slice(0, p.from.lastIndexOf('/') + 1), toDir = p.to.slice(0, p.to.lastIndexOf('/') + 1);
    if (fromDir.toLowerCase() !== toDir.toLowerCase()) moving.add(p.track);
  }
  for (const a of albums) {
    const n = a.tracks.filter((t) => moving.has(t)).length;
    if (!n) continue;
    out.push({ type: 'unorganized', album: a, path: folderOf(a),
      message: `${n === a.tracks.length ? 'Not' : `${n} of ${a.tracks.length} tracks not`} in the folder Organize would use`,
      fix: 'Run Organize folders' });
  }

  for (const l of leftovers) {
    const list = l.files.slice(0, 3).join(', ') + (l.files.length > 3 ? `, +${l.files.length - 3} more` : '');
    out.push({ type: 'leftover', path: l.dir, files: l.files,
      message: `No music left: ${list}`, fix: 'Delete the folder' });
  }
  return out;
}

/**
 * Folders whose whole subtree has files but no audio, the top-most of each such subtree.
 * `dirs`: Map dir -> { audio: count of audio files directly in it, files: other file names directly in it }.
 * Skips the root, GILB's folder (GILB, or RECHORD before the rename), folders starting with "_" and folders holding playlists.
 */
export function findLeftovers(dirs) {
  const has = new Map();   // dir -> subtree has audio
  const all = [...dirs.keys()];
  for (const d of all) {
    const sub = all.filter((x) => x === d || x.startsWith(`${d}/`));
    has.set(d, sub.some((x) => dirs.get(x).audio > 0));
  }
  const keep = (d) => {
    if (!d) return false;
    const top = d.split('/')[0];
    if (top === 'GILB' || top === 'RECHORD' || d.split('/').some((p) => p.startsWith('_'))) return false;
    return !has.get(d);
  };
  const out = [];
  for (const d of all.sort()) {
    if (!keep(d)) continue;
    const parent = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '';
    if (parent && keep(parent)) continue;                       // reported with its parent
    const files = all.filter((x) => x === d || x.startsWith(`${d}/`))
      .flatMap((x) => dirs.get(x).files.map((f) => (x === d ? f : `${x.slice(d.length + 1)}/${f}`)));
    if (!files.length || files.some((f) => /\.m3u8?$/i.test(f))) continue;
    out.push({ dir: d, files });
  }
  return out;
}
