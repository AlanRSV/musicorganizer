// GILB layouts (firmware docs/LAYOUTS.md): where each part of a screen goes, its size, font, colour role and
// alignment, one element a line in GILB/LAYOUTS/<name>.txt. Phase 1: Now Playing's cover view ([np]).
// The player draws them (firmware ui/layout.c); its built-in layouts are below, word for word.

export const LAYOUT_DIR = 'GILB/LAYOUTS';
export const LAYOUT_MAX = 32;            // elements a screen (LAY_MAX)
export const LAYOUT_FILES = 8;           // files the player lists (LAY_FILES)
export const BAND_Y = 138;               // the band's rows: shared with the volume and seek bands

export const KINDS = ['text', 'cover', 'box', 'frame', 'bar', 'badge'];
export const FIELDS = [
  ['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['year', 'Year'], ['queue', 'Queue (3 of 12)'],
  ['elapsed', 'Elapsed time'], ['remaining', 'Time left'], ['total', 'Length'], ['kbps', 'Bit rate (99 kbps vbr)'],
  ['facts', 'Bit rate and size'], ['next', 'Next song'], ['codec', 'Format (FLAC)'], ['format', 'Bits/rate (24/96)'],
  ['', 'Words of my own'],
];
export const FONTS = [['px', 'Pixel (Retro)'], ['s8', 'Small pixel'], ['b13', 'Regular'], ['m13', 'Semibold'],
  ['t17', 'Large'], ['d28', 'Huge']];
export const ROLES = ['text', 'text_dim', 'text_off', 'accent', 'on_accent', 'background', 'surface', 'divider',
  'sel_bg', 'sel_text', 'bar_fill', 'bar_track', 'badge_bg', 'badge_text', 'hires', 'danger', 'success', 'warn', 'panel'];

// Each font's ink above and below the baseline, and its line pitch (firmware drivers/text.h), for the editor.
export const FONT_METRICS = {
  px: { up: 12, down: 3, line: 20, px: 15 }, s8: { up: 7, down: 2, line: 9, px: 9 },
  b13: { up: 13, down: 4, line: 22, px: 14 }, m13: { up: 13, down: 4, line: 22, px: 14 },
  t17: { up: 15, down: 4, line: 20, px: 18 }, d28: { up: 22, down: 6, line: 32, px: 30 },
};

export const BUILTIN_LAYOUTS = {
  Modern: `[np]
cover 6 24 112 noart=hue pause=1
text 126 48 186 field=title font=t17 wrap=2 up=6 grow=12
text 126 70 186 field=artist font=b13 flow=1
text 126 88 186 field=album font=b13 color=text_dim flow=1
badge 126 108 field=codec style=fill hires=1
badge -1 108 field=format style=outline hires=1
text 126 130 186 field=facts font=s8 color=text_dim
bar 8 142 304 4 kind=progress style=line
text 8 163 62 field=elapsed font=b13
text 232 163 80 field=remaining font=b13 align=r color=text_dim
text 72 161 156 field=next font=s8 align=c color=text_dim
`,
  Retro: `[np]
box 3 22 314 145 color=panel
text 8 37 160 field=queue font=px
cover 8 42 84 tint=1 noart=solid color=text
text 102 58 210 field=title font=px alt=t17
text 102 80 210 field=artist font=px alt=t17
text 102 102 210 field=album font=px alt=t17
text 102 124 210 field=year font=px alt=t17
bar 8 139 304 10 kind=progress style=outline color=bar_fill track=text
text 8 167 62 field=elapsed font=px
text 232 167 80 field=remaining font=px align=r
text 72 164 158 field=kbps font=s8 align=c
`,
};

const NUMS = { text: 3, cover: 3, badge: 2, box: 4, frame: 4, bar: 4 };

/** One element from a line, as the player reads it (null: not an element). */
export function parseLine(line) {
  const toks = [];
  const re = /(\w+)="([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(line))) toks.push(m[1] ? `${m[1]}=${m[2]}` : m[3]);
  const kind = toks.shift();
  if (!NUMS[kind]) return null;
  const nums = [];
  while (nums.length < NUMS[kind] && toks.length && /^-?\d+$/.test(toks[0])) nums.push(+toks.shift());
  if (nums.length < NUMS[kind]) return null;
  const e = { kind, x: nums[0], y: nums[1], w: nums[2] ?? 0, h: nums[3] ?? (kind === 'cover' ? nums[2] : 0) };
  for (const t of toks) {
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    const key = t.slice(0, eq);
    e[key === 'kind' ? 'barkind' : key] = t.slice(eq + 1);   // (a bar's kind=: not the element's own)
  }
  if (kind === 'bar') e.barkind = e.barkind || 'progress';
  return e;
}

/** A layout file's [np] elements (lines the player would skip are skipped). */
export function parseLayout(text) {
  const els = [];
  let inNp = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#(?=(?:[^"]*"[^"]*")*[^"]*$).*$/, '').trim();
    if (!line) continue;
    if (line[0] === '[') { inNp = line.startsWith('[np]'); continue; }
    if (!inNp || els.length >= LAYOUT_MAX) continue;
    const e = parseLine(line);
    if (e) els.push(e);
  }
  return els;
}

