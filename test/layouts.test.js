// GILB layouts (src/layouts.js, firmware docs/LAYOUTS.md): the file the player reads, both ways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_LAYOUTS, parseLayout, parseLine, lineOf, layoutFileText, boxOf, newElement, hitTest, KINDS,
  LAYOUT_MAX } from '../src/layouts.js';

test('the built-in layouts: what the player has, element for element', () => {
  const m = parseLayout(BUILTIN_LAYOUTS.Modern), r = parseLayout(BUILTIN_LAYOUTS.Retro);
  assert.equal(m.length, 11);
  assert.equal(r.length, 11);
  assert.deepEqual(m[0], { kind: 'cover', x: 6, y: 24, w: 112, h: 112, noart: 'hue', pause: '1' });
  assert.equal(m[7].kind, 'bar');
  assert.equal(m[7].barkind, 'progress', 'a bar’s kind= is not the element’s');
  assert.equal(m[5].x, -1, 'a badge after the one before');
  assert.equal(r[0].color, 'panel');
});

test('a layout written and read back is the same', () => {
  for (const name of Object.keys(BUILTIN_LAYOUTS)) {
    const els = parseLayout(BUILTIN_LAYOUTS[name]);
    const back = parseLayout(layoutFileText('Copy', els));
    assert.deepEqual(back, els, name);
  }
});

test('words of my own: quoted, a # in them kept, comments dropped', () => {
  const els = parseLayout('# a comment\n[np]\ntext 10 50 200 text="Track #1 rocks" font=px # the end\nbox 0 0 10 10\n[lists]\nbox 1 1 1 1\n');
  assert.equal(els.length, 2, 'only [np]: other sections are later phases’');
  assert.equal(els[0].text, 'Track #1 rocks');
  assert.equal(els[0].font, 'px');
  assert.match(lineOf(els[0]), /^text 10 50 200 text="Track #1 rocks" font=px$/);
});

test('lines the player would skip are skipped', () => {
  assert.equal(parseLine('sparkle 1 2 3'), null, 'an unknown kind');
  assert.equal(parseLine('box 1 2 3'), null, 'too few numbers');
  const els = parseLayout('[np]\n' + 'box 0 0 1 1\n'.repeat(LAYOUT_MAX + 5));
  assert.equal(els.length, LAYOUT_MAX);
});

test('the editor: new elements, their boxes, picking one', () => {
  for (const k of KINDS) {
    const e = newElement(k);
    assert.equal(e.kind, k);
    assert.deepEqual(parseLine(lineOf(e)), e, k);
  }
  const t = { kind: 'text', x: 10, y: 50, w: 100, font: 't17', field: 'title' };
  const b = boxOf(t);
  assert.equal(b.y + b.h > 50, true, 'a text’s box reaches below its baseline');
  const els = [{ kind: 'box', x: 0, y: 20, w: 320, h: 150 }, { kind: 'cover', x: 10, y: 30, w: 50, h: 50 }];
  assert.deepEqual(hitTest(els, 30, 40), { i: 1, handle: false }, 'the topmost');
  assert.deepEqual(hitTest(els, 60, 80), { i: 1, handle: true }, 'its corner');
  assert.deepEqual(hitTest(els, 200, 100), { i: 0, handle: false });
});

test('[list] and [header]: read, written and read back the same', async () => {
  const { parseSections } = await import('../src/layouts.js');
  for (const name of Object.keys(BUILTIN_LAYOUTS)) {
    const s = parseSections(BUILTIN_LAYOUTS[name]);
    assert.equal(s.list.row, 21, name);
    assert.equal(s.list.els.length, 6, name);
    assert.equal(s.header.length, 8, name);
    assert.equal(s.header[0].part, 'battery');
    assert.equal(s.header.at(-1).kind, 'title');
    assert.deepEqual(parseSections(layoutFileText('Copy', s)), s, name);
  }
  const r = parseSections(BUILTIN_LAYOUTS.Retro);
  assert.deepEqual(r.list.els[1], { kind: 'mark', x: 6, y: 5, w: 0, h: 0, numx: '0', numw: '24', numy: '16', numfont: 'px', icons: '0', color: 'text', on: 'text' });
  assert.equal(r.header.at(-1).np, 'volume');
  assert.equal(r.header[1].alt, 's8');
});

test('a file with [np] alone: the rest is the Look’s own', async () => {
  const { parseSections, fullLayout } = await import('../src/layouts.js');
  const s = parseSections('[np]\nbox 0 20 10 10\n');
  assert.equal(s.list, null);
  assert.equal(s.header, null);
  assert.doesNotMatch(layoutFileText('X', [{ kind: 'box', x: 0, y: 20, w: 10, h: 10 }]), /\[list\]|\[header\]/);
  const f = fullLayout('[np]\nbox 0 20 10 10\n', 'Retro');
  assert.equal(f.np.length, 1);
  assert.equal(f.list.els[0].w, 312, 'Retro’s rows');
});

