// A GILB screen drawn in a theme's colours, for the theme editor: the Library list, Now Playing
// and a menu with the key bar, and Look: Retro's list and Now Playing. An approximation of the firmware's
// layout (ui/nav.c, ui/screens.c, ui/retro.c):
// the same places and colours, the browser's font. Every colour as the 16-bit panel shows it.

import { shown, mix } from './themes.js';

export const PREVIEW_W = 320;
export const PREVIEW_H = 170;
export const SCREENS = [
  ['list', 'Library'],
  ['np', 'Now Playing'],
  ['menu', 'A menu, with the key bar'],
];

const FONT = '"Noto Sans", "Segoe UI", system-ui, sans-serif';
const HEAD = 20, ROW = 21;

function header(g, c, title) {
  g.fillStyle = c.header_bg;
  g.fillRect(0, 0, PREVIEW_W, HEAD);
  g.fillStyle = c.divider;
  g.fillRect(0, HEAD - 1, PREVIEW_W, 1);
  g.fillStyle = c.text;
  g.font = `600 14px ${FONT}`;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(title, 8, HEAD / 2);
  g.font = `11px ${FONT}`;
  g.textAlign = 'right';
  g.fillText('−40', 200, HEAD / 2);
  g.fillText('12:00 PM', 270, HEAD / 2);
  g.strokeStyle = c.text;               // the battery
  g.lineWidth = 1;
  g.strokeRect(284.5, 6.5, 22, 9);
  g.fillRect(307, 9, 2, 4);
  g.fillRect(286, 8, 15, 6);
}

