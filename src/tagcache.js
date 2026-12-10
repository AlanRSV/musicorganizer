// What a scan read from each file, kept between visits so the next scan skips files that haven't
// changed. A file counts as unchanged when its size and modified time are the same: getFile() gives
// both from the folder listing, without reading the file. Echo Library's own tag edits change the
// modified time, so those files are read again. One record per folder opened (by its name), holding
// every file's entry: one read and one write per scan.

const DB = 'echo-library-tags', STORE = 'folders';
/** Bump when readTrack's fields change, so old records are read again. */
export const CACHE_VERSION = 1;

/** The fields readTrack works out from a file's contents. */
const FIELDS = ['tags', 'format', 'hasLyrics', 'rg', 'error'];

/** The record kept for a track read from a file of this size and modified time. */
export function toRecord(t, file) {
  const r = { v: CACHE_VERSION, size: file.size, mtime: file.lastModified };
  for (const k of FIELDS) if (t[k] !== undefined) r[k] = t[k];
  return r;
}

/** The fields to put on a track from a record, or null if the file isn't the one it was read from. */
export function fromRecord(r, file) {
  if (!r || r.v !== CACHE_VERSION || r.size !== file.size || r.mtime !== file.lastModified) return null;
  const out = {};
  for (const k of FIELDS) if (r[k] !== undefined) out[k] = r[k];
  return out;
}

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** The records for a folder: a Map of path to record (empty if none, or if the browser has no IndexedDB). */
export async function loadTagCache(folder) {
  try {
    const obj = await run('readonly', (s) => s.get(folder));
    return new Map(obj ? Object.entries(obj) : []);
  } catch {
    return new Map();
  }
}

/** Replaces a folder's records: files no longer there drop out. */
export async function saveTagCache(folder, map) {
  try {
    await run('readwrite', (s) => s.put(Object.fromEntries(map), folder));
  } catch { /* the cache only saves time */ }
}
