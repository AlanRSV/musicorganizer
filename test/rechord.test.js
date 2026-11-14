// ReChord support: firmware profiles, ReChord-style playlists, path rewriting, cover56.rgb.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRMWARES, firmwareOf, planMoves, detectIssues, isAudio } from '../src/rules.js';
import { playlistFileName, buildPlaylist, playlistFor, buildM3u, rewriteM3u, RECHORD_LISTS } from '../src/playlists.js';
import { packRgb565, squareCrop, coverPlan, fitWithin, COVER_BYTES, COVER_FILE, IMAGE_NAMES } from '../src/covers.js';
import { luceneEscape, cleanAlbum, searchQuery, parseGroups, coverUrls, normName, rankMatches } from '../src/coversearch.js';

let id = 0;
const T = (path, tags = {}, format = {}) => {
  const slash = path.lastIndexOf('/');
  return { id: ++id, path, name: path.slice(slash + 1), dir: slash >= 0 ? path.slice(0, slash) : '', size: 1, tags, format, error: null };
};
const M = (path, extra = {}) => ({ row: { title: 't', artists: ['a'], album: '', durationMs: 200000 }, track: T(path, { title: 'Song', artist: 'Band', ...extra }, { duration: 200 }), status: 'found' });
const utf8 = (s) => new TextEncoder().encode(s).length;

// ---- firmware profiles ----

test('firmwareOf defaults to ReChord and knows both', () => {
  assert.equal(firmwareOf('recho').name, 'RECHO');
  assert.equal(firmwareOf('rechord').cfg, 'RECHORD.CFG');
  assert.equal(firmwareOf('nonsense'), FIRMWARES.rechord);
});

test('ReChord plays formats RECHO cannot, so Organize keeps them in place of _Unsupported', () => {
  const m = T('x/intro.m4a', { album: 'A', title: 'Intro' });
  assert.deepEqual(planMoves([m], '{album}/{title}').map((p) => p.to), ['_Unsupported/intro.m4a']);
  assert.deepEqual(planMoves([m], '{album}/{title}', { playable: FIRMWARES.rechord.playable }).map((p) => p.to), ['A/Intro.m4a']);
});

test('every ReChord format is found by the scan', () => {
  for (const ext of FIRMWARES.rechord.playable) assert.ok(isAudio(`x.${ext}`), ext);
});

test('Health under ReChord: Opus plays, no RECHO sample-rate limit', () => {
  const tracks = [T('a/x.opus', { title: 'x', artist: 'a', album: 'b', track: 1 }), T('a/hi.flac', { title: 'h', artist: 'a', album: 'b', track: 2 }, { sampleRate: 384000 })];
  assert.equal(detectIssues(tracks).filter((i) => i.kind === 'unplayable').length, 2);       // RECHO (default)
  assert.equal(detectIssues(tracks, FIRMWARES.rechord).filter((i) => i.kind === 'unplayable').length, 0);
});

// ---- playlists ----

test('playlist file names: RECHO unchanged, ReChord under 32 bytes and never its own names', () => {
  const long = 'Songs for a very long drive through the mountains';
  assert.equal(playlistFileName(long, FIRMWARES.recho), `${long}.m3u`);
  const f = playlistFileName(long, FIRMWARES.rechord);
  assert.ok(utf8(f) <= RECHORD_LISTS.maxFileNameBytes, f);
  assert.ok(f.endsWith('.m3u') && f.startsWith('Songs for a very long'));
  assert.equal(playlistFileName('FAVORITE', FIRMWARES.rechord), 'FAVORITE_.m3u');
  assert.equal(playlistFileName('pl_007', FIRMWARES.rechord), 'pl_007_.m3u');
  // multi-byte names are cut on a character, not in the middle of one
  const jp = playlistFileName('夜に駆ける夜に駆ける夜に駆ける夜に駆ける', FIRMWARES.rechord);
  assert.ok(utf8(jp) <= 31 && !jp.includes('\uFFFD'), jp);
});

