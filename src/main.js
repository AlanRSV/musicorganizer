import { updateBuffer } from 'music-metadata';
import {
  PLAYABLE_EXT, extOf, stemOf, groupAlbums, detectIssues, planMoves, buildPath,
  formatBytes, formatDuration, formatLabel, sanitizeSegment, FIRMWARES, firmwareOf, isPlayable, naturalCompare,
} from './rules.js';
import {
  walk, applyPlan, removeEmptyDirs, readTextFile, writeFileData, ensureWritePermission, moveFile, getDir,
  listPlaylistFiles,
} from './fsops.js';
import { readAll, readTrack, loadCover } from './scan.js';
import { readPlaylistRows, playlistFileName, rewriteM3u, missingCsv, RECHORD_LISTS } from './playlists.js';
import { newId, parseM3u, listTitle, resolveEntries, entryLabel, buildListText, limitsFor, checkList, insertAt, moveIds,
  nudgeIds, removeIds, followMoves, History, searchWords, trackMatches } from './plbuild.js';
import { coverPlan, COVER_NAME, COVER_HI_NAME, COVER_FILE, COVER_MAX } from './covers.js';
import { makeCovers, applyCoverPlan, prepareCover, setAlbumCover, folderImageUrl, albumHasCover } from './coverart.js';
import { searchAlbums, downloadCover, coverUrls, rankMatches } from './coversearch.js';
import { mountPlayer, playerDebug } from './player.js';
import { detectNaming, findLeftovers } from './naming.js';
import { findLyrics, previewLines } from './lyrics.js';
import { findReleases, getRelease, matchTracks, tagChanges, patchFor, isCompilationSingle, normTitle, pickRelease, isSure } from './tagcheck.js';
import { missingFrom, wantedItem, wantedCsv, matchDownloads, targetPath, tagPatch, bestRelease } from './missing.js';
import { folderFor } from './handles.js';
import { writeTags } from './tagwrite.js';
import { measure, replayGainPatches, decodeRate } from './loudness.js';
import { SPLASH_W, SPLASH_H, SPLASH_BYTES, SPLASH_DIR, SPLASH_NAME, rgb565ToRgba, renderSplash } from './splash.js';
import { TIME_DIR, TIME_NAME, timeFileText } from './playerclock.js';
import { TOKENS, BUILTINS, THEME_DIR, derive, nameProblem, cleanName, fileNameOf, themeFileText, parseThemeFile,
  readability, shown, RETRO_DIR, RETRO_KEYS, RETRO_BUILTINS, RETRO_FILES_MAX, retroDerive, retroNameProblem,
  retroFileText, parseRetroFile, retroReadability, pictureColours, themesFromPicture } from './themes.js';
import { SCREENS, RETRO_SCREENS, PREVIEW_W, PREVIEW_H, drawPreview } from './themepreview.js';
import { LAYOUT_DIR, LAYOUT_MAX, LAYOUT_FILES, BAND_Y, KINDS as LAYOUT_KINDS, FIELDS, FONTS, ROLES, BUILTIN_LAYOUTS,
  fullLayout, layoutFileText, newElement, drawLayout, hitTest, drawList, ROW_KINDS, LROW_MAX, LIST_Y, LIST_H, ROW_MIN,
  ROW_MAXH, PARTS, newRowElement, SCREENS as LAY_SCREENS, SCREEN_KINDS, LSCR_MAX, drawScreen, newScreenElement } from './layouts.js';

const app = document.getElementById('app');
const dialog = document.getElementById('tag-dialog');
const toastEl = document.getElementById('toast');

const PRESETS = [
  { label: 'Artist / Album', pattern: '{albumartist}/{album}/{track:02} - {title}' },
  { label: 'Album only', pattern: '{album}/{track:02} - {title}' },
  { label: 'Genre / Artist / Album', pattern: '{genre}/{albumartist}/{album}/{track:02} - {title}' },
];

const state = {
  root: null,
  tracks: [],
  albums: [],
  issues: [],
  naming: [],                // album naming problems (Library health)
  leftovers: [],             // folders with no music left
  view: 'albums',
  album: null,
  query: '',
  filter: 'all',
  issueFilter: 'all',
  pattern: localStorage.getItem('echo.pattern') || PRESETS[0].pattern,
  fw: firmwareOf(localStorage.getItem('echo.firmware')),   // which player firmware the folder is for
  coverDirs: new Set(),      // folders holding GILB's covers (cover112.rgb)
  keepCovers: true,          // Organize: covers follow their albums (GILB)
  moveUnsupported: true,
  cleanEmpty: true,
  busy: false,
  cfg: null,
  cfgFile: '',               // the settings file read: the firmware's, or GILB's old name (RECHORD.CFG)
  playlists: loadPlaylists(),  // drafts in this browser: { id, name, entries, file? }
  plFiles: null,               // the player's list files (null: not read yet)
  ed: null,                    // the playlist open in the editor
  plQuery: '',                 // the editor's library search
  plOpen: new Set(),           // albums opened in the editor's library
};

function loadPlaylists() {
  let lists;
  try { lists = JSON.parse(localStorage.getItem('echo.playlists') || '[]'); } catch { return []; }
  // Imported lists from before the builder kept only their rows.
  return lists.map((p) => (p.entries ? p : { id: p.id, name: p.name, entries: (p.rows || []).map((row) => ({ id: newId(), row })) }));
}
function savePlaylists() {
  try { localStorage.setItem('echo.playlists', JSON.stringify(state.playlists)); } catch { toast('Couldn’t save playlists in this browser.'); }
}
const covers = new Map(); // album key -> object URL | null

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const supported = 'showDirectoryPicker' in window;
const isBrave = !!navigator.brave;
const isPhone = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);   // (iPads say they're Macs)

function toast(msg, ms = 3200) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => toastEl.classList.remove('show'), ms);
}

function hue(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}
const tileBg = (key) => `hsl(${hue(key)} 28% 32%)`;
const initials = (s) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '♪';

const ICON_MUSIC = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#121316" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';

// ---------- data ----------
function recompute() {
  state.albums = groupAlbums(state.tracks);
  state.issues = detectIssues(state.tracks, state.fw);
  updateNaming();
}

function updateNaming() {
  const plan = planMoves(state.tracks.filter(playable), state.pattern, { unsupportedDir: null, playable: state.fw.playable });
  state.naming = detectNaming(state.albums, { plan, leftovers: state.leftovers });
}

const playable = (t) => isPlayable(t.name, state.fw);
// The tag editor writes FLAC, WAV and MP3 tags: that's about the writer, not the firmware.
const taggable = (t) => PLAYABLE_EXT.has(extOf(t.name));

function setFirmware(id) {
  state.fw = firmwareOf(id);
  localStorage.setItem('echo.firmware', state.fw.id);
}

/** The firmware a folder was set up for, from what the player wrote there; null if it can't tell. */
async function detectFirmware(root) {
  const has = async (name, dir) => {
    try { await (dir ? root.getDirectoryHandle(name) : root.getFileHandle(name)); return true; } catch { return false; }
  };
  if ((await has('GILB.CFG')) || (await has('GILB', true)) || (await has('RECHORD.CFG')) || (await has('RECHORD', true))) return 'rechord';
  if (await has('RECHO.CFG')) return 'recho';
  return null;
}

/** The settings file: the firmware's (GILB.CFG), else the one a player not yet started on GILB still has (RECHORD.CFG). */
async function readCfg(root) {
  state.cfgFile = state.fw.cfg;
  let t = await readTextFile(root, state.fw.cfg);
  if (t == null && state.fw.oldCfg) {
    const old = await readTextFile(root, state.fw.oldCfg);
    if (old != null) {
      t = old;
      state.cfgFile = state.fw.oldCfg;
    }
  }
  return t;
}

async function scan(root) {
  state.root = root;
  state.busy = true;
  renderScanning('Finding music files…', 0);
  const found = await detectFirmware(root);
  if (found) setFirmware(found);
  const entries = await walk(root, (n) => renderScanning(`Found ${n} files…`, 0));
  state.coverDirs = entries.coverDirs;
  state.leftovers = findLeftovers(entries.dirs);
  state.plFiles = null;
  renderScanning(`Reading tags from ${entries.length} files…`, 0);
  state.tracks = await readAll(entries, (done, total) => renderScanning(`Reading tags… ${done} of ${total}`, done / total));
  state.cfg = await readCfg(root);
  covers.forEach((u) => u && URL.revokeObjectURL(u));
  covers.clear();
  recompute();
  state.busy = false;
  if (state.album && !state.albums.find((a) => a.key === state.album)) state.album = null;
  render();
}

async function pickFolder() {
  try {
    const root = await window.showDirectoryPicker({ id: 'echo-library', mode: 'read' });
    await scan(root);
  } catch (e) {
    if (e.name !== 'AbortError') toast(`Couldn't open the folder: ${e.message}`);
  }
}

async function needWrite() {
  const ok = await ensureWritePermission(state.root);
  if (!ok) toast('Permission to edit files was not granted.');
  return ok;
}

// ---------- render ----------
function render() {
  if (!state.root && state.view === 'themes') {       // the theme editor needs no player
    app.innerHTML = `
    <div class="connect">
      <header class="topbar"><div class="brand"><span class="logo">${ICON_MUSIC}</span>Echo Library</div>
        <button class="btn small" data-action="leave-themes">Back</button></header>
      <main class="main" style="max-width:1100px;margin:0 auto;width:100%">${renderThemes()}</main>
    </div>`;
    return afterRender();
  }
  if (!state.root) return renderConnect();
  const views = { albums: renderAlbums, playlists: renderPlaylists, preview: renderPreview, organize: renderOrganize, health: renderHealth, settings: renderSettings, themes: renderThemes };
  app.innerHTML = shell((views[state.view] || renderAlbums)());
  afterRender();
}

function renderConnect() {
  app.innerHTML = `
  <div class="connect">
    <header class="topbar"><div class="brand"><span class="logo">${ICON_MUSIC}</span>Echo Library</div></header>
    <main class="hero">
      <div class="hero-copy">
        <p class="eyebrow">For Snowsky Echo Mini · GILB or RECHO firmware</p>
        <h1>See your whole library. Then tidy it in minutes.</h1>
        <p class="lead">Open your player (or any music folder) and get albums, tags and folders laid out visually. Files are read on this computer and never uploaded.</p>
        ${supported ? `
          <div class="tools"><button class="btn primary" data-action="pick">Open Echo Mini or a music folder</button></div>
        ` : `
          <div class="warn">${isBrave
            ? 'Brave turns this feature off by default. Enable <span class="mono">brave://flags/#file-system-access-api</span>, restart Brave, then reload this page. Or use Chrome or Edge.'
            : isPhone
              ? 'This browser can’t open the player or a music folder. On Android, use Chrome. On an iPhone or iPad no browser can: use Chrome or Edge on a computer. The theme and layout maker below works here.'
              : 'This browser can’t open folders. Use Chrome or Edge on a computer.'}</div>`}
        <p class="faint" style="margin:0;font-size:13px">Testing? Point it at a <b>copy</b> of a music folder first.</p>
        <p style="margin:0"><button class="btn" data-action="open-themes">Make a GILB theme (no player needed)</button></p>
      </div>
      <div class="card" style="flex:1 1 360px;max-width:420px;display:flex;flex-direction:column;gap:18px">
        <h2>How it works</h2>
        <ol class="steps">
          <li><span class="n">1</span><span>Connect the Echo Mini by USB in <b>Disk</b> mode. Or skip this and use a folder on your PC.</span></li>
          <li><span class="n">2</span><span>Click <b>Open</b> and pick the drive or folder.</span></li>
          <li><span class="n">3</span><span>Browse, fix tags, and organize. Nothing changes until you press Apply or Save.</span></li>
        </ol>
        <div class="note">GILB shows both the internal storage and the microSD card over USB. On RECHO only the internal storage shows: use a card reader for the card.</div>
      </div>
    </main>
  </div>`;
}

function renderScanning(msg, frac) {
  app.innerHTML = `
  <div class="scanning">
    <div class="brand"><span class="logo">${ICON_MUSIC}</span>Echo Library</div>
    <h2>${esc(msg)}</h2>
    <div class="progress"><div style="width:${Math.round(frac * 100)}%"></div></div>
  </div>`;
}

function shell(content) {
  const total = state.tracks.reduce((s, t) => s + t.size, 0);
  const nav = [
    ['albums', 'Albums'],
    ['playlists', 'Playlists'],
    ['preview', 'Player preview'],
    ['organize', 'Organize folders'],
    ['health', 'Library health', state.issues.length + state.naming.length],
    ['settings', 'Player settings'],
    ['themes', 'Themes'],
  ];
  return `
  <div class="shell">
    <aside class="side">
      <div class="brand"><span class="logo">${ICON_MUSIC}</span>Echo Library</div>
      <div class="device">
        <div class="row"><b>${esc(state.root.name)}</b><span style="color:var(--ok)"><span class="dot"></span>Open</span></div>
        <span class="faint mono">${state.tracks.length} files · ${formatBytes(total)}</span>
        <div class="tools" style="margin-top:6px">
          <button class="btn small" data-action="rescan">Rescan</button>
          <button class="btn small" data-action="pick">Change</button>
        </div>
        <label class="faint" style="font-size:13px;display:flex;flex-direction:column;gap:4px;margin-top:6px">Player firmware
          <select class="input" id="firmware" style="padding:6px 8px">
            ${Object.values(FIRMWARES).map((f) => `<option value="${f.id}" ${f === state.fw ? 'selected' : ''}>${f.name}</option>`).join('')}
          </select>
        </label>
      </div>
      <nav class="nav" aria-label="Sections">
        ${nav.map(([id, label, n]) => `<button data-view="${id}" ${state.view === id ? 'aria-current="page"' : ''}>${label}${n ? `<span class="badge">${n}</span>` : ''}</button>`).join('')}
      </nav>
    </aside>
    <main class="main">${content}</main>
  </div>`;
}

// ----- Albums -----
function albumFlags(a) {
  const ids = new Set(a.tracks.map((t) => t.id));
  const kinds = new Set(state.issues.filter((i) => ids.has(i.track.id)).map((i) => i.kind));
  if (kinds.has('unplayable')) return "Can't play";
  if (kinds.has('missing-tags')) return 'Missing tags';
  if (kinds.has('duplicate')) return 'Duplicate';
  if (kinds.has('out-of-order')) return 'Order';
  return '';
}

function filteredAlbums() {
  const q = state.query.toLowerCase().trim();
  return state.albums.filter((a) => {
    if (state.filter === 'flac' && !a.tracks.some((t) => extOf(t.name) === 'flac')) return false;
    if (state.filter === 'mp3' && !a.tracks.some((t) => extOf(t.name) === 'mp3')) return false;
    if (state.filter === 'hires' && !a.tracks.some((t) => (t.format.bitsPerSample || 0) >= 24 || (t.format.sampleRate || 0) > 48000)) return false;
    if (state.filter === 'issues' && !albumFlags(a)) return false;
    if (!q) return true;
    return a.title.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q) || a.tracks.some((t) => (t.tags.title || t.name).toLowerCase().includes(q));
  });
}

function coverHtml(a, big = false) {
  const url = covers.get(a.key);
  const flag = big ? '' : albumFlags(a);
  return `<div class="cover" data-cover="${esc(a.key)}" style="background:${tileBg(a.key)}">
    ${url ? `<img src="${url}" alt="">` : `<span class="initials">${esc(initials(a.title))}</span>`}
    ${flag ? `<span class="flag">${esc(flag)}</span>` : ''}
  </div>`;
}

function renderAlbums() {
  if (state.album) return renderAlbumDetail();
  const totalDur = state.tracks.reduce((s, t) => s + (t.format.duration || 0), 0);
  const list = filteredAlbums();
  const chip = (id, label) => `<button class="chip" data-filter="${id}" aria-pressed="${state.filter === id}">${label}</button>`;
  return `
    <div class="head">
      <div><h1>Albums</h1><div class="sub">${state.albums.length} albums · ${state.tracks.length} tracks${totalDur ? ' · ' + formatDuration(totalDur) : ''}</div></div>
      <div class="tools">
        <label class="search"><span class="sr-only">Search</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input type="search" id="q" placeholder="Search albums, artists, tracks" value="${esc(state.query)}">
        </label>
        <button class="btn" data-action="find-covers">Find missing covers</button>
        <button class="btn" data-action="find-lyrics">Find lyrics</button>
        <button class="btn" data-action="find-missing">Missing songs</button>
        ${loadWanted().length ? `<button class="btn" data-action="add-downloads">Add downloads (${loadWanted().length})</button>` : ''}
      </div>
    </div>
    <div class="chips">${chip('all', 'All')}${chip('flac', 'FLAC')}${chip('mp3', 'MP3')}${chip('hires', 'Hi-res')}${chip('issues', 'Needs attention')}</div>
    ${list.length ? `<div class="grid">${list.map((a) => `
      <button class="album" data-album="${esc(a.key)}">
        ${coverHtml(a)}
        <span class="t">${esc(a.title)}</span>
        <span class="a">${esc(a.artist)}</span>
        <span class="m">${esc(a.formatLabel)} · ${a.tracks.length} track${a.tracks.length === 1 ? '' : 's'}</span>
      </button>`).join('')}</div>` : `<div class="empty">${state.tracks.length ? 'No albums match.' : 'No music files found in this folder.'}</div>`}`;
}

