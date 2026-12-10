import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toRecord, fromRecord, CACHE_VERSION } from '../src/tagcache.js';
import { readAll } from '../src/scan.js';

const file = (text, mtime, name = 'a.txt') => new File([text], name, { lastModified: mtime });

test('a record is used only for the same size and modified time', () => {
  const t = { tags: { title: 'A' }, format: { codec: 'MP3' }, hasLyrics: false, rg: { track: true, album: false }, error: null, size: 3 };
  const r = toRecord(t, file('abc', 1000));
  assert.equal(r.v, CACHE_VERSION);
  assert.deepEqual(fromRecord(r, file('xyz', 1000)), { tags: { title: 'A' }, format: { codec: 'MP3' }, hasLyrics: false, rg: { track: true, album: false }, error: null });
  assert.equal(fromRecord(r, file('abcd', 1000)), null, 'size changed');
  assert.equal(fromRecord(r, file('abc', 2000)), null, 'modified since');
  assert.equal(fromRecord({ ...r, v: CACHE_VERSION - 1 }, file('abc', 1000)), null, 'older cache');
  assert.equal(fromRecord(undefined, file('abc', 1000)), null);
});

test('readAll reads changed files, reuses unchanged ones and drops removed ones', async () => {
  // Not audio, so parsing fails: a playable name gets an error, which shows whether it was read.
  let contents = { 'A/1.mp3': 'one', 'A/2.mp3': 'two', 'A/3.mp3': 'six' };
  const entry = (path, mtime) => ({ path, name: path.split('/').pop(), dir: 'A', parent: null,
    handle: { getFile: async () => file(contents[path], mtime, path.split('/').pop()) } });
  const cache = new Map();
  const first = await readAll(Object.keys(contents).map((p) => entry(p, 1000)), null, 2, cache);
  assert.equal(cache.size, 3);
  assert.ok(first.every((t) => t.error));
  // Same size and time: kept (a marker shows the record was used, not the file).
  cache.get('A/1.mp3').error = 'from cache';
  cache.get('A/2.mp3').error = 'from cache';
  contents = { 'A/1.mp3': 'one', 'A/2.mp3': 'two' };
  const second = await readAll([entry('A/1.mp3', 1000), entry('A/2.mp3', 5000)], null, 2, cache);
  assert.equal(second[0].error, 'from cache');
  assert.notEqual(second[1].error, 'from cache', 'modified, so read again');
  assert.deepEqual([...cache.keys()].sort(), ['A/1.mp3', 'A/2.mp3'], 'the removed file dropped out');
  assert.equal(cache.get('A/2.mp3').mtime, 5000);
});