test('ReChord playlists live in RECHORD/ with paths from there', () => {
  const p = playlistFor('in the car typa', [M('Arctic Monkeys/AM/06 - No. 1 Party Anthem.flac')], FIRMWARES.rechord);
  assert.equal(p.dir, 'RECHORD');
  assert.equal(p.fileName, 'in the car typa.m3u');
  assert.match(p.text, /^#EXTM3U\r\n#PLAYLIST:in the car typa\r\n#EXTINF:200,Band - Song\r\n\.\.\/Arctic Monkeys\/AM\/06 - No\. 1 Party Anthem\.flac\r\n$/);
});

test('RECHO playlists stay as before (root, paths from the root)', () => {
  const ms = [M('A/B/1.flac')];
  assert.equal(playlistFor('x', ms, FIRMWARES.recho).dir, '');
  assert.equal(buildM3u('x', ms), '#EXTM3U\r\n#PLAYLIST:x\r\n#EXTINF:200,Band - Song\r\nA/B/1.flac\r\n');
});

test('ReChord limits: over-long path lines are left out, entries past the cap are cut', () => {
  const longPath = `${'a'.repeat(150)}/${'b'.repeat(150)}.flac`;
  const ms = [M('ok/1.flac'), M(longPath), M('ok/2.flac'), M('ok/3.flac')];
  const r = buildPlaylist('x', ms, { listsDir: 'RECHORD', maxEntries: 2, maxLineBytes: RECHORD_LISTS.maxLineBytes });
  assert.deepEqual([r.written, r.tooLong, r.cut], [2, 1, 1]);
  assert.ok(!r.text.includes('aaaa'));
  assert.ok(r.text.includes('../ok/2.flac') && !r.text.includes('../ok/3.flac'));
});

test('missing songs are not written', () => {
  const r = buildPlaylist('x', [{ row: { title: 't', artists: [], album: '' }, track: null, status: 'missing' }]);
  assert.equal(r.written, 0);
});

// ---- rewriting playlists after Organize ----

const moves = new Map([['Old Artist/Album/01 - a.flac', 'New Artist/Album/01 - A.flac']]);

test('rewriteM3u follows a move in every path form, keeping the form', () => {
  const text = [
    '#EXTM3U',
    '#EXTINF:1,x',
    '../Old Artist/Album/01 - a.flac',          // ReChord's own form, from RECHORD/
    '/Old Artist/Album/01 - a.flac',            // from the root
    '\\Old Artist\\Album\\01 - a.flac',         // Windows, from the root
    'E:\\old artist\\album\\01 - A.FLAC',       // a PC path (drive letter), other case
    './../Old Artist/./Album/01 - a.flac',      // dots
    '../Other/keep.flac',                       // didn't move
    '/Internal/Old Artist/Album/01 - a.flac',   // device path: left alone
    '',
  ].join('\r\n');
  const r = rewriteM3u(text, moves, 'RECHORD');
  assert.equal(r.changed, 5);
  assert.deepEqual(r.text.split('\r\n'), [
    '#EXTM3U',
    '#EXTINF:1,x',
    '../New Artist/Album/01 - A.flac',
    '/New Artist/Album/01 - A.flac',
    '\\New Artist\\Album\\01 - A.flac',
    'E:\\New Artist\\Album\\01 - A.flac',
    '../New Artist/Album/01 - A.flac',
    '../Other/keep.flac',
    '/Internal/Old Artist/Album/01 - a.flac',
    '',
  ]);
});

test('rewriteM3u: a RECHO playlist at the root, LF line ends, $ in names', () => {
  const r = rewriteM3u('#EXTM3U\nOld Artist/Album/01 - a.flac\n', new Map([['Old Artist/Album/01 - a.flac', 'Cash $$ Money/$&/01.flac']]), '');
  assert.equal(r.text, '#EXTM3U\nCash $$ Money/$&/01.flac\n');
});

test('rewriteM3u leaves a playlist with nothing moved byte-identical', () => {
  const text = '#EXTM3U\r\n../A/b.flac\r\n';
  assert.deepEqual(rewriteM3u(text, moves, 'RECHORD'), { text, changed: 0 });
});

// ---- covers ----

test('cover56.rgb is 56 x 56 RGB565 little-endian', () => {
  assert.equal(COVER_BYTES, 6272);
  const px = packRgb565(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]));
  assert.deepEqual([...px], [0x00, 0xF8, 0xE0, 0x07, 0x1F, 0x00, 0xFF, 0xFF]);   // red, green, blue, white
});