function renderAlbumDetail() {
  const a = state.albums.find((x) => x.key === state.album);
  if (!a) { state.album = null; return renderAlbums(); }
  const issueById = new Map();
  for (const i of state.issues) if (!issueById.has(i.track.id)) issueById.set(i.track.id, i);
  return `
    <button class="back" data-action="back">← All albums</button>
    <div class="album-head">
      ${coverHtml(a, true)}
      <div style="display:flex;flex-direction:column;gap:6px">
        <h1>${esc(a.title)}</h1>
        <span class="muted">${esc(a.artist)} · ${a.tracks.length} tracks${a.duration ? ' · ' + formatDuration(a.duration) : ''}</span>
        <span class="faint mono" style="font-size:12px">${esc(a.formatLabel)}</span>
      </div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>#</th><th>Title</th><th>File</th><th>Format</th><th></th></tr></thead>
      <tbody>${a.tracks.map((t) => {
        const iss = issueById.get(t.id);
        return `<tr>
          <td class="mono faint">${t.tags.track ?? '–'}</td>
          <td>${esc(t.tags.title || stemOf(t.name))}${t.tags.artist && t.tags.artist !== a.artist ? `<div class="faint" style="font-size:13px">${esc(t.tags.artist)}</div>` : ''}
              ${iss ? `<div style="font-size:12px;color:var(--accent)">${esc(iss.message)}</div>` : ''}</td>
          <td class="path">${esc(t.path)}</td>
          <td class="mono faint" style="font-size:12px">${esc(formatLabel(t))}</td>
          <td>${taggable(t) ? `<button class="btn small" data-edit="${t.id}">Edit tags</button>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    <div class="tools">
      <button class="btn" data-edit-album="${esc(a.key)}">Edit album tags for all tracks</button>
      <button class="btn" data-set-cover="${esc(a.key)}">${covers.get(a.key) ? 'Change cover…' : 'Set cover…'}</button>
      <button class="btn" data-tag-check="${esc(a.key)}">Check tags online…</button>
      <button class="btn" data-lyrics-album="${esc(a.key)}">Find lyrics…</button>
      <button class="btn" data-rg-album="${esc(a.key)}">ReplayGain…</button>
      <button class="btn" data-missing-album="${esc(a.key)}">Find missing songs…</button>
    </div>`;
}

// ----- Set an album's cover -----
function openCoverDialog(album) {
  const writable = album.tracks.filter(taggable);
  const mb = writable.reduce((s, t) => s + t.size, 0) / 1048576;
  const dirs = [...new Set(album.tracks.map((t) => t.dir))];
  const rechord = state.fw.id === 'rechord';
  let picked = null;           // { blob, data, width, height } once an image is chosen
  dialog.innerHTML = `
    <div class="cover-dialog" style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Album cover · ${esc(album.title)}</h2>
      <div style="display:flex;flex-direction:column;gap:8px">
        <b>Find online</b>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
          <label style="flex:1 1 150px;min-width:0">Artist<input class="input" id="cv-artist" style="width:100%;box-sizing:border-box" value="${esc(album.artist === 'Unknown Artist' ? '' : album.artist)}"></label>
          <label style="flex:2 1 200px;min-width:0">Album<input class="input" id="cv-album" style="width:100%;box-sizing:border-box" value="${esc(album.tracks[0]?.tags.album || album.title)}"></label>
          <button type="button" class="btn" id="cv-search">Search</button>
        </div>
        <div id="cv-results" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:10px;max-height:300px;overflow:auto"></div>
        <span class="faint" style="font-size:12px">Matched with <a href="https://musicbrainz.org" target="_blank" rel="noopener">MusicBrainz</a>, covers from the <a href="https://coverartarchive.org" target="_blank" rel="noopener">Cover Art Archive</a>. The artist and album names are sent when you search; nothing else is.</span>
      </div>
      <div id="cv-drop" tabindex="0" style="border:2px dashed var(--line, #555);border-radius:12px;padding:18px;display:flex;gap:16px;align-items:center;cursor:pointer">
        <div id="cv-preview" style="width:120px;height:120px;flex:none;border-radius:8px;background:${tileBg(album.key)};display:flex;align-items:center;justify-content:center;overflow:hidden">
          <span class="initials">${esc(initials(album.title))}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
          <b>Drop an image here, paste one (Ctrl+V), or click to choose a file</b>
          <span class="faint" style="font-size:13px">JPEG, PNG or WebP. Saved as a JPEG, scaled down to ${COVER_MAX} px if larger.</span>
          <span class="faint mono" id="cv-info" style="font-size:12px"></span>
        </div>
      </div>
      <input type="file" id="cv-file" accept="image/*" hidden>
      <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="cv-embed" ${writable.length ? 'checked' : 'disabled'}>
        <span>Embed in the tracks' tags (${writable.length} of ${album.tracks.length} file${album.tracks.length === 1 ? '' : 's'}, about ${mb.toFixed(0)} MB rewritten)${writable.length < album.tracks.length ? `<br><span class="faint" style="font-size:13px">Only FLAC, WAV and MP3 tags can be written here; the others keep their art.</span>` : ''}</span></label>
      <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="cv-folder" checked>
        <span>Save <span class="mono">${COVER_FILE}</span> in the album's folder${dirs.length > 1 ? `s (${dirs.length})` : ''}<br><span class="faint" style="font-size:13px">Replaces an existing ${COVER_FILE}; other image files are left as they are.</span></span></label>
      ${rechord ? `<div class="faint" style="font-size:13px">GILB's Now Playing covers (<span class="mono">${COVER_HI_NAME}</span>, <span class="mono">${COVER_NAME}</span>) are remade too.</div>` : ''}
      <div class="progress" id="cv-progress" hidden><div></div></div>
      <div class="faint" id="cv-status" style="font-size:13px;min-height:1em"></div>
      <div class="actions">
        <button type="button" class="btn" id="cv-cancel">Cancel</button>
        <button type="button" class="btn primary" id="cv-save" disabled>Save cover</button>
      </div>
    </div>`;
  dialog.onclose = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('cv-status').textContent = s; };

  async function take(file) {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) return status('That isn’t an image.');
    status('Reading the image…');
    try {
      picked = await prepareCover(file);
    } catch {
      picked = null;
      $('cv-save').disabled = true;
      return status('Couldn’t read that image. Try a JPEG or PNG.');
    }
    const url = URL.createObjectURL(picked.blob);
    $('cv-preview').innerHTML = `<img src="${url}" alt="" style="width:100%;height:100%;object-fit:cover">`;
    $('cv-info').textContent = `${picked.width} × ${picked.height} · ${Math.round(picked.data.length / 1024)} KB`;
    $('cv-save').disabled = false;
    status(picked.width !== picked.height ? 'Not square: players show it as it is, GILB crops the middle square.' : '');
  }

  // ---- online search ----
  let search = null;           // AbortController of the search or download under way
  async function runSearch() {
    search?.abort();
    search = new AbortController();
    const { signal } = search;
    const box = $('cv-results');
    box.innerHTML = '';
    status('Searching MusicBrainz…');
    $('cv-search').disabled = true;
    let found;
    try {
      found = await searchAlbums($('cv-artist').value, $('cv-album').value, { signal });
    } catch (e) {
      if (e.name !== 'AbortError') status(`Search failed: ${e.message}`);
      return;
    } finally {
      $('cv-search').disabled = false;
    }
    if (!found.length) return status('No match on MusicBrainz. Try fewer words, or drop an image below.');
    status(`${found.length} match${found.length === 1 ? '' : 'es'}. Covers that the archive doesn't have are hidden. Click one to use it.`);
    let shown = found.length;
    for (const g of found) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'cv-hit';
      card.title = `${g.artist} – ${g.title}${g.year ? ` (${g.year})` : ''}`;
      card.style.cssText = 'display:flex;flex-direction:column;gap:4px;text-align:left;padding:6px;border-radius:8px;background:none;border:1px solid transparent;cursor:pointer;color:inherit';
      card.innerHTML = `<img alt="" loading="lazy" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px;background:${tileBg(g.id)}">
        <span style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(g.title)}</span>
        <span class="faint" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(g.artist)}</span>
        <span class="faint" style="font-size:11px">${esc([g.year, g.type].filter(Boolean).join(' · '))}</span>`;
      const img = card.querySelector('img');
      img.onerror = () => {             // the archive has no front cover for it (404)
        card.remove();
        if (!--shown) status('MusicBrainz knows the album but the archive has no cover for it. Drop an image below.');
      };
      img.src = coverUrls(g.id).thumb;
      card.addEventListener('click', async () => {
        for (const c of box.querySelectorAll('.cv-hit')) c.style.borderColor = 'transparent';
        card.style.borderColor = 'var(--accent)';
        search?.abort();
        search = new AbortController();
        status('Downloading the cover…');
        try {
          const file = await downloadCover(g.id, { signal: search.signal });
          if (!file) return status('The archive has no cover for that one.');
          await take(file);
        } catch (e) {
          if (e.name !== 'AbortError') status(`Download failed: ${e.message}`);
        }
      });
      box.appendChild(card);
    }
  }
  $('cv-search').addEventListener('click', runSearch);
  for (const id of ['cv-artist', 'cv-album']) {
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runSearch(); } });
  }

  const drop = $('cv-drop');
  drop.addEventListener('click', () => $('cv-file').click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('cv-file').click(); } });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.style.borderColor = 'var(--accent)'; });
  drop.addEventListener('dragleave', () => { drop.style.borderColor = ''; });
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.style.borderColor = ''; take(e.dataTransfer?.files?.[0]); });
  $('cv-file').addEventListener('change', (e) => take(e.target.files?.[0]));
  dialog.onpaste = (e) => {      // (a property, not a listener: the dialog element is reused)
    const item = [...(e.clipboardData?.items || [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (item) { e.preventDefault(); take(item.getAsFile()); }
  };
  dialog.addEventListener('close', () => { dialog.onpaste = null; }, { once: true });
  $('cv-cancel').addEventListener('click', () => { search?.abort(); dialog.close(); });
  $('cv-save').addEventListener('click', async () => {
    const embed = $('cv-embed').checked, folderFile = $('cv-folder').checked;
    if (!picked) return;
    if (!embed && !folderFile && !rechord) return status('Pick at least one place to save it.');
    if (!(await needWrite())) return;
    search?.abort();
    for (const el of dialog.querySelectorAll('button, input')) el.disabled = true;
    $('cv-progress').hidden = false;
    const res = await setAlbumCover(state.root, album.tracks, picked, {
      embed, folderFile, rechord, existing: state.coverDirs, writable: taggable,
      onStep: (n, total, what) => { $('cv-progress').firstElementChild.style.width = `${(n / total) * 100}%`; status(what ? `Saving… ${what}` : ''); },
    });
    for (const t of res.embedded) {
      Object.assign(t, await readTrack({ path: t.path, name: t.name, dir: t.dir, handle: t.handle, parent: t.parent }, t.id));
    }
    const old = covers.get(album.key);
    if (old) URL.revokeObjectURL(old);
    covers.set(album.key, URL.createObjectURL(picked.blob));
    dialog.close();
    recompute();
    render();
    const done = [
      res.embedded.length ? `embedded in ${res.embedded.length} track${res.embedded.length === 1 ? '' : 's'}` : '',
      folderFile && res.folders ? `saved as ${COVER_FILE}` : '',
      rechord && res.folders ? 'Now Playing cover made' : '',
    ].filter(Boolean).join(', ');
    toast(`Cover ${done || 'not saved'}${res.failed.length ? `. ${res.failed.length} failed: ${res.failed[0].error}` : '.'}`, 6000);
    if (res.failed.length) console.error('set cover', res.failed);
  });
  dialog.showModal();
}

// ----- Find missing covers (batch) -----
/** Resolves true if the image at `url` loads (the archive answers 404 when it has no cover). */
function imageLoads(url, signal) {
  return new Promise((resolve) => {
    const img = new Image();
    const done = (ok) => { img.onload = img.onerror = null; resolve(ok); };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    signal?.addEventListener('abort', () => { img.src = ''; done(false); }, { once: true });
    img.src = url;
  });
}

function openBatchCoverDialog() {
  const rechord = state.fw.id === 'rechord';
  const ctl = new AbortController();
  const { signal } = ctl;
  let saving = false;
  const rows = [];   // { album, artist, name, el, chosen, alts }
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Find missing covers</h2>
      <div class="faint" id="bc-status" style="font-size:13px">Looking for albums without a cover…</div>
      <div class="progress" id="bc-progress"><div style="width:0%"></div></div>
      <div id="bc-list" style="display:flex;flex-direction:column;gap:10px;max-height:52vh;overflow:auto;min-width:0"></div>
      <span class="faint" style="font-size:12px">Matched with <a href="https://musicbrainz.org" target="_blank" rel="noopener">MusicBrainz</a>, covers from the <a href="https://coverartarchive.org" target="_blank" rel="noopener">Cover Art Archive</a>. Each album's artist and name are sent; nothing else is. <b>Sure</b> matches (same album name and artist) are ticked; check the others yourself.</span>
      <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="bc-embed" checked>
        <span>Embed in the tracks' tags (FLAC, WAV and MP3; the audio isn't touched)</span></label>
      <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="bc-folder" checked>
        <span>Save <span class="mono">${COVER_FILE}</span> in each album's folder</span></label>
      ${rechord ? `<div class="faint" style="font-size:13px">GILB's Now Playing covers (<span class="mono">${COVER_HI_NAME}</span>, <span class="mono">${COVER_NAME}</span>) are made too.</div>` : ''}
      <div class="actions">
        <button type="button" class="btn" id="bc-cancel">Cancel</button>
        <button type="button" class="btn primary" id="bc-save" disabled>Save covers</button>
      </div>
    </div>`;
  dialog.onclose = null;
  dialog.onpaste = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('bc-status').textContent = s; };
  const progress = (f) => { $('bc-progress').firstElementChild.style.width = `${Math.round(f * 100)}%`; };
  const ticked = () => rows.filter((r) => r.chosen && r.el.querySelector('.bc-use').checked);
  const updateSave = () => {
    const n = ticked().length;
    $('bc-save').disabled = saving || !n;
    $('bc-save').textContent = n ? `Save ${n} cover${n === 1 ? '' : 's'}` : 'Save covers';
  };

  function addRow(album) {
    const el = document.createElement('div');
    el.style.cssText = 'display:grid;grid-template-columns:auto 72px minmax(0,1fr);gap:12px;align-items:center';
    el.innerHTML = `
      <input type="checkbox" class="bc-use" disabled aria-label="Use this cover for ${esc(album.title)}">
      <div class="bc-thumb" style="width:72px;height:72px;border-radius:8px;overflow:hidden;background:${tileBg(album.key)};display:flex;align-items:center;justify-content:center">
        <span class="initials" style="font-size:18px">${esc(initials(album.title))}</span></div>
      <div style="display:flex;flex-direction:column;gap:3px;min-width:0">
        <b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(album.title)}</b>
        <span class="faint" style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(album.artist)}</span>
        <span class="bc-note faint" style="font-size:12px">Waiting…</span>
        <div class="bc-alts" style="display:flex;gap:6px;flex-wrap:wrap"></div>
      </div>`;
    el.querySelector('.bc-use').addEventListener('change', updateSave);
    $('bc-list').appendChild(el);
    const row = { album, el, chosen: null,
      artist: album.artist === 'Unknown Artist' ? '' : album.artist,
      name: album.tracks[0]?.tags.album || album.title };
    rows.push(row);
    return row;
  }

  function choose(row, g, tick) {
    row.chosen = g;
    row.el.querySelector('.bc-thumb').innerHTML = `<img src="${coverUrls(g.id).thumb}" alt="" style="width:100%;height:100%;object-fit:cover">`;
    const note = row.el.querySelector('.bc-note');
    note.innerHTML = `${g.sure ? '<b style="color:var(--ok)">Sure match</b>' : '<b style="color:var(--accent)">Check this one</b>'} · ${esc(g.title)} – ${esc(g.artist)}${g.year || g.type ? ` (${esc([g.year, g.type].filter(Boolean).join(' · '))})` : ''}`;
    const box = row.el.querySelector('.bc-use');
    box.disabled = false;
    if (tick !== undefined) box.checked = tick;
    for (const a of row.el.querySelectorAll('.bc-alt')) a.style.borderColor = a.dataset.id === g.id ? 'var(--accent)' : 'transparent';
    updateSave();
  }

  async function findFor(row) {
    const note = row.el.querySelector('.bc-note');
    if (!row.name) { note.textContent = 'No album name in the tags to search for.'; return; }
    note.textContent = 'Searching…';
    const found = rankMatches(await searchAlbums(row.artist, row.name, { signal }), row.artist, row.name);
    const withCover = [];
    for (const g of found.slice(0, 6)) {                 // the archive has covers for most, not all
      if (await imageLoads(coverUrls(g.id).thumb, signal)) withCover.push(g);
      if (signal.aborted) return;
    }
    if (!withCover.length) {
      note.textContent = found.length ? 'Found on MusicBrainz, but the archive has no cover. Use Set cover… on its page.' : 'No match. Try Set cover… on its page with other words.';
      return;
    }
    choose(row, withCover[0], withCover[0].sure);
    if (withCover.length > 1) {
      const alts = row.el.querySelector('.bc-alts');
      alts.insertAdjacentHTML('beforeend', '<span class="faint" style="font-size:11px;align-self:center">Others:</span>');
      for (const g of withCover) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'bc-alt';
        b.dataset.id = g.id;
        b.title = `${g.title} – ${g.artist}${g.year ? ` (${g.year})` : ''}${g.type ? ` · ${g.type}` : ''}`;
        b.style.cssText = `width:40px;height:40px;padding:0;border-radius:6px;overflow:hidden;cursor:pointer;background:none;border:2px solid ${g === withCover[0] ? 'var(--accent)' : 'transparent'}`;
        b.innerHTML = `<img src="${coverUrls(g.id).thumb}" alt="" style="width:100%;height:100%;object-fit:cover">`;
        b.addEventListener('click', () => choose(row, g, true));
        alts.appendChild(b);
      }
    }
  }

  async function run() {
    const albums = state.albums;
    const missing = [];
    for (let i = 0; i < albums.length; i++) {
      if (signal.aborted) return;
      progress(i / albums.length);
      if (!(await albumHasCover(state.root, albums[i].tracks))) missing.push(albums[i]);
    }
    progress(0);
    if (!missing.length) { status(`All ${albums.length} albums have a cover.`); $('bc-cancel').textContent = 'Close'; return; }
    missing.forEach(addRow);
    for (let i = 0; i < rows.length; i++) {
      if (signal.aborted) return;
      status(`Searching ${i + 1} of ${rows.length}: ${rows[i].album.title}`);
      progress(i / rows.length);
      try {
        await findFor(rows[i]);
      } catch (e) {
        if (e.name === 'AbortError') return;
        rows[i].el.querySelector('.bc-note').textContent = `Search failed: ${e.message}`;
      }
    }
    progress(1);
    const found = rows.filter((r) => r.chosen).length, sure = rows.filter((r) => r.chosen?.sure).length;
    status(`${rows.length} album${rows.length === 1 ? '' : 's'} without a cover: ${found} found (${sure} sure)${found < rows.length ? `, ${rows.length - found} not found` : ''}. Tick the ones to save.`);
  }

  $('bc-cancel').addEventListener('click', () => { ctl.abort(); dialog.close(); });
  $('bc-save').addEventListener('click', async () => {
    const embed = $('bc-embed').checked, folderFile = $('bc-folder').checked;
    if (!embed && !folderFile && !rechord) return status('Pick at least one place to save them.');
    if (!(await needWrite())) return;
    const todo = ticked();
    ctl.abort();                                         // stop any search still going
    saving = true;
    for (const el of dialog.querySelectorAll('button, input')) el.disabled = true;
    let saved = 0;
    const failed = [];
    for (let i = 0; i < todo.length; i++) {
      const { album, chosen } = todo[i];
      status(`Saving ${i + 1} of ${todo.length}: ${album.title}`);
      progress(i / todo.length);
      try {
        const file = await downloadCover(chosen.id);
        if (!file) throw new Error('the archive has no cover for it');
        const cover = await prepareCover(file);
        const res = await setAlbumCover(state.root, album.tracks, cover, { embed, folderFile, rechord, existing: state.coverDirs, writable: taggable });
        for (const t of res.embedded) {
          Object.assign(t, await readTrack({ path: t.path, name: t.name, dir: t.dir, handle: t.handle, parent: t.parent }, t.id));
        }
        const old = covers.get(album.key);
        if (old) URL.revokeObjectURL(old);
        covers.set(album.key, URL.createObjectURL(cover.blob));
        if (res.failed.length) failed.push({ album: album.title, error: res.failed[0].error });
        else saved++;
      } catch (e) {
        failed.push({ album: album.title, error: e.message || String(e) });
      }
    }
    dialog.close();
    recompute();
    render();
    toast(`${saved} cover${saved === 1 ? '' : 's'} saved${failed.length ? `. ${failed.length} failed: ${failed[0].album}: ${failed[0].error}` : '.'}`, 7000);
    if (failed.length) console.error('find covers', failed);
  });

  dialog.showModal();
  run().catch((e) => { if (e.name !== 'AbortError') status(`Stopped: ${e.message}`); });
}

// ----- Missing songs: find them, send them to Nicotine+, add the downloads -----
// Songs sent to Nicotine+ and not added yet, kept until their files come back.
function loadWanted() {
  try { return JSON.parse(localStorage.getItem('echo.wanted') || '[]'); } catch { return []; }
}
function saveWanted(list) {
  try { localStorage.setItem('echo.wanted', JSON.stringify(list)); } catch { toast('Couldn’t save the list of wanted songs in this browser.'); }
}
function addWanted(items) {
  const list = loadWanted();
  const ids = new Set(list.map((x) => x.id));
  saveWanted([...list, ...items.filter((x) => !ids.has(x.id))]);
}
/** Wanted songs not in the library yet (one added by hand since counts as done). */
function stillWanted() {
  return loadWanted().filter((it) => {
    const album = state.albums.find((a) => a.key === it.albumKey);
    return !album || !album.tracks.some((t) => normTitle(t.tags.title) === normTitle(it.song.title));
  });
}
const mmss = (ms) => (ms ? `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}` : '');

function openMissingDialog(albums, scope) {
  const ctl = new AbortController();
  const { signal } = ctl;
  const batch = albums.length > 1;
  const groups = [];   // { album, rel, items, el }
  let phase = 'ready';
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Missing songs · ${esc(scope)}</h2>
      <div class="faint" id="ms-status" style="font-size:13px">Compares ${batch ? `${albums.length} albums` : 'the album'} with ${batch ? 'their tracklists' : 'its tracklist'} on MusicBrainz${batch ? ` (about ${Math.max(1, Math.round((albums.length * 4) / 60))} min)` : ''}.</div>
      ${batch ? `<label id="ms-options" style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="ms-skip" checked>
        <span>Skip albums where you have only 1 or 2 songs<br><span class="faint" style="font-size:13px">Usually singles you wanted on their own, not whole albums.</span></span></label>` : ''}
      <div class="progress" id="ms-progress" hidden><div style="width:0%"></div></div>
      <div id="ms-list" style="display:flex;flex-direction:column;gap:12px;max-height:50vh;overflow:auto;min-width:0"></div>
      <span class="faint" style="font-size:12px">Tracklists from <a href="https://musicbrainz.org" target="_blank" rel="noopener">MusicBrainz</a>; each album's artist and name are sent. The edition most of your tracks match is used; for a tie, the one with fewer songs, so bonus tracks don't count as missing.</span>
      <div class="actions" style="flex-wrap:wrap">
        <button type="button" class="btn" id="ms-cancel">Cancel</button>
        <button type="button" class="btn" id="ms-csv" hidden>Download CSV</button>
        <button type="button" class="btn primary" id="ms-go">Search</button>
      </div>
    </div>`;
  dialog.onclose = null;
  dialog.onpaste = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('ms-status').textContent = s; };
  const progress = (f) => { $('ms-progress').firstElementChild.style.width = `${Math.round(f * 100)}%`; };
  const ticked = () => groups.flatMap((g) => g.items.filter((_, i) => g.el.querySelector(`.ms-use[data-i="${i}"]`)?.checked));
  const setGo = () => {
    if (phase === 'ready') return;
    const n = ticked().length;
    $('ms-go').textContent = n ? `Send ${n} song${n === 1 ? '' : 's'} to Nicotine+` : 'Send to Nicotine+';
    $('ms-go').disabled = phase !== 'found' || !n;
    $('ms-csv').disabled = phase !== 'found' || !n;
  };

  function addGroup(album, rel, missing) {
    const items = missing.map((rt) => wantedItem(album, rel, rt));
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;flex-direction:column;gap:4px;min-width:0';
    const have = rel.tracks.length - missing.length;
    el.innerHTML = `
      <div style="min-width:0"><b>${esc(album.title)}</b> <span class="faint">· ${esc(album.artist)} · have ${have} of ${rel.tracks.length}</span></div>
      <div class="faint" style="font-size:12px">${esc(rel.title)}${rel.year ? ` (${esc(rel.year)})` : ''}${rel.format ? ` · ${esc(rel.format)}` : ''}${rel.country ? ` · ${esc(rel.country)}` : ''}</div>
      ${items.map((it, i) => `<label style="flex-direction:row;align-items:center;gap:8px;font-weight:500;font-size:14px"><input type="checkbox" class="ms-use" data-i="${i}" checked>
        <span style="min-width:0"><span class="mono faint">${rel.discs > 1 ? `${it.song.disc}-` : ''}${String(it.song.no).padStart(2, '0')}</span> ${esc(it.song.title)}${it.song.artist !== rel.artist ? ` <span class="faint">· ${esc(it.song.artist)}</span>` : ''} <span class="faint mono">${mmss(it.song.length)}</span></span></label>`).join('')}`;
    for (const box of el.querySelectorAll('.ms-use')) box.addEventListener('change', setGo);
    $('ms-list').appendChild(el);
    groups.push({ album, rel, items, el });
  }

  async function search() {
    phase = 'searching';
    const skip = batch && $('ms-skip').checked;
    const list = albums.filter((a) => !isCompilationSingle(a) && !(skip && a.tracks.length <= 2));
    if ($('ms-options')) $('ms-options').hidden = true;
    $('ms-progress').hidden = false;
    $('ms-csv').hidden = false;
    setGo();
    let complete = 0;
    const unchecked = [];
    for (let i = 0; i < list.length; i++) {
      if (signal.aborted) return;
      const a = list[i];
      status(`Checking ${i + 1} of ${list.length}: ${a.title}`);
      progress(i / list.length);
      try {
        const rel = await bestRelease(a, { signal });
        if (!rel) { unchecked.push(a); continue; }
        const missing = missingFrom(a.tracks, rel);
        if (missing.length) addGroup(a, rel, missing);
        else complete++;
      } catch (e) {
        if (e.name === 'AbortError') return;
        unchecked.push(a);
      }
    }
    progress(1);
    phase = 'found';
    const n = groups.reduce((s, g) => s + g.items.length, 0);
    status(groups.length
      ? `${groups.length} album${groups.length === 1 ? '' : 's'} missing ${n} song${n === 1 ? '' : 's'}; ${complete} complete.${unchecked.length ? ` ${unchecked.length} couldn't be checked.` : ''} Untick songs you don't want.`
      : `${complete ? 'Nothing missing' : 'Nothing found to compare with'}.${unchecked.length ? ` ${unchecked.length} album${unchecked.length === 1 ? '' : 's'} couldn't be checked (not found on MusicBrainz).` : ''}`);
    if (unchecked.length) {
      $('ms-list').insertAdjacentHTML('beforeend', `<details class="faint" style="font-size:13px"><summary>Couldn't check ${unchecked.length}</summary>${unchecked.map((a) => esc(`${a.title} · ${a.artist}`)).join('<br>')}<br>Try Check tags online on their pages first.</details>`);
    }
    if (!groups.length) { $('ms-go').hidden = true; $('ms-csv').hidden = true; $('ms-cancel').textContent = 'Close'; }
    setGo();
  }

  const fileName = () => {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return `Missing songs ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}.csv`;
  };
  async function send() {
    const items = ticked();
    let dir;
    try {
      dir = await folderFor('nicotine-watch', { mode: 'readwrite' });
    } catch (e) {
      return status(`Couldn't open that folder: ${e.message}`);
    }
    if (!dir) return status('Pick the Playlist Import plugin’s watch folder to send the list (Nicotine+ → Preferences → Plugins → Playlist Import → Settings).');
    const name = fileName();
    try {
      await writeFileData(await dir.getFileHandle(name, { create: true }), wantedCsv(items));
    } catch (e) {
      return status(`Couldn't save the list there: ${e.message}`);
    }
    addWanted(items);
    dialog.close();
    render();
    toast(`Sent ${items.length} song${items.length === 1 ? '' : 's'} to Nicotine+ as “${name}” in ${dir.name}. When they've downloaded, use Add downloads.`, 9000);
  }

  $('ms-cancel').addEventListener('click', () => { ctl.abort(); dialog.close(); });
  $('ms-csv').addEventListener('click', () => {
    const items = ticked();
    downloadText(fileName(), wantedCsv(items), 'text/csv');
    addWanted(items);
    render();
  });
  $('ms-go').addEventListener('click', () => {
    if (phase === 'ready') search().catch((e) => { if (e.name !== 'AbortError') status(`Stopped: ${e.message}`); });
    else if (phase === 'found') send();
  });
  dialog.showModal();
}

function openAddDownloads() {
  const pending = stillWanted();
  saveWanted(pending);
  let found = [];   // [{ item, file, target }]
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Add downloaded songs</h2>
      <div class="faint" id="ad-status" style="font-size:13px">${pending.length
        ? `${pending.length} song${pending.length === 1 ? '' : 's'} sent to Nicotine+ ${pending.length === 1 ? 'is' : 'are'} still missing from the library. Echo Library looks for them in Nicotine+'s download folder and copies them into their albums, tagged and named like the rest. Nothing in the download folder is changed.`
        : 'No songs are waiting. Use Missing songs to find and send some.'}</div>
      <div class="progress" id="ad-progress" hidden><div style="width:0%"></div></div>
      <div id="ad-list" style="display:flex;flex-direction:column;gap:8px;max-height:50vh;overflow:auto;min-width:0"></div>
      <div class="actions" style="flex-wrap:wrap">
        ${pending.length ? '<button type="button" class="btn" id="ad-forget" style="margin-right:auto">Forget the waiting list</button>' : ''}
        <button type="button" class="btn" id="ad-cancel">${pending.length ? 'Cancel' : 'Close'}</button>
        ${pending.length ? '<button type="button" class="btn primary" id="ad-go">Look in the download folder</button>' : ''}
      </div>
    </div>`;
  dialog.onclose = null;
  dialog.onpaste = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('ad-status').textContent = s; };
  let phase = 'ready';

  async function look(change = false) {
    let dir;
    try {
      dir = await folderFor('nicotine-downloads', { mode: 'read', change });
    } catch (e) {
      return status(`Couldn't open that folder: ${e.message}`);
    }
    if (!dir) return status('Pick Nicotine+’s download folder (Preferences → Downloads → Download folder).');
    status(`Reading ${dir.name}…`);
    $('ad-progress').hidden = false;
    const entries = await walk(dir);
    const files = await readAll(entries, (d, t) => { $('ad-progress').firstElementChild.style.width = `${Math.round((d / t) * 100)}%`; });
    const ok = (n) => playable({ name: n }) && taggable({ name: n });
    found = matchDownloads(files, pending, ok).map((m) => {
      const album = state.albums.find((a) => a.key === m.item.albumKey);
      return { ...m, target: targetPath(m.item, m.file.name, state.pattern, album ? album.tracks[0].dir : m.item.dir) };
    });
    $('ad-progress').hidden = true;
    const waiting = pending.length - found.length;
    status(found.length
      ? `${found.length} of ${pending.length} found in ${dir.name}.${waiting ? ` ${waiting} not there yet (still downloading, queued, or not found by Nicotine+).` : ''}`
      : `None of the ${pending.length} songs are in ${dir.name} yet. Check Nicotine+'s Downloads tab, or pick another folder.`);
    $('ad-list').innerHTML = found.map((m, i) => `
      <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" class="ad-use" data-i="${i}" checked style="margin-top:3px">
        <span style="min-width:0"><b>${esc(m.item.song.title)}</b> <span class="faint">· ${esc(m.item.albumTitle)} · ${esc(formatLabel(m.file))}</span><br>
        <span class="faint mono" style="font-size:12px;word-break:break-all">${esc(m.file.path)}<br>→ ${esc(m.target)}</span></span></label>`).join('')
      + '<button type="button" class="btn small" id="ad-other" style="align-self:flex-start">Use another download folder</button>';
    $('ad-other').addEventListener('click', () => look(true));
    for (const b of dialog.querySelectorAll('.ad-use')) b.addEventListener('change', setGo);
    phase = 'found';
    setGo();
  }
  function setGo() {
    const n = dialog.querySelectorAll('.ad-use:checked').length;
    $('ad-go').textContent = phase === 'ready' ? 'Look in the download folder' : n ? `Add ${n} song${n === 1 ? '' : 's'}` : 'Add songs';
    $('ad-go').disabled = phase === 'found' && !n;
  }

  async function add() {
    if (!(await needWrite())) return;
    const list = [...dialog.querySelectorAll('.ad-use:checked')].map((b) => found[Number(b.dataset.i)]);
    for (const el of dialog.querySelectorAll('button, input')) el.disabled = true;
    const done = new Set();
    const failed = [], skipped = [];
    for (const [i, m] of list.entries()) {
      status(`Adding ${i + 1} of ${list.length}: ${m.item.song.title}`);
      const slash = m.target.lastIndexOf('/');
      const dirPath = slash >= 0 ? m.target.slice(0, slash) : '', name = m.target.slice(slash + 1);
      try {
        const d = await getDir(state.root, dirPath, true);
        try { await d.getFileHandle(name); skipped.push(m.target); continue; } catch { /* not there: good */ }
        const bytes = await writeTags(await m.file.handle.getFile(), tagPatch(m.item));
        await writeFileData(await d.getFileHandle(name, { create: true }), bytes);
        done.add(m.item.id);
      } catch (e) {
        failed.push({ what: m.target, error: e.message || String(e) });
      }
    }
    saveWanted(loadWanted().filter((x) => !done.has(x.id)));
    dialog.close();
    await scan(state.root);
    toast(`Added ${done.size} song${done.size === 1 ? '' : 's'}${skipped.length ? `, ${skipped.length} already there` : ''}${failed.length ? `, ${failed.length} failed: ${failed[0].error}` : ''}.`, 7000);
    if (failed.length) console.error('add downloads', failed);
  }

  $('ad-cancel').addEventListener('click', () => dialog.close());
  $('ad-forget')?.addEventListener('click', () => {
    if (!confirm(`Forget the ${pending.length} song${pending.length === 1 ? '' : 's'} waiting to be added? Nothing on disk changes; Nicotine+ keeps its downloads.`)) return;
    saveWanted([]);
    dialog.close();
    render();
  });
  $('ad-go')?.addEventListener('click', () => {
    if (phase === 'ready') look().catch((e) => status(`Couldn't read the folder: ${e.message}`));
    else add();
  });
  dialog.showModal();
}

