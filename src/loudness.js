// ReplayGain 2.0: a song's loudness by ITU-R BS.1770 / EBU R128 (K-weighted, gated over 400 ms blocks),
// the gain that brings it to the -18 LUFS reference, and its sample peak. Album gain gates every
// block of the album's songs together, as foobar2000 and rsgain do. Pure functions: the browser
// decodes the audio (main.js), these measure it.

export const REFERENCE_LUFS = -18;

/** The two K-weighting biquads (high shelf, then high-pass) for a sample rate, as libebur128 builds them. */
export function kWeighting(rate) {
  let K = Math.tan((Math.PI * 1681.974450955533) / rate);
  const Q1 = 0.7071752369554196;
  const Vh = 10 ** (3.999843853973347 / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q1 + K * K;
  const shelf = {
    b: [(Vh + (Vb * K) / Q1 + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q1 + K * K) / a0],
    a: [(2 * (K * K - 1)) / a0, (1 - K / Q1 + K * K) / a0],
  };
  K = Math.tan((Math.PI * 38.13547087602444) / rate);
  const Q2 = 0.5003270373238773;
  a0 = 1 + K / Q2 + K * K;
  const highpass = { b: [1, -2, 1], a: [(2 * (K * K - 1)) / a0, (1 - K / Q2 + K * K) / a0] };
  return [shelf, highpass];
}

// Channel weights (BS.1770): L, R, C 1; LFE left out; surrounds 1.41. A mono song counts twice,
// as it plays on both sides (rsgain's "dual mono").
const weight = (ch, n) => (n === 1 ? 2 : ch === 3 ? 0 : ch >= 4 ? 1.41 : 1);

/**
 * One song: its channels (Float32Arrays, -1..1) at `rate`. Returns the K-weighted mean square of each
 * 400 ms block (75 % overlap), channel weights summed, and the sample peak.
 */
export function measure(channels, rate) {
  const n = channels[0]?.length || 0;
  const step = Math.round(rate * 0.1);               // 100 ms: a block is four of these
  const bins = Math.floor(n / step);
  const sums = new Float64Array(bins);
  const [s, h] = kWeighting(rate);
  let peak = 0;
  channels.forEach((x, ch) => {
    const w = weight(ch, channels.length);
    let z1 = 0, z2 = 0, y1 = 0, y2 = 0;               // direct form II transposed, each stage
    for (let bin = 0, i = 0; bin < bins; bin++) {
      let acc = 0;
      for (const end = i + step; i < end; i++) {
        const v = x[i];
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
        const u = s.b[0] * v + z1;
        z1 = s.b[1] * v - s.a[0] * u + z2;
        z2 = s.b[2] * v - s.a[1] * u;
        const o = u + y1;                              // high-pass: b = 1, -2, 1
        y1 = -2 * u - h.a[0] * o + y2;
        y2 = u - h.a[1] * o;
        acc += o * o;
      }
      sums[bin] += w * acc;
    }
    for (let i = bins * step; i < n; i++) {           // (the tail's peak still counts)
      const a = x[i] < 0 ? -x[i] : x[i];
      if (a > peak) peak = a;
    }
  });
  const blocks = new Float64Array(Math.max(0, bins - 3));
  for (let b = 0; b < blocks.length; b++) blocks[b] = (sums[b] + sums[b + 1] + sums[b + 2] + sums[b + 3]) / (4 * step);
  return { blocks, peak };
}

const lufs = (ms) => -0.691 + 10 * Math.log10(ms);

/** Gated loudness (LUFS) of a list of block mean squares, or -Infinity when nothing passes the gates. */
export function integrated(blockLists) {
  const abs = 10 ** ((-70 + 0.691) / 10);
  let sum = 0, cnt = 0;
  for (const bl of blockLists) for (const v of bl) if (v > abs) { sum += v; cnt++; }
  if (!cnt) return -Infinity;
  const rel = Math.max(abs, (sum / cnt) * 0.1);        // -10 LU below the absolute-gated mean
  sum = 0; cnt = 0;
  for (const bl of blockLists) for (const v of bl) if (v > rel) { sum += v; cnt++; }
  return cnt ? lufs(sum / cnt) : -Infinity;
}

/** The tag values: "-6.40 dB", "0.988547". */
export const gainText = (loudness) => `${(REFERENCE_LUFS - loudness).toFixed(2)} dB`;
export const peakText = (peak) => peak.toFixed(6);

/**
 * Tags for an album's measured songs (each { blocks, peak }, in order): one patch per song, null for a
 * song too short or too quiet to measure. Not a real album (loose files grouped by folder): each
 * song's album values are its own.
 */
export function replayGainPatches(measured, isAlbum = true) {
  const album = integrated(measured.map((m) => m.blocks));
  const albumPeak = Math.max(0, ...measured.map((m) => m.peak));
  return measured.map((m) => {
    const l = integrated([m.blocks]);
    if (!Number.isFinite(l)) return null;
    return {
      replaygain_track_gain: gainText(l),
      replaygain_track_peak: peakText(m.peak),
      replaygain_album_gain: gainText(isAlbum ? album : l),
      replaygain_album_peak: peakText(isAlbum ? albumPeak : m.peak),
    };
  });
}

/** The rate to decode at: the song's own up to 48 kHz (its exact peak), else 48 kHz (memory: loudness
 * needs nothing above 20 kHz, and a 192 kHz song would take four times the space). */
export const decodeRate = (rate) => (rate && rate >= 8000 && rate <= 48000 ? rate : 48000);
