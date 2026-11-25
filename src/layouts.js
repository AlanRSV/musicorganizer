// GILB layouts (firmware docs/LAYOUTS.md): where each part of a screen goes, its size, font, colour role and
// alignment, one element a line in GILB/LAYOUTS/<name>.txt. Now Playing's cover view ([np]), the list rows
// ([list]) and the header ([header]). The player draws them (firmware ui/layout.c, ui/nav.c, ui/frame.c);
// its built-in layouts are below, word for word.

export const LAYOUT_DIR = 'GILB/LAYOUTS';
export const LAYOUT_MAX = 32;            // elements a screen (LAY_MAX)
export const LROW_MAX = 12;              // a list row's elements (LROW_MAX)
export const LHDR_MAX = 10;              // the header's parts and title (LHDR_MAX)
export const LAYOUT_FILES = 8;           // files the player lists (LAY_FILES)
export const BAND_Y = 138;               // the band's rows: shared with the volume and seek bands
export const LIST_Y = 21;                // the list's first row (ui/frame.h LIST_Y)
export const LIST_H = 147;               // its height: as many rows as fit, up to 8
export const ROW_MIN = 18, ROW_MAXH = 42;

export const KINDS = ['text', 'cover', 'box', 'frame', 'bar', 'badge'];
export const ROW_KINDS = ['select', 'mark', 'label', 'value', 'chev', 'scroll', 'box', 'frame'];
export const PARTS = [['battery', 'Battery icon'], ['percent', 'Battery %'], ['clock', 'Clock'], ['volume', 'Volume'],
  ['output', 'Output icon'], ['lock', 'Lock icon'], ['play', 'Play mark and time']];
export const FIELDS = [
  ['title', 'Title'], ['artist', 'Artist'], ['album', 'Album'], ['year', 'Year'], ['queue', 'Queue (3 of 12)'],
  ['elapsed', 'Elapsed time'], ['remaining', 'Time left'], ['total', 'Length'], ['kbps', 'Bit rate (99 kbps vbr)'],
  ['facts', 'Bit rate and size'], ['next', 'Next song'], ['codec', 'Format (FLAC)'], ['format', 'Bits/rate (24/96)'],
  ['', 'Words of my own'],
];
export const FONTS = [['px', 'Pixel (Retro)'], ['s8', 'Small pixel'], ['b13', 'Regular'], ['m13', 'Semibold'],
  ['t17', 'Large'], ['d28', 'Huge']];
export const ROLES = ['text', 'text_dim', 'text_off', 'accent', 'on_accent', 'background', 'surface', 'divider',
  'sel_bg', 'sel_text', 'bar_fill', 'bar_track', 'badge_bg', 'badge_text', 'hires', 'danger', 'success', 'warn',
  'value', 'scroll', 'panel', 'tone'];

// Each font's ink above and below the baseline, and its line pitch (firmware drivers/text.h), for the editor.
export const FONT_METRICS = {
  px: { up: 12, down: 3, line: 20, px: 15 }, s8: { up: 7, down: 2, line: 9, px: 9 },
  b13: { up: 13, down: 4, line: 22, px: 14 }, m13: { up: 13, down: 4, line: 22, px: 14 },
  t17: { up: 15, down: 4, line: 20, px: 18 }, d28: { up: 22, down: 6, line: 32, px: 30 },
};

