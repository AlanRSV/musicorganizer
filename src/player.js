// Player preview: a recreation of RECHO's 320x170 landscape UI, based on the screenshots on the RECHO
// site, driven by the opened folder and playing real audio (with a working 10-band EQ).
// Five soft keys sit under the screen; each screen's footer says what they do (press / hold).

import { listDir, collectUnder, jumpByName, Queue, PLAY_MODES, clampVolume, dbToGain, fmtTime } from './device.js';
import { stemOf, extOf } from './rules.js';

const W = 320, H = 170, HEAD = 18, FOOT = 24;
const BODY = H - HEAD - FOOT;
const HOLD_MS = 500, REPEAT_MS = 110;
const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const MODE_LABEL = { 'in order': 'normal', shuffle: 'shuffle', 'repeat track': 'repeat one', 'repeat all': 'repeat all', 'infinite shuffle': 'infinite' };
const MODE_ICON = { 'in order': '→|', shuffle: '⤨', 'repeat track': '↻1', 'repeat all': '↻', 'infinite shuffle': '∞' };
const RG = ['off', 'track', 'album', 'auto'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const P = {
  getTracks: () => [],
  rootName: 'Internal',
  screen: 'menu',
  returnTo: 'files',
  on: true,
  poweredOff: false,
  menuIndex: 0,
  settingsIndex: 0,
  dir: null, // null = volume list, '' = internal root
  index: 0,
  indexStack: [],
  tags: true,
  mode: 'in order',
  volume: -40,
  replayGain: 'off',
  brightness: 8,
  eqOn: false,
  eq: Array(10).fill(0),
  eqBand: 0,
  queue: null,
  track: null,
  message: null,
  messageUntil: 0,
  audio: null,
  ctx: null,
  url: null,
  host: null,
  // audio graph
  pre: null, bands: [], vol: null, anL: null, anR: null,
  // waterfall
  marks: [], trackNo: 0, lastCol: 0, colsSinceStart: 0,
};

// ---------- audio ----------
function ensureAudio() {
  if (P.audio) return;
  P.audio = new Audio();
  P.audio.preload = 'auto';
  P.audio.addEventListener('ended', () => advance(true));
  P.audio.addEventListener('error', () => { flash("can't play this file"); });
  try {
    const ctx = (P.ctx = new AudioContext());
    const src = ctx.createMediaElementSource(P.audio);
    P.pre = ctx.createGain();
    P.bands = EQ_FREQS.map((f) => {
      const b = ctx.createBiquadFilter();
      b.type = 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.41;
      return b;
    });
    P.vol = ctx.createGain();
    let node = src.connect(P.pre);
    for (const b of P.bands) node = node.connect(b);
    node.connect(P.vol).connect(ctx.destination);
    // Waterfall taps the EQ'd signal before volume, per channel.
    const split = ctx.createChannelSplitter(2);
    const stereo = ctx.createGain(); // upmix mono files so both L and R show
    stereo.channelCount = 2;
    stereo.channelCountMode = 'explicit';
    stereo.channelInterpretation = 'speakers';
    node.connect(stereo).connect(split);
    P.anL = ctx.createAnalyser();
    P.anR = ctx.createAnalyser();
    for (const a of [P.anL, P.anR]) { a.fftSize = 2048; a.smoothingTimeConstant = 0.5; }
    split.connect(P.anL, 0);
    split.connect(P.anR, 1);
  } catch {
    P.ctx = null;
  }
  applyVolume();
  applyEq();
}

function applyVolume() {
  if (!P.audio) return;
  const g = dbToGain(P.volume);
  if (P.vol) P.vol.gain.value = g; else P.audio.volume = Math.min(1, g);
}

function precut() {
  return P.eqOn ? -Math.max(0, ...P.eq) : 0;
}

function applyEq() {
  if (!P.bands.length) return;
  P.bands.forEach((b, i) => { b.gain.value = P.eqOn ? P.eq[i] : 0; });
  P.pre.gain.value = 10 ** (precut() / 20);
}

async function playIndex(i) {
  if (i == null || !P.queue) { stopAtEnd(); return; }
  ensureAudio();
  const t = P.queue.items[i];
  P.track = t;
  if (P.url) URL.revokeObjectURL(P.url);
  try {
    P.url = URL.createObjectURL(await t.handle.getFile());
    P.audio.src = P.url;
    await P.ctx?.resume();
    await P.audio.play();
    P.marks.push({ x: W - 1, label: `${++P.trackNo} · ${P.tags ? (t.tags.title || stemOf(t.name)) : stemOf(t.name)}`, dur: t.format?.duration || 0, fresh: true });
  } catch (e) {
    if (e.name !== 'AbortError') flash("can't play this file");
  }
  draw();
}

function stopAtEnd() {
  P.audio?.pause();
  draw();
}

function advance(auto) {
  if (!P.queue) return;
  const i = P.queue.next(auto);
  if (i == null) return stopAtEnd();
  playIndex(i);
}

function previous() {
  if (!P.queue) return;
  if (P.audio && P.audio.currentTime > 3) { P.audio.currentTime = 0; return; }
  playIndex(P.queue.prev());
}

function togglePause() {
  if (!P.audio || !P.track) return;
  if (P.audio.paused) {
    if (P.audio.ended) P.audio.currentTime = 0;
    P.ctx?.resume(); P.audio.play();
  } else P.audio.pause();
  draw();
}

function startQueue(items, start) {
  if (!items.length) return;
  P.queue = new Queue(items, start, P.mode);
  P.trackNo = 0;
  playIndex(P.queue.current);
  go('now');
}

function cycleMode() {
  P.mode = PLAY_MODES[(PLAY_MODES.indexOf(P.mode) + 1) % PLAY_MODES.length];
  P.queue?.setMode(P.mode);
  flash(`play mode: ${MODE_LABEL[P.mode]}`);
}

function changeVolume(step) {
  P.volume = clampVolume(P.volume + step);
  applyVolume();
  draw();
}

function flash(text) {
  P.message = text;
  P.messageUntil = performance.now() + 1300;
  draw();
}

function go(screen) {
  if (screen === 'menu' && P.screen !== 'menu') P.returnTo = P.screen;
  P.screen = screen;
  draw();
}

// ---------- screens: what each soft key does ----------
// Keys in order under the screen: vol−, vol+, play, menu, back.
const KEYS = ['volDown', 'volUp', 'play', 'menu', 'back'];

function fileEntries() {
  if (P.dir === null) return [{ type: 'volume', name: P.rootName || 'Internal', path: '' }, { type: 'volume', name: 'microSD', path: null }];
  return listDir(P.getTracks(), P.dir);
}

function moveSel(get, set, n, delta) { set((get() + delta + n) % n); draw(); }

const MENU_ITEMS = [
  ['Files', 'files', 'folder'],
  ['Now playing', 'now', 'tape'],
  ['Spectrum', 'spectrum', 'wave'],
  ['USB disk', null, 'usb'],
  ['Settings', 'settings', 'gear'],
  ['Supporters', 'supporters', 'heart'],
];

function settingsItems() {
  return [
    ['Play mode', MODE_LABEL[P.mode], () => cycleMode()],
    ['Show tags', P.tags ? 'on' : 'off', () => { P.tags = !P.tags; }],
    ['Equalizer', `${P.eqOn ? 'on' : 'off'} ›`, () => go('eq')],
    ['ReplayGain', P.replayGain, () => { P.replayGain = RG[(RG.indexOf(P.replayGain) + 1) % RG.length]; }],
    ['Gain change', '10 ms ramp', () => flash('set in RECHO.CFG')],
    ['Brightness', `${P.brightness} / 8`, () => { P.brightness = P.brightness === 1 ? 8 : P.brightness - 1; }],
  ];
}

function screenDef() {
  switch (P.screen) {
    case 'files': {
      const list = fileEntries();
      const sel = list[P.index];
      const jump = (d) => { P.index = jumpByName(list, P.index, d); draw(); };
      return {
        keys: [
          ['UP', '', () => moveSel(() => P.index, (v) => (P.index = v), list.length, -1), () => jump(-1)],
          ['DOWN', '', () => moveSel(() => P.index, (v) => (P.index = v), list.length, 1), () => jump(1)],
          ['OPEN', 'hold all', () => openEntry(list, sel), () => sel && sel.path !== null && sel.type !== 'file' && startQueue(collectUnder(P.getTracks(), sel.path), 0)],
          ['PLAYING', 'hold menu', () => go('now'), () => go('menu')],
          ['PARENT', '', () => parentDir()],
        ],
      };
    }
    case 'menu':
      return {
        keys: [
          ['UP', '', () => moveSel(() => P.menuIndex, (v) => (P.menuIndex = v), MENU_ITEMS.length, -1)],
          ['DOWN', '', () => moveSel(() => P.menuIndex, (v) => (P.menuIndex = v), MENU_ITEMS.length, 1)],
          ['OPEN', '', () => { const t = MENU_ITEMS[P.menuIndex][1]; if (t) go(t); }],
          ['CLOSE', '', () => go(P.returnTo || 'files')],
          ['CLOSE', '', () => go(P.returnTo || 'files')],
        ],
      };
    case 'settings': {
      const items = settingsItems();
      return {
        keys: [
          ['UP', '', () => moveSel(() => P.settingsIndex, (v) => (P.settingsIndex = v), items.length, -1)],
          ['DOWN', '', () => moveSel(() => P.settingsIndex, (v) => (P.settingsIndex = v), items.length, 1)],
          ['CHANGE', '', () => { items[P.settingsIndex][2](); draw(); }],
          ['MENU', '', () => go('menu')],
          ['MENU', '', () => go('menu')],
        ],
      };
    }
    case 'eq': {
      const set = (v) => { P.eq[P.eqBand] = Math.max(-12, Math.min(12, v)); applyEq(); draw(); };
      return {
        keys: [
          ['+1 dB', '', () => set(P.eq[P.eqBand] + 1)],
          ['-1 dB', '', () => set(P.eq[P.eqBand] - 1)],
          ['NEXT', 'hold 0 dB', () => { P.eqBand = (P.eqBand + 1) % 10; draw(); }, () => set(0)],
          [P.eqOn ? 'EQ OFF' : 'EQ ON', '', () => { P.eqOn = !P.eqOn; applyEq(); draw(); }],
          ['DONE', '', () => go('settings')],
        ],
      };
    }
    case 'now':
      return {
        keys: [
          ['VOL-', '', () => changeVolume(-1), null, true],
          ['VOL+', '', () => changeVolume(+1), null, true],
          [P.audio && !P.audio.paused ? 'PAUSE' : 'PLAY', 'hold next', () => togglePause(), () => advance(false)],
          ['FILES', 'hold menu', () => go('files'), () => go('menu')],
          ['MODE', 'hold prev', () => cycleMode(), () => previous()],
        ],
      };
    case 'spectrum':
      return {
        footer: false,
        keys: [
          ['', '', () => changeVolume(-1), null, true],
          ['', '', () => changeVolume(+1), null, true],
          ['', '', () => togglePause(), () => advance(false)],
          ['', '', () => go('menu'), () => go('menu')],
          ['', '', () => go('menu')],
        ],
      };
    default: // supporters
      return { keys: [['', ''], ['', ''], ['', ''], ['CLOSE', '', () => go('menu')], ['CLOSE', '', () => go('menu')]] };
  }
}

function openEntry(list, sel) {
  if (!sel) return;
  if (sel.type === 'volume' && sel.path === null) return flash('no card in this preview');
  if (sel.type === 'file') {
    const files = list.filter((e) => e.type === 'file');
    return startQueue(files.map((e) => e.track), files.indexOf(sel));
  }
  P.indexStack.push(P.index);
  P.dir = sel.path;
  P.index = 0;
  draw();
}

function parentDir() {
  if (P.dir === null) return;
  P.dir = P.dir === '' ? null : (P.dir.includes('/') ? P.dir.slice(0, P.dir.lastIndexOf('/')) : '');
  P.index = P.indexStack.pop() ?? 0;
  draw();
}

/** A soft key (0–4) or 'power' was pressed or held. Returns true if the key repeats while held. */
function press(key, hold = false) {
  if (key === 'power') {
    if (hold) { P.audio?.pause(); P.poweredOff = true; P.on = false; return draw(); }
    if (P.poweredOff) { P.poweredOff = false; P.on = true; P.screen = 'menu'; return draw(); }
    P.on = !P.on;
    return draw();
  }
  if (P.poweredOff) return;
  if (!P.on) {
    // Pocket controls with the screen off: hold play = next, hold back = previous.
    if (hold && key === 2) advance(false);
    if (hold && key === 4) previous();
    return;
  }
  const def = screenDef().keys[key];
  if (!def) return;
  const [, , onPress, onHold] = def;
  if (hold && onHold) onHold();
  else if (!hold && onPress) onPress();
}

function repeats(key) {
  if (!P.on || key === 'power') return false;
  return !!screenDef().keys[key]?.[4];
}

// ---------- drawing ----------
const ICONS = {
  folder: '<path d="M1.5 3.5h4l1.2 1.3h6.8v6.7h-12z" />',
  tape: '<circle cx="4.5" cy="7.5" r="2.5"/><circle cx="11.5" cy="7.5" r="2.5"/><path d="M4.5 10h7"/>',
  wave: '<path d="M1 8c2-5 4-5 5 0s3 5 5 0 3-3 4 0"/>',
  usb: '<path d="M2 8h11M10 5.5l3 2.5-3 2.5M5 8l2-3h2M7 8l1.5 2.5h1.5"/>',
  gear: '<circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"/>',
  heart: '<path d="M8 13.5S1.8 9.6 1.8 5.6A3 3 0 0 1 8 4.3a3 3 0 0 1 6.2 1.3c0 4-6.2 7.9-6.2 7.9z"/>',
  menu: '<path d="M2 4h12M2 8h12M2 12h12"/>',
  speaker: '<path d="M2 6h2.5L8 3.2v9.6L4.5 10H2z"/><path d="M10.5 6a3 3 0 0 1 0 4"/>',
};
const icon = (name, size = 11) => `<svg class="rc-ico" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name]}</svg>`;
const batteryIcon = '<svg width="17" height="9" viewBox="0 0 17 9" aria-hidden="true"><rect x=".5" y=".5" width="14" height="8" rx="1" fill="none" stroke="#fff"/><rect x="15" y="2.8" width="1.6" height="3.4" fill="#fff"/><rect x="2" y="2" width="3" height="5" fill="#fff"/><rect x="6" y="2" width="3" height="5" fill="#fff"/><rect x="10" y="2" width="3" height="5" fill="#fff"/></svg>';

function header(left) {
  return `<div class="rc-head"><div class="rc-hl">${left}</div><div class="rc-hr">${icon('speaker')}<span>${P.volume} dB</span>${batteryIcon}</div></div>`;
}

function footer(keys) {
  return `<div class="rc-foot">${keys.map(([label, sub]) => `<div class="rc-fk"><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`).join('')}</div>`;
}

const ROWS = 6, ROW_H = BODY / ROWS;
function list(items, selected, render) {
  const top = Math.max(0, Math.min(selected - Math.floor(ROWS / 2) + 1, items.length - ROWS));
  const thumb = items.length > ROWS ? `<div class="rc-scroll"><div style="top:${(top / items.length) * 100}%;height:${(ROWS / items.length) * 100}%"></div></div>` : '';
  return `<div class="rc-list">${items.slice(top, top + ROWS).map((it, k) => {
    const i = top + k;
    return `<div class="rc-row${i === selected ? ' sel' : ''}${it.disabled ? ' dis' : ''}" style="height:${ROW_H}px">${render(it, i)}</div>`;
  }).join('')}${items.length ? '' : '<div class="rc-empty">empty</div>'}${thumb}</div>`;
}

function formatLine(t) {
  const ext = extOf(t.name).toUpperCase();
  const f = t.format || {};
  const parts = [];
  if (f.sampleRate) parts.push(`${+(f.sampleRate / 1000).toFixed(1)} kHz`);
  if (f.lossless && f.bitsPerSample) parts.push(`${f.bitsPerSample} bit`);
  else if (f.bitrate) parts.push(`${Math.round(f.bitrate / 1000)} kbps`);
  return `<span class="rc-badge">${esc(ext)}</span><svg width="16" height="9" viewBox="0 0 16 9" aria-hidden="true"><circle cx="4.5" cy="4.5" r="3.8" fill="none" stroke="#bbb"/><circle cx="11.5" cy="4.5" r="3.8" fill="none" stroke="#bbb"/></svg><span>${esc(parts.join(' · '))}</span>`;
}

function body() {
  const t = P.track;
  switch (P.screen) {
    case 'menu':
      return header(`${icon('menu')}<span>Menu</span>`) + list(MENU_ITEMS.map(([label, , ic], i) => ({ label, ic, disabled: i === 3 })), P.menuIndex,
        (m) => `${icon(m.ic)}<span class="rc-grow">${esc(m.label)}</span>${m.disabled ? '<span class="rc-dim">no cable</span>' : '<span class="rc-chev">›</span>'}`);
    case 'files': {
      const items = fileEntries();
      P.index = Math.min(P.index, Math.max(0, items.length - 1));
      const where = P.dir === null ? 'Files' : P.dir === '' ? (P.rootName || 'Internal') : P.dir.split('/').pop();
      return header(`${icon('folder')}<span>${esc(where)}</span>`) + list(items, P.index,
        (e) => `<span class="rc-grow">${esc(e.type === 'file' && P.tags === false ? e.name : e.name)}</span>${e.type === 'file' ? '' : '<span class="rc-chev">›</span>'}`);
    }
    case 'settings':
      return header(`${icon('gear')}<span>Settings</span>`) + list(settingsItems(), P.settingsIndex,
        ([k, v]) => `<span class="rc-grow">${esc(k)}</span><span class="rc-val">${esc(v)}</span>`);
    case 'eq': {
      const rows = EQ_FREQS.map((f, i) => {
        const v = P.eq[i];
        const y = ((12 - v) / 24) * 64; // 0 = top (+12)
        const sel = i === P.eqBand;
        return `<div class="rc-band${sel ? ' sel' : ''}">
          <div class="rc-track"><div class="rc-handle" style="top:${y}px"></div></div>
          <div class="rc-bv">${v > 0 ? '+' : ''}${v}</div>
          <div class="rc-bf">${f >= 1000 ? f / 1000 + 'k' : f}</div></div>`;
      }).join('');
      return header(`${icon('gear')}<span>Equalizer</span>`) + `<div class="rc-eq"><div class="rc-eqs">${P.eqOn ? `on, precut ${precut().toFixed(1)} dB` : 'off'}</div><div class="rc-bands">${rows}</div></div>`;
    }
    case 'now': {
      const q = P.queue;
      const left = `${icon('tape')}<span>${P.audio && !P.audio.paused ? '▷' : '❚❚'} ${q ? q.pos + 1 : 0} / ${q ? q.items.length : 0}</span>`;
      const head = `<div class="rc-head"><div class="rc-hl">${left}</div><div class="rc-hr"><span>${MODE_ICON[P.mode]}</span><span class="rc-sep">|</span>${icon('speaker')}<span>${P.volume} dB</span>${batteryIcon}</div></div>`;
      if (!t) return head + '<div class="rc-empty" style="padding-top:44px">nothing playing</div>';
      const cur = P.audio?.currentTime || 0;
      const dur = (Number.isFinite(P.audio?.duration) && P.audio.duration) || t.format?.duration || 0;
      const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
      const title = P.tags ? (t.tags.title || stemOf(t.name)) : stemOf(t.name);
      const l2 = P.tags ? t.tags.artist : (t.dir.split('/').pop() || '');
      const l3 = P.tags ? t.tags.album : '';
      return head + `<div class="rc-now">
        <div class="rc-t1">${P.tags && t.tags.track ? `<span class="rc-no">${t.tags.track}</span>` : ''}<span>${esc(title)}</span></div>
        <div class="rc-t2">${esc(l2 || '')}</div>
        <div class="rc-t2">${esc(l3 || '')}</div>
        <div class="rc-fmt">${formatLine(t)}</div>
        <div class="rc-prog"><span>${fmtTime(cur)}</span><div class="rc-bar"><div style="width:${pct}%"></div></div><span>${fmtTime(dur)}</span></div>
      </div>`;
    }
    case 'supporters':
      return header(`${icon('heart')}<span>Supporters</span>`) + '<div class="rc-empty" style="padding:30px 20px">The real player lists RECHO’s supporters here.</div>';
  }
  return '';
}

function draw() {
  const el = P.host?.querySelector('.rc-screen');
  if (!el || !el.isConnected) return;
  el.style.filter = P.brightness < 8 ? `brightness(${0.35 + (0.65 * P.brightness) / 8})` : '';
  if (P.poweredOff) { el.innerHTML = '<div class="rc-off">powered off · press power</div>'; return; }
  if (!P.on) { el.innerHTML = '<div class="rc-off"></div>'; return; }
  const def = screenDef();
  const msg = P.message && performance.now() < P.messageUntil ? `<div class="rc-msg">${esc(P.message)}</div>` : '';
  if (P.screen === 'spectrum') {
    if (!el.querySelector('canvas')) {
      el.innerHTML = `<canvas class="rc-canvas" width="${W}" height="${H}"></canvas>`;
      initSpectrum(el.querySelector('canvas'));
    }
    el.querySelector('.rc-msg')?.remove();
    if (msg) el.insertAdjacentHTML('beforeend', msg);
    return;
  }
  el.innerHTML = body() + (def.footer === false ? '' : footer(def.keys)) + msg;
  // Keep the on-screen buttons' labels in step with the footer.
  P.host.querySelectorAll('[data-key]').forEach((b) => {
    const k = b.dataset.key;
    if (k === 'power') return;
    const lab = def.keys[+k]?.[0];
    b.querySelector('small').textContent = lab || '';
  });
}

// ---------- spectrum waterfall (stereo, time runs left to right) ----------
const GUT = 40, PLOT_H = 64, PLOT_TOP = [6, 76], BAR_Y = 152, COLS_PER_SEC = 5;
const F_MIN = 40, F_MAX = 20000;
const CMAP = [[0, [0, 0, 4]], [0.18, [27, 12, 65]], [0.38, [96, 19, 110]], [0.55, [164, 44, 96]], [0.7, [221, 81, 58]], [0.85, [250, 152, 13]], [1, [252, 255, 164]]];
function cmap(v) {
  v = Math.max(0, Math.min(1, v));
  for (let i = 1; i < CMAP.length; i++) {
    if (v <= CMAP[i][0]) {
      const [a, ca] = CMAP[i - 1], [b, cb] = CMAP[i];
      const t = (v - a) / (b - a);
      return ca.map((c, k) => Math.round(c + (cb[k] - c) * t));
    }
  }
  return CMAP[CMAP.length - 1][1];
}
const yFor = (f) => PLOT_H - 1 - Math.round(((Math.log(f) - Math.log(F_MIN)) / (Math.log(F_MAX) - Math.log(F_MIN))) * (PLOT_H - 1));

function initSpectrum(canvas) {
  const g = canvas.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#ddd';
  g.font = '9px Inter, sans-serif';
  g.textAlign = 'right';
  ['L', 'R'].forEach((ch, k) => {
    const top = PLOT_TOP[k];
    g.textAlign = 'left';
    g.fillText(ch, 3, top + 8);
    g.textAlign = 'right';
    for (const [f, lab] of [[10000, '10k'], [1000, '1k'], [100, '100']]) g.fillText(lab, GUT - 4, top + yFor(f) + 3);
    g.fillStyle = '#000';
    g.fillRect(GUT, top, W - GUT, PLOT_H);
    g.fillStyle = '#ddd';
  });
  P.lastCol = 0;
}

function spectrumColumn(an, top, g) {
  const bins = new Float32Array(an.frequencyBinCount);
  an.getFloatFrequencyData(bins);
  const nyq = an.context.sampleRate / 2;
  const col = g.createImageData(1, PLOT_H);
  for (let y = 0; y < PLOT_H; y++) {
    const f = Math.exp(Math.log(F_MIN) + ((PLOT_H - 1 - y) / (PLOT_H - 1)) * (Math.log(F_MAX) - Math.log(F_MIN)));
    const db = bins[Math.min(bins.length - 1, Math.round((f / nyq) * bins.length))];
    const [r, gg, b] = cmap((db + 120) / 95);
    col.data.set([r, gg, b, 255], y * 4);
  }
  g.putImageData(col, W - 1, top);
}

function drawSpectrum() {
  const canvas = P.host?.querySelector('.rc-canvas');
  if (!canvas || !P.on) return;
  const g = canvas.getContext('2d');
  const now = performance.now();
  const playing = P.audio && !P.audio.paused && P.anL;
  if (playing && now - P.lastCol >= 1000 / COLS_PER_SEC) {
    P.lastCol = now;
    // scroll both plots one pixel left, add a new column on the right
    for (const top of PLOT_TOP) g.drawImage(canvas, GUT + 1, top, W - GUT - 1, PLOT_H, GUT, top, W - GUT - 1, PLOT_H);
    spectrumColumn(P.anL, PLOT_TOP[0], g);
    spectrumColumn(P.anR, PLOT_TOP[1], g);
    for (const m of P.marks) {
      if (m.fresh) {
        m.fresh = false;
        g.fillStyle = '#9aa0aa';
        for (const top of PLOT_TOP) g.fillRect(W - 1, top, 1, PLOT_H);
      } else m.x -= 1;
    }
    P.marks = P.marks.filter((m) => m.x > -200);
  }
  // bottom bar: elapsed time, then a flag per track start (length + number · title)
  g.fillStyle = '#000';
  g.fillRect(0, BAR_Y - 2, W, H - BAR_Y + 2);
  g.font = '10px Inter, sans-serif';
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.fillText(fmtTime(P.audio?.currentTime || 0), 3, H - 5);
  for (const m of P.marks) {
    let x = Math.max(m.x, GUT);
    const len = fmtTime(m.dur);
    const lw = g.measureText(len).width + 6;
    g.fillStyle = '#666a73';
    g.fillRect(x, BAR_Y, lw, 14);
    g.fillStyle = '#fff';
    g.fillText(len, x + 3, H - 5);
    g.fillStyle = '#c9ccd2';
    g.fillText(m.label, x + lw + 4, H - 5);
  }
}

// ---------- input ----------
let loopStarted = false;
function loop() {
  if (P.host?.isConnected && P.on) {
    if (P.screen === 'spectrum') drawSpectrum();
    else if ((P.screen === 'now' && P.track) || P.message) {
      const now = performance.now();
      if (P.message && now > P.messageUntil) P.message = null;
      if (!loop.last || now - loop.last > 250) { loop.last = now; draw(); }
    }
  }
  requestAnimationFrame(loop);
}

function holdable(key) {
  let timer = null, rep = null, held = false;
  return {
    down() {
      held = false;
      clearTimeout(timer); clearInterval(rep);
      timer = setTimeout(() => {
        held = true;
        if (repeats(key)) { press(key); rep = setInterval(() => press(key), REPEAT_MS); } else press(key, true);
      }, HOLD_MS);
    },
    up() {
      clearTimeout(timer); clearInterval(rep);
      if (!held && timer) press(key);
      timer = null;
    },
    cancel() { clearTimeout(timer); clearInterval(rep); timer = null; },
  };
}

function arrowKey(dir) {
  // Arrow keys follow the footer's meaning: in lists vol− is UP; in playback vol+ raises volume.
  const volScreens = P.screen === 'now' || P.screen === 'spectrum';
  if (dir === 'up') return volScreens ? 1 : 0;
  return volScreens ? 0 : 1;
}

const KEYMAP = { Enter: 2, ' ': 2, m: 3, M: 3, Escape: 4, Backspace: 4, p: 'power', P: 'power', 1: 0, 2: 1, 3: 2, 4: 3, 5: 4 };
const active = {};
function keyOf(e) {
  if (e.key === 'ArrowUp') return arrowKey('up');
  if (e.key === 'ArrowDown') return arrowKey('down');
  return KEYMAP[e.key];
}
function onKeyDown(e) {
  if (!P.host?.isConnected || document.querySelector('dialog[open]')) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  const key = keyOf(e);
  if (key === undefined) return;
  e.preventDefault();
  if (e.repeat || active[e.key]) return;
  ensureAudio(); P.ctx?.resume?.();
  active[e.key] = { key, h: holdable(key) };
  active[e.key].h.down();
  P.host.querySelector(`[data-key="${key}"]`)?.classList.add('down');
}
function onKeyUp(e) {
  const a = active[e.key];
  if (!a) return;
  delete active[e.key];
  a.h.up();
  P.host?.querySelector(`[data-key="${a.key}"]`)?.classList.remove('down');
}

/** Attach the preview to `host` (contains .rc-screen and [data-key] buttons). */
export function mountPlayer(host, { getTracks, rootName }) {
  P.host = host;
  P.getTracks = getTracks;
  P.rootName = rootName;
  if (P.track && !getTracks().includes(P.track)) { P.audio?.pause(); P.track = null; P.queue = null; }
  host.querySelectorAll('[data-key]').forEach((btn) => {
    const key = btn.dataset.key === 'power' ? 'power' : +btn.dataset.key;
    const h = holdable(key);
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      ensureAudio(); P.ctx?.resume?.();
      btn.setPointerCapture(e.pointerId);
      h.down();
    });
    btn.addEventListener('pointerup', h.up);
    btn.addEventListener('pointercancel', h.cancel);
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    btn.addEventListener('click', (e) => { if (e.detail === 0) { ensureAudio(); press(key); } });
  });
  if (!loopStarted) {
    loopStarted = true;
    requestAnimationFrame(loop);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
  }
  draw();
}

export const KEY_NAMES = ['Vol −', 'Vol +', 'Play', 'Menu', 'Back'];
export const playerDebug = { press, state: P };