test('squareCrop takes the centred square', () => {
  assert.deepEqual(squareCrop(800, 600), { sx: 100, sy: 0, s: 600 });
  assert.deepEqual(squareCrop(500, 501), { sx: 0, sy: 0, s: 500 });
  assert.ok(IMAGE_NAMES.includes('folder.jpg') && IMAGE_NAMES.includes('cover.png'));
});

test('covers set by hand are scaled to fit 1000 px, never enlarged', () => {
  assert.deepEqual(fitWithin(3000, 3000), { w: 1000, h: 1000 });
  assert.deepEqual(fitWithin(4000, 2000), { w: 1000, h: 500 });
  assert.deepEqual(fitWithin(600, 600), { w: 600, h: 600 });
  assert.deepEqual(fitWithin(1, 5000), { w: 1, h: 1000 });
  assert.equal(COVER_FILE, 'cover.jpg');
  assert.equal(IMAGE_NAMES[0], COVER_FILE);    // the saved file is the one the cover maker reads first
});

// ---- online cover search ----

test('search queries: phrases, escaping, edition notes, Various Artists', () => {
  assert.equal(searchQuery('Coldplay', 'Parachutes'), 'releasegroup:"Parachutes" AND artist:"Coldplay"');
  assert.equal(searchQuery('AC/DC', 'Back in Black (Remastered 2003)'), 'releasegroup:"Back in Black" AND artist:"AC\\/DC"');
  assert.equal(searchQuery('Various Artists', "Now That's What I Call Music 83"), 'releasegroup:"Now That\'s What I Call Music 83"');
  assert.equal(searchQuery('', 'Glue Song - Single'), 'releasegroup:"Glue Song"');
  assert.equal(searchQuery('beabadoobee', 'Glue Song', true), 'releasegroup:(Glue Song) AND artist:(beabadoobee)');
  assert.equal(searchQuery('', ''), '');
  assert.equal(luceneEscape('a "b" (c) d:e && f'), 'a \\"b\\" \\(c\\) d\\:e \\&& f');
  assert.equal(cleanAlbum('IGOR [Deluxe Edition]'), 'IGOR');
  assert.equal(cleanAlbum('Sling (Live)'), 'Sling (Live)');     // not an edition note: kept
});

test('parseGroups: best first, albums before singles at the same score, weak matches dropped', () => {
  const json = { 'release-groups': [
    { id: 's', title: 'Bags', score: 100, 'primary-type': 'Single', 'first-release-date': '2019-05-15', 'artist-credit': [{ name: 'Clairo' }] },
    { id: 'a', title: 'Bags', score: 100, 'primary-type': 'Album', 'secondary-types': ['Live'], 'first-release-date': '2020', 'artist-credit': [{ name: 'Clairo', joinphrase: ' & ' }, { name: 'Friend' }] },
    { id: 'w', title: 'Bagsy', score: 40, 'primary-type': 'Album' },
    { id: 'm', title: 'Bags EP', score: 85, 'primary-type': 'EP' },
  ] };
  assert.deepEqual(parseGroups(json).map((g) => g.id), ['a', 's', 'm']);
  assert.deepEqual(parseGroups(json)[0], { id: 'a', title: 'Bags', artist: 'Clairo & Friend', type: 'Album · Live', year: '2020', score: 100 });
  assert.deepEqual(parseGroups({}), []);
});

test('coverUrls: a thumbnail, then 1200 px, 500 px, the original', () => {
  const u = coverUrls('abc');
  assert.equal(u.thumb, 'https://coverartarchive.org/release-group/abc/front-250');
  assert.deepEqual(u.sizes.map((s) => s.split('/').pop()), ['front-1200', 'front-500', 'front']);
});