const HEADER_COMMON = `part battery
part percent font=s8 y=13 gap=3
part clock font=s8 y=13 gap=8
part volume font=b13 y=14 gap=8 color=text
part output gap=13
part lock gap=15 color=warn
part play font=b13 y=14 gap=8
`;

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
[list]
row 21
select 0 0 316 21 color=sel_bg
mark 6 5 numx=2 numw=18 numy=15 numfont=s8
value 24 15 286 font=b13 color=value gap=8
label 24 15 286 font=b13 bold=m13
chev 304 5 take=10
scroll 316
[header]
${HEADER_COMMON}title font=m13 y=14
[question]
icon 10 28
text 28 38 272 field=line1 font=m13 color=tone
text 28 56 272 field=line2 font=b13 color=text_dim
box 0 63 320 1 color=divider
[slider]
text 16 44 288 field=label font=b13 color=text_dim
text 0 84 320 field=value font=d28 align=c
bar 16 100 288 8 kind=level ticks=1
text 16 124 40 field=min font=s8 color=text_dim
text 200 124 104 field=max font=s8 align=r color=text_dim
text 16 150 288 field=note font=b13 color=text_dim
[info]
row 18
text 10 36 118 field=label font=b13 color=text_dim
text 130 36 182 field=value font=b13 color=tone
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
[list]
row 21
select 0 0 312 21 color=sel_bg
mark 6 5 numx=0 numw=24 numy=16 numfont=px icons=0 color=text on=text
value 8 16 298 font=px color=text gap=10 max=140
label 8 16 298 font=px after=6
chev 299 16 style=text take=14 font=px color=text
scroll 313 style=outline
[header]
${HEADER_COMMON.replace('part percent font=s8 y=13', 'part percent font=px alt=s8 y=15')}title font=px alt=m13 y=15 np=volume
[question]
text 8 38 304 field=line1 font=px alt=m13 color=text
text 8 57 304 field=line2 font=px alt=b13 color=text
box 8 61 304 2 color=text
[slider]
text 8 38 304 field=label font=px alt=b13
box 8 42 304 2 color=text
text 0 78 320 field=value font=px align=c
bar 8 88 304 20 kind=level style=steps color=text
text 8 150 304 field=restore font=px alt=b13
[info]
row 18
text 10 36 118 field=label font=px alt=b13
text 130 36 182 field=value font=px alt=b13 color=tone
`,
};

// the numbers each kind's line starts with, by section
const NUMS = {
  np: { text: 3, cover: 3, badge: 2, box: 4, frame: 4, bar: 4 },
  list: { select: 4, mark: 2, label: 3, value: 3, chev: 2, scroll: 1, box: 4, frame: 4 },
  header: { part: 0, title: 0 },
  question: { text: 3, box: 4, frame: 4, bar: 4, icon: 2 },
  slider: { text: 3, box: 4, frame: 4, bar: 4, icon: 2 },
  info: { text: 3, box: 4, frame: 4, bar: 4, icon: 2 },
};
// the other screens (phase 3): each one's section, its name, the words it has
export const SCREENS = [
  ['question', 'Question', [['line1', 'Question'], ['line2', 'Its second line']]],
  ['slider', 'Slider', [['label', 'Setting'], ['value', 'Value (5 / 8)'], ['min', 'Lowest'], ['max', 'Highest'],
    ['note', 'Note (long)'], ['restore', 'Note (short)']]],
  ['info', 'Info page', [['label', 'Label'], ['value', 'Value']]],
];
export const SCREEN_KINDS = ['text', 'box', 'frame', 'bar', 'icon'];
export const LSCR_MAX = 12;
const SCREEN_IDS = SCREENS.map(([id]) => id);

function tokens(line) {
  const toks = [];
  const re = /(\w+)="([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(line))) toks.push(m[1] ? `${m[1]}=${m[2]}` : m[3]);
  return toks;
}

/** One element from a line, as the player reads it (null: not an element of that section). */
export function parseLine(line, section = 'np') {
  const toks = tokens(line);
  const kind = toks.shift();
  const need = NUMS[section]?.[kind];
  if (need === undefined) return null;
  const e = { kind };
  if (kind === 'part') {
    const name = toks.shift();
    if (!PARTS.some(([p]) => p === name)) return null;
    e.part = name;
  } else if (section === 'header') {
    // (title: options only)
  } else {
    const nums = [];
    while (nums.length < need && toks.length && /^-?\d+$/.test(toks[0])) nums.push(+toks.shift());
    if (nums.length < need) return null;
    e.x = nums[0];
    e.y = nums[1] ?? 0;
    e.w = nums[2] ?? 0;
    e.h = nums[3] ?? (kind === 'cover' ? nums[2] : 0);
  }
  for (const t of toks) {
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    const key = t.slice(0, eq);
    e[key === 'kind' ? 'barkind' : key] = t.slice(eq + 1);   // (a bar's kind=: not the element's own)
  }
  if (kind === 'bar') e.barkind = e.barkind || 'progress';
  return e;
}

const stripComment = (raw) => raw.replace(/(^|\s)#(?=(?:[^"]*"[^"]*")*[^"]*$).*$/, '').trim();

/** A layout file's sections: { np: [...], list: { row, els }, header: [...] }, each null when the file
 * has none (the Look's built-in then). Lines the player would skip are skipped. */
export function parseSections(text) {
  const out = { np: null, list: null, header: null, question: null, slider: null, info: null };
  let sec = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = stripComment(raw);
    if (!line) continue;
    if (line[0] === '[') {
      sec = ['np', 'list', 'header', ...SCREEN_IDS].find((s) => line.startsWith(`[${s}]`)) || null;
      if (sec === 'list') out.list = { row: 21, els: [] };
      else if (sec === 'info') out.info = { row: 18, els: [] };
      else if (sec) out[sec] = [];
      continue;
    }
    if (!sec) continue;
    if ((sec === 'list' || sec === 'info') && /^row\s/.test(line)) {
      const h = parseInt(line.slice(4), 10) || 0;
      out[sec].row = sec === 'list' ? Math.max(ROW_MIN, Math.min(ROW_MAXH, h)) : Math.max(10, Math.min(60, h));
      continue;
    }
    const arr = sec === 'list' || sec === 'info' ? out[sec].els : out[sec];
    if (arr.length >= (sec === 'np' ? LAYOUT_MAX : sec === 'list' ? LROW_MAX : sec === 'header' ? LHDR_MAX : LSCR_MAX)) continue;
    const e = parseLine(line, sec);
    if (e) arr.push(e);
  }
  return out;
}

/** A layout file's [np] elements. */
export function parseLayout(text) {
  return parseSections(text).np || [];
}

/** A layout with every section: the file's, the rest from a built-in (name). */
export function fullLayout(text, base = 'Modern') {
  const f = parseSections(text), b = parseSections(BUILTIN_LAYOUTS[base] || BUILTIN_LAYOUTS.Modern);
  return Object.fromEntries(Object.keys(b).map((k) => [k, f[k] || b[k]]));
}

const OPTS = ['field', 'text', 'font', 'alt', 'align', 'color', 'track', 'wrap', 'up', 'grow', 'flow', 'tint',
  'noart', 'pause', 'style', 'hires', 'numx', 'numw', 'numy', 'numfont', 'icons', 'on', 'bold', 'after', 'gap',
  'max', 'take', 'y', 'np', 'ticks'];
const NO_PLACE = new Set(['part', 'title']);

/** One element as its line. */
export function lineOf(e) {
  const k = e.kind;
  const place = NO_PLACE.has(k) ? [] : k === 'scroll' ? [e.x] : k === 'mark' || k === 'chev' || k === 'badge' ? [e.x, e.y]
    : k === 'text' || k === 'cover' || k === 'label' || k === 'value' ? [e.x, e.y, e.w] : [e.x, e.y, e.w, e.h];
  const opts = OPTS.filter((o) => (o !== 'y' || NO_PLACE.has(k)) && e[o] !== undefined && e[o] !== '' &&
      !(o === 'field' && e.text !== undefined && e.text !== ''))
    .map((o) => (o === 'text' ? `text="${String(e.text).replace(/"/g, '')}"` : `${o}=${e[o]}`));
  if (k === 'bar') opts.unshift(`kind=${e.barkind || 'progress'}`);
  return [k, ...(k === 'part' ? [e.part] : []), ...place.map(Math.round), ...opts].join(' ');
}

