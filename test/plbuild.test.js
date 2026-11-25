import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseM3u, listTitle, resolveEntries, entryLine, buildListText, checkList, limitsFor,
  insertAt, moveIds, nudgeIds, removeIds, followMoves, History, searchWords, trackMatches,
} from '../src/plbuild.js';
import { FIRMWARES } from '../src/rules.js';

const T = (path, tags, duration) => ({ path, name: path.split('/').pop(), tags, format: { duration } });
const tracks = [
  T('Lamp/Ranpu/01 - Yume.flac', { title: 'Yume', artist: 'Lamp', album: 'Ranpu' }, 316.4),
  T('Lamp/Ranpu/02 - Hikari.flac', { title: 'Hikari', artist: 'Lamp', album: 'Ranpu' }, 200),
  T('Café/Blue/01 - Harbor.mp3', { title: 'Harbor', artist: 'Café Trio', album: 'Blue' }, 180),
];
const ids = (list) => list.map((e) => e.id);

test('parseM3u reads a list the player made: name, info and every path form', () => {
  const text = '﻿#EXTM3U\r\n#PLAYLIST:Road trip\r\n#EXTINF:316,Lamp - Yume\r\n../Lamp/Ranpu/01 - Yume.flac\r\n'
    + '#EXTINF:200,Lamp - Hikari\r\n/SD/Music/x.flac\r\n\r\nE:\\Café\\Blue\\01 - Harbor.mp3\r\nhttp://radio/x\r\n';
  const { name, entries } = parseM3u(text, 'GILB');
  assert.equal(name, 'Road trip');
  assert.equal(entries.length, 4);
  assert.deepEqual([entries[0].path, entries[0].info, entries[0].secs], ['Lamp/Ranpu/01 - Yume.flac', 'Lamp - Yume', 316]);
  assert.equal(entries[1].path, undefined);           // the SD card: kept as it is
  assert.equal(entries[1].info, 'Lamp - Hikari');
  assert.equal(entries[2].path, 'Café/Blue/01 - Harbor.mp3');
  assert.equal(entries[2].info, undefined);
  assert.equal(new Set(ids(entries)).size, 4);
});

test('listTitle: #PLAYLIST, then the player\'s own names, then the file name', () => {
  assert.equal(listTitle('PL_007.M3U', 'Gym'), 'Gym');
  assert.equal(listTitle('PL_007.M3U'), 'Playlist 7');
  assert.equal(listTitle('FAVORITE.M3U'), 'Favourites');
  assert.equal(listTitle('Chill mix.m3u8'), 'Chill mix');
});

test('a list read from the player and saved again is unchanged, apart from fresh song info', () => {
  const text = '#EXTM3U\r\n#PLAYLIST:Road trip\r\n#EXTINF:316,Lamp - Yume\r\n../Lamp/Ranpu/01 - Yume.flac\r\n'
    + '#EXTINF:200,Lamp - Hikari\r\n/SD/Music/x.flac\r\n#EXTINF:99,Gone - Song\r\n../Old/gone.mp3\r\n';
  const { name, entries } = parseM3u(text, 'GILB');
  const res = resolveEntries(entries, tracks);
  assert.deepEqual(res.map((r) => r.status), ['ok', 'kept', 'absent']);
  assert.equal(buildListText(name, res, limitsFor(FIRMWARES.rechord)).text, text);
});

test('songs added from the library are written from GILB/, imported rows matched live', () => {
  const entries = [
    { id: 'a', path: 'Café/Blue/01 - Harbor.mp3' },
    { id: 'b', row: { title: 'Hikari', artists: ['Lamp'], album: '', durationMs: 200000 } },
    { id: 'c', row: { title: 'Not here', artists: ['Nobody'], album: '', durationMs: null } },
  ];
  const res = resolveEntries(entries, tracks);
  assert.deepEqual(res.map((r) => r.status), ['ok', 'ok', 'missing']);
  assert.equal(entryLine(res[1], 'GILB'), '../Lamp/Ranpu/02 - Hikari.flac');
  assert.equal(entryLine(res[2], 'GILB'), null);
  const out = buildListText('Mix', res, limitsFor(FIRMWARES.rechord));
  assert.equal(out.text, '#EXTM3U\r\n#PLAYLIST:Mix\r\n#EXTINF:180,Café Trio - Harbor\r\n../Café/Blue/01 - Harbor.mp3\r\n'
    + '#EXTINF:200,Lamp - Hikari\r\n../Lamp/Ranpu/02 - Hikari.flac\r\n');
  assert.deepEqual([out.written, out.missing], [2, 1]);
  // RECHO: beside the music, paths from the root
  assert.ok(buildListText('Mix', res, limitsFor(FIRMWARES.recho)).text.includes('\r\nCafé/Blue/01 - Harbor.mp3\r\n'));
});

