import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listDir, collectUnder, jumpByName, Queue, clampVolume, fmtTime } from '../src/device.js';

const T = (path) => ({ path, name: path.split('/').pop() });
const tracks = [
  T('B/Album/10 - Ten.flac'), T('B/Album/2 - Two.flac'), T('A/x.mp3'),
  T('loose.wav'), T('a2.flac'), T('skip.m4a'), T('B/Other/1.flac'),
];

test('listDir shows folders then playable files, in logical order', () => {
  assert.deepEqual(listDir(tracks, '').map((e) => e.name), ['A', 'B', 'a2.flac', 'loose.wav']);
  assert.deepEqual(listDir(tracks, 'B/Album').map((e) => e.name), ['2 - Two.flac', '10 - Ten.flac']);
});

test('collectUnder walks subfolders in browsing order', () => {
  assert.deepEqual(collectUnder(tracks, 'B').map((t) => t.path), ['B/Album/2 - Two.flac', 'B/Album/10 - Ten.flac', 'B/Other/1.flac']);
});

test('jumpByName moves to the next/previous letter group', () => {
  const e = ['Abba', 'Air', 'Beck', 'Blur', 'Cake'].map((name) => ({ name }));
  assert.equal(jumpByName(e, 0, 1), 2);
  assert.equal(jumpByName(e, 2, 1), 4);
  assert.equal(jumpByName(e, 4, -1), 2);
  assert.equal(jumpByName(e, 3, -1), 0);
});

test('Queue: in order stops at end, repeat all wraps, repeat track repeats on auto-advance', () => {
  const q = new Queue(['a', 'b', 'c'], 1);
  assert.equal(q.next(true), 2);
  assert.equal(q.next(true), null);
  q.setMode('repeat all');
  assert.equal(q.next(true), 0);
  q.setMode('repeat track');
  assert.equal(q.next(true), 0);
  assert.equal(q.next(false), 1);
  assert.equal(q.prev(), 0);
});

test('Queue: shuffle plays every item once starting from the chosen one', () => {
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const q = new Queue([0, 1, 2, 3, 4], 3, 'shuffle', rand);
  const seen = [q.current];
  let i;
  while ((i = q.next(true)) != null) seen.push(i);
  assert.equal(seen[0], 3);
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4]);
});

test('Queue: infinite shuffle never stops and never repeats back-to-back', () => {
  const q = new Queue([0, 1, 2], 0, 'infinite shuffle');
  let last = q.current;
  for (let k = 0; k < 50; k++) {
    const i = q.next(true);
    assert.notEqual(i, null);
    assert.notEqual(i, last);
    last = i;
  }
});

test('volume is capped at -10 dB and time formats', () => {
  assert.equal(clampVolume(-3), -10);
  assert.equal(clampVolume(-24.4), -24);
  assert.equal(fmtTime(398), '6:38');
});
