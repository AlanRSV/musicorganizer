// ReChord's boot splash: a picture shown from the moment storage is up until the first screen
// (ReChord firmware/ui/np_extra.c). The player reads `RECHORD/SPLASH.RGB`: 320 x 170 RGB565
// little-endian, rows top down, exactly 108,800 bytes, no header (cover56.rgb's format, full
// screen). Without the file, or with one of another size, the player shows "RECHORD" and its build.

import { packRgb565 } from './covers.js';

export const SPLASH_W = 320;
export const SPLASH_H = 170;
export const SPLASH_BYTES = SPLASH_W * SPLASH_H * 2;
export const SPLASH_DIR = 'RECHORD';
export const SPLASH_NAME = 'SPLASH.RGB';

/**
 * Where a w x h picture goes on the screen. fill: the centred part with the screen's shape, scaled
 * to cover it all (the rest is cropped); fit: all of it, scaled to fit, centred on black.
 * Returns { sx, sy, sw, sh, dx, dy, dw, dh } (source and destination rectangles).
 */
export function splashRects(w, h, mode = 'fill') {
  const screen = SPLASH_W / SPLASH_H, pic = w / h;
  if (mode === 'fit') {
    const s = Math.min(SPLASH_W / w, SPLASH_H / h);
    const dw = Math.round(w * s), dh = Math.round(h * s);
    return { sx: 0, sy: 0, sw: w, sh: h, dx: Math.floor((SPLASH_W - dw) / 2), dy: Math.floor((SPLASH_H - dh) / 2), dw, dh };
  }
  let sw = w, sh = h;
  if (pic > screen) sw = Math.round(h * screen);   // wider than the screen: crop the sides
  else sh = Math.round(w / screen);                // taller: crop top and bottom
  return { sx: Math.floor((w - sw) / 2), sy: Math.floor((h - sh) / 2), sw, sh, dx: 0, dy: 0, dw: SPLASH_W, dh: SPLASH_H };
}

/** RGB565 little-endian bytes -> RGBA (what the player shows), for a preview. */
export function rgb565ToRgba(bytes) {
  const n = bytes.length >> 1;
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
    const r = v >> 11, g = (v >> 5) & 63, b = v & 31;
    out[i * 4] = (r * 255 + 15) / 31 | 0;
    out[i * 4 + 1] = (g * 255 + 31) / 63 | 0;
    out[i * 4 + 2] = (b * 255 + 15) / 31 | 0;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * A picture (Blob) as SPLASH.RGB bytes, in the browser: scaled down in halving steps (a clean
 * average, as the covers are), placed by splashRects. { bytes, width, height } of the source.
 */
export async function renderSplash(blob, mode = 'fill') {
  const bmp = await createImageBitmap(blob);
  try {
    const r = splashRects(bmp.width, bmp.height, mode);
    let cur = { img: bmp, x: r.sx, y: r.sy, w: r.sw, h: r.sh };
    while (cur.w > r.dw * 2 && cur.h > r.dh * 2) {     // halve until within 2x of the target
      const w = Math.max(r.dw, Math.round(cur.w / 2)), h = Math.max(r.dh, Math.round(cur.h / 2));
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(cur.img, cur.x, cur.y, cur.w, cur.h, 0, 0, w, h);
      cur = { img: c, x: 0, y: 0, w, h };
    }
    const c = new OffscreenCanvas(SPLASH_W, SPLASH_H);
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, SPLASH_W, SPLASH_H);
    g.imageSmoothingQuality = 'high';
    g.drawImage(cur.img, cur.x, cur.y, cur.w, cur.h, r.dx, r.dy, r.dw, r.dh);
    const bytes = packRgb565(g.getImageData(0, 0, SPLASH_W, SPLASH_H).data);
    if (bytes.length !== SPLASH_BYTES) throw new Error('splash size');
    return { bytes, width: bmp.width, height: bmp.height };
  } finally {
    bmp.close();
  }
}