/** The file the player reads: an array (Now Playing's elements alone) or { np, list, header } (a section
 * left null is not written: the Look's own). */
export function layoutFileText(name, lay) {
  const L = Array.isArray(lay) ? { np: lay } : lay;
  const lines = [`# ${name}: a GILB layout (Echo Library)`];
  if (L.np) lines.push('[np]', ...L.np.map(lineOf));
  if (L.list) lines.push('[list]', `row ${L.list.row}`, ...L.list.els.map(lineOf));
  if (L.header) lines.push('[header]', ...L.header.map(lineOf));
  if (L.question) lines.push('[question]', ...L.question.map(lineOf));
  if (L.slider) lines.push('[slider]', ...L.slider.map(lineOf));
  if (L.info) lines.push('[info]', `row ${L.info.row}`, ...L.info.els.map(lineOf));
  return lines.join('\r\n') + '\r\n';
}

/** An element's box, for the editor: { x, y, w, h } (a list row's: from the row's top-left). */
export function boxOf(e, row = 21) {
  const text = (font) => {
    const f = FONT_METRICS[font || 'b13'] || FONT_METRICS.b13;
    const lines = e.wrap === '2' ? 2 : 1;
    return { x: e.x, y: e.y - f.up, w: e.w, h: f.up + f.down + (lines - 1) * f.line };
  };
  switch (e.kind) {
    case 'text': case 'label': case 'value': return text(e.font);
    case 'badge': return { x: e.x < 0 ? 0 : e.x, y: e.y, w: 40, h: 11 };
    case 'mark': case 'icon': return { x: e.x, y: e.y, w: 12, h: 12 };
    case 'chev': return e.style === 'text' ? { ...text(e.font), w: 9 } : { x: e.x, y: e.y, w: 7, h: 11 };
    case 'scroll': return { x: e.x, y: 0, w: e.style === 'outline' ? 6 : 3, h: row };
    default: return { x: e.x, y: e.y, w: e.w, h: e.kind === 'cover' ? e.w : e.h };
  }
}