// ----- Find lyrics (LRCLIB), embedded in the tags -----
function openLyricsDialog(tracks, scope) {
  const songs = tracks.filter(taggable);
  const ctl = new AbortController();
  const { signal } = ctl;
  const rows = [];   // { track, el, found }
  let phase = 'ready';
  const have = songs.filter((t) => t.hasLyrics).length;
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Find lyrics · ${esc(scope)}</h2>
      <div class="faint" id="ly-status" style="font-size:13px">${songs.length} song${songs.length === 1 ? '' : 's'}${have ? `, ${have} already with lyrics` : ''}.${songs.length < tracks.length ? ` ${tracks.length - songs.length} in other formats are skipped (only FLAC, WAV and MP3 tags are written here).` : ''}</div>
      <div id="ly-options" style="display:flex;flex-direction:column;gap:8px">
        <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="ly-synced" checked>
          <span>Prefer timed lyrics<br><span class="faint" style="font-size:13px">Lines that follow the song in Navidrome and Arpeggi. Plain text when there are none.</span></span></label>
        <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="ly-replace">
          <span>Also look up songs that already have lyrics (and replace them)</span></label>
      </div>
      <div class="progress" id="ly-progress" hidden><div style="width:0%"></div></div>
      <div id="ly-list" style="display:flex;flex-direction:column;gap:6px;max-height:50vh;overflow:auto;min-width:0"></div>
      <span class="faint" style="font-size:12px">From <a href="https://lrclib.net" target="_blank" rel="noopener">LRCLIB</a>, a free lyrics database. Each song's title, artist, album and length are sent; nothing else is. Lyrics are embedded in the files' tags; the audio isn't touched.</span>
      <div class="actions">
        <button type="button" class="btn" id="ly-cancel">Cancel</button>
        <button type="button" class="btn primary" id="ly-go">Search</button>
      </div>
    </div>`;
  dialog.onclose = null;
  dialog.onpaste = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('ly-status').textContent = s; };
  const progress = (f) => { $('ly-progress').firstElementChild.style.width = `${Math.round(f * 100)}%`; };
  const ticked = () => rows.filter((r) => r.found && r.el.querySelector('.ly-use').checked);
  const todo = () => songs.filter((t) => $('ly-replace').checked || !t.hasLyrics);
  const setGo = () => {
    const btn = $('ly-go');
    if (phase === 'ready') {
      const n = todo().length;
      btn.textContent = n ? `Search ${n} song${n === 1 ? '' : 's'}` : 'Nothing to search';
      btn.disabled = !n;
      btn.title = n ? `About ${Math.max(1, Math.round((n * 1.2) / 60))} min` : '';
    } else {
      const n = ticked().length;
      btn.textContent = n ? `Save lyrics for ${n} song${n === 1 ? '' : 's'}` : 'Save lyrics';
      btn.disabled = phase !== 'found' || !n;
    }
  };
  $('ly-replace').addEventListener('change', setGo);
  setGo();

  const BADGE = { synced: ['Timed', 'var(--ok)'], plain: ['Plain', 'var(--info)'], instrumental: ['Instrumental', 'var(--text-2)'] };
  function addRow(t) {
    const el = document.createElement('div');
    el.style.cssText = 'display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;align-items:start';
    el.innerHTML = `
      <input type="checkbox" class="ly-use" disabled aria-label="Save lyrics for ${esc(t.tags.title || t.name)}" style="margin-top:3px">
      <div style="min-width:0">
        <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(t.tags.title || t.name)}</b> <span class="faint">· ${esc(t.tags.artist || '')}</span></div>
        <div class="ly-note faint" style="font-size:12px">Waiting…</div>
      </div>`;
    el.querySelector('.ly-use').addEventListener('change', setGo);
    $('ly-list').appendChild(el);
    const row = { track: t, el, found: null };
    rows.push(row);
    return row;
  }
  function showFound(row, f) {
    const note = row.el.querySelector('.ly-note');
    if (!f) { note.textContent = 'Not found'; return; }
    row.found = f;
    const [label, color] = BADGE[f.kind];
    const where = f.exact ? '' : ` · close match: ${esc(f.from.track)} – ${esc(f.from.artist)}`;
    if (f.kind === 'instrumental') {
      note.innerHTML = `<b style="color:${color}">${label}</b>${where} · nothing to save`;
      row.found = null;
      return;
    }
    note.innerHTML = `<details><summary style="cursor:pointer"><b style="color:${color}">${label}</b>${where}</summary>
      <div style="white-space:pre-line;margin-top:4px">${esc(previewLines(f.text).join('\n'))}…</div></details>`;
    const box = row.el.querySelector('.ly-use');
    box.disabled = false;
    box.checked = true;
  }

  async function search() {
    phase = 'searching';
    const list = todo();
    $('ly-options').hidden = true;
    $('ly-progress').hidden = false;
    setGo();
    const preferSynced = $('ly-synced').checked;
    list.forEach(addRow);
    for (let i = 0; i < rows.length; i++) {
      if (signal.aborted) return;
      status(`Searching ${i + 1} of ${rows.length}: ${rows[i].track.tags.title || rows[i].track.name}`);
      progress(i / rows.length);
      try {
        showFound(rows[i], await findLyrics(rows[i].track, { preferSynced, signal }));
      } catch (e) {
        if (e.name === 'AbortError') return;
        rows[i].el.querySelector('.ly-note').textContent = `Search failed: ${e.message}`;
      }
    }
    progress(1);
    phase = 'found';
    const found = rows.filter((r) => r.found);
    const timed = found.filter((r) => r.found.kind === 'synced').length;
    status(`Lyrics for ${found.length} of ${rows.length} song${rows.length === 1 ? '' : 's'} (${timed} timed). Untick any that look wrong; open one to preview it.`);
    setGo();
  }

  async function save() {
    if (!(await needWrite())) return;
    const list = ticked();
    phase = 'saving';
    for (const el of dialog.querySelectorAll('button, input')) el.disabled = true;
    let ok = 0;
    const failed = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i].track;
      status(`Saving ${i + 1} of ${list.length}: ${t.tags.title || t.name}`);
      progress(i / list.length);
      try {
        await writeFileData(t.handle, await updateBuffer(await t.handle.getFile(), { lyrics: list[i].found.text }));
        Object.assign(t, await readTrack({ path: t.path, name: t.name, dir: t.dir, handle: t.handle, parent: t.parent }, t.id));
        ok++;
      } catch (e) {
        failed.push({ track: t.path, error: e.message || String(e) });
      }
    }
    dialog.close();
    recompute();
    render();
    toast(`Lyrics saved in ${ok} song${ok === 1 ? '' : 's'}${failed.length ? `. ${failed.length} failed: ${failed[0].error}` : '.'}`, 6000);
    if (failed.length) console.error('lyrics', failed);
  }

  $('ly-cancel').addEventListener('click', () => { ctl.abort(); dialog.close(); });
  $('ly-go').addEventListener('click', () => {
    if (phase === 'ready') search().catch((e) => { if (e.name !== 'AbortError') status(`Stopped: ${e.message}`); });
    else if (phase === 'found') save();
  });
  dialog.showModal();
}

// ----- ReplayGain: measure loudness, write the tags (GILB's Settings > Playback > ReplayGain) -----
const isRealAlbum = (a) => a.key.startsWith('album:');
/** Songs of an album that ReplayGain would tag; the album needs measuring when one lacks its tags. */
const rgSongs = (a) => a.tracks.filter(taggable);
const rgNeeded = (a) => rgSongs(a).some((t) => !t.rg?.track || (isRealAlbum(a) && !t.rg?.album));
const albumsNeedingRg = () => state.albums.filter(rgNeeded);

/** A song's channels, decoded by the browser at decodeRate(); null when the browser can't decode it. */
async function decodeSong(t) {
  const data = await (await t.handle.getFile()).arrayBuffer();
  const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: 1, sampleRate: decodeRate(t.format.sampleRate) });
  try {
    const buf = await ctx.decodeAudioData(data);
    return { channels: Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c)), rate: buf.sampleRate };
  } catch {
    return null;
  }
}

function openReplayGainDialog(albums, scope) {
  albums = albums.filter((a) => rgSongs(a).length);
  const needing = albums.filter(rgNeeded);
  const songs = (list) => list.reduce((n, a) => n + rgSongs(a).length, 0);
  const tagged = albums.reduce((n, a) => n + rgSongs(a).filter((t) => t.rg?.track).length, 0);
  let phase = 'ready', stop = false;
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">ReplayGain · ${esc(scope)}</h2>
      <div class="faint" id="rg-status" style="font-size:13px">${tagged} of ${songs(albums)} song${songs(albums) === 1 ? '' : 's'} have ReplayGain tags.
        ${needing.length ? `${needing.length} album${needing.length === 1 ? '' : 's'} (${songs(needing)} songs) need measuring.` : 'Every album is measured.'}</div>
      <div id="rg-options">
        <label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" id="rg-all"${needing.length ? '' : ' checked'}>
          <span>Measure every album again (${albums.length})<br><span class="faint" style="font-size:13px">Replaces the ReplayGain tags already there.</span></span></label>
      </div>
      <div class="progress" id="rg-progress" hidden><div style="width:0%"></div></div>
      <div id="rg-list" style="display:flex;flex-direction:column;gap:6px;max-height:50vh;overflow:auto;min-width:0"></div>
      <span class="faint" style="font-size:12px">Each song is played through in your browser to measure how loud it sounds (ReplayGain 2.0, EBU R128 at −18 LUFS); nothing is sent anywhere. Four tags are written (track and album gain and peak); the audio isn't changed. An album's songs are measured together, so the album gain keeps their levels as the artist set them. A few seconds a song; albums already done stay done if you stop.</span>
      <div class="actions">
        <button type="button" class="btn" id="rg-cancel">Cancel</button>
        <button type="button" class="btn primary" id="rg-go">Start</button>
      </div>
    </div>`;
  dialog.onclose = () => { stop = true; };
  dialog.onpaste = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('rg-status').textContent = s; };
  const progress = (f) => { $('rg-progress').firstElementChild.style.width = `${Math.round(f * 100)}%`; };
  const todo = () => ($('rg-all').checked ? albums : needing);
  const setGo = () => {
    const btn = $('rg-go');
    if (phase === 'ready') {
      const n = songs(todo());
      btn.textContent = n ? `Measure ${n} song${n === 1 ? '' : 's'}` : 'Nothing to measure';
      btn.disabled = !n;
    } else {
      btn.textContent = phase === 'done' ? 'Close' : 'Stop';
      btn.disabled = phase === 'stopping';
    }
  };
  $('rg-all').addEventListener('change', setGo);
  setGo();

  function addRow(a) {
    const el = document.createElement('div');
    el.innerHTML = `<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(a.title)}</b> <span class="faint">· ${esc(a.artist)}</span></div>
      <div class="rg-note faint" style="font-size:12px">Waiting…</div>`;
    $('rg-list').appendChild(el);
    return el.querySelector('.rg-note');
  }
  const dbOf = (p) => parseFloat(p.replaygain_track_gain);
  const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)} dB`;

  async function run() {
    if (!(await needWrite())) return;
    phase = 'running';
    $('rg-options').hidden = true;
    $('rg-progress').hidden = false;
    $('rg-cancel').style.display = 'none';
    setGo();
    const list = todo();
    const total = songs(list);
    let done = 0, wrote = 0, albumsDone = 0;
    const failed = [];
    for (const a of list) {
      if (stop) break;
      const note = addRow(a);
      note.textContent = 'Measuring…';
      note.scrollIntoView({ block: 'nearest' });
      const tracks = rgSongs(a);
      const measured = [], skipped = [];
      for (const t of tracks) {
        if (stop) break;
        status(`Measuring ${done + 1} of ${total}: ${t.tags.title || t.name}`);
        progress(done / total);
        try {
          const audio = await decodeSong(t);
          if (audio) measured.push({ t, m: measure(audio.channels, audio.rate) });
          else skipped.push(t);
        } catch (e) {
          skipped.push(t);
          failed.push({ track: t.path, error: e.message || String(e) });
        }
        done++;
      }
      if (stop && measured.length + skipped.length < tracks.length) { note.textContent = 'Stopped: not changed'; break; }
      const patches = replayGainPatches(measured.map((x) => x.m), isRealAlbum(a));
      let ok = 0;
      for (let i = 0; i < measured.length; i++) {
        const t = measured[i].t;
        if (!patches[i]) { skipped.push(t); continue; }
        status(`Saving ${t.tags.title || t.name}`);
        try {
          await writeFileData(t.handle, await writeTags(await t.handle.getFile(), patches[i]));
          Object.assign(t, await readTrack({ path: t.path, name: t.name, dir: t.dir, handle: t.handle, parent: t.parent }, t.id));
          ok++;
        } catch (e) {
          failed.push({ track: t.path, error: e.message || String(e) });
          skipped.push(t);
        }
      }
      wrote += ok;
      albumsDone++;
      const gains = patches.filter(Boolean).map(dbOf);
      const lo = Math.min(...gains), hi = Math.max(...gains);
      note.innerHTML = ok
        ? `${isRealAlbum(a) ? `Album <b>${signed(parseFloat(patches.find(Boolean).replaygain_album_gain))}</b> · ` : ''}songs ${lo === hi ? signed(lo) : `${signed(lo)} to ${signed(hi)}`}`
          + (skipped.length ? ` · <span style="color:var(--accent)">${skipped.length} not measured (${esc(skipped.map((t) => extOf(t.name).toUpperCase()).filter((v, i, s) => s.indexOf(v) === i).join(', '))}: the browser can't play ${skipped.length === 1 ? 'it' : 'them'}, or too short)</span>` : '')
        : `<span style="color:var(--accent)">Nothing written: ${skipped.length ? 'the browser can’t play these files' : 'no songs'}</span>`;
    }
    progress(1);
    phase = 'done';
    status(`${stop ? 'Stopped. ' : ''}ReplayGain written to ${wrote} song${wrote === 1 ? '' : 's'} in ${albumsDone} album${albumsDone === 1 ? '' : 's'}.${failed.length ? ` ${failed.length} failed: ${failed[0].error}` : ''}`);
    if (failed.length) console.error('replaygain', failed);
    setGo();
    recompute();
    render();
  }

  $('rg-cancel').addEventListener('click', () => dialog.close());
  $('rg-go').addEventListener('click', () => {
    if (phase === 'ready') run().catch((e) => { phase = 'done'; status(`Stopped: ${e.message}`); setGo(); });
    else if (phase === 'running') { stop = true; phase = 'stopping'; status('Stopping after this song…'); setGo(); }
    else if (phase === 'done') dialog.close();
  });
  dialog.showModal();
}

// ----- Check an album's tags against MusicBrainz -----

/**
 * Write the ticked tag-check changes: [{ album, rel, changes, albumFields, ticked (track ids) }].
 * Tracks are re-read afterwards. { ok, failed }.
 */
async function saveTagChanges(list, status = () => {}) {
  let ok = 0;
  const failed = [];
  for (const { album, rel, changes, albumFields, ticked } of list) {
    const comp = isCompilationSingle(album);
    for (const c of changes.tracks) {
      const patch = patchFor(c, albumFields, ticked.has(String(c.track.id)), rel);
      if (comp && albumFields.some((f) => f.field === 'album')) patch.compilation = null;   // no longer a compilation track
      if (!Object.keys(patch).length || !taggable(c.track)) continue;
      status(`Saving ${c.track.name}…`);
      try {
        const bytes = await writeTags(await c.track.handle.getFile(), patch);
        await writeFileData(c.track.handle, bytes);
        const t = c.track;
        Object.assign(t, await readTrack({ path: t.path, name: t.name, dir: t.dir, handle: t.handle, parent: t.parent }, t.id));
        ok++;
      } catch (e) {
        failed.push({ track: c.track.path, error: e.message || String(e) });
      }
    }
  }
  return { ok, failed };
}

/** Albums Library health suggests checking online: mixed releases, compilation singles, clashing numbers. */
function flaggedForTagCheck() {
  const keys = new Set([
    ...state.naming.filter((n) => n.type === 'releases' || n.type === 'compilation').map((n) => n.album.key),
    ...state.issues.filter((i) => i.tagCheck).map((i) => i.tagCheck),
  ]);
  return state.albums.filter((a) => keys.has(a.key));
}

const releaseLabel = (r) => `${r.title} – ${r.artist} · ${[r.year, r.country, r.format, r.trackCount ? `${r.trackCount} tracks` : '', r.type, r.status !== 'Official' ? r.status : ''].filter(Boolean).join(' · ')}`;
const changeArrow = (c) => `<span class="faint">${esc(c.from === '' ? '(empty)' : c.from)}</span> → <b>${esc(c.to)}</b>`;

// ----- Check tags online for many albums (Library health) -----
function openBatchTagCheck() {
  const flagged = flaggedForTagCheck();
  const all = state.albums.filter((a) => a.key.startsWith('album:') && a.tracks.some(taggable));
  const ctl = new AbortController();
  const { signal } = ctl;
  const fetched = new Map();   // release id -> parsed release
  const load = async (id) => {
    if (!fetched.has(id)) fetched.set(id, await getRelease(id, { signal }));
    return fetched.get(id);
  };
  const rows = [];   // { album, el, rel, changes }
  let running = false, saving = false;
  const mins = (n) => Math.max(1, Math.round(n * 4 / 60));
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Check tags online</h2>
      <div id="bt-start" style="display:flex;flex-direction:column;gap:10px">
        <div style="font-size:14px">${flagged.length
          ? `${flagged.length} album${flagged.length === 1 ? '' : 's'} flagged by Library health: ${flagged.map((a) => esc(a.title)).join(', ')}.`
          : 'Library health hasn’t flagged any albums to check.'}</div>
        <label style="flex-direction:row;align-items:center;gap:8px;font-weight:500"><input type="checkbox" id="bt-all"${flagged.length ? '' : ' checked'}>
          <span>Check every album instead (${all.length}, about ${mins(all.length)} min)</span></label>
      </div>
      <div class="faint" id="bt-status" style="font-size:13px"></div>
      <div class="progress" id="bt-progress" hidden><div style="width:0%"></div></div>
      <div id="bt-list" style="display:flex;flex-direction:column;gap:10px;max-height:52vh;overflow:auto;min-width:0"></div>
      <span class="faint" style="font-size:12px">Compared with <a href="https://musicbrainz.org" target="_blank" rel="noopener">MusicBrainz</a>, about 4 seconds an album (its limit). Each album's artist and name are sent; nothing else is. <b>Sure</b> matches (same album and artist, nearly every track found) are ticked; check the others, or open a row to untick single changes.</span>
      <div class="actions">
        <button type="button" class="btn" id="bt-cancel">Cancel</button>
        <button type="button" class="btn primary" id="bt-go">Start</button>
        <button type="button" class="btn primary" id="bt-save" disabled style="display:none">Save tags</button>
      </div>
    </div>`;
  dialog.onclose = () => ctl.abort();
  dialog.onpaste = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('bt-status').textContent = s; };
  const progress = (f) => { $('bt-progress').firstElementChild.style.width = `${Math.round(f * 100)}%`; };
  const ticked = () => rows.filter((r) => r.changes && r.el.querySelector('.bt-use').checked);
  const updateSave = () => {
    const n = ticked().length;
    $('bt-save').disabled = saving || running || !n;
    $('bt-save').textContent = n ? `Save tags for ${n} album${n === 1 ? '' : 's'}` : 'Save tags';
  };
  const updateCount = () => {
    const n = $('bt-all').checked ? all.length : flagged.length;
    $('bt-go').disabled = !n;
    $('bt-go').textContent = n ? `Check ${n} album${n === 1 ? '' : 's'}` : 'Start';
  };

  function addRow(album) {
    const el = document.createElement('div');
    el.style.cssText = 'display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:start;padding-bottom:10px;border-bottom:1px solid rgba(127,127,127,.2)';
    el.innerHTML = `
      <input type="checkbox" class="bt-use" disabled aria-label="Save the changes for ${esc(album.title)}" style="margin-top:3px">
      <div style="display:flex;flex-direction:column;gap:4px;min-width:0">
        <b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(album.title)} <span class="faint" style="font-weight:400">· ${esc(album.artist)}</span></b>
        <span class="bt-note faint" style="font-size:12px">Waiting…</span>
        <select class="input bt-rel" hidden style="width:100%;box-sizing:border-box;font-size:12px"></select>
        <div class="bt-body" style="min-width:0"></div>
      </div>`;
    el.querySelector('.bt-use').addEventListener('change', updateSave);
    $('bt-list').appendChild(el);
    const row = { album, el, rel: null, changes: null };
    el.querySelector('.bt-rel').addEventListener('change', async (e) => {
      const note = el.querySelector('.bt-note');
      note.textContent = 'Loading that release…';
      try {
        const rel = await load(e.target.value);
        show(row, rel, matchTracks(album.tracks, rel).filter(Boolean).length, false);
      } catch (err) {
        if (err.name !== 'AbortError') note.textContent = `Couldn't load it: ${err.message}`;
      }
    });
    rows.push(row);
    return row;
  }

  function show(row, rel, score, auto) {
    const { album, el } = row;
    const changes = tagChanges(album.tracks, rel, matchTracks(album.tracks, rel));
    row.rel = rel;
    const trackRows = changes.tracks.filter((c) => c.changes.length);
    const box = el.querySelector('.bt-use');
    const note = el.querySelector('.bt-note');
    const body = el.querySelector('.bt-body');
    const n = album.tracks.length;
    const nothing = (html) => {
      row.changes = null;
      box.checked = false;
      box.disabled = true;
      note.innerHTML = html;
      body.innerHTML = '';
      updateSave();
    };
    if (!score) return nothing('<b style="color:var(--accent)">No tracks match this release</b> · pick another one below.');
    if (!changes.album.length && !trackRows.length) return nothing(`<b style="color:var(--ok)">Already matches</b> · ${score} of ${n} tracks on “${esc(rel.title)}”.`);
    const sure = isSure(album, rel, score);
    row.changes = changes;
    box.disabled = false;
    if (auto) box.checked = sure;
    const what = [...changes.album.map((c) => c.label.replace(/ \(.*\)$/, '')),
      trackRows.length ? `${trackRows.length} track${trackRows.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
    note.innerHTML = `${sure ? '<b style="color:var(--ok)">Sure match</b>' : '<b style="color:var(--accent)">Check this one</b>'} · ${score} of ${n} tracks on “${esc(rel.title)}” · changes: ${esc(what)}`;
    body.innerHTML = `<details><summary class="faint" style="font-size:12px;cursor:pointer">Show the changes</summary>
      <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;font-size:13px">
        ${changes.album.map((c, i) => `<label style="flex-direction:row;align-items:center;gap:8px;font-weight:500"><input type="checkbox" class="bt-af" data-i="${i}" checked><span>${esc(c.label)}: ${changeArrow(c)}</span></label>`).join('')}
        ${trackRows.map((c) => `<label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" class="bt-tr" data-id="${c.track.id}" checked>
          <span style="min-width:0"><span class="mono faint" style="font-size:12px;word-break:break-all">${esc(c.track.name)}</span><br>${c.changes.map((x) => `${esc(x.label)}: ${changeArrow(x)}`).join('<br>')}</span></label>`).join('')}
        ${changes.unmatched.length ? `<span class="faint">Not on this release, left alone: ${changes.unmatched.map((t) => esc(t.tags.title || t.name)).join(', ')}.</span>` : ''}
      </div></details>`;
    updateSave();
  }

  async function checkOne(row) {
    const note = row.el.querySelector('.bt-note');
    note.textContent = 'Searching…';
    const cands = await findReleases(row.album, { signal });
    if (!cands.length) { note.textContent = 'No match on MusicBrainz. Fix the album name, then use Check tags online… on its page.'; return; }
    const best = await pickRelease(row.album, cands, load, (i, n) => { note.textContent = `Comparing with release ${i + 1} of ${n}…`; });
    const sel = row.el.querySelector('.bt-rel');
    sel.innerHTML = cands.map((r) => `<option value="${esc(r.id)}">${esc(releaseLabel(r))}</option>`).join('');
    sel.value = best.rel.id;
    sel.hidden = cands.length < 2;
    show(row, best.rel, best.score, true);
  }

  async function run(albums) {
    running = true;
    $('bt-start').remove();
    $('bt-go').style.display = 'none';
    $('bt-save').style.display = '';
    $('bt-progress').hidden = false;
    $('bt-cancel').textContent = 'Stop';
    const list = albums.map(addRow);
    for (const [i, row] of list.entries()) {
      if (signal.aborted) break;
      status(`Checking ${i + 1} of ${list.length}: ${row.album.title}`);
      row.el.scrollIntoView({ block: 'nearest' });
      try {
        await checkOne(row);
      } catch (e) {
        if (e.name === 'AbortError') break;
        row.el.querySelector('.bt-note').textContent = `Search failed: ${e.message}`;
      }
      progress((i + 1) / list.length);
    }
    running = false;
    $('bt-cancel').textContent = 'Cancel';
    for (const r of rows) if (!r.rel && signal.aborted) r.el.querySelector('.bt-note').textContent = 'Not checked (stopped).';
    const sure = rows.filter((r) => r.changes && r.el.querySelector('.bt-use').checked).length;
    const check = rows.filter((r) => r.changes && !r.el.querySelector('.bt-use').checked).length;
    status(`${signal.aborted ? 'Stopped. ' : ''}${sure} sure match${sure === 1 ? '' : 'es'} ticked${check ? `, ${check} to check yourself` : ''}.`);
    updateSave();
  }

  $('bt-all').addEventListener('change', updateCount);
  updateCount();
  $('bt-go').addEventListener('click', () => {
    run($('bt-all').checked ? all : flagged).catch((e) => status(`Failed: ${e.message}`));
  });
  $('bt-cancel').addEventListener('click', () => {
    if (running) { ctl.abort(); return; }
    dialog.close();
  });
  $('bt-save').addEventListener('click', async () => {
    const list = ticked();
    if (!list.length || !(await needWrite())) return;
    saving = true;
    for (const el of dialog.querySelectorAll('button, input, select')) el.disabled = true;
    const jobs = list.map((r) => ({
      album: r.album, rel: r.rel, changes: r.changes,
      albumFields: [...r.el.querySelectorAll('.bt-af:checked')].map((b) => r.changes.album[Number(b.dataset.i)]),
      ticked: new Set([...r.el.querySelectorAll('.bt-tr:checked')].map((b) => b.dataset.id)),
    }));
    const { ok, failed } = await saveTagChanges(jobs, status);
    dialog.close();
    recompute();
    render();
    toast(`Updated tags in ${ok} file${ok === 1 ? '' : 's'} across ${jobs.length} album${jobs.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} failed: ${failed[0].error}` : ''}.${ok ? ' Run Organize folders to rename the folders to match.' : ''}`, 8000);
    if (failed.length) console.error('batch tag check', failed);
  });

  dialog.showModal();
}

function openTagCheck(album) {
  const ctl = new AbortController();
  const { signal } = ctl;
  const comp = isCompilationSingle(album);
  const fetched = new Map();   // release id -> parsed release
  let current = null;          // { rel, changes }
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Check tags · ${esc(album.title)}</h2>
      <div class="faint" id="tc-status" style="font-size:13px">${comp ? 'Looking up where this song first came out…' : 'Searching MusicBrainz…'}</div>
      <label id="tc-pick" hidden>Release on MusicBrainz<select class="input" id="tc-rel" style="width:100%;box-sizing:border-box"></select></label>
      <div id="tc-body" style="display:flex;flex-direction:column;gap:12px;max-height:50vh;overflow:auto;min-width:0"></div>
      <span class="faint" style="font-size:12px">From <a href="https://musicbrainz.org" target="_blank" rel="noopener">MusicBrainz</a>. The album's artist and name${comp ? ' (here: the song’s artist and title)' : ''} are sent; nothing else is. Untick anything you want to keep as it is.</span>
      <div class="actions">
        <button type="button" class="btn" id="tc-cancel">Cancel</button>
        <button type="button" class="btn primary" id="tc-save" disabled>Save tags</button>
      </div>
    </div>`;
  dialog.onclose = null;
  dialog.onpaste = null;
  dialog.classList.add('wide');
  const $ = (id) => dialog.querySelector(`#${id}`);
  const status = (s) => { $('tc-status').textContent = s; };
  const arrow = (c) => `<span class="faint">${esc(c.from === '' ? '(empty)' : c.from)}</span> → <b>${esc(c.to)}</b>`;

  async function load(id) {
    if (!fetched.has(id)) fetched.set(id, await getRelease(id, { signal }));
    return fetched.get(id);
  }

  function show(rel) {
    const matches = matchTracks(album.tracks, rel);
    const changes = tagChanges(album.tracks, rel, matches);
    current = { rel, changes };
    const n = album.tracks.length, m = changes.tracks.length;
    const trackRows = changes.tracks.filter((c) => c.changes.length);
    $('tc-body').innerHTML = `
      <div style="font-size:14px">${m} of ${n} track${n === 1 ? '' : 's'} matched to “${esc(rel.title)}” (${rel.tracks.length} tracks).
        ${changes.unmatched.length ? `<span class="faint">Not on it, left alone: ${changes.unmatched.map((t) => esc(t.tags.title || t.name)).join(', ')}.</span>` : ''}</div>
      ${!m ? '<div class="warn">None of the tracks match this release. Pick another one above.</div>'
        : !changes.album.length && !trackRows.length ? '<div class="note">The tags already match this release.</div>' : ''}
      ${m && changes.album.length ? `<div style="display:flex;flex-direction:column;gap:6px"><b>Album (all ${m} matched track${m === 1 ? '' : 's'})</b>
        ${changes.album.map((c, i) => `<label style="flex-direction:row;align-items:center;gap:8px;font-weight:500"><input type="checkbox" class="tc-af" data-i="${i}" checked><span>${c.label}: ${arrow(c)}</span></label>`).join('')}</div>` : ''}
      ${m && trackRows.length ? `<div style="display:flex;flex-direction:column;gap:6px"><b>Tracks</b>
        ${trackRows.map((c) => `<label style="flex-direction:row;align-items:flex-start;gap:8px;font-weight:500"><input type="checkbox" class="tc-tr" data-id="${c.track.id}" checked>
          <span style="min-width:0"><span class="mono faint" style="font-size:12px;word-break:break-all">${esc(c.track.name)}</span><br>${c.changes.map((x) => `${x.label}: ${arrow(x)}`).join('<br>')}</span></label>`).join('')}</div>` : ''}`;
    for (const el of dialog.querySelectorAll('.tc-af, .tc-tr')) el.addEventListener('change', updateSave);
    updateSave();
  }
  function updateSave() {
    $('tc-save').disabled = !dialog.querySelector('.tc-af:checked, .tc-tr:checked');
  }

  async function run() {
    const cands = await findReleases(album, { signal });
    if (!cands.length) return status(comp ? 'No original release found for this song on MusicBrainz.' : 'No match on MusicBrainz. Check the album name and artist, then try again.');
    const label = (r) => `${r.title} – ${r.artist} · ${[r.year, r.country, r.format, r.trackCount ? `${r.trackCount} tracks` : '', r.type, r.status !== 'Official' ? r.status : ''].filter(Boolean).join(' · ')}`;
    $('tc-rel').innerHTML = cands.map((r) => `<option value="${esc(r.id)}">${esc(label(r))}</option>`).join('');
    const best = (await pickRelease(album, cands, load, (i, n) => status(`Comparing with release ${i + 1} of ${n}…`))).rel;
    $('tc-rel').value = best.id;
    $('tc-pick').hidden = false;
    status(`${cands.length} release${cands.length === 1 ? '' : 's'} found; showing the closest. Pick another edition if it isn't yours.`);
    show(best);
  }

  $('tc-rel').addEventListener('change', async () => {
    status('Loading that release…');
    try {
      show(await load($('tc-rel').value));
      status('');
    } catch (e) {
      if (e.name !== 'AbortError') status(`Couldn't load it: ${e.message}`);
    }
  });
  $('tc-cancel').addEventListener('click', () => { ctl.abort(); dialog.close(); });
  $('tc-save').addEventListener('click', async () => {
    if (!current || !(await needWrite())) return;
    const { rel, changes } = current;
    const albumFields = [...dialog.querySelectorAll('.tc-af:checked')].map((el) => changes.album[Number(el.dataset.i)]);
    const ticked = new Set([...dialog.querySelectorAll('.tc-tr:checked')].map((el) => el.dataset.id));
    ctl.abort();
    for (const el of dialog.querySelectorAll('button, input, select')) el.disabled = true;
    const { ok, failed } = await saveTagChanges([{ album, rel, changes, albumFields, ticked }], status);
    dialog.close();
    const first = album.tracks[0];
    recompute();
    if (state.album) state.album = state.albums.find((a) => a.tracks.includes(first))?.key ?? null;
    render();
    toast(`Updated tags in ${ok} file${ok === 1 ? '' : 's'}${failed.length ? `, ${failed.length} failed: ${failed[0].error}` : ''}.${ok && albumFields.length ? ' Run Organize folders to rename the folders to match.' : ''}`, 7000);
    if (failed.length) console.error('tag check', failed);
  });

  dialog.showModal();
  run().catch((e) => { if (e.name !== 'AbortError') status(`Search failed: ${e.message}`); });
}