const OPTS = ['field', 'text', 'font', 'alt', 'align', 'color', 'track', 'wrap', 'up', 'grow', 'flow', 'tint',
  'noart', 'pause', 'style', 'hires'];

/** One element as its line. */
export function lineOf(e) {
  const place = e.kind === 'text' || e.kind === 'cover' ? [e.x, e.y, e.w] : e.kind === 'badge' ? [e.x, e.y] : [e.x, e.y, e.w, e.h];
  const opts = OPTS.filter((k) => e[k] !== undefined && e[k] !== '' && !(k === 'field' && e.text !== undefined && e.text !== ''))
    .map((k) => (k === 'text' ? `text="${String(e.text).replace(/"/g, '')}"` : `${k}=${e[k]}`));
  if (e.kind === 'bar') opts.unshift(`kind=${e.barkind || 'progress'}`);
  return [e.kind, ...place.map(Math.round), ...opts].join(' ');
}

/** The file the player reads. */
export function layoutFileText(name, els) {
  return [`# ${name}: a GILB layout (Echo Library)`, '[np]', ...els.map(lineOf)].join('\r\n') + '\r\n';
}

/** An element's box on the screen, for the editor: { x, y, w, h }. */
export function boxOf(e) {
  if (e.kind === 'text') {
    const f = FONT_METRICS[e.font || 'b13'] || FONT_METRICS.b13;
    const lines = e.wrap === '2' ? 2 : 1;
    return { x: e.x, y: e.y - f.up, w: e.w, h: f.up + f.down + (lines - 1) * f.line };
  }
  if (e.kind === 'badge') return { x: e.x < 0 ? 0 : e.x, y: e.y, w: 40, h: 11 };
  return { x: e.x, y: e.y, w: e.w, h: e.kind === 'cover' ? e.w : e.h };
}

// ---- the preview: a layout drawn as the player draws it (ui/layout.c), the browser's fonts ----
export const SAMPLE = {
  title: 'Low Battery', artist: 'The Testers', album: 'Pixel Days', year: '1999', queue: '1 of 3', elapsed: '1:12',
  remaining: '-2:31', total: '3:43', kbps: '99 kbps vbr', facts: '2304 KBPS · 41.6 MB', next: 'NEXT  STATIC LINES',
  codec: 'FLAC', format: '24/96', progress: 0.32, volume: 0.6, hires: true,
};
const CANVAS_FONT = {
  px: '700 15px "Lucida Console", Consolas, monospace', s8: '600 9px "Lucida Console", Consolas, monospace',
  b13: '14px "Noto Sans", "Segoe UI", system-ui, sans-serif', m13: '600 14px "Noto Sans", "Segoe UI", system-ui, sans-serif',
  t17: '600 18px "Noto Sans", "Segoe UI", system-ui, sans-serif', d28: '700 30px "Noto Sans", "Segoe UI", system-ui, sans-serif',
};
const mixHex = (a, b, t) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
const roleOf = (c, r, dflt) => (r === 'panel' ? mixHex(c.background, c.text, 36 / 256) : c[r] || dflt);

