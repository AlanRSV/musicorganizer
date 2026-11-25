// GILB themes (ReChord's fork): the player's 25 colours (firmware/theme/theme.h), its five built-in themes
// (firmware/theme/themes_builtin.c), and the theme files it reads from GILB/THEMES/<name>.txt
// (one `key=#RRGGBB` a line; keys left out keep Classic's colour). Settings > Display > Theme lists
// them after the built-ins; Refresh themes reads the folder again. Look: Retro has its own themes
// (below: three colours each, GILB/THEMES/RETRO/), chosen apart from the Modern one.
//
// The panel shows 16-bit colour (RGB565): every colour here is shown as the player will show it.

export const THEME_DIR = 'GILB/THEMES';
export const NAME_MAX = 23;              // THEME_NAME_MAX - 1
export const FILE_MAX = 1023;            // the player reads a file's first 1023 bytes

/** The 25 colours: key (the file's), label, group, what it colours. */
export const TOKENS = [
  ['background', 'Background', 'Screen', 'Behind everything'],
  ['surface', 'Surface', 'Screen', 'Panels and cards on the background'],
  ['header_bg', 'Header', 'Screen', 'The band at the top'],
  ['divider', 'Divider', 'Screen', 'Thin lines between parts'],
  ['scroll', 'Scrollbar', 'Screen', 'The scrollbar thumb'],
  ['text', 'Text', 'Text', 'Titles and list rows'],
  ['text_dim', 'Dim text', 'Text', 'Album names, hints'],
  ['text_off', 'Disabled text', 'Text', 'Rows you can’t pick'],
  ['value', 'Values', 'Text', 'Numbers and settings on the right of rows'],
  ['accent', 'Accent', 'Highlights', 'Marks, icons, live values'],
  ['on_accent', 'On accent', 'Highlights', 'Text on accent-coloured fills'],
  ['sel_bg', 'Selected row', 'Highlights', 'The row the cursor is on'],
  ['sel_text', 'Selected text', 'Highlights', 'Text on the selected row'],
  ['bar_track', 'Bar track', 'Bars and badges', 'Progress and volume bar, empty part'],
  ['bar_fill', 'Bar fill', 'Bars and badges', 'Progress and volume bar, filled part'],
  ['badge_bg', 'Badge', 'Bars and badges', 'Format badges (FLAC, MP3)'],
  ['badge_text', 'Badge text', 'Bars and badges', 'Text on the badges'],
  ['hires', 'Hi-res badge', 'Bars and badges', 'The hi-res badge'],
  ['keybar_bg', 'Key bar', 'Key bar', 'The key hints band'],
  ['key_text', 'Key text', 'Key bar', 'Key hints'],
  ['key_hold', 'Hold text', 'Key bar', 'What holding a key does'],
  ['key_press', 'Pressed key', 'Key bar', 'A key being pressed or held'],
  ['danger', 'Danger', 'Status', 'Errors, delete, low battery'],
  ['success', 'OK', 'Status', 'Done, charging'],
  ['warn', 'Warning', 'Status', 'Warnings'],
].map(([key, label, group, hint]) => ({ key, label, group, hint }));
export const KEYS = TOKENS.map((t) => t.key);