// ----- Playlists -----
// Two kinds of list: files on the player (in its lists folder: GILB/, or beside the music for
// RECHO), edited in memory and written with Save; and drafts in this browser (new and imported
// lists), kept in localStorage as you edit. A draft saved with no songs still missing becomes the
// player's file; one with missing songs stays, so Rescan can find them later.
const libTracks = () => state.tracks.filter(playable);
const plDir = () => state.fw.listsDir || '';
const edNow = () => state.ed?.hist.now;
const edDirty = () => !!state.ed && state.ed.kind === 'file' && state.ed.hist.now !== state.ed.saved;
const fmtNum = (n) => n.toLocaleString('en-US');

/** The player's list files, read when the page opens (state.plFiles: null = not read yet). */
async function loadPlayerLists() {
  if (!state.root || state.plFiles === 'loading') return;
  state.plFiles = 'loading';
  const out = [];
  for (const f of await listPlaylistFiles(state.root, plDir())) {
    try {
      const { name, entries } = parseM3u(await (await f.handle.getFile()).text(), plDir());
      out.push({ file: f.name, title: listTitle(f.name, name), count: entries.length });
    } catch (e) {
      console.error('playlist', f.name, e);
    }
  }
  out.sort((a, b) => (/^favorite\./i.test(b.file) - /^favorite\./i.test(a.file)) || naturalCompare(a.title, b.title));
  state.plFiles = out;
  if (state.view === 'playlists') rerenderKeepScroll();
}

function rerenderKeepScroll() {
  const keep = ['pl-lib', 'pl-list'].map((id) => [id, document.getElementById(id)?.scrollTop || 0]);
  const y = window.scrollY;
  const focused = document.activeElement?.id;
  render();
  keep.forEach(([id, top]) => { const el = document.getElementById(id); if (el) el.scrollTop = top; });
  window.scrollTo(0, y);
  if (focused === 'pl-q') document.getElementById('pl-q')?.focus();
}

function openEditor({ kind, file = null, draftId = null, name, entries }) {
  const now = { name, entries };
  state.ed = { kind, file, draftId, hist: new History(now), saved: now, sel: new Set(), anchor: null };
  state.plQuery = '';
  render();
  window.scrollTo(0, 0);
}

async function openPlayerList(file) {
  try {
    const dir = await getDir(state.root, plDir());
    const text = await (await (await dir.getFileHandle(file)).getFile()).text();
    const { name, entries } = parseM3u(text, plDir());
    openEditor({ kind: 'file', file, name: listTitle(file, name), entries });
  } catch (e) {
    toast(`Couldn't open ${file}: ${e.message}`);
  }
}

function openDraft(id) {
  const d = state.playlists.find((p) => p.id === id);
  if (d) openEditor({ kind: 'draft', file: d.file || null, draftId: d.id, name: d.name, entries: d.entries });
}

function newDraft(name, entries) {
  const d = { id: `${Date.now()}`, name, entries, createdAt: new Date().toISOString() };
  state.playlists.push(d);
  savePlaylists();
  openEditor({ kind: 'draft', draftId: d.id, name, entries });
}

/** One edit: the list's next state, kept for undo; drafts are stored at once. */
function edit(next, { keepSel = false } = {}) {
  const ed = state.ed;
  ed.hist.push(next);
  if (!keepSel) ed.sel = new Set([...ed.sel].filter((id) => next.entries.some((e) => e.id === id)));
  afterEdit();
}

function afterEdit() {
  const ed = state.ed;
  if (ed.kind === 'draft') {
    const d = state.playlists.find((p) => p.id === ed.draftId);
    if (d) { d.name = ed.hist.now.name; d.entries = ed.hist.now.entries; savePlaylists(); }
  }
  rerenderKeepScroll();
}

function undoEdit(redo = false) {
  const ed = state.ed;
  if (!ed || !(redo ? ed.hist.redo() : ed.hist.undo())) return;
  ed.sel = new Set([...ed.sel].filter((id) => ed.hist.now.entries.some((e) => e.id === id)));
  afterEdit();
}

/** Add library songs at `index` (the end when missing); asks before adding a second copy. */
function addTracks(tracks, index) {
  const { name, entries } = edNow();
  const inList = new Set(resolveEntries(entries, libTracks()).filter((r) => r.track).map((r) => r.track.path.toLowerCase()));
  let add = tracks;
  const dups = tracks.filter((t) => inList.has(t.path.toLowerCase()));
  let note = '';
  if (dups.length === tracks.length) {
    const what = tracks.length === 1 ? `“${tracks[0].tags?.title || tracks[0].name}” is` : `All ${tracks.length} songs are`;
    if (!confirm(`${what} already in this playlist. Add ${tracks.length === 1 ? 'it' : 'them'} again?`)) return;
  } else if (dups.length) {
    add = tracks.filter((t) => !inList.has(t.path.toLowerCase()));
    note = ` (${dups.length} already in the list skipped)`;
  }
  const items = add.map((t) => ({ id: newId(), path: t.path }));
  edit({ name, entries: insertAt(entries, items, index) });
  state.ed.sel = new Set(items.map((e) => e.id));
  rerenderKeepScroll();
  toast(`Added ${items.length} song${items.length === 1 ? '' : 's'}${note}.`, 2000);
}

const albumTracks = (key) => (state.albums.find((a) => a.key === key)?.tracks || []).filter(playable);
const trackById = (id) => state.tracks.find((t) => t.id === Number(id));

function removeSelected(ids = [...state.ed.sel]) {
  if (!ids.length) return;
  const { name, entries } = edNow();
  edit({ name, entries: removeIds(entries, ids) });
}

async function saveEditor() {
  const ed = state.ed;
  if (!ed || !(await needWrite())) return;
  const { name, entries } = ed.hist.now;
  const dirPath = plDir();
  const fileName = ed.file || playlistFileName(name, state.fw);
  const where = dirPath ? `${dirPath}/${fileName}` : fileName;
  const res = resolveEntries(entries, libTracks());
  const out = buildListText(name, res, limitsFor(state.fw));
  try {
    const dir = await getDir(state.root, dirPath, true);
    let exists = true;
    try { await dir.getFileHandle(fileName); } catch { exists = false; }
    if (exists && !ed.file && !confirm(`There's already a playlist file “${where}”. Replace it?`)) return;
    if (!exists && dirPath) {
      const lists = await listPlaylistFiles(state.root, dirPath);
      if (lists.length >= RECHORD_LISTS.maxLists && !confirm(`${dirPath}/ already has ${lists.length} playlists. ${state.fw.name} shows only ${RECHORD_LISTS.maxLists} (its favourites included), so this one may not show. Save anyway?`)) return;
    }
    await writeFileData(await dir.getFileHandle(fileName, { create: true }), out.text);
    ed.file = fileName;
    ed.saved = ed.hist.now;
    ed.savedHere = true;
    if (ed.kind === 'draft') {
      const d = state.playlists.find((p) => p.id === ed.draftId);
      if (!out.missing) {
        state.playlists = state.playlists.filter((p) => p !== d);
        ed.kind = 'file';
        ed.draftId = null;
      } else if (d) d.file = fileName;
      savePlaylists();
    }
    state.plFiles = null;
    const notes = [];
    if (out.missing) notes.push(`${out.missing} not in this folder yet (kept in the draft)`);
    if (out.tooLong) notes.push(`${out.tooLong} left out (path too long for ${state.fw.name})`);
    if (out.cut) notes.push(`${out.cut} past the ${fmtNum(RECHORD_LISTS.maxEntries)}-song limit left out`);
    toast(`Saved ${out.written} songs to ${where}${notes.length ? `. ${notes.join('; ')}.` : '.'}`, notes.length ? 6000 : 3200);
    rerenderKeepScroll();
  } catch (e) {
    toast(`Couldn't save: ${e.message}`);
  }
}

async function deleteEditorList() {
  const ed = state.ed;
  const { name } = ed.hist.now;
  if (ed.kind === 'draft') {
    if (!confirm(`Remove the draft “${name}” from this browser? Your music files aren’t touched.${ed.file ? ` The saved copy on the player (${ed.file}) stays.` : ''}`)) return;
    state.playlists = state.playlists.filter((p) => p.id !== ed.draftId);
    savePlaylists();
  } else {
    const where = plDir() ? `${plDir()}/${ed.file}` : ed.file;
    if (!confirm(`Delete “${name}” (${where}) from the player? This can’t be undone. Your music files aren’t touched.`)) return;
    if (!(await needWrite())) return;
    try {
      await (await getDir(state.root, plDir())).removeEntry(ed.file);
    } catch (e) {
      return toast(`Couldn't delete: ${e.message}`);
    }
    state.playlists.forEach((p) => { if (p.file === ed.file) delete p.file; });
    savePlaylists();
    toast(`Deleted ${where}.`);
  }
  state.ed = null;
  state.plFiles = null;
  render();
}

function leaveEditor() {
  if (edDirty() && !confirm(`Leave without saving? Your changes to “${edNow().name}” aren’t on the player yet.`)) return;
  state.ed = null;
  render();
}

function renderPlaylists() {
  if (state.plFiles == null) loadPlayerLists();
  if (state.ed) return renderEditor();
  const files = Array.isArray(state.plFiles) ? state.plFiles : null;
  const gilb = !!state.fw.listsDir;
  const where = gilb ? `<span class="mono">${state.fw.listsDir}/</span>` : 'beside the music';
  const draftCount = (d) => {
    const res = resolveEntries(d.entries, libTracks());
    return { all: res.length, missing: res.filter((r) => r.status === 'missing').length };
  };
  return `
    <div class="head"><div><h1>Playlists</h1>
      <div class="sub" style="max-width:720px">Build playlists from your music and save them to the player (${where}).${gilb && files ? ` <b>${files.length} of ${RECHORD_LISTS.maxLists}</b> lists used, favourites included.` : ''}</div></div>
      <div class="tools">
        <button class="btn" data-action="paste-playlist">Paste a list</button>
        <button class="btn" data-action="import-playlist">Import Spotify CSV</button>
        <button class="btn primary" data-action="pl-new">+ New playlist</button>
        <input type="file" id="pl-file" accept=".csv,.txt,text/csv,text/plain" hidden>
      </div></div>
    <section style="display:flex;flex-direction:column;gap:14px">
      <h2>On the player</h2>
      ${!files ? '<div class="faint">Reading playlists…</div>' : files.length ? `<div class="pl-cards">${files.map((f) => `
        <button class="card pl-card" data-pl-file="${esc(f.file)}">
          <span class="t">${esc(f.title)}</span>
          <span class="a">${fmtNum(f.count)} song${f.count === 1 ? '' : 's'} · <span class="mono">${esc(f.file)}</span></span>
          ${gilb ? `<div class="progress" title="${f.count} of ${fmtNum(RECHORD_LISTS.maxEntries)} songs"><div style="width:${Math.min(100, (f.count / RECHORD_LISTS.maxEntries) * 100)}%"></div></div>` : ''}
        </button>`).join('')}</div>` : '<div class="faint">No playlists on the player yet. Click <b>+ New playlist</b> to make one.</div>'}
    </section>
    ${state.playlists.length ? `<section style="display:flex;flex-direction:column;gap:14px">
      <h2>Drafts in this browser</h2>
      <div class="faint" style="font-size:13px;margin-top:-6px">New and imported lists that aren’t on the player yet, or still have songs missing from this folder.</div>
      <div class="pl-cards">${state.playlists.map((d) => {
        const c = draftCount(d);
        const have = c.all - c.missing;
        return `<button class="card pl-card" data-playlist="${esc(d.id)}">
          <span class="t">${esc(d.name)}</span>
          <span class="a">${have} song${have === 1 ? '' : 's'}${c.missing ? ` · <span style="color:var(--bad)">${c.missing} missing</span>` : ''}${d.file ? ` · saved as <span class="mono">${esc(d.file)}</span>` : ''}</span>
          ${c.all ? `<div class="progress"><div style="width:${Math.round((have / c.all) * 100)}%"></div></div>` : ''}
        </button>`;
      }).join('')}</div></section>` : ''}
    <details class="card">
      <summary><b>Getting a playlist out of Spotify</b></summary>
      <ol class="steps" style="margin-top:14px">
        <li><span class="n">1</span><span>Open <a href="https://exportify.app/" target="_blank" rel="noopener">exportify.app</a> and sign in with Spotify (read-only).</span></li>
        <li><span class="n">2</span><span>Click <b>Export</b> next to a playlist to download its CSV file.</span></li>
        <li><span class="n">3</span><span>Click <b>Import Spotify CSV</b> here and pick that file. Or <b>Paste a list</b> of lines like <span class="mono">Artist - Title</span>. Songs that aren’t in this folder show as missing; download them as a CSV for the Nicotine+ plugin.</span></li>
      </ol>
    </details>`;
}

const PL_LIB_MAX = 300;   // song rows shown at once in the library pane

function renderLibraryPane(inList) {
  const words = searchWords(state.plQuery);
  const albums = [];
  let shown = 0, more = 0;
  for (const a of state.albums) {
    const all = a.tracks.filter(playable);
    if (!all.length) continue;
    const albumHit = words.length && trackMatches({ name: '', tags: { title: '', artist: a.artist, album: a.title } }, words);
    const hits = words.length ? (albumHit ? all : all.filter((t) => trackMatches(t, words))) : all;
    if (!hits.length) continue;
    const open = words.length ? true : state.plOpen.has(a.key);
    let rows = '';
    if (open) {
      const room = Math.max(0, PL_LIB_MAX - shown);
      rows = hits.slice(0, room).map((t) => `
        <div class="pl-lib-row${inList.has(t.path.toLowerCase()) ? ' in' : ''}" draggable="true" data-drag-track="${t.id}" title="Drag into the playlist, or double-click to add">
          <span class="num mono faint">${t.tags?.track ? String(t.tags.track).padStart(2, '0') : ''}</span>
          <span class="grow"><span class="ttl">${esc(t.tags?.title || t.name)}</span>${t.tags?.artist && t.tags.artist !== a.artist ? `<span class="faint"> · ${esc(t.tags.artist)}</span>` : ''}</span>
          ${inList.has(t.path.toLowerCase()) ? '<span class="pl-in" title="Already in this playlist">✓</span>' : ''}
          <span class="mono faint dur">${formatDuration(t.format?.duration)}</span>
          <button class="iconbtn" data-pl-add="${t.id}" aria-label="Add ${esc(t.tags?.title || t.name)}" title="Add to the playlist">+</button>
        </div>`).join('');
      shown += Math.min(room, hits.length);
      more += Math.max(0, hits.length - room);
    }
    albums.push(`
      <div class="pl-album" draggable="true" data-drag-album="${esc(a.key)}" title="Drag the whole album into the playlist">
        <button class="pl-toggle" data-pl-toggle="${esc(a.key)}" aria-expanded="${open}" ${words.length ? 'disabled' : ''}>
          <span class="chev">${open ? '▾' : '▸'}</span>
          <span class="grow"><span class="ttl">${esc(a.title)}</span><span class="faint"> · ${esc(a.artist)}</span></span>
          <span class="faint mono" style="font-size:12px">${hits.length}${hits.length !== all.length ? ` of ${all.length}` : ''}</span>
        </button>
        <button class="btn small" data-pl-add-album="${esc(a.key)}" title="Add ${words.length && hits.length !== all.length ? 'these songs' : 'the whole album'} to the playlist">+ ${words.length && hits.length !== all.length ? 'These' : 'Album'}</button>
      </div>${rows}`);
    if (shown >= PL_LIB_MAX && words.length) { more += 1; break; }
  }
  if (!albums.length) return `<div class="empty">${words.length ? 'No songs match that search.' : 'No music in this folder yet.'}</div>`;
  return albums.join('') + (more ? '<div class="faint" style="padding:12px;font-size:13px">More songs match. Type more words to narrow the search.</div>' : '');
}

