// Remembering folders between visits (the Nicotine+ watch and download folders). Folder handles
// can't go in localStorage, but IndexedDB keeps them; the browser asks again for permission to
// use one after a restart, on a click.

const DB = 'echo-library', STORE = 'handles';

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

export const loadHandle = (key) => run('readonly', (s) => s.get(key)).catch(() => null);
export const saveHandle = (key, handle) => run('readwrite', (s) => s.put(handle, key)).catch(() => {});

/**
 * A remembered folder with permission granted, else one the user picks now (and it's remembered).
 * Must be called from a click. null if the user cancels.
 */
export async function folderFor(key, { mode = 'read', id, change = false } = {}) {
  let h = change ? null : await loadHandle(key);
  if (h) {
    const opts = { mode };
    if ((await h.queryPermission(opts)) === 'granted' || (await h.requestPermission(opts)) === 'granted') return h;
  }
  try {
    h = await window.showDirectoryPicker({ id: id || key, mode });
  } catch (e) {
    if (e.name === 'AbortError') return null;
    throw e;
  }
  await saveHandle(key, h);
  return h;
}
