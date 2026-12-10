import { updateBuffer } from 'music-metadata';
import {
  PLAYABLE_EXT, extOf, stemOf, groupAlbums, detectIssues, planMoves, buildPath,
  formatBytes, formatDuration, formatLabel, sanitizeSegment, FIRMWARES, firmwareOf, isPlayable, naturalCompare, DATA_DIR,
} from './rules.js';
import {
  walk, applyPlan, removeEmptyDirs, readTextFile, writeFileData, ensureWritePermission, moveFile, getDir,
  listPlaylistFiles,
} from './fsops.js';
import { readAll, readTrack, loadCover } from './scan.js';
import { loadTagCache, saveTagCache } from './tagcache.js';
import { undoMoves } from './undoplan.js';
import { readPlaylistRows, playlistFileName, rewriteM3u, missingCsv, RECHORD_LISTS } from './playlists.js';
import { newId, parseM3u, listTitle, resolveEntries, entryLabel, buildListText, limitsFor, checkList, insertAt, moveIds,
  nudgeIds, removeIds, followMoves, History, searchWords, trackMatches } from './plbuild.js';
import { coverPlan, picturePlan, isPicture, COVER_NAME, COVER_HI_NAME, COVER_FILE, COVER_MAX } from './covers.js';
import { makeCovers, applyCoverPlan, applyPicturePlan, prepareCover, setAlbumCover, folderImageUrl, albumHasCover } from './coverart.js';
import { searchAlbums, downloadCover, coverUrls, rankMatches } from './coversearch.js';
import { mountPlayer, playerDebug } from './player.js';
import { detectNaming, findLeftovers } from './naming.js';
import { findLyrics, previewLines } from './lyrics.js';
import { findReleases, getRelease, matchTracks, tagChanges, patchFor, isCompilationSingle, normTitle, pickRelease, isSure } from './tagcheck.js';
import { missingFrom, wantedItem, wantedCsv, matchDownloads, targetPath, tagPatch, bestRelease } from './missing.js';
import { folderFor } from './handles.js';
import { writeTags } from './tagwrite.js';
import { measure, replayGainPatches, decodeRate } from './loudness.js';
import { SPLASH_W, SPLASH_H, SPLASH_BYTES, SPLASH_DIR, SPLASH_NAME, ANI_NAME, ANI_MS, rgb565ToRgba, renderSplash,
  renderSplashGif, packAni, unpackAni } from './splash.js';
import {
  AUTOEQ_BASE, AUTOEQ_SITE, BANDS, GAIN_MAX, EQ_DIR, EQ_NAME_MAX, EQ_LIST_MAX, parseIndex, searchIndex, fixedBandUrl, parametricUrl, pageUrl,
  parseFixedBand, toPlayerGains, setCfgEq, setCfgHeadphone, parseParametric, toPeakingOnly, fewerFilters, EQ_FILTERS_DEFAULT, response, curveError, freqGrid,
  eqFileName, eqFileText, preampFor, setCfgEqOff, cfgEqFile,
} from './autoeq.js';
import { TIME_DIR, TIME_NAME, timeFileText } from './playerclock.js';
const GILBS_LAND = 'https://gilbs-land-production.up.railway.app/';   // themes and layouts live there now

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
  pictures: new Map(),       // folder -> its picture files (cover.jpg…): Organize moves them with the album
  moveUnsupported: true,
  cleanEmpty: true,
  busy: false,
  cfg: null,
  cfgFile: '',               // the settings file read
  cfgOld: false,             // no settings file but a GILB folder: a GILB from before GILB.TXT (its GILB.CFG is hidden from pages)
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

/** A short message at the bottom. `action` ({ label, run }) adds a button, such as Undo. */
function toast(msg, ms = 3200, action = null) {
  toastEl.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.className = 'linkbtn';
    b.textContent = action.label;
    b.addEventListener('click', () => { toastEl.classList.remove('show'); action.run(); });
    toastEl.append(' ', b);
  }
  toastEl.classList.toggle('has-action', !!action);
  toastEl.classList.remove('show');
  void toastEl.offsetWidth;   // restart the slide-up
  toastEl.classList.add('show');
  toast.ms = ms;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => toastEl.classList.remove('show'), ms);
}
toastEl.addEventListener('mouseenter', () => clearTimeout(toast.t));
toastEl.addEventListener('mouseleave', () => { toast.t = setTimeout(() => toastEl.classList.remove('show'), 2000); });
toastEl.addEventListener('focusin', () => clearTimeout(toast.t));

function hue(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}
const tileBg = (key) => `hsl(${hue(key)} 28% 32%)`;
const initials = (s) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '♪';

const ICON_MUSIC = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
/** Line icons (Lucide-style), drawn in the text colour. */
const ICON_PATHS = {
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  usb: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 7h4M10 11h4"/>',
  drive: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h.01M11 12h.01"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  albums: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  playlists: '<path d="M3 6h12M3 12h12M3 18h8"/><path d="M17 18V9l4-1"/><circle cx="15" cy="18" r="2"/>',
  preview: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h8M6 13h5"/>',
  organize: '<path d="M3 6a2 2 0 0 1 2-2h3l2 2h9a2 2 0 0 1 2 2v2H3z"/><path d="M3 10h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 15h6"/>',
  health: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  themes: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="10" r="1.2"/><circle cx="12" cy="7.5" r="1.2"/><circle cx="16" cy="10" r="1.2"/><path d="M12 21a3 3 0 0 1 0-6h2"/>',
  rescan: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  change: '<path d="M7 4L3 8l4 4"/><path d="M3 8h14M17 20l4-4-4-4"/><path d="M21 16H7"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
};
const icon = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name]}</svg>`;

/** The three accents. The choice is kept in this browser; index.html sets it before the page draws. */
const ACCENTS = [['red', 'Red'], ['green', 'Green'], ['white', 'White']];
const swatches = () => {
  const cur = document.documentElement.dataset.accent || 'red';
  return `<div class="swatches" role="group" aria-label="Accent colour">${ACCENTS.map(([id, name]) =>
    `<button class="swatch" data-accent-set="${id}" aria-pressed="${cur === id}" title="${name} accent" aria-label="${name} accent"></button>`).join('')}</div>`;
};
function setAccent(id) {
  document.documentElement.dataset.accent = id;
  try { localStorage.setItem('echo.accent', id); } catch { /* private window: fine */ }
  document.querySelectorAll('[data-accent-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.accentSet === id)));
}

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
  if ((await has('GILB.TXT')) || (await has('GILB.CFG')) || (await has('GILB', true)) || (await has('RECHORD.CFG')) || (await has('RECHORD', true))) return 'rechord';
  if (await has('RECHO.CFG')) return 'recho';
  return null;
}

/**
 * The settings file (GILB.TXT). Older GILB kept it in GILB.CFG, which Chromium browsers hide from pages
 * (getFileHandle throws "Name is not allowed" and the folder listing leaves it out), so it can't be read:
 * when there is a GILB folder but no GILB.TXT, cfgOld says to update GILB, whose first start renames it.
 */
async function readCfg(root) {
  state.cfgFile = state.fw.cfg;
  const t = await readTextFile(root, state.fw.cfg);
  state.cfgOld = false;
  if (t == null && state.fw.id === 'rechord') {
    try { await root.getDirectoryHandle(DATA_DIR); state.cfgOld = true; } catch { /* not a player */ }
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
  state.pictures = new Map([...entries.dirs].map(([d, x]) => [d, x.files.filter(isPicture)]).filter(([, f]) => f.length));
  state.leftovers = findLeftovers(entries.dirs);
  state.plFiles = null;
  renderScanning(`Reading tags from ${entries.length} files…`, 0);
  const tagCache = await loadTagCache(root.name);
  state.tracks = await readAll(entries, (done, total) => renderScanning(`Reading tags… ${done} of ${total}`, done / total), 6, tagCache);
  saveTagCache(root.name, tagCache);   // not awaited: only the next scan needs it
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
  if (!state.root) return renderConnect();
  const views = { albums: renderAlbums, playlists: renderPlaylists, preview: renderPreview, organize: renderOrganize, health: renderHealth, settings: renderSettings, themes: renderThemesMoved };
  app.innerHTML = shell((views[state.view] || renderAlbums)());
  afterRender();
}

function renderConnect() {
  const blocked = isBrave
    ? 'Brave turns this feature off by default. Enable <span class="mono">brave://flags/#file-system-access-api</span>, restart Brave, then reload this page. Or use Chrome or Edge.'
    : isPhone
      ? 'This browser can’t open the player or a music folder. On Android, use Chrome. On an iPhone or iPad no browser can: use Chrome or Edge on a computer.'
      : 'This browser can’t open folders. Use Chrome or Edge on a computer, or Chrome on Android.';
  app.innerHTML = `
  <div class="connect">
    <header class="topbar">
      <div class="brand"><span class="logo">${ICON_MUSIC}</span><span class="wordmark">Echo Library</span></div>
      <div class="topbar-r">
        <span class="label">Accent</span>${swatches()}
        <a class="toplink" href="${GILBS_LAND}" target="_blank" rel="noopener">GILB’s Land ${icon('external', 14)}</a>
      </div>
    </header>
    <div class="land">
      <main class="hero">
        <div class="hero-copy">
          <p class="eyebrow">For the Snowsky Echo Mini · GILB &amp; RECHO firmware</p>
          <h1>Your Echo Mini library, <em>tuned up.</em></h1>
          <p class="lead">Fix tags and covers, build playlists and tidy folders, straight on the player’s drive. Everything happens in this browser tab. Nothing is uploaded.</p>
          ${supported ? `
            <div class="hero-cta">
              <button class="btn primary xl" data-action="pick">${icon('folder', 20)}Open Echo Mini or a music folder</button>
              <span class="faint">Chrome or Edge on a computer, Chrome on Android</span>
            </div>
            <p class="faint" style="margin:0;font-size:13px">Testing? Point it at a <b>copy</b> of a music folder first.</p>
          ` : `<div class="warn">${blocked}</div>`}
        </div>
        <div class="hero-art"><img src="/echo-mini.webp" alt="The Snowsky Echo Mini" width="2000" height="2000" decoding="async"></div>
      </main>
      <section class="how" aria-labelledby="how-title">
        <div class="how-head"><h2 id="how-title">How it works</h2><span class="faint" style="font-size:13px">About a minute, start to finish</span></div>
        <ol class="how-steps">
          <li class="how-step"><div class="top"><span class="num">01</span>${icon('usb', 18)}</div>
            <h3>Plug in your Echo Mini</h3>
            <p>Connect it by USB in <b>Disk</b> mode. It shows up as a drive, like a memory stick. Or skip this and use a folder on your computer.</p></li>
          <li class="how-step"><div class="top"><span class="num">02</span>${icon('folder', 18)}</div>
            <h3>Open the drive here</h3>
            <p>Pick the player (or any music folder). Your browser asks once to let this page read it, and again before anything is written.</p></li>
          <li class="how-step"><div class="top"><span class="num">03</span>${icon('sparkle', 18)}</div>
            <h3>Tidy up, then eject</h3>
            <p>Fix tags and covers, build playlists, sort folders. Nothing changes until you press Apply or Save.</p></li>
        </ol>
      </section>
      <div class="land-notes">
        <div class="note info">${icon('info', 18)}<div><b>The microSD card</b><br>GILB shows both the internal storage and the microSD card over USB. On RECHO only the internal storage shows: use a card reader for the card.</div></div>
        <a class="gl-card" href="${GILBS_LAND}" target="_blank" rel="noopener"><span class="gl">GILB</span><span><b>Looking for player themes?</b>GILB’s Land has themes and layouts for the player ↗</span></a>
      </div>
    </div>
    <footer class="land-foot"><span>Your files never leave this computer.</span><span class="mono">Echo Library</span></footer>
  </div>`;
}

function renderScanning(msg, frac) {
  const pct = Math.round(frac * 100);
  const box = app.querySelector('.scanning');
  if (box) {   // only the words and the bar change, so the loading tiles keep shimmering
    box.querySelector('h2').textContent = msg;
    box.querySelector('.progress > div').style.width = pct + '%';
    return;
  }
  app.innerHTML = `
  <div class="scanning">
    <div class="brand"><span class="logo">${ICON_MUSIC}</span><span class="wordmark">Echo Library</span></div>
    <div class="scan-head"><h2 aria-live="polite">${esc(msg)}</h2>
      <div class="progress"><div style="width:${pct}%"></div></div></div>
    <div class="grid" aria-hidden="true">${'<div class="album skel"><div class="cover"></div><span class="t"></span><span class="a"></span></div>'.repeat(10)}</div>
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
    <header class="side">
      <div class="bar">
        <div class="brand"><span class="logo">${ICON_MUSIC}</span><span class="wordmark">Echo Library</span></div>
        <div class="device">
          <span class="dev-ico">${icon('drive', 18)}</span>
          <span class="dev-txt"><span class="dev-name" title="${esc(state.root.name)}">${esc(state.root.name)}</span>
            <span class="faint mono" style="font-size:11px"><span class="dot"></span>${state.tracks.length.toLocaleString()} files · ${formatBytes(total)}</span></span>
          <span class="tools">
            <button class="btn small ghost" data-action="rescan">${icon('rescan', 14)}Rescan</button>
            <button class="btn small ghost" data-action="pick">${icon('change', 14)}Change</button>
          </span>
        </div>
        <div class="grow-r">
          <div class="fw"><span class="label">Firmware</span>
            <div class="seg" role="group" aria-label="Player firmware">
              ${[FIRMWARES.rechord, FIRMWARES.recho].map((f) => `<button data-fw="${f.id}" aria-pressed="${f === state.fw}">${f.name}</button>`).join('')}
            </div></div>
          ${swatches()}
        </div>
      </div>
      <nav class="nav" aria-label="Sections">
        ${nav.map(([id, label, n]) => `<button data-view="${id}" ${state.view === id ? 'aria-current="page"' : ''}>${icon(id)}${label}${n ? `<span class="badge">${n}</span>` : ''}</button>`).join('')}
      </nav>
    </header>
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

