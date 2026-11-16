// Tag writing, with clean-up for Vorbis comments (FLAC, Ogg, Opus). Files tagged by different apps
// can carry the album artist under several names ("ALBUM ARTIST", "ALBUM_ARTIST" and "ALBUMARTIST").
// The writer only updates ALBUMARTIST, and readers take whichever comes first, so a change could be
// written and still not show. Writing the album artist removes the other spellings.

import { updateBuffer } from 'music-metadata';
import { extOf } from './rules.js';

const VORBIS = new Set(['flac', 'ogg', 'oga', 'opus']);
const ALBUM_ARTIST_ALIASES = ['ALBUM ARTIST', 'ALBUM_ARTIST'];

/** The patch to give the writer for this file: aliases of the fields being written are removed. */
export function cleanPatch(name, patch) {
  if (!VORBIS.has(extOf(name)) || patch.albumartist === undefined) return patch;
  const native = { ...(patch.native || {}) };
  for (const k of ALBUM_ARTIST_ALIASES) if (!(k in native)) native[k] = null;
  return { ...patch, native };
}

/** The file's bytes with the patch applied. */
export const writeTags = (file, patch) => updateBuffer(file, cleanPatch(file.name, patch));
