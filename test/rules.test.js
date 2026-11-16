import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPath, planMoves, detectIssues, sanitizeSegment, groupAlbums, naturalCompare } from '../src/rules.js';

let id = 0;
const T = (path, tags = {}, format = {}) => {
  const slash = path.lastIndexOf('/');
  return { id: ++id, path, name: path.slice(slash + 1), dir: slash >= 0 ? path.slice(0, slash) : '', size: 1, tags, format, error: null };
};

test('sanitizeSegment strips FAT-illegal characters and trailing dots', () => {
  assert.equal(sanitizeSegment('AC/DC: Live?'), 'AC_DC_ Live_');
  assert.equal(sanitizeSegment('Album...  '), 'Album');
  assert.equal(sanitizeSegment(''), '_');
});

test('buildPath fills tokens, pads track numbers, keeps extension', () => {
  const t = T('x/a.flac', { artist: 'A', album: 'B', title: 'C', track: 3 });
  assert.equal(buildPath('{albumartist}/{album}/{track:02} - {title}', t), 'A/B/03 - C.flac');
});

test('buildPath uses album artist when present and tidies missing track numbers', () => {
  const t = T('y.mp3', { artist: 'Guest', albumartist: 'Various Artists', album: 'Comp', title: 'Song' });
  assert.equal(buildPath('{albumartist}/{album}/{track:02} - {title}', t), 'Various Artists/Comp/Song.mp3');
});

test('buildPath falls back to file name and Unknown values', () => {
  const t = T('dl/My Song.mp3', {});
  assert.equal(buildPath('{albumartist}/{album}/{track:02} - {title}', t), 'Unknown Artist/Unknown Album/My Song.mp3');
});

test('planMoves skips files already in place and resolves collisions', () => {
  const a = T('A/B/01 - C.flac', { artist: 'A', album: 'B', title: 'C', track: 1 });
  const b = T('loose/c.flac', { artist: 'A', album: 'B', title: 'C', track: 1 });
  const plan = planMoves([a, b], '{albumartist}/{album}/{track:02} - {title}');
  assert.equal(plan.length, 1);
  assert.equal(plan[0].to, 'A/B/01 - C (2).flac');
});

test('planMoves sends unplayable formats to _Unsupported', () => {
  const m = T('x/intro.m4a', {});
  const plan = planMoves([m], '{album}/{title}');
  assert.deepEqual(plan.map((p) => p.to), ['_Unsupported/intro.m4a']);
  assert.equal(planMoves([m], '{album}/{title}', { unsupportedDir: null }).length, 0);
});

test('detectIssues finds each kind', () => {
  const tracks = [
    T('a/intro.opus'),
    T('a/notags.flac', {}),
    T('b/1 - One.flac', { artist: 'X', album: 'Y', title: 'One', track: 1 }, { duration: 200 }),
    T('b/2 - Two.flac', { artist: 'X', album: 'Y', title: 'Two', track: 2 }, { duration: 180 }),
    T('dupe/one.mp3', { artist: 'x', album: 'Y', title: 'one ', track: 1 }, { duration: 201 }),
    // out of order: "B side" sorts before "Z first" by name but is track 2
    T('c/B side.flac', { artist: 'Q', album: 'R', title: 'B', track: 2 }),
    T('c/Z first.flac', { artist: 'Q', album: 'R', title: 'Z', track: 1 }),
    T('d/hi.flac', { artist: 'H', album: 'H', title: 'H', track: 1 }, { sampleRate: 384000 }),
  ];
  const issues = detectIssues(tracks);
  const kinds = (p) => issues.filter((i) => i.track.path === p).map((i) => i.kind).sort();
  assert.deepEqual(kinds('a/intro.opus'), ['unplayable']);
  assert.deepEqual(kinds('a/notags.flac'), ['missing-tags']);
  assert.deepEqual(kinds('dupe/one.mp3'), ['duplicate']); // FLAC copy is kept
  assert.deepEqual(kinds('b/1 - One.flac'), []);
  assert.deepEqual(kinds('c/B side.flac'), ['out-of-order']);
  assert.deepEqual(kinds('d/hi.flac'), ['unplayable']);
});

test('natural sort treats track2 before track10', () => {
  assert.ok(naturalCompare('track2.flac', 'track10.flac') < 0);
});

test('groupAlbums groups by album artist + album and orders tracks', () => {
  const albums = groupAlbums([
    T('x/2.flac', { artist: 'A', album: 'B', title: 'two', track: 2 }),
    T('y/1.flac', { artist: 'A', album: 'b', title: 'one', track: 1 }),
    T('z/loose.mp3', {}),
  ]);
  assert.equal(albums.length, 2);
  const ab = albums.find((a) => a.tracks.length === 2);
  assert.deepEqual(ab.tracks.map((t) => t.tags.title), ['one', 'two']);
});

test('album keys are plain text, safe to put in HTML attributes', () => {
  const albums = groupAlbums([T('x/1.flac', { artist: 'A', album: 'B "quoted" & <odd>', title: 't', track: 1 }), T('loose.mp3', {})]);
  for (const a of albums) assert.doesNotMatch(a.key, /[\u0000-\u001f]/);
});