const B = (name, hex) => ({ name, colors: Object.fromEntries(KEYS.map((k, i) => [k, '#' + hex[i]])) });
// in TOKENS' order (themes_builtin.c's 8-bit values)
export const BUILTINS = [
  B('Classic', ['121218', '1E2029', '121218', '2E313C', '5C606A', 'ECEEF2', '9296A0', '5C606A', '6FB5FF', '409CFF', 'FFFFFF',
    '2A66BE', 'FFFFFF', '2E313C', '409CFF', '2E313C', 'E2E4EA', 'E8B04B', '1A1C24', 'D4D7DE', '7C808A', '2D6FB8', 'FF5252',
    '52D678', 'FFB020']),
  B('Paper', ['F6F0E4', 'FFFCF4', 'EDE5D4', 'D3C8B4', 'B3A994', '302A20', '7A7060', 'B3A994', '9E5A14', '9E5A14', 'FFFFFF',
    '9E5A14', 'FFFFFF', 'DCD2BF', '9E5A14', 'E3D9C5', '302A20', '9A6A00', 'EDE5D4', '302A20', '8A806E', 'D9B98F', 'B02A2A',
    '2E7C46', 'A86200']),
  B('Night', ['08080C', '16161E', '08080C', '1C1C26', '3C3C46', 'AAAAB2', '62626E', '3C3C46', '4F8CC0', '2474B4', 'D8D8E0',
    '1D4E78', 'D8D8E0', '1C1C26', '2474B4', '1C1C26', '9A9AA4', 'A07A30', '0E0E14', '8A8A94', '62626E', '1D4E78', 'B45656',
    '46966A', 'A87A2C']),
  B('Contrast', ['000000', '000000', '000000', 'FFFFFF', 'FFFFFF', 'FFFFFF', 'E6E6E6', '8C8C8C', 'FFD500', 'FFD500', '000000',
    'FFD500', '000000', '5A5A5A', 'FFD500', 'FFFFFF', '000000', 'FFD500', '000000', 'FFFFFF', 'C8C8C8', 'FFD500', 'FF5050',
    '50FF80', 'FFB000']),
  B('Pink', ['1E1218', '2A1A23', '1E1218', '3A2630', '6E5560', 'F8E8EF', 'B8949F', '6E5560', 'FF9CC8', 'FF6FAE', 'FFFFFF',
    'C2427E', 'FFFFFF', '3A2630', 'FF6FAE', '3A2630', 'F8E8EF', 'FFC56B', '26171F', 'F0D8E3', 'A0808C', 'C2427E', 'FF5A5A',
    '5ED69A', 'FFB347']),
];
export const BASE = BUILTINS[0];         // what a file's missing keys fall back to

// ---- colour ----
const clamp8 = (v) => Math.max(0, Math.min(255, Math.round(v)));
export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
}
export const rgbToHex = ([r, g, b]) => '#' + [r, g, b].map((c) => clamp8(c).toString(16).padStart(2, '0')).join('').toUpperCase();

/** 8-bit #RRGGBB -> the player's RGB565 value (theme_file.c's rounding: truncate). */
export function to565(hex) {
  const [r, g, b] = hexToRgb(hex);
  return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
}
/** RGB565 -> #RRGGBB, as the panel shows it. */
export function from565(v) {
  const r = v >> 11, g = (v >> 5) & 63, b = v & 31;
  return rgbToHex([(r * 255 + 15) / 31 | 0, (g * 255 + 31) / 63 | 0, (b * 255 + 15) / 31 | 0]);
}
/** What the player really shows for a colour. */
export const shown = (hex) => from565(to565(hex));

/** a mixed toward b by t (0 = a, 1 = b), in sRGB. */
export function mix(a, b, t) {
  const x = hexToRgb(a), y = hexToRgb(b);
  return rgbToHex(x.map((c, i) => c + (y[i] - c) * t));
}