test('normName: case, accents, punctuation, "the", "&" and edition notes are ignored', () => {
  assert.equal(normName('The Best Of'), normName('best of'));
  assert.equal(normName('CAFUNÉ'), 'cafune');
  assert.equal(normName('Simon & Garfunkel'), normName('Simon and Garfunkel'));
  assert.equal(normName('IGOR [Deluxe Edition]'), 'igor');
  assert.equal(normName('ランプ幻想'), normName('ランプ幻想'));
  assert.notEqual(normName('ランプ幻想'), '');
});

test('rankMatches: exact title + artist first and sure; the rest kept in order, to be checked', () => {
  const g = (id, title, artist) => ({ id, title, artist });
  const groups = [g('live', 'channel ORANGE (Live)', 'Frank Ocean'), g('other', 'Channel Orange', 'Someone Else'), g('ok', 'Channel Orange', 'Frank Ocean')];
  const r = rankMatches(groups, 'Frank Ocean', 'channel ORANGE');
  assert.deepEqual(r.map((x) => [x.id, x.sure]), [['ok', true], ['live', false], ['other', false]]);
  // no artist to compare (Various / Unknown): the title alone decides
  assert.equal(rankMatches([g('v', 'Now 83', 'Various Artists')], 'Various Artists', 'Now 83')[0].sure, true);
  assert.equal(rankMatches([g('u', 'Kiss Me', 'Sixpence None the Richer')], 'Unknown Artist', 'Kiss Me')[0].sure, true);
  // a credit with a guest still counts
  assert.equal(rankMatches([g('f', 'Bags', 'Clairo & Friend')], 'Clairo', 'Bags')[0].sure, true);
  assert.deepEqual(rankMatches([], 'A', 'B'), []);
});

test('coverPlan: a moved album takes its cover along', () => {
  const tr = [T('dl/x/1.flac'), T('dl/x/2.flac')];
  const plan = [{ from: 'dl/x/1.flac', to: 'A/B/01.flac' }, { from: 'dl/x/2.flac', to: 'A/B/02.flac' }];
  assert.deepEqual(coverPlan(plan, tr, new Set(['dl/x'])), { follow: [{ from: 'dl/x', to: 'A/B' }], remove: [], fill: [] });
});

test('coverPlan: a split album leaves an orphan cover, its new folders get fresh ones', () => {
  const tr = [T('mix/1.flac'), T('mix/2.flac')];
  const plan = [{ from: 'mix/1.flac', to: 'A/X/1.flac' }, { from: 'mix/2.flac', to: 'B/Y/2.flac' }];
  assert.deepEqual(coverPlan(plan, tr, new Set(['mix'])), { follow: [], remove: ['mix'], fill: ['A/X', 'B/Y'] });
});

test('coverPlan: a folder that keeps some of its music keeps its cover', () => {
  const tr = [T('a/1.flac'), T('a/2.flac')];
  const plan = [{ from: 'a/2.flac', to: 'b/2.flac' }];
  assert.deepEqual(coverPlan(plan, tr, new Set(['a'])), { follow: [], remove: [], fill: ['b'] });
});

test('coverPlan: renames inside a folder change nothing', () => {
  const tr = [T('a/x.flac')];
  assert.deepEqual(coverPlan([{ from: 'a/x.flac', to: 'a/01 - X.flac' }], tr, new Set(['a'])), { follow: [], remove: [], fill: [] });
});

test('coverPlan: a target that already has a cover keeps its own; the newcomer is removed', () => {
  const tr = [T('dl/1.flac'), T('A/B/2.flac')];
  const plan = [{ from: 'dl/1.flac', to: 'A/B/1.flac' }];
  assert.deepEqual(coverPlan(plan, tr, new Set(['dl', 'A/B'])), { follow: [], remove: ['dl'], fill: [] });
});

test('coverPlan: a folder that only receives another album never keeps the old cover', () => {
  // x's music leaves for y; z's music arrives in x. x's cover follows its album to y; x needs a new one.
  const tr = [T('x/1.flac'), T('z/2.flac')];
  const plan = [{ from: 'x/1.flac', to: 'y/1.flac' }, { from: 'z/2.flac', to: 'x/2.flac' }];
  assert.deepEqual(coverPlan(plan, tr, new Set(['x'])), { follow: [{ from: 'x', to: 'y' }], remove: [], fill: ['x'] });
});