/** Whether an element has a size the editor's corner handle changes. */
export const resizable = (e) => !['badge', 'mark', 'chev', 'scroll', 'icon'].includes(e.kind);

// ---- the previews: drawn as the player draws them, in the browser's fonts ----
export const SAMPLE = {
  title: 'Low Battery', artist: 'The Testers', album: 'Pixel Days', year: '1999', queue: '1 of 3', elapsed: '1:12',
  remaining: '-2:31', total: '3:43', kbps: '99 kbps vbr', facts: '2304 KBPS · 41.6 MB', next: 'NEXT  STATIC LINES',
  codec: 'FLAC', format: '24/96', progress: 0.32, volume: 0.6, hires: true,
};
// a list's sample rows (the first is the cursor's)
export const SAMPLE_ROWS = [
  { icon: 1, t: 'Folders', chev: 1 },
  { icon: 1, t: 'Library', v: '3 songs', chev: 1 },
  { playing: 1, t: 'Low Battery', v: 'The Testers' },
  { num: 2, t: 'Static Lines', v: '3:20' },
  { radio: 1, on: 1, t: 'Shuffle' },
  { radio: 1, t: 'Repeat one' },
  { bold: 1, icon: 1, t: 'Pixel Days', v: '1999', chev: 1 },
  { off: 1, icon: 1, t: 'Bluetooth', v: 'Off', chev: 1 },
];
const CANVAS_FONT = {
  px: '700 15px "Lucida Console", Consolas, monospace', s8: '600 9px "Lucida Console", Consolas, monospace',
  b13: '14px "Noto Sans", "Segoe UI", system-ui, sans-serif', m13: '600 14px "Noto Sans", "Segoe UI", system-ui, sans-serif',
  t17: '600 18px "Noto Sans", "Segoe UI", system-ui, sans-serif', d28: '700 30px "Noto Sans", "Segoe UI", system-ui, sans-serif',
};
const cfont = (f) => CANVAS_FONT[f] || CANVAS_FONT.b13;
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

// the player's small icons, as sketches (12 x 12 from x, y)
function icon(g, name, x, y, col) {
  g.fillStyle = col;
  g.strokeStyle = col;
  g.lineWidth = 1.2;
  g.beginPath();
  switch (name) {
    case 'play': g.moveTo(x + 2, y + 1); g.lineTo(x + 10, y + 6); g.lineTo(x + 2, y + 11); g.closePath(); g.fill(); return;
    case 'speaker':
      g.moveTo(x + 1, y + 4); g.lineTo(x + 4, y + 4); g.lineTo(x + 7, y + 1); g.lineTo(x + 7, y + 11); g.lineTo(x + 4, y + 8);
      g.lineTo(x + 1, y + 8); g.closePath(); g.fill();
      g.beginPath(); g.arc(x + 7, y + 6, 4, -0.9, 0.9); g.stroke(); return;
    case 'chev': g.moveTo(x + 1, y + 1); g.lineTo(x + 5, y + 5.5); g.lineTo(x + 1, y + 10); g.stroke(); return;
    case 'radio':
    case 'radio_on':
      g.arc(x + 6, y + 6, 5, 0, Math.PI * 2); g.stroke();
      if (name === 'radio_on') { g.beginPath(); g.arc(x + 6, y + 6, 2.5, 0, Math.PI * 2); g.fill(); }
      return;
    case 'lock': g.strokeRect(x + 3.5, y + 1.5, 5, 5); g.fillRect(x + 2, y + 5, 8, 6); return;
    case 'note': g.font = cfont('b13'); g.textAlign = 'left'; g.fillText('♫', x, y + 11); return;
    case 'warn':
      g.moveTo(x + 6, y + 1); g.lineTo(x + 11.5, y + 11); g.lineTo(x + 0.5, y + 11); g.closePath(); g.stroke();
      g.fillRect(x + 5.5, y + 4.5, 1.2, 3.5); g.fillRect(x + 5.5, y + 9, 1.2, 1.2); return;
    default: g.strokeRect(x + 1.5, y + 1.5, 9, 9); g.fillRect(x + 4, y + 4, 4, 4);   // a section's icon
  }
}

