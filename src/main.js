import { updateBuffer } from 'music-metadata';
import {
  PLAYABLE_EXT, extOf, stemOf, groupAlbums, detectIssues, planMoves, buildPath,
  formatBytes, formatDuration, formatLabel, sanitizeSegment,
} from './rules.js';
import { walk, applyPlan, removeEmptyDirs, readTextFile, writeFileData, ensureWritePermission, moveFile, getDir } from './fsops.js';
import { readAll, readTrack, loadCover } from './scan.js';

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
  view: 'albums',
  album: null,
  query: '',
  filter: 'all',
  issueFilter: 'all',
  pattern: localStorage.getItem('echo.pattern') || PRESETS[0].pattern,
  moveUnsupported: true,
  cleanEmpty: true,
  busy: false,
  cfg: null,
};
const covers = new Map(); // album key -> object URL | null

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const supported = 'showDirectoryPicker' in window;
const isBrave = !!navigator.brave;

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
  state.issues = detectIssues(state.tracks);
}

async function scan(root) {
  state.root = root;
  state.busy = true;
  renderScanning('Finding music files…', 0);
  const entries = await walk(root, (n) => renderScanning(`Found ${n} files…`, 0));
  renderScanning(`Reading tags from ${entries.length} files…`, 0);
  state.tracks = await readAll(entries, (done, total) => renderScanning(`Reading tags… ${done} of ${total}`, done / total));
  state.cfg = await readTextFile(root, 'RECHO.CFG');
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
  const views = { albums: renderAlbums, organize: renderOrganize, health: renderHealth, settings: renderSettings };
  app.innerHTML = shell((views[state.view] || renderAlbums)());
  afterRender();
}

function renderConnect() {
  app.innerHTML = `
  <div class="connect">
    <header class="topbar"><div class="brand"><span class="logo">${ICON_MUSIC}</span>Echo Library</div></header>
    <main class="hero">
      <div class="hero-copy">
        <p class="eyebrow">For Snowsky Echo Mini · RECHO firmware</p>
        <h1>See your whole library. Then tidy it in minutes.</h1>
        <p class="lead">Open your player (or any music folder) and get albums, tags and folders laid out visually. Files are read on this computer and never uploaded.</p>
        ${supported ? `
          <div class="tools"><button class="btn primary" data-action="pick">Open Echo Mini or a music folder</button></div>
        ` : `
          <div class="warn">${isBrave
            ? 'Brave turns this feature off by default. Enable <span class="mono">brave://flags/#file-system-access-api</span>, restart Brave, then reload this page. Or use Chrome or Edge.'
            : 'This browser can’t open folders. Use Chrome or Edge on a computer.'}</div>`}
        <p class="faint" style="margin:0;font-size:13px">Testing? Point it at a <b>copy</b> of a music folder first.</p>
      </div>
      <div class="card" style="flex:1 1 360px;max-width:420px;display:flex;flex-direction:column;gap:18px">
        <h2>How it works</h2>
        <ol class="steps">
          <li><span class="n">1</span><span>Connect the Echo Mini by USB in <b>Disk</b> mode. Or skip this and use a folder on your PC.</span></li>
          <li><span class="n">2</span><span>Click <b>Open</b> and pick the drive or folder.</span></li>
          <li><span class="n">3</span><span>Browse, fix tags, and organize. Nothing changes until you press Apply or Save.</span></li>
        </ol>
        <div class="note">The microSD card isn’t visible over USB on RECHO. Use a card reader to organize it.</div>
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
    ['organize', 'Organize folders'],
    ['health', 'Library health', state.issues.length],
    ['settings', 'Player settings'],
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
          <td>${PLAYABLE_EXT.has(extOf(t.name)) ? `<button class="btn small" data-edit="${t.id}">Edit tags</button>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    <div class="tools"><button class="btn" data-edit-album="${esc(a.key)}">Edit album tags for all tracks</button></div>`;
}

// ----- Organize -----
function currentPlan() {
  return planMoves(state.tracks, state.pattern, { unsupportedDir: state.moveUnsupported ? '_Unsupported' : null });
}

function renderOrganize() {
  const plan = currentPlan();
  const shown = plan.slice(0, 400);
  const sample = state.tracks.find((t) => PLAYABLE_EXT.has(extOf(t.name)));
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
      </div>
    </div>
    ${plan.length ? `
      <div class="table-wrap"><table>
        <thead><tr><th>Now</th><th>After</th></tr></thead>
        <tbody>${shown.map((m) => `<tr><td class="path">${esc(m.from)}</td><td class="path to">${esc(m.to)}</td></tr>`).join('')}</tbody>
      </table></div>
      ${plan.length > shown.length ? `<div class="faint">…and ${plan.length - shown.length} more. Download the change list to see them all.</div>` : ''}
      <div class="applybar">
        <div><b>${plan.length} file${plan.length === 1 ? '' : 's'} will move or be renamed</b>
          <div class="muted" style="font-size:13px">Only music files move. The player’s resume point may reset afterwards.</div></div>
        <div class="tools">
          <button class="btn" data-action="export-plan">Download change list</button>
          <button class="btn primary" data-action="apply" ${state.busy ? 'disabled' : ''}>Apply changes</button>
        </div>
      </div>
      <div class="progress" id="apply-progress" hidden><div></div></div>`
    : `<div class="card empty">Everything already matches this pattern. 🎉</div>`}`;
}

