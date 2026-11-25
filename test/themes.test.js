// ReChord themes: the colours as the player shows them, the four-colour derivation, the file the
// player reads (firmware/theme/theme_file.c), names and readability.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS, KEYS, BUILTINS, BASE, to565, from565, shown, mix, contrast, derive, cleanName, nameProblem,
  fileNameOf, themeFileText, parseThemeFile, readability, FILE_MAX, RETRO_BUILTINS, retroDerive, retroPanel,
  retroNameProblem, retroFileText, parseRetroFile, retroReadability, to565 as rgb565, pictureColours, themesFromPicture,
  isDark, hexToRgb } from '../src/themes.js';

test('25 colours, each built-in has all of them', () => {
  assert.equal(TOKENS.length, 25);
  assert.equal(new Set(KEYS).size, 25);
  assert.deepEqual(BUILTINS.map((b) => b.name), ['Classic', 'Paper', 'Night', 'Contrast', 'Pink']);
  for (const b of BUILTINS) for (const k of KEYS) assert.match(b.colors[k], /^#[0-9A-F]{6}$/, `${b.name}.${k}`);
});

test('RGB565 as the firmware quantises it (themes_builtin.c values)', () => {
  assert.equal(to565('#121218'), 0x1083);        // Classic background
  assert.equal(to565('#409CFF'), 0x44FF);        // Classic accent
  assert.equal(to565('#FF6FAE'), 0xFB75);        // Pink accent
  assert.equal(to565('#C2427E'), 0xC20F);        // Pink selection
  assert.equal(from565(0xFFFF), '#FFFFFF');
  assert.equal(from565(0x0000), '#000000');
  assert.equal(shown('#FFFFFF'), '#FFFFFF');
  assert.equal(to565(shown('#C2427E')), 0xC20F, 'shown() is stable under the round trip');
});

test('mix and contrast', () => {
  assert.equal(mix('#000000', '#FFFFFF', 0), '#000000');
  assert.equal(mix('#000000', '#FFFFFF', 1), '#FFFFFF');
  assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080');
  assert.ok(Math.abs(contrast('#000000', '#FFFFFF') - 21) < 0.01);
  assert.equal(contrast('#123456', '#123456'), 1);
});

test('derive: four colours give a whole, readable theme', () => {
  const dark = derive({ background: '#1E1218', text: '#F8E8EF', accent: '#FF6FAE', sel_bg: '#C2427E' });
  assert.deepEqual(Object.keys(dark).sort(), [...KEYS].sort());
  for (const k of KEYS) assert.match(dark[k], /^#[0-9A-F]{6}$/i, k);
  assert.equal(dark.bar_fill, '#FF6FAE');
  assert.equal(dark.sel_text, '#FFFFFF');
  assert.deepEqual(readability(dark).map((p) => p.label), []);
  const light = derive({ background: '#FFF0F5', text: '#3A2030', accent: '#C2185B', sel_bg: '#F8BBD0' });
  assert.equal(light.sel_text, '#000000', 'dark text on a light selection');
  assert.equal(light.danger, BUILTINS[1].colors.danger, 'a light theme takes Paper’s status colours');
  assert.deepEqual(readability(light).map((p) => p.label), []);
});

test('readability flags text the eye can’t pick out', () => {
  const bad = { ...BASE.colors, text: '#15151B' };
  assert.ok(readability(bad).some((p) => p.label === 'Text on the background'));
  for (const b of BUILTINS) assert.deepEqual(readability(b.colors), [], b.name);
});

test('names: safe file names, not a built-in’s', () => {
  assert.equal(cleanName('  Cherry/Blossom: v2!  '), 'CherryBlossom v2');
  assert.equal(cleanName('A'.repeat(40)).length, 23);
  assert.equal(fileNameOf('Sakura Night'), 'Sakura Night.txt');
  assert.match(nameProblem(''), /name/);
  assert.match(nameProblem('pink'), /built-in/);
  assert.equal(nameProblem('Sakura'), '');
});

test('the file: every colour, read back the same, under the player’s 1023-byte limit', () => {
  const colors = derive({ background: '#101820', text: '#F0F0F0', accent: '#FFB000', sel_bg: '#335577' });
  const text = themeFileText('Amber Night', colors);
  assert.ok(text.length <= FILE_MAX, `${text.length} bytes`);
  assert.match(text, /^# Amber Night/);
  const back = parseThemeFile(text);
  assert.equal(back.applied, 25);
  for (const k of KEYS) assert.equal(back.colors[k], shown(colors[k]), k);
});

test('parseThemeFile reads what the player reads', () => {
  const { colors, applied } = parseThemeFile('# comment\r\nbg=#000000\nok = 0x07E0\n; note\nscroll=65535\n' +
    'accent=#FF6FAE ; pink\nnonsense=#123456\nwarn=#12345\nhires=#GG0000\nvalue\n');
  assert.equal(applied, 4);
  assert.equal(colors.background, '#000000', 'bg alias');
  assert.equal(colors.success, '#00FF00', 'ok alias, 0x RGB565');
  assert.equal(colors.scroll, '#FFFFFF', 'decimal RGB565');
  assert.equal(colors.accent, shown('#FF6FAE'), 'a trailing comment');
  assert.equal(colors.warn, BASE.colors.warn, 'a bad colour keeps Classic’s');
  assert.equal(colors.text, BASE.colors.text, 'a key left out keeps Classic’s');
});

test('Retro: its own built-ins, each worked out whole and readable', () => {
  assert.deepEqual(RETRO_BUILTINS.map((b) => b.name), ['LCD', 'Amber', 'Green LCD', 'Mono']);
  for (const b of RETRO_BUILTINS) {
    const c = retroDerive(b);
    assert.deepEqual(Object.keys(c).sort(), [...KEYS].sort(), b.name);
    assert.deepEqual(retroReadability(b), [], b.name);
  }
});

test('Retro: LCD worked out as the player has it (themes_builtin.c, RGB565)', () => {
  const c = retroDerive(RETRO_BUILTINS[0]);
  assert.equal(rgb565(c.background), 0xC69C);
  assert.equal(rgb565(c.text), 0x218F);
  assert.equal(rgb565(c.sel_text), 0xC69C);
  assert.ok(Math.abs(rgb565(c.surface) - 0xBE3B) <= 0x21, 'surface within a step');
  assert.ok(Math.abs(rgb565(c.text_off) - 0x8CB7) <= 0x41, 'unlit segments within a step');
  assert.equal(retroDerive({ glass: '#C5D0E2', ink: '#23317F', highlight: '#FFFFFF' }).sel_text, '#23317F',
    'a light highlight takes the ink');
  assert.notEqual(retroPanel(c), c.background, 'Now Playing’s panel is darker');
});

test('Retro: names and the three-colour file, read back as the player reads it', () => {
  assert.match(retroNameProblem('green lcd'), /built-in Retro/);
  assert.equal(retroNameProblem('Pink'), '', 'a Modern built-in’s name is fine for a Retro theme');
  const text = retroFileText('Sunset', { glass: '#2B1B3D', ink: '#F2C6E0', highlight: '#FF7FB0' });
  assert.match(text, /^# Sunset/);
  assert.match(text, /\r\nglass=#2B1B3D\r\nink=#F2C6E0\r\nhighlight=#FF7FB0\r\n$/);
  const back = parseRetroFile(text);
  assert.equal(back.applied, 3);
  assert.deepEqual(back.colors, { glass: shown('#2B1B3D'), ink: shown('#F2C6E0'), highlight: shown('#FF7FB0') });
  const short = parseRetroFile('ink=#000000\n');
  assert.equal(short.colors.glass, shown('#C5D0E2'), 'glass left out: LCD’s');
  assert.equal(short.colors.highlight, '#000000', 'highlight left out: the ink');
});

// a picture as a canvas gives it: RGBA, here 70 % navy, 20 % orange, 10 % white (and a see-through corner)
function picture(parts) {
  const px = [];
  for (const [rgb, n] of parts) for (let i = 0; i < n; i++) px.push(...rgb, 255);
  px.push(0, 255, 0, 0);
  return Uint8ClampedArray.from(px);
}

test('colours from a picture: its main colours, most common first', () => {
  const c = pictureColours(picture([[[26, 42, 90], 700], [[255, 136, 0], 200], [[250, 250, 250], 100]]));
  assert.equal(c.length, 3);
  assert.deepEqual(c[0].rgb.map(Math.round), [26, 42, 90]);
  assert.ok(Math.abs(c[0].share - 0.7) < 0.001, 'the see-through pixel is left out');
  assert.deepEqual(c[1].rgb.map(Math.round), [255, 136, 0]);
});

test('colours from a picture: readable themes for both Looks', () => {
  const themes = themesFromPicture(pictureColours(picture([[[26, 42, 90], 700], [[255, 136, 0], 200], [[250, 250, 250], 100]])));
  assert.deepEqual(themes.map((t) => t.label).slice(0, 2), ['Dark', 'Light']);
  for (const t of themes) {
    assert.deepEqual(readability(derive(t.modern)).map((p) => p.label), [], `${t.label} (Modern)`);
    assert.deepEqual(retroReadability(t.retro), [], `${t.label} (Retro)`);
  }
  const [dark, light] = themes;
  assert.ok(isDark(dark.modern.background) && !isDark(light.modern.background));
  const [r, g, b] = hexToRgb(dark.modern.accent);
  assert.ok(r > g && g > b, 'the orange is the accent');
  assert.deepEqual(themesFromPicture([]), [], 'an empty picture: none');
});
