// Headphone EQ from AutoEq (https://github.com/jaakkopasanen/AutoEq, MIT).
// AutoEq's "FixedBandEQ" result for a headphone is 10 peaking bands at 31 Hz .. 16 kHz, Q 1.41:
// exactly GILB's Custom EQ (firmware/coreb/eq_design.c). The player takes whole dB from -12 to +12
// (GILB.TXT eq_gains=, services/config.c) and works out its own preamp, so the file's is not used.
// Results are fetched from AutoEq's repository when picked, never bundled.

export const AUTOEQ_BASE = 'https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results/';
export const AUTOEQ_SITE = 'https://github.com/jaakkopasanen/AutoEq';
export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const BAND_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
export const GAIN_MAX = 12;

/** The recommended list (results/README.md): one line per headphone, "- [Name](./source/rig/Name)". */
export function parseIndex(text) {
  const out = [];
  const seen = new Set();
  for (const line of text.split('\n')) {
    const m = /^- \[(.+)\]\(\.\/(.+)\)\s*$/.exec(line.trim());
    if (!m) continue;
    let path;
    try { path = decodeURIComponent(m[2]); } catch { continue; }
    const parts = path.split('/');
    if (parts.length < 3 || seen.has(path)) continue;
    seen.add(path);
    out.push({ name: m[1], path, source: parts[0], rig: parts.slice(1, -1).join(' / '), dir: parts.at(-1) });
  }
  return out;
}

const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Every word must appear in the name; names that start with the query come first. */
export function searchIndex(list, query, limit = 40) {
  const q = norm(query);
  if (!q) return [];
  const words = q.split(' ');
  const hits = [];
  for (const e of list) {
    const n = norm(e.name);
    if (!words.every((w) => n.includes(w))) continue;
    hits.push({ e, rank: (n.startsWith(q) ? 0 : n.includes(q) ? 1 : 2) * 1000 + n.length });
  }
  return hits.sort((a, b) => a.rank - b.rank || a.e.name.localeCompare(b.e.name)).slice(0, limit).map((h) => h.e);
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

export function fixedBandUrl(entry) {
  return `${AUTOEQ_BASE}${enc(entry.path)}/${encodeURIComponent(`${entry.dir} FixedBandEQ.txt`)}`;
}

export function parametricUrl(entry) {
  return `${AUTOEQ_BASE}${enc(entry.path)}/${encodeURIComponent(`${entry.dir} ParametricEQ.txt`)}`;
}

export function pageUrl(entry) {
  return `${AUTOEQ_SITE}/tree/master/results/${enc(entry.path)}`;
}

/** Equalizer APO text with 10 PK filters at GILB's bands. Returns { preamp, gains } or throws. */
export function parseFixedBand(text) {
  const preamp = /Preamp:\s*(-?[\d.]+)\s*dB/i.exec(text);
  const gains = new Array(BANDS.length).fill(null);
  const re = /Filter\s+\d+:\s*ON\s+(?:PK|PEQ)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+(-?[\d.]+)\s*dB/gi;
  let m;
  while ((m = re.exec(text))) {
    const fc = Number(m[1]);
    const i = BANDS.findIndex((b) => Math.abs(fc - b) / b < 0.05);
    if (i < 0) throw new Error(`A filter at ${fc} Hz isn't one of the player's bands.`);
    gains[i] = Number(m[2]);
  }
  if (gains.some((g) => g == null || !Number.isFinite(g))) throw new Error('The file doesn’t have all 10 bands.');
  return { preamp: preamp ? Number(preamp[1]) : null, gains };
}

/** Whole dB, -12..12, as the player takes them. */
export function toPlayerGains(gains) {
  return gains.map((g) => Math.max(-GAIN_MAX, Math.min(GAIN_MAX, Math.round(g))) || 0);
}

/** GILB.TXT with eq=Custom and the gains set; every other line kept as it was. */
export function setCfgEq(cfg, gains) {
  return setCfgKeys(cfg, { eq: 'Custom', eq_gains: gains.join(',') });
}

/** GILB.TXT with eq=Headphone and eq_file=<name> (GILB/EQ/<name>.txt). */
export function setCfgHeadphone(cfg, name) {
  return setCfgKeys(cfg, { eq: 'Headphone', eq_file: name });
}

/** GILB.TXT with the EQ off and no file: for when the file in use is deleted. */
export function setCfgEqOff(cfg) {
  return setCfgKeys(cfg, { eq: 'Off', eq_file: '' });
}

/** The Headphone file GILB.TXT uses (eq=Headphone and eq_file=), or ''. */
export function cfgEqFile(cfg) {
  if (!/^\s*eq\s*=\s*Headphone\s*$/mi.test(cfg || '')) return '';
  const m = /^\s*eq_file\s*=\s*(.*?)\s*$/m.exec(cfg || '');
  return m ? m[1] : '';
}

function setCfgKeys(cfg, want) {
  const lines = (cfg || '').replace(/\r\n/g, '\n').split('\n');
  const done = new Set();
  const out = lines.map((l) => {
    const m = /^\s*([a-z_0-9]+)\s*=/.exec(l);
    if (m && m[1] in want) {
      if (done.has(m[1])) return null;
      done.add(m[1]);
      return `${m[1]}=${want[m[1]]}`;
    }
    return l;
  }).filter((l) => l !== null);
  const add = Object.keys(want).filter((k) => !done.has(k)).map((k) => `${k}=${want[k]}`);
  if (add.length) {
    while (out.length && out.at(-1) === '') out.pop();
    out.push(...add, '');
  }
  return out.join('\n');
}

/** The gains GILB.TXT holds now, or null. */
export function cfgGains(cfg) {
  const m = /^\s*eq_gains\s*=\s*(.*)$/m.exec(cfg || '');
  if (!m) return null;
  const g = m[1].split(',').map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n));
  return g.length ? g : null;
}

