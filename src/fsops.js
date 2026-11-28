// File System Access helpers: walking folders, moving files, reading/writing text.

import { isAudio } from './rules.js';
import { COVER_HI_NAME } from './covers.js';

const SKIP_DIRS = new Set(['System Volume Information', '$RECYCLE.BIN', '.Trashes', '.Spotlight-V100', '.fseventsd']);

/**
 * Recursively list audio files: [{ path, name, dir, handle, parent }]. The array also carries
 * `coverDirs`: the folders holding GILB's covers (cover112.rgb: a folder with only the older
 * cover56.rgb counts as without, so "Make missing covers" brings it up to date), and `dirs`: every folder walked, as
 * dir -> { audio: audio files in it, files: names of its other files }.
 */
export async function walk(root, onProgress) {
  const out = [];
  out.coverDirs = new Set();
  out.dirs = new Map();
  async function rec(dirHandle, prefix) {
    const here = { audio: 0, files: [] };
    out.dirs.set(prefix, here);
    for await (const [name, handle] of dirHandle.entries()) {
      if (name.startsWith('.') || name.startsWith('._')) continue;
      if (handle.kind === 'directory') {
        if (SKIP_DIRS.has(name)) continue;
        await rec(handle, prefix ? `${prefix}/${name}` : name);
      } else if (isAudio(name)) {
        out.push({ path: prefix ? `${prefix}/${name}` : name, name, dir: prefix, handle, parent: dirHandle });
        here.audio++;
        if (onProgress && out.length % 25 === 0) onProgress(out.length);
      } else {
        here.files.push(name);
        if (name.toLowerCase() === COVER_HI_NAME) out.coverDirs.add(prefix);
      }
    }
  }
  await rec(root, '');
  return out;
}

export async function getDir(root, relDir, create = false) {
  let d = root;
  for (const part of relDir.split('/').filter(Boolean)) {
    d = await d.getDirectoryHandle(part, { create });
  }
  return d;
}

async function copyThenDelete(fileHandle, srcParent, srcName, destDir, destName) {
  const file = await fileHandle.getFile();
  const newHandle = await destDir.getFileHandle(destName, { create: true });
  const w = await newHandle.createWritable();
  await file.stream().pipeTo(w); // pipeTo closes the writable
  const check = await newHandle.getFile();
  if (check.size !== file.size) throw new Error(`Copy of ${srcName} is incomplete; original kept.`);
  await srcParent.removeEntry(srcName);
  return newHandle;
}

/** Move one file. Uses the native move() when the browser has it, else copy + delete. */
export async function moveFile(root, item, toPath) {
  const slash = toPath.lastIndexOf('/');
  const destDir = await getDir(root, slash >= 0 ? toPath.slice(0, slash) : '', true);
  const destName = toPath.slice(slash + 1);
  if (typeof item.handle.move === 'function') {
    try {
      await item.handle.move(destDir, destName);
      return item.handle;
    } catch (e) {
      // Some file systems or browser versions refuse; fall back below.
    }
  }
  return copyThenDelete(item.handle, item.parent, item.name, destDir, destName);
}

/**
 * Apply a move plan safely. Moves are ordered so a file never lands on a spot another file
 * still occupies; cycles and case-only renames go through a temporary name.
 */
export async function applyPlan(root, plan, onStep) {
  const pending = plan.map((m) => ({ ...m, item: { handle: m.track.handle, parent: m.track.parent, name: m.track.name }, cur: m.from }));
  const done = [];
  const failed = [];
  let tmpN = 0;
  while (pending.length) {
    const occupied = new Map(pending.map((m) => [m.cur.toLowerCase(), m]));
    let idx = pending.findIndex((m) => {
      const blocker = occupied.get(m.to.toLowerCase());
      return !blocker || blocker === m;
    });
    let m;
    let target;
    if (idx === -1) {
      // Cycle: park the first one under a temporary name.
      m = pending[0];
      target = `${m.cur.slice(0, m.cur.lastIndexOf('/') + 1)}.echo-tmp-${Date.now()}-${tmpN++}-${m.item.name}`;
    } else {
      m = pending[idx];
      target = m.to;
      if (m.cur !== m.to && m.cur.toLowerCase() === m.to.toLowerCase()) {
        // Case-only rename: FAT/exFAT treat these as the same name, so hop via a temp name.
        target = `${m.cur.slice(0, m.cur.lastIndexOf('/') + 1)}.echo-tmp-${Date.now()}-${tmpN++}-${m.item.name}`;
      }
    }
    try {
      const newHandle = await moveFile(root, m.item, target);
      const slash = target.lastIndexOf('/');
      m.item = { handle: newHandle, parent: await getDir(root, slash >= 0 ? target.slice(0, slash) : ''), name: target.slice(slash + 1) };
      m.cur = target;
      if (m.cur === m.to) {
        pending.splice(pending.indexOf(m), 1);
        done.push(m);
      }
    } catch (e) {
      pending.splice(pending.indexOf(m), 1);
      failed.push({ ...m, error: e.message || String(e) });
    }
    onStep?.(done.length + failed.length, plan.length);
  }
  return { done, failed };
}

/** Remove folders left empty after organizing (never the root). Returns how many were removed. */
export async function removeEmptyDirs(root) {
  let removed = 0;
  async function rec(dir) {
    let hasContent = false;
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') {
        if (SKIP_DIRS.has(name)) { hasContent = true; continue; }
        const empty = await rec(h);
        if (empty) {
          await dir.removeEntry(name);
          removed++;
        } else {
          hasContent = true;
        }
      } else {
        hasContent = true;
      }
    }
    return !hasContent;
  }
  await rec(root);
  return removed;
}

/** The .m3u / .m3u8 files directly in folder `dir` ('' = root): [{ name, handle }]. Missing folder: []. */
export async function listPlaylistFiles(root, dir) {
  const out = [];
  let d;
  try { d = await getDir(root, dir); } catch { return out; }
  for await (const [name, h] of d.entries()) {
    if (h.kind === 'file' && /\.m3u8?$/i.test(name) && !name.startsWith('.')) out.push({ name, handle: h });
  }
  return out;
}

export async function readTextFile(root, name) {
  try {
    const h = await root.getFileHandle(name);
    return await (await h.getFile()).text();
  } catch {
    return null;
  }
}

export async function writeFileData(handle, data) {
  const w = await handle.createWritable();
  await w.write(data);
  await w.close();
}

export async function ensureWritePermission(handle) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission?.(opts)) === 'granted') return true;
  return (await handle.requestPermission?.(opts)) === 'granted';
}
