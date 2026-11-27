import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, readPlaylistRows, normTitle, matchPlaylist, buildM3u, missingCsv } from '../src/playlists.js';

test('parseCsv handles quotes, commas and newlines in fields', () => {
  const rows = parseCsv('a,b\r\n"x, y","say ""hi"""\n"multi\nline",z\n');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'say "hi"'], ['multi\nline', 'z']]);
});

test('readPlaylistRows reads an Exportify CSV', () => {
  const csv = '﻿"Track URI","Track Name","Album Name","Artist Name(s)","Release Date","Duration (ms)"\n'
    + '"spotify:track:1","Low Tide","Low Tide","Sample Artist C","2020-01-01","180000"\n'
    + '"spotify:track:2","Harbor (feat. Someone)","Blue Hour","Sample Artist I;Someone","2021","201000"\n';
  const rows = readPlaylistRows(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], { title: 'Harbor (feat. Someone)', artists: ['Sample Artist I', 'Someone'], album: 'Blue Hour', durationMs: 201000 });
});

test('readPlaylistRows reads a CSV with a Song column and mm:ss lengths', () => {
  const csv = '#,Song,Artist,BPM,Duration,Album\n'
    + '1,"Low Tide","Sample Artist C",96,05:26,"Low Tide"\n'
    + '2, "Harbor, Pts. 1-5 - 2011 Remaster","Sample Artist I",136,13:30,"Blue Hour"\n';
  assert.deepEqual(readPlaylistRows(csv), [
    { title: 'Low Tide', artists: ['Sample Artist C'], album: 'Low Tide', durationMs: 326000 },
    { title: 'Harbor, Pts. 1-5 - 2011 Remaster', artists: ['Sample Artist I'], album: 'Blue Hour', durationMs: 810000 },
  ]);
});

test('readPlaylistRows reads a pasted "Artist - Title" list', () => {
  const rows = readPlaylistRows('Sample Artist B - Opening\nJust A Title\n');
  assert.deepEqual(rows.map((r) => [r.artists[0], r.title]), [['Sample Artist B', 'Opening'], [undefined, 'Just A Title']]);
});

test('normTitle ignores feat. credits, remaster notes, accents and punctuation', () => {
  assert.equal(normTitle('Harbor (feat. Someone)'), 'harbor');
  assert.equal(normTitle('Harbor - 2011 Remaster'), 'harbor');
  assert.equal(normTitle('Café Song [Deluxe Version]'), 'cafe song');
  assert.equal(normTitle("Don't Stop!"), 'don t stop');
});

const T = (path, tags, duration) => ({ path, name: path.split('/').pop(), tags, format: { duration } });

test('matchPlaylist finds, guesses and misses', () => {
  const tracks = [
    T('A/Low Tide/01 - Low Tide.mp3', { title: 'Low Tide', artist: 'Sample Artist C' }, 180),
    T('B/Blue Hour/01 - Harbor.flac', { title: 'Harbor', artist: 'The Sample Artist I' }, 200),
    T('C/x/03 - Opening.flac', { title: 'Opening', artist: 'Different Name' }, 240),
  ];
  const rows = readPlaylistRows('"Track Name","Artist Name(s)","Duration (ms)"\n'
    + '"Low Tide","Sample Artist C","180500"\n'
    + '"Harbor (feat. Someone)","Sample Artist I;Someone","201000"\n'
    + '"Opening","Sample Artist B","241000"\n'
    + '"Not Here","Nobody","100000"\n');
  const m = matchPlaylist(rows, tracks);
  assert.deepEqual(m.map((x) => x.status), ['found', 'found', 'likely', 'missing']);
  assert.equal(m[1].track.path, 'B/Blue Hour/01 - Harbor.flac');
  const m3u = buildM3u('Test', m);
  assert.ok(m3u.startsWith('#EXTM3U\r\n'));
  assert.ok(m3u.includes('A/Low Tide/01 - Low Tide.mp3\r\n'));
  const csv = missingCsv(m);
  assert.equal(csv, '"Track Name","Artist Name(s)","Album Name","Duration (ms)"\r\n"Not Here","Nobody","","100000"\r\n');
  // round-trips through our own reader
  assert.deepEqual(readPlaylistRows(csv).map((r) => [r.title, r.artists]), [['Not Here', ['Nobody']]]);
});

test('matchPlaylist prefers the copy from the right album, then the better-quality file', () => {
  const lo = { ...T('dl/low tide (1).mp3', { title: 'Low Tide', artist: 'Sample Artist C' }, 180), format: { duration: 180, bitrate: 128000 } };
  const hi = { ...T('A/Low Tide/01 - Low Tide.mp3', { title: 'Low Tide', artist: 'Sample Artist C', album: 'Low Tide' }, 180), format: { duration: 180, bitrate: 320000 } };
  const rows = [{ title: 'Low Tide', artists: ['Sample Artist C'], album: 'Low Tide', durationMs: 180000 }];
  assert.equal(matchPlaylist(rows, [lo, hi])[0].track, hi);
  const noAlbum = [{ ...rows[0], album: '' }];
  const hi2 = { ...hi, tags: { ...hi.tags, album: '' } };
  assert.equal(matchPlaylist(noAlbum, [lo, hi2])[0].track, hi2);
});

test('titles in other scripts match (Japanese, Korean, Cyrillic, full-width, accents)', () => {
  assert.equal(normTitle('ゆめうつつ'), 'ゆめうつつ');
  assert.equal(normTitle('ランプ幻想'), 'ランプ幻想');
  assert.equal(normTitle('ＡＢＣ　Ｓｏｎｇ'), 'abc song');      // full-width letters and space
  assert.equal(normTitle('Beyoncé'), 'beyonce');
  // kana with ゛ written as one character vs base + combining mark still match
  assert.equal(normTitle('ガ'), normTitle('ガ'));
  const tracks = [
    T('Lamp/ランプ幻想/05 - ゆめうつつ.flac', { title: 'ゆめうつつ', artist: 'Lamp', album: 'ランプ幻想' }, 316),
    T('IU/x/01 - 밤편지.flac', { title: '밤편지', artist: '아이유' }, 253),
    T('K/x/01 - Звезда.mp3', { title: 'Звезда', artist: 'Кино' }, 200),
  ];
  const rows = readPlaylistRows('"Track Name","Artist Name(s)","Album Name","Duration (ms)"\n'
    + '"ゆめうつつ","Lamp","ランプ幻想","316000"\n"밤편지","IU;아이유","","253000"\n"звезда","Кино","","200000"\n"ゆめ","Lamp","","1000"\n');
  assert.deepEqual(matchPlaylist(rows, tracks).map((m) => m.status), ['found', 'found', 'found', 'missing']);
});
