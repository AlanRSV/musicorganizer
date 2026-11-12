// Player preview: an approximation of RECHO's screens and buttons on a 170x320 display, driven by the
// opened folder. It plays real audio through the browser. Layout and colours are our own guesses: the
// RECHO site describes behaviour but not exact visuals.

import { listDir, collectUnder, jumpByName, Queue, PLAY_MODES, clampVolume, dbToGain, fmtTime } from './device.js';
import { stemOf } from './rules.js';

const W = 170, H = 320, BAR = 16;
const HOLD_MS = 500, REPEAT_MS = 110;
const MENU = ['Files', 'Now playing', 'Spectrum', 'USB disk', 'Settings', 'Supporters'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const P = {
  getTracks: () => [],
  rootName: 'Internal',
  screen: 'menu',
  lastScreen: 'menu',
  on: true,
  poweredOff: false,
  menuIndex: 0,
  settingsIndex: 0,
  dir: null, // null = volume list, '' = internal root
  index: 0,
  indexStack: [],
  tags: true,
  mode: 'in order',
  volume: -30,
  queue: null,
  track: null,
  overlay: null,
  overlayUntil: 0,
  audio: null,
  ctx: null,
  analyser: null,
  gain: null,
  url: null,
  markNext: null,
  host: null,
};

// ---------- audio ----------
function ensureAudio() {
  if (P.audio) return;
  P.audio = new Audio();
  P.audio.preload = 'auto';
  P.audio.addEventListener('ended', () => advance(true));
  P.audio.addEventListener('error', () => { flash("Can't play"); advance(true); });
  try {
    P.ctx = new AudioContext();
    const src = P.ctx.createMediaElementSource(P.audio);
    P.analyser = P.ctx.createAnalyser();
    P.analyser.fftSize = 1024;
    P.analyser.smoothingTimeConstant = 0.6;
    P.gain = P.ctx.createGain();
    src.connect(P.analyser); // waterfall sees the signal before volume
    src.connect(P.gain).connect(P.ctx.destination);
  } catch {
    P.ctx = null; // fall back to element volume
  }
  applyVolume();
}

function applyVolume() {
  if (!P.audio) return;
  const g = dbToGain(P.volume);
  if (P.gain) P.gain.gain.value = g; else P.audio.volume = Math.min(1, g);
}

async function playIndex(i) {
  if (i == null || !P.queue) { stop(); return; }
  ensureAudio();
  const t = P.queue.items[i];
  P.track = t;
  if (P.url) URL.revokeObjectURL(P.url);
  try {
    P.url = URL.createObjectURL(await t.handle.getFile());
    P.audio.src = P.url;
    await P.ctx?.resume();
    await P.audio.play();
    P.markNext = t;
  } catch (e) {
    if (e.name !== 'AbortError') flash("Can't play");
  }
  draw();
}

function stop() {
  P.audio?.pause();
  P.track = null;
  P.queue = null;
  draw();
}

function advance(auto) {
  if (!P.queue) return;
  playIndex(P.queue.next(auto));
}

function previous() {
  if (!P.queue) return;
  if (P.audio && P.audio.currentTime > 3) { P.audio.currentTime = 0; return; }
  playIndex(P.queue.prev());
}

function togglePause() {
  if (!P.audio || !P.track) return;
  if (P.audio.paused) { P.ctx?.resume(); P.audio.play(); } else P.audio.pause();
  draw();
}

function startQueue(items, start) {
  if (!items.length) return;
  P.queue = new Queue(items, start, P.mode);
  playIndex(P.queue.current);
  go('now');
}

function cycleMode() {
  P.mode = PLAY_MODES[(PLAY_MODES.indexOf(P.mode) + 1) % PLAY_MODES.length];
  P.queue?.setMode(P.mode);
  flash(P.mode[0].toUpperCase() + P.mode.slice(1));
}

function changeVolume(step) {
  P.volume = clampVolume(P.volume + step);
  applyVolume();
  flash(`${String(P.volume).replace("-", "−")} dB`);
}

function flash(text) {
  P.overlay = text;
  P.overlayUntil = performance.now() + 1100;
  draw();
}

// ---------- navigation ----------
function go(screen) {
  if (screen !== P.screen) P.lastScreen = P.screen;
  P.screen = screen;
  draw();
}

function entries() {
  if (P.dir === null) return [{ type: 'volume', name: P.rootName || 'Internal', path: '' }, { type: 'volume', name: 'microSD', path: null }];
  return listDir(P.getTracks(), P.dir);
}

function filesAction(key, hold) {
  const list = entries();
  const sel = list[P.index];
  if (key === 'up' || key === 'down') {
    const dir = key === 'up' ? -1 : 1;
    P.index = hold ? jumpByName(list, P.index, dir) : Math.max(0, Math.min(list.length - 1, P.index + dir));
    return draw();
  }
  if (key === 'back') {
    if (hold) return cycleMode();
    if (P.dir === null) return;
    P.dir = P.dir === '' ? null : (P.dir.includes('/') ? P.dir.slice(0, P.dir.lastIndexOf('/')) : '');
    P.index = P.indexStack.pop() ?? 0;
    return draw();
  }
  if (key === 'play' && sel) {
    if (sel.type === 'volume' && sel.path === null) return flash('No card in preview');
    if (hold) {
      if (sel.type === 'file') return advance(false);
      return startQueue(collectUnder(P.getTracks(), sel.path), 0);
    }
    if (sel.type === 'file') {
      const files = list.filter((e) => e.type === 'file');
      return startQueue(files.map((e) => e.track), files.indexOf(sel));
    }
    P.indexStack.push(P.index);
    P.dir = sel.path;
    P.index = 0;
    draw();
  }
}

const SETTINGS = () => [
  ['Equaliser', 'Off'],
  ['ReplayGain', 'Off'],
  ['Show tags', P.tags ? 'On' : 'Off'],
  ['Play mode', P.mode],
  ['Resume', 'Last track'],
];

function press(key, hold = false) {
  if (key === 'power') {
    if (hold) {
      P.audio?.pause();
      P.poweredOff = true;
      P.on = false;
      return draw();
    }
    if (P.poweredOff) { P.poweredOff = false; P.on = true; P.screen = 'menu'; return draw(); }
    P.on = !P.on;
    return draw();
  }
  if (P.poweredOff) return;
  if (!P.on) {
    // Pocket controls with the screen off
    if (hold && key === 'play') advance(false);
    if (hold && key === 'back') previous();
    return;
  }
  if (key === 'menu') return hold ? go('menu') : go(P.screen === 'files' ? 'now' : 'files');

  switch (P.screen) {
    case 'menu':
      if (key === 'up') P.menuIndex = (P.menuIndex + MENU.length - 1) % MENU.length;
      if (key === 'down') P.menuIndex = (P.menuIndex + 1) % MENU.length;
      if (key === 'play') return go(['files', 'now', 'spectrum', 'usb', 'settings', 'supporters'][P.menuIndex]);
      if (key === 'back') return go(P.lastScreen === 'menu' ? 'files' : P.lastScreen);
      return draw();
    case 'files':
      return filesAction(key, hold);
    case 'settings': {
      const n = SETTINGS().length;
      if (key === 'up') P.settingsIndex = (P.settingsIndex + n - 1) % n;
      if (key === 'down') P.settingsIndex = (P.settingsIndex + 1) % n;
      if (key === 'play') {
        if (P.settingsIndex === 2) P.tags = !P.tags;
        else if (P.settingsIndex === 3) cycleMode();
        else flash('Edit in RECHO.CFG');
      }
      if (key === 'back') return go('menu');
      return draw();
    }
    case 'now':
    case 'spectrum':
      if (key === 'up') return changeVolume(+1);
      if (key === 'down') return changeVolume(-1);
      if (key === 'play') return hold ? advance(false) : togglePause();
      if (key === 'back') {
        if (hold) return cycleMode();
        return P.screen === 'spectrum' ? go('menu') : previous();
      }
      return;
    default:
      if (key === 'back') go('menu');
  }
}

// ---------- drawing ----------
const battery = `<svg width="18" height="9" viewBox="0 0 18 9" aria-hidden="true"><rect x=".5" y=".5" width="15" height="8" rx="1.5" fill="none" stroke="#c9ccd2"/><rect x="16" y="3" width="1.5" height="3" fill="#c9ccd2"/><rect x="2" y="2" width="2.4" height="5" fill="#c9ccd2"/><rect x="5.2" y="2" width="2.4" height="5" fill="#c9ccd2"/><rect x="8.4" y="2" width="2.4" height="5" fill="#c9ccd2"/></svg>`;

function statusBar(label) {
  const playing = P.track && P.audio && !P.audio.paused;
  return `<div class="ps-bar"><span>${playing ? '▶' : P.track ? '❚❚' : ''} ${esc(label)}</span>${battery}</div>`;
}

function listHtml(items, selected, render) {
  const rowH = 19, visible = Math.floor((H - BAR) / rowH);
  const top = Math.max(0, Math.min(selected - Math.floor(visible / 2), items.length - visible));
  return `<div class="ps-list">${items.slice(top, top + visible).map((it, k) => {
    const i = top + k;
    return `<div class="ps-row${i === selected ? ' sel' : ''}">${render(it, i)}</div>`;
  }).join('')}${items.length ? '' : '<div class="ps-empty">Empty</div>'}</div>`;
}

const folderIcon = '<svg width="10" height="9" viewBox="0 0 10 9" aria-hidden="true"><path d="M.5 1.5h3l1 1h5v6H.5z" fill="none" stroke="currentColor"/></svg>';
const noteIcon = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M4 8V1.5l5-1V7" fill="none" stroke="currentColor"/><circle cx="2.6" cy="8" r="1.4" fill="currentColor"/><circle cx="7.6" cy="7" r="1.4" fill="currentColor"/></svg>';

function screenHtml() {
  if (P.poweredOff) return '<div class="ps-off">Powered off<br><span>press power</span></div>';
  if (!P.on) return '<div class="ps-off"></div>';
  const t = P.track;
  switch (P.screen) {
    case 'menu':
      return statusBar('RECHO') + listHtml(MENU, P.menuIndex, (m) => esc(m));
    case 'files': {
      const list = entries();
      P.index = Math.min(P.index, Math.max(0, list.length - 1));
      const where = P.dir === null ? 'Files' : P.dir === '' ? (P.rootName || 'Internal') : P.dir.split('/').pop();
      return statusBar(where) + listHtml(list, P.index, (e) => `${e.type === 'file' ? noteIcon : folderIcon}<span>${esc(e.name)}</span>`);
    }
    case 'settings':
      return statusBar('Settings') + listHtml(SETTINGS(), P.settingsIndex, ([k, v]) => `<span>${esc(k)}</span><span class="ps-val">${esc(v)}</span>`);
    case 'usb':
      return statusBar('USB disk') + '<div class="ps-msg">Connect to a computer to manage files.</div>';
    case 'supporters':
      return statusBar('Supporters') + '<div class="ps-msg">Shown on the real player.</div>';
    case 'spectrum':
      return statusBar('Spectrum') + `<canvas class="ps-canvas" width="${W}" height="${H - BAR}"></canvas>`;
    case 'now': {
      if (!t) return statusBar('Now playing') + '<div class="ps-msg">Nothing playing.<br>Pick a song in Files.</div>';
      const cur = P.audio?.currentTime || 0;
      const dur = (Number.isFinite(P.audio?.duration) && P.audio.duration) || t.format?.duration || 0;
      const pct = dur ? Math.min(100, (cur / dur) * 100) : 0;
      const title = P.tags ? (t.tags.title || stemOf(t.name)) : t.name;
      const lines = P.tags
        ? [t.tags.artist, t.tags.album, t.tags.track ? `Track ${t.tags.track}` : ''].filter(Boolean)
        : [t.dir || '/'];
      const q = P.queue;
      return statusBar(`${q ? q.pos + 1 : 1}/${q ? q.items.length : 1}`) + `
        <div class="ps-now">
          <div class="ps-title">${esc(title)}</div>
          ${lines.map((l, i) => `<div class="ps-line${i ? ' dim' : ''}">${esc(l)}</div>`).join('')}
          <div class="ps-spacer"></div>
          <div class="ps-prog"><div style="width:${pct}%"></div></div>
          <div class="ps-time">${fmtTime(cur)} of ${fmtTime(dur)}</div>
          <div class="ps-mode">${esc(P.mode)}</div>
        </div>`;
    }
  }
  return '';
}

function draw() {
  const el = P.host?.querySelector('.ps-screen');
  if (!el || !el.isConnected) return;
  const showOverlay = P.overlay && performance.now() < P.overlayUntil && P.on;
  const html = screenHtml() + (showOverlay ? `<div class="ps-overlay">${esc(P.overlay)}</div>` : '');
  // Keep the spectrum canvas alive between redraws so the waterfall keeps its history.
  if (P.screen === 'spectrum' && P.on && el.querySelector('canvas')) {
    el.querySelector('.ps-overlay')?.remove();
    if (showOverlay) el.insertAdjacentHTML('beforeend', `<div class="ps-overlay">${esc(P.overlay)}</div>`);
    return;
  }
  el.innerHTML = html;
}

// ---------- spectrum waterfall ----------
function drawSpectrum() {
  const canvas = P.host?.querySelector('.ps-canvas');
  if (!canvas || !P.on) return;
  const g = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  g.drawImage(canvas, 0, 0, w, h - 1, 0, 1, w, h - 1); // scroll down by one row
  const row = g.createImageData(w, 1);
  if (P.analyser && P.audio && !P.audio.paused) {
    const bins = new Uint8Array(P.analyser.frequencyBinCount);
    P.analyser.getByteFrequencyData(bins);
    const nyq = (P.ctx?.sampleRate || 44100) / 2;
    for (let x = 0; x < w; x++) {
      // log frequency axis from 30 Hz to Nyquist
      const f = 30 * Math.pow(nyq / 30, x / (w - 1));
      const v = bins[Math.min(bins.length - 1, Math.round((f / nyq) * bins.length))] / 255;
      const o = x * 4;
      row.data[o] = Math.round(255 * Math.min(1, v * 1.4));
      row.data[o + 1] = Math.round(165 * v * v);
      row.data[o + 2] = Math.round(65 * v * v * v);
      row.data[o + 3] = 255;
    }
  } else {
    for (let o = 3; o < row.data.length; o += 4) row.data[o] = 255;
  }
  g.putImageData(row, 0, 0);
  if (P.markNext) {
    // New track: a line and a flag with its length
    const t = P.markNext;
    P.markNext = null;
    g.fillStyle = '#ecedef';
    g.fillRect(0, 0, w, 1);
    const label = fmtTime(t.format?.duration || P.audio?.duration || 0);
    g.font = '9px Inter, sans-serif';
    const tw = g.measureText(label).width + 6;
    g.fillRect(2, 1, tw, 11);
    g.fillStyle = '#121316';
    g.fillText(label, 5, 10);
  }
}

// ---------- mounting ----------
let loopStarted = false;
function loop() {
  if (P.host?.isConnected) {
    if (P.screen !== 'spectrum') P.markNext = null; // only mark track changes while the waterfall is showing
    if (P.screen === 'spectrum') drawSpectrum();
    else if ((P.screen === 'now' && P.track) || (P.overlay && performance.now() < P.overlayUntil + 100)) {
      const now = performance.now();
      if (!loop.last || now - loop.last > 200) { loop.last = now; draw(); }
    }
  }
  requestAnimationFrame(loop);
}

function bindHold(target, key) {
  let timer = null, repeat = null, held = false;
  const down = () => {
    held = false;
    timer = setTimeout(() => {
      held = true;
      const repeats = (key === 'up' || key === 'down') && (P.screen === 'now' || P.screen === 'spectrum');
      if (repeats) { press(key); repeat = setInterval(() => press(key), REPEAT_MS); } else press(key, true);
    }, HOLD_MS);
  };
  const up = () => {
    clearTimeout(timer); clearInterval(repeat);
    if (!held && timer) press(key);
    timer = null;
  };
  const cancel = () => { clearTimeout(timer); clearInterval(repeat); timer = null; };
  return { down, up, cancel };
}

const KEYMAP = { ArrowUp: 'up', ArrowDown: 'down', Enter: 'play', ' ': 'play', Backspace: 'back', Escape: 'back', m: 'menu', M: 'menu', p: 'power', P: 'power' };
const keyHolds = {};

function onKeyDown(e) {
  if (!P.host?.isConnected || document.querySelector('dialog[open]')) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName)) return;
  const key = KEYMAP[e.key];
  if (!key) return;
  e.preventDefault();
  if (e.repeat) return;
  ensureAudioOnGesture();
  (keyHolds[key] ||= bindHold(null, key)).down();
  P.host.querySelector(`[data-key="${key}"]`)?.classList.add('down');
}

