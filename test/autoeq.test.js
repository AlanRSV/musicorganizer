import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIndex, searchIndex, fixedBandUrl, parseFixedBand, toPlayerGains, setCfgEq, cfgGains } from '../src/autoeq.js';

const INDEX = `# Recommended Results
This is a list of recommended results.

- [1Custom SA02](./crinacle/711%20in-ear/1Custom%20SA02)
- [Sennheiser HD 650](./oratory1990/over-ear/Sennheiser%20HD%20650)
- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600)
- [Moondrop Blessing 2: Dusk](./crinacle/GRAS%20RA0045%20in-ear/Moondrop%20Blessing%202%20Dusk)
- not a link
`;

const HD650 = `Preamp: -7.4 dB
Filter 1: ON PK Fc 31 Hz Gain 7.0 dB Q 1.41
Filter 2: ON PK Fc 62 Hz Gain 2.6 dB Q 1.41
Filter 3: ON PK Fc 125 Hz Gain -1.2 dB Q 1.41
Filter 4: ON PK Fc 250 Hz Gain -2.2 dB Q 1.41
Filter 5: ON PK Fc 500 Hz Gain 0.5 dB Q 1.41
Filter 6: ON PK Fc 1000 Hz Gain -1.0 dB Q 1.41
Filter 7: ON PK Fc 2000 Hz Gain 0.7 dB Q 1.41
Filter 8: ON PK Fc 4000 Hz Gain -1.2 dB Q 1.41
Filter 9: ON PK Fc 8000 Hz Gain 5.1 dB Q 1.41
Filter 10: ON PK Fc 16000 Hz Gain -3.6 dB Q 1.41
`;

test('parseIndex reads names, paths, sources and rigs', () => {
  const list = parseIndex(INDEX);
  assert.equal(list.length, 4);
  assert.deepEqual(list[1], { name: 'Sennheiser HD 650', path: 'oratory1990/over-ear/Sennheiser HD 650', source: 'oratory1990', rig: 'over-ear', dir: 'Sennheiser HD 650' });
  assert.equal(list[3].dir, 'Moondrop Blessing 2 Dusk');
});

test('searchIndex needs every word and puts prefix matches first', () => {
  const list = parseIndex(INDEX);
  assert.deepEqual(searchIndex(list, 'hd 6').map((e) => e.name), ['Sennheiser HD 600', 'Sennheiser HD 650']);
  assert.deepEqual(searchIndex(list, 'senn 650').map((e) => e.name), ['Sennheiser HD 650']);
  assert.deepEqual(searchIndex(list, 'blessing dusk').map((e) => e.name), ['Moondrop Blessing 2: Dusk']);
  assert.deepEqual(searchIndex(list, '   '), []);
});

test('fixedBandUrl encodes each part', () => {
  const [, hd] = parseIndex(INDEX);
  assert.equal(fixedBandUrl(hd), 'https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results/oratory1990/over-ear/Sennheiser%20HD%20650/Sennheiser%20HD%20650%20FixedBandEQ.txt');
});

test('parseFixedBand maps filters onto the 10 bands', () => {
  const r = parseFixedBand(HD650);
  assert.equal(r.preamp, -7.4);
  assert.deepEqual(r.gains, [7, 2.6, -1.2, -2.2, 0.5, -1, 0.7, -1.2, 5.1, -3.6]);
  assert.throws(() => parseFixedBand('Filter 1: ON PK Fc 31 Hz Gain 1 dB Q 1.41'), /all 10/);
  assert.throws(() => parseFixedBand(HD650.replace('Fc 500 Hz', 'Fc 700 Hz')), /700 Hz/);
});

test('toPlayerGains rounds and clamps to whole dB', () => {
  assert.deepEqual(toPlayerGains([7, 2.6, -1.2, -2.5, 0.4, -0.4, 14, -13.2, 5.5, -3.6]), [7, 3, -1, -2, 0, 0, 12, -12, 6, -4]);
});