// ----- Health -----
const KINDS = {
  unplayable: { label: "Can't play", sub: 'Format or file RECHO can’t play', color: 'var(--bad)' },
  'missing-tags': { label: 'Missing tags', sub: 'No title, artist, album or track #', color: 'var(--accent)' },
  duplicate: { label: 'Duplicates', sub: 'Same song stored twice', color: 'var(--info)' },
  'out-of-order': { label: 'Out of order', sub: 'File names sort differently from track numbers', color: 'var(--accent)' },
};

function renderHealth() {
  const counts = {};
  for (const i of state.issues) counts[i.kind] = (counts[i.kind] || 0) + 1;
  const rows = state.issues.filter((i) => state.issueFilter === 'all' || i.kind === state.issueFilter);
  const action = (i, idx) => {
    if (i.kind === 'missing-tags') return `<button class="btn small" data-edit="${i.track.id}">Edit tags</button>`;
    if (i.kind === 'unplayable' && !PLAYABLE_EXT.has(extOf(i.track.name))) return `<button class="btn small" data-fix="${idx}">Move aside</button>`;
    if (i.kind === 'duplicate') return `<button class="btn small danger" data-fix="${idx}">Delete this copy</button>`;
    if (i.kind === 'out-of-order') return `<button class="btn small" data-fix="${idx}">Rename</button>`;
    return '';
  };
  return `
    <div class="head"><div><h1>Library health</h1>
      <div class="sub">${state.issues.length ? `${state.issues.length} thing${state.issues.length === 1 ? '' : 's'} to look at.` : 'No problems found.'}</div></div></div>
    <div class="stats">${Object.entries(KINDS).map(([k, v]) => `
      <button class="stat" data-issue-filter="${k}" aria-pressed="${state.issueFilter === k}">
        <div class="n" style="color:${v.color}">${counts[k] || 0}</div><div class="l">${v.label}</div><div class="s">${v.sub}</div>
      </button>`).join('')}</div>
    ${state.issueFilter !== 'all' ? `<button class="back" data-issue-filter="all">Show all issues</button>` : ''}
    ${rows.length ? `<div class="table-wrap"><table>
      <thead><tr><th>File</th><th>Problem</th><th>Suggested fix</th><th></th></tr></thead>
      <tbody>${rows.map((i) => {
        const idx = state.issues.indexOf(i);
        return `<tr>
          <td class="path">${esc(i.track.path)}</td>
          <td><span class="kdot" style="background:${KINDS[i.kind].color}"></span>${esc(i.message)}</td>
          <td class="muted" style="font-size:14px">${esc(i.fix)}</td>
          <td>${action(i, idx)}</td></tr>`;
      }).join('')}</tbody></table></div>` : ''}
    <p class="faint" style="margin:0;font-size:13px">RECHO plays FLAC, WAV (8–192 kHz, up to 24-bit) and MP3. AAC, ALAC, APE and Opus need converting on your PC.</p>`;
}