// ---------- Stage 1: the parametric result as a file for GILB/EQ ----------
// GILB runs up to 10 peaking sections (firmware/coreb/eq.c), and no shelves yet. AutoEq's usual
// result is 8 peaking filters plus a low shelf at 105 Hz and a high shelf at 10 kHz, so each shelf
// is replaced by one peaking filter fitted to the whole curve. Level doesn't count: GILB works
// out its own preamp, so the fit ignores a flat offset.

export const EQ_DIR = 'GILB/EQ';
export const EQ_NAME_MAX = 23;
export const EQ_FILE_MAX = 1023;
export const EQ_FILTERS_MAX = 10;
export const EQ_LIST_MAX = 9;      // GILB's picker lists at most 9 files from GILB/EQ
const FS = 44100;                  // AutoEq designs at 44.1 kHz
const FC_MIN = 20, FC_MAX = 18000; // GILB skips bands at or above 0.45 x rate (19.8 kHz at 44.1)
const Q_MIN = 0.13, Q_MAX = 10;    // as GILB clamps: its kq = 1/(2Q) in Q30 holds Q down to 0.125 (eq_design.c)

/** Equalizer APO text: { preamp, filters: [{ type: 'PK'|'LSC'|'HSC', fc, gain, q }] }. */
export function parseParametric(text) {
  const preamp = /Preamp:\s*(-?[\d.]+)\s*dB/i.exec(text);
  const filters = [];
  const re = /Filter\s+\d+:\s*ON\s+(PK|PEQ|LSC|HSC|LS|HS)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+(-?[\d.]+)\s*dB(?:\s+Q\s+([\d.]+))?/gi;
  let m;
  while ((m = re.exec(text))) {
    const t = m[1].toUpperCase();
    filters.push({ type: t === 'PEQ' ? 'PK' : t === 'LS' ? 'LSC' : t === 'HS' ? 'HSC' : t, fc: Number(m[2]), gain: Number(m[3]), q: m[4] ? Number(m[4]) : 0.71 });
  }
  if (!filters.length) throw new Error('No filters in the file.');
  return { preamp: preamp ? Number(preamp[1]) : null, filters };
}