function renderEditor() {
  const ed = state.ed;
  const { name, entries } = ed.hist.now;
  const gilb = !!state.fw.listsDir;
  const lim = limitsFor(state.fw);
  const res = resolveEntries(entries, libTracks());
  const chk = checkList(res, lim);
  const inList = new Set(res.filter((r) => r.track).map((r) => r.track.path.toLowerCase()));
  const fileName = ed.file || playlistFileName(name, state.fw);
  const fullName = `${sanitizeSegment(name, 'Playlist')}.m3u`;
  const files = Array.isArray(state.plFiles) ? state.plFiles : null;
  const onPlayer = !!(ed.file && files?.some((f) => f.file.toLowerCase() === ed.file.toLowerCase()));
  const listsUsed = files ? files.length + (onPlayer ? 0 : 1) : null;
  const where = gilb ? `${state.fw.listsDir}/${fileName}` : fileName;
  const status = ed.kind === 'file'
    ? (edDirty() ? '<span style="color:var(--accent)">Unsaved changes</span>' : 'Saved')
    : !ed.file ? 'Draft in this browser · not on the player yet'
      : ed.savedHere && ed.saved === ed.hist.now ? 'Saved to the player · the missing songs wait in this draft'
        : 'Draft in this browser · the copy on the player may be older';
  const counts = { missing: 0, absent: 0, kept: 0, likely: 0 };
  res.forEach((r) => { if (r.status in counts) counts[r.status]++; });
  const sel = ed.sel;

  const meter = (n, max, label) => {
    const pct = Math.min(100, (n / max) * 100);
    const tone = n > max ? 'var(--bad)' : pct >= 90 ? 'var(--accent)' : 'var(--ok)';
    return `<div class="pl-meter"><div class="pl-meter-l"><b style="color:${n > max ? 'var(--bad)' : 'inherit'}">${fmtNum(n)}</b> / ${fmtNum(max)} ${label}</div>
      <div class="progress"><div style="width:${pct}%;background:${tone}"></div></div></div>`;
  };
  const warns = [];
  if (chk.over) warns.push(`<span style="color:var(--bad)">${fmtNum(chk.over)} songs are past ${state.fw.name}’s ${fmtNum(RECHORD_LISTS.maxEntries)}-song limit and won’t be saved.</span>`);
  if (chk.tooLong.size) warns.push(`<span style="color:var(--bad)">${chk.tooLong.size} song${chk.tooLong.size === 1 ? ' has' : 's have'} a path longer than ${RECHORD_LISTS.maxLineBytes} bytes; the player can’t play ${chk.tooLong.size === 1 ? 'it' : 'them'} from a playlist, so ${chk.tooLong.size === 1 ? 'it’s' : 'they’re'} left out. Shorter folder or file names fix it.</span>`);
  if (gilb && listsUsed > RECHORD_LISTS.maxLists) warns.push(`<span style="color:var(--bad)">The player already has ${files.length} lists; it shows only ${RECHORD_LISTS.maxLists}, so this one may not show.</span>`);
  if (gilb && !ed.file && fileName !== fullName) warns.push(`File name shortened to <span class="mono">${esc(fileName)}</span> to fit the player (under 32 bytes). The player still shows the full name.`);
  if (counts.missing) warns.push(`${counts.missing} song${counts.missing === 1 ? ' isn’t' : 's aren’t'} in this folder (greyed out). ${counts.missing === 1 ? 'It’s' : 'They’re'} left out when saving and kept in the draft.`);
  if (counts.absent + counts.kept) warns.push(`${counts.absent + counts.kept} song${counts.absent + counts.kept === 1 ? ' isn’t' : 's aren’t'} in this folder (the SD card, or files that were removed). ${counts.absent + counts.kept === 1 ? 'It’s' : 'They’re'} kept in the list as written.`);

  const FLAG = {
    missing: ['Missing', 'var(--bad)', 'Not in this folder: left out when saving'],
    absent: ['Not here', 'var(--faint)', 'This file isn’t in this folder: kept as written'],
    kept: ['Elsewhere','var(--faint)', 'Not in this folder (for example on the SD card): kept as written'],
    likely: ['Probably', 'var(--accent)', 'The title matches but the artist name differs'],
  };
  const rows = res.map((r, i) => {
    const l = entryLabel(r);
    const e = r.entry;
    const long = chk.tooLong.has(e.id);
    let flag = FLAG[r.status];
    if (r.status === 'kept' && /^\/SD\//i.test(e.line || '')) flag = ['SD card', 'var(--faint)', 'On the SD card: kept as written'];
    if (long) flag = ['Path too long', 'var(--bad)', `Over ${RECHORD_LISTS.maxLineBytes} bytes: the player would skip it, so it’s left out`];
    const album = r.track?.tags?.album;
    return `<li class="pl-row${sel.has(e.id) ? ' sel' : ''}${r.status === 'missing' || long ? ' dim' : ''}" draggable="true" data-ent="${esc(e.id)}">
      <span class="grip" aria-hidden="true">⋮⋮</span>
      <span class="num mono faint">${i + 1}</span>
      <span class="grow"><span class="ttl">${esc(l.title)}</span><span class="sub2 faint">${esc([l.artist, album].filter(Boolean).join(' · '))}</span></span>
      ${flag ? `<span class="pl-flag" style="color:${flag[1]}" title="${esc(flag[2])}">${flag[0]}</span>` : ''}
      <span class="mono faint dur">${formatDuration(l.secs)}</span>
      <button class="iconbtn" data-pl-remove="${esc(e.id)}" aria-label="Remove ${esc(l.title)}" title="Remove from the playlist">×</button>
    </li>`;
  }).join('');

  const selTools = sel.size ? `
    <span class="faint" style="font-size:13px">${sel.size} selected</span>
    <button class="btn small" data-action="pl-up" title="Move up (Alt+↑)">↑</button>
    <button class="btn small" data-action="pl-down" title="Move down (Alt+↓)">↓</button>
    <button class="btn small danger" data-action="pl-remove-sel" title="Remove (Delete)">Remove</button>` : '';

  return `
    <button class="back" data-action="pl-back">← All playlists</button>
    <div class="head">
      <div style="flex:1 1 320px;min-width:0">
        <label class="sr-only" for="pl-name">Playlist name</label>
        <input class="input pl-name" id="pl-name" value="${esc(name)}" maxlength="120" autocomplete="off" spellcheck="false">
        <div class="sub">${status} · <span class="mono">${esc(where)}</span></div>
      </div>
      <div class="tools">
        <button class="btn small" data-action="pl-undo" ${ed.hist.canUndo ? '' : 'disabled'} title="Undo (Ctrl+Z)">↶ Undo</button>
        <button class="btn small" data-action="pl-redo" ${ed.hist.canRedo ? '' : 'disabled'} title="Redo (Ctrl+Y)">↷ Redo</button>
        ${counts.missing ? '<button class="btn small" data-action="pl-missing" title="Exportify-style CSV, ready for the Nicotine+ Playlist Import plugin">Missing songs (CSV)</button>' : ''}
        <button class="btn small danger" data-action="pl-delete">${ed.kind === 'draft' ? 'Remove draft' : 'Delete'}</button>
        <button class="btn primary" data-action="pl-save" ${ed.kind === 'file' && !edDirty() ? 'disabled' : ''}>${ed.kind === 'file' && !edDirty() ? '✓ Saved' : 'Save to player'}</button>
      </div>
    </div>
    ${gilb ? `<div class="pl-limits">
      ${meter(chk.songs + chk.over, RECHORD_LISTS.maxEntries, 'songs')}
      ${listsUsed != null ? meter(listsUsed, RECHORD_LISTS.maxLists, `lists on the player${onPlayer ? '' : ' with this one'}`) : ''}
      <div class="pl-meter"><div class="pl-meter-l faint">${fmtNum(chk.songs)} song${chk.songs === 1 ? '' : 's'}${chk.seconds ? ` · ${formatDuration(chk.seconds)}` : ''}</div></div>
    </div>` : `<div class="faint" style="font-size:14px">${fmtNum(chk.songs)} song${chk.songs === 1 ? '' : 's'}${chk.seconds ? ` · ${formatDuration(chk.seconds)}` : ''}</div>`}
    ${warns.length ? `<ul class="pl-warns">${warns.map((w) => `<li>${w}</li>`).join('')}</ul>` : ''}
    <div class="pl-edit">
      <section class="pl-pane" aria-label="Your music">
        <div class="pl-pane-head">
          <label class="search" style="flex:1"><span aria-hidden="true">⌕</span><span class="sr-only">Search your music</span>
            <input id="pl-q" type="search" placeholder="Search songs, artists, albums" value="${esc(state.plQuery)}" autocomplete="off" style="width:100%"></label>
        </div>
        <div class="pl-scroll" id="pl-lib">${renderLibraryPane(inList)}</div>
      </section>
      <section class="pl-pane" aria-label="The playlist">
        <div class="pl-pane-head"><b>Playlist</b><span class="grow"></span>${selTools}</div>
        <ol class="pl-scroll pl-list" id="pl-list">${rows || '<li class="pl-empty">Drag songs or albums here, or click <b>+</b> next to a song.</li>'}</ol>
      </section>
    </div>
    <div class="faint pl-hint" style="font-size:13px"><span class="pl-hint-mouse">Drag to reorder. Click to select, Shift or Ctrl-click to select several, then drag them together. Delete removes, Alt+↑/↓ moves, Ctrl+Z undoes.</span><span class="pl-hint-touch">Tap <b>+</b> to add a song or <b>+ Album</b> for a whole album. Tap songs in the playlist to select them, then use ↑ ↓ to move them or Remove.</span></div>`;
}

function addPlaylist(name, text) {
  let rows;
  try { rows = readPlaylistRows(text); } catch (e) { return toast(e.message); }
  if (!rows.length) return toast('No songs found in that file.');
  newDraft(name || 'Playlist', rows.map((row) => ({ id: newId(), row })));
  const res = resolveEntries(edNow().entries, libTracks());
  const found = res.filter((r) => r.track).length;
  toast(`Imported ${rows.length} songs: ${found} in this folder, ${rows.length - found} missing.`, 5000);
}

function openPasteDialog() {
  dialog.classList.remove('wide');
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="tag-dialog-title">Paste a playlist</h2>
      <label>Name<input class="input" name="name" value="My playlist"></label>
      <label>Songs, one per line (<span class="mono">Artist - Title</span>)<textarea class="input" name="list" style="min-height:220px" placeholder="Sample Artist - Song Title"></textarea></label>
      <div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Import</button></div>
    </form>`;
  dialog.showModal();
  dialog.onclose = () => {
    if (dialog.returnValue !== 'ok') return;
    const fd = new FormData(dialog.querySelector('form'));
    addPlaylist(String(fd.get('name') || '').trim(), String(fd.get('list') || ''));
  };
}

// --- the editor's mouse and keyboard ---
let plDrag = null;       // { kind: 'tracks', tracks } | { kind: 'move', ids }
let plDrop = null;       // insertion index in the list

function clearDropMarks() {
  document.querySelectorAll('.drop-before,.drop-after,.drop-end').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'drop-end'));
}

function setupPlaylistEditor() {
  if (state.view !== 'playlists' || !state.ed) return;
  const q = document.getElementById('pl-q');
  q?.addEventListener('input', () => {
    state.plQuery = q.value;
    const lib = document.getElementById('pl-lib');
    const inList = new Set(resolveEntries(edNow().entries, libTracks()).filter((r) => r.track).map((r) => r.track.path.toLowerCase()));
    lib.innerHTML = renderLibraryPane(inList);
    lib.scrollTop = 0;
  });
  const nm = document.getElementById('pl-name');
  nm?.addEventListener('change', () => {
    const v = nm.value.trim() || 'Playlist';
    if (v !== edNow().name) edit({ ...edNow(), name: v }, { keepSel: true });
  });
  nm?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nm.blur(); } });
}

app.addEventListener('dragstart', (e) => {
  if (!state.ed) return;
  const tr = e.target.closest?.('[data-drag-track]');
  const al = e.target.closest?.('[data-drag-album]');
  const row = e.target.closest?.('.pl-row[data-ent]');
  if (tr) plDrag = { kind: 'tracks', tracks: [trackById(tr.dataset.dragTrack)].filter(Boolean) };
  else if (al) plDrag = { kind: 'tracks', tracks: albumTracks(al.dataset.dragAlbum) };
  else if (row) {
    const id = row.dataset.ent;
    if (!state.ed.sel.has(id)) {
      state.ed.sel = new Set([id]);
      state.ed.anchor = id;
      document.querySelectorAll('.pl-row').forEach((r) => r.classList.toggle('sel', r.dataset.ent === id));
    }
    const order = edNow().entries.map((x) => x.id).filter((x) => state.ed.sel.has(x));
    plDrag = { kind: 'move', ids: order };
  } else return;
  e.dataTransfer.effectAllowed = plDrag.kind === 'move' ? 'move' : 'copy';
  e.dataTransfer.setData('text/plain', plDrag.kind === 'move' ? `${plDrag.ids.length} songs` : `${plDrag.tracks.length} songs`);
});

app.addEventListener('dragover', (e) => {
  if (!plDrag) return;
  const list = e.target.closest?.('#pl-list');
  if (!list) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = plDrag.kind === 'move' ? 'move' : 'copy';
  clearDropMarks();
  const row = e.target.closest('.pl-row[data-ent]');
  const n = edNow().entries.length;
  if (row) {
    const r = row.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    const i = edNow().entries.findIndex((x) => x.id === row.dataset.ent);
    plDrop = after ? i + 1 : i;
    row.classList.add(after ? 'drop-after' : 'drop-before');
  } else {
    plDrop = n;
    list.classList.add('drop-end');
  }
  // scroll the list while dragging near its edges
  const lr = list.getBoundingClientRect();
  if (e.clientY < lr.top + 40) list.scrollTop -= 12;
  else if (e.clientY > lr.bottom - 40) list.scrollTop += 12;
});

app.addEventListener('drop', (e) => {
  if (!plDrag || !e.target.closest?.('#pl-list')) return;
  e.preventDefault();
  const drag = plDrag, at = plDrop ?? edNow().entries.length;
  plDrag = null;
  clearDropMarks();
  if (drag.kind === 'tracks') { if (drag.tracks.length) addTracks(drag.tracks, at); }
  else {
    const next = moveIds(edNow().entries, drag.ids, at);
    if (next.some((x, i) => x !== edNow().entries[i])) edit({ ...edNow(), entries: next }, { keepSel: true });
  }
});

app.addEventListener('dragend', () => { plDrag = null; plDrop = null; clearDropMarks(); });

// selecting rows: click, Ctrl-click, Shift-click (buttons in a row do their own thing)
app.addEventListener('click', (e) => {
  if (!state.ed || e.target.closest('button')) return;
  const row = e.target.closest('.pl-row[data-ent]');
  if (!row) return;
  const ed = state.ed;
  const id = row.dataset.ent;
  const order = edNow().entries.map((x) => x.id);
  if (e.shiftKey && ed.anchor && order.includes(ed.anchor)) {
    const [a, b] = [order.indexOf(ed.anchor), order.indexOf(id)].sort((x, y) => x - y);
    ed.sel = new Set(order.slice(a, b + 1));
  } else if (e.ctrlKey || e.metaKey || matchMedia('(hover: none)').matches) {   // (touch: a tap adds or drops one)
    if (ed.sel.has(id)) ed.sel.delete(id); else ed.sel.add(id);
    ed.anchor = id;
  } else {
    ed.sel = ed.sel.size === 1 && ed.sel.has(id) ? new Set() : new Set([id]);
    ed.anchor = id;
  }
  rerenderKeepScroll();
});

app.addEventListener('dblclick', (e) => {
  if (!state.ed || e.target.closest('button')) return;
  const tr = e.target.closest('[data-drag-track]');
  if (tr) addTracks([trackById(tr.dataset.dragTrack)].filter(Boolean));
});

document.addEventListener('keydown', (e) => {
  if (state.view !== 'playlists' || !state.ed || dialog.open) return;
  if (e.target.closest?.('input, textarea, select')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === 'z') { e.preventDefault(); return undoEdit(e.shiftKey); }
  if (ctrl && k === 'y') { e.preventDefault(); return undoEdit(true); }
  if (ctrl && k === 'a') { e.preventDefault(); state.ed.sel = new Set(edNow().entries.map((x) => x.id)); return rerenderKeepScroll(); }
  if (!state.ed.sel.size) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); return removeSelected(); }
  if (e.key === 'Escape') { state.ed.sel = new Set(); return rerenderKeepScroll(); }
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    edit({ ...edNow(), entries: nudgeIds(edNow().entries, [...state.ed.sel], e.key === 'ArrowUp' ? -1 : 1) }, { keepSel: true });
  }
});

window.addEventListener('beforeunload', (e) => { if (edDirty()) { e.preventDefault(); e.returnValue = ''; } });

/** The editor's buttons; true when the click was one of them. */
function playlistClick(d) {
  if (d.action === 'import-playlist') { document.getElementById('pl-file')?.click(); return true; }
  if (d.action === 'paste-playlist') { openPasteDialog(); return true; }
  if (d.action === 'pl-new') {
    newDraft('New playlist', []);
    const nm = document.getElementById('pl-name');
    nm?.focus(); nm?.select();
    return true;
  }
  if (d.plFile) { openPlayerList(d.plFile); return true; }
  if (d.playlist) { openDraft(d.playlist); return true; }
  if (!state.ed) return false;
  if (d.action === 'pl-back') { leaveEditor(); return true; }
  if (d.action === 'pl-save') { saveEditor(); return true; }
  if (d.action === 'pl-delete') { deleteEditorList(); return true; }
  if (d.action === 'pl-undo') { undoEdit(); return true; }
  if (d.action === 'pl-redo') { undoEdit(true); return true; }
  if (d.action === 'pl-remove-sel') { removeSelected(); return true; }
  if (d.action === 'pl-up' || d.action === 'pl-down') {
    edit({ ...edNow(), entries: nudgeIds(edNow().entries, [...state.ed.sel], d.action === 'pl-up' ? -1 : 1) }, { keepSel: true });
    return true;
  }
  if (d.action === 'pl-missing') {
    const miss = resolveEntries(edNow().entries, libTracks()).filter((r) => r.status === 'missing').map((r) => ({ status: 'missing', row: r.entry.row }));
    downloadText(`${sanitizeSegment(edNow().name, 'playlist')} - missing.csv`, missingCsv(miss), 'text/csv');
    return true;
  }
  if (d.plRemove) { removeSelected([d.plRemove]); return true; }
  if (d.plAdd) { const t = trackById(d.plAdd); if (t) addTracks([t]); return true; }
  if (d.plAddAlbum) {
    const words = searchWords(state.plQuery);
    const a = state.albums.find((x) => x.key === d.plAddAlbum);
    const all = albumTracks(d.plAddAlbum);
    const albumHit = a && words.length && trackMatches({ name: '', tags: { title: '', artist: a.artist, album: a.title } }, words);
    addTracks(words.length && !albumHit ? all.filter((t) => trackMatches(t, words)) : all);
    return true;
  }
  if (d.plToggle) {
    if (state.plOpen.has(d.plToggle)) state.plOpen.delete(d.plToggle); else state.plOpen.add(d.plToggle);
    rerenderKeepScroll();
    return true;
  }
  return false;
}

function downloadText(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ----- Player preview -----
function renderPreview() {
  const names = ['Vol −', 'Vol +', 'Play', 'Menu', 'Back'];
  const btn = (key, label) => `<button type="button" class="pk" data-key="${key}" aria-label="${label}"><span>${label}</span><small></small></button>`;
  return `
    <div class="head"><div><h1>Player preview</h1>
      <div class="sub" style="max-width:760px">A recreation of RECHO’s 320×170 screen, based on the screenshots on the RECHO site. It browses this folder the way the player does and plays the real audio, EQ included. It doesn’t run the firmware, so small details may differ.</div>
      ${state.fw.id === 'rechord' ? `<div class="note" style="max-width:760px;margin-top:10px"><span>This preview imitates <b>RECHO</b>, not GILB: GILB’s screens, menus and Now Playing (with its covers) look different. To see GILB itself, run its simulator (<span class="mono">sim/run-sim.cmd</span> in the GILB repo), which runs the real firmware code.</span></div>` : ''}</div></div>
    <div class="preview-wrap">
      <div class="pdevice" id="device">
        <div class="rc-bezel"><div class="rc-screen" role="img" aria-label="Player screen"></div></div>
        <div class="pk-row">${names.map((n, i) => btn(i, n)).join('')}</div>
        <div class="pk-power">${`<button type="button" class="pk pk-small" data-key="power" aria-label="Power"><span>Power</span><small>hold: off</small></button>`}
          <span class="faint" style="font-size:13px">Each button does what the label above it says. Hold for half a second for the “hold” action.</span></div>
      </div>
      <div class="card" style="flex:1 1 280px;display:flex;flex-direction:column;gap:12px;min-width:0">
        <h2>Keyboard</h2>
        <div class="table-wrap" style="border:0;background:none"><table style="min-width:0">
          <tbody>
            <tr><td class="mono">↑ ↓</td><td>Up / down in lists, volume while playing</td></tr>
            <tr><td class="mono">Enter</td><td>Play button (open, pause)</td></tr>
            <tr><td class="mono">M</td><td>Menu button</td></tr>
            <tr><td class="mono">Esc</td><td>Back button</td></tr>
            <tr><td class="mono">1 – 5</td><td>The five buttons, left to right</td></tr>
            <tr><td class="mono">P</td><td>Power</td></tr>
          </tbody>
        </table></div>
        <p class="faint" style="margin:0;font-size:13px">Hold a key for its hold action. With the screen off, hold Play for the next track and Back for the previous one. Volume moves in 1 dB steps and stops at −10 dB. The microSD entry is a placeholder.</p>
      </div>
    </div>`;
}

// ----- Organize -----
function currentPlan() {
  return planMoves(state.tracks, state.pattern, { unsupportedDir: state.moveUnsupported ? '_Unsupported' : null, playable: state.fw.playable });
}

/** Folders that hold music the player plays: the folders a cover is made for. */
const albumDirs = () => [...new Set(state.tracks.filter(playable).map((t) => t.dir))].sort();

function coversCard() {
  if (state.fw.id !== 'rechord') return '';
  const dirs = albumDirs();
  const have = dirs.filter((d) => state.coverDirs.has(d)).length;
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <h2>Now Playing covers</h2>
      <div class="muted" style="font-size:14px;max-width:760px">GILB shows an album’s cover on Now Playing from small files in the album’s folder: <span class="mono">${COVER_HI_NAME}</span> (112×112, sharp on Now Playing) and <span class="mono">${COVER_NAME}</span> (56×56, for the album grid and older firmware), made here from the folder’s cover image or the tracks’ embedded art. An album with only the older 56×56 file counts as missing: “Make missing covers” adds the sharp one. Albums without covers show their initials.</div>
      <div><b>${have} of ${dirs.length}</b> album folders have a cover.</div>
      <div class="tools">
        <button class="btn primary" data-action="covers-missing" ${state.busy || have === dirs.length ? 'disabled' : ''}>Make missing covers</button>
        <button class="btn" data-action="covers-all" ${state.busy || !dirs.length ? 'disabled' : ''}>Remake all</button>
      </div>
      <div class="progress" id="covers-progress" hidden><div></div></div>
    </div>`;
}

function renderOrganize() {
  const plan = currentPlan();
  const shown = plan.slice(0, 400);
  const sample = state.tracks.find(playable);
  return `
    <div class="head"><div><h1>Organize folders</h1>
      <div class="sub" style="max-width:720px">The player browses by folder and file name, so the folder layout <i>is</i> your library. Pick a pattern, check the preview, then apply.</div></div></div>
    <div class="card" style="display:flex;flex-direction:column;gap:16px">
      <div class="pattern">
        <label>Folder pattern
          <input class="input" id="pattern" value="${esc(state.pattern)}" spellcheck="false">
        </label>
        <div class="chips">${PRESETS.map((p) => `<button class="chip" data-preset="${esc(p.pattern)}" aria-pressed="${p.pattern === state.pattern}">${p.label}</button>`).join('')}</div>
      </div>
      <div class="faint" style="font-size:13px">Tokens: <span class="mono">{albumartist} {artist} {album} {title} {track:02} {disc} {year} {genre}</span>${sample ? ` · Example: <span class="mono" style="color:var(--ok)">${esc(buildPath(state.pattern, sample))}</span>` : ''}</div>
      <div class="checks">
        <label><input type="checkbox" id="opt-unsupported" ${state.moveUnsupported ? 'checked' : ''}>Move unplayable files into <span class="mono">_Unsupported</span></label>
        <label><input type="checkbox" id="opt-clean" ${state.cleanEmpty ? 'checked' : ''}>Remove folders left empty</label>
        ${state.fw.id === 'rechord' ? `<label><input type="checkbox" id="opt-covers" ${state.keepCovers ? 'checked' : ''}>Keep Now Playing covers with their albums (move them along, make new ones where albums are split up)</label>` : ''}
      </div>
    </div>
    ${coversCard()}
    ${plan.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Now</th><th>After</th></tr></thead>
        <tbody>${shown.map((m) => `<tr><td class="path">${esc(m.from)}</td><td class="path to">${esc(m.to)}</td></tr>`).join('')}</tbody>
      </table></div>
      ${plan.length > shown.length ? `<div class="faint">…and ${plan.length - shown.length} more. Download the change list to see them all.</div>` : ''}
      <div class="applybar">
        <div><b>${plan.length} file${plan.length === 1 ? '' : 's'} will move or be renamed</b>
          <div class="muted" style="font-size:13px">Only music files move${state.fw.id === 'rechord' && state.keepCovers ? ' (and their covers)' : ''}. Playlists in this folder${state.fw.listsDir ? ` and in ${state.fw.listsDir}/` : ''} are updated to the new paths. The player’s resume point may reset afterwards.</div></div>
        <div class="tools">
          <button class="btn" data-action="export-plan">Download change list</button>
          <button class="btn primary" data-action="apply" ${state.busy ? 'disabled' : ''}>Apply changes</button>
        </div>
      </div>
      <div class="progress" id="apply-progress" hidden><div></div></div>`
    : `<div class="card empty">Everything already matches this pattern. 🎉</div>`}`;
}

async function runCovers(force) {
  if (!(await needWrite())) return;
  state.busy = true;
  render();
  const bar = document.getElementById('covers-progress');
  if (bar) bar.hidden = false;
  const res = await makeCovers(state.root, state.tracks.filter(playable), albumDirs(), {
    existing: state.coverDirs, force,
    onStep: (n, total) => { const b = document.getElementById('covers-progress'); if (b) b.firstElementChild.style.width = `${(n / total) * 100}%`; },
  });
  state.busy = false;
  render();
  toast(`${res.made} cover${res.made === 1 ? '' : 's'} made${res.none.length ? `, ${res.none.length} album${res.none.length === 1 ? ' has' : 's have'} no picture` : ''}${res.failed.length ? `, ${res.failed.length} failed: ${res.failed[0].error}` : ''}.`, 6000);
  if (res.failed.length) console.error('covers failed', res.failed);
}

// ----- Health -----
const KINDS = {
  unplayable: { label: "Can't play", sub: 'Format or file RECHO can’t play', color: 'var(--bad)' },
  'missing-tags': { label: 'Missing tags', sub: 'No title, artist, album or track #', color: 'var(--accent)' },
  duplicate: { label: 'Duplicates', sub: 'Same song stored twice', color: 'var(--info)' },
  'out-of-order': { label: 'Out of order', sub: 'File names sort differently from track numbers', color: 'var(--accent)' },
  naming: { label: 'Naming', sub: 'Albums split, misnamed or out of place', color: 'var(--info)' },
};

function renderHealth() {
  const counts = {};
  for (const i of state.issues) counts[i.kind] = (counts[i.kind] || 0) + 1;
  counts.naming = state.naming.length;
  const total = state.issues.length + state.naming.length;
  const rows = state.issues.filter((i) => state.issueFilter === 'all' || i.kind === state.issueFilter);
  const naming = state.issueFilter === 'all' || state.issueFilter === 'naming' ? state.naming : [];
  const nameAction = (n, idx) => {
    if (n.type === 'split' || n.type === 'edition') return `<button class="btn small" data-name-fix="${idx}">Rename album</button>`;
    if (n.type === 'compilation' || n.type === 'releases') return `<button class="btn small" data-tag-check="${esc(n.album.key)}">Check tags online</button>`;
    if (n.type === 'unorganized') return `<button class="btn small" data-view="organize">Organize…</button>`;
    if (n.type === 'leftover') return `<button class="btn small danger" data-name-fix="${idx}">Delete folder</button>`;
    return '';
  };
  const action = (i, idx) => {
    if (i.kind === 'missing-tags') return `<button class="btn small" data-edit="${i.track.id}">Edit tags</button>`;
    if (i.kind === 'unplayable' && !playable(i.track)) return `<button class="btn small" data-fix="${idx}">Move aside</button>`;
    if (i.kind === 'duplicate') return `<button class="btn small danger" data-fix="${idx}">Delete this copy</button>`;
    if (i.kind === 'out-of-order' && i.tagCheck) return `<button class="btn small" data-tag-check="${esc(i.tagCheck)}">Check tags online</button>`;
    if (i.kind === 'out-of-order') return `<button class="btn small" data-fix="${idx}">Rename</button>`;
    return '';
  };
  return `
    <div class="head"><div><h1>Library health</h1>
      <div class="sub">${total ? `${total} thing${total === 1 ? '' : 's'} to look at.` : 'No problems found.'}</div></div>
      <div class="tools"><button class="btn" data-action="batch-tags">Check tags online${flaggedForTagCheck().length ? ` (${flaggedForTagCheck().length})` : '…'}</button>
        <button class="btn" data-action="replaygain" title="Measure loudness so every song plays at the same level (GILB: Settings › Playback › ReplayGain)">ReplayGain${albumsNeedingRg().length ? ` (${albumsNeedingRg().length})` : '…'}</button></div></div>
    <div class="stats">${Object.entries(KINDS).map(([k, v]) => `
      <button class="stat" data-issue-filter="${k}" aria-pressed="${state.issueFilter === k}">
        <div class="n" style="color:${v.color}">${counts[k] || 0}</div><div class="l">${v.label}</div><div class="s">${v.sub}</div>
      </button>`).join('')}</div>
    ${state.issueFilter !== 'all' ? `<button class="back" data-issue-filter="all">Show all issues</button>` : ''}
    ${rows.length || naming.length ? `<div class="table-wrap"><table>
      <thead><tr><th>File</th><th>Problem</th><th>Suggested fix</th><th></th></tr></thead>
      <tbody>${rows.map((i) => {
        const idx = state.issues.indexOf(i);
        return `<tr>
          <td class="path">${esc(i.path || i.track.path)}</td>
          <td><span class="kdot" style="background:${KINDS[i.kind].color}"></span>${esc(i.message)}</td>
          <td class="muted" style="font-size:14px">${esc(i.fix)}</td>
          <td>${action(i, idx)}</td></tr>`;
      }).join('')}${naming.map((n) => `<tr>
          <td class="path">${esc(n.path)}</td>
          <td><span class="kdot" style="background:${KINDS.naming.color}"></span>${esc(n.message)}</td>
          <td class="muted" style="font-size:14px">${esc(n.fix)}</td>
          <td>${nameAction(n, state.naming.indexOf(n))}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <p class="faint" style="margin:0;font-size:13px">${state.fw.id === 'rechord'
      ? 'GILB plays FLAC, WAV, AIFF, MP3, AAC/ALAC (M4A), Ogg Vorbis, Opus, WavPack, APE, WMA and DSD (DSF/DFF).'
      : 'RECHO plays FLAC, WAV (8–192 kHz, up to 24-bit) and MP3. AAC, ALAC, APE and Opus need converting on your PC.'}</p>`;
}

// ----- Settings -----
function renderSettings() {
  return `
    <div class="head"><div><h1>Player settings</h1>
      <div class="sub">Edits <span class="mono">${state.cfgFile || state.fw.cfg}</span> at the root of the player. Changes apply the next time the player starts.</div></div>
      ${state.cfg != null ? `<div class="tools"><button class="btn primary" data-action="save-cfg">Save to player</button></div>` : ''}
    </div>
    ${state.cfg != null
      ? `<label class="sr-only" for="cfg">${state.cfgFile || state.fw.cfg} contents</label><textarea class="input" id="cfg" spellcheck="false">${esc(state.cfg)}</textarea>
         <p class="faint" style="margin:0;font-size:13px">A visual EQ editor comes next, once we’ve seen a real ${state.cfgFile || state.fw.cfg} from your player.</p>`
      : `<div class="card empty">No <span class="mono">${state.cfgFile || state.fw.cfg}</span> in this folder. That’s expected for a test folder; it appears when you open the player itself.</div>`}
    ${state.fw.id === 'rechord' && state.root ? renderClockCard() + renderSplashCard() : ''}`;
}

// ----- GILB's clock (src/playerclock.js) -----
function renderClockCard() {
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div><b>Player clock</b>
        <div class="faint" style="font-size:13px">GILB shows the time in its header (Settings › Display › Clock: 12-hour, 24-hour or off).
          This puts this computer's time on the player; eject it right after, and it sets its clock as it leaves USB mode.
          The clock keeps running while the player is off.</div></div>
      <div><button type="button" class="btn primary" data-action="set-clock">Set the player's clock to ${esc(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</button></div>
    </div>`;
}

async function setPlayerClock() {
  if (!(await needWrite())) return;
  try {
    const d = await getDir(state.root, TIME_DIR, true);
    const now = new Date();
    await writeFileData(await d.getFileHandle(TIME_NAME, { create: true }), timeFileText(now));
    toast(`Time saved (${now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}). Eject the player now: it sets its clock as it leaves USB mode.`, 7000);
  } catch (e) {
    toast(`Couldn't write ${TIME_DIR}/${TIME_NAME}: ${e.message}`);
  }
}

// ----- GILB's boot splash (src/splash.js) -----
let splashPick = null;           // { file, mode, bytes, width, height }: a picture chosen, not saved yet
let splashMode = 'fill';         // fill (crop to the screen) or fit (black bars)

function renderSplashCard() {
  const mode = splashMode;
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <div><b>Boot splash</b>
        <div class="faint" style="font-size:13px">A picture GILB shows while it starts (until about 0.4 s after you switch it on).
          Saved as <span class="mono">${SPLASH_DIR}/${SPLASH_NAME}</span> on the player; without it GILB shows its name and build date.</div></div>
      <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start">
        <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
          <span class="faint" style="font-size:12px" id="sp-label">On the player now</span>
          <canvas id="sp-canvas" width="${SPLASH_W}" height="${SPLASH_H}" style="width:${SPLASH_W}px;max-width:100%;border-radius:8px;background:#000" aria-label="Boot splash preview"></canvas>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;min-width:220px;flex:1">
          <div id="sp-drop" tabindex="0" style="border:2px dashed var(--line, #555);border-radius:12px;padding:14px;cursor:pointer">
            <b>Drop a picture here, paste one (Ctrl+V), or click to choose</b>
            <div class="faint" style="font-size:13px">Any size: JPEG, PNG or WebP. The preview shows it as the player will (its 16-bit colour).</div>
          </div>
          <input type="file" id="sp-file" accept="image/*" hidden>
          <div class="chips">
            <button type="button" class="chip" data-sp-mode="fill" aria-pressed="${mode === 'fill'}">Fill (crop to the screen)</button>
            <button type="button" class="chip" data-sp-mode="fit" aria-pressed="${mode === 'fit'}">Fit (black bars)</button>
          </div>
          <div class="faint" id="sp-status" style="font-size:13px;min-height:1em"></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn primary" id="sp-save" disabled>Save to player</button>
            <button type="button" class="btn danger" id="sp-remove" style="display:none">Remove splash</button>
          </div>
        </div>
      </div>
    </div>`;
}

async function setupSplash() {
  document.onpaste = null;
  const cv = document.getElementById('sp-canvas');
  if (!cv) return;
  const $ = (id) => document.getElementById(id);
  const status = (t) => { $('sp-status').textContent = t; };
  const show = (bytes) => cv.getContext('2d').putImageData(new ImageData(rgb565ToRgba(bytes), SPLASH_W, SPLASH_H), 0, 0);
  const textSplash = () => {     // what GILB shows without a picture
    const g = cv.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, SPLASH_W, SPLASH_H);
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.font = '600 28px "Noto Sans", system-ui, sans-serif';
    g.fillText('GILB', SPLASH_W / 2, 92);
    g.fillStyle = '#848284';
    g.font = '13px "Noto Sans", system-ui, sans-serif';
    g.fillText('(build date)', SPLASH_W / 2, 118);
  };
  const preview = () => {
    show(splashPick.bytes);
    $('sp-label').textContent = 'Preview (not saved yet)';
    $('sp-save').disabled = false;
    status(`${splashPick.width} × ${splashPick.height}${splashPick.mode === 'fill' &&
      Math.abs(splashPick.width / splashPick.height - SPLASH_W / SPLASH_H) > 0.01 ? ', cropped to the screen' : ''}.`);
  };

  // what the player has now
  let onPlayer = false;
  try {
    const d = await getDir(state.root, SPLASH_DIR);
    const f = await (await d.getFileHandle(SPLASH_NAME)).getFile();
    onPlayer = true;
    if (f.size === SPLASH_BYTES) {
      if (!splashPick) show(new Uint8Array(await f.arrayBuffer()));
    } else {
      if (!splashPick) textSplash();
      status(`${SPLASH_NAME} is ${f.size.toLocaleString()} bytes, not ${SPLASH_BYTES.toLocaleString()}: the player ignores it.`);
    }
  } catch {
    if (!splashPick) {
      textSplash();
      $('sp-label').textContent = 'On the player now (no picture: the text splash)';
    }
  }
  $('sp-remove').style.display = onPlayer ? '' : 'none';   // (.btn overrides [hidden])
  if (splashPick) preview();

  async function take(file, mode = splashMode) {
    if (!file) return;
    if (file.type && !file.type.startsWith('image/')) return status('That isn’t an image.');
    status('Reading the picture…');
    try {
      splashPick = { file, mode, ...(await renderSplash(file, mode)) };
    } catch {
      return status('Couldn’t read that picture. Try a JPEG or PNG.');
    }
    preview();
  }
  const drop = $('sp-drop');
  drop.addEventListener('click', () => $('sp-file').click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('sp-file').click(); } });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.style.borderColor = 'var(--accent)'; });
  drop.addEventListener('dragleave', () => { drop.style.borderColor = ''; });
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.style.borderColor = ''; take(e.dataTransfer?.files?.[0]); });
  $('sp-file').addEventListener('change', (e) => take(e.target.files?.[0]));
  document.onpaste = (e) => {
    if (dialog.open) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (item) { e.preventDefault(); take(item.getAsFile()); }
  };
  for (const b of document.querySelectorAll('[data-sp-mode]')) {
    b.addEventListener('click', () => {
      for (const o of document.querySelectorAll('[data-sp-mode]')) o.setAttribute('aria-pressed', String(o === b));
      splashMode = b.dataset.spMode;
      if (splashPick) take(splashPick.file, splashMode);
    });
  }
  $('sp-save').addEventListener('click', async () => {
    if (!splashPick || !(await needWrite())) return;
    $('sp-save').disabled = true;
    try {
      const d = await getDir(state.root, SPLASH_DIR, true);
      await writeFileData(await d.getFileHandle(SPLASH_NAME, { create: true }), splashPick.bytes);
    } catch (e) {
      $('sp-save').disabled = false;
      return status(`Couldn’t save it: ${e.message}`);
    }
    splashPick = null;
    $('sp-label').textContent = 'On the player now';
    $('sp-remove').style.display = '';
    status('Saved. GILB shows it the next time it starts.');
  });
  $('sp-remove').addEventListener('click', async () => {
    if (!confirm(`Remove ${SPLASH_DIR}/${SPLASH_NAME} from the player? GILB goes back to its text splash.`)) return;
    if (!(await needWrite())) return;
    try {
      await (await getDir(state.root, SPLASH_DIR)).removeEntry(SPLASH_NAME);
    } catch (e) {
      return status(`Couldn’t remove it: ${e.message}`);
    }
    splashPick = null;
    textSplash();
    $('sp-label').textContent = 'On the player now (no picture: the text splash)';
    $('sp-remove').style.display = 'none';
    $('sp-save').disabled = true;
    status('Removed.');
  });
}

// ----- GILB themes (src/themes.js, src/themepreview.js) -----
const SIMPLE = [['background', 'Background'], ['text', 'Text'], ['accent', 'Accent'], ['sel_bg', 'Selected row']];
const pick4 = (c) => Object.fromEntries(SIMPLE.map(([k]) => [k, c[k]]));
const themeEd = {
  look: 'modern',                // which Look's themes the page edits: modern or retro
  retro: {                       // Look: Retro's editor: three colours (themes.js retroDerive)
    name: 'My Retro theme',
    from: 'LCD',
    c: { glass: RETRO_BUILTINS[0].glass, ink: RETRO_BUILTINS[0].ink, highlight: RETRO_BUILTINS[0].highlight },
    onPlayer: [],                // [{ name, file }]: GILB/THEMES/RETRO/ on the open player
    scannedFor: null,
    status: '',
  },
  name: 'My theme',
  mode: 'simple',                // simple: four colours make the rest; all: each of the 25
  from: 'Pink',                  // the built-in or player file it started from
  colors: { ...BUILTINS[4].colors },
  base: pick4(BUILTINS[4].colors),
  onPlayer: [],                  // [{ name, file }]: GILB/THEMES/ on the open player
  scannedFor: null,
  status: '',
};
const PLAYER_FILE_THEMES = 11;   // THEME_MAX (16) less the five built-ins

// ----- colours from a picture (themes.js themesFromPicture): read here, in the browser; nothing is uploaded -----
const themePic = { name: '', suggestions: [], status: '' };

async function readPicture(file) {
  const bmp = await createImageBitmap(file);
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;                         // (enough to find its main colours)
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, 64, 64);
  bmp.close?.();
  return themesFromPicture(pictureColours(g.getImageData(0, 0, 64, 64).data));
}

// The button and, once a picture is read, its suggestions: each a chip of its colours (`look`: which ones).
function pictureBlock(prefix, look) {
  const p = themePic;
  const dots = (cs) => cs.map((c) => `<span style="display:inline-block;width:14px;height:14px;border-radius:3px;background:${c};border:1px solid #0004"></span>`).join('');
  return `<div style="display:flex;flex-direction:column;gap:6px">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button type="button" class="btn small" id="${prefix}-pic-btn">Colours from a picture…</button>
        <input type="file" id="${prefix}-pic" accept="image/*" hidden>
        ${p.name ? `<span class="faint" style="font-size:12px">${esc(p.name)}</span>` : ''}
      </div>
      ${p.suggestions.length ? `<div class="chips">${p.suggestions.map((s, i) => {
        const cs = look === 'retro' ? [s.retro.glass, s.retro.ink] : [s.modern.background, s.modern.text, s.modern.accent, s.modern.sel_bg];
        return `<button type="button" class="chip" data-${prefix}-sug="${i}" style="display:inline-flex;gap:6px;align-items:center">${dots(cs)} ${esc(s.label)}</button>`;
      }).join('')}</div>` : ''}
      ${p.status ? `<div class="faint" style="font-size:12px">${esc(p.status)}</div>` : ''}
    </div>`;
}

// Wires the button and the chips: apply(suggestion) puts one in the editor.
function setupPicture(prefix, apply) {
  const btn = document.getElementById(`${prefix}-pic-btn`), inp = document.getElementById(`${prefix}-pic`);
  if (!btn || !inp) return;
  btn.addEventListener('click', () => inp.click());
  inp.addEventListener('change', async () => {
    const f = inp.files?.[0];
    if (!f) return;
    try {
      themePic.suggestions = await readPicture(f);
      themePic.name = f.name;
      themePic.status = themePic.suggestions.length ? 'Pick one; you can still change any colour after.' : 'No colours found in it.';
      if (themePic.suggestions.length) return apply(themePic.suggestions[0]);
    } catch (err) {
      themePic.status = `Couldn’t read that picture: ${err.message}`;
    }
    render();
  });
  for (const b of document.querySelectorAll(`[data-${prefix}-sug]`)) {
    b.addEventListener('click', () => apply(themePic.suggestions[+b.getAttribute(`data-${prefix}-sug`)]));
  }
}

// The Look switch at the top of the page: Modern and Retro keep separate themes on the player.
function themeLookChips() {
  const t = themeEd;
  return `<div class="chips" style="margin-top:8px" role="group" aria-label="Which look">
    <button type="button" class="chip" data-th-look="modern" aria-pressed="${t.look === 'modern'}">Modern</button>
    <button type="button" class="chip" data-th-look="retro" aria-pressed="${t.look === 'retro'}">Retro</button>
    <button type="button" class="chip" data-th-look="layout" aria-pressed="${t.look === 'layout'}">Layouts</button></div>`;
}

// ----- GILB layouts (src/layouts.js, firmware docs/LAYOUTS.md): Now Playing, moved, resized, added to -----
const layEd = {
  name: 'My layout',
  from: 'b:Modern',
  ...layoutParts(BUILTIN_LAYOUTS.Modern),
  screen: 'np',                   // the screen being edited: np, list, header
  sel: -1,
  colors: 'm:Classic',            // the preview's colours: a Modern theme or a Retro one
  onPlayer: [],
  scannedFor: null,
  status: '',
};

// a layout's three screens, for the editor (a section the file lacks: the built-in's of base)
function layoutParts(text, base = 'Modern') {
  const f = fullLayout(text, base);
  return { els: f.np, list: f.list, header: f.header, question: f.question, slider: f.slider, info: f.info, lyrics: f.lyrics,
    next: f.next, spectrum: f.spectrum, eq: f.eq, rename: f.rename };
}
const isOther = (s) => LAY_SCREENS.some(([id]) => id === s);   // question, slider, info
// the elements the screen's canvas edits, and where their y counts from
const layCur = () => (layEd.screen === 'list' ? { els: layEd.list.els, off: LIST_Y, row: layEd.list.row }
  : layEd.screen === 'np' ? { els: layEd.els, off: 0, row: 0 }
    : layEd.screen === 'info' ? { els: layEd.info.els, off: 0, row: 0 }
      : isOther(layEd.screen) ? { els: layEd[layEd.screen], off: 0, row: 0 } : { els: [], off: 0, row: 0 });
const layFile = () => ({ np: layEd.els, list: layEd.list, header: layEd.header, question: layEd.question, slider: layEd.slider, info: layEd.info,
  lyrics: layEd.lyrics, next: layEd.next, spectrum: layEd.spectrum, eq: layEd.eq, rename: layEd.rename });

function layColors() {
  const [k, n] = [layEd.colors.slice(0, 1), layEd.colors.slice(2)];
  const c = k === 'r' ? retroDerive(RETRO_BUILTINS.find((b) => b.name === n) || RETRO_BUILTINS[0])
    : (BUILTINS.find((b) => b.name === n) || BUILTINS[0]).colors;
  return Object.fromEntries(Object.entries(c).map(([key, v]) => [key, shown(v)]));
}

const ROW_KIND_NAMES = { select: 'Cursor', mark: 'Mark', label: 'Name', value: 'Value', chev: 'Arrow', scroll: 'Scroll bar', box: 'Box', frame: 'Frame' };

// the header's parts: shown or not, in order, each one's look
function renderHeaderParts() {
  const H = layEd.header;
  const roles = (v, dflt) => `<option value="" ${!v ? 'selected' : ''}>(${esc(dflt)})</option>` + ROLES.map((r) => `<option ${v === r ? 'selected' : ''}>${r}</option>`).join('');
  const fonts = (v, none) => (none ? `<option value="" ${!v ? 'selected' : ''}>${esc(none)}</option>` : '') +
    FONTS.map(([f, n]) => `<option value="${f}" ${v === f ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const field = (i, k, label, html) => `<label style="display:flex;flex-direction:column;gap:2px;font-size:11px">${label}${html.replace('<select', `<select data-lh="${i}:${k}"`).replace('<input', `<input data-lh="${i}:${k}"`)}</label>`;
  const numIn = (v, w = 52) => `<input class="input" type="number" value="${esc(v ?? '')}" placeholder="0" style="width:${w}px">`;
  const sel = (html) => `<select class="input" style="max-width:120px">${html}</select>`;
  const words = new Set(['percent', 'clock', 'volume', 'play']);
  const shown = H.map((e, i) => [e, i]).filter(([e]) => e.kind === 'part');
  const hidden = PARTS.filter(([p]) => !H.some((e) => e.part === p));
  const ti = H.findIndex((e) => e.kind === 'title'), t = H[ti];
  const rows = shown.map(([e, i], n) => `
    <div style="display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap;border-top:1px solid var(--line,#8883);padding-top:6px">
      <label style="display:flex;gap:6px;align-items:center;min-width:120px;font-size:13px">
        <input type="checkbox" data-lh-show="${e.part}" checked> ${esc((PARTS.find(([p]) => p === e.part) || [, e.part])[1])}</label>
      <button type="button" class="btn small" data-lh-move="${i}:-1" ${n === 0 ? 'disabled' : ''} title="Further right">→</button>
      <button type="button" class="btn small" data-lh-move="${i}:1" ${n === shown.length - 1 ? 'disabled' : ''} title="Further left">←</button>
      ${field(i, 'gap', 'Gap', numIn(e.gap))}
      ${words.has(e.part) ? field(i, 'font', 'Font', sel(fonts(e.font || 'b13'))) + field(i, 'y', 'Y', numIn(e.y)) : ''}
      ${field(i, 'color', 'Colour', sel(roles(e.color, e.part === 'volume' ? 'text' : 'text_dim')))}
    </div>`).join('');
  return `<b>Header</b>
    <div class="faint" style="font-size:12px">From the right edge, in this order. Gap: the room to its right.</div>
    ${rows}
    ${hidden.length ? `<div style="display:flex;gap:10px;flex-wrap:wrap;border-top:1px solid var(--line,#8883);padding-top:6px">${hidden.map(([p, n]) => `
      <label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" data-lh-show="${p}"> ${esc(n)}</label>`).join('')}</div>` : ''}
    ${t ? `<div style="display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap;border-top:1px solid var(--line,#8883);padding-top:6px">
      <b style="min-width:120px;font-size:13px">Title</b>
      ${field(ti, 'font', 'Font', sel(fonts(t.font || 'b13')))}
      ${t.font === 'px' ? field(ti, 'alt', 'When pixel lacks a letter', sel(fonts(t.alt, '(Regular)'))) : ''}
      ${field(ti, 'y', 'Y', numIn(t.y))}
      ${field(ti, 'color', 'Colour', sel(roles(t.color, 'text')))}
      ${field(ti, 'on', 'Icon', sel(roles(t.on, 'text_dim')))}
      <label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" data-lh-np="${ti}" ${t.np === 'volume' ? 'checked' : ''}> Now Playing: play mark and volume (as Retro)</label>
    </div>` : ''}`;
}

function renderLayouts() {
  const L = layEd;
  const canSave = !!state.root && state.fw.id === 'rechord';
  const cur = layCur();
  const e = cur.els[L.sel];
  const opt = (list, v) => list.map(([val, label]) => `<option value="${esc(val)}" ${String(v ?? '') === val ? 'selected' : ''}>${esc(label)}</option>`).join('');
  const roles = (v, dflt) => `<option value="" ${!v ? 'selected' : ''}>(${esc(dflt)})</option>` + ROLES.map((r) => `<option ${v === r ? 'selected' : ''}>${r}</option>`).join('');
  const num = (k, label) => `<label style="display:flex;flex-direction:column;gap:2px;font-size:12px">${label}
      <input class="input" type="number" data-ly-num="${k}" value="${e[k] ?? 0}" style="width:70px"></label>`;
  const sel = (k, label, html) => `<label style="display:flex;flex-direction:column;gap:2px;font-size:12px">${label}
      <select class="input" data-ly-opt="${k}">${html}</select></label>`;
  const chk = (k, label, on = '1') => `<label style="display:flex;gap:6px;align-items:center;font-size:13px">
      <input type="checkbox" data-ly-chk="${k}" data-on="${on}" ${e[k] === on ? 'checked' : ''}> ${label}</label>`;
  let props = `<div class="faint" style="font-size:13px">Click something on the screen to change it, drag it to move it, drag its pink corner to resize it (arrow keys nudge it). Or add something.${L.screen === 'list' ? ' A row’s places count from its top-left: change the first row, every row follows.' : ''}</div>`;
  const fontsOr = (none) => [['', none], ...FONTS];
  if (L.screen === 'header') {
    props = renderHeaderParts();
  } else if (e && isOther(L.screen)) {
    const k = e.kind, words = (LAY_SCREENS.find(([id]) => id === L.screen) || LAY_SCREENS[0])[2];
    const place = k === 'icon' ? num('x', 'X') + num('y', 'Y')
      : k === 'text' ? num('x', 'X') + num('y', 'Y (baseline)') + num('w', 'Width') : num('x', 'X') + num('y', 'Y') + num('w', 'Width') + num('h', 'Height');
    let own = '';
    const ownWords = e.text !== undefined && e.text !== '';
    if (k === 'text') {
      own = sel('field', 'Shows', opt([...words, ['', 'Words of my own']], ownWords ? '' : e.field)) +
        (ownWords || e.field === '' ? `<label style="display:flex;flex-direction:column;gap:2px;font-size:12px">Words
          <input class="input" data-ly-words value="${esc(e.text ?? '')}" maxlength="40"></label>` : '') +
        (['lyric', 'upnext', 'upnum', 'letter'].includes(e.field) ? num('at', e.field === 'lyric' ? 'Line (0: now, −1: before, 1: after)' : e.field === 'letter' ? 'Letter (0: the chosen one)' : 'Song (0: the next)') : '') +
        sel('font', 'Font', opt(FONTS, e.font || 'b13')) +
        (e.font === 'px' ? sel('alt', 'When the pixel font lacks a letter', opt(fontsOr('(Regular)'), e.alt || '')) +
          chk('wide', 'That font too when the line is too wide (else it is cut)', 'alt') : '') +
        sel('align', 'Align', opt([['l', 'Left'], ['c', 'Centre'], ['r', 'Right']], e.align || 'l')) + sel('color', 'Colour', roles(e.color, 'text')) +
        chk('wrap', 'Two lines when long', '2') +
        (e.wrap === '2' ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${num('up', 'First line up by')}${num('pitch', 'Line pitch (0: the font’s)')}${num('grow', 'Later ones down by')}</div>` : '') +
        chk('flow', 'Moves down when a two-line text wraps') + chk('caps', 'In capitals');
    } else if (k === 'bar' && e.barkind === 'spectrum') {
      own = `<div class="faint" style="font-size:12px">The Spectrum’s 24 bars, a bar every width / 24 px.</div>` +
        sel('style', 'Style', opt([['', 'Bars and peaks'], ['steps', 'LCD segments']], e.style || '')) +
        sel('color', 'Bars', roles(e.color, 'accent')) + sel('track', 'Peaks', roles(e.track, 'text')) +
        (e.style === 'steps' ? sel('off', 'Unlit segments', roles(e.off, 'text_off')) : '') + sel('back', 'Background', roles(e.back, 'background'));
    } else if (k === 'bar' && e.barkind === 'eq') {
      own = `<div class="faint" style="font-size:12px">The ten bands, one every width / 10 px; 0 dB at its middle.</div>` +
        sel('style', 'Style', opt([['', 'Track and fill'], ['steps', 'LCD segments']], e.style || '')) +
        num('labels', 'Labels’ baseline (170: none)') + sel('font', 'Labels’ font', opt(FONTS, e.font || 'b13')) +
        sel('color', e.style === 'steps' ? 'Lit' : 'Fill', roles(e.color, e.style === 'steps' ? 'text' : 'bar_fill')) +
        sel('track', e.style === 'steps' ? 'Unlit' : 'Track', roles(e.track, e.style === 'steps' ? 'text_off' : 'bar_track'));
    } else if (k === 'bar') {
      own = sel('style', 'Style', opt([['', 'Track and fill'], ['outline', 'Outlined'], ['steps', 'A box a step']], e.style || '')) +
        (e.style === 'steps' ? '' : chk('ticks', 'A tick a step under it')) +
        sel('color', 'Fill', roles(e.color, 'bar_fill')) + (e.style === 'steps' ? '' : sel('track', e.style === 'outline' ? 'Outline' : 'Track', roles(e.track, e.style === 'outline' ? 'text' : 'bar_track')));
    } else if (k === 'icon') {
      own = sel('color', 'Colour', roles(e.color, 'the question’s'));
    } else {
      own = sel('color', 'Colour', roles(e.color, 'divider')) +
        (k === 'box' ? sel('field', 'Only while it has words', opt([['', '(always)'], ...words], e.field || '')) +
          (e.field ? num('at', 'Its line (at=)') : '') + chk('stretch', 'Taller when a two-line text wraps') : '');
    }
    props = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="text-transform:capitalize">${esc(k)}</b>
        <span style="display:flex;gap:6px">
          <button type="button" class="btn small" data-ly-act="back" title="Draw it under the others">Back</button>
          <button type="button" class="btn small" data-ly-act="front" title="Draw it over the others">Front</button>
          <button type="button" class="btn small danger" data-ly-act="del">Remove</button></span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${place}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;flex-direction:column">${own}</div>`;
  } else if (e && L.screen === 'list') {
    const k = e.kind;
    const place = k === 'scroll' ? num('x', 'X') : k === 'mark' || k === 'chev' ? num('x', 'X') + num('y', k === 'chev' && e.style === 'text' ? 'Y (baseline)' : 'Y')
      : k === 'label' || k === 'value' ? num('x', 'X') + num('y', 'Y (baseline)') + num('w', 'Width')
        : num('x', 'X') + num('y', 'Y') + num('w', 'Width') + num('h', 'Height');
    let own = '';
    if (k === 'select') own = sel('color', 'Colour', roles(e.color, 'sel_bg'));
    else if (k === 'box' || k === 'frame') own = sel('color', 'Colour', roles(e.color, 'divider'));
    else if (k === 'mark') {
      own = `<div class="faint" style="font-size:12px">The row’s icon, the playing speaker, a radio mark, or a track’s number (in its own box):</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${num('numx', 'Number X')}${num('numw', 'Number width')}${num('numy', 'Number Y (baseline)')}</div>` +
        sel('numfont', 'Number font', opt(FONTS, e.numfont || 'b13')) + chk('icons', 'No section icons (only the marks)', '0') +
        sel('color', 'Colour', roles(e.color, 'text_dim')) + sel('on', 'Colour when on or playing', roles(e.on, 'accent'));
    } else if (k === 'label') {
      own = sel('font', 'Font', opt(FONTS, e.font || 'b13')) + sel('bold', 'Font of a bold row', opt(fontsOr('(the same)'), e.bold || '')) +
        num('after', 'Indent after a mark') + sel('color', 'Colour', roles(e.color, 'text'));
    } else if (k === 'value') {
      own = sel('font', 'Font', opt(FONTS, e.font || 'b13')) + `<div style="display:flex;gap:8px;flex-wrap:wrap">${num('gap', 'Room before it')}${num('max', 'Widest (0: any)')}</div>` +
        sel('color', 'Colour', roles(e.color, 'value'));
    } else if (k === 'chev') {
      own = sel('style', 'Style', opt([['', 'Arrow icon'], ['text', 'A “>” in a font']], e.style || '')) +
        (e.style === 'text' ? sel('font', 'Font', opt(FONTS, e.font || 'b13')) : '') +
        num('take', 'Room it takes from the right') + sel('color', 'Colour', roles(e.color, 'text_dim'));
    } else if (k === 'scroll') {
      own = sel('style', 'Style', opt([['', 'A line'], ['outline', 'Outlined']], e.style || '')) +
        sel('color', 'Thumb', roles(e.color, e.style === 'outline' ? 'text' : 'scroll')) +
        sel('track', e.style === 'outline' ? 'Outline' : 'Track', roles(e.track, e.style === 'outline' ? 'text' : 'divider'));
    }
    props = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="text-transform:capitalize">${esc(ROW_KIND_NAMES[k] || k)}</b>
        <span style="display:flex;gap:6px">
          <button type="button" class="btn small" data-ly-act="back" title="Draw it under the others">Back</button>
          <button type="button" class="btn small" data-ly-act="front" title="Draw it over the others">Front</button>
          <button type="button" class="btn small danger" data-ly-act="del">Remove</button></span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${place}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;flex-direction:column">${own}</div>`;
  } else if (e) {
    const place = e.kind === 'badge' ? num('x', 'X (−1: after the badge before)') + num('y', 'Y')
      : num('x', 'X') + num('y', e.kind === 'text' ? 'Y (baseline)' : 'Y') + num('w', e.kind === 'cover' ? 'Size' : 'Width') +
        (e.kind === 'text' || e.kind === 'cover' ? '' : num('h', 'Height'));
    let own = '';
    if (e.kind === 'text') {
      const words = e.text !== undefined && e.text !== '';
      own = sel('field', 'Shows', opt(FIELDS, words ? '' : e.field)) +
        (words || e.field === '' ? `<label style="display:flex;flex-direction:column;gap:2px;font-size:12px">Words
          <input class="input" data-ly-words value="${esc(e.text ?? '')}" maxlength="40"></label>` : '') +
        sel('font', 'Font', opt(FONTS, e.font || 'b13')) +
        sel('align', 'Align', opt([['l', 'Left'], ['c', 'Centre'], ['r', 'Right']], e.align || 'l')) +
        sel('color', 'Colour', roles(e.color, 'text')) +
        chk('wrap', 'Two lines when long', '2') + chk('flow', 'Moves down when a two-line text above wraps') +
        (e.wrap === '2' ? num('up', 'First line up by') + num('grow', 'Later ones down by') : '') +
        (e.font === 'px' ? chk('alt', 'Large font when the pixel font lacks a letter', 't17') : '');
    } else if (e.kind === 'cover') {
      own = chk('tint', 'In the theme’s two colours (Retro)') + chk('pause', 'Paused mark on its corner') +
        sel('noart', 'No picture', opt([['hue', 'The album’s colour'], ['solid', 'A block of its colour']], e.noart || 'hue')) +
        sel('color', 'Its colour (no picture)', roles(e.color, 'text'));
    } else if (e.kind === 'box' || e.kind === 'frame') {
      own = sel('color', 'Colour', roles(e.color, 'text'));
    } else if (e.kind === 'bar') {
      own = sel('barkind', 'Shows', opt([['progress', 'Progress'], ['volume', 'Volume']], e.barkind || 'progress')) +
        sel('style', 'Style', opt([['line', 'Track and fill'], ['outline', 'Outlined']], e.style || 'line')) +
        sel('color', 'Fill', roles(e.color, 'bar_fill')) + sel('track', e.style === 'outline' ? 'Outline' : 'Track', roles(e.track, e.style === 'outline' ? 'text' : 'bar_track'));
    } else if (e.kind === 'badge') {
      own = sel('field', 'Shows', opt([['codec', 'Format (FLAC)'], ['format', 'Bits/rate (24/96)']], e.field || 'codec')) +
        sel('style', 'Style', opt([['fill', 'Filled'], ['outline', 'Outlined']], e.style || 'fill')) +
        chk('hires', 'Hi-res colour for hi-res tracks') + sel('color', 'Colour', roles(e.color, 'badge_bg'));
    }
    props = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="text-transform:capitalize">${esc(e.kind)}</b>
        <span style="display:flex;gap:6px">
          <button type="button" class="btn small" data-ly-act="back" title="Draw it under the others">Back</button>
          <button type="button" class="btn small" data-ly-act="front" title="Draw it over the others">Front</button>
          <button type="button" class="btn small danger" data-ly-act="del">Remove</button></span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">${place}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;flex-direction:column">${own}</div>`;
  }
  return `
    <div class="head"><div><h1>Themes</h1>
      <div class="sub">Layouts move, resize and add to what GILB’s Now Playing, lists and header show; the theme still gives the colours.
        Saved as <span class="mono">${LAYOUT_DIR}/&lt;name&gt;.txt</span> on the player. More screens come later.</div>${themeLookChips()}</div></div>
    <div class="card" id="ly-ed" style="display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start">
      <div style="display:flex;flex-direction:column;gap:8px;flex:1 1 420px;min-width:0">
        <div class="chips" role="group" aria-label="Screen">
          ${[['np', 'Now Playing'], ['list', 'Lists'], ['header', 'Header'], ...LAY_SCREENS.map(([id, n]) => [id, n])].map(([v, n]) => `<button type="button" class="chip" data-ly-screen="${v}" aria-pressed="${L.screen === v}">${n}</button>`).join('')}</div>
        <canvas id="ly-cv" tabindex="0" width="${320 * 3}" height="${170 * 3}"
          style="width:${320 * 2}px;max-width:100%;border-radius:8px;background:#000;touch-action:none;cursor:${L.screen === 'header' ? 'default' : 'crosshair'};outline:none" aria-label="${L.screen === 'np' ? 'Now Playing' : 'A list'} in this layout"></canvas>
        ${L.screen === 'np' ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <span class="faint" style="font-size:13px">Add:</span>
          ${LAYOUT_KINDS.map((k) => `<button type="button" class="btn small" data-ly-add="${k}" style="text-transform:capitalize">${k === 'bar' ? 'Progress bar' : k}</button>`).join('')}
          <span class="faint" style="font-size:12px;margin-left:auto">${L.els.length} of ${LAYOUT_MAX}</span>
        </div>
        <div class="faint" style="font-size:12px">From y ${BAND_Y} down is the band: a VOL press or a held skip shows the volume or seek bar there
          for a moment, over what starts there (a panel reaching into it stays, under the bar).</div>` : L.screen === 'list' ? `
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <span class="faint" style="font-size:13px">Add:</span>
          ${ROW_KINDS.filter((k) => ['box', 'frame'].includes(k) || !L.list.els.some((x) => x.kind === k)).map((k) => `<button type="button" class="btn small" data-ly-add="${k}">${ROW_KIND_NAMES[k]}</button>`).join('')}
          <span class="faint" style="font-size:12px;margin-left:auto">${L.list.els.length} of ${LROW_MAX}</span>
        </div>
        <label style="display:flex;gap:8px;align-items:center;font-size:13px">Row height
          <input class="input" type="number" id="ly-row" min="${ROW_MIN}" max="${ROW_MAXH}" value="${L.list.row}" style="width:70px">
          <span class="faint">${Math.min(8, Math.floor(LIST_H / L.list.row))} rows on the screen</span></label>
        <div class="faint" style="font-size:12px">Every list uses these rows: Home, Library, Folders, Settings, options and pickers. The sample shows a cursor row, the playing song, a track number, radio marks, a bold row and an off row.</div>` : isOther(L.screen) ? `
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <span class="faint" style="font-size:13px">Add:</span>
          ${SCREEN_KINDS.filter((k) => k !== 'icon' || L.screen === 'question').map((k) => `<button type="button" class="btn small" data-ly-add="${k}" style="text-transform:capitalize">${k === 'bar' ? (L.screen === 'slider' ? 'Level bar' : 'Bar') : k}</button>`).join('')}
          <span class="faint" style="font-size:12px;margin-left:auto">${layCur().els.length} of ${LSCR_MAX}</span>
        </div>
        ${L.screen === 'info' ? `<label style="display:flex;gap:8px;align-items:center;font-size:13px">Line pitch
          <input class="input" type="number" id="ly-pitch" min="10" max="60" value="${L.info.row}" style="width:70px">
          <span class="faint">8 lines a page; place the first line, the rest follow</span></label>` : ''}
        <div class="faint" style="font-size:12px">${L.screen === 'question' ? 'Questions: Restore defaults, the power menu, the cable question, deleting a playlist. Their choices below are list rows. The question’s icon and its “tone” colour: the warning colour for a warning, else the accent (tone: the text colour then).'
    : L.screen === 'slider' ? 'Sliders: Brightness, Screen off after and the other number settings. The level bar shows the value from lowest to highest.'
      : ({ info: 'Info pages: About, track info, storage. “tone”: the value’s colour, the warning colour when something is off.',
        lyrics: 'Now Playing’s Lyrics view (BACK from the cover). A lyric line’s “at”: 0 the line now, −1 the one before, 1, 2 the ones after. A two-line line moves the flow=1 ones down; a box with “stretch” grows with it. In the pixel font: “-” between title and artist, “...” for a gap, “No lyrics”.',
        next: 'Now Playing’s Up Next view. A song to come’s “at”: 0 the next. Words of your own for headings; “In capitals” for SHUFFLE.',
        spectrum: 'Now Playing’s Spectrum view: its bar of kind “spectrum” draws the 24 bars; words and boxes around it are yours.',
        eq: 'Settings › Playback › EQ › Custom: its bar of kind “eq” draws the ten bands and their labels.',
        rename: 'The name entry (Rename playlist): the name so far, the letters (at=: from the chosen one), the keys’ hint.' })[L.screen] || ''}</div>` : `
        <div class="faint" style="font-size:12px">The header’s parts sit from the right edge in their order; the title takes what is left. The preview shows a list’s header; Now Playing’s is on the Now Playing screen.</div>`}
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;flex:1 1 280px;min-width:260px">
        <label style="display:flex;flex-direction:column;gap:4px"><b>Name</b>
          <input class="input" id="ly-name" maxlength="40" value="${esc(L.name)}" autocomplete="off"></label>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <label style="display:flex;flex-direction:column;gap:4px;flex:1"><b>Start from</b>
            <select class="input" id="ly-from">
              <optgroup label="Built-in">${Object.keys(BUILTIN_LAYOUTS).map((n) => `<option value="b:${n}" ${L.from === 'b:' + n ? 'selected' : ''}>${n}</option>`).join('')}</optgroup>
              ${L.onPlayer.length ? `<optgroup label="On the player">${L.onPlayer.map((p) => `<option value="p:${esc(p.name)}" ${L.from === 'p:' + p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : ''}
            </select></label>
          <label style="display:flex;flex-direction:column;gap:4px;flex:1"><b>Preview colours</b>
            <select class="input" id="ly-colors">
              <optgroup label="Modern">${BUILTINS.map((b) => `<option value="m:${b.name}" ${L.colors === 'm:' + b.name ? 'selected' : ''}>${b.name}</option>`).join('')}</optgroup>
              <optgroup label="Retro">${RETRO_BUILTINS.map((b) => `<option value="r:${b.name}" ${L.colors === 'r:' + b.name ? 'selected' : ''}>${b.name}</option>`).join('')}</optgroup>
            </select></label>
        </div>
        <div class="card" style="display:flex;flex-direction:column;gap:8px;padding:10px;margin:0">${props}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${canSave ? `<button type="button" class="btn primary" id="ly-save">Save to player</button>` : ''}
          <button type="button" class="btn ${canSave ? '' : 'primary'}" id="ly-download">Download the file</button>
          ${canSave && L.from.startsWith('p:') && L.onPlayer.some((p) => 'p:' + p.name === L.from) ? `<button type="button" class="btn danger" id="ly-delete">Delete it from the player</button>` : ''}
        </div>
        <div class="faint" id="ly-status" style="font-size:13px;min-height:1em">${esc(L.status)}</div>
      </div>
    </div>
    <div class="card" style="font-size:14px">
      <b>Using it on the player</b> (GILB)
      <ol style="margin:6px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:4px">
        <li>${canSave ? '<b>Save to player</b>, then eject the player.' : `Download the file and copy it to <span class="mono">${LAYOUT_DIR}</span> on the player, then eject.`}</li>
        <li>On the player: <b>Settings › Display › Layout</b> and pick it. Modern and Retro each keep their own; the Look’s theme gives the colours.</li>
        <li>Changed a layout you use? Save it again, then <b>Settings › Display › Refresh themes</b>.</li>
      </ol>
      <div class="faint" style="font-size:13px;margin-top:6px">The player lists up to ${LAYOUT_FILES} layout files. A close sketch: the player draws in its own fonts.</div>
    </div>`;
}

function setupLayouts() {
  const cv = document.getElementById('ly-cv');
  if (!cv) return;
  const L = layEd;
  const $ = (id) => document.getElementById(id);
  const canSave = !!state.root && state.fw.id === 'rechord';
  const draw = () => (L.screen === 'np' ? drawLayout(cv, L.els, layColors(), L.sel, undefined, L.header)
    : isOther(L.screen) ? drawScreen(cv, L.screen, L[L.screen], L.header, L.list, layColors(), L.sel)
      : drawList(cv, L.list, L.header, layColors(), L.screen === 'list' ? L.sel : -1));
  const status = (s) => { L.status = s; $('ly-status').textContent = s; };
  draw();

  if (canSave && L.scannedFor !== state.root) {     // the player's layout files, once per player
    L.scannedFor = state.root;
    (async () => {
      const found = [];
      try {
        const d = await getDir(state.root, LAYOUT_DIR);
        for await (const [file, h] of d.entries()) {
          if (h.kind === 'file' && /\.txt$/i.test(file) && !file.startsWith('.')) found.push({ name: file.slice(0, -4), file });
        }
      } catch { /* no folder yet */ }
      found.sort((a, b) => a.name.localeCompare(b.name));
      L.onPlayer = found;
      if (found.length && document.getElementById('ly-ed')) render();
    })();
  }

  // the screen: select, drag to move, the corner to resize, arrows to nudge
  const at = (ev) => {
    const r = cv.getBoundingClientRect();
    return [(ev.clientX - r.left) * 320 / r.width, (ev.clientY - r.top) * 170 / r.height];
  };
  let drag = null;
  cv.addEventListener('pointerdown', (ev) => {
    if (L.screen === 'header') return;
    const [x, y] = at(ev), C = layCur();
    const h = hitTest(C.els, x, y - C.off, C.row);
    const was = L.sel;
    L.sel = h.i;
    if (h.i >= 0) {
      const e = C.els[h.i];
      drag = { x, y, ex: e.x, ey: e.y, ew: e.w, eh: e.h, handle: h.handle };
      cv.setPointerCapture(ev.pointerId);
    }
    cv.focus();
    if (was !== L.sel) render(); else draw();
  });
  cv.addEventListener('pointermove', (ev) => {
    if (!drag || L.sel < 0) return;
    const [x, y] = at(ev), e = layCur().els[L.sel], dx = Math.round(x - drag.x), dy = Math.round(y - drag.y);
    if (!e) return;
    if (drag.handle) {
      e.w = Math.max(4, drag.ew + dx);
      if (e.kind === 'cover') e.h = e.w;
      else if (!['text', 'label', 'value'].includes(e.kind)) e.h = Math.max(1, drag.eh + dy);
    } else {
      e.x = Math.max(e.kind === 'badge' && drag.ex < 0 ? -1 : 0, Math.min(319, drag.ex + dx));
      if (e.kind !== 'scroll') e.y = Math.max(0, Math.min(169, drag.ey + dy));
    }
    draw();
  });
  cv.addEventListener('pointerup', () => { if (drag) { drag = null; render(); } });
  cv.addEventListener('keydown', (ev) => {
    const els = layCur().els, e = els[L.sel];
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    if (!e) return;
    if (d) {
      ev.preventDefault();
      const k = ev.shiftKey ? 5 : 1;
      e.x += d[0] * k;
      if (e.kind !== 'scroll') e.y += d[1] * k;
      draw();
    } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault();
      els.splice(L.sel, 1);
      L.sel = -1;
      render();
    }
  });
  cv.addEventListener('blur', () => { if (L.sel >= 0) render(); });   // (the nudged numbers into the panel)

  for (const b of document.querySelectorAll('[data-ly-add]')) {
    b.addEventListener('click', () => {
      const els = layCur().els, max = L.screen === 'list' ? LROW_MAX : isOther(L.screen) ? LSCR_MAX : LAYOUT_MAX;
      if (els.length >= max) return status(`The player draws up to ${max} elements here.`);
      els.push(L.screen === 'list' ? newRowElement(b.dataset.lyAdd) : isOther(L.screen) ? newScreenElement(b.dataset.lyAdd, L.screen)
        : newElement(b.dataset.lyAdd));
      L.sel = els.length - 1;
      render();
    });
  }
  for (const b of document.querySelectorAll('[data-ly-act]')) {
    b.addEventListener('click', () => {
      const els = layCur().els, i = L.sel, a = b.dataset.lyAct;
      if (i < 0) return;
      if (a === 'del') { els.splice(i, 1); L.sel = -1; }
      else if (a === 'front' && i < els.length - 1) { els.push(els.splice(i, 1)[0]); L.sel = els.length - 1; }
      else if (a === 'back' && i > 0) { els.unshift(els.splice(i, 1)[0]); L.sel = 0; }
      render();
    });
  }
  for (const b of document.querySelectorAll('[data-ly-screen]')) {
    b.addEventListener('click', () => { L.screen = b.dataset.lyScreen; L.sel = -1; render(); });
  }
  $('ly-pitch')?.addEventListener('change', (ev) => {
    const v = parseInt(ev.target.value, 10);
    if (!Number.isNaN(v)) L.info.row = Math.max(10, Math.min(60, v));
    render();
  });
  $('ly-row')?.addEventListener('change', (ev) => {
    const v = parseInt(ev.target.value, 10);
    if (Number.isNaN(v)) return render();
    const was = L.list.row;
    L.list.row = Math.max(ROW_MIN, Math.min(ROW_MAXH, v));
    for (const x of L.list.els) if (x.kind === 'select' && x.y === 0 && x.h === was) x.h = L.list.row;   // (the cursor: the row's height)
    render();
  });
  // the header's parts
  const H = L.header;
  for (const c of document.querySelectorAll('[data-lh-show]')) {
    c.addEventListener('change', () => {
      const p = c.dataset.lhShow, i = H.findIndex((x) => x.part === p);
      if (c.checked && i < 0) {
        const ti = H.findIndex((x) => x.kind === 'title');
        const part = { kind: 'part', part: p, gap: '8' };
        if (['percent', 'clock'].includes(p)) Object.assign(part, { font: 's8', y: '13' });
        else if (['volume', 'play'].includes(p)) Object.assign(part, { font: 'b13', y: '14' });
        H.splice(ti < 0 ? H.length : ti, 0, part);
      } else if (!c.checked && i >= 0) H.splice(i, 1);
      render();
    });
  }
  for (const b of document.querySelectorAll('[data-lh-move]')) {
    b.addEventListener('click', () => {
      const [i, d] = b.dataset.lhMove.split(':').map(Number);
      let j = i + d;
      while (j >= 0 && j < H.length && H[j].kind !== 'part') j += d;
      if (j < 0 || j >= H.length) return;
      [H[i], H[j]] = [H[j], H[i]];
      render();
    });
  }
  for (const inp of document.querySelectorAll('[data-lh]')) {
    inp.addEventListener('change', () => {
      const [i, k] = inp.dataset.lh.split(':');
      const el = H[+i];
      if (!el) return;
      if (inp.value === '') delete el[k];
      else el[k] = inp.value;
      render();
    });
  }
  document.querySelector('[data-lh-np]')?.addEventListener('change', (ev) => {
    const el = H[+ev.target.dataset.lhNp];
    if (ev.target.checked) el.np = 'volume'; else delete el.np;
    render();
  });
  const e = layCur().els[L.sel];
  for (const inp of document.querySelectorAll('[data-ly-num]')) {
    inp.addEventListener('input', () => {
      const v = parseInt(inp.value, 10);
      if (!Number.isNaN(v)) { e[inp.dataset.lyNum] = v; if (e.kind === 'cover' && inp.dataset.lyNum === 'w') e.h = v; draw(); }
    });
  }
  for (const s of document.querySelectorAll('[data-ly-opt]')) {
    s.addEventListener('change', () => {
      const k = s.dataset.lyOpt;
      if (k === 'field' && e.kind === 'text') {
        if (s.value === '') { e.text = e.text || 'My words'; delete e.field; }
        else { e.field = s.value; delete e.text; }
      } else if (s.value === '') delete e[k];
      else e[k] = s.value;
      render();
    });
  }
  for (const c of document.querySelectorAll('[data-ly-chk]')) {
    c.addEventListener('change', () => {
      const k = c.dataset.lyChk;
      if (c.checked) e[k] = c.dataset.on;
      else delete e[k];
      if (k === 'wrap' && c.checked && e.up === undefined) { e.up = 6; e.grow = 12; }
      render();
    });
  }
  document.querySelector('[data-ly-words]')?.addEventListener('input', (ev) => { e.text = ev.target.value; draw(); });

  $('ly-name').addEventListener('input', (ev) => { L.name = ev.target.value; });
  $('ly-colors').addEventListener('change', (ev) => { L.colors = ev.target.value; draw(); });
  $('ly-from').addEventListener('change', async (ev) => {
    const v = ev.target.value, name = v.slice(2);
    if (v.startsWith('b:')) {
      Object.assign(L, layoutParts(BUILTIN_LAYOUTS[name], name));
      if (name === 'Retro' && L.colors.startsWith('m:')) L.colors = 'r:LCD';
      if (name === 'Modern' && L.colors.startsWith('r:')) L.colors = 'm:Classic';
    } else {
      const p = L.onPlayer.find((x) => x.name === name);
      try {
        const f = await (await (await getDir(state.root, LAYOUT_DIR)).getFileHandle(p.file)).getFile();
        Object.assign(L, layoutParts(await f.text(), L.colors.startsWith('r:') ? 'Retro' : 'Modern'));
        L.name = name;
      } catch (err) {
        return status(`Couldn’t read ${p.file}: ${err.message}`);
      }
    }
    L.from = v;
    L.sel = -1;
    L.status = '';
    render();
  });
  const problem = () => (!cleanName(L.name) ? 'Give it a name (letters, digits, spaces, - and _).' : '');
  $('ly-download').addEventListener('click', () => {
    if (problem()) return status(problem());
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([layoutFileText(cleanName(L.name), layFile())], { type: 'text/plain' }));
    a.download = fileNameOf(L.name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status(`Downloaded ${fileNameOf(L.name)}. Copy it to ${LAYOUT_DIR} on the player.`);
  });
  $('ly-save')?.addEventListener('click', async () => {
    if (problem()) return status(problem());
    const name = cleanName(L.name);
    const existing = L.onPlayer.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!existing && L.onPlayer.length >= LAYOUT_FILES &&
        !confirm(`The player lists ${LAYOUT_FILES} layout files and already has ${L.onPlayer.length}: this one may not show. Save anyway?`)) return;
    if (existing && L.from !== 'p:' + existing.name && !confirm(`“${existing.name}” is already on the player. Replace it?`)) return;
    if (!(await needWrite())) return;
    try {
      const d = await getDir(state.root, LAYOUT_DIR, true);
      if (existing && existing.file !== fileNameOf(name)) await d.removeEntry(existing.file);
      await writeFileData(await d.getFileHandle(fileNameOf(name), { create: true }), layoutFileText(name, layFile()));
    } catch (err) {
      return status(`Couldn’t save it: ${err.message}`);
    }
    L.from = 'p:' + name;
    L.name = name;
    L.scannedFor = null;
    L.status = `Saved as ${LAYOUT_DIR}/${fileNameOf(name)}. On the player: eject, then Settings › Display › Layout.`;
    render();
  });
  $('ly-delete')?.addEventListener('click', async () => {
    const p = L.onPlayer.find((x) => 'p:' + x.name === L.from);
    if (!p || !confirm(`Delete ${LAYOUT_DIR}/${p.file} from the player? A Look using it goes back to Built-in.`)) return;
    if (!(await needWrite())) return;
    try {
      await (await getDir(state.root, LAYOUT_DIR)).removeEntry(p.file);
    } catch (err) {
      return status(`Couldn’t delete it: ${err.message}`);
    }
    L.onPlayer = L.onPlayer.filter((x) => x !== p);
    L.from = 'b:Modern';
    L.status = `Deleted ${p.file}.`;
    render();
  });
}

function renderThemes() {
  if (themeEd.look === 'layout') return renderLayouts();
  if (themeEd.look === 'retro') return renderRetroThemes();
  const t = themeEd;
  const canSave = !!state.root && state.fw.id === 'rechord';
  const swatch = (attr, key, value, label, hint = '') => `
    <label style="display:flex;align-items:center;gap:10px;padding:4px 0" title="${esc(hint)}">
      <input type="color" ${attr}="${key}" value="${String(value).toLowerCase()}" style="width:40px;height:28px;padding:0;border:0;background:none;cursor:pointer">
      <span style="flex:1">${esc(label)}</span><span class="mono faint" style="font-size:12px" data-hex="${key}">${esc(String(value).toUpperCase())}</span>
    </label>`;
  const groups = [...new Set(TOKENS.map((x) => x.group))];
  const controls = t.mode === 'simple'
    ? `<div class="faint" style="font-size:13px">Pick four colours; the other 21 follow from them. Switch to <b>All colours</b> to fine-tune any of them.</div>
       ${SIMPLE.map(([k, label]) => swatch('data-th-base', k, t.base[k], label)).join('')}`
    : groups.map((g) => `<div style="margin-top:6px"><b style="font-size:13px">${esc(g)}</b>
        ${TOKENS.filter((x) => x.group === g).map((x) => swatch('data-th-key', x.key, t.colors[x.key], x.label, x.hint)).join('')}</div>`).join('');
  return `
    <div class="head"><div><h1>Themes</h1>
      <div class="sub">Make a colour theme for GILB and see it as the player will show it (its 16-bit colour).
        Saved as <span class="mono">${THEME_DIR}/&lt;name&gt;.txt</span> on the player. These are the Modern look’s themes;
        Retro has its own.</div>${themeLookChips()}</div></div>
    <div class="card" id="th-ed" style="display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start">
      <div style="display:flex;flex-direction:column;gap:12px;flex:1 1 340px;min-width:0">
        ${SCREENS.map(([id, label]) => `
          <div style="display:flex;flex-direction:column;gap:4px">
            <span class="faint" style="font-size:12px">${esc(label)}</span>
            <canvas data-th-screen="${id}" width="${PREVIEW_W * 2}" height="${PREVIEW_H * 2}"
              style="width:${PREVIEW_W * 1.5}px;max-width:100%;border-radius:8px;background:#000" aria-label="${esc(label)} in this theme"></canvas>
          </div>`).join('')}
        <span class="faint" style="font-size:12px">A close sketch of GILB's screens: the player's own font and icons differ a little.</span>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;flex:1 1 300px;min-width:260px">
        <label style="display:flex;flex-direction:column;gap:4px"><b>Name</b>
          <input class="input" id="th-name" maxlength="40" value="${esc(t.name)}" autocomplete="off"></label>
        <div class="faint" id="th-name-warn" style="font-size:13px;color:var(--warn, #c80)">${esc(nameProblem(t.name))}</div>
        <label style="display:flex;flex-direction:column;gap:4px"><b>Start from</b>
          <select class="input" id="th-from">
            <optgroup label="Built-in">${BUILTINS.map((b) => `<option value="b:${b.name}" ${t.from === b.name ? 'selected' : ''}>${b.name}</option>`).join('')}</optgroup>
            ${t.onPlayer.length ? `<optgroup label="On the player">${t.onPlayer.map((p) => `<option value="p:${esc(p.name)}" ${t.from === p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : ''}
          </select></label>
        ${pictureBlock('th', 'modern')}
        <div class="chips">
          <button type="button" class="chip" data-th-mode="simple" aria-pressed="${t.mode === 'simple'}">Simple</button>
          <button type="button" class="chip" data-th-mode="all" aria-pressed="${t.mode === 'all'}">All colours</button>
        </div>
        <div style="max-height:520px;overflow:auto;padding-right:4px">${controls}</div>
        <div id="th-warn" style="font-size:13px"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${canSave ? `<button type="button" class="btn primary" id="th-save">Save to player</button>` : ''}
          <button type="button" class="btn ${canSave ? '' : 'primary'}" id="th-download">Download the file</button>
          ${canSave && t.onPlayer.some((p) => p.name === t.from) ? `<button type="button" class="btn danger" id="th-delete">Delete “${esc(t.from)}” from the player</button>` : ''}
        </div>
        <div class="faint" id="th-status" style="font-size:13px;min-height:1em">${esc(t.status)}</div>
      </div>
    </div>
    <div class="card" style="font-size:14px">
      <b>Using it on the player</b> (GILB)
      <ol style="margin:6px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:4px">
        <li>${canSave ? '<b>Save to player</b>, then eject the player.' : `Download the file and copy it to <span class="mono">${THEME_DIR}</span> on the player (create the folder if needed), then eject.`}</li>
        <li>On the player: <b>Settings › Display › Refresh themes</b>.</li>
        <li>Then <b>Settings › Display › Theme</b>: your theme is listed after the built-ins. Moving the cursor previews it; PLAY picks it.</li>
      </ol>
      <div class="faint" style="font-size:13px;margin-top:6px">Edited a theme you already use? Save it again and press Refresh themes: the new colours show at once.
        The player lists up to ${PLAYER_FILE_THEMES} theme files.</div>
    </div>`;
}

// ----- Look: Retro's themes: three colours (glass, ink, highlight), GILB/THEMES/RETRO/ -----
const PLAYER_RETRO_ON = 'Settings › Display › Theme (with Look on Retro)';

function renderRetroThemes() {
  const r = themeEd.retro;
  const canSave = !!state.root && state.fw.id === 'rechord';
  const swatch = (k) => `
    <label style="display:flex;align-items:center;gap:10px;padding:4px 0" title="${esc(k.hint)}">
      <input type="color" data-rt-key="${k.key}" value="${String(r.c[k.key]).toLowerCase()}" style="width:40px;height:28px;padding:0;border:0;background:none;cursor:pointer">
      <span style="flex:1">${esc(k.label)} <span class="faint" style="font-size:12px">${esc(k.hint)}</span></span>
      <span class="mono faint" style="font-size:12px" data-rt-hex="${k.key}">${esc(String(r.c[k.key]).toUpperCase())}</span>
    </label>`;
  return `
    <div class="head"><div><h1>Themes</h1>
      <div class="sub">Colours for GILB’s Retro look, kept apart from the Modern themes: three colours, the player works out
        the rest (faint segments, Now Playing’s darker panel, dim text). Saved as
        <span class="mono">${RETRO_DIR}/&lt;name&gt;.txt</span> on the player.</div>${themeLookChips()}</div></div>
    <div class="card" id="rt-ed" style="display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start">
      <div style="display:flex;flex-direction:column;gap:12px;flex:1 1 340px;min-width:0">
        ${RETRO_SCREENS.map(([id, label]) => `
          <div style="display:flex;flex-direction:column;gap:4px">
            <span class="faint" style="font-size:12px">${esc(label)}</span>
            <canvas data-rt-screen="${id}" width="${PREVIEW_W * 2}" height="${PREVIEW_H * 2}"
              style="width:${PREVIEW_W * 1.5}px;max-width:100%;border-radius:8px;background:#000" aria-label="${esc(label)} in this theme"></canvas>
          </div>`).join('')}
        <span class="faint" style="font-size:12px">A close sketch: the player draws Retro in its own pixel font.</span>
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;flex:1 1 300px;min-width:260px">
        <label style="display:flex;flex-direction:column;gap:4px"><b>Name</b>
          <input class="input" id="rt-name" maxlength="40" value="${esc(r.name)}" autocomplete="off"></label>
        <div class="faint" id="rt-name-warn" style="font-size:13px;color:var(--warn, #c80)">${esc(retroNameProblem(r.name))}</div>
        <label style="display:flex;flex-direction:column;gap:4px"><b>Start from</b>
          <select class="input" id="rt-from">
            <optgroup label="Built-in">${RETRO_BUILTINS.map((b) => `<option value="b:${b.name}" ${r.from === b.name ? 'selected' : ''}>${b.name}</option>`).join('')}</optgroup>
            ${r.onPlayer.length ? `<optgroup label="On the player">${r.onPlayer.map((p) => `<option value="p:${esc(p.name)}" ${r.from === p.name ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</optgroup>` : ''}
          </select></label>
        ${pictureBlock('rt', 'retro')}
        <div>${RETRO_KEYS.map(swatch).join('')}</div>
        <div id="rt-warn" style="font-size:13px"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${canSave ? `<button type="button" class="btn primary" id="rt-save">Save to player</button>` : ''}
          <button type="button" class="btn ${canSave ? '' : 'primary'}" id="rt-download">Download the file</button>
          ${canSave && r.onPlayer.some((p) => p.name === r.from) ? `<button type="button" class="btn danger" id="rt-delete">Delete “${esc(r.from)}” from the player</button>` : ''}
        </div>
        <div class="faint" id="rt-status" style="font-size:13px;min-height:1em">${esc(r.status)}</div>
      </div>
    </div>
    <div class="card" style="font-size:14px">
      <b>Using it on the player</b> (GILB)
      <ol style="margin:6px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:4px">
        <li>${canSave ? '<b>Save to player</b>, then eject the player.' : `Download the file and copy it to <span class="mono">${RETRO_DIR}</span> on the player (create the folders if needed), then eject.`}</li>
        <li>On the player, with <b>Settings › Display › Look</b> on Retro: <b>Refresh themes</b>.</li>
        <li>Then <b>${PLAYER_RETRO_ON}</b>: your theme is listed after LCD, Amber, Green LCD and Mono. Moving the cursor previews it; PLAY picks it.
          The Modern look keeps its own theme.</li>
      </ol>
      <div class="faint" style="font-size:13px;margin-top:6px">The player lists up to ${RETRO_FILES_MAX} Retro theme files.</div>
    </div>`;
}

function setupRetroThemes() {
  const ed = document.getElementById('rt-ed');
  if (!ed) return;
  const r = themeEd.retro;
  const $ = (id) => document.getElementById(id);
  const canSave = !!state.root && state.fw.id === 'rechord';
  const draw = () => {
    const colors = retroDerive(r.c);
    for (const cv of ed.querySelectorAll('[data-rt-screen]')) drawPreview(cv, cv.dataset.rtScreen, colors);
    const bad = retroReadability(r.c);
    $('rt-warn').innerHTML = bad.length
      ? `<b style="color:var(--warn, #c80)">May be hard to read:</b> ${bad.map((p) => `${esc(p.label)} (contrast ${p.ratio.toFixed(1)}, aim for ${p.want}+)`).join('; ')}.`
      : '<span style="color:var(--ok)">Everything reads clearly.</span>';
  };
  const status = (s) => { r.status = s; $('rt-status').textContent = s; };
  draw();
  setupPicture('rt', (s) => {
    r.c = { ...s.retro };
    r.from = '';
    r.status = '';
    render();
  });

  if (canSave && r.scannedFor !== state.root) {     // the player's Retro theme files, once per player
    r.scannedFor = state.root;
    (async () => {
      const found = [];
      try {
        const d = await getDir(state.root, RETRO_DIR);
        for await (const [file, h] of d.entries()) {
          if (h.kind === 'file' && /\.txt$/i.test(file) && !file.startsWith('.')) found.push({ name: file.slice(0, -4), file });
        }
      } catch { /* no folder yet */ }
      found.sort((a, b) => a.name.localeCompare(b.name));
      r.onPlayer = found;
      if (found.length && document.getElementById('rt-ed')) render();
    })();
  }

  $('rt-name').addEventListener('input', (e) => {
    r.name = e.target.value;
    $('rt-name-warn').textContent = retroNameProblem(r.name) || (cleanName(r.name) !== r.name.trim() ? `Saved as “${cleanName(r.name)}”.` : '');
  });
  for (const inp of ed.querySelectorAll('[data-rt-key]')) {
    inp.addEventListener('input', () => {
      r.c[inp.dataset.rtKey] = inp.value.toUpperCase();
      ed.querySelector(`[data-rt-hex="${inp.dataset.rtKey}"]`).textContent = inp.value.toUpperCase();
      draw();
    });
  }
  $('rt-from').addEventListener('change', async (e) => {
    const [kind, name] = [e.target.value.slice(0, 1), e.target.value.slice(2)];
    if (kind === 'b') {
      const b = RETRO_BUILTINS.find((x) => x.name === name);
      r.c = { glass: b.glass, ink: b.ink, highlight: b.highlight };
    } else {
      const p = r.onPlayer.find((x) => x.name === name);
      try {
        const f = await (await (await getDir(state.root, RETRO_DIR)).getFileHandle(p.file)).getFile();
        r.c = parseRetroFile(await f.text()).colors;
        r.name = name;
      } catch (err) {
        return status(`Couldn’t read ${p.file}: ${err.message}`);
      }
    }
    r.from = name;
    r.status = '';
    render();
  });
  $('rt-download').addEventListener('click', () => {
    const problem = retroNameProblem(r.name);
    if (problem) return status(problem);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([retroFileText(r.name, r.c)], { type: 'text/plain' }));
    a.download = fileNameOf(r.name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status(`Downloaded ${fileNameOf(r.name)}. Copy it to ${RETRO_DIR} on the player.`);
  });
  $('rt-save')?.addEventListener('click', async () => {
    const problem = retroNameProblem(r.name);
    if (problem) return status(problem);
    const name = cleanName(r.name);
    const existing = r.onPlayer.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!existing && r.onPlayer.length >= RETRO_FILES_MAX &&
        !confirm(`The player lists ${RETRO_FILES_MAX} Retro theme files and already has ${r.onPlayer.length}: this one may not show. Save anyway?`)) return;
    if (existing && r.from !== existing.name && !confirm(`“${existing.name}” is already on the player. Replace it?`)) return;
    if (!(await needWrite())) return;
    try {
      const d = await getDir(state.root, RETRO_DIR, true);
      if (existing && existing.file !== fileNameOf(name)) await d.removeEntry(existing.file);   // (its case or extension)
      await writeFileData(await d.getFileHandle(fileNameOf(name), { create: true }), retroFileText(name, r.c));
    } catch (err) {
      return status(`Couldn’t save it: ${err.message}`);
    }
    r.from = name;
    r.name = name;
    r.scannedFor = null;               // (list the folder again)
    r.status = `Saved as ${RETRO_DIR}/${fileNameOf(name)}. On the player: eject, then (Look on Retro) Settings › Display › Refresh themes.`;
    render();
  });
  $('rt-delete')?.addEventListener('click', async () => {
    const p = r.onPlayer.find((x) => x.name === r.from);
    if (!p || !confirm(`Delete ${RETRO_DIR}/${p.file} from the player? If it's the Retro theme in use, the player goes back to LCD at the next Refresh themes.`)) return;
    if (!(await needWrite())) return;
    try {
      await (await getDir(state.root, RETRO_DIR)).removeEntry(p.file);
    } catch (err) {
      return status(`Couldn’t delete it: ${err.message}`);
    }
    r.onPlayer = r.onPlayer.filter((x) => x !== p);
    r.from = 'LCD';
    r.status = `Deleted ${p.file}.`;
    render();
  });
}

function setupThemes() {
  for (const b of document.querySelectorAll('[data-th-look]')) {
    b.addEventListener('click', () => {
      themeEd.look = b.dataset.thLook;
      render();
    });
  }
  if (themeEd.look === 'layout') return setupLayouts();
  if (themeEd.look === 'retro') return setupRetroThemes();
  const ed = document.getElementById('th-ed');
  if (!ed) return;
  const t = themeEd;
  const $ = (id) => document.getElementById(id);
  const canSave = !!state.root && state.fw.id === 'rechord';
  const draw = () => {
    for (const cv of ed.querySelectorAll('[data-th-screen]')) drawPreview(cv, cv.dataset.thScreen, t.colors);
    const bad = readability(t.colors);
    $('th-warn').innerHTML = bad.length
      ? `<b style="color:var(--warn, #c80)">May be hard to read:</b> ${bad.map((p) => `${esc(p.label)} (contrast ${p.ratio.toFixed(1)}, aim for ${p.want}+)`).join('; ')}.`
      : '<span style="color:var(--ok)">Everything reads clearly.</span>';
  };
  const status = (s) => { t.status = s; $('th-status').textContent = s; };
  draw();
  setupPicture('th', (s) => {
    t.mode = 'simple';
    t.base = { ...s.modern };
    t.colors = derive(t.base);
    t.from = '';
    t.status = '';
    render();
  });

  if (canSave && t.scannedFor !== state.root) {     // the player's theme files, once per player
    t.scannedFor = state.root;
    (async () => {
      const found = [];
      try {
        const d = await getDir(state.root, THEME_DIR);
        for await (const [file, h] of d.entries()) {
          if (h.kind === 'file' && /\.txt$/i.test(file) && !file.startsWith('.')) found.push({ name: file.slice(0, -4), file });
        }
      } catch { /* no folder yet */ }
      found.sort((a, b) => a.name.localeCompare(b.name));
      t.onPlayer = found;
      if (found.length && document.getElementById('th-ed')) render();
    })();
  }

  $('th-name').addEventListener('input', (e) => {
    t.name = e.target.value;
    $('th-name-warn').textContent = nameProblem(t.name) || (cleanName(t.name) !== t.name.trim() ? `Saved as “${cleanName(t.name)}”.` : '');
  });
  for (const inp of ed.querySelectorAll('[data-th-base]')) {
    inp.addEventListener('input', () => {
      t.base[inp.dataset.thBase] = inp.value.toUpperCase();
      t.colors = derive(t.base);
      ed.querySelector(`[data-hex="${inp.dataset.thBase}"]`).textContent = inp.value.toUpperCase();
      draw();
    });
  }
  for (const inp of ed.querySelectorAll('[data-th-key]')) {
    inp.addEventListener('input', () => {
      t.colors[inp.dataset.thKey] = inp.value.toUpperCase();
      ed.querySelector(`[data-hex="${inp.dataset.thKey}"]`).textContent = inp.value.toUpperCase();
      draw();
    });
  }
  for (const b of ed.querySelectorAll('[data-th-mode]')) {
    b.addEventListener('click', () => {
      t.mode = b.dataset.thMode;
      if (t.mode === 'simple') t.base = pick4(t.colors);   // (the rest stays until a colour changes)
      render();
    });
  }
  $('th-from').addEventListener('change', async (e) => {
    const [kind, name] = [e.target.value.slice(0, 1), e.target.value.slice(2)];
    if (kind === 'b') {
      t.colors = { ...BUILTINS.find((b) => b.name === name).colors };
    } else {
      const p = t.onPlayer.find((x) => x.name === name);
      try {
        const f = await (await (await getDir(state.root, THEME_DIR)).getFileHandle(p.file)).getFile();
        t.colors = parseThemeFile(await f.text()).colors;
        t.name = name;
      } catch (err) {
        return status(`Couldn’t read ${p.file}: ${err.message}`);
      }
    }
    t.from = name;
    t.base = pick4(t.colors);
    t.status = '';
    render();
  });
  $('th-download').addEventListener('click', () => {
    const problem = nameProblem(t.name);
    if (problem) return status(problem);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([themeFileText(t.name, t.colors)], { type: 'text/plain' }));
    a.download = fileNameOf(t.name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status(`Downloaded ${fileNameOf(t.name)}. Copy it to ${THEME_DIR} on the player.`);
  });
  $('th-save')?.addEventListener('click', async () => {
    const problem = nameProblem(t.name);
    if (problem) return status(problem);
    const name = cleanName(t.name);
    const existing = t.onPlayer.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (!existing && t.onPlayer.length >= PLAYER_FILE_THEMES &&
        !confirm(`The player lists ${PLAYER_FILE_THEMES} theme files and already has ${t.onPlayer.length}: this one may not show. Save anyway?`)) return;
    if (existing && t.from !== existing.name && !confirm(`“${existing.name}” is already on the player. Replace it?`)) return;
    if (!(await needWrite())) return;
    try {
      const d = await getDir(state.root, THEME_DIR, true);
      if (existing && existing.file !== fileNameOf(name)) await d.removeEntry(existing.file);   // (its case or extension)
      await writeFileData(await d.getFileHandle(fileNameOf(name), { create: true }), themeFileText(name, t.colors));
    } catch (err) {
      return status(`Couldn’t save it: ${err.message}`);
    }
    t.from = name;
    t.name = name;
    t.scannedFor = null;               // (list the folder again)
    t.status = `Saved as ${THEME_DIR}/${fileNameOf(name)}. On the player: eject, then Settings › Display › Refresh themes.`;
    render();
  });
  $('th-delete')?.addEventListener('click', async () => {
    const p = t.onPlayer.find((x) => x.name === t.from);
    if (!p || !confirm(`Delete ${THEME_DIR}/${p.file} from the player? If it's the theme in use, the player goes back to Classic at the next Refresh themes.`)) return;
    if (!(await needWrite())) return;
    try {
      await (await getDir(state.root, THEME_DIR)).removeEntry(p.file);
    } catch (err) {
      return status(`Couldn’t delete it: ${err.message}`);
    }
    t.onPlayer = t.onPlayer.filter((x) => x !== p);
    t.from = 'Pink';
    t.status = `Deleted ${p.file}.`;
    render();
  });
}

// ---------- after render: events that need elements ----------
/** Phones: the player preview's 320 x 170 screen scaled down to the width there is. */
function fitPreviewScreen() {
  const bz = document.querySelector('.pdevice .rc-bezel');
  const sc = bz?.querySelector('.rc-screen');
  if (!sc || window.innerWidth > 760) {
    if (bz) { bz.style.width = bz.style.height = ''; sc.style.transform = ''; }
    return;
  }
  const room = bz.parentElement.clientWidth - parseFloat(getComputedStyle(bz.parentElement).paddingLeft) * 2;
  const pad = 12 * 2 + 2;                            // the bezel's padding and border
  const s = Math.min(1, (room - pad) / 320);
  bz.style.width = `${Math.floor(320 * s + pad)}px`;
  bz.style.height = `${Math.ceil(170 * s + pad)}px`;
  sc.style.transform = s < 1 ? `scale(${s})` : '';
}
window.addEventListener('resize', () => fitPreviewScreen());

function afterRender() {
  // Phones: the sections are one scrolling row; keep the current one in view (sideways only).
  const nav = document.querySelector('.nav');
  const cur = nav?.querySelector('[aria-current="page"]');
  if (cur && nav.scrollWidth > nav.clientWidth) {
    const left = cur.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + cur.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = left - 16;
  }
  setupThemes();
  setupSplash();
  setupPlaylistEditor();
  const q = document.getElementById('q');
  if (q) {
    q.addEventListener('input', () => {
      state.query = q.value;
      const pos = q.selectionStart;
      render();
      const nq = document.getElementById('q');
      nq.focus();
      nq.setSelectionRange(pos, pos);
    });
  }
  const p = document.getElementById('pattern');
  if (p) {
    p.addEventListener('change', () => {
      state.pattern = p.value.trim() || PRESETS[0].pattern;
      localStorage.setItem('echo.pattern', state.pattern);
      updateNaming();
      render();
    });
  }
  document.getElementById('opt-unsupported')?.addEventListener('change', (e) => { state.moveUnsupported = e.target.checked; render(); });
  document.getElementById('opt-clean')?.addEventListener('change', (e) => { state.cleanEmpty = e.target.checked; });
  document.getElementById('opt-covers')?.addEventListener('change', (e) => { state.keepCovers = e.target.checked; render(); });
  document.getElementById('firmware')?.addEventListener('change', async (e) => {
    setFirmware(e.target.value);
    state.cfg = await readCfg(state.root);
    recompute();
    render();
    toast(`Set up for ${state.fw.name}.`);
  });
  const device = document.getElementById('device');
  if (device) {
    mountPlayer(device, { getTracks: () => state.tracks, rootName: state.root?.name || 'Internal' });
    fitPreviewScreen();
  }

  // Lazy cover art
  const els = [...document.querySelectorAll('[data-cover]')];
  if (!els.length) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const key = en.target.dataset.cover;
      if (covers.has(key)) continue;
      covers.set(key, null);
      const album = state.albums.find((a) => a.key === key);
      if (!album) continue;
      (async () => {
        for (const t of album.tracks.slice(0, 3)) {
          const u = await loadCover(t);
          if (u) return u;
        }
        // no embedded art: a cover.jpg / folder.jpg... beside the tracks
        return folderImageUrl(state.root, [...new Set(album.tracks.map((t) => t.dir))]);
      })().then((url) => {
        if (!url) return;
        covers.set(key, url);
        document.querySelectorAll(`[data-cover="${CSS.escape(key)}"]`).forEach((el) => {
          el.querySelector('.initials')?.remove();
          if (!el.querySelector('img')) el.insertAdjacentHTML('afterbegin', `<img src="${url}" alt="">`);
        });
      });
    }
  }, { rootMargin: '200px' });
  els.forEach((el) => io.observe(el));
}

// ---------- actions ----------
app.addEventListener('click', async (e) => {
  const el = e.target.closest('button');
  if (!el) return;
  const d = el.dataset;
  if (d.action === 'pick') return pickFolder();
  if (d.action === 'rescan') return scan(state.root);
  if (d.view) { state.view = d.view; state.album = null; return render(); }
  if (d.filter) { state.filter = d.filter; return render(); }
  if (d.issueFilter) { state.issueFilter = state.issueFilter === d.issueFilter ? 'all' : d.issueFilter; return render(); }
  if (d.album) { state.album = d.album; render(); return window.scrollTo(0, 0); }
  if (d.action === 'back') { state.album = null; return render(); }
  if (d.preset) { state.pattern = d.preset; localStorage.setItem('echo.pattern', state.pattern); updateNaming(); return render(); }
  if (d.edit) return openTagEditor([state.tracks.find((t) => t.id === Number(d.edit))]);
  if (d.editAlbum) {
    const a = state.albums.find((x) => x.key === d.editAlbum);
    return openTagEditor(a.tracks.filter(taggable), true);
  }
  if (d.setCover) {
    const a = state.albums.find((x) => x.key === d.setCover);
    return a && openCoverDialog(a);
  }
  if (d.action === 'find-covers') return openBatchCoverDialog();
  if (d.action === 'find-lyrics') return openLyricsDialog(state.tracks, 'all songs');
  if (d.action === 'batch-tags') return openBatchTagCheck();
  if (d.action === 'replaygain') return openReplayGainDialog(state.albums, 'all albums');
  if (d.action === 'set-clock') return setPlayerClock();
  if (d.action === 'open-themes') { state.view = 'themes'; return render(); }
  if (d.action === 'leave-themes') { state.view = 'albums'; return render(); }
  if (d.rgAlbum) {
    const a = state.albums.find((x) => x.key === d.rgAlbum);
    return a && openReplayGainDialog([a], a.title);
  }
  if (d.action === 'find-missing') return openMissingDialog(state.albums, 'all albums');
  if (d.action === 'add-downloads') return openAddDownloads();
  if (d.missingAlbum) {
    const a = state.albums.find((x) => x.key === d.missingAlbum);
    return a && openMissingDialog([a], a.title);
  }
  if (d.lyricsAlbum) {
    const a = state.albums.find((x) => x.key === d.lyricsAlbum);
    return a && openLyricsDialog(a.tracks, a.title);
  }
  if (d.tagCheck) {
    const a = state.albums.find((x) => x.key === d.tagCheck);
    return a && openTagCheck(a);
  }
  if (d.nameFix) return fixNaming(state.naming[Number(d.nameFix)]);
  if (d.fix) return fixIssue(state.issues[Number(d.fix)]);
  if (d.action === 'export-plan') return exportPlan();
  if (d.action === 'apply') return applyOrganize(el);
  if (d.action === 'save-cfg') return saveCfg();
  if (d.action === 'covers-missing') return runCovers(false);
  if (d.action === 'covers-all') {
    if (!confirm(`Remake the cover for every album folder (${albumDirs().length})?`)) return;
    return runCovers(true);
  }
  if (playlistClick(d)) return;
});

app.addEventListener('change', async (e) => {
  if (e.target.id !== 'pl-file') return;
  const file = e.target.files?.[0];
  if (!file) return;
  addPlaylist(file.name.replace(/\.(csv|txt)$/i, '').replace(/_/g, ' '), await file.text());
});

function exportPlan() {
  const rows = [['from', 'to'], ...currentPlan().map((m) => [m.from, m.to])];
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'echo-library-changes.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function applyOrganize(btn) {
  const plan = currentPlan();
  if (!plan.length) return;
  if (!confirm(`Move or rename ${plan.length} files in “${state.root.name}”? Download the change list first if you want a record.`)) return;
  if (!(await needWrite())) return;
  state.busy = true;
  btn.disabled = true;
  const bar = document.getElementById('apply-progress');
  bar.hidden = false;
  const before = state.tracks;
  const { done, failed } = await applyPlan(state.root, plan, (n, total) => { bar.firstElementChild.style.width = `${(n / total) * 100}%`; });
  const moves = new Map(done.map((m) => [m.from, m.to]));
  // Covers go with their albums before empty folders are removed (a folder with only its old cover
  // left in it isn't empty); new ones are made once the tracks have been read again.
  const withCovers = state.fw.id === 'rechord' && state.keepCovers;
  let cplan = null;
  let cres = { followed: 0, removed: 0, failed: [] };
  if (withCovers && done.length) {
    cplan = coverPlan(done, before, state.coverDirs);
    try { cres = await applyCoverPlan(state.root, cplan, state.coverDirs); } catch (e) { cres.failed.push({ dir: '', error: e.message }); }
  }
  let removed = 0;
  if (state.cleanEmpty) {
    try { removed = await removeEmptyDirs(state.root); } catch { /* ignore */ }
  }
  state.busy = false;
  await scan(state.root);
  let made = 0;
  if (cplan?.fill.length) {
    const r = await makeCovers(state.root, state.tracks.filter(playable), cplan.fill, { existing: state.coverDirs });
    made = r.made;
  }
  // Files moved, so point every playlist at the new paths: the ones beside the music and, for
  // GILB, its GILB/ folder (lists made on the player too). Lines for files that didn't move,
  // and everything else in the file, stay as they were.
  let updated = 0;
  if (moves.size) {
    const dirs = [...new Set(['', state.fw.listsDir, state.fw.oldDir || ''])];   // (not yet started on GILB: RECHORD/)
    for (const dir of dirs) {
      for (const f of await listPlaylistFiles(state.root, dir)) {
        try {
          const r = rewriteM3u(await (await f.handle.getFile()).text(), moves, dir);
          if (r.changed) {
            await writeFileData(f.handle, r.text);
            updated++;
          }
        } catch (e) {
          console.error('playlist', dir, f.name, e);
        }
      }
    }
    // Drafts in this browser and the list open in the editor follow too.
    state.playlists.forEach((p) => { p.entries = followMoves(p.entries, moves); });
    savePlaylists();
    if (state.ed) {
      const was = state.ed.hist.now;
      const next = { ...was, entries: followMoves(was.entries, moves) };
      if (next.entries !== was.entries) {
        const clean = state.ed.saved === was;
        state.ed.hist = new History(next);
        state.ed.saved = clean ? next : null;
      }
    }
    state.plFiles = null;
  }
  render();
  const coverNote = cres.followed || made ? `, ${cres.followed + made} cover${cres.followed + made === 1 ? '' : 's'} kept or made` : '';
  toast(`Moved ${done.length} file${done.length === 1 ? '' : 's'}${coverNote}${removed ? `, removed ${removed} empty folder${removed === 1 ? '' : 's'}` : ''}${updated ? `, updated ${updated} playlist file${updated === 1 ? '' : 's'}` : ''}${failed.length ? `. ${failed.length} failed: ${failed[0].error}` : '.'}`, 6000);
}

async function fixIssue(issue) {
  if (!issue) return;
  const t = issue.track;
  if (!(await needWrite())) return;
  try {
    if (issue.kind === 'unplayable') {
      await moveFile(state.root, t, `_Unsupported/${t.name}`);
      toast(`Moved ${t.name} to _Unsupported`);
    } else if (issue.kind === 'duplicate') {
      if (!confirm(`Delete “${t.path}”? The copy at “${issue.other.path}” stays.`)) return;
      await t.parent.removeEntry(t.name);
      toast(`Deleted ${t.name}`);
    } else if (issue.kind === 'out-of-order') {
      if (!issue.to || issue.to === t.path) return toast('Already named correctly.');
      await moveFile(state.root, t, issue.to);
      toast(`Renamed to ${issue.to.split('/').pop()}`);
    }
  } catch (e) {
    return toast(`Couldn't fix: ${e.message}`);
  }
  await scan(state.root);
}

async function fixNaming(n) {
  if (!n) return;
  if (n.type === 'split' || n.type === 'edition') {
    const tracks = n.album.tracks.filter(taggable);
    if (!tracks.length) return toast('These files’ tags can’t be written here.');
    if (!confirm(`Rename the album “${n.album.title}” to “${n.target}” in ${tracks.length} file${tracks.length === 1 ? '' : 's'}?`)) return;
    if (!(await needWrite())) return;
    let ok = 0, failed = 0;
    for (const t of tracks) {
      try {
        await writeFileData(t.handle, await writeTags(await t.handle.getFile(), { album: n.target }));
        Object.assign(t, await readTrack({ path: t.path, name: t.name, dir: t.dir, handle: t.handle, parent: t.parent }, t.id));
        ok++;
      } catch (e) {
        failed++;
        console.error(t.path, e);
      }
    }
    recompute();
    render();
    return toast(`Renamed in ${ok} file${ok === 1 ? '' : 's'}${failed ? `, ${failed} failed (see console)` : ''}. Run Organize folders to move them into one folder.`, 7000);
  }
  if (n.type === 'leftover') {
    const list = n.files.slice(0, 8).join('\n') + (n.files.length > 8 ? `\n…and ${n.files.length - 8} more` : '');
    if (!confirm(`Delete the folder “${n.path}” and the ${n.files.length} file${n.files.length === 1 ? '' : 's'} in it? This can’t be undone.\n\n${list}`)) return;
    if (!(await needWrite())) return;
    try {
      const slash = n.path.lastIndexOf('/');
      const parent = await getDir(state.root, slash >= 0 ? n.path.slice(0, slash) : '');
      await parent.removeEntry(n.path.slice(slash + 1), { recursive: true });
      toast(`Deleted ${n.path}`);
    } catch (e) {
      return toast(`Couldn't delete it: ${e.message}`);
    }
    await scan(state.root);
  }
}

async function saveCfg() {
  const text = document.getElementById('cfg').value;
  if (!(await needWrite())) return;
  try {
    const h = await state.root.getFileHandle(state.cfgFile || state.fw.cfg);
    await writeFileData(h, text);
    state.cfg = text;
    toast(`Saved ${state.cfgFile || state.fw.cfg}`);
  } catch (e) {
    toast(`Couldn't save: ${e.message}`);
  }
}

// ---------- tag editor ----------
function openTagEditor(tracks, albumMode = false) {
  tracks = tracks.filter(Boolean);
  if (!tracks.length) return;
  const t = tracks[0];
  const same = (k) => tracks.every((x) => (x.tags[k] ?? '') === (t.tags[k] ?? '')) ? (t.tags[k] ?? '') : '';
  const field = (id, label, value, opts = '') => `<label>${label}<input class="input" name="${id}" value="${esc(value)}" ${opts}></label>`;
  dialog.classList.remove('wide');
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="tag-dialog-title">${albumMode ? `Edit album · ${tracks.length} tracks` : 'Edit tags'}</h2>
      <div class="faint mono" style="font-size:12px;word-break:break-all">${albumMode ? 'Only fields you fill in are changed.' : esc(t.path)}</div>
      ${albumMode ? '' : field('title', 'Title', t.tags.title)}
      ${albumMode ? '' : field('artist', 'Artist', t.tags.artist)}
      ${field('albumartist', 'Album artist', albumMode ? same('albumartist') : t.tags.albumartist)}
      ${field('album', 'Album', albumMode ? same('album') : t.tags.album)}
      <div class="row2">
        ${albumMode ? field('year', 'Year', same('year'), 'inputmode="numeric"') : field('track', 'Track #', t.tags.track ?? '', 'inputmode="numeric"')}
        ${field('disc', 'Disc #', albumMode ? same('disc') : t.tags.disc ?? '', 'inputmode="numeric"')}
      </div>
      ${albumMode ? field('genre', 'Genre', same('genre')) : ''}
      ${albumMode ? `<label style="flex-direction:row;align-items:center;gap:8px;font-weight:500"><input type="checkbox" name="autonum">Number tracks 1…${tracks.length} in current order</label>` : ''}
      <div class="actions">
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="save">Save to files</button>
      </div>
    </form>`;
  dialog.showModal();
  dialog.onclose = async () => {
    if (dialog.returnValue !== 'save') return;
    const fd = new FormData(dialog.querySelector('form'));
    const str = (k) => (fd.get(k) ?? '').toString().trim();
    const num = (k) => { const n = parseInt(str(k), 10); return Number.isFinite(n) && n > 0 ? n : null; };
    if (!(await needWrite())) return;
    let ok = 0, failed = 0;
    toast(`Saving ${tracks.length} file${tracks.length === 1 ? '' : 's'}…`);
    for (const [i, tr] of tracks.entries()) {
      const patch = {};
      if (albumMode) {
        if (str('albumartist')) patch.albumartist = str('albumartist');
        if (str('album')) patch.album = str('album');
        if (str('genre')) patch.genre = str('genre');
        if (num('year')) patch.date = String(num('year'));
        if (num('disc')) patch.disk = { no: num('disc') };
        if (fd.get('autonum')) patch.track = { no: i + 1, of: tracks.length };
      } else {
        patch.title = str('title') || null;
        patch.artist = str('artist') || null;
        patch.albumartist = str('albumartist') || null;
        patch.album = str('album') || null;
        patch.track = num('track') ? { no: num('track') } : null;
        patch.disk = num('disc') ? { no: num('disc') } : null;
      }
      if (!Object.keys(patch).length) continue;
      try {
        const file = await tr.handle.getFile();
        const bytes = await writeTags(file, patch);
        await writeFileData(tr.handle, bytes);
        Object.assign(tr, await readTrack({ path: tr.path, name: tr.name, dir: tr.dir, handle: tr.handle, parent: tr.parent }, tr.id));
        ok++;
      } catch (e) {
        failed++;
        console.error(tr.path, e);
      }
    }
    const oldKeyAlbum = state.album;
    recompute();
    if (oldKeyAlbum && !state.albums.find((a) => a.key === oldKeyAlbum)) {
      // Album key changed (e.g. album renamed): follow the edited track.
      const nt = tracks[0];
      state.album = state.albums.find((a) => a.tracks.includes(nt))?.key ?? null;
    }
    render();
    toast(`Saved tags in ${ok} file${ok === 1 ? '' : 's'}${failed ? `, ${failed} failed (see console)` : ''}.`);
  };
}

render();

// Lets automated tests (and the browser console) open a folder handle directly, e.g. one from
// navigator.storage.getDirectory(). Not used by the normal UI.
window.echoLibrary = { open: (handle) => scan(handle), player: playerDebug };
