// The palette port against mhsl.space's own code (in sRGB), and the palette in Display P3.
// The site comparison needs mpcs/site/ next to the project, which git ignores; without it, it is skipped.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as lib from '../vendor/mhsl/mhsl.js';
import p3 from '../vendor/mhsl/mhsl-p3.js';
import { blendPalette, interpolatePalette, toneScale } from '../src/ui/palette.ts';

const SITE = new URL('../mpcs/site/src/palette.js', import.meta.url);
const flat = (rows) => rows.flatMap((r) => [...r.shades, r.base, ...r.tints]).map(lib.toHex);
const palettes = [
  [['#1d3557', '#f7694f', '#f4e9b0'], 21, 9, false],
  [['#ff0000', '#0000ff'], 12, 5, true],
  [['#808080', '#00ff00', '#000000'], 7, 15, false],
];

test('in sRGB, the same colours as mhsl.space', { skip: !existsSync(SITE) && 'mpcs/site is not here' }, async () => {
  const site = await import(SITE.href);
  let n = 0;
  for (const [hexes, steps, tones, longHue] of palettes) {
    const stops = hexes.map(lib.parseSrgb);
    const a = flat(site.blendPalette({ stops: stops.map((rgb) => ({ text: lib.toHex(rgb), exact: rgb })), steps, tones, longHue }).rows);
    const b = flat(blendPalette({ stops, steps, tones, longHue }));
    assert.deepEqual(b, a);
    n += a.length;
  }
  assert.ok(n > 300);
});

test('in Display P3, colours stay inside P3 and reach beyond sRGB', () => {
  // the corners of P3 itself, as P3 values
  const stops = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const rows = blendPalette({ stops, steps: 9, tones: 5, longHue: false }, p3);
  const all = rows.flatMap((r) => [...r.shades, r.base, ...r.tints]);
  for (const c of all) for (const v of c) assert.ok(v >= 0 && v <= 1, `${c}`);
  const outside = all.filter((c) => !lib.default.fromChannels(c, [0, 1, 0], { gamut: p3 }).inSrgb);
  assert.ok(outside.length > all.length / 4, `${outside.length} of ${all.length} outside sRGB`);
  assert.deepEqual(rows[0].base, [1, 0, 0], 'the colours themselves, exactly');
  assert.deepEqual(rows[4].base, [0, 1, 0]);
});

test('in Display P3, lightness steps evenly and hue stays', () => {
  const colors = interpolatePalette([[0.2, 0.3, 0.6], [0.9, 0.5, 0.2]], 9, { gamut: p3 });
  const l = colors.map((c) => lib.fromChannels(c, [0, 1, 0], { gamut: p3 }).l);
  const step = (l[8] - l[0]) / 8;
  l.forEach((x, i) => assert.ok(Math.abs(x - (l[0] + i * step)) < 0.5, `step ${i}`));
  const base = [0.3, 0.6, 0.4];
  const { shades, tints } = toneScale(base, 10, p3);
  const h0 = lib.fromChannels(base, [0, 0, 1], { gamut: p3 }).h;
  for (const c of [...shades, ...tints]) {
    const { h, l: lc } = lib.fromChannels(c, [0, 0, 1], { gamut: p3 });
    if (lc > 15 && lc < 85) assert.ok(Math.abs(((h - h0 + 540) % 360) - 180) < 1.5, `hue ${h} vs ${h0} at l ${lc}`);
  }
});