function onKeyUp(e) {
  const key = KEYMAP[e.key];
  if (!key || !keyHolds[key]) return;
  keyHolds[key].up();
  P.host?.querySelector(`[data-key="${key}"]`)?.classList.remove('down');
}

function ensureAudioOnGesture() {
  // Browsers only allow audio to start after a user gesture.
  ensureAudio();
  P.ctx?.resume?.();
}

/** Attach the preview to `host` (an element containing .ps-screen and [data-key] buttons). */
export function mountPlayer(host, { getTracks, rootName }) {
  P.host = host;
  P.getTracks = getTracks;
  P.rootName = rootName;
  if (P.track && !getTracks().includes(P.track)) stop(); // folder was rescanned
  host.querySelectorAll('[data-key]').forEach((btn) => {
    const h = bindHold(btn, btn.dataset.key);
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); ensureAudioOnGesture(); btn.setPointerCapture(e.pointerId); h.down(); });
    btn.addEventListener('pointerup', h.up);
    btn.addEventListener('pointercancel', h.cancel);
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
    btn.addEventListener('click', (e) => { if (e.detail === 0) { ensureAudioOnGesture(); press(btn.dataset.key); } }); // keyboard activation
  });
  if (!loopStarted) {
    loopStarted = true;
    requestAnimationFrame(loop);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
  }
  draw();
}

/** For tests: drive the preview without real button timing. */
export const playerDebug = { press, state: P };
