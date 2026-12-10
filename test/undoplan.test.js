import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, undoMoves } from '../src/undoplan.js';

const tr = (path) => ({ path, name: path.split('/').pop(), dir: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '' });
const csv = (rows) => [['from', 'to'], ...rows].map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');

test('parseCsv reads quoted fields, quotes, commas and CRLF', () => {
  assert.deepEqual(parseCsv('"from","to"\r\n"a, b","say ""hi"""\r\n\r\n'), [['from', 'to'], ['a, b', 'say "hi"']]);
  assert.deepEqual(parseCsv('﻿from,to\nx,y'), [['from', 'to'], ['x', 'y']]);
});

test('undoMoves sends each file back where the list says it was', () => {
  const tracks = [tr('Parannoul/To See/01 - Beautiful World.flac'), tr('Parannoul/To See/02 - Analog Sentimentalism.flac'), tr('Other/x.mp3')];
  const r = undoMoves(csv([
    ['Parannoul - To See the Next Part of the Dream/01.flac', 'Parannoul/To See/01 - Beautiful World.flac'],
    ['Parannoul - To See the Next Part of the Dream/02.flac', 'Parannoul/To See/02 - Analog Sentimentalism.flac'],
  ]), tracks);
  assert.equal(r.bad, false);
  assert.deepEqual(r.plan.map((m) => [m.from, m.to]), [
    ['Parannoul/To See/01 - Beautiful World.flac', 'Parannoul - To See the Next Part of the Dream/01.flac'],
    ['Parannoul/To See/02 - Analog Sentimentalism.flac', 'Parannoul - To See the Next Part of the Dream/02.flac'],
  ]);
  assert.equal(r.plan[0].track, tracks[0]);
  assert.equal(r.gone + r.blocked, 0);
});

test('undoMoves skips files moved since, and old places taken by files that stay', () => {
  const tracks = [tr('New/a.flac'), tr('New/b.flac'), tr('Old/b.flac')];
  const r = undoMoves(csv([['Old/a.flac', 'New/a.flac'], ['Old/b.flac', 'New/b.flac'], ['Old/c.flac', 'New/c.flac']]), tracks);
  assert.deepEqual(r.plan.map((m) => m.to), ['Old/a.flac']);
  assert.equal(r.gone, 1);
  assert.equal(r.blocked, 1);
});

test('undoMoves lets a file go back to a place another file is leaving (a swap), matching case loosely', () => {
  const tracks = [tr('A/1.flac'), tr('A/2.flac')];
  const r = undoMoves(csv([['A/2.flac', 'a/1.FLAC'], ['A/1.flac', 'A/2.flac']]), tracks);
  assert.equal(r.plan.length, 2);
  assert.equal(r.blocked, 0);
});

test('undoMoves refuses a file that is not a change list', () => {
  assert.equal(undoMoves('title,artist\nx,y', []).bad, true);
  assert.equal(undoMoves('', []).bad, true);
});
