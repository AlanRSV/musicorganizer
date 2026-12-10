import { test } from 'node:test';
import assert from 'node:assert/strict';
import { picturePlan, isPicture } from '../src/covers.js';

const tr = (path) => ({ path, dir: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '' });

test('isPicture takes image files in any case', () => {
  assert.ok(isPicture('cover.jpg') && isPicture('Folder.JPG') && isPicture('front.png') && isPicture('scan 1.webp'));
  assert.ok(!isPicture('cover56.rgb') && !isPicture('notes.txt') && !isPicture('01.flac'));
});

test('an album moved whole takes its pictures, and the old folder is cleared', () => {
  const tracks = [tr('Downloads/Blue/01.flac'), tr('Downloads/Blue/02.flac')];
  const plan = [{ from: 'Downloads/Blue/01.flac', to: 'Lamp/Blue/01 - A.flac' }, { from: 'Downloads/Blue/02.flac', to: 'Lamp/Blue/02 - B.flac' }];
  const pics = new Map([['Downloads/Blue', ['cover.jpg', 'Back.PNG']]]);
  assert.deepEqual(picturePlan(plan, tracks, pics), {
    copies: [{ from: 'Downloads/Blue', to: 'Lamp/Blue', name: 'cover.jpg' }, { from: 'Downloads/Blue', to: 'Lamp/Blue', name: 'Back.PNG' }],
    clear: ['Downloads/Blue'],
  });
});

test('a split album gets the picture in each part', () => {
  const tracks = [tr('Mix/01.flac'), tr('Mix/02.flac')];
  const plan = [{ from: 'Mix/01.flac', to: 'A/X/01.flac' }, { from: 'Mix/02.flac', to: 'B/Y/02.flac' }];
  const r = picturePlan(plan, tracks, new Map([['Mix', ['folder.jpg']]]));
  assert.deepEqual(r.copies.map((c) => c.to), ['A/X', 'B/Y']);
  assert.deepEqual(r.clear, ['Mix']);
});

test('a folder that keeps some audio keeps its pictures; renames in place move nothing', () => {
  const tracks = [tr('Al/01.flac'), tr('Al/02.flac'), tr('Bo/1.mp3')];
  const plan = [{ from: 'Al/01.flac', to: 'Al/01 - One.flac' }, { from: 'Al/02.flac', to: 'Other/02.flac' }, { from: 'Bo/1.mp3', to: 'Bo/01 - x.mp3' }];
  const r = picturePlan(plan, tracks, new Map([['Al', ['cover.jpg']], ['Bo', ['cover.jpg']]]));
  assert.deepEqual(r.copies, [{ from: 'Al', to: 'Other', name: 'cover.jpg' }]);
  assert.deepEqual(r.clear, []);
});

test('folders without pictures or moves are left out', () => {
  const tracks = [tr('A/1.flac')];
  assert.deepEqual(picturePlan([{ from: 'A/1.flac', to: 'B/1.flac' }], tracks, new Map()), { copies: [], clear: [] });
  assert.deepEqual(picturePlan([], tracks, new Map([['A', ['cover.jpg']]])), { copies: [], clear: [] });
});