function rows(g, c, list, sel, y0 = HEAD + 1) {
  g.textBaseline = 'middle';
  list.forEach((r, i) => {
    const y = y0 + i * ROW, on = i === sel;
    if (on) {
      g.fillStyle = c.sel_bg;
      g.fillRect(0, y, 316, ROW);
    }
    const fg = on ? c.sel_text : r.off ? c.text_off : r.danger ? c.danger : c.text;
    g.fillStyle = on ? c.sel_text : r.off ? c.text_off : c.accent;   // the row's icon
    g.beginPath();
    g.arc(14, y + ROW / 2, 4, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = fg;
    g.font = `14px ${FONT}`;
    g.textAlign = 'left';
    g.fillText(r.text, 26, y + ROW / 2 + 1);
    if (r.value != null) {
      g.fillStyle = on ? c.sel_text : r.off ? c.text_off : c.value;
      g.textAlign = 'right';
      g.fillText(r.value + (r.chev ? '  ›' : ''), 310, y + ROW / 2 + 1);
    }
  });
}

function scrollbar(g, c, top, size) {
  g.fillStyle = c.scroll;
  g.fillRect(317, HEAD + 1 + top, 2, size);
}

function drawList(g, c) {
  header(g, c, 'Library · Internal');
  rows(g, c, [
    { text: 'All songs', value: '1,204', chev: true },
    { text: 'Albums', value: '87', chev: true },
    { text: 'Artists', value: '42', chev: true },
    { text: 'Genres', value: '9', chev: true },
    { text: 'Years', value: '23', chev: true },
    { text: 'Favourites', value: 'none yet', chev: true },
    { text: 'Playlists', value: '3', chev: true },
  ], 1);
  scrollbar(g, c, 0, 120);
}

function drawNp(g, c) {
  header(g, c, '♫ 3 / 12');
  const x = 6, y = 24, s = 112;                 // the cover tile
  const grd = g.createLinearGradient(x, y, x + s, y + s);
  grd.addColorStop(0, c.accent);
  grd.addColorStop(1, c.sel_bg);
  g.fillStyle = grd;
  g.fillRect(x, y, s, s);
  g.fillStyle = c.on_accent;
  g.font = `700 40px ${FONT}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('A', x + s / 2, y + s / 2 + 2);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = c.text;
  g.font = `700 17px ${FONT}`;
  g.fillText('Song Title', 126, 46);
  g.font = `14px ${FONT}`;
  g.fillText('Artist Name', 126, 68);
  g.fillStyle = c.text_dim;
  g.fillText('Album Name', 126, 86);
  const badge = (label, bx, fill, fg, outline) => {
    g.font = `600 10px ${FONT}`;
    const w = g.measureText(label).width + 8;
    if (outline) {
      g.strokeStyle = fill;
      g.strokeRect(bx + 0.5, 101.5, w, 13);
    } else {
      g.fillStyle = fill;
      g.fillRect(bx, 101, w + 1, 14);
    }
    g.fillStyle = fg;
    g.fillText(label, bx + 4.5, 112);
    return bx + w + 6;
  };
  let bx = badge('FLAC', 126, c.badge_bg, c.badge_text);
  bx = badge('24/96', bx, c.hires, c.hires, true);
  g.fillStyle = c.text_dim;
  g.font = `10px ${FONT}`;
  g.fillText('2304 KBPS · 41.6 MB', 126, 130);
  g.fillStyle = c.bar_track;                      // progress
  g.fillRect(8, 143, 304, 3);
  g.fillStyle = c.bar_fill;
  g.fillRect(8, 143, 122, 3);
  g.fillStyle = c.text;
  g.fillRect(129, 140, 2, 9);
  g.font = `13px ${FONT}`;
  g.fillText('1:12', 8, 164);
  g.textAlign = 'right';
  g.fillText('−2:31', 312, 164);
  g.textAlign = 'center';
  g.fillStyle = c.text_dim;
  g.font = `10px ${FONT}`;
  g.fillText('NEXT  NEXT SONG', 160, 163);
  g.textAlign = 'left';
}

function drawMenu(g, c) {
  header(g, c, 'Options');
  rows(g, c, [
    { text: 'Shuffle', value: 'On' },
    { text: 'Add to playlist', value: '', chev: true },
    { text: 'Lyrics (none found)', off: true },
    { text: 'Delete playlist', danger: true },
  ], 0);
  // a notice line, then the key bar
  g.fillStyle = c.surface;
  g.fillRect(8, 108, 304, 22);
  g.fillStyle = c.success;
  g.font = `12px ${FONT}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  g.fillText('✓ Added to Favourites', 16, 119);
  g.fillStyle = c.warn;
  g.textAlign = 'right';
  g.fillText('Battery 15 %', 304, 119);
  const ky = 138;
  g.fillStyle = c.keybar_bg;
  g.fillRect(0, ky, PREVIEW_W, PREVIEW_H - ky);
  g.fillStyle = c.divider;
  g.fillRect(0, ky, PREVIEW_W, 1);
  const keys = [['BACK', 'HOME'], ['PLAY', 'PLAY'], ['MENU', 'NOW']];
  keys.forEach(([k, hold], i) => {
    const kx = i * 107;
    if (i === 1) {
      g.fillStyle = c.key_press;
      g.fillRect(kx + 2, ky + 2, 103, PREVIEW_H - ky - 4);
    }
    g.textAlign = 'center';
    g.fillStyle = c.key_text;
    g.font = `600 11px ${FONT}`;
    g.fillText(k, kx + 53, ky + 11);
    g.fillStyle = c.key_hold;
    g.font = `9px ${FONT}`;
    g.fillText(`hold: ${hold}`, kx + 53, ky + 24);
  });
  g.textAlign = 'left';
}

// ---- Look: Retro (firmware ui/nav.c nav_retro_list, ui/retro.c, ui/screens.c np_draw) ----
// GILB's pixel font (PX) is the browser's bold monospace here: the places and colours are the player's.
export const RETRO_SCREENS = [
  ['rlist', 'Library (Retro)'],
  ['rnp', 'Now Playing (Retro)'],
];
const PXF = (px) => `700 ${px}px "Lucida Console", "Consolas", monospace`;

function retroHeader(g, c, title) {
  g.fillStyle = c.header_bg;
  g.fillRect(0, 0, PREVIEW_W, HEAD);
  g.fillStyle = c.divider;
  g.fillRect(0, HEAD - 1, PREVIEW_W, 1);
  g.fillStyle = c.text;
  g.font = PXF(14);
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(title, 8, HEAD / 2 + 1);
  g.textAlign = 'right';
  g.font = PXF(12);
  g.fillText('100%', 280, HEAD / 2 + 1);
  g.strokeStyle = c.text;               // the battery
  g.lineWidth = 1;
  g.strokeRect(284.5, 6.5, 22, 9);
  g.fillRect(307, 9, 2, 4);
  g.fillRect(286, 8, 15, 6);
}

function drawRetroList(g, c) {
  retroHeader(g, c, 'Library');
  const list = [['All songs', '1204'], ['Albums', '87'], ['Artists', '42'], ['Genres', '9'], ['Years', '23'],
    ['Favourites', 'none yet'], ['Playlists', '3']];
  g.textBaseline = 'middle';
  list.forEach(([text, value], i) => {
    const y = HEAD + 1 + i * ROW, on = i === 1;
    if (on) {
      g.fillStyle = c.sel_bg;
      g.fillRect(0, y, 312, ROW);
    }
    g.fillStyle = on ? c.sel_text : c.text;
    g.font = PXF(14);
    g.textAlign = 'left';
    g.fillText(text, 8, y + ROW / 2 + 1);
    g.textAlign = 'right';
    g.fillText(value, 284, y + ROW / 2 + 1);
    g.fillText('>', 306, y + ROW / 2 + 1);
  });
  g.strokeStyle = c.text;               // the outlined scrollbar, its thumb solid
  g.lineWidth = 1;
  g.strokeRect(313.5, HEAD + 1.5, 5, 145);
  g.fillStyle = c.text;
  g.fillRect(315, HEAD + 4, 2, 110);
}

function drawRetroNp(g, c) {
  retroHeader(g, c, '▶ -40dB');
  g.fillStyle = mix(c.background, c.text, 36 / 256);   // the darker panel in a light rim
  g.fillRect(3, HEAD + 2, PREVIEW_W - 6, PREVIEW_H - HEAD - 5);
  g.fillStyle = c.text;
  g.font = PXF(13);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillText('1 of 3', 8, 37);
  g.fillRect(8, 42, 84, 84);            // the cover: a block of the ink, the initials in the glass
  g.fillStyle = c.background;
  g.font = `700 30px ${FONT}`;
  g.textAlign = 'center';
  g.fillText('PD', 50, 95);
  g.fillStyle = c.text;
  g.font = PXF(15);
  g.textAlign = 'left';
  ['Low Battery', 'The Testers', 'Pixel Days', '1999'].forEach((s, i) => g.fillText(s, 102, 58 + 22 * i));
  g.strokeStyle = c.text;               // the outlined progress bar
  g.lineWidth = 1;
  g.strokeRect(8.5, 139.5, 303, 9);
  g.fillStyle = c.bar_fill;
  g.fillRect(10, 141, 120, 6);
  g.fillStyle = c.text;
  g.font = PXF(14);
  g.fillText('1:12', 8, 165);
  g.textAlign = 'right';
  g.fillText('-2:31', 312, 165);
  g.textAlign = 'center';
  g.font = PXF(9);
  g.fillText('99 kbps vbr', 160, 162);
  g.textAlign = 'left';
}

/** Draw screen `which` of a theme (colours as #RRGGBB) on a canvas, at its size (any scale). */
export function drawPreview(canvas, which, colors) {
  const g = canvas.getContext('2d');
  const c = Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, shown(v)]));
  g.setTransform(canvas.width / PREVIEW_W, 0, 0, canvas.height / PREVIEW_H, 0, 0);
  g.fillStyle = c.background;
  g.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
  ({ list: drawList, np: drawNp, menu: drawMenu, rlist: drawRetroList, rnp: drawRetroNp })[which](g, c);
}
