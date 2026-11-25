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