test('setCfgEq replaces the EQ lines and keeps the rest', () => {
  const cfg = 'theme=Night\r\neq=Bass\r\neq_gains=0,0,0,0,0,0,0,0,0,0\r\nclock=24\r\n';
  assert.equal(setCfgEq(cfg, [7, 3, -1, -2, 1, -1, 1, -1, 5, -4]),
    'theme=Night\neq=Custom\neq_gains=7,3,-1,-2,1,-1,1,-1,5,-4\nclock=24\n');
  assert.equal(setCfgEq('theme=Night\n\n', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'theme=Night\neq=Custom\neq_gains=1,2,3,4,5,6,7,8,9,10\n');
  assert.equal(setCfgEq('eq=Pop\neq=Jazz\n', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 'eq=Custom\neq_gains=0,0,0,0,0,0,0,0,0,0\n');
});

test('cfgGains reads the current gains', () => {
  assert.deepEqual(cfgGains('eq=Custom\neq_gains=1,-2,3,0,0,0,0,0,0,12\n'), [1, -2, 3, 0, 0, 0, 0, 0, 0, 12]);
  assert.equal(cfgGains('eq=Off\n'), null);
});

import { parseParametric, toPeakingOnly, response, curveError, eqFileName, eqFileText, setCfgHeadphone, freqGrid, EQ_FILE_MAX } from '../src/autoeq.js';

const HD650_PEQ = `Preamp: -6.1 dB
Filter 1: ON LSC Fc 105 Hz Gain 6.4 dB Q 0.70
Filter 2: ON PK Fc 8800 Hz Gain 5.1 dB Q 1.42
Filter 3: ON PK Fc 118 Hz Gain -3.1 dB Q 0.50
Filter 4: ON PK Fc 37 Hz Gain 0.7 dB Q 3.96
Filter 5: ON PK Fc 3169 Hz Gain -1.7 dB Q 3.89
Filter 6: ON HSC Fc 10000 Hz Gain -2.1 dB Q 0.70
Filter 7: ON PK Fc 1227 Hz Gain -1.2 dB Q 2.53
Filter 8: ON PK Fc 2055 Hz Gain 1.2 dB Q 3.23
Filter 9: ON PK Fc 587 Hz Gain 0.4 dB Q 1.19
Filter 10: ON PK Fc 5332 Hz Gain -1.1 dB Q 5.75
`;

test('parseParametric reads peaks and shelves', () => {
  const { preamp, filters } = parseParametric(HD650_PEQ);
  assert.equal(preamp, -6.1);
  assert.equal(filters.length, 10);
  assert.deepEqual(filters[0], { type: 'LSC', fc: 105, gain: 6.4, q: 0.7 });
  assert.deepEqual(filters[5], { type: 'HSC', fc: 10000, gain: -2.1, q: 0.7 });
  assert.throws(() => parseParametric('Preamp: -1 dB'), /No filters/);
});

test('response: a peak reaches its gain at its centre and 0 dB far away', () => {
  const [at, far] = response([{ type: 'PK', fc: 1000, gain: 6, q: 1.41 }], [1000, 20]);
  assert.ok(Math.abs(at - 6) < 0.01);
  assert.ok(Math.abs(far) < 0.05);
  const [lo, hi] = response([{ type: 'LSC', fc: 105, gain: 6, q: 0.7 }], [20, 5000]);
  assert.ok(Math.abs(lo - 6) < 0.3 && Math.abs(hi) < 0.1);
});

test('toPeakingOnly replaces the shelves and stays close to the curve', () => {
  const { filters } = parseParametric(HD650_PEQ);
  const r = toPeakingOnly(filters);
  assert.equal(r.filters.length, 10);
  assert.equal(r.converted, 2);
  assert.ok(r.filters.every((f) => f.type === 'PK' && f.q >= 0.13 && f.q <= 10 && Math.abs(f.gain) <= 12 && f.fc >= 20 && f.fc <= 18000));
  assert.ok(r.max < 1, `max ${r.max}`);
  assert.ok(r.rms < 0.4, `rms ${r.rms}`);
  // The kept peaks are unchanged.
  assert.deepEqual(r.filters[0], { type: 'PK', fc: 8800, gain: 5.1, q: 1.42 });
  // Its own reported error matches a fresh measurement.
  const e = curveError(response(filters), response(r.filters));
  assert.ok(Math.abs(e.max - r.max) < 1e-9);
});

test('toPeakingOnly passes peak-only files through', () => {
  const f = [{ type: 'PK', fc: 1000, gain: 3, q: 1 }];
  const r = toPeakingOnly(f);
  assert.equal(r.converted, 0);
  assert.ok(r.max < 1e-9);
});

test('curveError ignores a flat offset', () => {
  const g = freqGrid(10);
  const a = response([{ type: 'PK', fc: 1000, gain: 3, q: 1 }], g);
  const b = a.map((v) => v - 4);
  assert.ok(curveError(a, b).max < 1e-9);
});

test('eqFileName keeps what the player takes, 23 characters at most', () => {
  assert.equal(eqFileName('Sennheiser HD 650'), 'Sennheiser HD 650');
  assert.equal(eqFileName('Moondrop Blessing 2: Dusk'), 'Moondrop Blessing 2');
  assert.equal(eqFileName('Sennheiser HD 650 (2020, worn earpads)'), 'Sennheiser HD 650');
  assert.equal(eqFileName('Café Ørsted'), 'Cafe rsted');
  assert.equal(eqFileName('???'), 'Headphones');
  assert.ok(eqFileName('A'.repeat(40)).length <= 23);
});

test('eqFileText writes AutoEq syntax under the size limit', () => {
  const { filters } = parseParametric(HD650_PEQ);
  const r = toPeakingOnly(filters);
  const t = eqFileText({ name: 'Sennheiser HD 650', source: 'oratory1990' }, r.filters, -8.7);
  const lines = t.trim().split('\n');
  assert.equal(lines[0], '# Sennheiser HD 650 (oratory1990), AutoEq: github.com/jaakkopasanen/AutoEq');
  assert.equal(lines[1], 'Preamp: -8.7 dB');
  assert.equal(lines[2], 'Filter 1: ON PK Fc 8800 Hz Gain 5.1 dB Q 1.42');
  assert.equal(lines.length, 12);
  assert.ok(t.length <= EQ_FILE_MAX);
  assert.deepEqual(parseParametric(t).filters, r.filters);
});

test('setCfgHeadphone sets eq and eq_file', () => {
  assert.equal(setCfgHeadphone('eq=Custom\neq_gains=1,2,3,4,5,6,7,8,9,10\n', 'HD 650'), 'eq=Headphone\neq_gains=1,2,3,4,5,6,7,8,9,10\neq_file=HD 650\n');
});

import { setCfgEqOff, cfgEqFile } from '../src/autoeq.js';

test('cfgEqFile reads the Headphone file only when eq=Headphone', () => {
  assert.equal(cfgEqFile('eq=Headphone\neq_file=HD 650\n'), 'HD 650');
  assert.equal(cfgEqFile('eq=Custom\neq_file=HD 650\n'), '');
  assert.equal(cfgEqFile('eq=Headphone\neq_file=\n'), '');
});

test('setCfgEqOff turns the EQ off and clears the file', () => {
  assert.equal(setCfgEqOff('eq=Headphone\neq_file=HD 650\nclock=24\n'), 'eq=Off\neq_file=\nclock=24\n');
});

import { fewerFilters, EQ_FILTERS_DEFAULT } from '../src/autoeq.js';

test('fewerFilters refits down to 7 peaks and stays close to the curve', () => {
  const { filters: orig } = parseParametric(HD650_PEQ);
  const ten = toPeakingOnly(orig).filters;
  const r = fewerFilters(ten, orig);
  assert.equal(EQ_FILTERS_DEFAULT, 7);
  assert.equal(r.filters.length, 7);
  assert.equal(r.removed, 3);
  assert.ok(r.filters.every((f) => f.type === 'PK' && f.q >= 0.13 && f.q <= 10 && Math.abs(f.gain) <= 12 && f.fc >= 20 && f.fc <= 18000));
  assert.ok(r.max < 1.5, `max ${r.max}`);
  assert.ok(r.rms < 0.4, `rms ${r.rms}`);
  // Already few enough: kept as they are.
  const few = fewerFilters(ten.slice(0, 5), orig);
  assert.equal(few.removed, 0);
  assert.deepEqual(few.filters, ten.slice(0, 5));
});

test('searchIndex ignores apostrophes', () => {
  const list = parseIndex("- [TANGZU Wan'er S.G](./crinacle/711%20in-ear/TANGZU%20Wan'er%20S.G)\n");
  assert.deepEqual(searchIndex(list, 'waner').map((e) => e.name), ["TANGZU Wan'er S.G"]);
  assert.deepEqual(searchIndex(list, "wan'er s.g").map((e) => e.name), ["TANGZU Wan'er S.G"]);
});