function sampleCover(g, x, y, s, c, tint) {          // a stand-in for the album's picture
  const cols = ['#E4572E', '#F3A712', '#29335C', '#669BBC', '#A8C686', '#F0E2A3'];
  for (let i = 0; i < 6; i++) {
    g.fillStyle = cols[i];
    g.fillRect(x + (i * s) / 6, y, s / 6 + 1, s);
  }
  g.fillStyle = '#ffffff55';
  g.beginPath();
  g.arc(x + s * 0.6, y + s * 0.4, s * 0.22, 0, Math.PI * 2);
  g.fill();
  if (!tint) return;
  const d = g.getImageData(x * g.getTransform().a, y * g.getTransform().d, s * g.getTransform().a, s * g.getTransform().d);
  const dark = c.text, light = c.background;
  for (let i = 0; i < d.data.length; i += 4) {
    const l = (0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2]) / 255;
    const h = mixHex(dark, light, l);
    d.data[i] = parseInt(h.slice(1, 3), 16); d.data[i + 1] = parseInt(h.slice(3, 5), 16); d.data[i + 2] = parseInt(h.slice(5, 7), 16);
  }
  g.putImageData(d, x * g.getTransform().a, y * g.getTransform().d);
}

/** Draw Now Playing from a layout (els) in a theme's 25 colours (c, as the panel shows them). sel: the
 * selected element's index (outlined, with its resize handle). */