test('planMoves reuses existing folder capitalization instead of looping forever', () => {
  const p = '{albumartist}/{album}/{track:02} - {title}';
  const placed = T('Tyler, The Creator/CALL ME IF YOU GET LOST/09 - A.flac', { albumartist: 'Tyler, The Creator', album: 'CALL ME IF YOU GET LOST', title: 'A', track: 9 });
  const odd = T('Tyler, The Creator/CALL ME IF YOU GET LOST/10 - B.flac', { albumartist: 'Tyler, the Creator', album: 'CALL ME IF YOU GET LOST', title: 'B', track: 10 });
  assert.equal(planMoves([placed, odd], p).length, 0);
  // A new file with the odd casing joins the existing folder
  const fresh = T('Downloads/b2.flac', { albumartist: 'tyler, THE creator', album: 'call me if you get lost', title: 'C', track: 11 });
  assert.deepEqual(planMoves([placed, odd, fresh], p).map((m) => m.to), ['Tyler, The Creator/CALL ME IF YOU GET LOST/11 - C.flac']);
  // Two new files with different casing and no existing folder end up together
  const n1 = T('in/1.flac', { albumartist: 'Band', album: 'LP', title: 'One', track: 1 });
  const n2 = T('in/2.flac', { albumartist: 'BAND', album: 'lp', title: 'Two', track: 2 });
  assert.deepEqual(planMoves([n1, n2], p).map((m) => m.to), ['Band/LP/01 - One.flac', 'Band/LP/02 - Two.flac']);
});

test('multi-disc albums: Organize and the order check prefix the disc ("2-01")', () => {
  const P = '{albumartist}/{album}/{track:02} - {title}';
  const a = (no, disc, title) => T(`X/Y/${String(no).padStart(2, '0')} - ${title}.flac`, { albumartist: 'X', album: 'Y', title, track: no, disc, discs: 2 });
  const tracks = [a(1, 1, 'One'), a(2, 1, 'Two'), a(1, 2, 'Three')];
  assert.deepEqual(planMoves(tracks, P).map((m) => m.to), ['X/Y/1-01 - One.flac', 'X/Y/2-01 - Three.flac', 'X/Y/1-02 - Two.flac']);
  const issues = detectIssues(tracks).filter((i) => i.kind === 'out-of-order');
  assert.deepEqual(issues.map((i) => i.to), ['X/Y/2-01 - Three.flac', 'X/Y/1-02 - Two.flac']);
  // renamed: nothing left to do
  const done = [T('X/Y/1-01 - One.flac', tracks[0].tags), T('X/Y/1-02 - Two.flac', tracks[1].tags), T('X/Y/2-01 - Three.flac', tracks[2].tags)];
  assert.equal(planMoves(done, P).length, 0);
  assert.equal(detectIssues(done).filter((i) => i.kind === 'out-of-order').length, 0);
});

test('order check: numbering from mixed editions asks for a tag check, not a rename', () => {
  const t = (name, track, disc, discs) => T(`M/D/${name}.flac`, { albumartist: 'M', album: 'D', title: name.slice(5), track, disc, discs });
  const tracks = [t('01 - Congratulations', 1, 1, 2), t('01 - Planet God Damn', 1, 2, 2), t('02 - Dang!', 2, 1, 1), t('04 - Skin', 4, 1, 1)];
  const issues = detectIssues(tracks).filter((i) => i.kind === 'out-of-order');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].message, 'Track numbers from different editions');
  assert.equal(issues[0].path, 'M/D');
  assert.ok(issues[0].tagCheck);
  assert.equal(planMoves(tracks, '{albumartist}/{album}/{track:02} - {title}').length, 0);   // no disc prefixes
  // two different songs with one number: same; the same song twice is a duplicate instead
  const dup = [t('07 - Lover', 7, 1, 1), t('07 - Other', 7, 1, 1), t('08 - Eight', 8, 1, 1)];
  assert.equal(detectIssues(dup).find((i) => i.kind === 'out-of-order').message, 'Two tracks numbered 7');
  const same = [T('J/G/07 - Lover, You Should’ve.flac', { artist: 'J', title: 'Lover, You Should’ve', track: 7 }),
    T('J/G/07 - Lover, You Should\'ve.flac', { artist: 'J', title: 'Lover, You Should\'ve', track: 7 })];
  assert.deepEqual(detectIssues(same).map((i) => i.kind).filter((k) => k !== 'missing-tags'), ['duplicate']);
});

test('order check: leftover disc counts on a one-disc album are left alone', () => {
  const t = (n, discs) => T(`M/D/${String(n).padStart(2, '0')} - S${n}.flac`, { albumartist: 'M', album: 'D', title: `S${n}`, track: n, disc: 1, discs });
  assert.equal(detectIssues([t(1, 2), t(2, 1), t(3, 1)]).filter((i) => i.kind === 'out-of-order').length, 0);
});