const isHiRes = (t) => (t.format.bitsPerSample || 0) >= 24 || (t.format.sampleRate || 0) > 48000;
const albumYear = (a) => a.tracks.find((t) => t.tags.year)?.tags.year || '';
/** The album's formats as small badges: FLAC / MP3 / …, plus the hi-res one (24/96) in gold. */
function formatBadges(a) {
  const exts = [...new Set(a.tracks.map((t) => extOf(t.name).toUpperCase()))].slice(0, 2);
  const hi = a.tracks.find(isHiRes);
  const hiLabel = hi ? `${hi.format.bitsPerSample || 24}/${+((hi.format.sampleRate || 0) / 1000).toFixed(1) || ''}` : '';
  return exts.map((e) => `<span class="fbadge">${esc(e)}</span>`).join('') + (hi ? `<span class="fbadge hi">${esc(hiLabel)}</span>` : '');
}

function filteredAlbums() {
  const q = state.query.toLowerCase().trim();
  return state.albums.filter((a) => {
    if (state.filter === 'flac' && !a.tracks.some((t) => extOf(t.name) === 'flac')) return false;
    if (state.filter === 'mp3' && !a.tracks.some((t) => extOf(t.name) === 'mp3')) return false;
    if (state.filter === 'hires' && !a.tracks.some(isHiRes)) return false;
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
    ${big ? '' : `<span class="badges">${formatBadges(a)}</span>`}
    ${flag ? `<span class="flag" title="${esc(flag)}" aria-label="Needs attention: ${esc(flag)}">!</span>` : ''}
    ${big ? '' : `<span class="cov-over"><span class="mono">${a.tracks.length} song${a.tracks.length === 1 ? '' : 's'} · ${formatBytes(a.tracks.reduce((s, t) => s + t.size, 0))}</span><span class="cov-cta">Open album</span></span>`}
  </div>`;
}

function renderAlbums() {
  const totalDur = state.tracks.reduce((s, t) => s + (t.format.duration || 0), 0);
  const totalSize = state.tracks.reduce((s, t) => s + t.size, 0);
  const list = filteredAlbums();
  const count = {
    all: state.albums.length,
    flac: state.albums.filter((a) => a.tracks.some((t) => extOf(t.name) === 'flac')).length,
    mp3: state.albums.filter((a) => a.tracks.some((t) => extOf(t.name) === 'mp3')).length,
    hires: state.albums.filter((a) => a.tracks.some(isHiRes)).length,
    issues: state.albums.filter((a) => albumFlags(a)).length,
  };
  const chip = (id, label) => `<button class="chip" data-filter="${id}" aria-pressed="${state.filter === id}">${label}<span class="n">${count[id]}</span></button>`;
  return `
    <div class="head">
      <div><h1>Albums</h1><div class="sub mono">${state.albums.length} albums · ${state.tracks.length.toLocaleString()} songs${totalDur ? ' · ' + formatDuration(totalDur) : ''} · ${formatBytes(totalSize)}</div></div>
      <div class="tools">
        <button class="btn" data-action="find-covers">${icon('albums', 15)}Find missing covers</button>
        <button class="btn" data-action="find-lyrics">${icon('playlists', 15)}Find lyrics</button>
        <button class="btn" data-action="find-missing">${icon('sparkle', 15)}Missing songs</button>
        ${loadWanted().length ? `<button class="btn" data-action="add-downloads">Add downloads (${loadWanted().length})</button>` : ''}
      </div>
    </div>
    <label class="search wide"><span class="sr-only">Search</span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input type="search" id="q" placeholder="Search albums, artists, songs" value="${esc(state.query)}">
      <kbd class="kbd" aria-hidden="true">/</kbd>
    </label>
    <div class="chips">${chip('all', 'All')}${chip('flac', 'FLAC')}${chip('mp3', 'MP3')}${chip('hires', 'Hi-res')}${chip('issues', 'Needs attention')}</div>
    ${list.length ? `<div class="grid">${list.map((a) => `
      <button class="album lazy" data-album="${esc(a.key)}" aria-label="${esc(a.title)} by ${esc(a.artist)}">
        ${coverHtml(a)}
        <span class="t">${esc(a.title)}</span>
        <span class="a">${esc(a.artist)}${albumYear(a) ? ' · ' + esc(albumYear(a)) : ''}</span>
      </button>`).join('')}</div>` : `<div class="empty">${state.tracks.length ? 'No albums match.' : 'No music files found in this folder.'}</div>`}
    ${state.album ? renderAlbumDetail() : ''}`;
}

/** One album's songs, in a drawer over the grid. */
function renderAlbumDetail() {
  const a = state.albums.find((x) => x.key === state.album);
  if (!a) { state.album = null; return ''; }
  const issueById = new Map();
  for (const i of state.issues) if (!issueById.has(i.track.id)) issueById.set(i.track.id, i);
  const enter = state.drawerEnter ? ' enter' : '';
  const year = albumYear(a);
  return `
    <button class="drawer-scrim${enter}" data-action="back" aria-label="Close the album" tabindex="-1"></button>
    <aside class="drawer${enter}" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <div class="drawer-head">
        ${coverHtml(a, true)}
        <div class="drawer-ttl">
          <span class="label">Album · ${a.tracks.length} song${a.tracks.length === 1 ? '' : 's'}</span>
          <h2 id="drawer-title">${esc(a.title)}</h2>
          <span class="muted">${esc(a.artist)}${year ? ' · ' + esc(year) : ''}${a.duration ? ' · ' + formatDuration(a.duration) : ''}</span>
          <span class="badges">${formatBadges(a)}</span>
        </div>
        <button class="iconbtn close" data-action="back" aria-label="Close" title="Close (Esc)">×</button>
      </div>
      <ol class="tracks">${a.tracks.map((t, i) => {
        const iss = issueById.get(t.id);
        const title = t.tags.title || stemOf(t.name);
        return `<li class="track${iss ? ' has-issue' : ''}">
          <span class="num mono">${String(t.tags.track ?? i + 1).padStart(2, '0')}</span>
          <span class="grow"><span class="ttl">${esc(title)}</span>
            <span class="sub2 faint mono" title="${esc(t.path)}">${esc(t.name)}${t.tags.artist && t.tags.artist !== a.artist ? ` · ${esc(t.tags.artist)}` : ''}</span>
            ${iss ? `<span class="issue">${esc(iss.message)}</span>` : ''}</span>
          <span class="fmt mono faint">${esc(formatLabel(t))}</span>
          <span class="dur mono faint">${t.format.duration ? formatDuration(t.format.duration) : ''}</span>
          ${taggable(t) ? `<button class="btn small ghost" data-edit="${t.id}">Edit</button>` : '<span class="edit-gap"></span>'}
        </li>`;
      }).join('')}</ol>
      <div class="drawer-foot">
        <button class="btn primary" data-edit-album="${esc(a.key)}">Edit album tags</button>
        <button class="btn" data-set-cover="${esc(a.key)}">${covers.get(a.key) ? 'Change cover…' : 'Set cover…'}</button>
        <button class="btn" data-tag-check="${esc(a.key)}">Check tags online…</button>
        <button class="btn" data-lyrics-album="${esc(a.key)}">Find lyrics…</button>
        <button class="btn" data-rg-album="${esc(a.key)}">ReplayGain…</button>
        <button class="btn" data-missing-album="${esc(a.key)}">Find missing songs…</button>
      </div>
    </aside>`;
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
      <div id="cv-drop" tabindex="0" class="dropzone" style="padding:18px;display:flex;gap:16px;align-items:center">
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
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer?.files?.[0]); });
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

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function rerenderKeepScroll() {
  const keep = ['pl-lib', 'pl-list'].map((id) => [id, document.getElementById(id)?.scrollTop || 0]);
  const y = window.scrollY;
  const focused = document.activeElement?.id;
  // Where each playlist row was, so rows that moved can slide from there.
  const before = new Map();
  const rowsNow = document.querySelectorAll('#pl-list .pl-row[data-ent]');
  if (!reduceMotion() && rowsNow.length < 400) rowsNow.forEach((r) => before.set(r.dataset.ent, r.getBoundingClientRect().top));
  render();
  keep.forEach(([id, top]) => { const el = document.getElementById(id); if (el) el.scrollTop = top; });
  window.scrollTo(0, y);
  if (focused === 'pl-q') document.getElementById('pl-q')?.focus();
  if (before.size) {
    document.querySelectorAll('#pl-list .pl-row[data-ent]').forEach((r) => {
      const was = before.get(r.dataset.ent);
      if (was == null) return;
      const dy = was - r.getBoundingClientRect().top;
      if (Math.abs(dy) > 1 && Math.abs(dy) < 900) r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
  }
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
  state.ed.flash = { ids: new Set(items.map((e) => e.id)), at: performance.now() };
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
  const n = entries.filter((e) => ids.includes(e.id)).length;
  edit({ name, entries: removeIds(entries, ids) });
  const ed = state.ed, after = ed.hist.now;
  toast(`Removed ${n} song${n === 1 ? '' : 's'}.`, 4000, { label: 'Undo', run: () => {
    if (state.ed !== ed || ed.hist.now !== after) return toast('The list has changed since then: use Undo (Ctrl+Z) instead.');
    undoEdit();
  } });
}

async function saveEditor() {
  const ed = state.ed;
  if (!ed || ed.saving || !(await needWrite())) return;
  ed.saving = true;
  rerenderKeepScroll();
  try {
    if (await writeEditorList(ed)) ed.justSaved = performance.now();
  } finally {
    ed.saving = false;
    if (state.ed === ed) rerenderKeepScroll();
  }
}

/** Writes the open list to the player; true when it was written. */
async function writeEditorList(ed) {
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
    if (exists && !ed.file && !confirm(`There's already a playlist file “${where}”. Replace it?`)) return false;
    if (!exists && dirPath) {
      const lists = await listPlaylistFiles(state.root, dirPath);
      if (lists.length >= RECHORD_LISTS.maxLists && !confirm(`${dirPath}/ already has ${lists.length} playlists. ${state.fw.name} shows only ${RECHORD_LISTS.maxLists} (its favourites included), so this one may not show. Save anyway?`)) return false;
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
    return true;
  } catch (e) {
    toast(`Couldn't save ${fileName}: ${e.message}`, 6000);
    return false;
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

/** A labelled meter: accent, then warning from 90 %, error when over. */
function meterHtml(n, max, label, unit = '') {
  const pct = Math.min(100, (n / max) * 100);
  const tone = n > max ? 'err' : pct >= 90 ? 'warn' : '';
  return `<div class="meter ${tone}"><div class="meter-l"><span class="label">${label}</span><span class="mono"><b>${fmtNum(n)}</b> of ${fmtNum(max)}${unit}</span></div>
    <div class="meter-bar"><div style="width:${pct}%"></div></div></div>`;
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
  const longest = files?.length ? Math.max(...files.map((f) => f.count)) : 0;
  return `
    <div class="head"><div><h1>Playlists</h1>
      <div class="sub" style="max-width:720px">Playlists saved on the player, as <span class="mono">.M3U</span> files ${gilb ? `in ${where}` : where}.</div></div>
      <div class="tools">
        <button class="btn" data-action="paste-playlist">Paste a list</button>
        <button class="btn" data-action="import-playlist">Import Spotify CSV</button>
        <button class="btn primary" data-action="pl-new">+ New playlist</button>
        <input type="file" id="pl-file" accept=".csv,.txt,text/csv,text/plain" hidden>
      </div></div>
    ${gilb && files ? `<div class="meters">
      ${meterHtml(files.length, RECHORD_LISTS.maxLists, 'Playlists on the player', ' lists')}
      ${meterHtml(longest, RECHORD_LISTS.maxEntries, 'Longest list', ' songs')}
    </div>` : ''}
    <section class="pl-sec">
      <h2>On the player</h2>
      ${!files ? '<div class="faint">Reading playlists…</div>' : files.length ? `<div class="pl-table" role="list">${files.map((f) => `
        <button class="pl-trow" role="listitem" data-pl-file="${esc(f.file)}">
          <span class="grow"><span class="t">${esc(f.title)}</span><span class="mono faint f">${esc(f.file)}</span></span>
          <span class="mono c">${fmtNum(f.count)} song${f.count === 1 ? '' : 's'}</span>
          <span class="go">Edit ›</span>
        </button>`).join('')}</div>` : '<div class="faint">No playlists on the player yet. Click <b>+ New playlist</b> to make one.</div>'}
    </section>
    ${state.playlists.length ? `<section class="pl-sec">
      <h2>Drafts in this browser</h2>
      <div class="faint" style="font-size:13px;margin-top:-6px">New and imported lists that aren’t on the player yet, or still have songs missing from this folder.</div>
      <div class="pl-table" role="list">${state.playlists.map((d) => {
        const c = draftCount(d);
        const have = c.all - c.missing;
        return `<button class="pl-trow" role="listitem" data-playlist="${esc(d.id)}">
          <span class="grow"><span class="t">${esc(d.name)}</span><span class="mono faint f">${d.file ? `saved as ${esc(d.file)}` : 'not on the player yet'}</span></span>
          ${c.missing ? `<span class="pl-flag bad">${c.missing} missing</span>` : ''}
          <span class="mono c">${have} song${have === 1 ? '' : 's'}</span>
          <span class="go">Edit ›</span>
        </button>`;
      }).join('')}</div></section>` : ''}
    <button class="pl-drop" data-action="import-playlist">Drop a Spotify CSV or a text list of songs here to start a playlist, or click to pick one</button>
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
          <span class="thumb" data-cover="${esc(a.key)}" style="background:${tileBg(a.key)}">${covers.get(a.key) ? `<img src="${covers.get(a.key)}" alt="">` : `<span class="initials">${esc(initials(a.title))}</span>`}</span>
          <span class="grow"><span class="ttl">${esc(a.title)}</span><span class="faint sub2">${esc(a.artist)} · ${hits.length}${hits.length !== all.length ? ` of ${all.length}` : ''} song${all.length === 1 ? '' : 's'}</span></span>
        </button>
        <button class="btn small ghost addall" data-pl-add-album="${esc(a.key)}" title="Add ${words.length && hits.length !== all.length ? 'these songs' : 'the whole album'} to the playlist">+ ${words.length && hits.length !== all.length ? 'Add these' : 'Add all'}</button>
        <span class="chev" aria-hidden="true">${open ? '▾' : '›'}</span>
      </div>${rows}`);
    if (shown >= PL_LIB_MAX && words.length) { more += 1; break; }
  }
  if (!albums.length) return `<div class="empty">${words.length ? 'No songs match that search.' : 'No music in this folder yet.'}</div>`;
  return albums.join('') + (more ? '<div class="faint" style="padding:12px;font-size:13px">More songs match. Type more words to narrow the search.</div>' : '');
}

/** The playlist rows on screen, in order (all of them, or the ones a filter shows). */
const plVisibleIds = () => [...document.querySelectorAll('#pl-list .pl-row[data-ent]')].map((r) => r.dataset.ent);

/** Is this row one of those a "Show only these" filter keeps? */
function plShown(only, r) {
  return only === 'missing' ? r.status === 'missing' : r.status === 'absent' || r.status === 'kept';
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
    ? (edDirty() ? 'Unsaved changes' : 'Saved')
    : !ed.file ? 'Draft in this browser · not on the player yet'
      : ed.savedHere && ed.saved === ed.hist.now ? 'Saved to the player · the missing songs wait in this draft'
        : 'Draft in this browser · the copy on the player may be older';
  const counts = { missing: 0, absent: 0, kept: 0, likely: 0 };
  res.forEach((r) => { if (r.status in counts) counts[r.status]++; });
  const sel = ed.sel;
  // "Show only these": the playlist pane narrowed to the songs a note is about.
  if (ed.only && !res.some((r) => plShown(ed.only, r))) ed.only = null;
  const onlyBtn = (kind) => (ed.only === kind
    ? ' <button class="linkbtn" data-pl-only="all">Show all</button>'
    : ' <button class="linkbtn" data-pl-only="' + kind + '">Show only these</button>');

  const warns = [];
  if (chk.over) warns.push(`<span style="color:var(--bad)">${fmtNum(chk.over)} songs are past ${state.fw.name}’s ${fmtNum(RECHORD_LISTS.maxEntries)}-song limit and won’t be saved.</span>`);
  if (chk.tooLong.size) warns.push(`<span style="color:var(--bad)">${chk.tooLong.size} song${chk.tooLong.size === 1 ? ' has' : 's have'} a path longer than ${RECHORD_LISTS.maxLineBytes} bytes; the player can’t play ${chk.tooLong.size === 1 ? 'it' : 'them'} from a playlist, so ${chk.tooLong.size === 1 ? 'it’s' : 'they’re'} left out. Shorter folder or file names fix it.</span>`);
  if (gilb && listsUsed > RECHORD_LISTS.maxLists) warns.push(`<span style="color:var(--bad)">The player already has ${files.length} lists; it shows only ${RECHORD_LISTS.maxLists}, so this one may not show.</span>`);
  if (gilb && !ed.file && fileName !== fullName) warns.push(`File name shortened to <span class="mono">${esc(fileName)}</span> to fit the player (under 32 bytes). The player still shows the full name.`);
  if (counts.missing) warns.push(`${counts.missing} song${counts.missing === 1 ? ' isn’t' : 's aren’t'} in this folder (greyed out). ${counts.missing === 1 ? 'It’s' : 'They’re'} left out when saving and kept in the draft.${onlyBtn('missing')}`);
  if (counts.absent + counts.kept) warns.push(`${counts.absent + counts.kept} song${counts.absent + counts.kept === 1 ? ' isn’t' : 's aren’t'} in this folder (the SD card, or files that were removed). ${counts.absent + counts.kept === 1 ? 'It’s' : 'They’re'} kept in the list as written.${onlyBtn('elsewhere')}`);

  const FLAG = {
    missing: ['Missing', 'bad', 'Not in this folder: left out when saving'],
    absent: ['Not here', 'info', 'This file isn’t in this folder: kept as written'],
    kept: ['Elsewhere', 'info', 'Not in this folder (for example on the SD card): kept as written'],
    likely: ['Probably', 'likely', 'The title matches but the artist name differs'],
  };
  const flashAge = ed.flash ? performance.now() - ed.flash.at : Infinity;
  const rows = res.map((r, i) => {
    if (ed.only && !plShown(ed.only, r)) return '';
    const l = entryLabel(r);
    const e = r.entry;
    const long = chk.tooLong.has(e.id);
    let flag = FLAG[r.status];
    if (r.status === 'kept' && /^\/SD\//i.test(e.line || '')) flag = ['SD card', 'info', 'On the SD card: kept as written'];
    if (long) flag = ['Path too long', 'bad', `Over ${RECHORD_LISTS.maxLineBytes} bytes: the player would skip it, so it’s left out`];
    const album = r.track?.tags?.album;
    const fresh = flashAge < 900 && ed.flash.ids.has(e.id);
    return `<li class="pl-row${sel.has(e.id) ? ' sel' : ''}${r.status === 'missing' || long ? ' dim' : ''}${fresh ? ' is-new' : ''}" draggable="true" data-ent="${esc(e.id)}"${fresh ? ` style="animation-delay:-${Math.round(flashAge)}ms"` : ''}>
      <span class="grip" aria-hidden="true">⋮⋮</span>
      <span class="num mono faint">${i + 1}</span>
      <span class="grow"><span class="ttl">${esc(l.title)}</span><span class="sub2 faint">${esc([l.artist, album].filter(Boolean).join(' · '))}</span></span>
      ${flag ? `<span class="pl-flag ${flag[1]}" title="${esc(flag[2])}">${flag[0]}</span>` : ''}
      <span class="mono faint dur">${formatDuration(l.secs)}</span>
      <button class="iconbtn" data-pl-remove="${esc(e.id)}" aria-label="Remove ${esc(l.title)}" title="Remove from the playlist">×</button>
    </li>`;
  }).join('');

  const dirty = edDirty();
  const saved = ed.kind === 'file' && !dirty;
  const justSaved = ed.justSaved && performance.now() - ed.justSaved < 1200;
  const saveBtn = ed.saving
    ? '<button class="btn primary saving" disabled><span class="breath" aria-hidden="true"></span>Saving…</button>'
    : saved
      ? `<button class="btn saved${justSaved ? ' just' : ''}" data-action="pl-save" disabled><svg class="check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>Saved to player</button>`
      : '<button class="btn primary" data-action="pl-save">Save to player</button>';
  const none = sel.size ? '' : 'disabled';
  const icoUndo = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>';
  const icoRedo = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/></svg>';
  const shownCount = ed.only ? res.filter((r) => plShown(ed.only, r)).length : 0;

  return `
    <div class="pl-top">
      <button class="back" data-action="pl-back">← All playlists</button>
      ${gilb ? `<div class="meters compact">
        ${meterHtml(chk.songs + chk.over, RECHORD_LISTS.maxEntries, 'Songs')}
        ${listsUsed != null ? meterHtml(listsUsed, RECHORD_LISTS.maxLists, onPlayer ? 'Lists' : 'Lists, with this one') : ''}
      </div>` : ''}
    </div>
    <div class="pl-edit">
      <section class="pl-pane pl-libpane" aria-label="Your music">
        <div class="pl-pane-head">
          <div class="pane-title"><h3>Your music</h3><span class="mono faint">${fmtNum(state.albums.length)} albums</span></div>
          <label class="search"><span aria-hidden="true">⌕</span><span class="sr-only">Search your music</span>
            <input id="pl-q" type="search" placeholder="Search songs, albums, artists" value="${esc(state.plQuery)}" autocomplete="off"></label>
          <div class="faint pane-hint"><span class="pl-hint-mouse">Drag a song or album onto the playlist, or use +.</span><span class="pl-hint-touch">Tap + to add a song, or Add all for an album.</span></div>
        </div>
        <div class="pl-scroll" id="pl-lib">${renderLibraryPane(inList)}</div>
      </section>
      <section class="pl-pane pl-listpane" aria-label="The playlist">
        <div class="pl-list-head">
          <div class="pl-list-ttl">
            <span class="label">The playlist</span>
            <label class="sr-only" for="pl-name">Playlist name</label>
            <input class="pl-name" id="pl-name" value="${esc(name)}" maxlength="120" autocomplete="off" spellcheck="false">
            <span class="mono faint pl-meta">${esc(where)} · ${fmtNum(chk.songs)} song${chk.songs === 1 ? '' : 's'}${chk.seconds ? ` · ${formatDuration(chk.seconds)}` : ''}</span>
          </div>
          <div class="pl-save">
            ${saved ? '' : `<span class="pl-status${dirty ? ' dirty' : ''}">${status}</span>`}
            ${saveBtn}
          </div>
        </div>
        <div class="pl-toolbar">
          <button class="btn small ghost icon" data-action="pl-undo" ${ed.hist.canUndo ? '' : 'disabled'} title="Undo (Ctrl+Z)" aria-label="Undo">${icoUndo}</button>
          <button class="btn small ghost icon" data-action="pl-redo" ${ed.hist.canRedo ? '' : 'disabled'} title="Redo (Ctrl+Y)" aria-label="Redo">${icoRedo}</button>
          <span class="tb-sep" aria-hidden="true"></span>
          <button class="btn small ghost" data-action="pl-up" ${none} title="Move up (Alt+↑)">↑ Move up</button>
          <button class="btn small ghost" data-action="pl-down" ${none} title="Move down (Alt+↓)">↓ Move down</button>
          <button class="btn small ghost danger" data-action="pl-remove-sel" ${none} title="Remove (Delete)">Remove</button>
          ${sel.size ? `<span class="selpill"><b>${sel.size}</b> selected</span><button class="btn small ghost" data-action="pl-clear-sel">Clear</button>` : ''}
          <span class="grow"></span>
          ${counts.missing ? '<button class="btn small ghost" data-action="pl-missing" title="Exportify-style CSV, ready for the Nicotine+ Playlist Import plugin">Missing songs (CSV)</button>' : ''}
          <button class="btn small ghost danger" data-action="pl-delete">${ed.kind === 'draft' ? 'Remove draft' : 'Delete'}</button>
        </div>
        ${warns.length ? `<ul class="pl-warns">${warns.map((w) => `<li>${w}</li>`).join('')}</ul>` : ''}
        ${ed.only ? `<div class="pl-only">Showing only the ${shownCount} songs ${ed.only === 'missing' ? 'missing from this folder' : 'not in this folder'}.
          <button class="linkbtn" data-action="pl-select-shown">Select them all</button> <button class="linkbtn" data-pl-only="all">Show all</button></div>` : ''}
        <ol class="pl-scroll pl-list" id="pl-list">${rows || '<li class="pl-empty">Drag songs or albums here, or click <b>+</b> next to a song.</li>'}${rows && !ed.only ? '<li class="pl-endzone" aria-hidden="true">+ Drop songs or albums here to add them to the end</li>' : ''}</ol>
      </section>
    </div>
    <div class="faint pl-hint" style="font-size:13px"><span class="pl-hint-mouse">Drag to reorder. Click to select, Shift or Ctrl-click to select several, then drag them together. Delete removes, Alt+↑/↓ moves, Ctrl+Z undoes.</span><span class="pl-hint-touch">Tap songs in the playlist to select them, then use Move up, Move down or Remove.</span></div>`;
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
    // the rows being moved stay where they were, faded, until they land
    requestAnimationFrame(() => document.querySelectorAll('#pl-list .pl-row.sel').forEach((r) => r.classList.add('is-drag')));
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

app.addEventListener('dragend', () => { plDrag = null; plDrop = null; clearDropMarks(); document.querySelectorAll('.is-drag').forEach((r) => r.classList.remove('is-drag')); });

// The playlists page: drop a CSV or text file to import it.
app.addEventListener('dragover', (e) => {
  const zone = e.target.closest?.('.pl-drop');
  if (!zone || plDrag || !e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
  zone.classList.add('over');
});
app.addEventListener('dragleave', (e) => e.target.closest?.('.pl-drop')?.classList.remove('over'));
app.addEventListener('drop', async (e) => {
  const zone = e.target.closest?.('.pl-drop');
  if (!zone || plDrag) return;
  e.preventDefault();
  zone.classList.remove('over');
  const file = e.dataTransfer.files?.[0];
  if (file) addPlaylist(file.name.replace(/\.(csv|txt)$/i, '').replace(/_/g, ' '), await file.text());
});

// selecting rows: click, Ctrl-click, Shift-click (buttons in a row do their own thing)
app.addEventListener('click', (e) => {
  if (!state.ed || e.target.closest('button')) return;
  const row = e.target.closest('.pl-row[data-ent]');
  if (!row) return;
  const ed = state.ed;
  const id = row.dataset.ent;
  const order = plVisibleIds();   // (the rows shown: a "Show only these" filter hides the rest)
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

// Albums: Esc closes the album drawer; "/" jumps to the search box.
document.addEventListener('keydown', (e) => {
  if (state.view !== 'albums' || !state.root || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape' && state.album) {
    e.preventDefault();
    const k = state.album;
    state.album = null;
    render();
    return document.querySelector(`[data-album="${CSS.escape(k)}"]`)?.focus();
  }
  if (e.key === '/' && !state.album && !e.target.closest?.('input, textarea, select')) {
    e.preventDefault();
    document.getElementById('q')?.focus();
  }
});

document.addEventListener('keydown', (e) => {
  if (state.view !== 'playlists' || !state.ed || dialog.open) return;
  if (e.target.closest?.('input, textarea, select')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && k === 'z') { e.preventDefault(); return undoEdit(e.shiftKey); }
  if (ctrl && k === 'y') { e.preventDefault(); return undoEdit(true); }
  if (ctrl && k === 'a') { e.preventDefault(); state.ed.sel = new Set(plVisibleIds()); return rerenderKeepScroll(); }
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
  if (d.action === 'pl-clear-sel') { state.ed.sel = new Set(); rerenderKeepScroll(); return true; }
  if (d.action === 'pl-up' || d.action === 'pl-down') {
    edit({ ...edNow(), entries: nudgeIds(edNow().entries, [...state.ed.sel], d.action === 'pl-up' ? -1 : 1) }, { keepSel: true });
    return true;
  }
  if (d.action === 'pl-missing') {
    const miss = resolveEntries(edNow().entries, libTracks()).filter((r) => r.status === 'missing').map((r) => ({ status: 'missing', row: r.entry.row }));
    downloadText(`${sanitizeSegment(edNow().name, 'playlist')} - missing.csv`, missingCsv(miss), 'text/csv');
    return true;
  }
  if (d.plOnly) {
    state.ed.only = d.plOnly === 'all' ? null : d.plOnly;
    rerenderKeepScroll();
    const list = document.getElementById('pl-list');
    if (list) list.scrollTop = 0;
    document.querySelector('.pl-edit')?.scrollIntoView({ block: 'nearest' });
    return true;
  }
  if (d.action === 'pl-select-shown') {
    state.ed.sel = new Set(plVisibleIds());
    rerenderKeepScroll();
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
        <div class="pk-power"><button type="button" class="pk pk-small" data-key="power" aria-label="Power"><span>Power</span><small>hold: off</small></button>
          <span class="faint" style="font-size:13px">Each button does what the label above it says. Hold for half a second for the “hold” action.</span></div>
      </div>
      <div class="card side-card">
        <h3>Keyboard</h3>
        <dl class="keys">
          <dt><kbd>↑</kbd><kbd>↓</kbd></dt><dd>Up / down in lists, volume while playing</dd>
          <dt><kbd>Enter</kbd></dt><dd>Play button (open, pause)</dd>
          <dt><kbd>M</kbd></dt><dd>Menu button</dd>
          <dt><kbd>Esc</kbd></dt><dd>Back button</dd>
          <dt><kbd>1</kbd>–<kbd>5</kbd></dt><dd>The five buttons, left to right</dd>
          <dt><kbd>P</kbd></dt><dd>Power</dd>
        </dl>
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

/** The target path, with the folder and file parts that change tinted. */
function pathDiff(from, to) {
  const f = from.split('/');
  return to.split('/').map((seg, i) => (seg === f[i] ? esc(seg) : `<span class="chg">${esc(seg)}</span>`)).join('<span class="sep">/</span>');
}

function renderOrganize() {
  const plan = currentPlan();
  const shown = plan.slice(0, 400);
  const sample = state.tracks.find(playable);
  const have = new Set(state.tracks.map((t) => t.dir.toLowerCase()));
  const newDirs = new Set(plan.map((m) => m.to.split('/').slice(0, -1).join('/')).filter((d) => d && !have.has(d.toLowerCase())));
  const clashes = plan.filter((m) => / \(\d+\)\.[^./]+$/.test(m.to)).length;
  const stay = Math.max(0, state.tracks.length - plan.length);
  return `
    <div class="head"><div><h1>Organize folders</h1>
      <div class="sub" style="max-width:720px">Move files into a tidy folder layout built from their tags. The player browses by folder and file name, so the layout <i>is</i> your library. Nothing changes until you press Apply.</div></div></div>
    <div class="card org-card">
      <div class="label">Folder layout</div>
      <div class="chips">${PRESETS.map((p) => `<button class="chip" data-preset="${esc(p.pattern)}" aria-pressed="${p.pattern === state.pattern}">${p.label}</button>`).join('')}</div>
      <label class="org-pattern"><span class="faint">Or write your own pattern</span>
        <input class="input" id="pattern" value="${esc(state.pattern)}" spellcheck="false">
      </label>
      <div class="faint" style="font-size:12px">Tokens: <span class="mono">{albumartist} {artist} {album} {title} {track:02} {disc} {year} {genre}</span>${sample ? `<br>Example: <span class="mono" style="color:var(--acc-text)">${esc(buildPath(state.pattern, sample))}</span>` : ''}</div>
      <div class="checks">
        <label><input type="checkbox" id="opt-unsupported" ${state.moveUnsupported ? 'checked' : ''}>Move unplayable files into <span class="mono">_Unsupported</span></label>
        <label><input type="checkbox" id="opt-clean" ${state.cleanEmpty ? 'checked' : ''}>Remove folders left empty</label>
        ${state.fw.id === 'rechord' ? `<label><input type="checkbox" id="opt-covers" ${state.keepCovers ? 'checked' : ''}>Keep Now Playing covers with their albums</label>` : ''}
      </div>
      <div class="org-undo faint" style="font-size:13px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        <span>Undo an earlier Organize: load the change list you downloaded before applying it.</span>
        <button class="btn small" data-action="undo-plan" ${state.busy ? 'disabled' : ''}>Load change list…</button>
        <input type="file" id="undo-file" accept=".csv,text/csv" hidden>
      </div>
    </div>
    ${plan.length ? `
      <div class="applybar">
        <div class="org-sum">
          <span><b>${fmtNum(plan.length)}</b> file${plan.length === 1 ? '' : 's'} move</span>
          <span><b>${fmtNum(newDirs.size)}</b> folder${newDirs.size === 1 ? '' : 's'} created</span>
          <span><b>${fmtNum(stay)}</b> stay put</span>
          ${clashes ? `<span class="warn-t"><b>${clashes}</b> name clash${clashes === 1 ? '' : 'es'}</span>` : ''}
        </div>
        <div class="tools">
          <button class="btn" data-action="export-plan">Download change list</button>
          <button class="btn primary" data-action="apply" ${state.busy ? 'disabled' : ''}>Apply ${fmtNum(plan.length)} move${plan.length === 1 ? '' : 's'}</button>
        </div>
      </div>
      <div class="progress" id="apply-progress" hidden><div></div></div>
      <div class="muted" style="font-size:13px;margin-top:-8px">Only music files move, with their album's pictures (cover.jpg and the like)${state.fw.id === 'rechord' && state.keepCovers ? ' and Now Playing covers' : ''}. Playlists in this folder${state.fw.listsDir ? ` and in ${state.fw.listsDir}/` : ''} are updated to the new paths. The player’s resume point may reset afterwards.</div>
      <div class="moves" role="table" aria-label="Planned moves">
        <div class="moves-h" role="row"><span class="label" role="columnheader">Now</span><span aria-hidden="true"></span><span class="label" role="columnheader">After</span></div>
        ${shown.map((m) => `<div class="move lazy" role="row"><span class="from mono" role="cell">${esc(m.from)}</span><span class="arrow" aria-hidden="true">→</span><span class="to mono" role="cell">${pathDiff(m.from, m.to)}${/ \(\d+\)\.[^./]+$/.test(m.to) ? ' <span class="pl-flag likely">renamed: a file there has this name</span>' : ''}</span></div>`).join('')}
      </div>
      ${plan.length > shown.length ? `<div class="faint">…and ${fmtNum(plan.length - shown.length)} more. Download the change list to see them all.</div>` : ''}`
    : `<div class="card empty">Everything already matches this layout.</div>`}
    ${coversCard()}`;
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
  unplayable: { label: "Can't play", sub: 'Format or file the player can’t play', color: 'var(--err)' },
  'missing-tags': { label: 'Missing tags', sub: 'No title, artist, album or track #', color: 'var(--warn)' },
  duplicate: { label: 'Duplicates', sub: 'Same song stored twice', color: 'var(--info)' },
  'out-of-order': { label: 'Out of order', sub: 'File names sort differently from track numbers', color: 'var(--warn)' },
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
  const withIssue = new Set(state.issues.map((i) => i.track?.id));
  const fine = state.tracks.filter((t) => !withIssue.has(t.id)).length;
  return `
    <div class="head"><div><h1>Library health</h1>
      <div class="sub">${total ? `${fmtNum(total)} thing${total === 1 ? '' : 's'} to look at in ${fmtNum(state.tracks.length)} files. Fixes are written to the files on the player.` : `All ${fmtNum(state.tracks.length)} files look fine.`}</div></div>
      <div class="tools">${autoFixGroups().length ? `<button class="btn primary" data-action="fix-all">Fix all… (${fmtNum(autoFixGroups().reduce((s, g) => s + g.items.length, 0))})</button>` : ''}<button class="btn" data-action="batch-tags">Check tags online${flaggedForTagCheck().length ? ` (${flaggedForTagCheck().length})` : '…'}</button>
        <button class="btn" data-action="replaygain" title="Measure loudness so every song plays at the same level (GILB: Settings › Playback › ReplayGain)">ReplayGain${albumsNeedingRg().length ? ` (${albumsNeedingRg().length})` : '…'}</button></div></div>
    <div class="stats">${Object.entries(KINDS).map(([k, v]) => `
      <button class="stat${counts[k] ? '' : ' zero'}" data-issue-filter="${k}" aria-pressed="${state.issueFilter === k}" style="--kc:${v.color}">
        <div class="n">${fmtNum(counts[k] || 0)}</div><div class="l">${v.label}</div><div class="s">${v.sub}</div>
      </button>`).join('')}
      <div class="stat fine" style="--kc:var(--ok)"><div class="n">${fmtNum(fine)}</div><div class="l">Fine</div><div class="s">files that need nothing</div></div></div>
    ${state.issueFilter !== 'all' ? `<button class="back" data-issue-filter="all">← Show all issues</button>` : ''}
    ${rows.length || naming.length ? `<div class="table-wrap issues"><table>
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
      ? `<label class="sr-only" for="cfg">${state.cfgFile || state.fw.cfg} contents</label><textarea class="input" id="cfg" spellcheck="false">${esc(state.cfg)}</textarea>`
      : state.cfgOld
      ? `<div class="card empty">No <span class="mono">GILB.TXT</span> on this player. Your GILB keeps its settings in <span class="mono">GILB.CFG</span>, which browsers hide from web pages. Update GILB and start the player once: it renames the file to <span class="mono">GILB.TXT</span>. Then press Rescan.</div>`
      : `<div class="card empty">No <span class="mono">${state.cfgFile || state.fw.cfg}</span> in this folder. That’s expected for a test folder; it appears when you open the player itself.</div>`}
    ${state.fw.id === 'rechord' && state.cfg != null ? renderAutoEqCard() : ''}
    ${state.fw.id === 'rechord' && state.root ? renderClockCard() + renderSplashCard() : ''}`;
}

// ----- Headphone EQ from AutoEq (src/autoeq.js) -----
// pick: { entry, fixed: { raw, gains } | null, peq: { filters, rms, max, converted, dropped, orig } | null, name }
const aeq = { list: null, loading: null, query: '', pick: null, status: '' };

function aeqCustomFilters(gains) {
  return BANDS.map((fc, i) => ({ type: 'PK', fc, gain: gains[i], q: 1.41 }));
}

/** AutoEq's curve, the Headphone EQ file's and the Custom EQ's, flat offsets removed. */
function aeqPlot(p) {
  const W = 600, H = 200, L = 34, R = 8, T = 10, B = 22;
  const freqs = freqGrid(140);
  const x = (hz) => L + ((Math.log10(hz) - Math.log10(20)) / 3) * (W - L - R);
  const lines = [];
  const add = (cls, filters, label) => {
    const r = Array.from(response(filters, freqs));
    const m = r.reduce((s, v) => s + v, 0) / r.length;
    lines.push({ cls, label, r: r.map((v) => v - m) });
  };
  if (p?.peq) add('orig', p.peq.orig, 'AutoEq');
  if (p?.peq) add('file', p.peq.filters, 'Headphone EQ file');
  if (p?.fixed) add('cust', aeqCustomFilters(p.fixed.gains), 'Custom EQ');
  const top = Math.max(6, Math.ceil(Math.max(0, ...lines.flatMap((l) => l.r.map(Math.abs))) / 3) * 3);
  const y = (db) => T + ((top - db) / (2 * top)) * (H - T - B);
  const grid = [100, 1000, 10000].map((hz) => `<line class="g" x1="${x(hz)}" x2="${x(hz)}" y1="${T}" y2="${H - B}"/><text x="${x(hz)}" y="${H - 6}" text-anchor="middle">${hz >= 1000 ? `${hz / 1000}k` : hz}</text>`).join('')
    + [top, 0, -top].map((db) => `<line class="g${db ? '' : ' z'}" x1="${L}" x2="${W - R}" y1="${y(db)}" y2="${y(db)}"/><text x="${L - 6}" y="${y(db) + 4}" text-anchor="end">${db > 0 ? '+' : ''}${db}</text>`).join('');
  const paths = lines.map((l) => `<path class="${l.cls}" d="${l.r.map((v, i) => `${i ? 'L' : 'M'}${x(freqs[i]).toFixed(1)},${y(v).toFixed(1)}`).join('')}"/>`).join('');
  return `<svg class="aeq-plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="${p ? `EQ curves for ${esc(p.entry.name)}` : 'No headphones picked'}">${grid}${paths}</svg>
    <div class="aeq-legend">${lines.map((l) => `<span class="${l.cls}">${l.label}</span>`).join('')}</div>`;
}

function renderAutoEqCard() {
  const p = aeq.pick;
  return `
    <div class="card aeq">
      <div><b>Headphone EQ</b>
        <div class="faint" style="font-size:13px">Find your headphones or earphones and the player corrects them, from
          <a href="${AUTOEQ_SITE}" target="_blank" rel="noopener">AutoEq</a>'s measurements. GILB sets its own level so nothing clips, so it may play a little quieter.</div></div>
      <div class="aeq-grid">
        <div class="aeq-find">
          <label class="sr-only" for="aeq-q">Search headphones</label>
          <input class="input" id="aeq-q" type="search" placeholder="${aeq.list ? `Search ${fmtNum(aeq.list.length)} headphones…` : 'Search headphones, e.g. HD 650'}" value="${esc(aeq.query)}" autocomplete="off" spellcheck="false">
          <div class="aeq-results" id="aeq-results" role="listbox" aria-label="Headphones"></div>
        </div>
        <div class="aeq-show" id="aeq-show">${aeqShow(p)}</div>
      </div>
      <div class="aeq-files" id="aeq-files"></div>
    </div>`;
}

/** The files in GILB/EQ, the one in use marked, each with Use and Delete. */
async function aeqFiles() {
  let dir = null;
  try { dir = await getDir(state.root, EQ_DIR); } catch { /* no folder yet */ }
  const names = [];
  if (dir) for await (const [n, h] of dir.entries()) if (h.kind === 'file' && /\.txt$/i.test(n)) names.push(n.slice(0, -4));
  names.sort((a, b) => a.localeCompare(b));
  return { dir, names };
}

async function aeqRenderFiles() {
  const box = document.getElementById('aeq-files');
  if (!box) return;
  const { names } = await aeqFiles();
  const cur = cfgEqFile(state.cfg).toLowerCase();
  box.innerHTML = `
    <div class="aeq-files-head"><b>On the player</b> <span class="mono faint">${EQ_DIR}</span>
      <span class="faint">${names.length ? `${names.length} file${names.length === 1 ? '' : 's'}${names.length > EQ_LIST_MAX ? `: the player's menu lists only ${EQ_LIST_MAX}` : ''}` : ''}</span></div>
    ${names.length ? `<div class="aeq-flist">${names.map((n, i) => {
      const inUse = n.toLowerCase() === cur;
      return `<div class="aeq-frow${i >= EQ_LIST_MAX ? ' over' : ''}">
        <span class="aeq-fname">${esc(n)}${inUse ? ' <span class="aeq-inuse">in use</span>' : ''}</span>
        ${inUse ? '' : `<button type="button" class="btn small" data-aeq-use="${esc(n)}">Use</button>`}
        <button type="button" class="btn small danger" data-aeq-del="${esc(n)}" aria-label="Delete ${esc(n)}">Delete</button>
      </div>`;
    }).join('')}</div>` : '<div class="faint" style="font-size:13px">No Headphone EQ files yet. Pick headphones above and save one.</div>'}`;
}

function aeqShow(p) {
  if (!p) return `<div class="label">Nothing picked yet</div>${aeqPlot(null)}<div class="faint" id="aeq-status" style="font-size:13px;min-height:1em">${esc(aeq.status)}</div>`;
  const e = p.entry;
  const peq = p.peq;
  return `
    <div class="label">${esc(e.name)}</div>
    ${aeqPlot(p)}
    <div class="faint" style="font-size:12px">Measured by ${esc(e.source)} (${esc(e.rig)}). <a href="${pageUrl(e)}" target="_blank" rel="noopener">AutoEq's page</a></div>
    <div class="aeq-opt">
      <div><b>Headphone EQ file</b> <span class="badge">needs the next GILB</span>
        <div class="faint">${peq
          ? `${peq.removed ? `AutoEq's ${peq.from} filters refitted as ${peq.filters.length} peaks` : `AutoEq's own ${peq.filters.length} filters`}${peq.converted ? `, its bass and treble shelves turned into peaks the player runs` : ''}: within ${peq.max.toFixed(1)} dB of AutoEq's curve. ${EQ_FILTERS_DEFAULT} at most, so 24-bit/192 kHz tracks keep the EQ (with more, the player turns it off on them). Saved as <span class="mono">${EQ_DIR}/${esc(p.name)}.txt</span>; the player's EQ is set to Headphone, and its EQ menu lists up to ${EQ_LIST_MAX} of these files.`
          : 'AutoEq has no parametric EQ for this one.'}</div></div>
      ${peq ? `<div class="aeq-row">
        <label class="aeq-name"><span class="sr-only">File name</span><input class="input" id="aeq-name" value="${esc(p.name)}" maxlength="${EQ_NAME_MAX}" spellcheck="false"></label>
        <button type="button" class="btn primary" id="aeq-file">Save to player</button></div>` : ''}
    </div>
    <div class="aeq-opt">
      <div><b>Custom EQ</b> <span class="faint">works with today's GILB</span>
        <div class="faint">${p.fixed
          ? `AutoEq's 10-band version, on the same bands as the player's Custom EQ, rounded to whole dB${peq ? `: within ${p.fixed.max.toFixed(1)} dB of AutoEq's curve` : ''}.`
          : 'AutoEq has no 10-band EQ for this one.'}</div></div>
      ${p.fixed ? `<div><button type="button" class="btn" id="aeq-apply">Use as Custom EQ</button></div>` : ''}
    </div>
    <div class="faint" id="aeq-status" style="font-size:13px;min-height:1em">${esc(aeq.status)}</div>`;
}

async function aeqLoadIndex() {
  if (aeq.list) return aeq.list;
  aeq.loading ||= fetch(`${AUTOEQ_BASE}README.md`).then((r) => {
    if (!r.ok) throw new Error(`AutoEq answered ${r.status}`);
    return r.text();
  }).then((t) => { aeq.list = parseIndex(t); return aeq.list; })
    .catch((e) => { aeq.loading = null; throw e; });
  return aeq.loading;
}

async function aeqGet(url) {
  const r = await fetch(url);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`AutoEq answered ${r.status}`);
  return r.text();
}

function setupAutoEq() {
  const q = document.getElementById('aeq-q');
  if (!q) return;
  const box = document.getElementById('aeq-results');
  const status = (t) => { aeq.status = t; const s = document.getElementById('aeq-status'); if (s) s.textContent = t; };
  const show = () => {
    if (!aeq.query.trim()) { box.innerHTML = ''; return; }
    if (!aeq.list) { box.innerHTML = '<div class="faint aeq-note">Loading AutoEq’s list…</div>'; return; }
    const hits = searchIndex(aeq.list, aeq.query, 40);
    box.innerHTML = hits.length
      ? hits.map((e) => `<button type="button" class="aeq-hit" role="option" data-aeq="${aeq.list.indexOf(e)}" aria-selected="${aeq.pick?.entry === e}">
          <span>${esc(e.name)}</span><span class="faint">${esc(e.source)} · ${esc(e.rig)}</span></button>`).join('')
      : '<div class="faint aeq-note">No headphones by that name in AutoEq’s list.</div>';
  };
  const load = () => aeqLoadIndex().then(() => {
    q.placeholder = `Search ${fmtNum(aeq.list.length)} headphones…`;
    show();
  }).catch((e) => status(`Couldn't load AutoEq's list: ${e.message}`));
  const redraw = () => {
    document.getElementById('aeq-show').innerHTML = aeqShow(aeq.pick);
    wire();
  };
  q.addEventListener('focus', load, { once: true });
  q.addEventListener('input', () => { aeq.query = q.value; show(); if (!aeq.list) load(); });
  if (aeq.query) load();
  box.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-aeq]');
    if (!b) return;
    const entry = aeq.list[Number(b.dataset.aeq)];
    box.querySelectorAll('[data-aeq]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    status(`Getting ${entry.name}…`);
    try {
      const [fixedText, peqText] = await Promise.all([aeqGet(fixedBandUrl(entry)), aeqGet(parametricUrl(entry))]);
      if (!fixedText && !peqText) throw new Error('AutoEq has no EQ files for this one');
      let peq = null, fixed = null;
      if (peqText) {
        const orig = parseParametric(peqText).filters;
        const conv = toPeakingOnly(orig);
        if (conv.filters.length > EQ_FILTERS_DEFAULT) {
          status(`Fitting ${entry.name} to ${EQ_FILTERS_DEFAULT} filters…`);
          await new Promise((r) => setTimeout(r, 30));   // let the status paint: the fit takes about a second
        }
        peq = { ...conv, ...fewerFilters(conv.filters, orig), from: orig.length, orig };
      }
      if (fixedText) {
        const { gains: raw } = parseFixedBand(fixedText);
        fixed = { raw, gains: toPlayerGains(raw), max: 0 };
        if (peq) fixed.max = curveError(response(peq.orig), response(aeqCustomFilters(fixed.gains))).max;
      }
      aeq.pick = { entry, fixed, peq, name: eqFileName(entry.name) };
      aeq.status = fixed && fixed.raw.some((g) => Math.abs(g) > GAIN_MAX + 0.5) ? `Some Custom EQ bands go past ±${GAIN_MAX} dB; the player stops at ${GAIN_MAX}.` : '';
    } catch (e) {
      status(`Couldn't get ${entry.name}: ${e.message}`);
      return;
    }
    redraw();
  });
  const save = async (text, what) => {
    if (!(await needWrite())) return false;
    try {
      const h = await state.root.getFileHandle(state.cfgFile || state.fw.cfg);
      await writeFileData(h, text);
      state.cfg = text;
      const ta = document.getElementById('cfg');
      if (ta) ta.value = text;
      status(`Saved: ${what}${/[.:]$/.test(what) ? '' : '.'}`);
      return true;
    } catch (e) {
      status(`Couldn't save: ${e.message}`);
      return false;
    }
  };
  const cfgNow = () => document.getElementById('cfg')?.value ?? state.cfg;
  function wire() {
    document.getElementById('aeq-apply')?.addEventListener('click', async () => {
      const p = aeq.pick;
      if (await save(setCfgEq(cfgNow(), p.fixed.gains), `Custom EQ set for ${p.entry.name}`)) {
        toast(`EQ set for ${p.entry.name}. Eject the player: it reads the new settings when it leaves USB mode.`, 7000);
      }
      aeqRenderFiles();
    });
    const nameIn = document.getElementById('aeq-name');
    nameIn?.addEventListener('change', () => { aeq.pick.name = eqFileName(nameIn.value); nameIn.value = aeq.pick.name; });
    document.getElementById('aeq-file')?.addEventListener('click', async () => {
      const p = aeq.pick;
      p.name = eqFileName(nameIn.value);
      nameIn.value = p.name;
      if (!(await needWrite())) return;
      let count = 0;
      try {
        const dir = await getDir(state.root, EQ_DIR, true);
        await writeFileData(await dir.getFileHandle(`${p.name}.txt`, { create: true }), eqFileText(p.entry, p.peq.filters, preampFor(p.peq.filters)));
        for await (const [n, h] of dir.entries()) if (h.kind === 'file' && /\.txt$/i.test(n)) count++;
      } catch (e) {
        status(`Couldn't write ${EQ_DIR}/${p.name}.txt: ${e.message}`);
        return;
      }
      const many = count > EQ_LIST_MAX
        ? ` ${EQ_DIR} now holds ${count} files, and the player lists only ${EQ_LIST_MAX}: delete the ones you don't use.`
        : '';
      if (await save(setCfgHeadphone(cfgNow(), p.name), `${EQ_DIR}/${p.name}.txt, EQ set to Headphone.${many}`)) {
        toast(`Saved ${p.name}. A GILB with Headphone EQ picks it up when you eject the player.${many}`, many ? 10000 : 7000);
      }
      aeqRenderFiles();
    });
  }
  wire();
  aeqRenderFiles();
  document.getElementById('aeq-files').addEventListener('click', async (ev) => {
    const use = ev.target.closest('[data-aeq-use]')?.dataset.aeqUse;
    const del = ev.target.closest('[data-aeq-del]')?.dataset.aeqDel;
    if (use) {
      if (await save(setCfgHeadphone(cfgNow(), use), `EQ set to Headphone: ${use}`)) toast(`EQ set to ${use}. Eject the player to use it.`);
      return aeqRenderFiles();
    }
    if (!del) return;
    const inUse = cfgEqFile(cfgNow()).toLowerCase() === del.toLowerCase();
    if (!confirm(`Delete ${EQ_DIR}/${del}.txt from the player?${inUse ? ' It’s the EQ in use, so the player’s EQ is turned off.' : ''} This can’t be undone.`)) return;
    if (!(await needWrite())) return;
    try {
      const { dir } = await aeqFiles();
      await dir.removeEntry(`${del}.txt`);
    } catch (e) {
      status(`Couldn't delete ${del}.txt: ${e.message}`);
      return;
    }
    if (inUse) await save(setCfgEqOff(cfgNow()), `deleted ${del}.txt, EQ turned off`);
    else status(`Deleted ${EQ_DIR}/${del}.txt.`);
    aeqRenderFiles();
  });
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
let splashPick = null;           // { file, mode, bytes, width, height, ani? }: a picture chosen, not saved yet
                                 // (ani: { frames, ms } for an animated GIF; bytes its first frame)
let splashAnim = 0;              // the preview's animation: a new number stops the old one
let splashMode = 'fill';         // fill (crop to the screen) or fit (black bars)

function renderSplashCard() {
  const mode = splashMode;
  return `
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <div><b>Boot splash</b>
        <div class="faint" style="font-size:13px">A picture GILB shows while it starts (until about 0.4 s after you switch it on), or an
          animated GIF it plays once (at most ${ANI_MS / 1000} s; any key skips it).
          Saved as <span class="mono">${SPLASH_DIR}/${SPLASH_NAME}</span> or <span class="mono">${SPLASH_DIR}/${ANI_NAME}</span> on the player;
          without one GILB shows its name and build date.</div></div>
      <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start">
        <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
          <span class="faint" style="font-size:12px" id="sp-label">On the player now</span>
          <canvas id="sp-canvas" width="${SPLASH_W}" height="${SPLASH_H}" style="width:${SPLASH_W}px;max-width:100%;border-radius:8px;background:#000" aria-label="Boot splash preview"></canvas>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;min-width:220px;flex:1">
          <div id="sp-drop" class="dropzone" tabindex="0" role="button">
            <b>Drop a picture here, paste one (Ctrl+V), or click to choose</b>
            <div class="faint" style="font-size:13px">Any size: JPEG, PNG, WebP or an animated GIF. The preview shows it as the player will (its 16-bit colour).</div>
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
  const animate = (frames) => {  // the frames in a loop, a second's pause between runs, until something else is shown
    const me = ++splashAnim;
    let i = 0;
    const step = () => {
      if (me !== splashAnim || !cv.isConnected) return;
      show(frames[i].bytes);
      const ms = frames[i].ms;
      i = (i + 1) % frames.length;
      setTimeout(step, i ? ms : ms + 1000);
    };
    step();
  };
  const stop = () => { splashAnim++; };
  const textSplash = () => {     // what GILB shows without a picture
    stop();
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
    const a = splashPick.ani;
    if (a) animate(a.frames);
    else { stop(); show(splashPick.bytes); }
    $('sp-label').textContent = 'Preview (not saved yet)';
    $('sp-save').disabled = false;
    status(`${splashPick.width} × ${splashPick.height}${splashPick.mode === 'fill' &&
      Math.abs(splashPick.width / splashPick.height - SPLASH_W / SPLASH_H) > 0.01 ? ', cropped to the screen' : ''}${a
      ? `; animated, ${(a.ms / 1000).toFixed(1)} s${a.ms > ANI_MS ? `: the player plays the first ${ANI_MS / 1000} s` : ''}` : ''}.`);
  };

  // what the player has now: SPLASH.ANI first (the player plays it before SPLASH.RGB)
  let onPlayer = false, aniOnPlayer = false;
  try {
    const d = await getDir(state.root, SPLASH_DIR);
    const frames = unpackAni(new Uint8Array(await (await (await d.getFileHandle(ANI_NAME)).getFile()).arrayBuffer()));
    onPlayer = aniOnPlayer = true;
    if (!splashPick) {
      if (frames) {
        animate(frames);
        $('sp-label').textContent = 'On the player now (animated)';
      } else {
        textSplash();
        status(`${ANI_NAME} isn’t one the player can play: it ignores it.`);
      }
    }
  } catch { /* none */ }
  if (!aniOnPlayer) try {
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
      const gif = file.type === 'image/gif' ? await renderSplashGif(file, mode) : null;
      splashPick = gif ? { file, mode, bytes: gif.frames[0].bytes, width: gif.width, height: gif.height, ani: gif }
        : { file, mode, ...(await renderSplash(file, mode)) };
    } catch {
      return status('Couldn’t read that picture. Try a JPEG or PNG.');
    }
    preview();
  }
  const drop = $('sp-drop');
  drop.addEventListener('click', () => $('sp-file').click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('sp-file').click(); } });
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer?.files?.[0]); });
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
      // the picture, or an animation's first frame: what a GILB without SPLASH.ANI (before 705ef72) shows
      await writeFileData(await d.getFileHandle(SPLASH_NAME, { create: true }), splashPick.bytes);
      if (splashPick.ani) await writeFileData(await d.getFileHandle(ANI_NAME, { create: true }), packAni(splashPick.ani.frames));
      else await d.removeEntry(ANI_NAME).catch(() => {});   // (the player would play an animation before a picture)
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
    if (!confirm(`Remove the boot splash from the player? GILB goes back to its text splash.`)) return;
    if (!(await needWrite())) return;
    try {
      const d = await getDir(state.root, SPLASH_DIR);
      let gone = 0;
      for (const n of [SPLASH_NAME, ANI_NAME]) gone += await d.removeEntry(n).then(() => 1, () => 0);
      if (!gone) throw new Error('it isn’t there');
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

// ----- Themes: moved to GILB's Land (its own site, 2026-12-01) -----
function renderThemesMoved() {
  return `
    <div class="head"><div><h1>Themes</h1>
      <div class="sub">GILB’s themes and layouts have their own site now.</div></div></div>
    <div class="card" style="display:flex;flex-direction:column;gap:12px;max-width:640px">
      <h2>Themes and layouts are now at GILB’s Land</h2>
      <p style="margin:0">Make a colour theme and the layout that goes with it in one editor, see them as the player shows them,
        and save both to the player in one go: it switches to them by itself after you eject.</p>
      <p style="margin:0"><a class="btn primary" href="${GILBS_LAND}" target="_blank" rel="noopener" style="text-decoration:none;align-self:flex-start">Open GILB’s Land ↗</a></p>
      <p class="faint" style="margin:0;font-size:13px">Themes you made here are still on your player: GILB’s Land’s Start step lists them.</p>
    </div>`;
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
  setupSplash();
  setupAutoEq();
  setupPlaylistEditor();
  document.body.classList.toggle('has-drawer', !!document.querySelector('.drawer'));
  if (state.drawerEnter) { state.drawerEnter = false; document.querySelector('.drawer .close')?.focus(); }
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
  document.getElementById('undo-file')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) undoFromList(f);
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
          if (!el.querySelector('img')) el.insertAdjacentHTML('afterbegin', `<img class="fade" src="${url}" alt="" onload="this.classList.add('in')">`);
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
  if (d.accentSet) return setAccent(d.accentSet);
  if (d.fw) {
    if (d.fw === state.fw.id) return;
    setFirmware(d.fw);
    state.cfg = await readCfg(state.root);
    recompute();
    render();
    return toast(`Set up for ${state.fw.name}.`);
  }
  if (d.view) {
    state.view = d.view; state.album = null;
    // The new section fades in and rises (style.css), where the browser can.
    if (document.startViewTransition && !document.hidden && !reduceMotion()) {
      const vt = document.startViewTransition(render);
      vt.ready.catch(() => {});   // skipped (a hidden tab, a quick second click): the page still changes
      return;
    }
    return render();
  }
  if (d.filter) { state.filter = d.filter; return render(); }
  if (d.issueFilter) { state.issueFilter = state.issueFilter === d.issueFilter ? 'all' : d.issueFilter; return render(); }
  if (d.album) { state.album = d.album; state.drawerEnter = true; return render(); }
  if (d.action === 'back') { const k = state.album; state.album = null; render(); return document.querySelector(`[data-album="${CSS.escape(k || '')}"]`)?.focus(); }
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
  if (d.action === 'fix-all') return openFixAll();
  if (d.action === 'replaygain') return openReplayGainDialog(state.albums, 'all albums');
  if (d.action === 'set-clock') return setPlayerClock();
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
  if (d.action === 'undo-plan') return document.getElementById('undo-file')?.click();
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

/**
 * Undo an earlier Organize from its change list: each file goes back where the list says it was,
 * through the same steps as Apply (pictures and covers along, empty folders removed, playlists updated).
 */
async function undoFromList(file) {
  const r = undoMoves(await file.text(), state.tracks);
  if (r.bad) return toast(`“${file.name}” isn’t a change list: Organize’s “Download change list” saves one.`, 6000);
  const skipped = [r.gone && `${fmtNum(r.gone)} no longer where the list put ${r.gone === 1 ? 'it' : 'them'}`,
    r.blocked && `${fmtNum(r.blocked)} whose old place is taken`].filter(Boolean).join(', ');
  if (!r.plan.length) return toast(`Nothing to put back${skipped ? `: ${skipped}` : ''}.`, 6000);
  if (!confirm(`Put ${fmtNum(r.plan.length)} file${r.plan.length === 1 ? '' : 's'} back where ${r.plan.length === 1 ? 'it was' : 'they were'} in “${state.root.name}”?${skipped ? ` (Skipped: ${skipped}.)` : ''}`)) return;
  await applyOrganize(null, r.plan);
}

async function applyOrganize(btn, undo = null) {
  const plan = undo || currentPlan();
  if (!plan.length) return;
  if (!undo && !confirm(`Move or rename ${plan.length} files in “${state.root.name}”? Download the change list first if you want a record.`)) return;
  if (!(await needWrite())) return;
  state.busy = true;
  if (btn) btn.disabled = true;
  const bar = document.getElementById('apply-progress');
  if (bar) bar.hidden = false;
  const before = state.tracks;
  const { done, failed } = await applyPlan(state.root, plan, (n, total) => { if (bar) bar.firstElementChild.style.width = `${(n / total) * 100}%`; });
  const moves = new Map(done.map((m) => [m.from, m.to]));
  // An album's pictures (cover.jpg and the like) go with its music, whatever the firmware: before
  // empty folders are removed, and before GILB covers are made, which are drawn from them.
  let pres = { copied: 0, cleared: 0, kept: [] };
  if (done.length) {
    try { pres = await applyPicturePlan(state.root, picturePlan(done, before, state.pictures)); } catch (e) { console.error('pictures', e); }
  }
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
  const picNote = pres.copied ? `, ${pres.copied} picture${pres.copied === 1 ? '' : 's'} moved with ${pres.copied === 1 ? 'its album' : 'their albums'}` : '';
  const keptNote = pres.kept.length ? ` A picture stayed in ${pres.kept[0]}${pres.kept.length > 1 ? ` and ${pres.kept.length - 1} more` : ''}: the new folder already has a different one with that name.` : '';
  toast(`${undo ? 'Put back' : 'Moved'} ${done.length} file${done.length === 1 ? '' : 's'}${picNote}${coverNote}${removed ? `, removed ${removed} empty folder${removed === 1 ? '' : 's'}` : ''}${updated ? `, updated ${updated} playlist file${updated === 1 ? '' : 's'}` : ''}${failed.length ? `. ${failed.length} failed: ${failed[0].error}` : '.'}${keptNote}`, 6000);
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

/** The health fixes that need no choices, grouped for "Fix all". */
function autoFixGroups() {
  const tagFix = (type) => state.naming.filter((n) => n.type === type && n.album.tracks.some(taggable));
  const renames = tagFix('split');
  const editions = tagFix('edition');
  const files = (list) => {
    const n = list.reduce((s, x) => s + x.album.tracks.filter(taggable).length, 0);
    return `${fmtNum(n)} file${n === 1 ? '’s' : 's’'}`;
  };
  const reorder = state.issues.filter((i) => i.kind === 'out-of-order' && !i.tagCheck && i.to && i.to !== i.track.path);
  const aside = state.issues.filter((i) => i.kind === 'unplayable' && !playable(i.track));
  const dupes = state.issues.filter((i) => i.kind === 'duplicate');
  const leftovers = state.naming.filter((n) => n.type === 'leftover');
  return [
    { id: 'rename', on: true, items: renames, label: `Rename ${renames.length} album${renames.length === 1 ? '' : 's'} to their main name`, sub: `joins albums split under two names (${files(renames)} album tag)`, list: renames.map((n) => `${n.album.title}  →  ${n.target}`) },
    { id: 'editions', on: false, items: editions, label: `Drop the edition note from ${editions.length} album name${editions.length === 1 ? '' : 's'}`, sub: `optional, e.g. “(Deluxe Edition)” (${files(editions)} album tag)`, list: editions.map((n) => `${n.album.title}  →  ${n.target}`) },
    { id: 'reorder', on: true, items: reorder, label: `Rename ${reorder.length} file${reorder.length === 1 ? '' : 's'} to match track numbers`, sub: 'so they play in order' },
    { id: 'aside', on: true, items: aside, label: `Move ${aside.length} unplayable file${aside.length === 1 ? '' : 's'} to _Unsupported`, sub: 'nothing is deleted' },
    { id: 'dupes', on: false, danger: true, items: dupes, label: `Delete ${dupes.length} duplicate cop${dupes.length === 1 ? 'y' : 'ies'}`, sub: 'the other copy of each song stays', list: dupes.map((i) => `${i.track.path}  (keeps ${i.other.path})`) },
    { id: 'leftovers', on: false, danger: true, items: leftovers, label: `Delete ${leftovers.length} leftover folder${leftovers.length === 1 ? '' : 's'}`, sub: 'folders with no music left in them', list: leftovers.map((n) => `${n.path}  (${n.files.length} file${n.files.length === 1 ? '' : 's'})`) },
  ].filter((g) => g.items.length);
}

function openFixAll() {
  const groups = autoFixGroups();
  const manual = {
    tags: state.issues.filter((i) => i.kind === 'missing-tags').length,
    online: state.naming.filter((n) => n.type === 'compilation' || n.type === 'releases').length + state.issues.filter((i) => i.kind === 'out-of-order' && i.tagCheck).length,
    organize: state.naming.filter((n) => n.type === 'unorganized').length,
  };
  const left = [
    manual.online && `${manual.online} need Check tags online`,
    manual.organize && `${manual.organize} need Organize folders`,
    manual.tags && `${manual.tags} need their tags typed in`,
  ].filter(Boolean);
  dialog.classList.remove('wide');
  dialog.onclose = null;
  dialog.onpaste = null;
  dialog.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:14px;min-width:0">
      <h2 id="tag-dialog-title">Fix all</h2>
      ${groups.length ? `<div class="fixall">${groups.map((g) => `
        <label class="fa-row${g.danger ? ' danger' : ''}"><input type="checkbox" data-fa="${g.id}"${g.on ? ' checked' : ''}>
          <span><b>${esc(g.label)}</b><span class="faint">${esc(g.sub)}</span>
          ${g.list ? `<details><summary class="faint">Show which</summary><div class="mono fa-list">${g.list.slice(0, 200).map(esc).join('<br>')}${g.list.length > 200 ? `<br>…and ${g.list.length - 200} more` : ''}</div></details>` : ''}</span></label>`).join('')}</div>`
      : '<div>Nothing here can be fixed automatically.</div>'}
      ${left.length ? `<div class="faint" style="font-size:13px">Not covered here: ${left.join(', ')}. Their buttons stay in the list.</div>` : ''}
      <div class="progress" id="fa-progress" hidden><div style="width:0%"></div></div>
      <div class="faint" id="fa-status" style="font-size:13px"></div>
      <div class="actions">
        <button type="button" class="btn" id="fa-cancel">Cancel</button>
        <button type="button" class="btn primary" id="fa-go"${groups.length ? '' : ' disabled'}>Fix</button>
      </div>
    </div>`;
  const q = (s) => dialog.querySelector(s);
  const picked = () => groups.filter((g) => q(`[data-fa="${g.id}"]`).checked);
  const update = () => {
    const n = picked().reduce((s, g) => s + g.items.length, 0);
    q('#fa-go').disabled = !n;
    q('#fa-go').textContent = n ? `Fix ${fmtNum(n)}` : 'Fix';
  };
  dialog.querySelectorAll('[data-fa]').forEach((c) => c.addEventListener('change', update));
  update();
  q('#fa-cancel').onclick = () => dialog.close();
  q('#fa-go').onclick = async () => {
    const use = new Set(picked().map((g) => g.id));
    const del = groups.filter((g) => g.danger && use.has(g.id));
    if (del.length && !confirm(`${del.map((g) => g.label).join(' and ')}? This can’t be undone.`)) return;
    if (!(await needWrite())) return;
    dialog.querySelectorAll('input, button').forEach((el) => { el.disabled = true; });
    q('#fa-progress').hidden = false;
    const res = await runFixAll(groups.filter((g) => use.has(g.id)), (done, total, what) => {
      q('#fa-progress').firstElementChild.style.width = `${Math.round((done / total) * 100)}%`;
      q('#fa-status').textContent = what;
    });
    dialog.close();
    await scan(state.root);
    const parts = [
      res.renamed && `${res.renamed} album${res.renamed === 1 ? '' : 's'} renamed`,
      res.moved && `${res.moved} file${res.moved === 1 ? '' : 's'} moved or renamed`,
      res.deleted && `${res.deleted} cop${res.deleted === 1 ? 'y' : 'ies'} deleted`,
      res.folders && `${res.folders} folder${res.folders === 1 ? '' : 's'} deleted`,
    ].filter(Boolean);
    toast(`${parts.join(', ') || 'Nothing changed'}${res.failed.length ? `. ${res.failed.length} failed (see console)` : '.'}${res.renamed ? ' Run Organize folders to merge the renamed albums.' : ''}`, 8000);
    if (res.failed.length) console.error('fix all failed', res.failed);
  };
  dialog.showModal();
}

/** Runs the picked groups: deletes first, then tag writes, then moves (moves change handles). */
async function runFixAll(groups, onStep) {
  const by = Object.fromEntries(groups.map((g) => [g.id, g.items]));
  const res = { renamed: 0, moved: 0, deleted: 0, folders: 0, failed: [] };
  const gone = new Set();   // paths deleted in this run
  const total = (by.dupes?.length || 0) + (by.rename?.length || 0) + (by.editions?.length || 0) + (by.reorder?.length || 0) + (by.aside?.length || 0) + (by.leftovers?.length || 0);
  let n = 0;
  const step = (what) => onStep(++n, total, what);
  for (const i of by.dupes || []) {
    const t = i.track;
    try {
      if (!gone.has(t.path) && !gone.has(i.other.path)) { await t.parent.removeEntry(t.name); gone.add(t.path); res.deleted++; }
    } catch (e) { res.failed.push({ path: t.path, error: e.message }); }
    step(`Deleting ${t.name}`);
  }
  for (const nm of [...(by.rename || []), ...(by.editions || [])]) {
    let ok = 0;
    for (const t of nm.album.tracks.filter(taggable)) {
      if (gone.has(t.path)) continue;
      try {
        await writeFileData(t.handle, await writeTags(await t.handle.getFile(), { album: nm.target }));
        ok++;
      } catch (e) { res.failed.push({ path: t.path, error: e.message }); }
    }
    if (ok) res.renamed++;
    step(`Renaming ${nm.album.title}`);
  }
  const plan = [
    ...(by.reorder || []).map((i) => ({ track: i.track, from: i.track.path, to: i.to })),
    ...(by.aside || []).map((i) => ({ track: i.track, from: i.track.path, to: `_Unsupported/${i.track.name}` })),
  ].filter((m) => !gone.has(m.from));
  if (plan.length) {
    const base = n;
    const { done, failed } = await applyPlan(state.root, plan, (k) => onStep(base + k, total, 'Moving files'));
    n = base + plan.length;
    res.moved = done.length;
    res.failed.push(...failed.map((f) => ({ path: f.from, error: f.error })));
  }
  for (const l of by.leftovers || []) {
    try {
      const slash = l.path.lastIndexOf('/');
      const parent = await getDir(state.root, slash >= 0 ? l.path.slice(0, slash) : '');
      await parent.removeEntry(l.path.slice(slash + 1), { recursive: true });
      res.folders++;
    } catch (e) { res.failed.push({ path: l.path, error: e.message }); }
    step(`Deleting ${l.path}`);
  }
  return res;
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