/** The header (y 0..19) from its parts, packed from the right, and its title in what is left (as
 * ui/frame.c). h: { np, title, play, elapsed, vol } (np: Now Playing's header). */
export function drawHeader(g, parts, c, h = {}) {
  const els = parts && parts.length ? parts : parseSections(BUILTIN_LAYOUTS.Modern).header;
  g.fillStyle = c.header_bg || c.background;
  g.fillRect(0, 0, 320, 20);
  g.fillStyle = c.divider;
  g.fillRect(0, 19, 320, 1);
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';
  const ti = els.find((e) => e.kind === 'title') || { font: 'm13' };
  const rnp = ti.np === 'volume' && h.np;
  const words = { percent: '100%', clock: '12:00 PM', volume: h.vol ?? '', play: h.elapsed ?? '' };
  let x = 312;
  for (const e of els) {
    if (e.kind !== 'part') continue;
    if ((e.part === 'volume' && (rnp || !words.volume)) || e.part === 'lock' && !h.lock || e.part === 'play' && (h.np || !h.play)) continue;
    const col = roleOf(c, e.color, c.text_dim), y = +(e.y ?? 14), gap = +(e.gap ?? 0);
    if (e.part === 'battery') {
      x -= 19;
      g.strokeStyle = col; g.lineWidth = 1;
      g.strokeRect(x + 0.5, 5.5, 16, 8);
      g.fillStyle = col; g.fillRect(x + 17, 8, 2, 3); g.fillRect(x + 2, 7, 13, 5);
    } else if (e.part === 'output' || e.part === 'lock') {
      x -= gap;
      icon(g, e.part === 'lock' ? 'lock' : 'speaker', x, 4, col);
    } else {
      const s = words[e.part] || '';
      g.font = cfont(e.font);
      const w = s ? Math.ceil(g.measureText(s).width) : 0;
      x -= w + gap;
      g.fillStyle = e.part === 'volume' ? roleOf(c, e.color, c.text) : col;
      g.fillText(s, x, y);
      if (e.part === 'play') { x -= 13; icon(g, 'play', x, 4, col); }
    }
  }
  x -= 6;
  const tcol = roleOf(c, ti.color, c.text), icol = roleOf(c, ti.on, c.text_dim), ty = +(ti.y ?? 14);
  g.save();
  g.beginPath(); g.rect(0, 0, Math.max(0, x), 20); g.clip();
  g.font = cfont(ti.font);
  if (rnp) {
    icon(g, 'play', 5, 4, tcol);
    g.font = cfont(ti.font);
    g.fillStyle = tcol; g.fillText(`${(h.vol || '-12').replace('−', '-')}dB`, 22, ty);
  } else {
    icon(g, h.np ? 'note' : 'section', 5, 4, icol);
    g.font = cfont(ti.font);
    g.fillStyle = tcol; g.fillText(h.title ?? 'Library', 22, ty);
  }
  g.restore();
}

function selection(g, b, handle) {                  // the selected element: dashed outline, resize handle
  g.setLineDash([3, 2]);
  g.strokeStyle = '#FF3EA5';
  g.lineWidth = 1;
  g.strokeRect(b.x - 1.5, b.y - 1.5, b.w + 3, b.h + 3);
  g.setLineDash([]);
  if (handle) {
    g.fillStyle = '#FF3EA5';
    g.fillRect(b.x + b.w - 3, b.y + b.h - 3, 6, 6);
  }
}

/** Draw Now Playing from a layout (els) in a theme's 25 colours (c, as the panel shows them). sel: the
 * selected element's index (outlined, with its resize handle); header: the layout's [header]. */
export function drawLayout(canvas, els, c, sel = -1, sample = SAMPLE, header = null) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(canvas.width / 320, 0, 0, canvas.height / 170, 0, 0);
  drawHeader(g, header, c, { np: true, title: '1 / 3', vol: '-12' });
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
      const f = cfont(e.font || 'b13'), m = FONT_METRICS[e.font || 'b13'] || FONT_METRICS.b13;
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
  if (sel >= 0 && els[sel]) selection(g, boxOf(els[sel]), els[sel].kind !== 'badge');
}