test('[list] and [header]: kinds of the other sections are skipped, row heights kept in range', async () => {
  const { parseSections } = await import('../src/layouts.js');
  const s = parseSections('[list]\nrow 99\ntext 1 2 3\nlabel 1 2 3\n[header]\nrow 30\nbox 0 0 1 1\npart sparkle\npart clock gap=4\ntitle\n');
  assert.equal(s.list.row, 42);
  assert.deepEqual(s.list.els.map((e) => e.kind), ['label']);
  assert.deepEqual(s.header, [{ kind: 'part', part: 'clock', gap: '4' }, { kind: 'title' }]);
});

test('the built-in layouts are the firmware’s, word for word (when the firmware is next to Echo Library)', async () => {
  const fs = await import('node:fs');
  const url = new URL('../../ReChord/firmware/ui/layout_text.c', import.meta.url);
  if (!fs.existsSync(url)) return;
  const src = fs.readFileSync(url, 'utf8');
  for (const [name, v] of [['Modern', 'k_lay_modern'], ['Retro', 'k_lay_retro']]) {
    const m = src.match(new RegExp(`const char ${v}\\[\\] =([\\s\\S]*?);\\r?\\n`));
    const text = [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1].replace(/\\n/g, '\n').replace(/\\"/g, '"')).join('');
    assert.equal(BUILTIN_LAYOUTS[name], text, name);
  }
});

test('the editor: list-row elements and their boxes', async () => {
  const { newRowElement, ROW_KINDS, resizable } = await import('../src/layouts.js');
  for (const k of ROW_KINDS) {
    const e = newRowElement(k);
    assert.deepEqual(parseLine(lineOf(e), 'list'), e, k);
  }
  const els = [newRowElement('select'), newRowElement('chev')];
  assert.deepEqual(hitTest(els, 306, 8), { i: 1, handle: false }, 'the arrow, over the cursor');
  assert.equal(resizable(els[1]), false);
  assert.equal(boxOf(newRowElement('scroll'), 30).h, 30, 'the scroll bar: the row’s height');
});

test('[question], [slider], [info]: read, written and read back the same', async () => {
  const { parseSections, SCREEN_KINDS, newScreenElement } = await import('../src/layouts.js');
  for (const name of Object.keys(BUILTIN_LAYOUTS)) {
    const s = parseSections(BUILTIN_LAYOUTS[name]);
    assert.ok(s.question.length >= 3 && s.slider.length >= 5 && s.info.els.length === 2, name);
    assert.equal(s.info.row, 18);
    assert.deepEqual(parseSections(layoutFileText('Copy', s)), s, name);
  }
  const m = parseSections(BUILTIN_LAYOUTS.Modern);
  assert.deepEqual(m.question[0], { kind: 'icon', x: 10, y: 28, w: 0, h: 0 });
  assert.equal(m.slider[2].barkind, 'level');
  assert.equal(m.slider[2].ticks, '1');
  for (const k of SCREEN_KINDS) {
    const e = newScreenElement(k, 'slider');
    assert.deepEqual(parseLine(lineOf(e), 'slider'), e, k);
  }
  assert.equal(parseLine('cover 1 2 3', 'question'), null, 'no covers on these screens');
});

test('[lyrics], [next], [spectrum], [eq], [rename]: read, written and read back the same', async () => {
  const { parseSections, newScreenElement, SCREEN_KINDS } = await import('../src/layouts.js');
  for (const name of Object.keys(BUILTIN_LAYOUTS)) {
    const s = parseSections(BUILTIN_LAYOUTS[name]);
    for (const id of ['lyrics', 'next', 'spectrum', 'eq', 'rename']) assert.ok(s[id] && s[id].length, `${name} ${id}`);
    assert.ok(s.next.length <= 16 && s.rename.length <= 16, 'within the player\'s 16 elements');
    assert.deepEqual(parseSections(layoutFileText('Copy', s)), s, name);
  }
  const m = parseSections(BUILTIN_LAYOUTS.Modern), r = parseSections(BUILTIN_LAYOUTS.Retro);
  assert.equal(m.lyrics.find((e) => e.wrap === '2').pitch, '20');
  assert.equal(r.lyrics.find((e) => e.kind === 'box' && e.field === 'lyric').stretch, '1');
  assert.equal(m.next.find((e) => e.text).text, 'UP NEXT', 'words of its own');
  assert.equal(r.spectrum[0].barkind, 'spectrum');
  assert.equal(r.spectrum[0].back, 'panel');
  assert.equal(m.eq[1].labels, '152');
  for (const k of SCREEN_KINDS) {
    const e = newScreenElement(k, 'eq');
    assert.deepEqual(parseLine(lineOf(e), 'eq'), e, k);
  }
});
