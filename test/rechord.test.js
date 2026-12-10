// ReChord support: firmware profiles, ReChord-style playlists, path rewriting, cover56.rgb.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIRMWARES, firmwareOf, planMoves, detectIssues, isAudio, groupAlbums } from '../src/rules.js';
import { playlistFileName, buildPlaylist, playlistFor, buildM3u, rewriteM3u, RECHORD_LISTS } from '../src/playlists.js';
import { packRgb565, squareCrop, coverPlan, fitWithin, COVER_BYTES, COVER_FILE, COVER_FILES, COVER_HI_NAME, IMAGE_NAMES } from '../src/covers.js';
import { luceneEscape, cleanAlbum, searchQuery, parseGroups, coverUrls, normName, rankMatches } from '../src/coversearch.js';
import { detectNaming, findLeftovers } from '../src/naming.js';
import { parseReleases, parseRecordingReleases, parseRelease, matchTracks, tagChanges, patchFor, normTitle, isCompilationSingle } from '../src/tagcheck.js';
import { lyricsQuery, lyricsOf, pickResult, previewLines } from '../src/lyrics.js';
import { missingFrom, wantedItem, wantedCsv, searchArtist, matchDownloads, targetPath, tagPatch } from '../src/missing.js';

let id = 0;
const T = (path, tags = {}, format = {}) => {
  const slash = path.lastIndexOf('/');
  return { id: ++id, path, name: path.slice(slash + 1), dir: slash >= 0 ? path.slice(0, slash) : '', size: 1, tags, format, error: null };
};
const M = (path, extra = {}) => ({ row: { title: 't', artists: ['a'], album: '', durationMs: 200000 }, track: T(path, { title: 'Song', artist: 'Band', ...extra }, { duration: 200 }), status: 'found' });
const utf8 = (s) => new TextEncoder().encode(s).length;

// ---- firmware profiles ----