/** RBJ cookbook biquad (a0 normalised). Shelves use Q as Equalizer APO does. */
function biquad({ type, fc, gain, q }, fs = FS) {
  const A = 10 ** (gain / 40), w = (2 * Math.PI * fc) / fs, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'PK') {
    b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A;
  } else {
    const s = 2 * Math.sqrt(A) * al;
    if (type === 'LSC') {
      b0 = A * ((A + 1) - (A - 1) * c + s); b1 = 2 * A * ((A - 1) - (A + 1) * c); b2 = A * ((A + 1) - (A - 1) * c - s);
      a0 = (A + 1) + (A - 1) * c + s; a1 = -2 * ((A - 1) + (A + 1) * c); a2 = (A + 1) + (A - 1) * c - s;
    } else {
      b0 = A * ((A + 1) + (A - 1) * c + s); b1 = -2 * A * ((A - 1) + (A + 1) * c); b2 = A * ((A + 1) + (A - 1) * c - s);
      a0 = (A + 1) - (A - 1) * c + s; a1 = 2 * ((A - 1) - (A + 1) * c); a2 = (A + 1) - (A - 1) * c - s;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** Log-spaced frequencies from 20 Hz to 20 kHz. */
export function freqGrid(n = 160) {
  return Array.from({ length: n }, (_, i) => 20 * 1000 ** (i / (n - 1)));
}

/** The curve in dB at each frequency. */
export function response(filters, freqs = freqGrid(), fs = FS) {
  const out = new Float64Array(freqs.length);
  for (const f of filters) {
    const [b0, b1, b2, a1, a2] = biquad(f, fs);
    freqs.forEach((hz, i) => {
      const w = (2 * Math.PI * hz) / fs, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
      const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2);
      const dr = 1 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
      out[i] += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
    });
  }
  return out;
}

/** Difference between two curves with the flat offset taken out: { rms, max } in dB. */
export function curveError(a, b) {
  let mean = 0;
  for (let i = 0; i < a.length; i++) mean += a[i] - b[i];
  mean /= a.length;
  let sq = 0, max = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i] - mean);
    sq += d * d;
    if (d > max) max = d;
  }
  return { rms: Math.sqrt(sq / a.length), max };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const tidy = (f) => ({
  type: 'PK',
  fc: Math.round(clamp(f.fc, FC_MIN, FC_MAX)),
  gain: Math.round(clamp(f.gain, -12, 12) * 10) / 10,
  q: Math.round(clamp(f.q, Q_MIN, Q_MAX) * 100) / 100,
});

/** Nelder-Mead on a small vector. */
function minimize(fn, x0, step, iters = 600) {
  const n = x0.length;
  let pts = [x0, ...x0.map((_, i) => x0.map((v, j) => (i === j ? v + step[j] : v)))].map((p) => ({ p, v: fn(p) }));
  for (let k = 0; k < iters; k++) {
    pts.sort((a, b) => a.v - b.v);
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] += pts[i].p[j] / n;
    const worst = pts[n];
    const at = (t) => c.map((v, j) => v + t * (worst.p[j] - v));
    const r = at(-1), vr = fn(r);
    if (vr < pts[0].v) {
      const e = at(-2), ve = fn(e);
      pts[n] = ve < vr ? { p: e, v: ve } : { p: r, v: vr };
    } else if (vr < pts[n - 1].v) {
      pts[n] = { p: r, v: vr };
    } else {
      const ct = at(0.5), vc = fn(ct);
      if (vc < worst.v) pts[n] = { p: ct, v: vc };
      else pts = pts.map((q, i) => (i === 0 ? q : { p: q.p.map((v, j) => pts[0].p[j] + 0.5 * (v - pts[0].p[j])), v: fn(q.p.map((v, j) => pts[0].p[j] + 0.5 * (v - pts[0].p[j]))) }));
    }
  }
  pts.sort((a, b) => a.v - b.v);
  return pts[0].p;
}

/**
 * Peaking filters only, at most 10, as close to the original curve as one peaking filter per
 * shelf allows. Returns { filters, rms, max, converted } (errors in dB, after rounding).
 */
