// The palette tests of mpcs/site/test/palette.test.js, run against the port in src/ui/palette.ts.
// @ts-nocheck

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../vendor/mhsl/mhsl.js';
import { BLEND, TONE, colorAt, interpolatePalette, toneScale } from '../src/ui/palette.ts';

const stops = ['#1d3557', '#f7694f', '#f4e9b0'].map(lib.parseSrgb);
const coords = (rgb, weights) => lib.fromSrgb(rgb, weights, { clamp: false });
const hueApart = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('palette has the requested length and passes through every stop', () => {
  const colors = interpolatePalette(stops, 21);
  assert.equal(colors.length, 21);
  assert.equal(lib.toHex(colors[0]), '#1d3557');
  assert.equal(lib.toHex(colors[10]), '#f7694f');
  assert.equal(lib.toHex(colors[20]), '#f4e9b0');
});

test('lightness changes in even steps between stops', () => {
  const colors = interpolatePalette(stops, 21);
  const l = colors.map((c) => lib.fromSrgb(c).l);
  for (const [from, to] of [[0, 10], [10, 20]]) {
    const step = (l[to] - l[from]) / 10;
    for (let i = from; i <= to; i++) {
      assert.ok(Math.abs(l[i] - (l[from] + (i - from) * step)) < 0.5, `step ${i}`);
    }
  }
});

test('between two muted colours, colourfulness changes in even steps', () => {
  // inside the gamut all the way, so nothing is lowered to its edge
  const pair = [lib.toSrgb({ h: 30, s: 0.3, l: 50 }), lib.toSrgb({ h: 210, s: 0.8, l: 50 })];
  const colors = interpolatePalette(pair, 9);
  const c = colors.map((rgb) => lib.alchFromLinear(rgb.map(lib.decode)).c);
  const step = (c[8] - c[0]) / 8;
  for (let i = 0; i <= 8; i++) assert.ok(Math.abs(c[i] - (c[0] + i * step)) < 1, `step ${i}: ${c[i].toFixed(2)}`);
});

test('vivid colours keep their colourfulness instead of dulling at s = 1', () => {
  // red to magenta: both far beyond s = 1 under (1, 0, 1)
  const colors = interpolatePalette([[1, 0, 0], [1, 0, 1]], 5);
  const c = colors.map((rgb) => lib.alchFromLinear(rgb.map(lib.decode)).c);
  const reach = lib.alchFromLinear(lib.toLinear({ h: coords([1, 0, 0], BLEND).h, s: 1, l: 55 }, BLEND)).c;
  for (const value of c) assert.ok(value > 2 * reach, `colourfulness ${value.toFixed(1)} against ${reach.toFixed(1)}`);
});

test('hue takes the shorter way round, or the longer one', () => {
  const [red, magenta] = [[1, 0, 0], [1, 0, 1]].map((rgb) => coords(rgb, BLEND).h);
  let dh = magenta - red;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  const short = interpolatePalette([[1, 0, 0], [1, 0, 1]], 3);
  const long = interpolatePalette([[1, 0, 0], [1, 0, 1]], 3, { longHue: true });
  assert.ok(hueApart(lib.fromSrgb(short[1]).h, red + dh / 2) < 2, 'short');
  assert.ok(hueApart(lib.fromSrgb(long[1]).h, red + (dh - Math.sign(dh) * 360) / 2) < 2, 'long');
});

test('greys borrow the hue of their neighbour', () => {
  const blue = coords([0, 0, 1], BLEND).h;
  const colors = interpolatePalette([[0.5, 0.5, 0.5], [0, 0, 1]], 5);
  for (const c of colors.slice(1, 4)) {
    const { h } = lib.fromSrgb(c);
    assert.ok(hueApart(h, blue) < 2, `hue ${h}`);
  }
});

test('stops are validated', () => {
  assert.throws(() => interpolatePalette([stops[0]], 5));
  assert.throws(() => interpolatePalette(stops, 2));
});

test('tone scale steps evenly in l and leaves out black and white', () => {
  const steps = 10;
  const step = 100 / (steps + 1);
  for (const hex of ['#000000', '#1d3557', '#f7694f', '#f4e9b0', '#ffffff']) {
    const base = lib.parseSrgb(hex);
    const { shades, tints } = toneScale(base, steps);
    const l = [...shades, base, ...tints].map((c) => lib.fromSrgb(c).l);
    assert.ok(shades.length + tints.length <= steps, hex);
    for (let i = 1; i < l.length; i++) assert.ok(Math.abs(l[i] - l[i - 1] - step) < 0.5, `${hex} step ${i}`);
    for (const c of [...shades, ...tints]) {
      const lc = lib.fromSrgb(c).l;
      assert.ok(lc > step / 2 - 0.5 && lc < 100 - step / 2 + 0.5, hex);
    }
  }
  assert.equal(toneScale([0, 0, 0], steps).tints.length, steps);
  assert.equal(toneScale([1, 1, 1], steps).shades.length, steps);
});

test('tints and shades keep the base colourfulness over the middle of the lightness range', () => {
  const base = lib.toSrgb({ h: 200, s: 0.6, l: 50 }, TONE);
  const c0 = lib.alchFromLinear(base.map(lib.decode)).c;
  const { shades, tints } = toneScale(base, 10);
  for (const rgb of [...shades, ...tints]) {
    const { l } = lib.fromSrgb(rgb);
    if (l < 30 || l > 70) continue;
    const c = lib.alchFromLinear(rgb.map(lib.decode)).c;
    assert.ok(Math.abs(c - c0) < 0.05 * c0, `l ${l.toFixed(1)}: c ${c.toFixed(2)} against ${c0.toFixed(2)}`);
  }
});

test('above s = 1 the colour stays inside sRGB, at the gamut edge at most', () => {
  for (const h of [0, 90, 180, 270]) {
    const rgb = colorAt({ h, s: 8, l: 55 }, BLEND);
    for (const v of rgb) assert.ok(v >= 0 && v <= 1, `h ${h}`);
    const edge = lib.toSrgb({ h, s: 1, l: 55 }, [0, 1, 0]);
    assert.equal(lib.toHex(rgb), lib.toHex(edge), `h ${h}`);
  }
});

test('the matrix lines every column up on its colour, as on mhsl.space', async () => {
  const { blendPalette, matrixOf } = await import('../src/ui/palette.ts');
  const rows = blendPalette({ stops, steps: 21, tones: 9, longHue: false });
  const m = matrixOf(rows);
  assert.equal(m.columns, 21);
  const bases = m.cells.filter((c) => c.tone === 0);
  assert.equal(bases.length, 21);
  assert.equal(new Set(bases.map((c) => c.row)).size, 1, 'all colours on one row');
  assert.equal(new Set(m.cells.map((c) => `${c.column} ${c.row}`)).size, m.cells.length, 'no overlaps');
  assert.deepEqual(m.cells.filter((c) => c.index === 0).map((c) => c.name).slice(0, 2), ['01/light-7', '01/light-6']);
  assert.ok(m.cells.every((c) => c.column >= 1 && c.column <= m.columns && c.row >= 1 && c.row <= m.rows));
});