const textW = (g, font, s) => { g.font = cfont(font); return Math.ceil(g.measureText(s).width); };

// one list row at y (as ui/nav.c draw_row)
function drawRow(g, els, row, r, y, sel, c) {
  let take = 0, vleft = 0x7fff, markR = -1;
  const val = els.find((e) => e.kind === 'value');
  for (const e of els) if (e.kind === 'chev' && r.chev) take = +(e.take ?? 0);
  if (val && r.v) {
    let w = textW(g, val.font, r.v);
    if (val.max && w > +val.max) w = +val.max;
    vleft = val.x + val.w - take - w - +(val.gap ?? 0);
  }
  const clipText = (font, s, x, yb, w, col, align = 'left') => {
    g.save();
    g.beginPath(); g.rect(x, y, Math.max(0, w), row); g.clip();
    g.font = cfont(font); g.textAlign = align; g.fillStyle = col;
    g.fillText(s, align === 'right' ? x + w : x, yb);
    g.restore();
  };
  for (const e of els) {
    const x = e.x, yb = y + e.y;
    if (e.kind === 'select') { if (sel) { g.fillStyle = roleOf(c, e.color, c.sel_bg); g.fillRect(x, y + e.y, e.w, e.h); } }
    else if (e.kind === 'box') { g.fillStyle = roleOf(c, e.color, c.divider); g.fillRect(x, y + e.y, e.w, e.h); }
    else if (e.kind === 'frame') { g.strokeStyle = roleOf(c, e.color, c.divider); g.lineWidth = 1; g.strokeRect(x + 0.5, y + e.y + 0.5, e.w - 1, e.h - 1); }
    else if (e.kind === 'mark') {
      const base = sel ? c.sel_text : r.off && !e.color ? c.text_off : roleOf(c, e.color, c.text_dim);
      const on = sel ? c.sel_text : roleOf(c, e.on, c.accent);
      if (r.playing) { icon(g, 'speaker', x, yb, on); markR = x + 12; }
      else if (r.radio) { icon(g, r.on ? 'radio_on' : 'radio', x, yb, r.on ? on : base); markR = x + 12; }
      else if (r.num) {
        clipText(e.numfont || 'b13', String(r.num), +(e.numx ?? 0), y + +(e.numy ?? 0), +(e.numw ?? 0),
          sel ? c.sel_text : roleOf(c, e.color, c.text_dim), 'right');
        markR = +(e.numx ?? 0) + +(e.numw ?? 0);
      } else if (r.icon && e.icons !== '0') icon(g, 'section', x, yb, base);
    } else if (e.kind === 'value' && r.v) {
      const vx = vleft + +(e.gap ?? 0);
      clipText(e.font, r.v, vx, yb, e.x + e.w - take - vx, sel ? c.sel_text : r.off ? c.text_off : roleOf(c, e.color, c.value || c.accent));
    } else if (e.kind === 'label') {
      let lx = x;
      const rr = Math.min(e.x + e.w - take, vleft);
      if (e.after && markR >= 0 && lx < markR + +e.after) lx = markR + +e.after;
      clipText(r.bold && e.bold ? e.bold : e.font, r.t, lx, yb, rr - lx, sel ? c.sel_text : r.off ? c.text_off : roleOf(c, e.color, c.text));
    } else if (e.kind === 'chev' && r.chev) {
      const col = sel ? c.sel_text : roleOf(c, e.color, c.text_dim);
      if (e.style === 'text') clipText(e.font, '>', x, yb, 9, col);
      else icon(g, 'chev', x, yb, col);
    }
  }
}

/** Draw a list (and its header) from a layout's [list] ({ row, els }) and [header]. sel: the selected row
 * element (outlined on the first row). */
