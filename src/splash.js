// GILB's boot splash (ReChord's fork): a picture shown from the moment storage is up until the first screen
// (firmware/ui/np_extra.c). The player reads `GILB/SPLASH.RGB`: 320 x 170 RGB565
// little-endian, rows top down, exactly 108,800 bytes, no header (cover56.rgb's format, full
// screen). Without the file, or with one of another size, the player shows "GILB" and its build.
//
// An animated splash (a GIF) is `GILB/SPLASH.ANI` instead (firmware ui/np_extra.h ANI_PATH), which the
// player plays once at power-on, at most ANI_MS, before SPLASH.RGB: a 16-byte header ("GANI", u16
// version 1, u16 frames, u16 320, u16 170, u32 0), then each frame: u16 x, y, w, h (the box that
// changed since the frame before; 0 x 0: none), u16 the ms until the next frame, u16 0, and that box's
// RGB565 pixels, rows top down. The first frame is the whole screen. All little-endian. Its first frame
// is saved as SPLASH.RGB too, for a GILB from before SPLASH.ANI (705ef72): that one shows it still.

import { packRgb565 } from './covers.js';

export const SPLASH_W = 320;
export const SPLASH_H = 170;
export const SPLASH_BYTES = SPLASH_W * SPLASH_H * 2;
export const SPLASH_DIR = 'GILB';
export const SPLASH_NAME = 'SPLASH.RGB';
export const ANI_NAME = 'SPLASH.ANI';
export const ANI_MS = 3000;          // the player plays at most this much
export const ANI_MIN_MS = 20;        // a GIF frame shorter than this shows for 100 ms (as browsers do)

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
    return { bytes: drawSplash(bmp, mode), width: bmp.width, height: bmp.height };
  } finally {
    bmp.close();
  }
}

/** An ImageBitmap (or canvas) as SPLASH.RGB bytes, placed by splashRects. */
function drawSplash(bmp, mode) {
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
  return bytes;
}

/**
 * Frames ([{ bytes: SPLASH.RGB-sized RGB565, ms }]) as SPLASH.ANI: each frame only the box that changed
 * since the one before. Frames past ANI_MS are left out (the player stops there anyway).
 */
export function packAni(frames) {
  const parts = [];
  let prev = null, total = 0, n = 0;
  for (const f of frames) {
    if (total >= ANI_MS) break;
    const ms = Math.max(1, Math.min(65535, Math.round(f.ms)));
    let x0 = 0, y0 = 0, x1 = SPLASH_W - 1, y1 = SPLASH_H - 1;
    if (prev) {
      x0 = SPLASH_W; y0 = SPLASH_H; x1 = -1; y1 = -1;
      for (let y = 0; y < SPLASH_H; y++)
        for (let x = 0; x < SPLASH_W; x++) {
          const i = (y * SPLASH_W + x) * 2;
          if (f.bytes[i] !== prev[i] || f.bytes[i + 1] !== prev[i + 1]) {
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            y1 = y;
          }
        }
    }
    const w = x1 < x0 ? 0 : x1 - x0 + 1, h = y1 < y0 ? 0 : y1 - y0 + 1;
    const part = new Uint8Array(12 + w * h * 2);
    const dv = new DataView(part.buffer);
    [w ? x0 : 0, h ? y0 : 0, w, h, ms, 0].forEach((v, k) => dv.setUint16(k * 2, v, true));
    for (let y = 0; y < h; y++) {
      const from = ((y0 + y) * SPLASH_W + x0) * 2;
      part.set(f.bytes.subarray(from, from + w * 2), 12 + y * w * 2);
    }
    parts.push(part);
    prev = f.bytes;
    total += ms;
    n++;
  }
  const head = new Uint8Array(16);
  head.set([0x47, 0x41, 0x4e, 0x49]);                 // GANI
  const hv = new DataView(head.buffer);
  hv.setUint16(4, 1, true);
  hv.setUint16(6, n, true);
  hv.setUint16(8, SPLASH_W, true);
  hv.setUint16(10, SPLASH_H, true);
  const out = new Uint8Array(16 + parts.reduce((a, p) => a + p.length, 0));
  out.set(head);
  let at = 16;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** SPLASH.ANI bytes back to whole frames ([{ bytes, ms }]), as the player shows them; null if not one. */
export function unpackAni(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 16 || String.fromCharCode(...data.subarray(0, 4)) !== 'GANI' || dv.getUint16(4, true) !== 1 ||
      dv.getUint16(8, true) !== SPLASH_W || dv.getUint16(10, true) !== SPLASH_H) return null;
  const frames = [];
  let cur = new Uint8Array(SPLASH_BYTES), at = 16;
  for (let i = 0; i < dv.getUint16(6, true); i++) {
    if (at + 12 > data.length) return null;
    const [x, y, w, h, ms] = [0, 1, 2, 3, 4].map((k) => dv.getUint16(at + k * 2, true));
    if (x + w > SPLASH_W || y + h > SPLASH_H || (!i && w * h !== SPLASH_W * SPLASH_H) || at + 12 + w * h * 2 > data.length)
      return null;
    cur = cur.slice();
    for (let r = 0; r < h; r++)
      cur.set(data.subarray(at + 12 + r * w * 2, at + 12 + (r + 1) * w * 2), ((y + r) * SPLASH_W + x) * 2);
    frames.push({ bytes: cur, ms });
    at += 12 + w * h * 2;
  }
  return frames.length ? frames : null;
}

/**
 * An animated GIF (Blob) as frames for packAni, in the browser (ImageDecoder: each frame as shown,
 * the GIF's own disposal applied). Frames after ANI_MS are not read. null when it has one frame.
 * { frames, width, height, ms (the whole GIF's length) }.
 */
export async function renderSplashGif(blob, mode = 'fill') {
  if (typeof ImageDecoder === 'undefined') return null;
  const dec = new ImageDecoder({ data: blob.stream(), type: blob.type || 'image/gif' });
  try {
    await dec.tracks.ready;
    await dec.completed;
    const count = dec.tracks.selectedTrack?.frameCount || 1;
    if (count < 2) return null;
    const frames = [];
    let width = 0, height = 0, total = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await dec.decode({ frameIndex: i });
      let ms = (image.duration || 0) / 1000;
      if (ms < ANI_MIN_MS) ms = 100;
      if (total < ANI_MS) {
        const bmp = await createImageBitmap(image);
        width = bmp.width; height = bmp.height;
        frames.push({ bytes: drawSplash(bmp, mode), ms });
        bmp.close();
      }
      image.close();
      total += ms;
    }
    return { frames, width, height, ms: total };
  } finally {
    dec.close();
  }
}
