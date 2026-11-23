import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measure, integrated, replayGainPatches, gainText, peakText, decodeRate } from '../src/loudness.js';

const sine = (rate, secs, amp, hz = 1000) => {
  const x = new Float32Array(Math.round(rate * secs));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return x;
};
const db = (d) => 10 ** (d / 20);

test('EBU Tech 3341 case 1: 1 kHz stereo at -23 dBFS is -23 LUFS, at 48 and 44.1 kHz', () => {
  for (const rate of [48000, 44100]) {
    const x = sine(rate, 20, db(-23));
    const m = measure([x, x], rate);
    assert.ok(Math.abs(integrated([m.blocks]) + 23) < 0.1, `${rate}: ${integrated([m.blocks])}`);
    assert.ok(Math.abs(m.peak - db(-23)) < 1e-4);
  }
});

test('a mono song counts as both sides', () => {
  const x = sine(48000, 10, db(-20));
  assert.ok(Math.abs(integrated([measure([x], 48000).blocks]) + 20) < 0.1);
});

test('EBU Tech 3341 case 3: the relative gate drops the quiet part', () => {
  // -36 dBFS for 10 s, -23 for 60 s, -36 for 10 s: -23.0 LUFS
  const rate = 48000;
  const x = new Float32Array([...sine(rate, 10, db(-36)), ...sine(rate, 60, db(-23)), ...sine(rate, 10, db(-36))]);
  const l = integrated([measure([x, x], rate).blocks]);
  assert.ok(Math.abs(l + 23) < 0.1, String(l));
});

test('silence and too-short songs have no loudness', () => {
  assert.equal(integrated([measure([new Float32Array(48000 * 3)], 48000).blocks]), -Infinity);
  assert.equal(measure([sine(48000, 0.3, 0.5)], 48000).blocks.length, 0);
});

test('tag values and album patches', () => {
  assert.equal(gainText(-11.6), '-6.40 dB');
  assert.equal(gainText(-20), '2.00 dB');
  assert.equal(peakText(0.9885471), '0.988547');
  const loud = measure([sine(48000, 10, db(-10)), sine(48000, 10, db(-10))], 48000);
  const quiet = measure([sine(48000, 10, db(-30)), sine(48000, 10, db(-30))], 48000);
  const [a, b, c] = replayGainPatches([loud, quiet, measure([new Float32Array(100)], 48000)]);
  const near = (s, want) => assert.ok(/^-?\d+\.\d\d dB$/.test(s) && Math.abs(parseFloat(s) - want) <= 0.02, s);
  near(a.replaygain_track_gain, -8);
  near(b.replaygain_track_gain, 12);
  assert.equal(a.replaygain_album_gain, b.replaygain_album_gain);
  assert.equal(a.replaygain_album_peak, peakText(db(-10)));
  assert.equal(c, null);
});

test('decode rate: the song’s own up to 48 kHz', () => {
  assert.equal(decodeRate(44100), 44100);
  assert.equal(decodeRate(96000), 48000);
  assert.equal(decodeRate(null), 48000);
});