export function toPeakingOnly(filters) {
  const freqs = freqGrid();
  const target = response(filters, freqs);
  const keep = filters.filter((f) => f.type === 'PK').map(tidy);
  const shelves = filters.filter((f) => f.type !== 'PK');
  const slots = Math.max(0, EQ_FILTERS_MAX - keep.length);
  const conv = shelves.slice(0, slots);
  const dropped = shelves.length - conv.length;
  if (!conv.length) {
    const { rms, max } = curveError(target, response(keep, freqs));
    return { filters: keep.slice(0, EQ_FILTERS_MAX), rms, max, converted: 0, dropped };
  }
  const base = response(keep, freqs);
  // Parameters per new filter: log2(fc), gain, log2(Q).
  const unpack = (x) => conv.map((_, k) => ({ type: 'PK', fc: 2 ** x[3 * k], gain: x[3 * k + 1], q: 2 ** x[3 * k + 2] }));
  const cost = (x) => {
    const fs = unpack(x);
    let pen = 0;
    for (const f of fs) {
      if (f.fc < FC_MIN) pen += (FC_MIN - f.fc) ** 2;
      if (f.fc > FC_MAX) pen += ((f.fc - FC_MAX) / 100) ** 2;
      if (Math.abs(f.gain) > 12) pen += (Math.abs(f.gain) - 12) ** 2 * 10;
      if (f.q < Q_MIN || f.q > Q_MAX) pen += 10;
    }
    const r = response(fs, freqs);
    let mean = 0;
    for (let i = 0; i < r.length; i++) mean += target[i] - base[i] - r[i];
    mean /= r.length;
    let sq = 0;
    for (let i = 0; i < r.length; i++) { const d = target[i] - base[i] - r[i] - mean; sq += d * d; }
    return sq / r.length + pen;
  };
  // A few starting points: a low shelf is like a wide peak at the bottom of the band (or a wide
  // cut of the opposite sign above it, the offset doing the rest); a high shelf the same at the top.
  const starts = [];
  const opts = conv.map((s) => (s.type === 'LSC'
    ? [[s.fc / 4, s.gain, 0.5], [s.fc / 2, s.gain, 0.7], [Math.min(s.fc * 8, 4000), -s.gain, 0.2]]
    : [[Math.min(s.fc * 1.6, FC_MAX), s.gain, 0.5], [Math.min(s.fc * 1.2, FC_MAX), s.gain, 0.8], [Math.max(s.fc / 8, 200), -s.gain, 0.2]]));
  const combos = (i) => (i === opts.length ? [[]] : opts[i].flatMap((o) => combos(i + 1).map((rest) => [o, ...rest])));
  for (const c of combos(0)) starts.push(c.flatMap(([fc, g, q]) => [Math.log2(fc), g, Math.log2(q)]));
  let best = null;
  for (const x0 of starts) {
    const x = minimize(cost, x0, x0.map((_, j) => (j % 3 === 1 ? 2 : 0.7)));
    const v = cost(x);
    if (!best || v < best.v) best = { x, v };
  }
  const out = [...keep, ...unpack(best.x).map(tidy)].slice(0, EQ_FILTERS_MAX);
  const { rms, max } = curveError(target, response(out, freqs));
  return { filters: out, rms, max, converted: conv.length, dropped };
}

/** Mean squared error to a target curve (flat offset removed), plus penalties outside GILB's limits. */
function fitCost(target, freqs) {
  return (x) => {
    const fs = unpackPeaks(x);
    let pen = 0;
    for (const f of fs) {
      if (f.fc < FC_MIN) pen += ((FC_MIN - f.fc) / 5) ** 2;
      if (f.fc > FC_MAX) pen += ((f.fc - FC_MAX) / 100) ** 2;
      if (Math.abs(f.gain) > 12) pen += (Math.abs(f.gain) - 12) ** 2 * 10;
      if (f.q < Q_MIN) pen += ((Q_MIN - f.q) * 100) ** 2;
      if (f.q > Q_MAX) pen += (f.q - Q_MAX) ** 2;
    }
    const r = response(fs, freqs);
    let mean = 0;
    for (let i = 0; i < r.length; i++) mean += target[i] - r[i];
    mean /= r.length;
    let sq = 0;
    for (let i = 0; i < r.length; i++) { const d = target[i] - r[i] - mean; sq += d * d; }
    return sq / r.length + pen;
  };
}
const packPeaks = (fs) => fs.flatMap((f) => [Math.log2(f.fc), f.gain, Math.log2(f.q)]);
const unpackPeaks = (x) => Array.from({ length: x.length / 3 }, (_, k) => ({ type: 'PK', fc: 2 ** x[3 * k], gain: x[3 * k + 1], q: 2 ** x[3 * k + 2] }));