test('checkList: song count, lines too long for the player, songs past the cap, length', () => {
  const long = `${'x'.repeat(296)}.mp3`;
  const lib = [...tracks, T(long, { title: 'Long' }, 10)];
  const entries = [{ id: 'a', path: tracks[0].path }, { id: 'b', path: long }, { id: 'c', path: tracks[1].path }, { id: 'd', path: tracks[2].path }];
  const res = resolveEntries(entries, lib);
  const c = checkList(res, { ...limitsFor(FIRMWARES.rechord), maxEntries: 2 });
  assert.deepEqual([c.songs, c.over, [...c.tooLong]], [2, 1, ['b']]);
  assert.equal(c.seconds, 316 + 200 + 180);
  const out = buildListText('x', res, { ...limitsFor(FIRMWARES.rechord), maxEntries: 2 });
  assert.deepEqual([out.written, out.tooLong, out.cut], [2, 1, 1]);
  assert.deepEqual([...checkList(res, limitsFor(FIRMWARES.recho)).tooLong], []);
});

test('editing: add at a place, move a selection, nudge, remove', () => {
  const E = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
  assert.deepEqual(ids(insertAt(E, [{ id: 'x' }, { id: 'y' }], 1)), ['a', 'x', 'y', 'b', 'c', 'd', 'e']);
  assert.deepEqual(ids(insertAt(E, [{ id: 'x' }])), ['a', 'b', 'c', 'd', 'e', 'x']);
  // drag b and d to before e (index 4), and to the top
  assert.deepEqual(ids(moveIds(E, ['b', 'd'], 4)), ['a', 'c', 'b', 'd', 'e']);
  assert.deepEqual(ids(moveIds(E, ['d', 'b'], 0)), ['b', 'd', 'a', 'c', 'e']);
  assert.deepEqual(ids(moveIds(E, ['a'], 5)), ['b', 'c', 'd', 'e', 'a']);
  assert.deepEqual(ids(nudgeIds(E, ['b', 'd'], -1)), ['b', 'a', 'd', 'c', 'e']);
  assert.deepEqual(ids(nudgeIds(E, ['a', 'b'], -1)), ['a', 'b', 'c', 'd', 'e']);   // at the top: stays
  assert.deepEqual(ids(nudgeIds(E, ['d', 'e'], 1)), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(ids(nudgeIds(E, ['c'], 1)), ['a', 'b', 'd', 'c', 'e']);
  assert.deepEqual(ids(removeIds(E, ['a', 'e'])), ['b', 'c', 'd']);
});

test('History: undo, redo, and a new edit drops the redo', () => {
  const h = new History({ name: 'A', entries: [] });
  h.push({ name: 'B', entries: [] });
  h.push({ name: 'C', entries: [] });
  assert.ok(h.undo());
  assert.equal(h.now.name, 'B');
  assert.ok(h.redo());
  assert.equal(h.now.name, 'C');
  h.undo(); h.undo();
  assert.equal(h.now.name, 'A');
  assert.equal(h.undo(), false);
  h.push({ name: 'D', entries: [] });
  assert.equal(h.canRedo, false);
  assert.equal(h.now.name, 'D');
});

test('followMoves: library entries follow Organize, written from their new place', () => {
  const E = [{ id: 'a', path: 'lamp/ranpu/01 - yume.flac', line: '../lamp/ranpu/01 - yume.flac' }, { id: 'b', line: '/SD/x.flac' }];
  const moved = followMoves(E, new Map([['Lamp/Ranpu/01 - Yume.flac', 'Lamp/Ranpu (2014)/01 - Yume.flac']]));
  assert.deepEqual(moved[0], { id: 'a', path: 'Lamp/Ranpu (2014)/01 - Yume.flac' });
  assert.equal(moved[1], E[1]);
  assert.equal(followMoves(E, new Map()), E);
});

test('search: every word, any of title, artist and album, accents ignored', () => {
  assert.ok(trackMatches(tracks[2], searchWords('cafe harb')));
  assert.ok(trackMatches(tracks[0], searchWords('LAMP ranpu')));
  assert.equal(trackMatches(tracks[0], searchWords('lamp harbor')), false);
  assert.ok(trackMatches(tracks[0], searchWords('  ')));
});