test('firmwareOf defaults to GILB (the ReChord fork) and knows both', () => {
  assert.equal(firmwareOf('recho').name, 'RECHO');
  assert.equal(firmwareOf('rechord').cfg, 'GILB.TXT', 'browsers hide .cfg files from pages');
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

test('GILB playlists live in GILB/ with paths from there', () => {
  const p = playlistFor('in the car typa', [M('Arctic Monkeys/AM/06 - No. 1 Party Anthem.flac')], FIRMWARES.rechord);
  assert.equal(p.dir, 'GILB');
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

test('GILB covers: cover56.rgb and cover112.rgb, RGB565 little-endian', () => {
  assert.equal(COVER_BYTES, 6272);
  assert.deepEqual(COVER_FILES, [{ name: 'cover56.rgb', size: 56 }, { name: 'cover112.rgb', size: 112 }]);
  assert.equal(COVER_HI_NAME, 'cover112.rgb');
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

// ---- naming checks ----
const mk = (path, tags, duration = null) => ({ id: path, path, name: path.split('/').pop(), dir: path.split('/').slice(0, -1).join('/'), tags: { title: '', artist: '', albumartist: '', album: '', track: null, disc: null, year: null, ...tags }, format: { duration } });

test('detectNaming: one album under two names, the bigger one is kept', () => {
  const albums = groupAlbums([
    mk('Laufey/A/1.flac', { artist: 'Laufey', album: 'Everything I Know About Love' }),
    mk('Laufey/A/2.flac', { artist: 'Laufey', album: 'Everything I Know About Love' }),
    mk('Laufey/B/1.flac', { artist: 'Laufey', album: 'Everything I Know About Love (Deluxe Edition)' }),
  ]);
  const n = detectNaming(albums);
  assert.deepEqual(n.map((x) => [x.type, x.album.title, x.target]), [['split', 'Everything I Know About Love (Deluxe Edition)', 'Everything I Know About Love']]);
});

test('detectNaming: edition notes, compilation singles, unorganized albums, leftovers', () => {
  const t1 = mk('Beatles/x/1.flac', { artist: 'The Beatles', album: "A Hard Day's Night (Remastered)" });
  const t2 = mk('VA/Now/14.flac', { artist: 'The Walters', albumartist: 'Various Artists', album: 'Now 83', title: 'I Love You So' });
  const t3 = mk('Immunity/01.flac', { artist: 'Clairo', album: 'Immunity' });
  const plan = [{ track: t3, from: 'Immunity/01.flac', to: 'Clairo/Immunity/01 - Alewife.flac' }, { track: t1, from: 'Beatles/x/1.flac', to: 'Beatles/x/01 - A.flac' }];
  const n = detectNaming(groupAlbums([t1, t2, t3]), { plan, leftovers: [{ dir: 'Grace', files: ['album.nfo'] }] });
  const by = Object.fromEntries(n.map((x) => [x.type, x]));
  assert.equal(by.edition.target, "A Hard Day's Night");
  assert.match(by.compilation.message, /“I Love You So” tagged with the compilation “Now 83”/);
  assert.equal(n.filter((x) => x.type === 'unorganized').length, 1);   // a rename in place isn't "unorganized"
  assert.equal(by.unorganized.album.title, 'Immunity');
  assert.equal(by.leftover.path, 'Grace');
});

test('findLeftovers: folders with files but no music, top-most only; playlists, RECHORD and _ folders skipped', () => {
  const d = (audio, files = []) => ({ audio, files });
  const dirs = new Map([
    ['', d(0, ['RECHORD.CFG'])], ['Grace', d(0, ['album.nfo'])], ['Old', d(0)], ['Old/Scans', d(0, ['a.jpg', 'b.jpg'])],
    ['Clairo', d(0)], ['Clairo/Charm', d(10, ['cover.jpg'])], ['RECHORD', d(0, ['FAVORITE.M3U'])], ['_Unsupported', d(0, ['x.txt'])],
    ['Lists', d(0, ['road.m3u'])], ['Empty', d(0)],
  ]);
  assert.deepEqual(findLeftovers(dirs), [{ dir: 'Grace', files: ['album.nfo'] }, { dir: 'Old', files: ['Scans/a.jpg', 'Scans/b.jpg'] }]);
});

// ---- tag check (MusicBrainz) ----
const REL = { id: 'r1', title: 'channel ORANGE', date: '2012-07-10', 'artist-credit': [{ name: 'Frank Ocean' }],
  'release-group': { 'primary-type': 'Album' },
  media: [{ position: 1, format: 'Digital Media', 'track-count': 3, tracks: [
    { position: 1, number: '1', title: 'Start', length: 45000 },
    { position: 2, number: '2', title: 'Thinkin Bout You', length: 200000 },
    { position: 3, number: '3', title: 'Super Rich Kids', length: 305000, 'artist-credit': [{ name: 'Frank Ocean', joinphrase: ' feat. ' }, { name: 'Earl Sweatshirt' }] },
  ] }] };

test('parseRelease: tracklist with numbers, totals, per-track artists', () => {
  const r = parseRelease(REL);
  assert.equal(r.title, 'channel ORANGE');
  assert.equal(r.year, '2012');
  assert.equal(r.discs, 1);
  assert.deepEqual(r.tracks[2], { disc: 1, no: 3, of: 3, title: 'Super Rich Kids', artist: 'Frank Ocean feat. Earl Sweatshirt', length: 305000 });
  assert.equal(r.tracks[0].artist, 'Frank Ocean');
});

test('matchTracks + tagChanges: by title (feat. ignored), then number; only differences listed', () => {
  const rel = parseRelease(REL);
  const local = [
    mk('a/02.flac', { title: 'Thinkin Bout You', artist: 'Frank Ocean', album: 'Channel Orange', track: 2, year: 2012 }, 200.4),
    mk('a/07.flac', { title: 'Super Rich Kids (Feat. Earl Sweatshirt)', artist: 'Frank Ocean', album: 'Channel Orange', track: 7, year: 2012 }, 305),
    mk('a/99.flac', { title: 'Bonus', artist: 'Frank Ocean', album: 'Channel Orange', track: 9 }, 100),
  ];
  const m = matchTracks(local, rel);
  assert.deepEqual(m.map((x) => x?.no ?? null), [2, 3, null]);
  const c = tagChanges(local, rel, m);
  assert.deepEqual(c.album.map((f) => [f.field, f.from, f.to]), [['album', 'Channel Orange', 'channel ORANGE'], ['release', 'none', 'this release']]);
  assert.deepEqual(c.tracks[0].changes, []);
  assert.deepEqual(c.tracks[1].changes.map((x) => [x.field, x.to]), [['title', 'Super Rich Kids'], ['artist', 'Frank Ocean feat. Earl Sweatshirt'], ['track', 3]]);
  assert.equal(c.unmatched[0].tags.title, 'Bonus');
  assert.deepEqual(patchFor(c.tracks[1], c.album, true, rel), { album: 'channel ORANGE', musicbrainz_albumid: 'r1', title: 'Super Rich Kids', artist: 'Frank Ocean feat. Earl Sweatshirt', track: { no: 3, of: 3 } });
  assert.deepEqual(patchFor(c.tracks[1], c.album, false, rel), { album: 'channel ORANGE', musicbrainz_albumid: 'r1' });
  assert.equal(normTitle('Pink Matter (feat. André 3000)'), 'pink matter');
});

test('parseRecordingReleases: compilations and Various Artists dropped, the oldest official release first', () => {
  const rg = (t, s = []) => ({ 'primary-type': t, 'secondary-types': s });
  const json = { recordings: [{ score: 100, 'artist-credit': [{ name: 'The Walters' }], releases: [
    { id: 'now', title: 'Now 83', status: 'Official', date: '2012-11-19', 'artist-credit': [{ name: 'Various Artists' }], 'release-group': rg('Album', ['Compilation']) },
    { id: 'ep', title: 'Young Professionals', status: 'Official', date: '2015-01-01', 'release-group': rg('EP') },
    { id: 'single', title: 'I Love You So', status: 'Official', date: '2014-06-01', 'release-group': rg('Single') },
    { id: 'boot', title: 'Live', status: 'Bootleg', date: '2013', 'release-group': rg('Album') },
  ] }] };
  const r = parseRecordingReleases(json);
  assert.deepEqual(r.map((x) => x.id), ['single', 'ep', 'boot']);
  assert.equal(r[0].artist, 'The Walters');
  assert.deepEqual(parseReleases({ releases: [{ id: 'x', score: 90, title: 'T', 'track-count': 12, media: [{ format: 'CD' }] }, { id: 'y', score: 20 }] }).map((x) => [x.id, x.trackCount, x.format]), [['x', 12, 'CD']]);
});

test('isCompilationSingle: Various Artists with up to 3 songs', () => {
  const A = (artist, n) => ({ artist, tracks: Array.from({ length: n }, () => ({ tags: {} })) });
  assert.equal(isCompilationSingle(A('Various Artists', 1)), true);
  assert.equal(isCompilationSingle(A('Various Artists', 12)), false);
  assert.equal(isCompilationSingle(A('Clairo', 1)), false);
});

// ---- lyrics (LRCLIB) ----
test('lyricsQuery: title, artist, album and rounded length; nothing without title or artist', () => {
  assert.deepEqual(lyricsQuery(mk('a/1.flac', { title: 'Alewife', artist: 'Clairo', album: 'Immunity' }, 200.6)),
    { track_name: 'Alewife', artist_name: 'Clairo', album_name: 'Immunity', duration: '201' });
  assert.deepEqual(lyricsQuery(mk('a/1.flac', { title: 'X', albumartist: 'Y' })), { track_name: 'X', artist_name: 'Y' });
  assert.equal(lyricsQuery(mk('a/1.flac', { artist: 'Y' })), null);
});

test('lyricsOf: synced preferred, plain otherwise, instrumental marked, empty is nothing', () => {
  const rec = { syncedLyrics: '[00:01.00] Hi\n', plainLyrics: 'Hi\n' };
  assert.deepEqual(lyricsOf(rec), { kind: 'synced', text: '[00:01.00] Hi' });
  assert.deepEqual(lyricsOf(rec, false), { kind: 'plain', text: 'Hi' });
  assert.deepEqual(lyricsOf({ syncedLyrics: '[00:01.00] Hi' }, false), { kind: 'synced', text: '[00:01.00] Hi' });
  assert.deepEqual(lyricsOf({ instrumental: true }), { kind: 'instrumental', text: '' });
  assert.equal(lyricsOf({ syncedLyrics: '', plainLyrics: null }), null);
  assert.equal(lyricsOf(null), null);
});

test('pickResult: same song and artist, length within 3 s, synced first then closest', () => {
  const t = mk('a/1.flac', { title: 'Super Rich Kids (feat. Earl Sweatshirt)', artist: 'Frank Ocean' }, 305);
  const r = (id, trackName, artistName, duration, syncedLyrics = '') => ({ id, trackName, artistName, duration, syncedLyrics });
  const results = [
    r(1, 'Super Rich Kids', 'Frank Ocean', 320, 'x'),          // too long: another version
    r(2, 'Super Rich Kids', 'Frank Ocean feat. Earl Sweatshirt', 306),
    r(3, 'Super Rich Kids', 'Frank Ocean', 304, 'x'),
    r(4, 'Super Rich Kids (Remix)', 'Frank Ocean', 305, 'x'),
    r(5, 'Super Rich Kids', 'Someone Else', 305, 'x'),
  ];
  assert.equal(pickResult(results, t).id, 3);
  assert.equal(pickResult([results[1]], t).id, 2);
  assert.equal(pickResult([results[0], results[3]], t), null);
  assert.deepEqual(previewLines('[00:01.00] One\n[00:02.00]\n[00:03.10][00:09.00] Two\nThree\nFour\nFive'), ['One', 'Two', 'Three', 'Four']);
});

// ---- missing songs ----
const ALB = { id: 'r9', title: 'Immunity', artist: 'Clairo', year: '2019', discs: 1, tracks: [
  { disc: 1, no: 1, of: 3, title: 'Alewife', artist: 'Clairo', length: 213000 },
  { disc: 1, no: 2, of: 3, title: 'Impossible', artist: 'Clairo', length: 200000 },
  { disc: 1, no: 3, of: 3, title: 'Closer to You', artist: 'Clairo', length: 160000 },
] };

test('missingFrom + wantedItem + wantedCsv: songs the album lacks, as the plugin\'s CSV', () => {
  const tracks = [mk('Clairo/Immunity/01 Alewife.flac', { title: 'Alewife', artist: 'Clairo', album: 'Immunity', track: 1, year: 2019 }, 213)];
  const album = groupAlbums(tracks)[0];
  const miss = missingFrom(album.tracks, ALB);
  assert.deepEqual(miss.map((m) => m.title), ['Impossible', 'Closer to You']);
  const it = wantedItem(album, ALB, miss[0]);
  assert.equal(it.dir, 'Clairo/Immunity');
  assert.deepEqual(it.tags, { album: 'Immunity', albumartist: 'Clairo', year: 2019 });
  assert.equal(wantedCsv([it]), '"Track Name","Artist Name(s)","Album Name","Duration (ms)"\r\n"Impossible","Clairo","Immunity","200000"\r\n');
  // a Various Artists album searches with the song's own artist
  assert.equal(searchArtist({ tags: { albumartist: 'Various Artists' }, song: { artist: 'The Walters' } }), 'The Walters');
});

test('matchDownloads: by title (tag or file name), artist in tags or path, length; FLAC first, each file once', () => {
  const album = groupAlbums([mk('Clairo/Immunity/01.flac', { title: 'Alewife', artist: 'Clairo', album: 'Immunity', track: 1 }, 213)])[0];
  const items = missingFrom(album.tracks, ALB).map((rt) => wantedItem(album, ALB, rt));
  const f = (path, tags, duration) => mk(path, tags, duration);
  const files = [
    f('Missing songs/Clairo - Impossible.mp3', {}, 200),                                  // name only, artist in name
    f('Missing songs/Clairo/Immunity/02 Impossible.flac', { title: 'Impossible', artist: 'Clairo' }, 201),
    f('Missing songs/03 Closer to You (Live).flac', { title: 'Closer to You (Live)', artist: 'Clairo' }, 160),   // other version
    f('Missing songs/x/Closer to You.flac', { title: 'Closer to You', artist: 'Someone' }, 160),                // other artist
    f('Missing songs/Clairo/03 - Closer to You.ogg', { title: 'Closer to You', artist: 'Clairo' }, 160),       // not playable here
  ];
  const playable = (n) => /\.(flac|mp3|wav)$/i.test(n);
  const m = matchDownloads(files, items, playable);
  assert.deepEqual(m.map((x) => [x.item.song.title, x.file.path]), [['Impossible', 'Missing songs/Clairo/Immunity/02 Impossible.flac']]);
  assert.equal(matchDownloads([files[0]], items, playable)[0].file, files[0]);
  assert.equal(targetPath(items[0], '02 Impossible.flac', '{albumartist}/{album}/{track:02} - {title}'), 'Clairo/Immunity/02 - Impossible.flac');
  assert.deepEqual(tagPatch(items[0]), { title: 'Impossible', artist: 'Clairo', album: 'Immunity', albumartist: 'Clairo', track: { no: 2, of: 3 }, date: '2019' });   // year from the release
});

test('cleanPatch: writing the album artist to a FLAC/Ogg file drops the other spellings', async () => {
  const { cleanPatch } = await import('../src/tagwrite.js');
  assert.deepEqual(cleanPatch('a.flac', { albumartist: 'Van Morrison' }), { albumartist: 'Van Morrison', native: { 'ALBUM ARTIST': null, ALBUM_ARTIST: null } });
  assert.deepEqual(cleanPatch('a.mp3', { albumartist: 'X' }), { albumartist: 'X' });
  assert.deepEqual(cleanPatch('a.flac', { album: 'X' }), { album: 'X' });
});

test('tagChanges + patchFor: stale track/disc counts are offered and written', async () => {
  const { tagChanges, patchFor } = await import('../src/tagcheck.js');
  const rel = { title: 'D', artist: 'M', year: '2016', discs: 1, tracks: [{ disc: 1, no: 1, of: 10, title: 'A', artist: 'M' }] };
  const t = { id: 1, name: '01 - A.flac', tags: { title: 'A', artist: 'M', album: 'D', albumartist: 'M', year: 2016, track: 1, tracks: 7, disc: 1, discs: 2 } };
  const ch = tagChanges([t], rel, [rel.tracks[0]]);
  assert.deepEqual(ch.tracks[0].changes.map((c) => [c.field, c.from, c.to]), [['totals', '7 tracks, 2 discs', '10 tracks, 1 disc']]);
  assert.deepEqual(patchFor(ch.tracks[0], [], true, rel), { track: { no: 1, of: 10 }, disk: { no: 1, of: 1 } });
  // counts that agree: nothing
  const ok = { ...t, tags: { ...t.tags, tracks: 10, discs: 1 } };
  assert.equal(tagChanges([ok], rel, [rel.tracks[0]]).tracks[0].changes.length, 0);
});

test('release IDs: mixed ones are flagged, and the tag check writes one for every track', async () => {
  const { tagChanges, patchFor } = await import('../src/tagcheck.js');
  const { detectNaming } = await import('../src/naming.js');
  const tr = (n, mbAlbum) => mk(`M/D/0${n} - S${n}.flac`, { title: `S${n}`, artist: 'M', albumartist: 'M', album: 'D', track: n, mbAlbum }, 200);
  const tracks = [tr(1, ''), tr(2, 'a'), tr(3, 'b')];
  const album = groupAlbums(tracks)[0];
  const n = detectNaming([album]).filter((x) => x.type === 'releases');
  assert.equal(n.length, 1);
  assert.match(n[0].message, /3 different releases/);
  const rel = { id: 'r1', groupId: 'g1', title: 'D', artist: 'M', year: '', discs: 1,
    tracks: [1, 2, 3].map((no) => ({ disc: 1, no, of: 3, title: `S${no}`, artist: 'M' })) };
  const ch = tagChanges(album.tracks, rel, album.tracks.map((t) => rel.tracks[t.tags.track - 1]));
  const f = ch.album.find((c) => c.field === 'release');
  assert.equal(f.from, '3 different (1 track without)');
  assert.deepEqual(patchFor(ch.tracks[0], [f], false, rel), { musicbrainz_albumid: 'r1', musicbrainz_releasegroupid: 'g1' });
  // all on this release already: nothing to change
  const same = groupAlbums([tr(1, 'r1'), tr(2, 'r1')])[0];
  assert.equal(detectNaming([same]).filter((x) => x.type === 'releases').length, 0);
  assert.equal(tagChanges(same.tracks, rel, same.tracks.map((t) => rel.tracks[t.tags.track - 1])).album.length, 0);
});

test('pickRelease + isSure: the edition most tracks match; sure only when name, artist and tracks agree', async () => {
  const { pickRelease, isSure } = await import('../src/tagcheck.js');
  const album = groupAlbums([1, 2, 3].map((n) => mk(`C/I/0${n}.flac`, { title: `S${n}`, artist: 'Clairo', albumartist: 'Clairo', album: 'Immunity (Deluxe)', track: n }, 200)))[0];
  const rel = (id, titles, title = 'Immunity', artist = 'Clairo') => ({ id, title, artist, discs: 1, tracks: titles.map((t, i) => ({ disc: 1, no: i + 1, of: titles.length, title: t, artist })) });
  const rels = { a: rel('a', ['S1', 'X', 'Y']), b: rel('b', ['S1', 'S2', 'S3', 'Bonus']), c: rel('c', ['S1', 'S2', 'S3']) };
  const loaded = [];
  const best = await pickRelease(album, [{ id: 'a', trackCount: 3 }, { id: 'b', trackCount: 4 }, { id: 'c', trackCount: 3 }, { id: 'd', trackCount: 2 }], async (id) => { loaded.push(id); return rels[id]; });
  assert.equal(best.rel.id, 'b');
  assert.equal(best.score, 3);
  assert.deepEqual(loaded, ['a', 'b']);   // stops once every track matches
  assert.equal(isSure(album, rels.b, 3), true);                                  // "(Deluxe)" ignored
  assert.equal(isSure(album, rel('x', ['S1', 'S2', 'S3'], 'Immunity', 'Someone'), 3), false);   // other artist
  assert.equal(isSure(album, rel('y', ['S1', 'S2', 'S3'], 'Sling'), 3), false);                 // other album
  assert.equal(isSure(album, rels.a, 1), false);                                  // too few tracks
});

test('parseRecordingReleases: live and other versions are skipped unless the song is one', () => {
  const rg = (types = []) => ({ 'primary-type': 'Album', 'secondary-types': types });
  const json = { recordings: [
    { score: 100, title: 'Brown Eyed Girl', disambiguation: 'live, 1973', 'artist-credit': [{ name: 'Van Morrison' }],
      releases: [{ id: 'live1', title: 'It’s Too Late to Stop Now', date: '1974', status: 'Official', 'release-group': rg(['Live']) }] },
    { score: 100, title: 'Brown Eyed Girl', 'artist-credit': [{ name: 'Van Morrison' }],
      releases: [{ id: 'live2', title: 'Live Hits', date: '1960', status: 'Official', 'release-group': rg(['Live']) },
        { id: 'orig', title: 'Blowin’ Your Mind!', date: '1967', status: 'Official', 'release-group': rg() }] },
  ] };
  assert.deepEqual(parseRecordingReleases(json, 70, 'Brown Eyed Girl').map((r) => r.id), ['orig']);
  assert.deepEqual(parseRecordingReleases(json, 70, 'Brown Eyed Girl (Live)').map((r) => r.id), ['live2', 'orig', 'live1']);
});

test('boot splash: fill crops to the screen, fit letterboxes; RGB565 round trip', async () => {
  const { splashRects, rgb565ToRgba, SPLASH_W, SPLASH_H, SPLASH_BYTES } = await import('../src/splash.js');
  const { packRgb565 } = await import('../src/covers.js');
  assert.equal(SPLASH_BYTES, 108800);
  // a wide picture (2000 x 500): fill crops the sides, fit gets bars top and bottom
  let r = splashRects(2000, 500, 'fill');
  assert.deepEqual([r.sy, r.sh, r.dw, r.dh], [0, 500, SPLASH_W, SPLASH_H]);
  assert.equal(r.sw, Math.round(500 * SPLASH_W / SPLASH_H));
  assert.equal(r.sx, Math.floor((2000 - r.sw) / 2));
  r = splashRects(2000, 500, 'fit');
  assert.deepEqual([r.sx, r.sy, r.sw, r.sh, r.dw, r.dh], [0, 0, 2000, 500, 320, 80]);
  assert.equal(r.dy, 45);
  // a tall one (1000 x 2000): fill crops top and bottom, fit gets bars at the sides
  r = splashRects(1000, 2000, 'fill');
  assert.deepEqual([r.sx, r.sw], [0, 1000]);
  assert.equal(r.sh, Math.round(1000 * SPLASH_H / SPLASH_W));
  r = splashRects(1000, 2000, 'fit');
  assert.deepEqual([r.dw, r.dh, r.dy], [85, 170, 0]);
  // exactly the screen's shape: nothing cropped either way
  assert.deepEqual(splashRects(640, 340, 'fill'), { sx: 0, sy: 0, sw: 640, sh: 340, dx: 0, dy: 0, dw: 320, dh: 170 });
  // colours: pure ones survive the 16-bit trip exactly, others within a step
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255, 123, 45, 200, 255]);
  const back = rgb565ToRgba(packRgb565(rgba));
  assert.deepEqual([...back.slice(0, 20)], [...rgba.slice(0, 20)]);
  for (let i = 20; i < 23; i++) assert.ok(Math.abs(back[i] - rgba[i]) <= 8);
});

test('player clock: TIME.TXT holds the local time GILB reads', async () => {
  const { timeFileText, TIME_DIR, TIME_NAME } = await import('../src/playerclock.js');
  assert.equal(timeFileText(new Date(2026, 10, 23, 7, 5, 9)), '2026-11-23 07:05:09\r\n');
  assert.equal(`${TIME_DIR}/${TIME_NAME}`, 'GILB/TIME.TXT');
});

test('boot splash: SPLASH.ANI keeps only what changed and unpacks to the same frames', async () => {
  const { packAni, unpackAni, SPLASH_BYTES, SPLASH_W, ANI_MS } = await import('../src/splash.js');
  const a = new Uint8Array(SPLASH_BYTES).fill(7);
  const b = a.slice(); b[(10 * SPLASH_W + 20) * 2] = 1; b[(12 * SPLASH_W + 25) * 2 + 1] = 2;   // a 6 x 3 box
  const ani = packAni([{ bytes: a, ms: 100 }, { bytes: b, ms: 120 }, { bytes: b, ms: 80 }]);
  const dv = new DataView(ani.buffer);
  assert.equal(String.fromCharCode(...ani.subarray(0, 4)), 'GANI');
  assert.equal(dv.getUint16(6, true), 3);
  const f2 = 16 + 12 + SPLASH_BYTES;
  assert.deepEqual([0, 1, 2, 3, 4].map((k) => dv.getUint16(f2 + k * 2, true)), [20, 10, 6, 3, 120]);
  const f3 = f2 + 12 + 6 * 3 * 2;
  assert.deepEqual([2, 3].map((k) => dv.getUint16(f3 + k * 2, true)), [0, 0]);   // nothing changed
  assert.equal(ani.length, f3 + 12);
  const back = unpackAni(ani);
  assert.equal(back.length, 3);
  assert.deepEqual([...back[1].bytes], [...b]);
  assert.equal(back[2].ms, 80);
  assert.equal(unpackAni(ani.subarray(0, ani.length - 1)), null);
  // past ANI_MS nothing more is kept
  const many = Array.from({ length: 50 }, () => ({ bytes: a, ms: 100 }));
  assert.equal(new DataView(packAni(many).buffer).getUint16(6, true), ANI_MS / 100);
});