// ----- Settings -----
function renderSettings() {
  return `
    <div class="head"><div><h1>Player settings</h1>
      <div class="sub">Edits <span class="mono">RECHO.CFG</span> at the root of the player. Changes apply the next time the player starts.</div></div>
      ${state.cfg != null ? `<div class="tools"><button class="btn primary" data-action="save-cfg">Save to player</button></div>` : ''}
    </div>
    ${state.cfg != null
      ? `<label class="sr-only" for="cfg">RECHO.CFG contents</label><textarea class="input" id="cfg" spellcheck="false">${esc(state.cfg)}</textarea>
         <p class="faint" style="margin:0;font-size:13px">A visual EQ editor comes next, once we’ve seen a real RECHO.CFG from your player.</p>`
      : `<div class="card empty">No <span class="mono">RECHO.CFG</span> in this folder. That’s expected for a test folder; it appears when you open the player itself.</div>`}`;
}

// ---------- after render: events that need elements ----------
function afterRender() {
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
      render();
    });
  }
  document.getElementById('opt-unsupported')?.addEventListener('change', (e) => { state.moveUnsupported = e.target.checked; render(); });
  document.getElementById('opt-clean')?.addEventListener('change', (e) => { state.cleanEmpty = e.target.checked; });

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
      loadCover(album.tracks[0]).then((url) => {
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
  if (d.preset) { state.pattern = d.preset; localStorage.setItem('echo.pattern', state.pattern); return render(); }
  if (d.edit) return openTagEditor([state.tracks.find((t) => t.id === Number(d.edit))]);
  if (d.editAlbum) {
    const a = state.albums.find((x) => x.key === d.editAlbum);
    return openTagEditor(a.tracks.filter((t) => PLAYABLE_EXT.has(extOf(t.name))), true);
  }
  if (d.fix) return fixIssue(state.issues[Number(d.fix)]);
  if (d.action === 'export-plan') return exportPlan();
  if (d.action === 'apply') return applyOrganize(el);
  if (d.action === 'save-cfg') return saveCfg();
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
  const { done, failed } = await applyPlan(state.root, plan, (n, total) => { bar.firstElementChild.style.width = `${(n / total) * 100}%`; });
  let removed = 0;
  if (state.cleanEmpty) {
    try { removed = await removeEmptyDirs(state.root); } catch { /* ignore */ }
  }
  state.busy = false;
  toast(`Moved ${done.length} file${done.length === 1 ? '' : 's'}${removed ? `, removed ${removed} empty folder${removed === 1 ? '' : 's'}` : ''}${failed.length ? `. ${failed.length} failed: ${failed[0].error}` : '.'}`, 6000);
  await scan(state.root);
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
      const num = String(t.tags.track).padStart(2, '0');
      let base = `${num} - ${sanitizeSegment(t.tags.title || stemOf(t.name).replace(/^\d+[\s._-]*/, ''))}.${extOf(t.name)}`;
      const to = t.dir ? `${t.dir}/${base}` : base;
      if (to === t.path) return toast('Already named correctly.');
      await moveFile(state.root, t, to);
      toast(`Renamed to ${base}`);
    }
  } catch (e) {
    return toast(`Couldn't fix: ${e.message}`);
  }
  await scan(state.root);
}

async function saveCfg() {
  const text = document.getElementById('cfg').value;
  if (!(await needWrite())) return;
  try {
    const h = await state.root.getFileHandle('RECHO.CFG');
    await writeFileData(h, text);
    state.cfg = text;
    toast('Saved RECHO.CFG');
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
        const bytes = await updateBuffer(file, patch);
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
window.echoLibrary = { open: (handle) => scan(handle) };