export function drawList(canvas, list, header, c, sel = -1, rows = SAMPLE_ROWS) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(canvas.width / 320, 0, 0, canvas.height / 170, 0, 0);
  drawHeader(g, header, c, { title: 'Library', play: 1, elapsed: '0:03' });
  g.fillStyle = c.background;
  g.fillRect(0, 20, 320, 150);
  const row = list.row || 21, nr = Math.min(8, Math.floor(LIST_H / row)), els = list.els;
  for (let s = 0; s < nr && s < rows.length; s++) drawRow(g, els, row, rows[s], LIST_Y + s * row, s === 0, c);
  const sc = els.find((e) => e.kind === 'scroll'), h = nr * row;
  if (sc) {
    const th = Math.max(8, Math.round((h - 6) * nr / (rows.length + 6)));
    if (sc.style === 'outline') {
      g.strokeStyle = roleOf(c, sc.track ?? sc.on, c.text); g.lineWidth = 1;
      g.strokeRect(sc.x + 0.5, LIST_Y + 1.5, 5, h - 3);
      g.fillStyle = roleOf(c, sc.color, c.text); g.fillRect(sc.x + 2, LIST_Y + 3, 2, th);
    } else {
      g.fillStyle = roleOf(c, sc.track ?? sc.on, c.divider); g.fillRect(sc.x + 1, LIST_Y + 2, 1, h - 4);
      g.fillStyle = roleOf(c, sc.color, c.scroll || c.text_dim); g.fillRect(sc.x, LIST_Y + 2, 3, th);
    }
  }
  if (sel >= 0 && els[sel]) {
    const b = boxOf(els[sel], row);
    selection(g, { ...b, y: b.y + LIST_Y }, resizable(els[sel]));
  }
}

// ---- the other screens (phase 3): [question], [slider], [info] ----
export const SCREEN_SAMPLE = {
  question: { title: 'Restore defaults', words: { line1: 'Restore the default settings?', line2: 'Volume, folders and the paired device stay' } },
  slider: { title: 'Brightness', v: 5, lo: 1, hi: 8, words: { label: 'Brightness', value: '5 / 8', min: '1', max: '8',
    note: 'Changes apply as you press. CANCEL restores 8 / 8.', restore: 'CANCEL restores 8 / 8' } },
  info: { title: 'About', lines: [['Firmware', 'GILB Nov 25 2026'], ['Board', '8 GB (HIFIEC)'], ['Battery', '100 %'],
    ['Uptime', '0 h 12 min'], ['Bluetooth', 'Off', 1], ['Display', 'ST7789']] },
};

// a screen's elements (as ui/nav.c lay_screen_draw): words, the bar's level, its icon, LCOL_TONE as tone
function drawEls(g, els, c, x, dy = 0) {
  for (const e of els) {
    const y = e.y + dy;
    const col = e.color === 'tone' ? x.tone : roleOf(c, e.color, e.kind === 'box' || e.kind === 'frame' ? c.divider : c.text);
    if (e.kind === 'box') { g.fillStyle = col; g.fillRect(e.x, y, e.w, e.h); }
    else if (e.kind === 'frame') { g.strokeStyle = col; g.lineWidth = 1; g.strokeRect(e.x + 0.5, y + 0.5, e.w - 1, e.h - 1); }
    else if (e.kind === 'icon') { if (x.icon) icon(g, x.icon, e.x, y, e.color ? col : x.iconC); }
    else if (e.kind === 'bar') {
      const span = x.hi > x.lo ? x.hi - x.lo : 1, k = (x.v ?? 0) - (x.lo ?? 0), f = Math.round(e.w * k / span);
      const fc = e.color ? col : c.bar_fill;
      if (e.style === 'steps') {
        const sw = Math.floor(e.w / (span + 1));
        for (let j = 0; j <= span; j++) {
          if (j <= k) { g.fillStyle = fc; g.fillRect(e.x + sw * j, y, sw - 4, e.h); }
          else { g.strokeStyle = fc; g.lineWidth = 1; g.strokeRect(e.x + sw * j + 0.5, y + 0.5, sw - 5, e.h - 1); }
        }
        continue;
      }
      if (e.style === 'outline') {
        g.strokeStyle = roleOf(c, e.track, c.text); g.lineWidth = 1; g.strokeRect(e.x + 0.5, y + 0.5, e.w - 1, e.h - 1);
        g.fillStyle = fc; if (f > 2) g.fillRect(e.x + 2, y + 2, Math.min(f, e.w - 2) - 2, e.h - 4);
      } else {
        g.fillStyle = roleOf(c, e.track, c.bar_track); g.fillRect(e.x, y, e.w, e.h);
        g.fillStyle = fc; g.fillRect(e.x, y, f, e.h);
        g.fillStyle = c.text; g.fillRect(e.x + f - 2, y - 4, 4, +e.h + 8);
      }
      if (e.ticks === '1') { g.fillStyle = c.text_dim; for (let j = 0; j <= span; j++) g.fillRect(e.x + Math.round(e.w * j / span), y + +e.h + 2, 1, 3); }
    } else if (e.kind === 'text') {
      const s = x.words[e.field] || '';
      if (!s) continue;
      const al = e.align === 'c' ? 'center' : e.align === 'r' ? 'right' : 'left';
      g.save(); g.beginPath(); g.rect(e.x, y - 40, e.w, 60); g.clip();
      g.font = cfont(e.font || 'b13'); g.fillStyle = col; g.textAlign = al;
      g.fillText(s, al === 'center' ? e.x + e.w / 2 : al === 'right' ? e.x + e.w : e.x, y);
      g.restore();
    }
  }
}