export function drawLayout(canvas, els, c, sel = -1, sample = SAMPLE) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(canvas.width / 320, 0, 0, canvas.height / 170, 0, 0);
  g.fillStyle = c.header_bg;                     // the header (phase 2: not a layout yet)
  g.fillRect(0, 0, 320, 20);
  g.fillStyle = c.divider;
  g.fillRect(0, 19, 320, 1);
  g.fillStyle = c.text;
  g.font = CANVAS_FONT.m13;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  g.fillText('♫ 1 / 3', 8, 15);
  g.textAlign = 'right';
  g.font = CANVAS_FONT.s8;
  g.fillText('100%  12:00 PM', 312, 14);
  g.fillStyle = c.background;
  g.fillRect(0, 20, 320, 150);
  let grow = 0, badgeX = 0;
  for (const e of els) {
    if (e.kind === 'box' || e.kind === 'frame') {
      const col = roleOf(c, e.color, c.text);
      if (e.kind === 'box') { g.fillStyle = col; g.fillRect(e.x, e.y, e.w, e.h); }
      else { g.strokeStyle = col; g.lineWidth = 1; g.strokeRect(e.x + 0.5, e.y + 0.5, e.w - 1, e.h - 1); }
    } else if (e.kind === 'cover') {
      sampleCover(g, e.x, e.y, e.w, c, e.tint === '1');
    } else if (e.kind === 'bar') {
      const f = Math.round(e.w * (e.barkind === 'volume' ? sample.volume : sample.progress));
      if (e.style === 'outline') {
        g.strokeStyle = roleOf(c, e.track, c.text);
        g.lineWidth = 1;
        g.strokeRect(e.x + 0.5, e.y + 0.5, e.w - 1, e.h - 1);
        g.fillStyle = roleOf(c, e.color, c.bar_fill);
        if (f > 2) g.fillRect(e.x + 2, e.y + 2, Math.min(f, e.w - 2) - 2, e.h - 4);
      } else {
        g.fillStyle = roleOf(c, e.track, c.bar_track);
        g.fillRect(e.x, e.y, e.w, e.h);
        g.fillStyle = roleOf(c, e.color, c.bar_fill);
        g.fillRect(e.x, e.y, f, e.h);
        if (e.barkind !== 'volume') { g.fillStyle = c.text; g.fillRect(e.x + f - 1, e.y - 2, 2, e.h + 4); }
      }
    } else if (e.kind === 'badge') {
      const s = sample[e.field] || '';
      g.font = CANVAS_FONT.s8;
      const w = Math.ceil(g.measureText(s).width) + 6, x = e.x < 0 ? badgeX : e.x, hi = e.hires === '1' && sample.hires;
      const bg = hi ? c.hires : roleOf(c, e.color, c.badge_bg);
      if (e.style === 'outline') { g.strokeStyle = bg; g.strokeRect(x + 0.5, e.y + 0.5, w - 1, 10); g.fillStyle = hi ? c.hires : c.text_dim; }
      else { g.fillStyle = bg; g.fillRect(x, e.y, w, 11); g.fillStyle = hi ? '#000000' : c.badge_text; }
      g.textAlign = 'left';
      g.fillText(s, x + 3, e.y + 9);
      badgeX = x + w + 4;
    } else if (e.kind === 'text') {
      const s = e.text !== undefined && e.text !== '' ? e.text : sample[e.field] || '';
      const f = CANVAS_FONT[e.font || 'b13'] || CANVAS_FONT.b13, m = FONT_METRICS[e.font || 'b13'] || FONT_METRICS.b13;
      const y = +e.y + (e.flow === '1' ? grow : 0), al = e.align === 'c' ? 'center' : e.align === 'r' ? 'right' : 'left';
      const ax = al === 'center' ? e.x + e.w / 2 : al === 'right' ? e.x + e.w : e.x;
      g.font = f;
      g.fillStyle = roleOf(c, e.color, c.text);
      g.textAlign = al;
      g.save();
      g.beginPath();
      g.rect(e.x, 20, e.w, 150);
      g.clip();
      if (e.wrap === '2' && g.measureText(s).width > e.w) {
        const words = s.split(' ');
        let a = '';
        while (words.length && g.measureText(a + (a ? ' ' : '') + words[0]).width <= e.w) a += (a ? ' ' : '') + words.shift();
        grow = +(e.grow || 0);
        g.fillText(a || s, ax, y - (+e.up || 0));
        g.fillText(words.join(' '), ax, y - (+e.up || 0) + m.line);
      } else {
        g.fillText(s, ax, y);
      }
      g.restore();
    }
  }
  if (sel >= 0 && els[sel]) {                     // the selection: dashed outline and the resize handle
    const b = boxOf(els[sel]);
    g.setLineDash([3, 2]);
    g.strokeStyle = '#FF3EA5';
    g.lineWidth = 1;
    g.strokeRect(b.x - 1.5, b.y - 1.5, b.w + 3, b.h + 3);
    g.setLineDash([]);
    if (els[sel].kind !== 'badge') {
      g.fillStyle = '#FF3EA5';
      g.fillRect(b.x + b.w - 3, b.y + b.h - 3, 6, 6);
    }
  }
}

/** The element under a point (topmost first), or -1; and whether it is on its resize handle. */
export function hitTest(els, x, y) {
  for (let i = els.length - 1; i >= 0; i--) {
    const b = boxOf(els[i]);
    const onHandle = Math.abs(x - (b.x + b.w)) <= 5 && Math.abs(y - (b.y + b.h)) <= 5 && els[i].kind !== 'badge';
    if (onHandle || (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2)) return { i, handle: onHandle };
  }
  return { i: -1, handle: false };
}

/** A new element of a kind, in the middle of the screen. */
export function newElement(kind) {
  switch (kind) {
    case 'text': return { kind, x: 100, y: 90, w: 140, h: 0, field: 'title', font: 'b13' };
    case 'cover': return { kind, x: 110, y: 40, w: 90, h: 90, noart: 'hue' };
    case 'box': return { kind, x: 100, y: 60, w: 120, h: 40, color: 'surface' };
    case 'frame': return { kind, x: 100, y: 60, w: 120, h: 40, color: 'divider' };
    case 'bar': return { kind, x: 8, y: 150, w: 304, h: 4, barkind: 'progress', style: 'line' };
    case 'badge': return { kind, x: 120, y: 110, w: 0, h: 0, field: 'codec', style: 'fill' };
    default: return null;
  }
}