/** All the filters refitted together, from where they are, then a filter at a time. */
function refit(fs, target, freqs, rounds = 2) {
  const cost = fitCost(target, freqs);
  let x = packPeaks(fs);
  for (let round = 0; round < rounds; round++) {
    x = minimize(cost, x, x.map((_, j) => (j % 3 === 1 ? 1 : 0.3)), 300 * fs.length);
    // One filter at a time, the others held: Nelder-Mead does well on 3 numbers.
    // The others' curve is worked out once, so each step computes one filter.
    for (let k = 0; k < fs.length; k++) {
      const rest = response(unpackPeaks([...x.slice(0, 3 * k), ...x.slice(3 * k + 3)]), freqs);
      const part = fitCost(target.map((t, i) => t - rest[i]), freqs);
      const y = minimize(part, x.slice(3 * k, 3 * k + 3), [0.3, 1, 0.3], 300);
      x = [...x.slice(0, 3 * k), ...y, ...x.slice(3 * k + 3)];
    }
  }
  return unpackPeaks(x);
}

/** How many filters a Headphone file gets: GILB can run 7 on a 24-bit/192 kHz track, 10 only below that. */
export const EQ_FILTERS_DEFAULT = 7;

/**
 * Peaking filters down to at most n, as close to the curve of `orig` (AutoEq's own filters) as n
 * allow: the one that matters least goes, the rest are refitted, until n are left.
 * Returns { filters, rms, max, removed } (errors in dB against orig's curve, after rounding).
 */
export function fewerFilters(peaks, orig, n = EQ_FILTERS_DEFAULT) {
  const freqs = freqGrid(), fit = freqGrid(64);   // fitted on a coarser grid: the curves are smooth
  const target = response(orig, freqs), fitTarget = response(orig, fit);
  let fs = peaks.map((f) => ({ ...f }));
  const err = (list) => fitCost(fitTarget, fit)(packPeaks(list));
  while (fs.length > n) {
    let bestK = 0, bestV = Infinity;
    for (let k = 0; k < fs.length; k++) {
      const v = err(fs.filter((_, i) => i !== k));
      if (v < bestV) { bestV = v; bestK = k; }
    }
    fs = refit(fs.filter((_, i) => i !== bestK), fitTarget, fit, 1);
  }
  const removed = peaks.length - fs.length;
  const out = (removed ? refit(fs, fitTarget, fit) : fs).map(tidy);
  const { rms, max } = curveError(target, response(out, freqs));
  return { filters: out, rms, max, removed };
}

/** A name the player's file system and GILB's picker take: GILB/EQ/<name>.txt. */
export function eqFileName(name) {
  let s = (name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 \-_()+.]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length > EQ_NAME_MAX) {
    const cut = s.slice(0, EQ_NAME_MAX + 1);
    const sp = cut.lastIndexOf(' ');
    s = (sp > 8 ? cut.slice(0, sp) : cut.slice(0, EQ_NAME_MAX)).trim();
  }
  s = s.replace(/[ .]+$/, '');
  if ((s.match(/\(/g) || []).length > (s.match(/\)/g) || []).length) s = s.replace(/\s*\([^)]*$/, '').trim();
  return s || 'Headphones';
}

/** The file's text, in AutoEq's own syntax (Equalizer APO reads it too). */
export function eqFileText(entry, filters, preamp) {
  const lines = [
    `# ${entry.name} (${entry.source}), AutoEq: github.com/jaakkopasanen/AutoEq`,
    `Preamp: ${(preamp ?? 0).toFixed(1)} dB`,
    ...filters.map((f, i) => `Filter ${i + 1}: ON PK Fc ${Math.round(f.fc)} Hz Gain ${f.gain.toFixed(1)} dB Q ${f.q.toFixed(2)}`),
  ];
  let text = `${lines.join('\n')}\n`;
  if (text.length > EQ_FILE_MAX) text = `${lines.slice(1).join('\n')}\n`;   // drop the comment first
  return text;
}

/** The preamp that keeps the curve's highest point at 0 dB (what the file's line says). */
export function preampFor(filters) {
  const r = response(filters, freqGrid(240));
  return -Math.max(0, ...r);
}