/** Draw one of the other screens (id: question, slider, info) from its section (sec: elements; info:
 * { row, els }), with the header and, under a question, two list rows. sel: the selected element. */
export function drawScreen(canvas, id, sec, header, list, c, sel = -1) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.setTransform(canvas.width / 320, 0, 0, canvas.height / 170, 0, 0);
  const S = SCREEN_SAMPLE[id];
  drawHeader(g, header, c, { title: S.title });
  g.fillStyle = c.background;
  g.fillRect(0, 20, 320, 150);
  const els = id === 'info' ? sec.els : sec;
  if (id === 'question') {
    drawEls(g, els, c, { words: S.words, icon: 'warn', iconC: c.warn, tone: c.warn });
    const rows = [{ icon: 1, t: 'Restore defaults' }, { icon: 1, t: 'Keep my settings' }];
    rows.forEach((r, i) => drawRow(g, list.els, list.row, r, 64 + i * list.row, i === 1, c));
  } else if (id === 'slider') {
    drawEls(g, els, c, { ...S, tone: c.text });
  } else {
    S.lines.forEach(([label, value, off], i) => drawEls(g, els, c, { words: { label, value }, tone: off ? c.warn : c.text }, sec.row * i));
  }
  if (sel >= 0 && els[sel]) selection(g, boxOf(els[sel]), resizable(els[sel]));
}

/** A new element of a kind for one of the other screens. */
export function newScreenElement(kind, id) {
  const field = (SCREENS.find(([s]) => s === id) || SCREENS[0])[2][0][0];
  switch (kind) {
    case 'text': return { kind, x: 20, y: 90, w: 200, h: 0, field, font: 'b13' };
    case 'box': return { kind, x: 20, y: 60, w: 280, h: 2, color: 'divider' };
    case 'frame': return { kind, x: 20, y: 60, w: 280, h: 40, color: 'divider' };
    case 'bar': return { kind, x: 20, y: 110, w: 280, h: 8, barkind: 'level' };
    case 'icon': return { kind, x: 10, y: 28, w: 0, h: 0 };
    default: return null;
  }
}

/** The element under a point (topmost first), or -1; and whether it is on its resize handle. A list row's
 * elements: the point from the first row's top-left. */
export function hitTest(els, x, y, row = 21) {
  for (let i = els.length - 1; i >= 0; i--) {
    const b = boxOf(els[i], row);
    const onHandle = Math.abs(x - (b.x + b.w)) <= 5 && Math.abs(y - (b.y + b.h)) <= 5 && resizable(els[i]);
    if (onHandle || (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2)) return { i, handle: onHandle };
  }
  return { i: -1, handle: false };
}

/** A new element of a kind, in the middle of the screen (a row's: in the row). */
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

/** A new list-row element of a kind. */
export function newRowElement(kind) {
  switch (kind) {
    case 'select': return { kind, x: 0, y: 0, w: 316, h: 21, color: 'sel_bg' };
    case 'mark': return { kind, x: 6, y: 5, w: 0, h: 0, numx: '2', numw: '18', numy: '15', numfont: 's8' };
    case 'label': return { kind, x: 24, y: 15, w: 286, h: 0, font: 'b13' };
    case 'value': return { kind, x: 24, y: 15, w: 286, h: 0, font: 'b13', color: 'value', gap: '8' };
    case 'chev': return { kind, x: 304, y: 5, w: 0, h: 0, take: '10' };
    case 'scroll': return { kind, x: 316, y: 0, w: 0, h: 0 };
    case 'box': return { kind, x: 24, y: 20, w: 286, h: 1, color: 'divider' };
    case 'frame': return { kind, x: 2, y: 1, w: 312, h: 19, color: 'divider' };
    default: return null;
  }
}
