// Pure logic for ReChord's Now Playing covers: the cover56.rgb format and how covers follow albums
// when Organize moves them. No DOM, no file handles: tested in test/covers.test.js. The drawing and
// the file writes are in coverart.js.

/**
 * ReChord reads `cover56.rgb` from the playing track's folder (ReChord firmware/ui/screens.c):
 * 56 x 56 RGB565 little-endian, rows top down, exactly 6,272 bytes, no header, drawn at 2x.
 * Same format as ReChord's tools/make_covers.py.
 */
export const COVER_NAME = 'cover56.rgb';
export const COVER_SIZE = 56;
export const COVER_BYTES = COVER_SIZE * COVER_SIZE * 2;

/** Image files used as the cover before any embedded picture (lower-case; any case on disk). */
export const IMAGE_NAMES = ['cover', 'folder', 'front', 'album'].flatMap((b) => ['.jpg', '.jpeg', '.png'].map((e) => b + e));

/**
 * Album covers set by hand: the longest side is scaled down to COVER_MAX (a cover embedded in every
 * track is stored once per file, so a 4000 px scan would add megabytes to each), saved as JPEG.
 */
export const COVER_MAX = 1000;
export const COVER_FILE = 'cover.jpg';

/** w x h scaled to fit inside max x max, never enlarged: { w, h }. */
export function fitWithin(w, h, max = COVER_MAX) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** The centred square of a w x h picture: { sx, sy, s }. */
export function squareCrop(w, h) {
  const s = Math.min(w, h);
  return { sx: Math.floor((w - s) / 2), sy: Math.floor((h - s) / 2), s };
}

/** RGBA bytes (canvas getImageData order) -> RGB565 little-endian, 2 bytes a pixel. */
export function packRgb565(rgba) {
  const n = rgba.length >> 2;
  const out = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) {
    const r = Math.round((rgba[i * 4] * 31) / 255);
    const g = Math.round((rgba[i * 4 + 1] * 63) / 255);
    const b = Math.round((rgba[i * 4 + 2] * 31) / 255);
    const v = (r << 11) | (g << 5) | b;
    out[i * 2] = v & 0xff;
    out[i * 2 + 1] = v >> 8;
  }
  return out;
}

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

/**
 * What happens to covers when `plan` ([{ from, to }], paths from the root) moves the audio `tracks`.
 * `coverDirs`: folders that hold a cover56.rgb now.
 *   follow: [{ from, to }]  a folder's audio all went to one other folder: its cover goes along
 *   remove: [dir]           a folder keeps no audio, and its cover has nowhere to go (split album,
 *                           or the target already has one): the cover would be an orphan
 *   fill:   [dir]           folders that receive audio and will have no cover: make one
 * A folder that keeps some of its own audio keeps its cover; one that only receives another
 * folder's audio doesn't (that cover is for the music that left).
 */
export function coverPlan(plan, tracks, coverDirs) {
  const moved = new Map(plan.map((m) => [m.from, m.to]));
  const stays = new Set();          // folders that keep some of their own audio
  const dests = new Map();          // source folder -> folders its moved audio goes to
  for (const t of tracks) {
    const to = moved.get(t.path);
    const dest = to === undefined ? t.dir : dirOf(to);
    if (dest === t.dir) {
      stays.add(t.dir);
    } else {
      if (!dests.has(t.dir)) dests.set(t.dir, new Set());
      dests.get(t.dir).add(dest);
    }
  }
  const leaving = [...coverDirs].filter((d) => !stays.has(d));      // covers whose music left
  const hasAfter = new Set([...coverDirs].filter((d) => stays.has(d)));
  const follow = [];
  const remove = [];
  for (const src of leaving) {
    const ds = dests.get(src);
    const only = ds && ds.size === 1 ? [...ds][0] : null;
    if (only !== null && !hasAfter.has(only)) {
      follow.push({ from: src, to: only });
      hasAfter.add(only);
    } else {
      remove.push(src);
    }
  }
  const received = new Set([...dests.values()].flatMap((s) => [...s]));
  const fill = [...received].filter((d) => !hasAfter.has(d)).sort();
  return { follow, remove, fill };
}