function lum(hex) {
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = hexToRgb(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio, 1..21, of the colours as shown. */
export function contrast(a, b) {
  const la = lum(shown(a)), lb = lum(shown(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
export const isDark = (hex) => lum(hex) < 0.18;
const readableOn = (bg) => (contrast('#FFFFFF', bg) >= contrast('#000000', bg) ? '#FFFFFF' : '#000000');

// ---- simple mode: four colours make all 25 ----
/**
 * A whole theme from the background, the text, the accent and the selected row: the rest are
 * blends of them (dividers a little toward the text, dim text half way to the background, ...),
 * the status colours from Classic (dark) or Paper (light).
 */
export function derive({ background, text, accent, sel_bg }) {
  const dark = isDark(background);
  const st = (dark ? BUILTINS[0] : BUILTINS[1]).colors;
  const toward = (t) => mix(background, text, t);
  return {
    background,
    surface: toward(dark ? 0.05 : 0.03),
    header_bg: background,
    divider: toward(0.14),
    scroll: toward(0.3),
    text,
    text_dim: toward(0.6),
    text_off: toward(0.32),
    value: contrast(accent, background) >= 3 ? mix(accent, text, dark ? 0.2 : 0) : mix(accent, text, 0.5),
    accent,
    on_accent: readableOn(accent),
    sel_bg,
    sel_text: readableOn(sel_bg),
    bar_track: toward(0.14),
    bar_fill: accent,
    badge_bg: toward(dark ? 0.14 : 0.1),
    badge_text: toward(0.92),
    hires: st.hires,
    keybar_bg: toward(dark ? 0.03 : 0.04),
    key_text: toward(0.88),
    key_hold: toward(0.5),
    key_press: mix(sel_bg, background, 0.15),
    danger: st.danger,
    success: st.success,
    warn: st.warn,
  };
}

// ---- names and files ----
/** A theme's name as a file name: letters, digits, spaces, - and _, up to 23. '' if none left. */
export function cleanName(name) {
  return String(name ?? '').replace(/[^A-Za-z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
}
/** Why a name can't be used, or ''. */
export function nameProblem(name) {
  const n = cleanName(name);
  if (!n) return 'Give it a name (letters, digits, spaces, - and _).';
  if (BUILTINS.some((b) => b.name.toLowerCase() === n.toLowerCase())) return `“${n}” is a built-in theme’s name: the player would skip the file.`;
  return '';
}
export const fileNameOf = (name) => `${cleanName(name)}.txt`;

/** The file the player reads: every colour, as #RRGGBB (so it never depends on Classic changing). */
export function themeFileText(name, colors) {
  const lines = [`# ${cleanName(name)}: a GILB theme (Echo Library)`];
  for (const k of KEYS) lines.push(`${k}=${(colors[k] || BASE.colors[k]).toUpperCase()}`);
  return lines.join('\r\n') + '\r\n';
}

const ALIAS = { bg: 'background', ok: 'success' };
/**
 * A theme file's colours, as the player reads it (theme_file.c): `key=value` lines, # and ;
 * comments, #RRGGBB, 0x-hex or decimal RGB565; unknown keys and bad lines skipped. Keys left out
 * are Classic's. Returns { colors, applied }.
 */
export function parseThemeFile(text) {
  const colors = { ...BASE.colors };
  let applied = 0;
  for (const raw of String(text).slice(0, FILE_MAX).split(/\r?\n/)) {
    const line = raw.replace(/\s[;#].*$/, '').trim();
    if (!line || line[0] === '#' || line[0] === ';') continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    let key = line.slice(0, eq).trim().toLowerCase();
    key = ALIAS[key] || key;
    if (!KEYS.includes(key)) continue;
    const v = line.slice(eq + 1).trim();
    let hex = null;
    if (/^#[0-9a-f]{6}$/i.test(v)) hex = shown(v);
    else if (/^0x[0-9a-f]{1,4}$/i.test(v)) hex = from565(parseInt(v, 16));
    else if (/^\d{1,5}$/.test(v) && +v < 65536) hex = from565(+v);
    if (!hex) continue;
    colors[key] = hex.toUpperCase();
    applied++;
  }
  return { colors, applied };
}

// ---- Look: Retro's themes (firmware/theme/themes_builtin.c theme_retro_derive) ----
// Retro has its own list on the player (Settings › Display › Theme while the Look is Retro): its
// built-ins, then GILB/THEMES/RETRO/<name>.txt. A Retro file names three colours; the player works
// out the rest from them (any other key the file names still applies).
export const RETRO_DIR = 'GILB/THEMES/RETRO';
export const RETRO_KEYS = [
  ['glass', 'Glass', 'The background: the LCD’s lit glass'],
  ['ink', 'Ink', 'Text, lines, bars and segments'],
  ['highlight', 'Highlight', 'The row the cursor is on'],
].map(([key, label, hint]) => ({ key, label, hint }));
export const RETRO_BUILTINS = [
  { name: 'LCD', glass: '#C5D0E2', ink: '#23317F', highlight: '#23317F' },
  { name: 'Amber', glass: '#F0A93A', ink: '#3B1D05', highlight: '#3B1D05' },
  { name: 'Green LCD', glass: '#9BBC0F', ink: '#0F380F', highlight: '#0F380F' },
  { name: 'Mono', glass: '#C8C8C0', ink: '#101010', highlight: '#101010' },
];
export const RETRO_FILES_MAX = 6;        // THEME_RETRO_MAX (10) less the four built-ins
const RETRO_STATUS = { danger: '#8C1F2E', success: '#1F6B3A', warn: '#7A5200' };

const luma = (hex) => { const [r, g, b] = hexToRgb(shown(hex)); return 0.299 * r + 0.587 * g + 0.114 * b; };

/** All 25 colours from Retro's three, as the player works them out (t/256 steps between them). */
export function retroDerive({ glass, ink, highlight }) {
  const m = (a, b, t) => mix(a, b, t / 256);
  const hl = highlight || ink;
  const selText = Math.abs(luma(glass) - luma(hl)) >= Math.abs(luma(ink) - luma(hl)) ? glass : ink;
  const dim = m(ink, glass, 44), rule = m(ink, glass, 12);
  return {
    background: glass, header_bg: glass, keybar_bg: glass, bar_track: glass, on_accent: glass, badge_text: glass,
    surface: m(glass, ink, 18), divider: rule, scroll: rule,
    text: ink, accent: ink, value: ink, key_text: ink, bar_fill: ink, badge_bg: ink, hires: ink,
    text_dim: dim, key_hold: dim, text_off: m(ink, glass, 160),
    sel_bg: hl, sel_text: selText, key_press: m(glass, hl, 64),
    ...RETRO_STATUS,
  };
}

/** Now Playing's darker panel in Retro (ui/screens.c np_draw): 36/256 of the way to the ink. */
export const retroPanel = (c) => mix(c.background, c.text, 36 / 256);

/** Why a Retro theme's name can't be used, or ''. */
export function retroNameProblem(name) {
  const n = cleanName(name);
  if (!n) return 'Give it a name (letters, digits, spaces, - and _).';
  if (RETRO_BUILTINS.some((b) => b.name.toLowerCase() === n.toLowerCase())) return `“${n}” is a built-in Retro theme’s name: the player would skip the file.`;
  return '';
}

/** The Retro file the player reads: its three colours. */
export function retroFileText(name, c) {
  return [`# ${cleanName(name)}: a GILB Retro theme (Echo Library)`,
    `glass=${c.glass.toUpperCase()}`, `ink=${c.ink.toUpperCase()}`, `highlight=${(c.highlight || c.ink).toUpperCase()}`]
    .join('\r\n') + '\r\n';
}

const RETRO_ALIAS = { background: 'glass', bg: 'glass', text: 'ink', sel_bg: 'highlight' };
/** A Retro file's three colours, as the player reads them (keys left out: LCD's; highlight: the ink). */
export function parseRetroFile(text) {
  const { glass, ink } = RETRO_BUILTINS[0];
  const out = { glass: shown(glass), ink: shown(ink), highlight: null };
  let applied = 0;
  for (const raw of String(text).slice(0, FILE_MAX).split(/\r?\n/)) {
    const line = raw.replace(/\s[;#].*$/, '').trim();
    if (!line || line[0] === '#' || line[0] === ';') continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    let key = line.slice(0, eq).trim().toLowerCase();
    key = RETRO_ALIAS[key] || key;
    if (!(key in out)) continue;
    const v = line.slice(eq + 1).trim();
    let hex = null;
    if (/^#[0-9a-f]{6}$/i.test(v)) hex = shown(v);
    else if (/^0x[0-9a-f]{1,4}$/i.test(v)) hex = from565(parseInt(v, 16));
    else if (/^\d{1,5}$/.test(v) && +v < 65536) hex = from565(+v);
    if (!hex) continue;
    out[key] = hex.toUpperCase();
    applied++;
  }
  out.highlight = out.highlight || out.ink;
  return { colors: out, applied };
}

/** Retro's pairs that may be hard to read: [{ label, ratio, want }]. */
export function retroReadability(c) {
  const a = retroDerive(c);
  return [[a.text, a.background, 'Ink on the glass'], [a.sel_text, a.sel_bg, 'Text on the highlighted row'],
    [a.text, retroPanel(a), 'Ink on Now Playing’s panel']]
    .map(([fg, bg, label]) => ({ label, want: 4.5, ratio: contrast(fg, bg) }))
    .filter((p) => p.ratio < p.want);
}

// ---- colours from a picture ----
// The picture's main colours (a few hundred of its pixels, in buckets of similar colours), then themes made
// from them: its most common colour for the background (pushed dark or light), its most striking colourful
// one for the accent, the text and the selection chosen so they read on them.
const sat = ([r, g, b]) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx ? (mx - mn) / mx : 0; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The main colours of RGBA pixels (a canvas' ImageData.data): [{ rgb, share }], most common first. */
export function pictureColours(data) {
  const buckets = new Map();
  let n = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3] < 128) continue;                     // (see-through)
    const key = (data[i] >> 4) << 8 | (data[i + 1] >> 4) << 4 | data[i + 2] >> 4;
    const b = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
    b.r += data[i]; b.g += data[i + 1]; b.b += data[i + 2]; b.n++;
    buckets.set(key, b);
    n++;
  }
  const list = [...buckets.values()].map((b) => ({ rgb: [b.r / b.n, b.g / b.n, b.b / b.n], share: b.n / n }))
    .sort((a, b) => b.share - a.share);
  const out = [];                                       // close buckets merged into the first of them
  for (const c of list) {
    const near = out.find((o) => dist(o.rgb, c.rgb) < 48);
    if (near) near.share += c.share;
    else out.push({ ...c });
  }
  return out.sort((a, b) => b.share - a.share);
}

/** A colour pushed to a lightness that reads as a background: dark (towards black) or light (towards white). */
const toward = (rgb, to, t) => rgbToHex(rgb.map((c) => c + (to - c) * t));

/**
 * Themes from a picture's colours: [{ label, modern: { background, text, accent, sel_bg }, retro: { glass, ink, highlight } }],
 * a dark one and a light one (and one from a second accent when the picture has two striking colours).
 */
export function themesFromPicture(colours) {
  if (!colours.length) return [];
  const base = colours[0].rgb;
  const vivid = colours.filter((c) => c.share >= 0.01 && dist(c.rgb, base) > 60)
    .sort((a, b) => sat(b.rgb) ** 2 * Math.sqrt(b.share) - sat(a.rgb) ** 2 * Math.sqrt(a.share));
  const accents = (vivid.length ? vivid : colours).slice(0, 2).map((c) => c.rgb);
  const fit = (fg, bg, want) => {                       // fg moved toward white or black until it reads on bg
    const to = isDark(bg) ? 255 : 0;
    for (let t = 0; t <= 1.0001; t += 0.05) {
      const c = toward(hexToRgb(fg), to, t);
      if (contrast(c, bg) >= want) return c;
    }
    return to ? '#FFFFFF' : '#000000';
  };
  const make = (label, acc, dark) => {
    const background = toward(base, dark ? 0 : 255, dark ? 0.7 : 0.86);
    const text = toward(base, dark ? 255 : 0, dark ? 0.9 : 0.85);
    const accent = fit(rgbToHex(acc), background, 3);
    const sel_bg = toward(hexToRgb(accent), dark ? 0 : 255, 0.25);
    // Retro: a pale glass tinted by the picture and a dark ink from its accent, or (dark) a backlit LCD:
    // a dark glass and a light ink
    const glass = dark ? toward(base, 0, 0.6) : toward(base, 255, 0.72);
    const ink = fit(dark ? toward(acc, 255, 0.45) : toward(acc, 0, 0.55), glass, 7);
    return { label, modern: { background, text: fit(text, background, 7), accent, sel_bg }, retro: { glass, ink, highlight: ink } };
  };
  const out = [make('Dark', accents[0], true), make('Light', accents[0], false)];
  if (accents[1] && dist(accents[0], accents[1]) > 80) out.push(make('Dark, second colour', accents[1], true));
  return out;
}

// ---- readability ----
const PAIRS = [
  ['text', 'background', 'Text on the background', 4.5],
  ['text_dim', 'background', 'Dim text on the background', 3],
  ['value', 'background', 'Values on the background', 3],
  ['sel_text', 'sel_bg', 'Text on the selected row', 4.5],
  ['text', 'header_bg', 'The header’s title', 4.5],
  ['on_accent', 'accent', 'Text on the accent', 2.5],
  ['key_text', 'keybar_bg', 'Key hints', 4.5],
  ['badge_text', 'badge_bg', 'Badge text', 3],
  ['bar_fill', 'bar_track', 'The progress bar', 1.5],
];
/** The pairs that may be hard to read: [{ label, ratio, want }]. */
export function readability(colors) {
  return PAIRS.map(([a, b, label, want]) => ({ label, want, ratio: contrast(colors[a], colors[b]) }))
    .filter((p) => p.ratio < p.want);
}
